import { getAdapter } from "../adapters/registry.js";
import { PlatformApiError, type HttpClient } from "../adapters/types.js";
import { contextFor, getAccount } from "../auth/accounts.js";
import { db, maybeOne, one } from "../db/pool.js";
import { enqueue, PermanentJobError, RetryLaterError } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { getSetting, isPublishingPaused } from "../lib/settings.js";
import { config } from "../config.js";
import { pathForKey, sha256File } from "../storage/store.js";
import { sendOwnerNotice } from "../approvals/notify.js";
import { scheduleSnapshots } from "../analytics/collector.js";

export interface PublicationRow {
  id: string; content_id: string; version_id: string; approval_id: string | null; platform: string; account_id: string | null;
  status: string; idempotency_key: string; platform_video_id: string | null; public_url: string | null; title: string;
  description: string; hashtags: string[]; ai_disclosure: boolean | null; scheduled_for: Date | null; published_at: Date | null;
  attempts: number; last_error: string | null; upload_session: Record<string, unknown> | null; data_mode: string;
}

async function event(pubId: string, ev: string, detail: Record<string, unknown> = {}) {
  await db().query(`INSERT INTO publication_events (publication_id, event, detail) VALUES ($1,$2,$3)`, [pubId, ev, detail]);
}

/**
 * Verify, at the moment of upload, that this exact publication is authorized:
 * approved request, same version, platform chosen, and the file on disk still has the approved checksum.
 */
export async function assertAuthorized(pub: PublicationRow): Promise<{ filePath: string; bytes: number }> {
  if (!pub.approval_id) throw new PermanentJobError("Publication has no approval — refusing to publish");
  const a = await maybeOne<any>(db(), `SELECT * FROM approval_requests WHERE id=$1`, [pub.approval_id]);
  if (!a || a.status !== "approved") throw new PermanentJobError(`Approval is ${a?.status ?? "missing"} — refusing to publish`);
  if (a.version_id !== pub.version_id) throw new PermanentJobError("Approved version differs from publication version");
  const chosen: string[] = a.decision?.platforms ?? Object.keys(a.proposal.platforms);
  if (!chosen.includes(pub.platform)) throw new PermanentJobError(`${pub.platform} was not approved`);
  const asset = await maybeOne<{ storage_key: string; sha256: string }>(db(), `SELECT storage_key, sha256 FROM assets WHERE version_id=$1 AND kind='render'`, [pub.version_id]);
  if (!asset) throw new PermanentJobError("Render file missing for approved version");
  const filePath = pathForKey(asset.storage_key);
  const actual = await sha256File(filePath);
  if (actual.sha256 !== a.render_sha256 || asset.sha256 !== a.render_sha256) throw new PermanentJobError("Render checksum does not match the approved checksum — refusing to publish");
  return { filePath, bytes: actual.bytes };
}

