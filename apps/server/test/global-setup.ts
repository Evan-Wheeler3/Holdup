import pg from "pg";
import { rm } from "node:fs/promises";

/** Fresh schema for every test run. Refuses to touch a database whose name doesn't end in _test. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:5432/holdup_test";
  if (!/_test(\?|$)/.test(url)) throw new Error(`Refusing to reset non-test database: ${url}`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
  await rm("/tmp/holdup-test-storage", { recursive: true, force: true });
}
