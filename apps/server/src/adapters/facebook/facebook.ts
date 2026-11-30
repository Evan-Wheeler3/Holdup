import { readFile } from "node:fs/promises";
import { config } from "../../config.js";
import { getJson, toApiError } from "../http.js";
import {
  PlatformApiError,
  type AdapterContext, type Capabilities, type DiscoveredAccount, type DiscoveredVideo, type HttpClient,
  type MetricSnapshot, type PlatformAdapter, type PublishProgress, type PublishRequest, type PublishResult, type PublishStatus,
} from "../types.js";

export const FACEBOOK_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "read_insights", "business_management"];

/** Meta reports these per reel, lifetime only. Normalized key -> Graph metric. */
export const FB_REEL_METRICS: Record<string, string> = {
  plays: "fb_reels_total_plays",
  replays: "blue_reels_play_count",
  reach: "post_impressions_unique",
  avg_view_duration_ms: "post_video_avg_time_watched",
  watch_ms: "post_video_view_time",
  followers_gained: "post_video_followers",
  reactions: "post_video_likes_by_reaction_type",
  social_actions: "post_video_social_actions",
};

export function buildFacebookDescription(description: string, hashtags: string[]): string {
  const tags = hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  return [description.trim(), tags].filter(Boolean).join("\n\n");
}

/** Sum object-valued insight values (e.g. reactions by type) to a single number. */
export function insightValue(v: unknown): number | undefined {
  if (typeof v === "number") return v;
  if (v && typeof v === "object") return Object.values(v as Record<string, unknown>).reduce<number>((a, x) => a + (typeof x === "number" ? x : 0), 0);
  return undefined;
}

export class FacebookAdapter implements PlatformAdapter {
  readonly platform = "facebook";
  readonly displayName = "Facebook Reels";
  readonly dataMode = "production" as const;
  readonly capabilities: Capabilities = {
    authentication: { supported: true, verification: "unverified", notes: "Facebook Login → long-lived user token → Page access tokens (Page tokens from a long-lived user token do not expire, per Meta docs — unverified here). Owner creates a Meta app; app role holders can use it in Development mode without App Review (verify)." },
    accountDiscovery: { supported: true, verification: "unverified", notes: "/me/accounts lists Pages the owner manages." },
    contentDiscovery: { supported: true, verification: "unverified", notes: "/{page-id}/video_reels" },
    videoPublishing: { supported: true, verification: "docs_read", notes: "Reels Publishing API: start → upload to rupload.facebook.com → finish. Pages only; pages_show_list, pages_read_engagement, pages_manage_posts. 30 API-published reels per rolling 24 h per Page. 9:16, min 540×960, 3–90 s." },
    scheduledPublishing: { supported: true, verification: "docs_read", notes: "finish with video_state=SCHEDULED and scheduled_publish_time (unix s), in the future and within 29 days." },
    publishingStatus: { supported: true, verification: "unverified", notes: "GET /{video-id}?fields=status (uploading / processing / publishing phases)." },
    accountAnalytics: { supported: "partial", verification: "unverified", granularity: "realtime_counter", notes: "Page followers_count counter. Several Page Insights metrics were deprecated in 2025–26; daily Page metrics not relied on." },
    videoAnalytics: { supported: true, verification: "search_excerpt", granularity: "lifetime", notes: "/{video-id}/video_insights — lifetime totals only. Snapshots at our intervals give the time series; no platform-side hourly or daily breakdown." },
    audienceAnalytics: { supported: false, verification: "unverified", notes: "Not implemented." },
    retentionAnalytics: { supported: "partial", verification: "search_excerpt", granularity: "lifetime", notes: "Meta documents a reel retention-graph metric; name/shape inconsistent across sources — not ingested until verified. Diagnostics for Facebook use lower confidence." },
    revenueAnalytics: { supported: false, verification: "unverified", notes: "Facebook content monetization earnings are not exposed via this adapter. Enter actual payouts manually." },
    comments: { supported: false, verification: "not_applicable", notes: "Not implemented." },
    rateLimits: { supported: true, verification: "unverified", notes: "Graph API app/page rate limits (X-App-Usage / X-Page-Usage headers) + 30 reels/24h." },
    dataFreshness: { supported: true, verification: "unverified", notes: "Lifetime insight totals update with delay; unchanged values are recorded as unchanged." },
  };

  private get graph() { return `https://graph.facebook.com/${config().META_GRAPH_VERSION}`; }

