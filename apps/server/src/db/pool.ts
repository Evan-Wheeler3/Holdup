import pg from "pg";
import { config } from "../config.js";

// numeric -> JS number (values here are money/metrics well within double precision)
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v))); // bigint/bigserial
pg.types.setTypeParser(1082, (v) => v); // date stays 'YYYY-MM-DD'

let pool: pg.Pool | undefined;
export function db(): pg.Pool {
  if (!pool) pool = new pg.Pool({ connectionString: config().DATABASE_URL, max: 10 });
  return pool;
}
export async function closeDb(): Promise<void> {
  if (pool) await pool.end();
  pool = undefined;
}

export type Queryable = Pick<pg.Pool, "query"> | pg.PoolClient;

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export async function one<T = any>(q: Queryable, sql: string, params: unknown[] = []): Promise<T> {
  const r = await q.query(sql, params);
  if (r.rows.length !== 1) throw new Error(`Expected 1 row, got ${r.rows.length}`);
  return r.rows[0] as T;
}
export async function maybeOne<T = any>(q: Queryable, sql: string, params: unknown[] = []): Promise<T | undefined> {
  const r = await q.query(sql, params);
  return r.rows[0] as T | undefined;
}
export async function many<T = any>(q: Queryable, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await q.query(sql, params);
  return r.rows as T[];
}
