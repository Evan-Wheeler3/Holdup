import { ContentRegistration, ScriptRevision, Timeline } from "@holdup/contract";
import type { z } from "zod";
import { db, many, maybeOne, one, tx, type Queryable } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { sha256 } from "../lib/crypto.js";
import { mimeFor, putFile } from "../storage/store.js";

export interface ContentRow {
  id: string; code: string; story_id: string | null; working_title: string; final_title: string | null;
  status: string; data_mode: "production" | "mock"; duration_seconds: number | null; playbook_version: number | null;
  [k: string]: unknown;
}

const FIELDS = ["working_title", "final_title", "topic", "category", "intended_audience", "hook_text", "hook_type", "narrative_structure",
  "narration_style", "animation_style", "duration_seconds", "production_date", "playbook_version", "production_time_minutes",
  "estimated_cost_usd", "source_repo", "source_path", "tags", "attributes"] as const;

/** Create or update the master record keyed by story_id (idempotent). */
export async function registerContent(input: z.input<typeof ContentRegistration>, actor: string, opts: { dataMode?: "production" | "mock"; origin?: "produced" | "imported_existing" } = {}): Promise<ContentRow> {
  const c = ContentRegistration.parse(input);
  return tx(async (q) => {
    if (c.playbook_version === undefined) {
      const pb = await maybeOne<{ v: number }>(q, `SELECT max(version_no) v FROM playbook_versions`);
      if (pb?.v) c.playbook_version = pb.v;
    }
    const existing = await maybeOne<ContentRow>(q, `SELECT * FROM content WHERE story_id=$1 FOR UPDATE`, [c.story_id]);
    let row: ContentRow;
    if (existing) {
      const sets: string[] = []; const vals: unknown[] = [];
      for (const f of FIELDS) if ((c as any)[f] !== undefined) { vals.push((c as any)[f]); sets.push(`${f}=$${vals.length}`); }
      vals.push(existing.id);
      row = sets.length ? await one<ContentRow>(q, `UPDATE content SET ${sets.join(",")}, updated_at=now() WHERE id=$${vals.length} RETURNING *`, vals) : existing;
    } else {
      const code = await one<{ code: string }>(q, `SELECT 'HU-' || lpad(nextval('content_code_seq')::text, 4, '0') AS code`);
      const cols = ["code", "story_id", "origin", "data_mode"]; const vals: unknown[] = [code.code, c.story_id, opts.origin ?? "produced", opts.dataMode ?? "production"];
      for (const f of FIELDS) if ((c as any)[f] !== undefined) { cols.push(f); vals.push((c as any)[f]); }
      row = await one<ContentRow>(q, `INSERT INTO content (${cols.join(",")}) VALUES (${vals.map((_, i) => `$${i + 1}`).join(",")}) RETURNING *`, vals);
    }
    for (const s of c.sources ?? []) {
      await q.query(`INSERT INTO content_sources (content_id, claim, url, title, status, retrieved_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [row.id, s.claim, s.url ?? null, s.title ?? null, s.status ?? null, s.retrieved_at ?? null]);
    }
    await audit(actor, existing ? "content.updated" : "content.registered", "content", row.id, { story_id: c.story_id }, q);
    return row;
  });
}

export async function getContent(idOrCode: string, q: Queryable = db()): Promise<ContentRow> {
  const row = await maybeOne<ContentRow>(q, `SELECT * FROM content WHERE id::text=$1 OR code=$1 OR story_id=$1`, [idOrCode]);
  if (!row) throw Object.assign(new Error(`Content not found: ${idOrCode}`), { statusCode: 404 });
  return row;
}

export async function addScriptRevision(contentRef: string, input: z.input<typeof ScriptRevision>, actor: string) {
  const r = ScriptRevision.parse(input);
  const content = await getContent(contentRef);
  const hash = sha256(r.script_text);
  return tx(async (q) => {
    const dup = await maybeOne(q, `SELECT * FROM script_revisions WHERE content_id=$1 AND sha256=$2`, [content.id, hash]);
    if (dup) return { ...dup, duplicate: true };
    const next = await one<{ n: number }>(q, `SELECT COALESCE(max(revision_no),0)+1 AS n FROM script_revisions WHERE content_id=$1`, [content.id]);
    const row = await one(q, `INSERT INTO script_revisions (content_id, revision_no, script_text, emphasis_text, author, note, sha256) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [content.id, next.n, r.script_text, r.emphasis_text ?? null, r.author, r.note ?? null, hash]);
    await audit(actor, "script.revision", "content", content.id, { revision: next.n }, q);
    return { ...row, duplicate: false };
  });
}

/** Replace the timeline for a version (or the content's working timeline if no version yet). */
export async function setTimeline(contentRef: string, input: z.input<typeof Timeline>, actor: string, versionId?: string) {
  const t = Timeline.parse(input);
  const content = await getContent(contentRef);
  return tx(async (q) => {
    await q.query(`DELETE FROM timeline_events WHERE content_id=$1 AND version_id IS NOT DISTINCT FROM $2`, [content.id, versionId ?? null]);
    const rows: unknown[][] = [];
    for (const w of t.words) rows.push(["word", w.start, w.end, w.word, w.line ?? null, {}]);
    for (const l of t.lines) rows.push(["line", l.start, l.end, l.text, l.line, { emph: l.emph ?? [] }]);
    for (const s of t.shots) {
      const { id, a, b, ...rest } = s as any;
      rows.push(["shot", a / t.fps, b / t.fps, rest.label ?? `Shot ${id}`, String(id), { ...rest, frame_a: a, frame_b: b, fps: t.fps }]);
    }
    for (const e of t.events) rows.push([e.kind, e.start_s, e.end_s ?? null, e.label ?? null, e.ref ?? null, e.data ?? {}]);
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const vals: unknown[] = [];
      const ph = chunk.map((r) => { vals.push(content.id, versionId ?? null, ...r); const b = vals.length - 8; return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8})`; });
      await q.query(`INSERT INTO timeline_events (content_id, version_id, kind, start_s, end_s, label, ref, data) VALUES ${ph.join(",")}`, vals);
    }
    const lastWord = t.words.at(-1);
    if (lastWord && !content.duration_seconds) await q.query(`UPDATE content SET duration_seconds=$2 WHERE id=$1`, [content.id, lastWord.end]);
    await audit(actor, "timeline.set", "content", content.id, { counts: { words: t.words.length, lines: t.lines.length, shots: t.shots.length, events: t.events.length } }, q);
    return { words: t.words.length, lines: t.lines.length, shots: t.shots.length, events: t.events.length };
  });
}

/**
 * Register a final render. A new checksum creates a new content version; re-registering the same file is a no-op.
 * A new version supersedes any pending approval (material change → re-approval required).
 */
export async function registerRender(contentRef: string, filePath: string, actor: string, opts: { durationSeconds?: number; notes?: string; width?: number; height?: number } = {}) {
  const content = await getContent(contentRef);
  const stored = await putFile(filePath, `${content.code}/render`);
  return tx(async (q) => {
    const existing = await maybeOne(q, `SELECT * FROM content_versions WHERE content_id=$1 AND render_sha256=$2`, [content.id, stored.sha256]);
    if (existing) return { version: existing, created: false, sha256: stored.sha256 };
    const n = await one<{ n: number }>(q, `SELECT COALESCE(max(version_no),0)+1 n FROM content_versions WHERE content_id=$1`, [content.id]);
    const version = await one(q, `INSERT INTO content_versions (content_id, version_no, render_sha256, duration_seconds, notes) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [content.id, n.n, stored.sha256, opts.durationSeconds ?? null, opts.notes ?? null]);
    await q.query(`INSERT INTO assets (content_id, version_id, kind, storage_key, sha256, bytes, mime, width, height, meta) VALUES ($1,$2,'render',$3,$4,$5,$6,$7,$8,$9)
                   ON CONFLICT (content_id, kind, sha256, timestamp_s) DO NOTHING`,
      [content.id, version.id, stored.key, stored.sha256, stored.bytes, mimeFor(filePath), opts.width ?? null, opts.height ?? null, { duration_s: opts.durationSeconds }]);
    const superseded = await q.query(`UPDATE approval_requests SET status='superseded', decided_at=now(), decision=$2 WHERE content_id=$1 AND status IN ('pending','held') RETURNING id`,
      [content.id, { reason: `superseded by render v${n.n}` }]);
    for (const r of superseded.rows) await q.query(`INSERT INTO approval_events (approval_id, channel, actor, outcome, detail) VALUES ($1,'system','system','superseded',$2)`, [r.id, { version: n.n }]);
    await q.query(`UPDATE content SET status='rendered', duration_seconds=COALESCE($2, duration_seconds), updated_at=now() WHERE id=$1`, [content.id, opts.durationSeconds ?? null]);
    await audit(actor, "render.registered", "content", content.id, { version: n.n, sha256: stored.sha256 }, q);
    return { version, created: true, sha256: stored.sha256 };
  });
}

