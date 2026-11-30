import { ApprovalProposal } from "@holdup/contract";
import type { z } from "zod";
import { accountsFor } from "../auth/accounts.js";
import { config } from "../config.js";
import { getContent, latestVersion } from "../content/service.js";
import { db, many, maybeOne, one, tx, type Queryable } from "../db/pool.js";
import { enqueue } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { randomCode, randomToken, sha256 } from "../lib/crypto.js";
import { getSetting } from "../lib/settings.js";
import type { Command } from "./parser.js";

export interface ApprovalRow {
  id: string; code: string; content_id: string; version_id: string; render_sha256: string;
  proposal: z.infer<typeof ApprovalProposal>; status: string; link_token_hash: string; expires_at: Date;
  decided_at: Date | null; decision: unknown; created_at: Date;
}

export const newApprovalCode = () => `HU-${randomCode(4)}-${randomCode(4)}`;

/** Create an approval request for the content's LATEST rendered version. Returns the one-time link token. */
export async function createApproval(contentRef: string, proposalInput: z.input<typeof ApprovalProposal>, actor: string) {
  const proposal = ApprovalProposal.parse(proposalInput);
  const aiDefault = await getSetting<boolean | null>("default_ai_disclosure", null);
  for (const m of Object.values(proposal.platforms)) if (m && m.ai_disclosure === null) m.ai_disclosure = aiDefault;
  const content = await getContent(contentRef);
  const version = await latestVersion(content.id);
  if (!version?.render_sha256) throw Object.assign(new Error("No rendered version registered for this content; call register_render first."), { statusCode: 409 });
  const platforms = Object.keys(proposal.platforms);
  if (!platforms.length) throw Object.assign(new Error("Proposal must name at least one platform"), { statusCode: 400 });
  const ttl = await getSetting<number>("approval_ttl_hours", 72);
  const token = randomToken();
  const row = await tx(async (q) => {
    // Supersede any older live request for this content — only one live approval at a time.
    const old = await q.query(`UPDATE approval_requests SET status='superseded', decided_at=now(), decision=$2 WHERE content_id=$1 AND status IN ('pending','held') RETURNING id`, [content.id, { reason: "new approval request created" }]);
    for (const r of old.rows) await logEvent(q, r.id, "system", "system", "superseded", {}, null, null, null);
    const created = await one<ApprovalRow>(q,
      `INSERT INTO approval_requests (code, content_id, version_id, render_sha256, proposal, link_token_hash, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' hours')::interval) RETURNING *`,
      [newApprovalCode(), content.id, version.id, version.render_sha256, proposal, sha256(token), String(ttl)]);
    await q.query(`UPDATE content SET status='awaiting_approval', updated_at=now() WHERE id=$1`, [content.id]);
    await logEvent(q, created.id, "system", actor, "created", { version: version.version_no, platforms }, null, null, null);
    await enqueue("approval.notify", { approvalId: created.id, token }, { idempotencyKey: `approval.notify:${created.id}`, maxAttempts: 8 }, q);
    return created;
  });
  return { approval: row, token, reviewUrl: reviewUrl(row.code, token) };
}

export const reviewUrl = (code: string, token: string) => `${config().PUBLIC_BASE_URL}/review/${code}?t=${encodeURIComponent(token)}`;

