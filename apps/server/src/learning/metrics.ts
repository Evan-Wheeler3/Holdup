import { db, many, maybeOne } from "../db/pool.js";

/**
 * Value of a metric for a publication at a given publication age — the basis of fair comparisons.
 * Prefers a snapshot taken near that age; falls back to summing the platform's daily rows for the first N days.
 * Returns the method used so reports can show it.
 */
export async function metricAtAge(publicationId: string, metric: string, ageHours: number): Promise<{ value: number; method: string } | null> {
  const snap = await maybeOne<{ v: number; age: number }>(db(),
    `SELECT (metrics->>$2)::numeric v, age_hours_at_collection age FROM analytics_snapshots
     WHERE publication_id=$1 AND metrics ? $2 AND age_hours_at_collection BETWEEN $3*0.85 AND $3*1.25
     ORDER BY abs(age_hours_at_collection - $3) LIMIT 1`, [publicationId, metric, ageHours]);
  if (snap) return { value: Number(snap.v), method: `snapshot@${Number(snap.age).toFixed(0)}h` };
  const pub = await maybeOne<{ published_at: Date }>(db(), `SELECT published_at FROM publications WHERE id=$1`, [publicationId]);
  if (!pub?.published_at) return null;
  const days = Math.max(1, Math.round(ageHours / 24));
  const ageNow = (Date.now() - new Date(pub.published_at).getTime()) / 3600_000;
  if (ageNow < ageHours) return null; // not old enough yet — never extrapolate
  const rows = await many<{ v: number }>(db(),
    `SELECT (metrics->>$2)::numeric v FROM video_daily_metrics WHERE publication_id=$1 AND metrics ? $2
     AND day < (date_trunc('day', $3::timestamptz) + ($4 || ' days')::interval)::date ORDER BY day`, [publicationId, metric, pub.published_at, String(days)]);
  if (!rows.length) return null;
  const additive = !["avg_view_duration_s", "avg_pct_viewed"].includes(metric);
  const vals = rows.map((r) => Number(r.v));
  return { value: additive ? vals.reduce((a, b) => a + b, 0) : vals.reduce((a, b) => a + b, 0) / vals.length, method: `daily_sum_first_${days}d (calendar-day buckets, platform timezone)` };
}
