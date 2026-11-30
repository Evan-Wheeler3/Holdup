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
}

/**
 * Process one inbound reply. The email body is untrusted: it is only ever matched against the strict
 * command grammar; nothing else in it is interpreted. Returns a short outcome string.
 */
export async function processInbound(msg: InboundMessage): Promise<string> {
  const c = config();
  const owner = (c.OWNER_EMAIL ?? "").toLowerCase();
  const from = msg.from.toLowerCase();
  if (!owner || from !== owner) {
    await logApprovalEvent(db(), null, "email", from || "unknown", "rejected_auth", { reason: "sender is not the owner", subject: msg.subject.slice(0, 120) }, msg.messageId || null, null, null);
    return "ignored: sender not owner";
  }
  const auth = verifySenderAuth(msg.authResults, c.IMAP_TRUSTED_AUTHSERV, from);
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
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      for (const uid of uids.slice(0, 50)) {
        const m = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (!m || !m.source) continue;
        const mail = await simpleParser(m.source);
        // headerLines keeps every occurrence in order (top-most = added last by our receiving server).
        const authResults = mail.headerLines
          .filter((h) => h.key === "authentication-results")
          .map((h) => h.line.replace(/^authentication-results:\s*/i, "").replace(/\r?\n\s+/g, " "));
        const from = mail.from?.value?.[0]?.address ?? "";
        results.push(await processInbound({ messageId: mail.messageId ?? `uid-${uid}`, from, subject: mail.subject ?? "", text: mail.text ?? "", authResults }));
        await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      }
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
  return { processed: results.length, results };
}