export async function runPublication(publicationId: string, http: HttpClient = fetch): Promise<unknown> {
  const pub = await one<PublicationRow>(db(), `SELECT * FROM publications WHERE id=$1`, [publicationId]);
  if (["published", "cancelled", "rejected", "imported"].includes(pub.status)) return { skipped: pub.status };
  // Already uploaded (we have the platform ID) → never upload again; only reconcile status.
  if (pub.platform_video_id) {
    await enqueue("publish.status", { publicationId }, { idempotencyKey: `publish.status:${publicationId}:${pub.platform_video_id}` });
    return { reconcile: pub.platform_video_id };
  }
  if (await isPublishingPaused()) {
    await event(pub.id, "paused", {});
    throw new RetryLaterError("Publishing is globally paused", 300);
  }
  if (!pub.account_id) throw new PermanentJobError(`No connected ${pub.platform} account`);
  const { filePath, bytes } = await assertAuthorized(pub);

  // Manual-publish mode (e.g. YouTube before the API audit): never call the upload API; send the owner an upload pack.
  const manual = await getSetting<string[]>("manual_publish_platforms", ["youtube"]);
  if (manual.includes(pub.platform)) {
    if ((pub as any).metadata?.awaiting_manual_upload) return { awaiting_manual_upload: true };
    await db().query(`UPDATE publications SET status='queued', metadata=metadata || '{"awaiting_manual_upload": true}', updated_at=now() WHERE id=$1`, [pub.id]);
    await event(pub.id, "awaiting_manual_upload", {});
    const asset = await maybeOne<{ id: string }>(db(), `SELECT id FROM assets WHERE version_id=$1 AND kind='render'`, [pub.version_id]);
    await sendOwnerNotice(`Upload manually: ${pub.title} → ${pub.platform}`, [
      `Approved. ${pub.platform} is in manual-publish mode (API uploads are not yet allowed to be public), so please upload it yourself:`,
      ``, asset ? `Download (sign in to the dashboard first): ${config().PUBLIC_BASE_URL}/api/assets/${asset.id}/file` : `Download from the dashboard content page`,
      `Title: ${pub.title}`, `Description:\n${pub.description ?? ""}`, `Hashtags: ${(pub.hashtags ?? []).join(" ")}`,
      `AI-content disclosure: ${pub.ai_disclosure === null ? "platform default" : pub.ai_disclosure ? "YES (tick the altered/synthetic content box)" : "no"}`,
      pub.scheduled_for ? `Schedule for: ${new Date(pub.scheduled_for).toUTCString()}` : `Publish: now`,
      ``, `Use the exact title: the platform links your upload to this approval automatically (checked every 6 h).`,
    ].join("\n")).catch(() => {});
    return { awaiting_manual_upload: true };
  }

  const account = await getAccount(pub.account_id);
  const adapter = getAdapter(pub.platform);
  const ctx = contextFor(account, http);
  await db().query(`UPDATE publications SET status='uploading', attempts=attempts+1, updated_at=now() WHERE id=$1`, [pub.id]);
  await event(pub.id, "upload_started", { attempt: pub.attempts + 1, resume: Boolean(pub.upload_session) });

  try {
    const result = await adapter.publish(ctx, {
      filePath, fileSize: bytes, mimeType: "video/mp4", title: pub.title, description: pub.description ?? "", hashtags: pub.hashtags ?? [],
      aiDisclosure: pub.ai_disclosure, publishAt: pub.scheduled_for ?? undefined, resume: pub.upload_session, idempotencyKey: pub.idempotency_key,
    }, async (p) => {
      if (p.session) await db().query(`UPDATE publications SET upload_session=$2, updated_at=now() WHERE id=$1`, [pub.id, p.session]);
      await event(pub.id, `progress:${p.phase}`, { bytesSent: p.bytesSent, totalBytes: p.totalBytes });
    });
    await db().query(
      `UPDATE publications SET platform_video_id=$2, public_url=$3, status=$4, last_error=NULL, updated_at=now() WHERE id=$1`,
      [pub.id, result.platformVideoId, result.url ?? null, result.state === "scheduled" ? "scheduled" : "processing"]);
    await event(pub.id, "uploaded", { platformVideoId: result.platformVideoId, state: result.state });
    await audit("system", "publication.uploaded", "publication", pub.id, { platform: pub.platform, platformVideoId: result.platformVideoId });
    await enqueue("publish.status", { publicationId }, { idempotencyKey: `publish.status:${publicationId}:${result.platformVideoId}`, runAt: new Date(Date.now() + 60_000) });
    return { platformVideoId: result.platformVideoId, state: result.state };
  } catch (e) {
    const err = e as PlatformApiError;
    const message = (e as Error).message;
    await event(pub.id, "upload_error", { message, kind: err.kind, status: err.status });
    if (e instanceof PlatformApiError && err.kind === "quota") {
      await db().query(`UPDATE publications SET status='queued', last_error=$2, updated_at=now() WHERE id=$1`, [pub.id, message]);
      throw new RetryLaterError(message, 3600);
    }
    if (e instanceof PlatformApiError && err.retryable) {
      await db().query(`UPDATE publications SET status='queued', last_error=$2, updated_at=now() WHERE id=$1`, [pub.id, message]);
      throw e;
    }
    await db().query(`UPDATE publications SET status='failed', last_error=$2, updated_at=now() WHERE id=$1`, [pub.id, message]);
    await sendOwnerNotice(`Publishing failed on ${pub.platform}`, `Publication ${pub.id} (${pub.title}) failed: ${message}\nOther platforms are unaffected. Retry from the dashboard after fixing the cause.`).catch(() => {});
    throw new PermanentJobError(message);
  }
}

