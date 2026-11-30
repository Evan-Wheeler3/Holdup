import { migrate } from "./migrate.js";
import { closeDb } from "./pool.js";
const ran = await migrate((m) => console.log(m));
console.log(ran.length ? `${ran.length} migration(s) applied` : "database up to date");
await closeDb();
