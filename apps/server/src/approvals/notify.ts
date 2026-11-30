import { config } from "../config.js";
import { db, many, maybeOne, one } from "../db/pool.js";
import { PermanentJobError } from "../jobs/queue.js";
import { pathForKey } from "../storage/store.js";
import { sendMail } from "../notify/mailer.js";
import { logApprovalEvent, reviewUrl, type ApprovalRow } from "./service.js";

const ATTACH_LIMIT = 18 * 1024 * 1024; // stay under common 25 MB mail limits after base64 overhead

export function composeReviewEmail(a: ApprovalRow, content: any, version: any, experiments: any[], link: string, hasAttachment: boolean) {
  const p = a.proposal;
  const when = p.publish_at ? new Date(p.publish_at).toUTCString() : "Immediately after approval";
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
    `Preview: ${link}`,
    hasAttachment ? `(Video also attached.)` : `(Video not attached: too large for email — use the preview link.)`,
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
    `Or open the preview link and use the buttons there.`,
    `This request expires ${new Date(a.expires_at).toUTCString()}. Anything else in your reply is ignored.`,
    `If the video is re-rendered, this ID stops working and you'll get a new one.`,
  ].join("\n");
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
  const attach = render && render.bytes <= ATTACH_LIMIT;
  const mail = composeReviewEmail(a, content, version, experiments, reviewUrl(a.code, token), Boolean(attach));
  const sent = await sendMail({
    to: owner, ...mail,
    attachments: attach ? [{ filename: `${content.code}-v${version.version_no}.mp4`, path: pathForKey(render!.storage_key), contentType: "video/mp4" }] : undefined,
    headers: { "X-HoldUp-Approval": a.code },
  });
  await db().query(`UPDATE approval_requests SET notified_at=now() WHERE id=$1`, [a.id]);
  await logApprovalEvent(db(), a.id, "system", "system", "notified", { transport: sent.transport, outbox: sent.path }, null, null, null);
  return { sent: sent.transport, messageId: sent.messageId };
}

export async function sendOwnerNotice(subject: string, text: string) {
  const owner = config().OWNER_EMAIL;
  if (!owner) return { skipped: "no OWNER_EMAIL" };
  return sendMail({ to: owner, subject: `[Hold Up] ${subject}`, text });
}
