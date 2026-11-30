import { db, many, maybeOne, one } from "../db/pool.js";

export interface Point { t_ratio: number; audience_watch_ratio: number; relative_retention?: number }
export interface TimedPoint { t: number; r: number; rel?: number }

export interface Finding {
  type: "early_abandonment" | "hook" | "significant_drop" | "plateau" | "rewatch" | "end_retention";
  at_s: number;
  end_s?: number;
  magnitude: number;          // fraction of audience (e.g. 0.12 = 12 points)
  description: string;
  possible_factors: string[]; // hypotheses to examine — NOT established causes
  confidence: "low" | "medium";
  context?: TimelineContext;
}

export interface TimelineContext {
  window: [number, number];
  narration: string;
  line?: string;
  shot?: { ref: string; start_s: number; end_s: number; duration_s: number; label?: string };
  nearby_events: { kind: string; start_s: number; label?: string }[];
  frames: { asset_id: string; kind: string; timestamp_s: number; storage_key: string }[];
  words_per_second?: number;
}

export function toSeconds(points: Point[], duration: number): TimedPoint[] {
  return points.map((p) => ({ t: p.t_ratio * duration, r: p.audience_watch_ratio, rel: p.relative_retention }));
}

/** Linear interpolation of retention at second `t`. */
export function retentionAt(series: TimedPoint[], t: number): number | undefined {
  if (!series.length) return undefined;
  if (t <= series[0]!.t) return series[0]!.r;
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1]!, b = series[i]!;
    if (t <= b.t) return a.r + ((b.r - a.r) * (t - a.t)) / Math.max(1e-9, b.t - a.t);
  }
  return series.at(-1)!.r;
}

/**
 * Pure detector over a retention series. Thresholds are deliberately conservative and documented in
 * LEARNING-METHODOLOGY.md. Output = observations with candidate factors to check, never causes.
 */
export function detect(series: TimedPoint[], duration: number, granularity: string): Finding[] {
  const out: Finding[] = [];
  if (series.length < 5 || duration <= 0) return out;
  const conf: "low" | "medium" = granularity === "percent_1" ? "medium" : "low";
  const start = series[0]!.r;
  const at3 = retentionAt(series, Math.min(3, duration * 0.2))!;
  out.push({ type: "hook", at_s: Math.min(3, duration * 0.2), magnitude: at3, confidence: conf,
    description: `${(at3 * 100).toFixed(0)}% of the starting audience ratio remains at ${Math.min(3, duration * 0.2).toFixed(1)} s (start ${(start * 100).toFixed(0)}%).`, possible_factors: [] });
  if (start - at3 > 0.35) {
    out.push({ type: "early_abandonment", at_s: 0, end_s: 3, magnitude: start - at3, confidence: conf,
      description: `Steep early loss: ${((start - at3) * 100).toFixed(0)} points in the first ~3 s.`, possible_factors: ["opening visual", "first spoken sentence", "hook clarity", "topic appeal in feed"] });
  }
  // Smoothed slope per second over a 1 s window; flag drops much steeper than the video's own median slope.
  const step = Math.max(0.5, duration / 100);
  const slopes: { t: number; s: number }[] = [];
  for (let t = 3; t + 1 <= duration * 0.97; t += step) {
    const a = retentionAt(series, t)!, b = retentionAt(series, t + 1)!;
    slopes.push({ t, s: a - b });
  }
  const sorted = [...slopes.map((x) => x.s)].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const threshold = Math.max(0.03, median * 3);
  let lastFlag = -10;
  for (const s of slopes) {
    if (s.s > threshold && s.t - lastFlag > 2) {
      out.push({ type: "significant_drop", at_s: s.t, end_s: s.t + 1, magnitude: s.s, confidence: conf,
        description: `Drop of ${(s.s * 100).toFixed(1)} points between ${s.t.toFixed(1)}–${(s.t + 1).toFixed(1)} s (≈${(s.s / Math.max(1e-6, median)).toFixed(1)}× this video's median per-second loss).`, possible_factors: [] });
      lastFlag = s.t;
    }
  }
  // Plateaus: ≥3 s with < 1 point total change after the hook.
  let pStart: number | null = null;
  for (let t = 3; t <= duration * 0.97; t += step) {
    const flat = Math.abs(retentionAt(series, t)! - retentionAt(series, Math.min(duration, t + step))!) < 0.01 * step;
    if (flat && pStart === null) pStart = t;
    if ((!flat || t + step > duration * 0.97) && pStart !== null) {
      if (t - pStart >= 3) out.push({ type: "plateau", at_s: pStart, end_s: t, magnitude: 0, confidence: conf, description: `Retention holds steady ${pStart.toFixed(1)}–${t.toFixed(1)} s.`, possible_factors: ["strong narrative tension", "visual payoff"] });
      pStart = null;
    }
  }
  // Rewatch indicators: ratio above 1 or rising segments.
  const rises = series.filter((p, i) => i > 0 && p.r > series[i - 1]!.r + 0.02);
  if (series.some((p) => p.r > 1) || rises.length) {
    out.push({ type: "rewatch", at_s: rises[0]?.t ?? 0, magnitude: Math.max(...series.map((p) => p.r)), confidence: conf,
      description: rises.length ? `Retention rises at ${rises.slice(0, 3).map((r) => r.t.toFixed(1) + " s").join(", ")} — viewers rewinding/rewatching.` : "Audience ratio exceeds 100% — replays.",
      possible_factors: ["loopable ending", "dense or confusing moment being re-watched"] });
  }
  const end = retentionAt(series, duration * 0.98)!;
  out.push({ type: "end_retention", at_s: duration * 0.98, magnitude: end, confidence: conf, description: `${(end * 100).toFixed(0)}% audience ratio near the end.`, possible_factors: [] });
  return out;
}

