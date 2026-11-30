import type { Queryable } from "../db/pool.js";
import { db } from "../db/pool.js";

export async function audit(
  actor: string,
  action: string,
  entityType: string | null,
  entityId: string | null,
  detail: Record<string, unknown> = {},
  q: Queryable = db(),
): Promise<void> {
  await q.query(
    `INSERT INTO audit_log (actor, action, entity_type, entity_id, detail) VALUES ($1,$2,$3,$4,$5)`,
    [actor, action, entityType, entityId, detail],
  );
}
