import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { processInbound } from "../src/approvals/inbound.js";
import { sendReviewEmail } from "../src/approvals/notify.js";
import { applyDecision, createApproval } from "../src/approvals/service.js";
import { registerContent, registerRender } from "../src/content/service.js";
import { closeDb, db } from "../src/db/pool.js";
import { sentForTests } from "../src/notify/mailer.js";
import { setConfigForTests } from "../src/config.js";
import { disconnectAll, mockPlatforms, ready, testVideo, uniq } from "./helpers.js";

const AUTH_OK = ["mx.google.com; dkim=pass header.i=@example.com; spf=pass; dmarc=pass header.from=example.com"];
const proposal = {
  platforms: {
    youtube: { title: "The Warship That Sailed for Twenty Minutes", description: "A true story.", hashtags: ["#shorts", "#history"], ai_disclosure: false },
    facebook: { title: "The Warship That Sailed for Twenty Minutes", description: "A true story.", hashtags: ["#history"], ai_disclosure: false },
  },
};

async function freshContent(video = testVideo("flow-a", 4, "red")) {
  const c = await registerContent({ story_id: uniq("vasa"), working_title: "Vasa" }, "test");
  await registerRender(c.code, video, "test", { durationSeconds: 4 });
  return c;
}
const reply = (code: string, text: string, opts: Partial<{ from: string; auth: string[]; id: string }> = {}) =>
  processInbound({ messageId: opts.id ?? `<${uniq("m")}@example.com>`, from: opts.from ?? "owner@example.com", subject: `Re: ${code}`, text, authResults: opts.auth ?? AUTH_OK });

beforeAll(ready);
beforeEach(async () => { await disconnectAll(); await mockPlatforms(); });
afterAll(closeDb);