/** Attach production context (narration, shot, frames, events) around each finding and suggest factors to examine. */
export async function attachContext(contentId: string, findings: Finding[]): Promise<Finding[]> {
  const events = await many<{ kind: string; start_s: number; end_s: number | null; label: string | null; ref: string | null }>(db(),
    `SELECT kind, start_s, end_s, label, ref FROM timeline_events WHERE content_id=$1 ORDER BY start_s, id`, [contentId]);
  const frames = await many<{ id: string; kind: string; timestamp_s: number; storage_key: string }>(db(),
    `SELECT id, kind, timestamp_s, storage_key FROM assets WHERE content_id=$1 AND kind IN ('frame','motion_frames') AND timestamp_s IS NOT NULL ORDER BY timestamp_s`, [contentId]);
  const words = events.filter((e) => e.kind === "word");
  const lines = events.filter((e) => e.kind === "line");
  const shots = events.filter((e) => e.kind === "shot");
  return findings.map((f) => {
    if (!["significant_drop", "early_abandonment", "plateau", "rewatch"].includes(f.type)) return f;
    const w0 = Math.max(0, f.at_s - 2), w1 = (f.end_s ?? f.at_s) + 1;
    const ws = words.filter((w) => Number(w.start_s) >= w0 && Number(w.start_s) <= w1);
    const line = lines.find((l) => Number(l.start_s) <= f.at_s && Number(l.end_s ?? 0) >= f.at_s);
    const shot = shots.find((s) => Number(s.start_s) <= f.at_s && Number(s.end_s ?? 0) > f.at_s);
    const near = events.filter((e) => !["word", "line"].includes(e.kind) && Math.abs(Number(e.start_s) - f.at_s) <= 1.5);
    const fr = frames.filter((x) => Math.abs(Number(x.timestamp_s) - f.at_s) <= 1.5).slice(0, 12);
    const ctx: TimelineContext = {
      window: [w0, w1],
      narration: ws.map((w) => w.label).join(" "),
      line: line?.label ?? undefined,
      shot: shot ? { ref: shot.ref ?? "", start_s: Number(shot.start_s), end_s: Number(shot.end_s), duration_s: Number(shot.end_s) - Number(shot.start_s), label: shot.label ?? undefined } : undefined,
      nearby_events: near.map((e) => ({ kind: e.kind, start_s: Number(e.start_s), label: e.label ?? undefined })),
      frames: fr.map((x) => ({ asset_id: x.id, kind: x.kind, timestamp_s: Number(x.timestamp_s), storage_key: x.storage_key })),
      words_per_second: ws.length ? ws.length / (w1 - w0) : undefined,
    };
    const factors = new Set(f.possible_factors);
    if (f.type === "significant_drop") {
      if (ctx.shot && ctx.shot.duration_s > 4.5) factors.add("potential visual stagnation (shot held > 4.5 s)");
      if (shots.some((s) => Math.abs(Number(s.start_s) - f.at_s) < 0.4)) factors.add("cut / transition at this moment");
      if (ctx.words_per_second !== undefined && ctx.words_per_second < 2.5) factors.add("potential pacing issue (slow narration / pause)");
      if (ctx.words_per_second !== undefined && ctx.words_per_second > 4.6) factors.add("potential narrative confusion (dense narration)");
      if (near.some((e) => e.kind === "music" || e.kind === "sfx")) factors.add("audio change nearby");
      if (!ws.length) factors.add("no narration in window");
      if (!factors.size) factors.add("story beat content (check narration/visual payoff)");
    }
    return { ...f, possible_factors: [...factors], context: ctx };
  });
}

