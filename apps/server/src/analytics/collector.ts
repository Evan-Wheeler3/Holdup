import { getAdapter } from "../adapters/registry.js";
import { isoDay } from "../adapters/http.js";
import { PlatformApiError, type HttpClient } from "../adapters/types.js";
import { contextFor, getAccount } from "../auth/accounts.js";
import { db, many, maybeOne, one } from "../db/pool.js";
import { enqueue, RetryLaterError } from "../jobs/queue.js";
import { getSetting } from "../lib/settings.js";

export const DEFAULT_OFFSETS_MIN = [60, 180, 300, 600, 720, 1440, 2160, 2880, 4320, 10080, 20160, 43200, 86400, 129600];

export function offsetLabel(min: number): string {
  if (min < 1440) return `${min / 60}h`;
  if (min % 1440 === 0) return `${min / 1440}d`;
  return `${min / 60}h`;
}

/** Create one durable job per configured offset. Idempotent per (publication, offset). */
export async function scheduleSnapshots(publicationId: string, publishedAt: Date): Promise<number> {
  const offsets = await getSetting<number[]>("analytics_offsets_minutes", DEFAULT_OFFSETS_MIN);
  let n = 0;
  for (const off of offsets) {
    const runAt = new Date(publishedAt.getTime() + off * 60_000);
    const r = await enqueue("analytics.snapshot", { publicationId, label: offsetLabel(off), requestedAt: runAt.toISOString() },
      { runAt, idempotencyKey: `snap:${publicationId}:${off}`, maxAttempts: 4 });
    if (r.created) n++;
  }
  return n;
}

const DELAY_TOLERANCE_MS = 30 * 60_000;

/**
 * Take a snapshot. Always appends; never overwrites. On failure an error row is written (so the gap is visible)
 * and the job retries; the retried row is flagged `delayed`.
 */
