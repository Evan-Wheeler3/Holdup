import { db, many } from "../db/pool.js";
import { getSetting } from "../lib/settings.js";
import { metricAtAge } from "./metrics.js";
import { median, outliers } from "./stats.js";

const DIMENSIONS = ["category", "topic", "hook_type", "narration_style", "animation_style", "playbook_version", "duration_bucket", "publish_hour_bucket", "origin"] as const;

const durationBucket = (s: number | null) => (s == null ? "unknown" : s < 45 ? "<45s" : s <= 60 ? "45–60s" : s <= 90 ? "61–90s" : ">90s");
const hourBucket = (h: number | null, tzLabel: string) => (h == null ? "unknown" : `${["00–06", "06–12", "12–18", "18–24"][Math.floor(h / 6)]} ${tzLabel}`);
export const tzLabel = (tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value.replace(/^C[SD]T$/, "CT").replace(/^E[SD]T$/, "ET").replace(/^M[SD]T$/, "MT").replace(/^P[SD]T$/, "PT") ?? tz;

/**
 * Compare videos at EQUAL publication age, grouped by production characteristics. Output is descriptive:
 * group medians with sample sizes and explicit caveats; groups under 5 videos are marked insufficient.
 */
export async function patternReport(opts: { platform: string; metric: string; ageHours: number }) {
  const tz = await getSetting<string>("timezone", "America/Chicago");
  const label = tzLabel(tz);
  const pubs = await many<any>(db(), `SELECT p.id, p.title, p.published_at, c.code, c.category, c.topic, c.hook_type, c.narration_style, c.animation_style, c.playbook_version, c.duration_seconds, c.origin,
      extract(hour from p.published_at AT TIME ZONE $2)::int AS publish_hour
    FROM publications p JOIN content c ON c.id=p.content_id WHERE p.platform=$1 AND p.status IN ('published','imported') AND p.data_mode='production'`, [opts.platform, tz]);
  const rows: any[] = [];
  const skipped: string[] = [];
  for (const p of pubs) {
    const v = await metricAtAge(p.id, opts.metric, opts.ageHours);
    if (!v) { skipped.push(p.code); continue; }
    rows.push({ ...p, value: v.value, method: v.method, duration_bucket: durationBucket(p.duration_seconds), publish_hour_bucket: hourBucket(p.publish_hour, label) });
  }
  const values = rows.map((r) => r.value);
  const med = median(values);
  const viral = outliers(values);
  const groups: Record<string, { value: string; n: number; median: number; vs_overall: number; sufficient: boolean }[]> = {};
  for (const d of DIMENSIONS) {
    const by = new Map<string, number[]>();
    for (const r of rows) { const k = String(r[d] ?? "unknown"); by.set(k, [...(by.get(k) ?? []), r.value]); }
    groups[d] = [...by.entries()].map(([value, xs]) => ({ value, n: xs.length, median: median(xs), vs_overall: med > 0 ? median(xs) / med : NaN, sufficient: xs.length >= 5 }))
      .sort((a, b) => b.median - a.median);
  }
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  return {
    platform: opts.platform, metric: opts.metric, age_hours: opts.ageHours, n: rows.length, skipped_not_old_enough_or_no_data: skipped,
    overall_median: med, viral_outliers: viral.length,
    outperformers: sorted.filter((r) => r.value >= 2 * med).map((r) => ({ code: r.code, title: r.title, value: r.value, method: r.method })),
    underperformers: sorted.filter((r) => r.value <= 0.5 * med).map((r) => ({ code: r.code, title: r.title, value: r.value, method: r.method })),
    groups,
    caveats: [
      "Descriptive comparison only — correlation, not causation.",
      "Confounders not controlled: topic popularity, seed-audience distribution, audience geography, platform changes (e.g. YouTube's Mar 2025 view-count change), video age beyond the comparison point.",
      "Groups with n < 5 are marked insufficient and must not drive rule changes.",
      "Imported (pre-platform) videos often lack production attributes (shown as 'unknown').",
    ],
  };
}