export async function diagnosePublication(publicationId: string) {
  const pub = await one<any>(db(), `SELECT p.*, c.duration_seconds, c.id AS cid, c.code FROM publications p JOIN content c ON c.id=p.content_id WHERE p.id=$1`, [publicationId]);
  const curve = await maybeOne<{ points: Point[]; granularity: string; collected_at: Date; source: string; period_end: string }>(db(),
    `SELECT points, granularity, collected_at, source, period_end FROM retention_curves WHERE publication_id=$1 ORDER BY collected_at DESC LIMIT 1`, [publicationId]);
  const duration = Number(pub.duration_seconds ?? 0);
  if (!curve) {
    return { publication_id: publicationId, available: false, confidence: "low",
      note: pub.platform === "facebook" ? "Facebook retention curve not ingested (unverified metric). Diagnostics limited to aggregate metrics; confidence lowered." : "No retention curve collected yet (YouTube Analytics lags 1–3 days).", findings: [] };
  }
  if (!duration) return { publication_id: publicationId, available: false, note: "Video duration unknown — cannot map retention to the timeline.", findings: [] };
  const series = toSeconds(curve.points, duration);
  const findings = await attachContext(pub.cid, detect(series, duration, curve.granularity));
  return {
    publication_id: publicationId, available: true, platform: pub.platform, duration, granularity: curve.granularity, source: curve.source,
    curve_collected_at: curve.collected_at, series,
    disclaimer: "Findings are observations and candidate factors to investigate. They are correlational and do not establish causes.",
    findings,
  };
}

/** Compare retention at fixed seconds across videos (same platform). */
export async function compareRetention(publicationIds: string[], seconds = [1, 3, 5, 10, 15, 20, 30, 45]) {
  const out = [] as { publication_id: string; title: string; values: Record<string, number | null> }[];
  for (const id of publicationIds) {
    const row = await maybeOne<any>(db(), `SELECT p.title, c.duration_seconds, (SELECT points FROM retention_curves r WHERE r.publication_id=p.id ORDER BY collected_at DESC LIMIT 1) points
      FROM publications p JOIN content c ON c.id=p.content_id WHERE p.id=$1`, [id]);
    if (!row?.points || !row.duration_seconds) { out.push({ publication_id: id, title: row?.title ?? id, values: {} }); continue; }
    const s = toSeconds(row.points, Number(row.duration_seconds));
    out.push({ publication_id: id, title: row.title, values: Object.fromEntries(seconds.map((x) => [String(x), x <= Number(row.duration_seconds) ? retentionAt(s, x)! : null])) });
  }
  return out;
}
