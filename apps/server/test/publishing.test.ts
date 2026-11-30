import { appendFileSync, copyFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PlatformApiError } from "../src/adapters/types.js";
import { applyDecision, createApproval } from "../src/approvals/service.js";
import { scheduleSnapshots, takeSnapshot } from "../src/analytics/collector.js";
import { registerContent, registerRender } from "../src/content/service.js";
import { closeDb, db } from "../src/db/pool.js";
import { setSetting } from "../src/lib/settings.js";
import { checkPublicationStatus, retryPublication, runPublication } from "../src/publishing/orchestrator.js";
import { pathForKey } from "../src/storage/store.js";
import { disconnectAll, mockPlatforms, ready, testVideo, uniq } from "./helpers.js";

const meta = { title: "T", description: "D", hashtags: ["#a"], ai_disclosure: false };
let platforms: Awaited<ReturnType<typeof mockPlatforms>>;

async function approved(platformsWanted = ["youtube", "facebook"]) {
  const c = await registerContent({ story_id: uniq("pub"), working_title: "Pub test" }, "test");
  await registerRender(c.code, testVideo("pub-a", 3, "yellow"), "test", { durationSeconds: 3 });
  const { approval } = await createApproval(c.code, { platforms: Object.fromEntries(platformsWanted.map((p) => [p, meta])) }, "test");
  const out = await applyDecision({ action: "approve", code: approval.code, platforms: null }, { channel: "dashboard", actor: "owner" });
  if (!out.applied) throw new Error(out.message);
  return { c, approval, pubs: out.publications! };
}
const pubRow = async (id: string) => (await db().query(`SELECT * FROM publications WHERE id=$1`, [id])).rows[0];

beforeAll(ready);
beforeEach(async () => { await disconnectAll(); platforms = await mockPlatforms(); await setSetting("publishing_paused", false, "test"); });
afterAll(closeDb);

describe("publishing", () => {
  it("publishes, polls status to published and schedules analytics snapshots", async () => {
    const { pubs } = await approved(["youtube"]);
    const id = pubs[0]!.id;
    await runPublication(id);
    expect((await pubRow(id)).status).toBe("processing");
    await checkPublicationStatus(id);
    const p = await pubRow(id);
    expect(p.status).toBe("published");
    expect(p.platform_video_id).toMatch(/^mock_/);
    const snaps = (await db().query(`SELECT count(*)::int n FROM jobs WHERE type='analytics.snapshot' AND payload->>'publicationId'=$1`, [id])).rows[0].n;
    expect(snaps).toBe(14);
  });

  it("never uploads the same publication twice", async () => {
    const { pubs } = await approved(["youtube"]);
    const id = pubs[0]!.id;
    await runPublication(id);
    await runPublication(id); // e.g. duplicate job / retry after success
    await runPublication(id);
    expect(platforms.yt.published.length).toBe(1);
  });

  it("a Facebook failure does not re-publish YouTube; each retries independently", async () => {
    const { pubs } = await approved();
    const yt = pubs.find((p) => p.platform === "youtube")!.id, fb = pubs.find((p) => p.platform === "facebook")!.id;
    platforms.fb.failNextPublish = new PlatformApiError("bad video spec", 400, false, "validation");
    await runPublication(yt);
    await expect(runPublication(fb)).rejects.toThrow(/bad video spec/);
    expect((await pubRow(fb)).status).toBe("failed");
    expect((await pubRow(yt)).status).toBe("processing");
    await retryPublication(fb, "owner");
    await runPublication(fb);
    expect((await pubRow(fb)).status).toBe("processing");
    expect(platforms.yt.published.length).toBe(1);
    expect(platforms.fb.published.length).toBe(1);
  });

  it("transient errors keep the publication queued for retry", async () => {
    const { pubs } = await approved(["youtube"]);
    platforms.yt.failNextPublish = new PlatformApiError("503", 503, true, "server");
    await expect(runPublication(pubs[0]!.id)).rejects.toThrow();
    expect((await pubRow(pubs[0]!.id)).status).toBe("queued");
  });

  it("the global pause stops uploads", async () => {
    const { pubs } = await approved(["youtube"]);
    await setSetting("publishing_paused", true, "test");
    await expect(runPublication(pubs[0]!.id)).rejects.toThrow(/paused/);
    expect(platforms.yt.published.length).toBe(0);
  });

  it("refuses to upload if the file no longer matches the approved checksum", async () => {
    const { pubs, approval } = await approved(["youtube"]);
    const asset = (await db().query(`SELECT storage_key FROM assets WHERE version_id=$1 AND kind='render'`, [approval.version_id])).rows[0];
    const path = pathForKey(asset.storage_key);
    copyFileSync(path, path + ".bak");
    appendFileSync(path, "tampered");
    try {
      await expect(runPublication(pubs[0]!.id)).rejects.toThrow(/checksum/);
      expect(platforms.yt.published.length).toBe(0);
    } finally { copyFileSync(path + ".bak", path); }
  });

  it("refuses to publish without an approved request", async () => {
    const { pubs, approval } = await approved(["youtube"]);
    await db().query(`UPDATE approval_requests SET status='rejected' WHERE id=$1`, [approval.id]);
    await expect(runPublication(pubs[0]!.id)).rejects.toThrow(/refusing to publish/);
  });
});