  isConfigured(): boolean {
    return Boolean(config().META_APP_ID && config().META_APP_SECRET);
  }

  buildAuthUrl(state: string, redirectUri: string): string {
    const p = new URLSearchParams({ client_id: config().META_APP_ID ?? "", redirect_uri: redirectUri, state, scope: FACEBOOK_SCOPES.join(","), response_type: "code" });
    return `https://www.facebook.com/${config().META_GRAPH_VERSION}/dialog/oauth?${p}`;
  }

  async exchangeCode(code: string, redirectUri: string, http: HttpClient): Promise<DiscoveredAccount[]> {
    const c = config();
    const short = await getJson<any>(http, `${this.graph}/oauth/access_token?${new URLSearchParams({ client_id: c.META_APP_ID ?? "", client_secret: c.META_APP_SECRET ?? "", redirect_uri: redirectUri, code })}`, {}, "fb code exchange");
    const long = await getJson<any>(http, `${this.graph}/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: c.META_APP_ID ?? "", client_secret: c.META_APP_SECRET ?? "", fb_exchange_token: short.access_token })}`, {}, "fb long-lived exchange");
    const pages = await getJson<any>(http, `${this.graph}/me/accounts?fields=id,name,username,access_token,tasks&limit=100`, { headers: { authorization: `Bearer ${long.access_token}` } }, "fb /me/accounts");
    return (pages.data ?? []).map((p: any) => ({
      externalAccountId: p.id,
      displayName: p.name,
      handle: p.username,
      credentials: { access_token: p.access_token, token_type: "page" },
      metadata: { tasks: p.tasks },
    }));
  }

  async listContent(ctx: AdapterContext): Promise<DiscoveredVideo[]> {
    const creds = await ctx.getCredentials();
    const out: DiscoveredVideo[] = [];
    let url: string | undefined = `${this.graph}/${ctx.accountExternalId}/video_reels?fields=id,description,created_time,permalink_url,length&limit=50`;
    while (url && out.length < 2000) {
      const r: any = await getJson<any>(ctx.http, url, { headers: { authorization: `Bearer ${creds.access_token}` } }, "fb video_reels");
      for (const v of r.data ?? []) {
        out.push({
          platformVideoId: v.id,
          title: (v.description ?? "").split("\n")[0]!.slice(0, 120),
          description: v.description,
          publishedAt: v.created_time,
          durationSeconds: v.length,
          url: v.permalink_url ? `https://www.facebook.com${v.permalink_url}` : undefined,
          isShort: true,
        });
      }
      url = r.paging?.next;
    }
    return out;
  }

