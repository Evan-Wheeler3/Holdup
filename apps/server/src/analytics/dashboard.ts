import { allAdapters } from "../adapters/registry.js";
import { PLANNED } from "../adapters/planned.js";
import { config } from "../config.js";
import { db, many, maybeOne } from "../db/pool.js";
import { activeExperiments } from "../learning/experiments.js";
import { getSetting } from "../lib/settings.js";
import { linkReachable } from "../approvals/notify.js";

export const RANGES: Record<string, number | null> = { "24h": 1, "7d": 7, "30d": 30, "90d": 90, "365d": 365, lifetime: null };

function rangeStart(range: string, from?: string): string | null {
  if (from) return from;
  const d = RANGES[range];
  if (d === undefined || d === null) return null;
  return new Date(Date.now() - d * 86400_000).toISOString().slice(0, 10);
}

/**
 * Platform totals for the range. Each platform is reported separately with its own metric definitions;
 * nothing is summed across platforms.
 */
export async function overview(range = "30d", opts: { from?: string; to?: string; includeMock?: boolean } = {}) {
  const start = rangeStart(range, opts.from);
  const end = opts.to ?? new Date().toISOString().slice(0, 10);
  const modes = opts.includeMock ? ["production", "mock"] : ["production"];
  const accounts = await many<any>(db(), `SELECT * FROM platform_accounts WHERE data_mode = ANY($1) ORDER BY platform`, [modes]);
  const platforms = [];
  for (const acc of accounts) {
    const daily = await many<{ day: string; metrics: Record<string, number> }>(db(),
      `SELECT day::text, metrics FROM channel_daily_metrics WHERE account_id=$1 AND ($2::date IS NULL OR day >= $2) AND day <= $3 ORDER BY day`, [acc.id, start, end]);
    const totals: Record<string, number> = {};
    for (const r of daily) for (const [k, v] of Object.entries(r.metrics)) if (!["avg_view_duration_s", "avg_pct_viewed"].includes(k)) totals[k] = (totals[k] ?? 0) + Number(v);
    const viewsTotal = totals.views ?? 0;
    if (daily.length && viewsTotal > 0) {
      const wsum = (k: string) => daily.reduce((a, r) => a + Number(r.metrics[k] ?? 0) * Number(r.metrics.views ?? 0), 0) / viewsTotal;
      if (daily.some((r) => r.metrics.avg_view_duration_s !== undefined)) totals.avg_view_duration_s = wsum("avg_view_duration_s");
      if (daily.some((r) => r.metrics.avg_pct_viewed !== undefined)) totals.avg_pct_viewed = wsum("avg_pct_viewed");
      const eng = (totals.likes ?? 0) + (totals.comments ?? 0) + (totals.shares ?? 0);
      totals.engagement_rate = eng / viewsTotal;
      if (totals.engaged_views !== undefined) totals.engaged_view_ratio = totals.engaged_views / viewsTotal;
      if (totals.estimated_revenue_usd !== undefined && totals.engaged_views) totals.estimated_rpm_engaged = (totals.estimated_revenue_usd / totals.engaged_views) * 1000;
    }
    // Lifetime-only platforms (Facebook): latest snapshot per publication published within range.
    const lifetime = await many<{ metrics: Record<string, number> }>(db(), `SELECT DISTINCT ON (s.publication_id) s.metrics FROM analytics_snapshots s JOIN publications p ON p.id=s.publication_id
      WHERE p.account_id=$1 AND s.api_status IN ('ok','partial') AND s.freshness='lifetime' AND ($2::date IS NULL OR p.published_at >= $2) ORDER BY s.publication_id, s.collected_at DESC`, [acc.id, start]);
    const lifetimeTotals: Record<string, number> = {};
    for (const r of lifetime) for (const [k, v] of Object.entries(r.metrics)) lifetimeTotals[k] = (lifetimeTotals[k] ?? 0) + Number(v);
    const counters = await maybeOne<{ metrics: Record<string, number>; collected_at: Date; source: string }>(db(), `SELECT metrics, collected_at, source FROM channel_snapshots WHERE account_id=$1 ORDER BY collected_at DESC LIMIT 1`, [acc.id]);
    const subsStart = start ? await maybeOne<{ v: number }>(db(), `SELECT (metrics->>'subscribers')::numeric v FROM channel_snapshots WHERE account_id=$1 AND collected_at <= $2::date + 1 AND metrics ? 'subscribers' ORDER BY collected_at DESC LIMIT 1`, [acc.id, start]) : undefined;
    const published = await maybeOne<{ n: number }>(db(), `SELECT count(*)::int n FROM publications WHERE account_id=$1 AND status IN ('published','imported') AND ($2::date IS NULL OR published_at >= $2)`, [acc.id, start]);
    platforms.push({
      platform: acc.platform, account: { id: acc.id, name: acc.display_name, handle: acc.handle, status: acc.status, data_mode: acc.data_mode },
      daily_series: daily, totals, lifetime_totals_for_videos_in_range: lifetime.length ? lifetimeTotals : null,
      counters: counters ? { ...counters.metrics, collected_at: counters.collected_at, source: counters.source } : null,
      subscriber_growth: counters?.metrics?.subscribers !== undefined && subsStart?.v !== undefined ? Number(counters.metrics.subscribers) - Number(subsStart.v) : (totals.subs_gained !== undefined ? totals.subs_gained - (totals.subs_lost ?? 0) : null),
      videos_published: published?.n ?? 0,
      publishing_frequency_per_day: start ? (published?.n ?? 0) / Math.max(1, (Date.now() - new Date(start).getTime()) / 86400_000) : null,
      data_through: daily.at(-1)?.day ?? null,
      notes: acc.platform === "facebook" ? "Facebook reel metrics are lifetime totals per reel; range = reels published in range." : acc.platform === "youtube" ? "YouTube Analytics daily data lags ~1–3 days; 'views' counts plays incl. replays, 'engaged views' is the monetization basis." : undefined,
    });
  }
  return { range, start, end, platforms, metric_definitions: await many(db(), `SELECT * FROM metric_definitions ORDER BY platform, metric_key`) };
}

