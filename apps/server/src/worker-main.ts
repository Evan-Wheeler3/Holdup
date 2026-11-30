import { closeDb } from "./db/pool.js";
import { migrate } from "./db/migrate.js";
import { handlers } from "./jobs/handlers.js";
import { schedulerTick } from "./jobs/scheduler.js";
import { startWorker } from "./jobs/worker.js";

const log = (msg: string, extra?: Record<string, unknown>) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

export function startBackground() {
  const tick = setInterval(() => { schedulerTick().catch((e) => log("scheduler error", { error: e.message })); }, 30_000);
  void schedulerTick();
  const stop = startWorker({ handlers, log, pollMs: 3000, concurrency: 3, timeoutMs: 45 * 60_000 });
  return async () => { clearInterval(tick); await stop(); };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await migrate((m) => log(m));
  const stop = startBackground();
  log("worker started");
  const shutdown = async () => { log("worker stopping"); await stop(); await closeDb(); process.exit(0); };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
