import { hostname } from "node:os";
import { claim, complete, fail, recoverExpiredLeases, type Job } from "./queue.js";

export type Handler = (job: Job) => Promise<unknown>;

export interface WorkerOptions {
  handlers: Record<string, Handler>;
  pollMs?: number;
  concurrency?: number;
  timeoutMs?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Job timed out after ${ms} ms (${label})`)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

/** Process one batch. Exposed for tests and for cron-style one-shot runners. */
export async function runOnce(opts: WorkerOptions, workerId = `${hostname()}:${process.pid}`): Promise<number> {
  await recoverExpiredLeases();
  const types = Object.keys(opts.handlers);
  const jobs = await claim(workerId, opts.concurrency ?? 4, Math.ceil((opts.timeoutMs ?? 15 * 60_000) / 1000) + 60, types);
  await Promise.all(
    jobs.map(async (job) => {
      const h = opts.handlers[job.type]!;
      try {
        const out = await withTimeout(h(job), opts.timeoutMs ?? 15 * 60_000, job.type);
        await complete(job.id, out ?? null);
        opts.log?.("job ok", { id: job.id, type: job.type });
      } catch (e) {
        const outcome = await fail(job, e);
        opts.log?.(`job ${outcome}`, { id: job.id, type: job.type, error: (e as Error).message });
      }
    }),
  );
  return jobs.length;
}

export function startWorker(opts: WorkerOptions): () => Promise<void> {
  let stopped = false;
  let current: Promise<unknown> = Promise.resolve();
  const loop = async () => {
    while (!stopped) {
      let n = 0;
      try {
        current = runOnce(opts);
        n = (await current) as number;
      } catch (e) {
        opts.log?.("worker loop error", { error: (e as Error).message });
      }
      if (n === 0) await new Promise((r) => setTimeout(r, opts.pollMs ?? 5000));
    }
  };
  void loop();
  return async () => { stopped = true; await current.catch(() => {}); };
}
