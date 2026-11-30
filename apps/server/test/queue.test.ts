import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db } from "../src/db/pool.js";
import { claim, enqueue, PermanentJobError, recoverExpiredLeases, RetryLaterError } from "../src/jobs/queue.js";
import { runOnce } from "../src/jobs/worker.js";
import { ready, uniq } from "./helpers.js";

beforeAll(ready);
afterAll(closeDb);

describe("durable job queue", () => {
  it("idempotency key prevents duplicate jobs", async () => {
    const key = uniq("k");
    const a = await enqueue("t.idem", { n: 1 }, { idempotencyKey: key });
    const b = await enqueue("t.idem", { n: 2 }, { idempotencyKey: key });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.id).toBe(a.id);
  });

  it("concurrent claims never hand out the same job", async () => {
    for (let i = 0; i < 6; i++) await enqueue("t.claim", { i });
    const [x, y] = await Promise.all([claim("w1", 4, 60, ["t.claim"]), claim("w2", 4, 60, ["t.claim"])]);
    const ids = [...x, ...y].map((j) => j.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(6);
  });

  it("retries with backoff, then dead-letters", async () => {
    const { id } = await enqueue("t.fail", {}, { maxAttempts: 2 });
    let calls = 0;
    const handlers = { "t.fail": async () => { calls++; throw new Error("boom"); } };
    await runOnce({ handlers });
    let row = (await db().query(`SELECT * FROM jobs WHERE id=$1`, [id])).rows[0];
    expect(row.status).toBe("queued");
    expect(new Date(row.run_at).getTime()).toBeGreaterThan(Date.now());
    await db().query(`UPDATE jobs SET run_at=now() WHERE id=$1`, [id]);
    await runOnce({ handlers });
    row = (await db().query(`SELECT * FROM jobs WHERE id=$1`, [id])).rows[0];
    expect(row.status).toBe("dead");
    expect(calls).toBe(2);
  });

  it("permanent errors dead-letter immediately; RetryLater does not burn attempts", async () => {
    const p = await enqueue("t.perm", {});
    const r = await enqueue("t.later", {}, { maxAttempts: 1 });
    await runOnce({ handlers: { "t.perm": async () => { throw new PermanentJobError("no"); }, "t.later": async () => { throw new RetryLaterError("quota", 60); } } });
    expect((await db().query(`SELECT status FROM jobs WHERE id=$1`, [p.id])).rows[0].status).toBe("dead");
    const later = (await db().query(`SELECT status, attempts FROM jobs WHERE id=$1`, [r.id])).rows[0];
    expect(later.status).toBe("queued");
    expect(later.attempts).toBe(0);
  });

  it("recovers jobs whose worker died", async () => {
    const { id } = await enqueue("t.crash", {});
    await db().query(`UPDATE jobs SET status='running', locked_by='dead-worker', locked_until=now() - interval '1 minute' WHERE id=$1`, [id]);
    expect(await recoverExpiredLeases()).toBeGreaterThanOrEqual(1);
    expect((await db().query(`SELECT status FROM jobs WHERE id=$1`, [id])).rows[0].status).toBe("queued");
  });

  it("times out runaway jobs", async () => {
    const { id } = await enqueue("t.slow", {}, { maxAttempts: 1 });
    await runOnce({ handlers: { "t.slow": () => new Promise((r) => setTimeout(r, 2000)) }, timeoutMs: 100 });
    const row = (await db().query(`SELECT status, last_error FROM jobs WHERE id=$1`, [id])).rows[0];
    expect(row.status).toBe("dead");
    expect(row.last_error).toMatch(/timed out/);
  });
});