/** Poll platform processing state until published/failed. Bounded to 24 h. */
export async function checkPublicationStatus(publicationId: string, http: HttpClient = fetch): Promise<unknown> {
  const pub = await one<PublicationRow & { created_at: Date }>(db(), `SELECT * FROM publications WHERE id=$1`, [publicationId]);
  if (!pub.platform_video_id || !pub.account_id) return { skipped: "no platform id" };
  if (pub.status === "published") return { already: "published" };
  const adapter = getAdapter(pub.platform);
  const st = await adapter.getPublishStatus(contextFor(await getAccount(pub.account_id), http), pub.platform_video_id);
  await event(pub.id, `status:${st.state}`, { error: st.error });
  if (st.state === "published") {
    const r = await db().query(`UPDATE publications SET status='published', published_at=COALESCE(published_at, now()), public_url=COALESCE($2, public_url), updated_at=now() WHERE id=$1 AND status <> 'published' RETURNING published_at`, [pub.id, st.url ?? null]);
    if (r.rowCount) {
      await scheduleSnapshots(pub.id, new Date(r.rows[0].published_at));
      await db().query(`UPDATE content SET status='published', updated_at=now() WHERE id=$1`, [pub.content_id]);
      await sendOwnerNotice(`Published on ${pub.platform}`, `${pub.title}\n${st.url ?? pub.public_url ?? ""}`).catch(() => {});
    }
    return { published: true };
  }
  if (st.state === "failed" || st.state === "rejected") {
    await db().query(`UPDATE publications SET status=$2, last_error=$3, updated_at=now() WHERE id=$1`, [pub.id, st.state, st.error ?? null]);
    await sendOwnerNotice(`Platform ${st.state} the upload on ${pub.platform}`, `${pub.title}: ${st.error ?? ""}`).catch(() => {});
    return { state: st.state };
  }
  if (st.state === "scheduled") {
    if (pub.status !== "scheduled") await db().query(`UPDATE publications SET status='scheduled', updated_at=now() WHERE id=$1`, [pub.id]);
    const due = pub.scheduled_for ? Math.max(120, (new Date(pub.scheduled_for).getTime() - Date.now()) / 1000 + 120) : 900;
    throw new RetryLaterError("Scheduled on platform; checking again after publish time", Math.round(due));
  }
  if (Date.now() - new Date(pub.created_at).getTime() > 24 * 3600_000) {
    await db().query(`UPDATE publications SET status='failed', last_error='Processing did not finish within 24 h', updated_at=now() WHERE id=$1`, [pub.id]);
    return { state: "timeout" };
  }
  throw new RetryLaterError("Still processing", 120);
}

/** Owner-initiated retry of a failed publication (independent of other platforms). */
export async function retryPublication(publicationId: string, actor: string) {
  const pub = await one<PublicationRow>(db(), `SELECT * FROM publications WHERE id=$1`, [publicationId]);
  if (!["failed", "queued"].includes(pub.status)) throw Object.assign(new Error(`Cannot retry a publication in status ${pub.status}`), { statusCode: 409 });
  let accountId = pub.account_id;
  if (!accountId) {
    const acc = await maybeOne<{ id: string }>(db(), `SELECT id FROM platform_accounts WHERE platform=$1 AND status='connected' ORDER BY connected_at LIMIT 1`, [pub.platform]);
    if (!acc) throw Object.assign(new Error(`Connect a ${pub.platform} account first`), { statusCode: 409 });
    accountId = acc.id;
  }
  await db().query(`UPDATE publications SET status='queued', account_id=$2, last_error=NULL, updated_at=now() WHERE id=$1`, [pub.id, accountId]);
  const n = await one<{ n: number }>(db(), `SELECT count(*)::int n FROM jobs WHERE type='publish.run' AND payload->>'publicationId'=$1`, [pub.id]);
  await enqueue("publish.run", { publicationId: pub.id }, { idempotencyKey: `publish.run:${pub.id}:retry${n.n}`, maxAttempts: 6 });
  await audit(actor, "publication.retry", "publication", pub.id, {});
  return { queued: true };
}