  async publish(ctx: AdapterContext, req: PublishRequest, onProgress: (p: PublishProgress) => Promise<void>): Promise<PublishResult> {
    const creds = await ctx.getCredentials();
    const page = ctx.accountExternalId;
    let videoId = req.resume?.videoId as string | undefined;
    let uploadUrl = req.resume?.uploadUrl as string | undefined;
    const tokenHeader = { authorization: `OAuth ${creds.access_token}` };

    if (!videoId || !uploadUrl) {
      await onProgress({ phase: "starting" });
      const start = await getJson<any>(ctx.http, `${this.graph}/${page}/video_reels`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${creds.access_token}` },
        body: JSON.stringify({ upload_phase: "start" }),
      }, "fb reels start");
      videoId = start.video_id; uploadUrl = start.upload_url;
      if (!videoId || !uploadUrl) throw new PlatformApiError("Reels start returned no video_id/upload_url", 0, true, "server", start);
      await onProgress({ phase: "uploading", bytesSent: 0, totalBytes: req.fileSize, session: { videoId, uploadUrl } });
    }

    // Check how much rupload already has (resume), then send the rest in one request.
    let offset = 0;
    const st = await ctx.http(`${this.graph}/${videoId}?fields=status`, { headers: { authorization: `Bearer ${creds.access_token}` } });
    if (st.ok) {
      const j: any = await st.json();
      offset = Number(j?.status?.uploading_phase?.bytes_transferred ?? j?.status?.uploading_phase?.bytes_transfered ?? 0) || 0;
    }
    if (offset < req.fileSize) {
      const all = await readFile(req.filePath);
      const res = await ctx.http(uploadUrl, {
        method: "POST",
        headers: { ...tokenHeader, offset: String(offset), file_size: String(req.fileSize), "content-type": "application/octet-stream" },
        body: all.subarray(offset),
      });
      if (!res.ok) throw await toApiError(res, "fb rupload");
      await onProgress({ phase: "finishing", bytesSent: req.fileSize, totalBytes: req.fileSize, session: { videoId, uploadUrl } });
    }

    const scheduled = req.publishAt && req.publishAt.getTime() > Date.now() + 10 * 60_000;
    if (scheduled && req.publishAt!.getTime() > Date.now() + 29 * 86400_000) {
      throw new PlatformApiError("Facebook only accepts scheduled_publish_time within 29 days", 400, false, "validation");
    }
    const finishParams: Record<string, string> = {
      upload_phase: "finish",
      video_id: videoId,
      video_state: scheduled ? "SCHEDULED" : "PUBLISHED",
      description: buildFacebookDescription(req.description, req.hashtags),
      title: req.title,
    };
    if (scheduled) finishParams.scheduled_publish_time = String(Math.floor(req.publishAt!.getTime() / 1000));
    const fin = await getJson<any>(ctx.http, `${this.graph}/${page}/video_reels?${new URLSearchParams(finishParams)}`, {
      method: "POST", headers: { authorization: `Bearer ${creds.access_token}` },
    }, "fb reels finish");
    if (fin.success === false) throw new PlatformApiError("Reels finish reported success=false", 0, true, "server", fin);
    await onProgress({ phase: "processing", session: { videoId, uploadUrl } });
    return { platformVideoId: videoId, url: `https://www.facebook.com/reel/${videoId}`, state: scheduled ? "scheduled" : "processing", raw: fin };
  }

  async getPublishStatus(ctx: AdapterContext, id: string): Promise<PublishStatus> {
    const creds = await ctx.getCredentials();
    const r = await getJson<any>(ctx.http, `${this.graph}/${id}?fields=status,permalink_url`, { headers: { authorization: `Bearer ${creds.access_token}` } }, "fb video status");
    const s = r.status ?? {};
    const url = r.permalink_url ? `https://www.facebook.com${r.permalink_url}` : `https://www.facebook.com/reel/${id}`;
    if (s.video_status === "error" || s.processing_phase?.status === "error" || s.publishing_phase?.status === "error")
      return { state: "failed", error: JSON.stringify(s.processing_phase?.errors ?? s.publishing_phase?.errors ?? s).slice(0, 500), url, raw: s };
    if (s.publishing_phase?.status === "complete" || s.video_status === "ready") {
      return { state: s.publishing_phase?.publish_status === "scheduled" ? "scheduled" : "published", url, raw: s };
    }
    return { state: "processing", url, raw: s };
  }

  async getVideoSnapshot(ctx: AdapterContext, id: string): Promise<MetricSnapshot> {
    const creds = await ctx.getCredentials();
    const r = await getJson<any>(ctx.http, `${this.graph}/${id}/video_insights?metric=${Object.values(FB_REEL_METRICS).join(",")}`, { headers: { authorization: `Bearer ${creds.access_token}` } }, "fb video_insights");
    const byName = new Map<string, unknown>((r.data ?? []).map((m: any) => [m.name, m.values?.[0]?.value]));
    const metrics: Record<string, number> = {};
    const missing: string[] = [];
    for (const [key, name] of Object.entries(FB_REEL_METRICS)) {
      const v = insightValue(byName.get(name));
      if (v === undefined) { missing.push(key); continue; }
      if (key === "avg_view_duration_ms") metrics.avg_view_duration_s = v / 1000;
      else if (key === "watch_ms") metrics.watch_minutes = v / 60000;
      else if (key === "reactions") metrics.likes = v;
      else metrics[key] = v;
    }
    missing.push("engaged_views", "avg_pct_viewed", "shares_breakdown_unverified");
    return { metrics, missing, freshness: "lifetime", apiStatus: missing.length > 3 ? "partial" : "ok" };
  }

  async getAccountSnapshot(ctx: AdapterContext): Promise<MetricSnapshot> {
    const creds = await ctx.getCredentials();
    const r = await getJson<any>(ctx.http, `${this.graph}/${ctx.accountExternalId}?fields=followers_count,fan_count`, { headers: { authorization: `Bearer ${creds.access_token}` } }, "fb page counters");
    const metrics: Record<string, number> = {};
    if (r.followers_count !== undefined) metrics.subscribers = r.followers_count;
    if (r.fan_count !== undefined) metrics.page_likes = r.fan_count;
    return { metrics, missing: [], freshness: "realtime_counter", apiStatus: "ok", note: "Facebook 'followers' ≠ YouTube 'subscribers'; shown side by side, not summed." };
  }
}