async function logEvent(q: Queryable, approvalId: string | null, channel: string, actor: string, outcome: string, detail: Record<string, unknown>, messageId: string | null, raw: string | null, parsed: unknown) {
  await q.query(`INSERT INTO approval_events (approval_id, channel, actor, outcome, detail, message_id, raw_excerpt, parsed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [approvalId, channel, actor, outcome, detail, messageId, raw ? raw.slice(0, 2000) : null, parsed ?? null]);
}

export interface DecisionContext {
  channel: "email" | "link" | "dashboard";
  actor: string;
  messageId?: string | null;   // replay protection for email
  rawExcerpt?: string | null;
}

export type DecisionOutcome =
  | { applied: true; status: string; publications?: { platform: string; id: string }[]; revisionTaskId?: string; message: string }
  | { applied: false; outcome: "unknown_code" | "rejected_replay" | "rejected_expired" | "rejected_state" | "rejected_stale_version" | "needs_clarification"; message: string };

/**
 * Apply an owner decision. All safeguards are enforced here, in one transaction, regardless of channel:
 * known code, not replayed, not expired, still pending/held, still the latest render (checksum), platform subset.
 */
export async function applyDecision(cmd: Command, ctx: DecisionContext): Promise<DecisionOutcome> {
  return tx(async (q) => {
    // Replay protection first: a Message-ID can only ever be processed once.
    if (ctx.messageId) {
      const seen = await maybeOne(q, `SELECT 1 FROM approval_events WHERE message_id=$1`, [ctx.messageId]);
      if (seen) return { applied: false, outcome: "rejected_replay", message: "This email was already processed." } as const;
    }
    const a = await maybeOne<ApprovalRow>(q, `SELECT * FROM approval_requests WHERE code=$1 FOR UPDATE`, [cmd.code]);
    if (!a) {
      await logEvent(q, null, ctx.channel, ctx.actor, "unknown_code", { code: cmd.code }, ctx.messageId ?? null, ctx.rawExcerpt ?? null, cmd);
      return { applied: false, outcome: "unknown_code", message: `No approval request with ID ${cmd.code}.` } as const;
    }
    const reject = async (outcome: Exclude<DecisionOutcome, { applied: true }>["outcome"], message: string) => {
      await logEvent(q, a.id, ctx.channel, ctx.actor, outcome, { message }, ctx.messageId ?? null, ctx.rawExcerpt ?? null, cmd);
      return { applied: false as const, outcome, message };
    };
    if (!["pending", "held"].includes(a.status)) return reject("rejected_state", `Request ${a.code} is already ${a.status}; nothing changed.`);
    if (new Date(a.expires_at).getTime() < Date.now()) {
      await q.query(`UPDATE approval_requests SET status='expired' WHERE id=$1`, [a.id]);
      return reject("rejected_expired", `Request ${a.code} expired at ${new Date(a.expires_at).toISOString()}. A new review email is needed.`);
    }
    const latest = await latestVersion(a.content_id, q);
    if (!latest || latest.id !== a.version_id || latest.render_sha256 !== a.render_sha256) {
      await q.query(`UPDATE approval_requests SET status='superseded', decided_at=now() WHERE id=$1`, [a.id]);
      return reject("rejected_stale_version", `The video changed after ${a.code} was sent (new render). Re-approval of the new version is required.`);
    }

    const decided = async (status: string, decision: Record<string, unknown>) => {
      await q.query(`UPDATE approval_requests SET status=$2, decided_at=now(), decision=$3 WHERE id=$1`, [a.id, status, { ...decision, channel: ctx.channel, actor: ctx.actor }]);
      await logEvent(q, a.id, ctx.channel, ctx.actor, "applied", { status, ...decision }, ctx.messageId ?? null, ctx.rawExcerpt ?? null, cmd);
      await audit(ctx.actor, `approval.${status}`, "approval", a.id, { code: a.code, channel: ctx.channel, ...decision }, q);
    };

    switch (cmd.action) {
      case "hold":
        await decided("held", {});
        await q.query(`UPDATE content SET status='on_hold' WHERE id=$1`, [a.content_id]);
        return { applied: true, status: "held", message: `${a.code} is on hold. Reply APPROVE ${a.code} later to publish.` };
      case "reject":
        await decided("rejected", { reason: cmd.reason });
        await q.query(`UPDATE content SET status='rejected' WHERE id=$1`, [a.content_id]);
        return { applied: true, status: "rejected", message: `${a.code} rejected. Nothing will be published.` };
      case "revise": {
        await decided("revision_requested", { instructions: cmd.instructions });
        await q.query(`UPDATE content SET status='revision_requested' WHERE id=$1`, [a.content_id]);
        const task = await one<{ id: string }>(q, `INSERT INTO revision_tasks (content_id, approval_id, instructions) VALUES ($1,$2,$3) RETURNING id`, [a.content_id, a.id, cmd.instructions]);
        await enqueue("revision.dispatch", { revisionTaskId: task.id }, { idempotencyKey: `revision.dispatch:${task.id}` }, q);
        return { applied: true, status: "revision_requested", revisionTaskId: task.id, message: `Revision request recorded for ${a.code} (task ${task.id.slice(0, 8)}). This confirms receipt only — the revision has NOT been made yet.` };
      }
      case "approve": {
        const proposed = Object.keys(a.proposal.platforms);
        const chosen = cmd.platforms ?? proposed;
        const notProposed = chosen.filter((p) => !proposed.includes(p));
        if (notProposed.length) return reject("needs_clarification", `${notProposed.join(", ")} was not in the proposal for ${a.code} (proposed: ${proposed.join(", ")}).`);
        await decided("approved", { platforms: chosen });
        await q.query(`UPDATE content SET status='approved' WHERE id=$1`, [a.content_id]);
        const pubs = await createPublications(q, a, chosen);
        return { applied: true, status: "approved", publications: pubs, message: `${a.code} approved for ${chosen.join(" + ")}.` };
      }
    }
  });
}

/** One publication per platform account, keyed so a master video can never be published twice to the same account. */
async function createPublications(q: Queryable, a: ApprovalRow, platforms: string[]) {
  const out: { platform: string; id: string }[] = [];
  const publishAt = a.proposal.publish_at ? new Date(a.proposal.publish_at) : null;
  for (const platform of platforms) {
    const accounts = (await accountsFor(platform)).filter((x) => x.status === "connected");
    const meta = a.proposal.platforms[platform as keyof typeof a.proposal.platforms]!;
    const targets = accounts.length ? accounts : [null];
    for (const acc of targets) {
      const key = `pub:${a.content_id}:${platform}:${acc?.id ?? "unconnected"}`;
      const existing = await maybeOne<{ id: string; status: string }>(q,
        `SELECT id, status FROM publications WHERE content_id=$1 AND platform=$2 AND account_id IS NOT DISTINCT FROM $3 AND status NOT IN ('cancelled','rejected')`, [a.content_id, platform, acc?.id ?? null]);
      if (existing) { out.push({ platform, id: existing.id }); continue; } // never duplicate
      const status = acc ? (publishAt && publishAt > new Date() ? "scheduled" : "queued") : "failed";
      const row = await one<{ id: string }>(q,
        `INSERT INTO publications (content_id, version_id, approval_id, platform, account_id, status, idempotency_key, title, description, hashtags, ai_disclosure, scheduled_for, last_error, data_mode)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [a.content_id, a.version_id, a.id, platform, acc?.id ?? null, status, key, meta.title, meta.description, meta.hashtags, meta.ai_disclosure, publishAt,
          acc ? null : `No connected ${platform} account. Connect it, then retry this publication.`, acc?.data_mode ?? "production"]);
      if (acc) await enqueue("publish.run", { publicationId: row.id }, { idempotencyKey: `publish.run:${row.id}`, runAt: publishAt && publishAt > new Date() ? new Date(publishAt.getTime() - 15 * 60_000) : undefined, maxAttempts: 6 }, q);
      out.push({ platform, id: row.id });
    }
  }
  return out;
}

