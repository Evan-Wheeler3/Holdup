import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FacebookAdapter, insightValue } from "../src/adapters/facebook/facebook.js";
import { CAPABILITY_KEYS } from "../src/adapters/types.js";
import { YouTubeAdapter, buildDescription, parseIsoDuration } from "../src/adapters/youtube/youtube.js";
import { PLANNED } from "../src/adapters/planned.js";

type Call = { url: string; method: string; headers: Record<string, string>; bodyLen?: number; body?: string };
function fakeHttp(routes: (c: Call) => Response) {
  const calls: Call[] = [];
  const http = async (url: string, init: RequestInit = {}) => {
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const b = init.body as any;
    const c: Call = { url, method: init.method ?? "GET", headers, bodyLen: b?.length ?? b?.byteLength, body: typeof b === "string" ? b : undefined };
    calls.push(c);
    return routes(c);
  };
  return { http, calls };
}
const json = (o: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
const ctx = (http: any, ext = "UC123") => ({ accountExternalId: ext, http, getCredentials: async () => ({ access_token: "tok", scope: "https://www.googleapis.com/auth/yt-analytics.readonly" }) });

describe("adapter contract", () => {
  it("every adapter and planned platform declares every capability explicitly", () => {
    for (const caps of [new YouTubeAdapter().capabilities, new FacebookAdapter().capabilities, ...PLANNED.map((p) => p.capabilities)]) {
      for (const k of CAPABILITY_KEYS) expect(caps[k], k).toBeDefined();
    }
    expect(new FacebookAdapter().capabilities.revenueAnalytics.supported).toBe(false);
  });
});

describe("YouTube adapter", () => {
  it("helpers", () => {
    expect(parseIsoDuration("PT1M5S")).toBe(65);
    expect(parseIsoDuration("PT59S")).toBe(59);
    expect(buildDescription("Story.", ["shorts", "#history"])).toBe("Story.\n\n#shorts #history");
  });

  it("resumable upload: init → chunks → video id, with AI disclosure and scheduling fields", async () => {
    const file = "/tmp/holdup-yt-upload.bin";
    writeFileSync(file, Buffer.alloc(9 * 1024 * 1024, 1));
    const size = 9 * 1024 * 1024;
    let received = 0;
    const { http, calls } = fakeHttp((c) => {
      if (c.method === "POST" && c.url.includes("uploadType=resumable")) return new Response(null, { status: 200, headers: { location: "https://upload.example/session1" } });
      if (c.method === "PUT" && c.url === "https://upload.example/session1") {
        received += c.bodyLen ?? 0;
        if (received < size) return new Response(null, { status: 308, headers: { range: `bytes=0-${received - 1}` } });
        return json({ id: "vid123", status: { uploadStatus: "uploaded", privacyStatus: "private", publishAt: "2030-01-01T00:00:00Z" } }, 200);
      }
      return new Response("unexpected", { status: 500 });
    });
    const progress: any[] = [];
    const r = await new YouTubeAdapter().publish(ctx(http), {
      filePath: file, fileSize: size, mimeType: "video/mp4", title: "T", description: "D", hashtags: ["#shorts"], aiDisclosure: true,
      publishAt: new Date("2030-01-01T00:00:00Z"), idempotencyKey: "k",
    }, async (p) => { progress.push(p); });
    expect(r).toMatchObject({ platformVideoId: "vid123", state: "scheduled" });
    const init = JSON.parse(calls[0]!.body!);
    expect(init.status).toMatchObject({ privacyStatus: "private", publishAt: "2030-01-01T00:00:00.000Z", containsSyntheticMedia: true, selfDeclaredMadeForKids: false });
    expect(calls[0]!.headers["x-upload-content-length"]).toBe(String(size));
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2);
    expect(progress.some((p) => p.session?.sessionUrl === "https://upload.example/session1")).toBe(true);
  });

  it("resumes an interrupted upload from the server's byte offset", async () => {
    const file = "/tmp/holdup-yt-upload2.bin";
    writeFileSync(file, Buffer.alloc(1000, 2));
    const { http, calls } = fakeHttp((c) => {
      if (c.method === "PUT" && c.headers["content-range"] === "bytes */1000") return new Response(null, { status: 308, headers: { range: "bytes=0-599" } });
      if (c.method === "PUT") return json({ id: "vidR", status: {} });
      return new Response("unexpected", { status: 500 });
    });
    const r = await new YouTubeAdapter().publish(ctx(http), { filePath: file, fileSize: 1000, mimeType: "video/mp4", title: "T", description: "", hashtags: [], aiDisclosure: null, resume: { sessionUrl: "https://upload.example/s2" }, idempotencyKey: "k" }, async () => {});
    expect(r.platformVideoId).toBe("vidR");
    expect(calls[1]!.headers["content-range"]).toBe("bytes 600-999/1000");
    expect(calls.some((c) => c.method === "POST")).toBe(false); // no new upload created
  });

  it("parses daily analytics and retention, mapping to normalized keys", async () => {
    const { http, calls } = fakeHttp((c) => {
      if (c.url.includes("dimensions=day")) return json({ columnHeaders: [{ name: "day" }, { name: "views" }, { name: "engagedViews" }, { name: "averageViewPercentage" }], rows: [["2026-11-20", 100, 60, 71.5]] });
      if (c.url.includes("elapsedVideoTimeRatio")) return json({ rows: [[0.01, 1.1, 0.6], [0.02, 0.9, 0.5]] });
      return new Response("x", { status: 500 });
    });
    const a = new YouTubeAdapter();
    const rows = await a.getVideoDaily(ctx(http), "vid", "2026-11-20", "2026-11-21");
    expect(rows).toEqual([{ day: "2026-11-20", metrics: { views: 100, engaged_views: 60, avg_pct_viewed: 71.5 } }]);
    expect(calls[0]!.url).toContain("filters=video%3D%3Dvid");
    expect(calls[0]!.url).not.toContain("estimatedRevenue"); // monetary scope not granted
    const ret = await a.getRetention(ctx(http), "vid", "2026-11-20", "2026-11-21");
    expect(ret!.points[0]).toEqual({ t_ratio: 0.01, audience_watch_ratio: 1.1, relative_retention: 0.6 });
  });

  it("classifies quota errors as retryable quota", async () => {
    const { http } = fakeHttp(() => json({ error: { code: 403, message: "quota", errors: [{ reason: "quotaExceeded" }] } }, 403));
    await expect(new YouTubeAdapter().getVideoSnapshot(ctx(http), "v")).rejects.toMatchObject({ kind: "quota", retryable: true });
  });

  it("snapshot reports what counters cannot provide", async () => {
    const { http } = fakeHttp(() => json({ items: [{ statistics: { viewCount: "123", likeCount: "4", commentCount: "1" } }] }));
    const s = await new YouTubeAdapter().getVideoSnapshot(ctx(http), "v");
    expect(s.metrics).toEqual({ public_view_count: 123, likes: 4, comments: 1 });
    expect(s.missing).toContain("engaged_views");
    expect(s.freshness).toBe("realtime_counter");
  });
});