export async function takeSnapshot(publicationId: string, label: string, requestedAt: Date, http: HttpClient = fetch) {
  const pub = await one<any>(db(), `SELECT * FROM publications WHERE id=$1`, [publicationId]);
  if (!pub.platform_video_id || !pub.account_id) return { skipped: "not published" };
  const adapter = getAdapter(pub.platform);
  const ctx = contextFor(await getAccount(pub.account_id), http);
  const prev = await maybeOne<{ metrics: Record<string, number> }>(db(),
    `SELECT metrics FROM analytics_snapshots WHERE publication_id=$1 AND api_status IN ('ok','partial') ORDER BY collected_at DESC LIMIT 1`, [publicationId]);
  const ageHours = pub.published_at ? (Date.now() - new Date(pub.published_at).getTime()) / 3600_000 : null;
  try {
    const snap = await adapter.getVideoSnapshot(ctx, pub.platform_video_id);
    const unchanged = Boolean(prev) && JSON.stringify(sortObj(prev!.metrics)) === JSON.stringify(sortObj(snap.metrics));
    const delayed = Date.now() - requestedAt.getTime() > DELAY_TOLERANCE_MS;
    await db().query(
      `INSERT INTO analytics_snapshots (publication_id, platform, schedule_label, requested_at, age_hours_at_collection, reporting_period_start, reporting_period_end,
         freshness, api_status, metrics, missing_metrics, unchanged, delayed, source, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [publicationId, pub.platform, label, requestedAt, ageHours, snap.periodStart ?? pub.published_at, snap.periodEnd ?? new Date(),
        snap.freshness, snap.apiStatus, snap.metrics, snap.missing, unchanged, delayed, adapter.dataMode === "mock" ? "mock" : "api", snap.note ?? null]);
    return { metrics: snap.metrics, unchanged, delayed };
  } catch (e) {
    const err = e as PlatformApiError;
    await db().query(
      `INSERT INTO analytics_snapshots (publication_id, platform, schedule_label, requested_at, age_hours_at_collection, freshness, api_status, metrics, missing_metrics, delayed, source, note)
       VALUES ($1,$2,$3,$4,$5,'unknown',$6,'{}','{}',true,$7,$8)`,
      [publicationId, pub.platform, label, requestedAt, ageHours, err.kind === "quota" ? "quota_exhausted" : "error", adapter.dataMode === "mock" ? "mock" : "api", (e as Error).message.slice(0, 500)]);
    if (e instanceof PlatformApiError && err.kind === "quota") throw new RetryLaterError(err.message, 3600);
    throw e;
  }
}

function sortObj(o: Record<string, number>) { return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))); }

/**
 * Daily sweep: pull the platform's own daily series + retention for every live publication (backfilling from
 * publish date), channel counters, and weekly long-term snapshots for videos older than the last offset.
 */
/** Calendar day (YYYY-MM-DD) in America/Los_Angeles, the day boundary platform analytics reports use. */
export const analyticsDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(d);

export async function dailySweep(http: HttpClient = fetch) {
  const pubs = await many<any>(db(), `SELECT p.* FROM publications p JOIN platform_accounts a ON a.id=p.account_id
    WHERE p.status IN ('published','imported') AND p.platform_video_id IS NOT NULL AND a.status='connected'`);
  const longTermDays = await getSetting<number>("analytics_long_term_interval_days", 7);
  const offsets = await getSetting<number[]>("analytics_offsets_minutes", DEFAULT_OFFSETS_MIN);
  const lastOffsetH = Math.max(...offsets) / 60;
  const today = new Date();
  let daily = 0, retention = 0, longTerm = 0, errors: string[] = [];
  for (const p of pubs) {
    const adapter = getAdapter(p.platform);
    const ctx = contextFor(await getAccount(p.account_id), http);
    // Platform analytics days are Pacific (YouTube Analytics, Meta insights). Starting from the UTC date dropped the
    // publish day — where a Short gets most of its views — for anything published after ~4-5 pm Pacific.
    const start = analyticsDay(new Date(p.published_at ?? p.created_at));
    const end = isoDay(today);
    try {
      if (adapter.getVideoDaily) {
        const rows = await adapter.getVideoDaily(ctx, p.platform_video_id, start, end);
        for (const r of rows) {
          await db().query(`INSERT INTO video_daily_metrics (publication_id, day, metrics, source) VALUES ($1,$2,$3,$4)
            ON CONFLICT (publication_id, day, source) DO UPDATE SET metrics=EXCLUDED.metrics, collected_at=now()`, [p.id, r.day, r.metrics, adapter.dataMode === "mock" ? "mock" : "api"]);
          daily++;
        }
      }
      if (adapter.getRetention && adapter.capabilities.retentionAnalytics.supported === true) {
        const curve = await adapter.getRetention(ctx, p.platform_video_id, start, end);
        if (curve) {
          await db().query(`INSERT INTO retention_curves (publication_id, period_start, period_end, points, granularity, source) VALUES ($1,$2,$3,$4,$5,$6)`,
            [p.id, curve.periodStart ?? start, curve.periodEnd ?? end, JSON.stringify(curve.points), curve.granularity, adapter.dataMode === "mock" ? "mock" : "api"]);
          retention++;
        }
      }
      const ageH = (Date.now() - new Date(p.published_at ?? p.created_at).getTime()) / 3600_000;
      if (ageH > lastOffsetH) {
        const last = await maybeOne<{ at: Date }>(db(), `SELECT max(collected_at) at FROM analytics_snapshots WHERE publication_id=$1`, [p.id]);
        if (!last?.at || Date.now() - new Date(last.at).getTime() > longTermDays * 86400_000) {
          await takeSnapshot(p.id, "long_term", new Date(), http);
          longTerm++;
        }
      }
    } catch (e) {
      errors.push(`${p.platform}/${p.platform_video_id}: ${(e as Error).message}`);
      if (e instanceof PlatformApiError && e.kind === "quota") break; // stop for today; tomorrow's sweep continues
    }
  }
  const channel = await collectChannelMetrics(http);
  return { publications: pubs.length, daily, retention, longTerm, channel, errors };
}

export async function collectChannelMetrics(http: HttpClient = fetch) {
  const accounts = await many<any>(db(), `SELECT * FROM platform_accounts WHERE status='connected'`);
  const out: string[] = [];
  for (const acc of accounts) {
    const adapter = getAdapter(acc.platform);
    const ctx = contextFor(acc, http);
    try {
      const s = await adapter.getAccountSnapshot(ctx);
      await db().query(`INSERT INTO channel_snapshots (account_id, metrics, freshness, source) VALUES ($1,$2,$3,$4)`, [acc.id, s.metrics, s.freshness, adapter.dataMode === "mock" ? "mock" : "api"]);
      if (adapter.getAccountDaily) {
        const end = isoDay(new Date());
        const start = isoDay(new Date(Date.now() - 120 * 86400_000));
        for (const r of await adapter.getAccountDaily(ctx, start, end)) {
          await db().query(`INSERT INTO channel_daily_metrics (account_id, day, metrics, source) VALUES ($1,$2,$3,$4)
            ON CONFLICT (account_id, day, source) DO UPDATE SET metrics=EXCLUDED.metrics, collected_at=now()`, [acc.id, r.day, r.metrics, adapter.dataMode === "mock" ? "mock" : "api"]);
        }
      }
      out.push(`${acc.platform}: ok`);
    } catch (e) { out.push(`${acc.platform}: ${(e as Error).message}`); }
  }
  return out;
}

/**
 * Discover existing videos on each connected account and attach them to master content records
 * (creating `imported_existing` records for videos the platform doesn't know about yet).
 */
export async function discoverContent(http: HttpClient = fetch) {
  const accounts = await many<any>(db(), `SELECT * FROM platform_accounts WHERE status='connected'`);
  let created = 0, linked = 0;
  for (const acc of accounts) {
    const adapter = getAdapter(acc.platform);
    if (!adapter.capabilities.contentDiscovery.supported) continue;
    const videos = await adapter.listContent(contextFor(acc, http));
    for (const v of videos) {
      const exists = await maybeOne(db(), `SELECT id FROM publications WHERE platform=$1 AND platform_video_id=$2`, [acc.platform, v.platformVideoId]);
      if (exists) continue;
      // Link to a pending manual-upload publication with the same title, if one exists (manual publish fallback).
      const manual = await maybeOne<{ id: string }>(db(), `SELECT id FROM publications WHERE platform=$1 AND account_id=$2 AND platform_video_id IS NULL AND status IN ('queued','failed') AND lower(title)=lower($3)`, [acc.platform, acc.id, v.title]);
      if (manual) {
        await db().query(`UPDATE publications SET platform_video_id=$2, public_url=$3, status='published', published_at=$4, metadata=metadata || '{"linked_by":"discovery"}', updated_at=now() WHERE id=$1`, [manual.id, v.platformVideoId, v.url ?? null, v.publishedAt]);
        await scheduleSnapshots(manual.id, new Date(v.publishedAt));
        linked++;
        continue;
      }
      const storyId = `import-${acc.platform}-${v.platformVideoId}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 80);
      const c = await one<{ id: string }>(db(),
        `INSERT INTO content (code, story_id, working_title, final_title, duration_seconds, origin, data_mode, status, production_date)
         VALUES ('HU-' || lpad(nextval('content_code_seq')::text, 4, '0'), $1, $2, $2, $3, 'imported_existing', $4, 'published', $5)
         ON CONFLICT (story_id) DO UPDATE SET final_title=EXCLUDED.final_title RETURNING id`,
        [storyId, v.title || v.platformVideoId, v.durationSeconds ?? null, acc.data_mode, v.publishedAt?.slice(0, 10) ?? null]);
      await db().query(`INSERT INTO publications (content_id, platform, account_id, status, idempotency_key, platform_video_id, public_url, title, description, published_at, privacy, data_mode, metadata)
        VALUES ($1,$2,$3,'imported',$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
        [c.id, acc.platform, acc.id, `import:${acc.platform}:${v.platformVideoId}`, v.platformVideoId, v.url ?? null, v.title, v.description ?? null, v.publishedAt, v.privacy ?? null, acc.data_mode, { is_short_inferred: v.isShort }]);
      created++;
    }
  }
  return { created, linked };
}
