import { db, maybeOne, type Queryable } from "../db/pool.js";

export async function getSetting<T>(key: string, fallback: T, q: Queryable = db()): Promise<T> {
  const row = await maybeOne<{ value: T }>(q, `SELECT value FROM system_settings WHERE key=$1`, [key]);
  return row ? row.value : fallback;
}
export async function setSetting(key: string, value: unknown, by: string, q: Queryable = db()): Promise<void> {
  await q.query(
    `INSERT INTO system_settings (key, value, updated_by) VALUES ($1,$2,$3)
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now(), updated_by=EXCLUDED.updated_by`,
    [key, JSON.stringify(value), by],
  );
}
export const isPublishingPaused = (q?: Queryable) => getSetting<boolean>("publishing_paused", true, q);
