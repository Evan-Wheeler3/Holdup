import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { config } from "../config.js";
import { db } from "../db/pool.js";
import { logApprovalEvent } from "./service.js";
import { applyDecision } from "./service.js";
import { parseReply, verifySenderAuth } from "./parser.js";
import { sendOwnerNotice } from "./notify.js";

export interface InboundMessage {
  messageId: string;
  from: string;             // bare address
  subject: string;
  text: string;
  authResults: string[];    // raw Authentication-Results header values
  /** Lower-cased header names → values, used to recognise the platform's own and other automated mail. */
  headers?: Record<string, string>;
  /**
   * Same-mailbox mode (OWNER_EMAIL == IMAP_USER): true when this Message-ID is also in the account's Sent folder,
   * i.e. it was really sent by the logged-in account. Spoofed mail can't get there.
   */
  inOwnSentFolder?: boolean;
}

/** The platform's own notifications and any auto-replies (vacation responders, bounces) are never commands. */
export function isAutomated(h: Record<string, string> = {}): boolean {
  if (h["x-holdup-system"]) return true;
  const auto = (h["auto-submitted"] ?? "no").toLowerCase();
  if (auto !== "no") return true;
  if (/^(bulk|junk|list|auto_reply)$/i.test(h["precedence"] ?? "")) return true;
  if (h["x-autoreply"] || h["x-autorespond"]) return true;
  return false;
}

export const sameMailboxMode = () => {
  const c = config();
  return Boolean(c.OWNER_EMAIL && c.IMAP_USER && c.OWNER_EMAIL.toLowerCase() === c.IMAP_USER.toLowerCase());
};

/**
 * Which unseen INBOX messages the poller may open (and later mark read).
 * Same-mailbox mode: the mailbox is the owner's real inbox, so only messages whose From is the owner are candidates —
 * only those could ever be approved, and the owner's other unread mail is never opened or marked read.
 * This only narrows the candidate set; sender authentication and the strict parser still run on every candidate.
 * Dedicated-mailbox mode: every unseen message (non-owner mail is logged as rejected_auth for the audit trail).
 */
export function inboxSearchQuery(): { seen: false; from?: string } {
  return sameMailboxMode() ? { seen: false, from: config().OWNER_EMAIL! } : { seen: false };
}

/**
 * Process one inbound reply. The email body is untrusted: it is only ever matched against the strict
 * command grammar; nothing else in it is interpreted. Returns a short outcome string.
 */
export async function processInbound(msg: InboundMessage): Promise<string> {
  const c = config();
  const owner = (c.OWNER_EMAIL ?? "").toLowerCase();
  const from = msg.from.toLowerCase();
  if (isAutomated(msg.headers)) return "ignored: automated/system message"; // no notice — prevents mail loops
  if (!owner || from !== owner) {
    await logApprovalEvent(db(), null, "email", from || "unknown", "rejected_auth", { reason: "sender is not the owner", subject: msg.subject.slice(0, 120) }, msg.messageId || null, null, null);
    return "ignored: sender not owner";
  }
  const auth = sameMailboxMode()
    ? (msg.inOwnSentFolder ? { ok: true, detail: "found in the account's own Sent folder" } : { ok: false, detail: "not found in the account's Sent folder (possible spoof)" })
    : verifySenderAuth(msg.authResults, c.IMAP_TRUSTED_AUTHSERV, from);
  if (!auth.ok) {
    await logApprovalEvent(db(), null, "email", from, "rejected_auth", { reason: auth.detail }, msg.messageId || null, null, null);
    await sendOwnerNotice("Reply not accepted", `A reply claiming to be from you failed sender authentication (${auth.detail}). Nothing was changed. If this was you, use the review link instead.`).catch(() => {});
    return `rejected: ${auth.detail}`;
  }
  const parsed = parseReply(msg.text);
  if (!parsed.ok) {
    await logApprovalEvent(db(), null, "email", from, "needs_clarification", { reason: parsed.reason, detail: parsed.detail }, msg.messageId || null, msg.text.slice(0, 500), null);
    await sendOwnerNotice("Please clarify your reply", `Your reply "${msg.subject}" could not be applied: ${parsed.detail}\n\nNothing was changed. Reply with exactly one line, e.g. APPROVE HU-XXXX-XXXX`).catch(() => {});
    return `clarification: ${parsed.reason}`;
  }
  const out = await applyDecision(parsed.command, { channel: "email", actor: from, messageId: msg.messageId || null, rawExcerpt: msg.text.slice(0, 500) });
  if (!(out.applied === false && out.outcome === "rejected_replay")) {
    await sendOwnerNotice(out.applied ? `Done: ${parsed.command.action.toUpperCase()} ${parsed.command.code}` : `Not applied: ${parsed.command.code}`, out.message).catch(() => {});
  }
  return out.applied ? `applied: ${out.status}` : `not applied: ${out.outcome}`;
}

