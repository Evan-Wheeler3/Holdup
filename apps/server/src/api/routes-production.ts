import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { listRevisionTasks, updateRevisionTask } from "../approvals/revisions.js";
import { approvalStatus, createApproval } from "../approvals/service.js";
import { addAsset, addScriptRevision, getContent, registerContent, registerRender, setTimeline } from "../content/service.js";
import { probeDuration } from "../content/package.js";
import { db, many } from "../db/pool.js";
import { diagnosePublication } from "../diagnostics/retention.js";
import { enqueue } from "../jobs/queue.js";
import { retryPublication } from "../publishing/orchestrator.js";
import { audit } from "../lib/audit.js";
import { sendOwnerNotice } from "../approvals/notify.js";
import { httpError, need } from "./app.js";

const actorOf = (req: FastifyRequest) => req.principal?.name ?? "unknown";

/** Receive a single multipart file to a temp path; fields come back alongside. */
async function receiveUpload(req: FastifyRequest): Promise<{ path: string; fields: Record<string, string>; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "holdup-up-"));
  const cleanup = () => rm(dir, { recursive: true, force: true });
  const fields: Record<string, string> = {};
  let path = "";
  for await (const part of req.parts()) {
    if (part.type === "file") {
      const safe = part.filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80) || "upload.bin";
      path = join(dir, safe);
      await pipeline(part.file, createWriteStream(path));
      if (part.file.truncated) { await cleanup(); throw httpError(413, "file too large"); }
    } else fields[part.fieldname] = String(part.value);
  }
  if (!path) { await cleanup(); throw httpError(400, "no file in upload"); }
  return { path, fields, cleanup };
}

