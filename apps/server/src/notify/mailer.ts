import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import nodemailer from "nodemailer";
import { config } from "../config.js";
import { storageRoot } from "../storage/store.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: { filename: string; path: string; contentType?: string }[];
  headers?: Record<string, string>;
}

export interface SentMail { messageId: string; transport: "smtp" | "dev_outbox"; path?: string }

/** Marks every email the platform sends, so the inbox poller never treats its own mail as a reply (loop guard). */
export const SYSTEM_HEADERS = { "Auto-Submitted": "auto-generated", "X-HoldUp-System": "1" };

/** Tests can capture mail here. */
export const sentForTests: Mail[] = [];

export async function sendMail(m: Mail): Promise<SentMail> {
  const c = config();
  if (c.NODE_ENV === "test") { sentForTests.push({ ...m, headers: { ...SYSTEM_HEADERS, ...(m.headers ?? {}) } }); return { messageId: `<test-${sentForTests.length}@holdup.local>`, transport: "dev_outbox" }; }
  if (!c.SMTP_URL) {
    // Development fallback — clearly NOT delivered. Shown as a warning on the dashboard health panel.
    const dir = join(storageRoot(), "outbox");
    await mkdir(dir, { recursive: true });
    const path = join(dir, `${Date.now()}-${m.subject.replace(/[^a-z0-9]+/gi, "_").slice(0, 60)}.txt`);
    await writeFile(path, `To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n\nAttachments: ${(m.attachments ?? []).map((a) => a.filename).join(", ") || "none"}\n`);
    return { messageId: `<outbox-${Date.now()}@holdup.local>`, transport: "dev_outbox", path };
  }
  const t = nodemailer.createTransport(c.SMTP_URL);
  const info = await t.sendMail({ from: c.MAIL_FROM ?? c.IMAP_USER, to: m.to, subject: m.subject, text: m.text, html: m.html, attachments: m.attachments, headers: { ...SYSTEM_HEADERS, ...(m.headers ?? {}) } });
  return { messageId: info.messageId, transport: "smtp" };
}