describe("Facebook adapter", () => {
  it("start → rupload → finish, scheduled", async () => {
    const file = "/tmp/holdup-fb.bin";
    writeFileSync(file, Buffer.alloc(500, 3));
    const { http, calls } = fakeHttp((c) => {
      if (c.method === "POST" && c.url.endsWith("/video_reels") && c.body?.includes("start")) return json({ video_id: "fbv1", upload_url: "https://rupload.facebook.com/video-upload/v/fbv1" });
      if (c.url.includes("fields=status")) return json({ status: { uploading_phase: { bytes_transferred: 0 } } });
      if (c.url.startsWith("https://rupload")) return json({ success: true });
      if (c.url.includes("upload_phase=finish")) return json({ success: true });
      return new Response("unexpected " + c.url, { status: 500 });
    });
    const when = new Date(Date.now() + 3 * 3600_000);
    const r = await new FacebookAdapter().publish({ ...ctx(http, "page1") }, { filePath: file, fileSize: 500, mimeType: "video/mp4", title: "T", description: "D", hashtags: ["#x"], aiDisclosure: null, publishAt: when, idempotencyKey: "k" }, async () => {});
    expect(r).toMatchObject({ platformVideoId: "fbv1", state: "scheduled" });
    const up = calls.find((c) => c.url.startsWith("https://rupload"))!;
    expect(up.headers.offset).toBe("0");
    expect(up.headers.file_size).toBe("500");
    expect(up.headers.authorization).toBe("OAuth tok");
    const fin = calls.find((c) => c.url.includes("upload_phase=finish"))!;
    expect(fin.url).toContain("video_state=SCHEDULED");
    expect(fin.url).toContain(`scheduled_publish_time=${Math.floor(when.getTime() / 1000)}`);
  });

  it("rejects schedules beyond Meta's 29-day window before uploading", async () => {
    const { http, calls } = fakeHttp((c) => (c.url.includes("fields=status") ? json({ status: {} }) : c.url.startsWith("https://rupload") ? json({ success: true }) : json({ video_id: "v", upload_url: "https://rupload.facebook.com/x" })));
    writeFileSync("/tmp/holdup-fb2.bin", Buffer.alloc(10));
    await expect(new FacebookAdapter().publish(ctx(http, "p"), { filePath: "/tmp/holdup-fb2.bin", fileSize: 10, mimeType: "video/mp4", title: "T", description: "", hashtags: [], aiDisclosure: null, publishAt: new Date(Date.now() + 40 * 86400_000), idempotencyKey: "k" }, async () => {}))
      .rejects.toMatchObject({ kind: "validation" });
    expect(calls.some((c) => c.url.includes("upload_phase=finish"))).toBe(false);
  });

  it("normalizes lifetime insights", async () => {
    const { http } = fakeHttp(() => json({ data: [
      { name: "fb_reels_total_plays", values: [{ value: 500 }] },
      { name: "post_video_avg_time_watched", values: [{ value: 12500 }] },
      { name: "post_video_likes_by_reaction_type", values: [{ value: { like: 10, love: 2 } }] },
    ] }));
    const s = await new FacebookAdapter().getVideoSnapshot(ctx(http, "p"), "v");
    expect(s.metrics).toMatchObject({ plays: 500, avg_view_duration_s: 12.5, likes: 12 });
    expect(s.freshness).toBe("lifetime");
    expect(insightValue({ a: 1, b: 2 })).toBe(3);
  });
});