describe("analytics snapshots", () => {
  it("appends snapshots, flags unchanged and delayed, and records failures", async () => {
    const { pubs } = await approved(["youtube"]);
    const id = pubs[0]!.id;
    await runPublication(id); await checkPublicationStatus(id);
    await takeSnapshot(id, "1h", new Date());
    await takeSnapshot(id, "3h", new Date(Date.now() - 2 * 3600_000));
    const rows = (await db().query(`SELECT schedule_label, unchanged, delayed, source, metrics FROM analytics_snapshots WHERE publication_id=$1 ORDER BY id`, [id])).rows;
    expect(rows).toHaveLength(2);
    expect(rows[1].unchanged).toBe(true);
    expect(rows[1].delayed).toBe(true);
    expect(rows[0].source).toBe("mock");
    platforms.yt.getVideoSnapshot = async () => { throw new PlatformApiError("quota", 403, true, "quota"); };
    await expect(takeSnapshot(id, "5h", new Date())).rejects.toThrow(/quota/);
    const err = (await db().query(`SELECT api_status FROM analytics_snapshots WHERE publication_id=$1 ORDER BY id DESC LIMIT 1`, [id])).rows[0];
    expect(err.api_status).toBe("quota_exhausted");
  });

  it("scheduling snapshots is idempotent", async () => {
    const { pubs } = await approved(["youtube"]);
    const at = new Date();
    expect(await scheduleSnapshots(pubs[0]!.id, at)).toBe(14);
    expect(await scheduleSnapshots(pubs[0]!.id, at)).toBe(0);
  });
});

describe("manual-publish mode (YouTube before API audit)", () => {
  it("does not call the upload API, emails an upload pack, and discovery links the manual upload", async () => {
    const { sentForTests } = await import("../src/notify/mailer.js");
    const { discoverContent } = await import("../src/analytics/collector.js");
    await setSetting("manual_publish_platforms", ["youtube"], "test");
    try {
      const { pubs } = await approved(["youtube"]);
      const id = pubs[0]!.id;
      sentForTests.length = 0;
      expect(await runPublication(id)).toEqual({ awaiting_manual_upload: true });
      await runPublication(id); // idempotent: no second email
      expect(platforms.yt.published.length).toBe(0);
      expect(sentForTests.filter((m) => m.subject.includes("Upload manually")).length).toBe(1);
      // Owner uploads with the exact title; discovery finds it on the channel.
      platforms.yt.listContent = async () => [{ platformVideoId: "manual123", title: "t", publishedAt: new Date().toISOString(), url: "https://youtube.com/shorts/manual123" }];
      await discoverContent();
      const p = await pubRow(id);
      expect(p.status).toBe("published");
      expect(p.platform_video_id).toBe("manual123");
    } finally { await setSetting("manual_publish_platforms", [], "test"); }
  });
});
