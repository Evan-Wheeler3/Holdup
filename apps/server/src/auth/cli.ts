// Usage:
//   tsx src/auth/cli.ts hash-password '<password>'        → prints OWNER_PASSWORD_HASH value
//   tsx src/auth/cli.ts create-token <name> [scopes,...]  → prints a new API token once (stored hashed)
import { closeDb } from "../db/pool.js";
import { migrate } from "../db/migrate.js";
import { hashPassword } from "../lib/crypto.js";
import { createApiToken } from "./session.js";

const [cmd, a, b] = process.argv.slice(2);
if (cmd === "hash-password" && a) console.log(hashPassword(a));
else if (cmd === "create-token" && a) {
  await migrate();
  console.log(await createApiToken(a, (b ?? "production,read").split(",")));
  await closeDb();
} else {
  console.error("usage: hash-password <pw> | create-token <name> [scopes]");
  process.exit(1);
}