export interface AssetInput {
  kind: "frame" | "motion_frames" | "motion_clip" | "contact_sheet" | "thumbnail" | "manifest" | "audio" | "other";
  timestamp_s?: number; sampling_interval_s?: number; shot_ref?: string; width?: number; height?: number; meta?: Record<string, unknown>;
}
export async function addAsset(contentRef: string, filePath: string, a: AssetInput, versionId: string | null, q: Queryable = db()) {
  const content = await getContent(contentRef, q);
  const stored = await putFile(filePath, `${content.code}/${a.kind}`);
  const row = await maybeOne(q, `INSERT INTO assets (content_id, version_id, kind, storage_key, sha256, bytes, mime, width, height, timestamp_s, sampling_interval_s, shot_ref, meta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (content_id, kind, sha256, timestamp_s) DO NOTHING RETURNING *`,
    [content.id, versionId, a.kind, stored.key, stored.sha256, stored.bytes, mimeFor(filePath), a.width ?? null, a.height ?? null, a.timestamp_s ?? null, a.sampling_interval_s ?? null, a.shot_ref ?? null, a.meta ?? {}]);
  return row ?? (await one(q, `SELECT * FROM assets WHERE content_id=$1 AND kind=$2 AND sha256=$3 AND timestamp_s IS NOT DISTINCT FROM $4`, [content.id, a.kind, stored.sha256, a.timestamp_s ?? null]));
}

export async function latestVersion(contentId: string, q: Queryable = db()) {
  return maybeOne<{ id: string; version_no: number; render_sha256: string; duration_seconds: number | null }>(q,
    `SELECT * FROM content_versions WHERE content_id=$1 ORDER BY version_no DESC LIMIT 1`, [contentId]);
}

export async function renderAsset(versionId: string, q: Queryable = db()) {
  return maybeOne<{ storage_key: string; bytes: number; mime: string; sha256: string }>(q, `SELECT * FROM assets WHERE version_id=$1 AND kind='render' LIMIT 1`, [versionId]);
}

export async function listContent(opts: { includeMock?: boolean } = {}) {
  return many(db(), `SELECT c.*, (SELECT count(*) FROM publications p WHERE p.content_id=c.id AND p.status IN ('published','imported')) AS published_count
                     FROM content c WHERE ($1 OR c.data_mode='production') ORDER BY c.created_at DESC`, [opts.includeMock ?? false]);
}
