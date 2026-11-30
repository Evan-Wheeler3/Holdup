import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { config } from "../config.js";
import { db, many, maybeOne, one } from "../db/pool.js";
import { PermanentJobError } from "../jobs/queue.js";
import { getSetting } from "../lib/settings.js";
import { pathForKey } from "../storage/store.js";
import { sendMail } from "../notify/mailer.js";
import { logApprovalEvent, reviewUrl, type ApprovalRow } from "./service.js";

const run = promisify(execFile);
const DEFAULT_ATTACH_LIMIT = 18 * 1024 * 1024; // stay under common 25 MB mail limits after base64 overhead

/** A review link only helps if the phone can reach the server (not localhost / a private address). */
export function linkReachable(base = config().PUBLIC_BASE_URL): boolean {
  try {
    const h = new URL(base).hostname;
    return !(h === "localhost" || h.endsWith(".local") || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h === "::1");
  } catch { return false; }
}

export function formatWhen(iso: string | undefined, tz: string): string {
  if (!iso) return "Immediately after approval";
  return new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

export type Attachment = { kind: "original" | "preview"; path: string; bytes: number } | null;

export function composeReviewEmail(a: ApprovalRow, content: any, version: any, experiments: any[], link: string | null, attachment: Attachment, tz = "America/Chicago") {
  const p = a.proposal;
  const when = formatWhen(p.publish_at, tz);
  const platforms = Object.keys(p.platforms);
  const blocks = platforms.map((pl) => {
    const m = p.platforms[pl as keyof typeof p.platforms]!;
    return [
      `── ${pl.toUpperCase()} ──`,
      `Title: ${m.title}`,
      `Description: ${m.description || "(none)"}`,
      `Hashtags: ${m.hashtags.join(" ") || "(none)"}`,
      `AI-content disclosure: ${m.ai_disclosure === null ? "not set (platform default)" : m.ai_disclosure ? "YES" : "no"}`,
    ].join("\n");
  });
  const exp = experiments.length
    ? experiments.map((e) => `${e.code} (${e.arm}): ${e.primary_variable} — ${e.arm === "treatment" ? e.experimental_condition : e.control_condition}`).join("\n")
    : "None";
  const text = [
    `Hold Up — review request ${a.code}`,
    ``,
    `Video: ${content.final_title ?? content.working_title} (${content.code}, render v${version.version_no})`,
    `Duration: ${version.duration_seconds ? `${Number(version.duration_seconds).toFixed(1)} s` : "unknown"}`,
    `Checksum: ${a.render_sha256.slice(0, 16)}…`,
    attachment?.kind === "original" ? `Video: attached (the exact file that will be published).`
      : attachment?.kind === "preview" ? `Video: a smaller preview copy is attached for your phone (same edit; the full-quality file is what gets published).`
      : `Video: too large to attach${link ? " — use the preview link below" : ""}.`,
    link ? `Preview & buttons: ${link}` : "",
    ``,
    `Proposed platforms: ${platforms.join(", ")}`,
    `Scheduled: ${when}`,
    ``,
    ...blocks,
    ``,
    `Active experiments: ${exp}`,
    p.notes ? `\nNotes: ${p.notes}` : "",
    ``,
    `HOW TO RESPOND — reply to this email with exactly one line:`,
    `  APPROVE ${a.code}`,
    `  APPROVE ${a.code} YOUTUBE ONLY`,
    `  REJECT ${a.code}`,
    `  REVISE ${a.code}: <your instructions>`,
    `  HOLD ${a.code}`,
    ``,
    link ? `Or open the preview link and use the buttons there.` : "",
    `This request expires ${formatWhen(new Date(a.expires_at).toISOString(), tz)}. Anything else in your reply is ignored.`,
    `If the video is re-rendered, this ID stops working and you'll get a new one.`,
  ].filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n");
  return { subject: `[Hold Up] Review ${a.code}: ${content.final_title ?? content.working_title}`, text };
}

export async function sendReviewEmail(approvalId: string, token: string) {
  const owner = config().OWNER_EMAIL;
  if (!owner) throw new PermanentJobError("OWNER_EMAIL is not configured — cannot send review email");
  const a = await one<ApprovalRow>(db(), `SELECT * FROM approval_requests WHERE id=$1`, [approvalId]);
  if (!["pending", "held"].includes(a.status)) return { skipped: `status ${a.status}` };
  const content = await one(db(), `SELECT * FROM content WHERE id=$1`, [a.content_id]);
  const version = await one(db(), `SELECT * FROM content_versions WHERE id=$1`, [a.version_id]);
  const render = await maybeOne<{ storage_key: string; bytes: number }>(db(), `SELECT storage_key, bytes FROM assets WHERE version_id=$1 AND kind='render'`, [a.version_id]);
  const experiments = await many(db(), `SELECT e.code, e.primary_variable, e.control_condition, e.experimental_condition, ea.arm FROM experiment_assignments ea JOIN experiments e ON e.id=ea.experiment_id WHERE ea.content_id=$1 AND e.status='active'`, [a.content_id]);
  const tz = await getSetting<string>("timezone", "America/Chicago");
  const limit = config().EMAIL_ATTACH_LIMIT_BYTES;
  const tmp = await mkdtemp(join(tmpdir(), "holdup-mail-"));
  let sent;
  try {
    let attachment: Attachment = null;
    if (render) {
      const original = pathForKey(render.storage_key);
      if (render.bytes <= limit) attachment = { kind: "original", path: original, bytes: render.bytes };
      else attachment = await makePreview(original, join(tmp, "preview.mp4"), limit);
    }
    const link = linkReachable() ? reviewUrl(a.code, token) : null;
    const mail = composeReviewEmail(a, content, version, experiments, link, attachment, tz);
    sent = await sendMail({
      to: owner, ...mail,
      attachments: attachment ? [{ filename: `${content.code}-v${version.version_no}${attachment.kind === "preview" ? "-preview" : ""}.mp4`, path: attachment.path, contentType: "video/mp4" }] : undefined,
      headers: { "X-HoldUp-Approval": a.code },
    });
  } finally { await rm(tmp, { recursive: true, force: true }); }
  await db().query(`UPDATE approval_requests SET notified_at=now() WHERE id=$1`, [a.id]);
  await logApprovalEvent(db(), a.id, "system", "system", "notified", { transport: sent.transport, outbox: sent.path }, null, null, null);
  return { sent: sent.transport, messageId: sent.messageId };
}

/** Phone-sized H.264 preview (540 px wide, AAC audio). Returns null if it still doesn't fit the mail limit. */
export async function makePreview(src: string, out: string, limit: number): Promise<Attachment> {
  for (const [w, crf] of [[540, 28], [432, 32]] as const) {
    await run("ffmpeg", ["-v", "error", "-y", "-i", src, "-vf", `scale=${w}:-2`, "-c:v", "libx264", "-preset", "veryfast", "-crf", String(crf), "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", out]);
    const { size } = await stat(out);
    if (size <= limit) return { kind: "preview", path: out, bytes: size };
  }
  return null;
}

export async function sendOwnerNotice(subject: string, text: string) {
  const owner = config().OWNER_EMAIL;
  if (!owner) return { skipped: "no OWNER_EMAIL" };
  return sendMail({ to: owner, subject: `[Hold Up] ${subject}`, text });
}