export async function verifyLinkToken(code: string, token: string): Promise<ApprovalRow | null> {
  const a = await maybeOne<ApprovalRow>(db(), `SELECT * FROM approval_requests WHERE code=$1`, [code]);
  if (!a || a.link_token_hash !== sha256(token)) return null;
  return a;
}

export async function getApproval(idOrCode: string) {
  return maybeOne<ApprovalRow>(db(), `SELECT * FROM approval_requests WHERE id::text=$1 OR code=$1`, [idOrCode]);
}

export async function approvalStatus(idOrCode: string) {
  const a = await getApproval(idOrCode);
  if (!a) return null;
  const events = await many(db(), `SELECT at, channel, actor, outcome, detail FROM approval_events WHERE approval_id=$1 ORDER BY at`, [a.id]);
  const publications = await many(db(), `SELECT id, platform, status, platform_video_id, public_url, last_error FROM publications WHERE approval_id=$1`, [a.id]);
  const revisions = await many(db(), `SELECT id, status, instructions, worker_note FROM revision_tasks WHERE approval_id=$1`, [a.id]);
  const { link_token_hash: _omit, ...safe } = a;
  return { ...safe, events, publications, revisions };
}

export async function expireOldApprovals(): Promise<number> {
  const r = await db().query(`UPDATE approval_requests SET status='expired' WHERE status IN ('pending','held') AND expires_at < now() RETURNING id`);
  for (const row of r.rows) await logEvent(db(), row.id, "system", "system", "expired", {}, null, null, null);
  return r.rowCount ?? 0;
}

export { logEvent as logApprovalEvent };