/** Poll the dedicated mailbox over IMAP for unseen replies. Safe to run every minute. */
export async function pollMailbox(): Promise<{ processed: number; results: string[] }> {
  const c = config();
  if (!c.IMAP_HOST || !c.IMAP_USER || !c.IMAP_PASSWORD) return { processed: 0, results: ["imap not configured"] };
  const client = new ImapFlow({ host: c.IMAP_HOST, port: c.IMAP_PORT, secure: true, auth: { user: c.IMAP_USER, pass: c.IMAP_PASSWORD }, logger: false });
  const results: string[] = [];
  await client.connect();
  try {
    // Same-mailbox mode: locate the Sent folder (Gmail: "[Gmail]/Sent Mail") to verify replies came from this account.
    const sentPath = sameMailboxMode() ? (await client.list()).find((b) => b.specialUse === "\\Sent")?.path ?? null : null;
    // Collect unseen INBOX messages first, then process each (a mailbox lock can't be nested in imapflow).
    const lock = await client.getMailboxLock("INBOX");
    const pending: { uid: number; source: Buffer }[] = [];
    try {
      const uids = (await client.search(inboxSearchQuery(), { uid: true })) || [];
      for (const uid of uids.slice(0, 50)) {
        const m = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (m && m.source) pending.push({ uid, source: m.source });
      }
    } finally { lock.release(); }
    {
      for (const { uid, source } of pending) {
        const mail = await simpleParser(source);
        // headerLines keeps every occurrence in order (top-most = added last by our receiving server).
        const authResults = mail.headerLines
          .filter((h) => h.key === "authentication-results")
          .map((h) => h.line.replace(/^authentication-results:\s*/i, "").replace(/\r?\n\s+/g, " "));
        const from = mail.from?.value?.[0]?.address ?? "";
        const headers: Record<string, string> = {};
        for (const h of mail.headerLines) headers[h.key] = h.line.replace(/^[^:]+:\s*/, "").trim();
        const messageId = mail.messageId ?? `uid-${uid}`;
        let inOwnSentFolder = false;
        if (sentPath && mail.messageId && !isAutomated(headers)) {
          const sentLock = await client.getMailboxLock(sentPath, { readOnly: true });
          try { inOwnSentFolder = ((await client.search({ header: { "message-id": mail.messageId } }, { uid: true })) || []).length > 0; }
          finally { sentLock.release(); }
        }
        results.push(await processInbound({ messageId, from, subject: mail.subject ?? "", text: mail.text ?? "", authResults, headers, inOwnSentFolder }));
        // Mark read only after processing; a crash before this just re-reads it, and Message-ID replay protection
        // guarantees a decision is never applied twice.
        const inbox = await client.getMailboxLock("INBOX");
        try { await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }); } finally { inbox.release(); }
      }
    }
  } finally { await client.logout().catch(() => {}); }
  return { processed: results.length, results };
}