/** Per-video table with cumulative metrics and comparison dimensions. */
export async function videoTable(opts: { platform?: string; includeMock?: boolean; sort?: string; limit?: number } = {}) {
  return many(db(), `SELECT p.id publication_id, p.platform, p.title, p.public_url, p.published_at, p.status, c.id content_id, c.code, c.category, c.topic, c.hook_type,
      c.narration_style, c.animation_style, c.duration_seconds, c.playbook_version, c.origin,
      extract(hour from p.published_at AT TIME ZONE $4)::int publish_hour_local, extract(dow from p.published_at AT TIME ZONE $4)::int publish_dow,
      (SELECT jsonb_object_agg(k, v) FROM (SELECT k, sum((d.metrics->>k)::numeric) v FROM video_daily_metrics d, jsonb_object_keys(d.metrics) k
         WHERE d.publication_id=p.id AND k NOT IN ('avg_view_duration_s','avg_pct_viewed') GROUP BY k) t) daily_totals,
      (SELECT avg((d.metrics->>'avg_pct_viewed')::numeric) FROM video_daily_metrics d WHERE d.publication_id=p.id AND d.metrics ? 'avg_pct_viewed') avg_pct_viewed,
      (SELECT s.metrics FROM analytics_snapshots s WHERE s.publication_id=p.id AND s.api_status IN ('ok','partial') ORDER BY s.collected_at DESC LIMIT 1) latest_snapshot,
      (SELECT string_agg(e.code || ':' || ea.arm, ',') FROM experiment_assignments ea JOIN experiments e ON e.id=ea.experiment_id WHERE ea.content_id=c.id) experiments
    FROM publications p JOIN content c ON c.id=p.content_id
    WHERE p.status IN ('published','imported') AND ($1::text IS NULL OR p.platform=$1) AND ($2 OR p.data_mode='production')
    ORDER BY p.published_at DESC NULLS LAST LIMIT $3`, [opts.platform ?? null, opts.includeMock ?? false, opts.limit ?? 500, await getSetting<string>("timezone", "America/Chicago")]);
}

