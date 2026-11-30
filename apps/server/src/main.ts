import { buildApp } from "./api/app.js";
import { config } from "./config.js";
import { closeDb } from "./db/pool.js";
import { migrate } from "./db/migrate.js";
import { startBackground } from "./worker-main.js";

await migrate((m) => console.log(m));
const app = await buildApp();
// WORKER_ENABLED=1 runs jobs + scheduler in the same process (simplest single-box deployment).
const stopWorker = config().WORKER_ENABLED ? startBackground() : null;
await app.listen({ port: config().PORT, host: "0.0.0.0" });
const shutdown = async () => { await app.close(); await stopWorker?.(); await closeDb(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
