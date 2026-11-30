import { dailySweep, discoverContent, takeSnapshot } from "../analytics/collector.js";
import { pollMailbox } from "../approvals/inbound.js";
import { sendReviewEmail } from "../approvals/notify.js";
import { dispatchRevision } from "../approvals/revisions.js";
import { expireOldApprovals } from "../approvals/service.js";
import { extractPackage } from "../content/package.js";
import { checkPublicationStatus, runPublication } from "../publishing/orchestrator.js";
import type { Handler } from "./worker.js";

export const handlers: Record<string, Handler> = {
  "approval.notify": (j) => sendReviewEmail(j.payload.approvalId, j.payload.token),
  "approvals.expire": () => expireOldApprovals(),
  "mailbox.poll": () => pollMailbox(),
  "revision.dispatch": (j) => dispatchRevision(j.payload.revisionTaskId),
  "package.extract": (j) => extractPackage(j.payload.versionId, j.payload.options ?? {}),
  "publish.run": (j) => runPublication(j.payload.publicationId),
  "publish.status": (j) => checkPublicationStatus(j.payload.publicationId),
  "analytics.snapshot": (j) => takeSnapshot(j.payload.publicationId, j.payload.label, new Date(j.payload.requestedAt)),
  "analytics.daily": () => dailySweep(),
  "content.discover": () => discoverContent(),
};
