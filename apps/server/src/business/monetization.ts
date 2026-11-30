import { db, many, maybeOne } from "../db/pool.js";

const DAY = 86400_000;

/**
 * Progress toward each verified requirement. The YouTube API does not expose "qualified Shorts views";
 * we show a clearly-labelled proxy (Analytics `views` across the channel over the window).
 */
export async function monetizationProgress(now = new Date()) {
  const reqs = await many<any>(db(), `SELECT * FROM monetization_requirements ORDER BY platform, program, effective_from NULLS FIRST, requirement_key`);
  const yt = await maybeOne<{ id: string }>(db(), `SELECT id FROM platform_accounts WHERE platform='youtube' AND status <> 'disconnected' AND data_mode='production' ORDER BY connected_at LIMIT 1`);
  const subs = yt ? await maybeOne<{ v: number; at: Date; source: string }>(db(), `SELECT (metrics->>'subscribers')::numeric v, collected_at at, source FROM channel_snapshots WHERE account_id=$1 AND metrics ? 'subscribers' ORDER BY collected_at DESC LIMIT 1`, [yt.id]) : undefined;
  const windowSum = async (days: number, metric: string) => {
    if (!yt) return undefined;
    const r = await maybeOne<{ v: number; n: number; last: string }>(db(), `SELECT sum((metrics->>$3)::numeric) v, count(*)::int n, max(day)::text last FROM channel_daily_metrics WHERE account_id=$1 AND day > ($2::date - $4::int) AND metrics ? $3`, [yt.id, now.toISOString().slice(0, 10), metric, days]);
    return r?.n ? r : undefined;
  };
  const views90 = await windowSum(90, "views");
  const engaged90 = await windowSum(90, "engaged_views");
  const views30 = await windowSum(30, "views");
  const deadline = new Date("2027-02-01T00:00:00Z");
  const daysToDeadline = Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / DAY));
  const items = reqs.map((r) => {
    const active = (!r.effective_from || new Date(r.effective_from) <= now) && (!r.effective_to || new Date(r.effective_to) >= now);
    let current: number | null = null, basis = "no data";
    if (r.requirement_key === "subscribers" && subs) { current = Number(subs.v); basis = `channel counter (${subs.source}, rounded by YouTube) @ ${new Date(subs.at).toISOString()}`; }
    if (r.requirement_key === "qualified_shorts_views" && views90) { current = Number(views90.v); basis = `PROXY: channel Analytics 'views', last 90 days through ${views90.last}. Qualified Shorts views (Shorts Feed, public only) are not in the API and may be lower.`; }
    if (r.requirement_key === "watch_hours") basis = "Long-form watch hours not tracked (Shorts Feed hours do not count).";
    const remaining = current === null ? null : Math.max(0, Number(r.threshold) - current);
    const requiredDaily = r.window_days && r.requirement_key !== "subscribers" ? Number(r.threshold) / r.window_days : null;
    return { ...r, active, current, basis, remaining, pct: current === null ? null : Math.min(1, current / Number(r.threshold)), required_daily_sustained: requiredDaily };
  });
  const pace30 = views30 ? Number(views30.v) / Math.max(1, views30.n) : null;
  return {
    as_of: now.toISOString(), days_to_2027_change: daysToDeadline,
    requirements: items,
    pace: {
      views_per_day_30d: pace30, engaged_views_90d: engaged90 ? Number(engaged90.v) : null,
      note: "A rolling 90-day threshold of 10M needs ≈111,111 qualified views/day sustained for 90 days. Estimated qualification dates assume the current pace continues — an assumption, not a forecast.",
      est_days_to_10m_at_current_pace: pace30 && pace30 > 0 ? (pace30 * 90 >= 10_000_000 ? 0 : null) : null,
      multiple_of_current_pace_needed: pace30 ? 111_111 / pace30 : null,
    },
  };
}

export interface ScenarioInput { annual_target_usd: number; rpm_per_1000_engaged: number; videos_per_day: number; platform_share?: number }

/** Hypothetical: views needed for a revenue target under an assumed RPM. Never a forecast of income. */
export function revenueScenario(s: ScenarioInput) {
  const views = (s.annual_target_usd / s.rpm_per_1000_engaged) * 1000;
  const perDay = views / 365;
  const perVideo = perDay / Math.max(0.0001, s.videos_per_day);
  return {
    hypothetical: true,
    assumptions: s,
    required_engaged_views_per_year: Math.round(views),
    required_engaged_views_per_day: Math.round(perDay),
    required_engaged_views_per_video: Math.round(perVideo),
    note: "RPM is an assumption you set. Shorts RPM varies widely by country, season and music use; YouTube publishes no per-view rate. This is arithmetic, not a prediction.",
  };
}

export async function businessSummary(fromDay: string, toDay: string) {
  const revenue = await many(db(), `SELECT platform, kind, sum(amount_usd)::float total FROM revenue_entries WHERE period_end >= $1 AND period_start <= $2 GROUP BY platform, kind ORDER BY platform, kind`, [fromDay, toDay]);
  const expenses = await many(db(), `SELECT category, sum(amount_usd)::float total FROM expenses WHERE day BETWEEN $1 AND $2 GROUP BY category`, [fromDay, toDay]);
  const estimatedYt = await maybeOne<{ v: number }>(db(), `SELECT sum((metrics->>'estimated_revenue_usd')::numeric)::float v FROM channel_daily_metrics WHERE day BETWEEN $1 AND $2 AND metrics ? 'estimated_revenue_usd'`, [fromDay, toDay]);
  const videos = await maybeOne<{ n: number }>(db(), `SELECT count(*)::int n FROM content WHERE data_mode='production' AND production_date BETWEEN $1 AND $2`, [fromDay, toDay]);
  const actual = revenue.filter((r: any) => r.kind === "actual").reduce((a: number, r: any) => a + r.total, 0);
  const exp = expenses.reduce((a: number, r: any) => a + r.total, 0);
  return {
    period: { from: fromDay, to: toDay }, revenue, expenses,
    gross_actual_usd: actual, expenses_usd: exp, profit_actual_usd: actual - exp,
    estimated_youtube_revenue_usd: estimatedYt?.v ?? null,
    cost_per_video_usd: videos?.n ? exp / videos.n : null,
    sponsorships: await many(db(), `SELECT * FROM sponsorships ORDER BY created_at DESC LIMIT 50`),
    note: "Gross/profit use ACTUAL entries only. Estimated revenue is shown separately and is not income.",
  };
}
