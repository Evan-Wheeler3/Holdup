import { db, many, maybeOne, type Queryable } from "../db/pool.js";

export interface Job<P = any> {
  id: number;
  type: string;
  payload: P;
  attempts: number;
  max_attempts: number;
  run_at: Date;
  idempotency_key: string | null;
}

export interface EnqueueOpts {
  runAt?: Date;
  idempotencyKey?: string;
  maxAttempts?: number;
}

/** Enqueue a durable job. With an idempotency key, a second enqueue returns the existing job instead of duplicating. */
export async function enqueue(type: string, payload: unknown, opts: EnqueueOpts = {}, q: Queryable = db()): Promise<{ id: number; created: boolean }> {
  const row = await maybeOne<{ id: number }>(
    q,
    `INSERT INTO jobs (type, payload, run_at, idempotency_key, max_attempts)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [type, payload ?? {}, opts.runAt ?? new Date(), opts.idempotencyKey ?? null, opts.maxAttempts ?? 5],
  );
  if (row) return { id: row.id, created: true };
  const existing = await maybeOne<{ id: number }>(q, `SELECT id FROM jobs WHERE idempotency_key=$1`, [opts.idempotencyKey]);
  return { id: existing!.id, created: false };
}

/** Claim up to `limit` due jobs with a lease. SKIP LOCKED makes concurrent workers safe. */
export async function claim(workerId: string, limit = 5, leaseSeconds = 300, types?: string[]): Promise<Job[]> {
  return many<Job>(
    db(),
    `UPDATE jobs SET status='running', attempts=attempts+1, locked_by=$1,
            locked_until=now() + ($2 || ' seconds')::interval, updated_at=now()
     WHERE id IN (
       SELECT id FROM jobs
       WHERE status='queued' AND run_at <= now() AND ($4::text[] IS NULL OR type = ANY($4))
       ORDER BY run_at, id
       FOR UPDATE SKIP LOCKED
       LIMIT $3)
     RETURNING id, type, payload, attempts, max_attempts, run_at, idempotency_key`,
    [workerId, String(leaseSeconds), limit, types ?? null],
  );
}

export async function complete(id: number, result: unknown = null): Promise<void> {
  await db().query(
    `UPDATE jobs SET status='succeeded', result=$2, locked_by=NULL, locked_until=NULL, completed_at=now(), updated_at=now() WHERE id=$1`,
    [id, result === undefined ? null : JSON.stringify(result)],
  );
}

export class PermanentJobError extends Error {}
/** Thrown by a handler to re-run later without consuming the error budget semantics (e.g. quota exhausted). */
export class RetryLaterError extends Error {
  constructor(message: string, public readonly delaySeconds: number) { super(message); }
}

export function backoffSeconds(attempt: number): number {
  // 30s, 2m, 8m, 32m, ~2h … capped at 6h
  return Math.min(30 * 4 ** Math.max(0, attempt - 1), 6 * 3600);
}

export async function fail(job: Job, err: unknown): Promise<"retry" | "dead"> {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  if (err instanceof RetryLaterError) {
    await db().query(
      `UPDATE jobs SET status='queued', attempts=GREATEST(attempts-1,0), run_at=now() + ($2 || ' seconds')::interval,
              last_error=$3, locked_by=NULL, locked_until=NULL, updated_at=now() WHERE id=$1`,
      [job.id, String(err.delaySeconds), msg],
    );
    return "retry";
  }
  const permanent = err instanceof PermanentJobError || job.attempts >= job.max_attempts;
  if (permanent) {
    await db().query(
      `UPDATE jobs SET status='dead', last_error=$2, locked_by=NULL, locked_until=NULL, completed_at=now(), updated_at=now() WHERE id=$1`,
      [job.id, msg],
    );
    return "dead";
  }
  await db().query(
    `UPDATE jobs SET status='queued', run_at=now() + ($2 || ' seconds')::interval, last_error=$3,
            locked_by=NULL, locked_until=NULL, updated_at=now() WHERE id=$1`,
    [job.id, String(backoffSeconds(job.attempts)), msg],
  );
  return "retry";
}

/** Jobs whose worker died mid-run get their lease expired and are requeued. */
export async function recoverExpiredLeases(): Promise<number> {
  const r = await db().query(
    `UPDATE jobs SET status='queued', locked_by=NULL, locked_until=NULL, updated_at=now(),
            last_error=COALESCE(last_error,'') || ' [lease expired; recovered]'
     WHERE status='running' AND locked_until < now()`,
  );
  return r.rowCount ?? 0;
}
