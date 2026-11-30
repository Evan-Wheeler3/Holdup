import { enqueue } from "./queue.js";

/**
 * Recurring work is expressed as durable jobs keyed by time bucket, so a sleeping/offline host catches up
 * on wake (each missed daily bucket runs once) and multiple scheduler instances never double-enqueue.
 */
export interface Recurring { type: string; everyMinutes: number; atMinuteOfDayUtc?: number }

export const RECURRING: Recurring[] = [
  { type: "mailbox.poll", everyMinutes: 1 },
  { type: "approvals.expire", everyMinutes: 60 },
  { type: "content.discover", everyMinutes: 360 },
  { type: "analytics.daily", everyMinutes: 1440, atMinuteOfDayUtc: 11 * 60 + 17 }, // ~06:17 ET, after YouTube's daily data lands
];

export function bucketKey(r: Recurring, now: Date): { key: string; runAt: Date } | null {
  const t = now.getTime();
  if (r.atMinuteOfDayUtc !== undefined) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const runAt = new Date(day.getTime() + r.atMinuteOfDayUtc * 60_000);
    if (t < runAt.getTime()) return null;
    return { key: `${r.type}:${day.toISOString().slice(0, 10)}`, runAt };
  }
  const bucket = Math.floor(t / (r.everyMinutes * 60_000));
  return { key: `${r.type}:${bucket}`, runAt: new Date(bucket * r.everyMinutes * 60_000) };
}

export async function schedulerTick(now = new Date()): Promise<number> {
  let n = 0;
  for (const r of RECURRING) {
    const b = bucketKey(r, now);
    if (!b) continue;
    const res = await enqueue(r.type, {}, { idempotencyKey: b.key, runAt: b.runAt, maxAttempts: 3 });
    if (res.created) n++;
  }
  return n;
}