describe("approval workflow", () => {
  it("creates a request tied to the exact render checksum and emails the owner", async () => {
    setConfigForTests({ PUBLIC_BASE_URL: "https://studio.example.com" });
    const c = await freshContent();
    const { approval, token } = await createApproval(c.code, proposal, "test");
    expect(approval.code).toMatch(/^HU-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(approval.render_sha256).toHaveLength(64);
    sentForTests.length = 0;
    await sendReviewEmail(approval.id, token);
    const mail = sentForTests.at(-1)!;
    expect(mail.to).toBe("owner@example.com");
    expect(mail.text).toContain(`APPROVE ${approval.code}`);
    expect(mail.text).toContain("Duration: 4.0 s");
    expect(mail.text).toContain("/review/");
    expect(mail.text).not.toMatch(/access_token|refresh_token/);
    expect(mail.attachments?.length).toBe(1);
    expect(mail.attachments![0]!.filename).not.toMatch(/preview/);
    setConfigForTests({ PUBLIC_BASE_URL: "http://localhost:8787" });
  });

  it("on a non-public server the email omits the link and relies on the attachment + reply", async () => {
    setConfigForTests({ PUBLIC_BASE_URL: "http://localhost:8787" });
    const c = await freshContent();
    const { approval, token } = await createApproval(c.code, proposal, "test");
    sentForTests.length = 0;
    await sendReviewEmail(approval.id, token);
    const mail = sentForTests.at(-1)!;
    expect(mail.text).not.toContain("/review/");
    expect(mail.text).toContain(`APPROVE ${approval.code}`);
    expect(mail.text).toMatch(/CST|CDT/); // expiry shown in the owner's timezone (Central)
  });

  it("attaches a phone-sized preview when the render is too big to email", async () => {
    const { execFileSync } = await import("node:child_process");
    const big = "/tmp/holdup-test-media/big.mp4";
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1080x1920:d=3:r=30", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "8", "-pix_fmt", "yuv420p", big]);
    const { statSync } = await import("node:fs");
    const size = statSync(big).size;
    setConfigForTests({ EMAIL_ATTACH_LIMIT_BYTES: Math.floor(size / 3) });
    try {
      const c = await freshContent(big);
      const { approval, token } = await createApproval(c.code, proposal, "test");
      sentForTests.length = 0;
      await sendReviewEmail(approval.id, token);
      const mail = sentForTests.at(-1)!;
      expect(mail.attachments?.[0]?.filename).toMatch(/-preview\.mp4$/);
      expect(mail.text).toMatch(/smaller preview copy is attached/);
    } finally { setConfigForTests({}); }
  });

  it("applies the owner's default AI-disclosure setting when Claude leaves it unset", async () => {
    const c = await freshContent();
    const { approval } = await createApproval(c.code, { platforms: { youtube: { title: "x", description: "", hashtags: [] } } }, "test");
    expect((approval.proposal.platforms as any).youtube.ai_disclosure).toBe(false);
  });

  it("APPROVE by authenticated email creates one publication per platform and queues publishing", async () => {
    const c = await freshContent();
    const { approval } = await createApproval(c.code, proposal, "test");
    expect(await reply(approval.code, `APPROVE ${approval.code}`)).toBe("applied: approved");
    const pubs = (await db().query(`SELECT platform, status FROM publications WHERE approval_id=$1 ORDER BY platform`, [approval.id])).rows;
    expect(pubs.map((p) => p.platform)).toEqual(["facebook", "youtube"]);
    const jobs = (await db().query(`SELECT count(*)::int n FROM jobs WHERE type='publish.run' AND payload->>'publicationId' = ANY($1)`, [pubs.length ? (await db().query(`SELECT array_agg(id::text) a FROM publications WHERE approval_id=$1`, [approval.id])).rows[0].a : []])).rows[0];
    expect(jobs.n).toBe(2);
  });

  it("APPROVE … YOUTUBE ONLY publishes only YouTube", async () => {
    const c = await freshContent();
    const { approval } = await createApproval(c.code, proposal, "test");
    await reply(approval.code, `APPROVE ${approval.code} YOUTUBE ONLY`);
    const pubs = (await db().query(`SELECT platform FROM publications WHERE approval_id=$1`, [approval.id])).rows;
    expect(pubs.map((p) => p.platform)).toEqual(["youtube"]);
  });

  it("rejects replays, other senders, failed authentication and ambiguous replies", async () => {
    const c = await freshContent();
    const { approval } = await createApproval(c.code, proposal, "test");
    expect(await reply(approval.code, `APPROVE ${approval.code}`, { from: "attacker@example.com" })).toMatch(/sender not owner/);
    expect(await reply(approval.code, `APPROVE ${approval.code}`, { auth: ["mx.google.com; dkim=fail; spf=fail; dmarc=fail"] })).toMatch(/rejected/);
    expect(await reply(approval.code, `Looks great, go ahead`)).toMatch(/clarification/);
    let status = (await db().query(`SELECT status FROM approval_requests WHERE id=$1`, [approval.id])).rows[0].status;
    expect(status).toBe("pending");
    const id = `<${uniq("replay")}@example.com>`;
    expect(await reply(approval.code, `HOLD ${approval.code}`, { id })).toBe("applied: held");
    expect(await reply(approval.code, `APPROVE ${approval.code}`, { id })).toBe("not applied: rejected_replay");
    status = (await db().query(`SELECT status FROM approval_requests WHERE id=$1`, [approval.id])).rows[0].status;
    expect(status).toBe("held");
    // Held → can still be approved with a new message.
    expect(await reply(approval.code, `APPROVE ${approval.code}`)).toBe("applied: approved");
    // A second approval of a decided request does nothing.
    expect(await reply(approval.code, `APPROVE ${approval.code}`)).toBe("not applied: rejected_state");
    const n = (await db().query(`SELECT count(*)::int n FROM publications WHERE content_id=$1`, [c.id])).rows[0].n;
    expect(n).toBe(2);
  });

  it("expired approvals cannot be used", async () => {
    const c = await freshContent();
    const { approval } = await createApproval(c.code, proposal, "test");
    await db().query(`UPDATE approval_requests SET expires_at=now() - interval '1 minute' WHERE id=$1`, [approval.id]);
    expect(await reply(approval.code, `APPROVE ${approval.code}`)).toBe("not applied: rejected_expired");
  });

  it("a new render supersedes the pending approval (re-approval required)", async () => {
    const c = await freshContent(testVideo("flow-b", 4, "blue"));
    const { approval } = await createApproval(c.code, proposal, "test");
    await registerRender(c.code, testVideo("flow-c", 4, "green"), "test");
    expect(await reply(approval.code, `APPROVE ${approval.code}`)).toBe("not applied: rejected_state");
    const s = (await db().query(`SELECT status FROM approval_requests WHERE id=$1`, [approval.id])).rows[0].status;
    expect(s).toBe("superseded");
  });

  it("REVISE records the task and says it has NOT been executed", async () => {
    const c = await freshContent();
    const { approval } = await createApproval(c.code, proposal, "test");
    const out = await applyDecision({ action: "revise", code: approval.code, instructions: "Shorter hook" }, { channel: "email", actor: "owner@example.com" });
    expect(out.applied).toBe(true);
    if (out.applied) expect(out.message).toMatch(/NOT been made yet/);
    const t = (await db().query(`SELECT status, instructions FROM revision_tasks WHERE approval_id=$1`, [approval.id])).rows[0];
    expect(t).toEqual({ status: "queued", instructions: "Shorter hook" });
  });

  it("a platform outside the proposal needs clarification", async () => {
    const c = await freshContent();
    const { approval } = await createApproval(c.code, { platforms: { youtube: proposal.platforms.youtube } }, "test");
    expect(await reply(approval.code, `APPROVE ${approval.code} FACEBOOK ONLY`)).toBe("not applied: needs_clarification");
  });

  it("refuses to create an approval without a render", async () => {
    const c = await registerContent({ story_id: uniq("norender"), working_title: "x" }, "test");
    await expect(createApproval(c.code, proposal, "test")).rejects.toThrow(/No rendered version/);
  });
});

describe("single business mailbox (OWNER_EMAIL == IMAP_USER)", () => {
  const self = "owner@example.com";
  it("ignores the platform's own emails and auto-replies — no clarification loop", async () => {
    const c = await freshContent();
    const { approval, token } = await createApproval(c.code, proposal, "test");
    sentForTests.length = 0;
    await sendReviewEmail(approval.id, token);
    const review = sentForTests.at(-1)!;
    // The review email itself lists every command; if it were read back as a reply it must be ignored silently.
    const out = await processInbound({ messageId: `<${uniq("own")}@x>`, from: self, subject: review.subject, text: review.text, authResults: AUTH_OK, headers: Object.fromEntries(Object.entries(review.headers!).map(([k, v]) => [k.toLowerCase(), v])) });
    expect(out).toBe("ignored: automated/system message");
    const vacation = await processInbound({ messageId: `<${uniq("vac")}@x>`, from: self, subject: "Out of office", text: `APPROVE ${approval.code}`, authResults: AUTH_OK, headers: { "auto-submitted": "auto-replied" } });
    expect(vacation).toBe("ignored: automated/system message");
    expect(sentForTests.length).toBe(1); // nothing new sent
    expect((await db().query(`SELECT status FROM approval_requests WHERE id=$1`, [approval.id])).rows[0].status).toBe("pending");
  });

  it("accepts a reply only if it is in the account's own Sent folder", async () => {
    setConfigForTests({ OWNER_EMAIL: self, IMAP_USER: self });
    try {
      const c = await freshContent();
      const { approval } = await createApproval(c.code, proposal, "test");
      const spoof = await processInbound({ messageId: `<${uniq("s")}@x>`, from: self, subject: "Re", text: `APPROVE ${approval.code}`, authResults: AUTH_OK, inOwnSentFolder: false });
      expect(spoof).toMatch(/rejected: not found in the account's Sent folder/);
      const real = await processInbound({ messageId: `<${uniq("r")}@x>`, from: self, subject: "Re", text: `APPROVE ${approval.code}`, authResults: [], inOwnSentFolder: true });
      expect(real).toBe("applied: approved");
    } finally { setConfigForTests({}); }
  });
});
