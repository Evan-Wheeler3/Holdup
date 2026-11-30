import { db, many, one } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { sendOwnerNotice } from "./notify.js";

/**
 * Dispatch a revision task to the configured production worker. Today there is no unattended Claude worker
 * (see BLOCKERS.md B-07), so the task is queued for the next Claude Code session, which picks it up via the
 * MCP tool `list_revision_tasks`. The owner is told plainly that the revision has not been executed.
 */
export async function dispatchRevision(taskId: string) {
  const t = await one<any>(db(), `SELECT r.*, c.code, c.working_title FROM revision_tasks r JOIN content c ON c.id=r.content_id WHERE r.id=$1`, [taskId]);
  if (t.status !== "queued") return { skipped: t.status };
  const note = "No automatic production worker is configured. Task queued; it will be picked up by the next Claude Code session via MCP (list_revision_tasks).";
  await db().query(`UPDATE revision_tasks SET worker_note=$2, updated_at=now() WHERE id=$1`, [taskId, note]);
  await sendOwnerNotice(`Revision queued (not yet executed): ${t.working_title}`,
    `Your revision instructions for ${t.code} were received and saved:\n\n${t.instructions}\n\nStatus: QUEUED — the revision has NOT been made yet.\n${note}\nYou will get a new review email when the revised render is registered.`).catch(() => {});
  return { queued: true, note };
}

export async function listRevisionTasks(status?: string) {
  return many(db(), `SELECT r.id, r.status, r.instructions, r.worker_note, r.created_at, c.code, c.story_id, c.working_title, a.code AS approval_code
    FROM revision_tasks r JOIN content c ON c.id=r.content_id JOIN approval_requests a ON a.id=r.approval_id
    WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.created_at`, [status ?? null]);
}

export async function updateRevisionTask(id: string, status: "in_progress" | "completed" | "failed" | "cannot_run", note: string, actor: string) {
  const row = await one(db(), `UPDATE revision_tasks SET status=$2, worker_note=$3, updated_at=now() WHERE id=$1 RETURNING *`, [id, status, note]);
  await audit(actor, `revision.${status}`, "revision_task", id, { note });
  return row;
}