export async function health() {
  const c = config();
  const accounts = await many(db(), `SELECT platform, display_name, status, data_mode, updated_at FROM platform_accounts ORDER BY platform`);
  const jobs = await many(db(), `SELECT type, status, count(*)::int n FROM jobs WHERE updated_at > now() - interval '7 days' GROUP BY type, status ORDER BY type`);
  const dead = await many(db(), `SELECT id, type, last_error, updated_at FROM jobs WHERE status='dead' ORDER BY updated_at DESC LIMIT 20`);
  const lastTick = await maybeOne<{ at: Date }>(db(), `SELECT max(created_at) at FROM jobs WHERE type='mailbox.poll'`);
  const paused = await getSetting<boolean>("publishing_paused", true);
  const platforms = await getSetting<string[]>("default_platforms", ["youtube"]);
  const checks = [
    { key: "publishing_pause", ok: !paused, detail: paused ? "Publishing is PAUSED (emergency stop)" : "Publishing enabled" },
    { key: "youtube_oauth_app", ok: Boolean(c.GOOGLE_CLIENT_ID && c.GOOGLE_CLIENT_SECRET), detail: "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET" },
    platforms.includes("facebook")
      ? { key: "meta_app", ok: Boolean(c.META_APP_ID && c.META_APP_SECRET), detail: "META_APP_ID / META_APP_SECRET" }
      : { key: "meta_app", ok: true, detail: "Facebook deferred — YouTube only for now (Settings → default_platforms)" },
    { key: "public_review_links", ok: linkReachable(), detail: linkReachable() ? "Review links reachable from your phone" : "Server not publicly reachable: emails carry the video (or a preview) and you approve by replying — links are omitted" },
    { key: "outbound_email", ok: Boolean(c.SMTP_URL), detail: c.SMTP_URL ? "SMTP configured" : "No SMTP_URL — emails go to storage/outbox (NOT delivered)" },
    { key: "inbound_email", ok: Boolean(c.IMAP_HOST && c.IMAP_USER && c.IMAP_PASSWORD), detail: "IMAP mailbox for approval replies" },
    { key: "owner_email", ok: Boolean(c.OWNER_EMAIL), detail: "OWNER_EMAIL (only this sender may approve)" },
    { key: "credentials_key", ok: Boolean(c.CREDENTIALS_KEY), detail: "CREDENTIALS_KEY encrypts OAuth tokens" },
    { key: "app_secret", ok: Boolean(c.APP_SECRET), detail: "APP_SECRET signs sessions" },
    { key: "scheduler", ok: Boolean(lastTick?.at && Date.now() - new Date(lastTick.at).getTime() < 5 * 60_000), detail: lastTick?.at ? `last scheduler tick ${new Date(lastTick.at).toISOString()}` : "worker has not run" },
  ];
  const adapters = allAdapters().map((a) => ({ platform: a.platform, name: a.displayName, data_mode: a.dataMode, configured: a.isConfigured(), capabilities: a.capabilities }));
  return { checks, accounts, jobs, dead_jobs: dead, adapters, planned: PLANNED };
}

export async function home(range = "30d", includeMock = false) {
  const ov = await overview(range, { includeMock });
  const videos = await videoTable({ includeMock, limit: 500 });
  const byViews = [...videos].map((v: any) => ({ ...v, _views: Number(v.daily_totals?.views ?? v.latest_snapshot?.public_view_count ?? v.latest_snapshot?.plays ?? 0) })).sort((a, b) => b._views - a._views);
  return {
    overview: ov,
    top_videos: byViews.slice(0, 5),
    bottom_videos: byViews.filter((v) => v.published_at && Date.now() - new Date(v.published_at).getTime() > 7 * 86400_000).slice(-5).reverse(),
    pending_approvals: await many(db(), `SELECT a.code, a.status, a.created_at, a.expires_at, c.working_title, c.code content_code FROM approval_requests a JOIN content c ON c.id=a.content_id WHERE a.status IN ('pending','held') ORDER BY a.created_at`),
    upcoming: await many(db(), `SELECT p.id, p.platform, p.title, p.scheduled_for, p.status FROM publications p WHERE p.status IN ('scheduled','queued','uploading','processing') ORDER BY p.scheduled_for NULLS FIRST LIMIT 20`),
    active_experiments: await activeExperiments(),
    revisions_open: await many(db(), `SELECT r.id, r.status, r.instructions, c.working_title FROM revision_tasks r JOIN content c ON c.id=r.content_id WHERE r.status IN ('queued','dispatched','in_progress')`),
    publishing_paused: await getSetting<boolean>("publishing_paused", true),
  };
}
