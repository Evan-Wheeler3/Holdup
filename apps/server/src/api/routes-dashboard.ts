import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { home, health, overview, videoTable } from "../analytics/dashboard.js";
import { businessSummary, monetizationProgress, revenueScenario } from "../business/monetization.js";
import { getContent } from "../content/service.js";
import { db, many, maybeOne, one } from "../db/pool.js";
import { compareRetention, diagnosePublication } from "../diagnostics/retention.js";
import { audit } from "../lib/audit.js";
import { getSetting, setSetting } from "../lib/settings.js";
import { pathForKey } from "../storage/store.js";
import { httpError, need } from "./app.js";
import { streamFile } from "./stream.js";

const bool = (v: unknown) => v === "1" || v === "true";

export async function registerDashboardRoutes(app: FastifyInstance) {
  const read = { preHandler: need("read") };
  const owner = { preHandler: need("owner") };

  app.get("/api/dashboard/home", read, async (req) => {
    const q = req.query as any;
    return home(q.range ?? "30d", bool(q.mock));
  });
  app.get("/api/dashboard/overview", read, async (req) => {
    const q = req.query as any;
    return overview(q.range ?? "30d", { from: q.from, to: q.to, includeMock: bool(q.mock) });
  });
  app.get("/api/videos", read, async (req) => {
    const q = req.query as any;
    return videoTable({ platform: q.platform, includeMock: bool(q.mock) });
  });
  app.get("/api/system/health", read, async () => health());
  app.get("/api/monetization", read, async () => monetizationProgress());
  app.get("/api/business", read, async (req) => {
    const q = req.query as any;
    const to = q.to ?? new Date().toISOString().slice(0, 10);
    const from = q.from ?? `${to.slice(0, 4)}-01-01`;
    return businessSummary(from, to);
  });
  app.post("/api/business/scenario", read, async (req) => {
    const b = z.object({ annual_target_usd: z.number().positive(), rpm_per_1000_engaged: z.number().positive(), videos_per_day: z.number().positive() }).parse(req.body);
    return revenueScenario(b);
  });
  app.post("/api/revenue", owner, async (req) => {
    const b = z.object({ platform: z.string(), kind: z.enum(["actual", "estimated"]), period_start: z.string(), period_end: z.string(), amount_usd: z.number(), content_id: z.string().uuid().optional(), source: z.string(), notes: z.string().optional() }).parse(req.body);
    const row = await one(db(), `INSERT INTO revenue_entries (platform, kind, period_start, period_end, amount_usd, content_id, source, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [b.platform, b.kind, b.period_start, b.period_end, b.amount_usd, b.content_id ?? null, b.source, b.notes ?? null]);
    await audit("owner", "revenue.entry", "revenue_entry", row.id, b);
    return row;
  });
  app.post("/api/expenses", owner, async (req) => {
    const b = z.object({ day: z.string(), category: z.string(), amount_usd: z.number(), content_id: z.string().uuid().optional(), notes: z.string().optional() }).parse(req.body);
    return one(db(), `INSERT INTO expenses (day, category, amount_usd, content_id, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [b.day, b.category, b.amount_usd, b.content_id ?? null, b.notes ?? null]);
  });
  app.post("/api/sponsorships", owner, async (req) => {
    const b = z.object({ sponsor: z.string(), status: z.enum(["lead", "negotiating", "contracted", "delivered", "paid", "lost"]), amount_usd: z.number().optional(), deliverables: z.string().optional(), due_date: z.string().optional(), notes: z.string().optional() }).parse(req.body);
    return one(db(), `INSERT INTO sponsorships (sponsor, status, amount_usd, deliverables, due_date, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [b.sponsor, b.status, b.amount_usd ?? null, b.deliverables ?? null, b.due_date ?? null, b.notes ?? null]);
  });

  // ── Content library ──
  app.get("/api/content", read, async (req) => {
    const q = req.query as any;
    return many(db(), `SELECT c.*, (SELECT max(version_no) FROM content_versions v WHERE v.content_id=c.id) latest_version,
        (SELECT json_agg(json_build_object('platform', p.platform, 'status', p.status, 'url', p.public_url)) FROM publications p WHERE p.content_id=c.id) publications
      FROM content c WHERE ($1 OR c.data_mode='production') ORDER BY c.created_at DESC`, [bool(q.mock)]);
  });
  app.get("/api/content/:ref", read, async (req) => {
    const c = await getContent((req.params as any).ref);
    const [versions, scripts, sources, assets, timeline, publications, approvals, experiments] = await Promise.all([
      many(db(), `SELECT * FROM content_versions WHERE content_id=$1 ORDER BY version_no`, [c.id]),
      many(db(), `SELECT id, revision_no, author, note, created_at, length(script_text) chars, script_text FROM script_revisions WHERE content_id=$1 ORDER BY revision_no`, [c.id]),
      many(db(), `SELECT * FROM content_sources WHERE content_id=$1`, [c.id]),
      many(db(), `SELECT id, version_id, kind, mime, bytes, width, height, timestamp_s, sampling_interval_s, shot_ref, meta, sha256 FROM assets WHERE content_id=$1 ORDER BY kind, timestamp_s NULLS FIRST`, [c.id]),
      many(db(), `SELECT kind, start_s, end_s, label, ref, data FROM timeline_events WHERE content_id=$1 ORDER BY start_s, kind, id`, [c.id]),
      many(db(), `SELECT * FROM publications WHERE content_id=$1 ORDER BY created_at`, [c.id]),
      many(db(), `SELECT id, code, status, version_id, created_at, expires_at, decided_at, decision, proposal FROM approval_requests WHERE content_id=$1 ORDER BY created_at`, [c.id]),
      many(db(), `SELECT e.code, ea.arm, e.primary_variable, e.status FROM experiment_assignments ea JOIN experiments e ON e.id=ea.experiment_id WHERE ea.content_id=$1`, [c.id]),
    ]);
    return { content: c, versions, scripts, sources, assets, timeline, publications, approvals, experiments };
  });
  app.get("/api/assets/:id/file", read, async (req, reply) => {
    const a = await maybeOne<{ storage_key: string; mime: string }>(db(), `SELECT storage_key, mime FROM assets WHERE id=$1`, [(req.params as any).id]);
    if (!a) throw httpError(404, "asset not found");
    return streamFile(req, reply, pathForKey(a.storage_key), a.mime ?? "application/octet-stream");
  });

  // ── Per-publication analytics & diagnostics ──
  app.get("/api/publications/:id/analytics", read, async (req) => {
    const id = (req.params as any).id;
    const [snapshots, daily, retention, events] = await Promise.all([
      many(db(), `SELECT * FROM analytics_snapshots WHERE publication_id=$1 ORDER BY collected_at`, [id]),
      many(db(), `SELECT day::text, metrics, source FROM video_daily_metrics WHERE publication_id=$1 ORDER BY day`, [id]),
      many(db(), `SELECT collected_at, period_start, period_end, granularity, source, points FROM retention_curves WHERE publication_id=$1 ORDER BY collected_at DESC LIMIT 1`, [id]),
      many(db(), `SELECT at, event, detail FROM publication_events WHERE publication_id=$1 ORDER BY at`, [id]),
    ]);
    return { snapshots, daily, retention: retention[0] ?? null, events };
  });
  app.get("/api/publications/:id/diagnostics", read, async (req) => diagnosePublication((req.params as any).id));
  app.get("/api/compare/retention", read, async (req) => {
    const ids = String((req.query as any).ids ?? "").split(",").filter(Boolean);
    return compareRetention(ids);
  });
  app.post("/api/publications/:id/manual-metrics", owner, async (req) => {
    const id = (req.params as any).id;
    const b = z.object({ metrics: z.record(z.number()), note: z.string().optional(), as_of: z.string().datetime().optional() }).parse(req.body);
    const pub = await one<any>(db(), `SELECT platform, published_at FROM publications WHERE id=$1`, [id]);
    const asOf = b.as_of ? new Date(b.as_of) : new Date();
    await db().query(`INSERT INTO analytics_snapshots (publication_id, platform, schedule_label, requested_at, collected_at, age_hours_at_collection, freshness, api_status, metrics, source, note)
      VALUES ($1,$2,'manual',$3,$3,$4,'lifetime','ok',$5,'manual',$6)`, [id, pub.platform, asOf, pub.published_at ? (asOf.getTime() - new Date(pub.published_at).getTime()) / 3600_000 : null, b.metrics, b.note ?? "entered from YouTube Studio"]);
    return { ok: true };
  });

  // ── Emergency controls & settings ──
  app.post("/api/system/pause", owner, async (req) => {
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body);
    await setSetting("publishing_paused", paused, "owner");
    await audit("owner", paused ? "system.publishing_paused" : "system.publishing_resumed", null, null, {});
    return { publishing_paused: paused };
  });
  app.get("/api/settings", read, async () => many(db(), `SELECT key, value, updated_at, updated_by FROM system_settings ORDER BY key`));
  app.put("/api/settings/:key", owner, async (req) => {
    const key = (req.params as any).key;
    const allowed = ["approval_ttl_hours", "analytics_offsets_minutes", "analytics_long_term_interval_days", "auto_rule_promotion", "budgets", "default_platforms", "timezone"];
    if (!allowed.includes(key)) throw httpError(400, "setting not editable here");
    const value = (req.body as any)?.value;
    if (key === "analytics_offsets_minutes" && !(Array.isArray(value) && value.every((v) => Number.isInteger(v) && v > 0))) throw httpError(400, "offsets must be positive integers (minutes)");
    await setSetting(key, value, "owner");
    await audit("owner", "settings.updated", "setting", key, { value });
    return { key, value: await getSetting(key, null) };
  });
  app.get("/api/audit", owner, async (req) => many(db(), `SELECT * FROM audit_log ORDER BY at DESC LIMIT $1`, [Math.min(500, Number((req.query as any).limit ?? 200))]));
  app.get("/api/approvals", read, async () => many(db(), `SELECT a.id, a.code, a.status, a.created_at, a.expires_at, a.decided_at, a.decision, c.working_title, c.code content_code FROM approval_requests a JOIN content c ON c.id=a.content_id ORDER BY a.created_at DESC LIMIT 200`));
  app.get("/api/publications", read, async () => many(db(), `SELECT p.id, p.platform, p.status, p.title, p.scheduled_for, p.published_at, p.public_url, p.attempts, p.last_error, c.code FROM publications p JOIN content c ON c.id=p.content_id WHERE p.status <> 'imported' ORDER BY p.created_at DESC LIMIT 200`));
  app.get("/api/jobs", owner, async () => many(db(), `SELECT id, type, status, attempts, max_attempts, run_at, last_error, updated_at FROM jobs WHERE status IN ('queued','running','dead','failed') ORDER BY run_at LIMIT 300`));
}