export async function registerProductionRoutes(app: FastifyInstance) {
  const prod = { preHandler: need("production") };

  app.post("/api/content", prod, async (req) => registerContent(req.body as any, actorOf(req)));
  app.patch("/api/content/:ref", prod, async (req) => {
    const c = await getContent((req.params as any).ref);
    return registerContent({ ...(req.body as any), story_id: c.story_id, working_title: (req.body as any)?.working_title ?? c.working_title }, actorOf(req));
  });
  app.post("/api/content/:ref/scripts", prod, async (req) => addScriptRevision((req.params as any).ref, req.body as any, actorOf(req)));
  app.put("/api/content/:ref/timeline", prod, async (req) => setTimeline((req.params as any).ref, req.body as any, actorOf(req)));

  /** Final render. Creates a new version when the checksum is new, then queues automatic package extraction. */
  app.post("/api/content/:ref/render", prod, async (req) => {
    const { path, fields, cleanup } = await receiveUpload(req);
    try {
      const info = await probeDuration(path).catch(() => null);
      const r = await registerRender((req.params as any).ref, path, actorOf(req), { durationSeconds: info?.duration, width: info?.width, height: info?.height, notes: fields.notes });
      if (r.created) await enqueue("package.extract", { versionId: r.version.id }, { idempotencyKey: `package.extract:${r.version.id}`, maxAttempts: 3 });
      return { version_id: r.version.id, version_no: r.version.version_no, sha256: r.sha256, created: r.created, duration_s: info?.duration ?? null, package_extraction: r.created ? "queued" : "already done for this checksum" };
    } finally { await cleanup(); }
  });

  app.post("/api/content/:ref/assets", prod, async (req) => {
    const { path, fields, cleanup } = await receiveUpload(req);
    try {
      const kind = z.enum(["frame", "motion_frames", "motion_clip", "contact_sheet", "thumbnail", "manifest", "audio", "other"]).parse(fields.kind);
      const num = (k: string) => (fields[k] !== undefined && fields[k] !== "" ? Number(fields[k]) : undefined);
      return addAsset((req.params as any).ref, path, { kind, timestamp_s: num("timestamp_s"), sampling_interval_s: num("sampling_interval_s"), shot_ref: fields.shot_ref, meta: fields.meta ? JSON.parse(fields.meta) : {} }, fields.version_id ?? null);
    } finally { await cleanup(); }
  });

  app.post("/api/content/:ref/approval", prod, async (req) => {
    const r = await createApproval((req.params as any).ref, req.body as any, actorOf(req));
    // The link token is only emailed to the owner; it is never returned to API callers.
    return { approval_id: r.approval.id, code: r.approval.code, status: r.approval.status, expires_at: r.approval.expires_at, notification: "queued (email to owner)" };
  });
  app.get("/api/approvals/:code", prod, async (req) => {
    const s = await approvalStatus((req.params as any).code);
    if (!s) throw httpError(404, "approval not found");
    return s;
  });

  app.get("/api/revisions", prod, async (req) => listRevisionTasks((req.query as any).status));
  app.patch("/api/revisions/:id", prod, async (req) => {
    const b = z.object({ status: z.enum(["in_progress", "completed", "failed", "cannot_run"]), note: z.string() }).parse(req.body);
    return updateRevisionTask((req.params as any).id, b.status, b.note, actorOf(req));
  });

  /** Re-time an approved publication that has not been uploaded yet. Owner is notified; audit-logged. */
  app.post("/api/publications/:id/schedule", prod, async (req) => {
    const { publish_at } = z.object({ publish_at: z.string().datetime() }).parse(req.body);
    const when = new Date(publish_at);
    if (when.getTime() < Date.now() + 5 * 60_000) throw httpError(400, "publish_at must be at least 5 minutes in the future");
    const r = await db().query(`UPDATE publications SET scheduled_for=$2, status='scheduled', updated_at=now() WHERE id=$1 AND platform_video_id IS NULL AND status IN ('queued','scheduled') RETURNING id, title, platform`, [(req.params as any).id, when]);
    if (!r.rowCount) throw httpError(409, "Only approved publications that have not been uploaded can be rescheduled");
    const pub = r.rows[0];
    const n = (await db().query(`SELECT count(*)::int n FROM jobs WHERE type='publish.run' AND payload->>'publicationId'=$1`, [pub.id])).rows[0].n;
    await db().query(`UPDATE jobs SET status='cancelled', updated_at=now() WHERE type='publish.run' AND status='queued' AND payload->>'publicationId'=$1`, [pub.id]);
    await enqueue("publish.run", { publicationId: pub.id }, { idempotencyKey: `publish.run:${pub.id}:sched${n}`, runAt: new Date(when.getTime() - 15 * 60_000), maxAttempts: 6 });
    await audit(actorOf(req), "publication.rescheduled", "publication", pub.id, { publish_at });
    await sendOwnerNotice(`Rescheduled: ${pub.title}`, `${pub.platform} publication moved to ${when.toUTCString()} by ${actorOf(req)}.`).catch(() => {});
    return { id: pub.id, scheduled_for: when.toISOString() };
  });

  app.post("/api/publications/:id/retry", { preHandler: need("owner") }, async (req) => retryPublication((req.params as any).id, "owner"));

  /** Targeted analytics for one content item (all its publications) — small payload for Claude's context. */
  app.get("/api/content/:ref/performance", prod, async (req) => {
    const c = await getContent((req.params as any).ref);
    const pubs = await many(db(), `SELECT id, platform, status, public_url, published_at FROM publications WHERE content_id=$1`, [c.id]);
    const out = [];
    for (const p of pubs as any[]) {
      const latest = await many(db(), `SELECT schedule_label, collected_at, age_hours_at_collection, metrics, freshness, delayed, unchanged FROM analytics_snapshots WHERE publication_id=$1 AND api_status IN ('ok','partial') ORDER BY collected_at DESC LIMIT 3`, [p.id]);
      const daily = await many(db(), `SELECT day::text, metrics FROM video_daily_metrics WHERE publication_id=$1 ORDER BY day DESC LIMIT 14`, [p.id]);
      out.push({ ...p, latest_snapshots: latest, recent_daily: daily });
    }
    return { content: { code: c.code, title: c.final_title ?? c.working_title }, publications: out };
  });
  app.get("/api/content/:ref/retention", prod, async (req) => {
    const c = await getContent((req.params as any).ref);
    const pubs = await many<{ id: string }>(db(), `SELECT id FROM publications WHERE content_id=$1 AND platform_video_id IS NOT NULL`, [c.id]);
    const diags = [];
    for (const p of pubs) { const d: any = await diagnosePublication(p.id); delete d.series; diags.push(d); }
    return diags;
  });
}
