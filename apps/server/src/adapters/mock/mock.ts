/**
 * MOCK adapter — for local development and tests only. Every row it produces is data_mode='mock'
 * and is excluded from production dashboards by default. Enabled only with ENABLE_MOCK_ADAPTERS=1.
 */
import { createHash } from "node:crypto";
import type {
  AdapterContext, Capabilities, DiscoveredAccount, MetricSnapshot, PlatformAdapter, PublishProgress,
  PublishRequest, PublishResult, PublishStatus, RetentionCurve, DailyMetricRow,
} from "../types.js";

const yes = (notes: string) => ({ supported: true as const, verification: "not_applicable" as const, notes: `MOCK: ${notes}` });

export class MockAdapter implements PlatformAdapter {
  /** Tests may register a MockAdapter under a real platform name; its rows are still data_mode='mock'. */
  constructor(readonly platform: string = "mock") {}
  readonly displayName = "Mock platform (dev only)";
  readonly dataMode = "mock" as const;
  readonly capabilities: Capabilities = {
    authentication: yes("fake OAuth"), accountDiscovery: yes("one fake account"), contentDiscovery: yes("none"),
    videoPublishing: yes("records the upload, sends nothing"), scheduledPublishing: yes("accepted"),
    publishingStatus: yes("published after first poll"), accountAnalytics: { ...yes("deterministic fake"), granularity: "daily" },
    videoAnalytics: { ...yes("deterministic fake"), granularity: "realtime_counter" }, audienceAnalytics: { supported: false, verification: "not_applicable", notes: "MOCK: not provided" },
    retentionAnalytics: { ...yes("synthetic decay curve"), granularity: "daily" }, revenueAnalytics: { supported: false, verification: "not_applicable", notes: "MOCK: not provided" },
    comments: { supported: false, verification: "not_applicable", notes: "MOCK" }, rateLimits: yes("none"), dataFreshness: yes("instant"),
  };
  /** Tests can inject failures: platformVideoId prefix → error. */
  failNextPublish: Error | null = null;
  published: PublishRequest[] = [];

  isConfigured() { return true; }
  buildAuthUrl(state: string, redirectUri: string) { return `${redirectUri}?code=mock-code&state=${state}`; }
  async exchangeCode(): Promise<DiscoveredAccount[]> {
    return [{ externalAccountId: "mock-channel-1", displayName: "Mock Channel", handle: "@mock", credentials: { access_token: "mock-token" } }];
  }
  async listContent(_ctx?: AdapterContext): Promise<import("../types.js").DiscoveredVideo[]> { return []; }
  async publish(_ctx: AdapterContext, req: PublishRequest, onProgress: (p: PublishProgress) => Promise<void>): Promise<PublishResult> {
    await onProgress({ phase: "starting" });
    if (this.failNextPublish) { const e = this.failNextPublish; this.failNextPublish = null; throw e; }
    this.published.push(req);
    await onProgress({ phase: "uploading", bytesSent: req.fileSize, totalBytes: req.fileSize, session: { mock: true } });
    const id = "mock_" + createHash("sha1").update(req.idempotencyKey).digest("hex").slice(0, 10);
    return { platformVideoId: id, url: `https://example.invalid/mock/${id}`, state: req.publishAt && req.publishAt > new Date() ? "scheduled" : "processing" };
  }
  async getPublishStatus(_c: AdapterContext, id: string): Promise<PublishStatus> { return { state: "published", url: `https://example.invalid/mock/${id}` }; }
  async getVideoSnapshot(_c: AdapterContext, id: string): Promise<MetricSnapshot> {
    const seed = parseInt(createHash("sha1").update(id).digest("hex").slice(0, 6), 16);
    return { metrics: { public_view_count: 100 + (seed % 900), likes: seed % 40, comments: seed % 5 }, missing: [], freshness: "realtime_counter", apiStatus: "ok", note: "MOCK DATA" };
  }
  async getVideoDaily(_c: AdapterContext, id: string, startDay: string, endDay: string): Promise<DailyMetricRow[]> {
    const out: DailyMetricRow[] = [];
    const seed = parseInt(createHash("sha1").update(id).digest("hex").slice(0, 6), 16);
    for (let d = new Date(startDay); d <= new Date(endDay); d.setUTCDate(d.getUTCDate() + 1)) {
      out.push({ day: d.toISOString().slice(0, 10), metrics: { views: 50 + (seed % 300), engaged_views: 30 + (seed % 150) } });
    }
    return out;
  }
  async getRetention(): Promise<RetentionCurve> {
    return { granularity: "percent_1", points: Array.from({ length: 101 }, (_, i) => ({ t_ratio: i / 100, audience_watch_ratio: Math.max(0.05, 1.1 * Math.exp(-i / 45)), relative_retention: 0.5 })) };
  }
  async getAccountSnapshot(): Promise<MetricSnapshot> { return { metrics: { subscribers: 42 }, missing: [], freshness: "realtime_counter", apiStatus: "ok", note: "MOCK DATA" }; }
}
