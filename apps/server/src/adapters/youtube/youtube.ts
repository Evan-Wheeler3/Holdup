import { open } from "node:fs/promises";
import { config } from "../../config.js";
import { getJson, isoDay, toApiError } from "../http.js";
import {
  PlatformApiError,
  type AdapterContext, type Capabilities, type Credentials, type DailyMetricRow, type DiscoveredAccount,
  type DiscoveredVideo, type HttpClient, type MetricSnapshot, type PlatformAdapter, type PublishProgress,
  type PublishRequest, type PublishResult, type PublishStatus, type RetentionCurve,
} from "../types.js";

const DATA = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3/videos";
const ANALYTICS = "https://youtubeanalytics.googleapis.com/v2/reports";
const TOKEN = "https://oauth2.googleapis.com/token";

export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/yt-analytics-monetary.readonly",
];

// Normalized metric key -> YouTube Analytics metric name
export const YT_DAILY_METRICS: Record<string, string> = {
  views: "views",
  engaged_views: "engagedViews",
  watch_minutes: "estimatedMinutesWatched",
  avg_view_duration_s: "averageViewDuration",
  avg_pct_viewed: "averageViewPercentage",
  likes: "likes",
  comments: "comments",
  shares: "shares",
  subs_gained: "subscribersGained",
  subs_lost: "subscribersLost",
};
const REVENUE_METRICS: Record<string, string> = { estimated_revenue_usd: "estimatedRevenue" };

const CHUNK = 8 * 1024 * 1024; // multiple of 256 KiB as required for resumable chunks

export function parseIsoDuration(d: string | undefined): number | undefined {
  if (!d) return undefined;
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(d);
  if (!m) return undefined;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + (+(m[4] ?? 0));
}

export function buildDescription(description: string, hashtags: string[]): string {
  const tags = hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ");
  return [description.trim(), tags].filter(Boolean).join("\n\n").slice(0, 5000);
}

export class YouTubeAdapter implements PlatformAdapter {
  readonly platform = "youtube";
  readonly displayName = "YouTube Shorts";
  readonly dataMode = "production" as const;
  readonly capabilities: Capabilities = {
    authentication: { supported: true, verification: "unverified", notes: "Google OAuth 2.0 web flow with offline access (refresh token). Owner must create a Google Cloud project; app in Testing mode issues refresh tokens that expire after 7 days unless published to Production." },
    accountDiscovery: { supported: true, verification: "unverified", notes: "channels.list?mine=true" },
    contentDiscovery: { supported: true, verification: "unverified", notes: "Uploads playlist via playlistItems.list; videos.list for duration/status. Shorts are not flagged by the API: inferred from duration ≤ 180 s." },
    videoPublishing: { supported: true, verification: "docs_read", notes: "videos.insert resumable upload. Since 2 Nov 2026 uploads from unverified API projects are no longer forced private (revision history). Default quota: 100 videos.insert calls/day in a separate Video Uploads bucket (1 unit each); more needs the API audit." },
    scheduledPublishing: { supported: true, verification: "docs_read", notes: "status.privacyStatus=private + status.publishAt (listed settable properties of videos.insert). AI disclosure: status.containsSyntheticMedia (realistic altered/synthetic content)." },
    publishingStatus: { supported: true, verification: "unverified", notes: "videos.list part=status,processingDetails" },
    accountAnalytics: { supported: true, verification: "unverified", granularity: "daily", notes: "YouTube Analytics API, day granularity; channel statistics counters are near-real-time." },
    videoAnalytics: { supported: true, verification: "docs_read", granularity: "daily", notes: "Analytics API is daily with ~1–3 day latency. Hourly snapshots use the public Data API counters (views/likes/comments) only. engagedViews exists since the Mar 2025 Shorts view-count change." },
    audienceAnalytics: { supported: "partial", verification: "unverified", granularity: "daily", notes: "ageGroup/gender/country dimensions; not yet ingested." },
    retentionAnalytics: { supported: true, verification: "docs_read", granularity: "daily", notes: "elapsedVideoTimeRatio (100 buckets) × audienceWatchRatio, relativeRetentionPerformance; single video per request. 'Viewed vs swiped away' is Studio-only (not in API)." },
    revenueAnalytics: { supported: "partial", verification: "unverified", granularity: "daily", notes: "estimatedRevenue requires the yt-analytics-monetary.readonly scope and YPP membership; values are estimates." },
    comments: { supported: false, verification: "not_applicable", notes: "Not implemented yet (commentThreads.list possible). Comment text is untrusted input." },
    rateLimits: { supported: true, verification: "docs_read", notes: "Daily quota per Cloud project, resets midnight Pacific. quotaExceeded → job deferred, never retried in a tight loop." },
    dataFreshness: { supported: true, verification: "unverified", notes: "Data API counters: minutes. Analytics API: daily, typically 24–72 h delayed." },
  };

  isConfigured(): boolean {
    return Boolean(config().GOOGLE_CLIENT_ID && config().GOOGLE_CLIENT_SECRET);
  }

  buildAuthUrl(state: string, redirectUri: string): string {
    const p = new URLSearchParams({
      client_id: config().GOOGLE_CLIENT_ID ?? "",
      redirect_uri: redirectUri,
      response_type: "code",
      scope: YOUTUBE_SCOPES.join(" "),
      access_type: "offline",
      include_granted_scopes: "true",
      prompt: "consent",
      state,
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
  }

  async exchangeCode(code: string, redirectUri: string, http: HttpClient): Promise<DiscoveredAccount[]> {
    const tok = await getJson<any>(http, TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, redirect_uri: redirectUri, grant_type: "authorization_code",
        client_id: config().GOOGLE_CLIENT_ID ?? "", client_secret: config().GOOGLE_CLIENT_SECRET ?? "",
      }),
    }, "google token exchange");
    const creds: Credentials = {
      access_token: tok.access_token, refresh_token: tok.refresh_token, scope: tok.scope, token_type: tok.token_type,
      expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000,
    };
    const ch = await getJson<any>(http, `${DATA}/channels?part=snippet,contentDetails,statistics&mine=true`, { headers: auth(creds) }, "channels.list");
    return (ch.items ?? []).map((c: any) => ({
      externalAccountId: c.id,
      displayName: c.snippet?.title ?? c.id,
      handle: c.snippet?.customUrl,
      credentials: creds,
      metadata: { uploadsPlaylist: c.contentDetails?.relatedPlaylists?.uploads, grantedScopes: tok.scope },
    }));
  }

  async refreshCredentials(creds: Credentials, http: HttpClient): Promise<Credentials> {
    if (!creds.refresh_token) throw new PlatformApiError("No refresh token; owner must reconnect YouTube", 401, false, "auth");
    const tok = await getJson<any>(http, TOKEN, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token", refresh_token: creds.refresh_token,
        client_id: config().GOOGLE_CLIENT_ID ?? "", client_secret: config().GOOGLE_CLIENT_SECRET ?? "",
      }),
    }, "google token refresh");
    return { ...creds, access_token: tok.access_token, expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000, scope: tok.scope ?? creds.scope };
  }

  async listContent(ctx: AdapterContext): Promise<DiscoveredVideo[]> {
    const creds = await ctx.getCredentials();
    const ch = await getJson<any>(ctx.http, `${DATA}/channels?part=contentDetails&id=${ctx.accountExternalId}`, { headers: auth(creds) }, "channels.list");
    const uploads = ch.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) return [];
    const ids: string[] = [];
    let pageToken = "";
    do {
      const pl = await getJson<any>(ctx.http, `${DATA}/playlistItems?part=contentDetails&maxResults=50&playlistId=${uploads}${pageToken ? `&pageToken=${pageToken}` : ""}`, { headers: auth(creds) }, "playlistItems.list");
      for (const it of pl.items ?? []) ids.push(it.contentDetails.videoId);
      pageToken = pl.nextPageToken ?? "";
    } while (pageToken && ids.length < 2000);
    const out: DiscoveredVideo[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      const v = await getJson<any>(ctx.http, `${DATA}/videos?part=snippet,contentDetails,status&id=${ids.slice(i, i + 50).join(",")}`, { headers: auth(creds) }, "videos.list");
      for (const it of v.items ?? []) {
        const dur = parseIsoDuration(it.contentDetails?.duration);
        out.push({
          platformVideoId: it.id,
          title: it.snippet?.title ?? "",
          description: it.snippet?.description,
          publishedAt: it.snippet?.publishedAt,
          durationSeconds: dur,
          url: `https://www.youtube.com/shorts/${it.id}`,
          privacy: it.status?.privacyStatus,
          isShort: dur === undefined ? null : dur <= 180, // inference, not an API flag
        });
      }
    }
    return out;
  }

  async publish(ctx: AdapterContext, req: PublishRequest, onProgress: (p: PublishProgress) => Promise<void>): Promise<PublishResult> {
    const creds = await ctx.getCredentials();
    let sessionUrl = (req.resume?.sessionUrl as string | undefined) ?? undefined;
    let offset = 0;

    if (sessionUrl) {
      // Ask the server how much it already has.
      const probe = await ctx.http(sessionUrl, { method: "PUT", headers: { ...auth(creds), "content-range": `bytes */${req.fileSize}` } });
      if (probe.status === 200 || probe.status === 201) return this.finishResult(await probe.json(), req);
      if (probe.status === 308) {
        const range = probe.headers.get("range");
        offset = range ? Number(range.split("-")[1]) + 1 : 0;
      } else if (probe.status === 404 || probe.status === 410) {
        sessionUrl = undefined; // session expired → start over
      } else {
        throw await toApiError(probe, "youtube resume probe");
      }
    }

    if (!sessionUrl) {
      await onProgress({ phase: "starting" });
      const publishAt = req.publishAt && req.publishAt.getTime() > Date.now() + 60_000 ? req.publishAt : undefined;
      const body = {
        snippet: {
          title: req.title.slice(0, 100),
          description: buildDescription(req.description, req.hashtags),
          tags: req.hashtags.map((h) => h.replace(/^#/, "")).slice(0, 30),
          categoryId: "1", // Film & Animation
        },
        status: {
          privacyStatus: publishAt ? "private" : (req.privacy ?? "public"),
          ...(publishAt ? { publishAt: publishAt.toISOString() } : {}),
          selfDeclaredMadeForKids: false,
          ...(req.aiDisclosure === null ? {} : { containsSyntheticMedia: req.aiDisclosure }),
        },
      };
      const res = await ctx.http(`${UPLOAD}?uploadType=resumable&part=snippet,status`, {
        method: "POST",
        headers: {
          ...auth(creds),
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-length": String(req.fileSize),
          "x-upload-content-type": req.mimeType,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw await toApiError(res, "youtube videos.insert (init)");
      sessionUrl = res.headers.get("location") ?? undefined;
      if (!sessionUrl) throw new PlatformApiError("YouTube did not return an upload session URL", res.status, true, "server");
      await onProgress({ phase: "uploading", bytesSent: 0, totalBytes: req.fileSize, session: { sessionUrl } });
    }

    const fh = await open(req.filePath, "r");
    try {
      while (offset < req.fileSize) {
        const len = Math.min(CHUNK, req.fileSize - offset);
        const buf = Buffer.alloc(len);
        await fh.read(buf, 0, len, offset);
        const res = await ctx.http(sessionUrl, {
          method: "PUT",
          headers: { ...auth(creds), "content-length": String(len), "content-range": `bytes ${offset}-${offset + len - 1}/${req.fileSize}` },
          body: buf,
        });
        if (res.status === 308) {
          const range = res.headers.get("range");
          offset = range ? Number(range.split("-")[1]) + 1 : offset;
          await onProgress({ phase: "uploading", bytesSent: offset, totalBytes: req.fileSize, session: { sessionUrl } });
          continue;
        }
        if (res.status === 200 || res.status === 201) {
          await onProgress({ phase: "processing", bytesSent: req.fileSize, totalBytes: req.fileSize, session: { sessionUrl } });
          return this.finishResult(await res.json(), req);
        }
        throw await toApiError(res, "youtube upload chunk");
      }
      throw new PlatformApiError("Upload loop ended without a final response", 0, true, "server");
    } finally {
      await fh.close();
    }
  }

  private finishResult(video: any, req: PublishRequest): PublishResult {
    const scheduled = Boolean(video?.status?.publishAt) || Boolean(req.publishAt && req.publishAt.getTime() > Date.now());
    return {
      platformVideoId: video.id,
      url: `https://www.youtube.com/shorts/${video.id}`,
      state: scheduled ? "scheduled" : "processing",
      raw: { status: video.status, uploadStatus: video.status?.uploadStatus },
    };
  }

  async getPublishStatus(ctx: AdapterContext, id: string): Promise<PublishStatus> {
    const creds = await ctx.getCredentials();
    const v = await getJson<any>(ctx.http, `${DATA}/videos?part=status,processingDetails&id=${id}`, { headers: auth(creds) }, "videos.list status");
    const it = v.items?.[0];
    if (!it) return { state: "unknown", error: "Video not found (deleted or not visible)" };
    const up = it.status?.uploadStatus as string;
    const url = `https://www.youtube.com/shorts/${id}`;
    if (up === "rejected") return { state: "rejected", error: `rejected: ${it.status?.rejectionReason}`, url, raw: it.status };
    if (up === "failed") return { state: "failed", error: `failed: ${it.status?.failureReason}`, url, raw: it.status };
    if (up === "processed") {
      if (it.status?.privacyStatus === "public") return { state: "published", url, raw: it.status };
      if (it.status?.publishAt) return { state: "scheduled", url, raw: it.status };
      return { state: "published", url, raw: { ...it.status, note: `processed but privacy=${it.status?.privacyStatus}` } };
    }
    return { state: "processing", url, raw: { status: it.status, processing: it.processingDetails } };
  }

  /** Near-real-time public counters — the only data fine enough for 1–12 h snapshots. */
  async getVideoSnapshot(ctx: AdapterContext, id: string): Promise<MetricSnapshot> {
    const creds = await ctx.getCredentials();
    const v = await getJson<any>(ctx.http, `${DATA}/videos?part=statistics&id=${id}`, { headers: auth(creds) }, "videos.list statistics");
    const s = v.items?.[0]?.statistics;
    if (!s) return { metrics: {}, missing: ["public_view_count", "likes", "comments"], freshness: "realtime_counter", apiStatus: "partial", note: "video not visible" };
    const metrics: Record<string, number> = {};
    const missing: string[] = [];
    for (const [k, src] of [["public_view_count", "viewCount"], ["likes", "likeCount"], ["comments", "commentCount"]] as const) {
      if (s[src] !== undefined) metrics[k] = Number(s[src]); else missing.push(k);
    }
    // Not available from counters: engaged views, watch time, retention, shares, swipe rate (by design).
    missing.push("engaged_views", "watch_minutes", "avg_pct_viewed", "shares", "stayed_to_watch_pct");
    return { metrics, missing, freshness: "realtime_counter", apiStatus: missing.length > 5 ? "partial" : "ok" };
  }

  async getVideoDaily(ctx: AdapterContext, id: string, startDay: string, endDay: string): Promise<DailyMetricRow[]> {
    return this.analyticsDaily(ctx, startDay, endDay, `video==${id}`);
  }

  async getAccountDaily(ctx: AdapterContext, startDay: string, endDay: string): Promise<DailyMetricRow[]> {
    return this.analyticsDaily(ctx, startDay, endDay);
  }

  private async analyticsDaily(ctx: AdapterContext, startDay: string, endDay: string, filters?: string): Promise<DailyMetricRow[]> {
    const creds = await ctx.getCredentials();
    const wantRevenue = (creds.scope ?? "").includes("yt-analytics-monetary");
    const map = { ...YT_DAILY_METRICS, ...(wantRevenue ? REVENUE_METRICS : {}) };
    const q = new URLSearchParams({
      ids: "channel==MINE", startDate: startDay, endDate: endDay, dimensions: "day", sort: "day",
      metrics: Object.values(map).join(","), ...(filters ? { filters } : {}),
    });
    let r: any;
    try {
      r = await getJson<any>(ctx.http, `${ANALYTICS}?${q}`, { headers: auth(creds) }, "youtubeAnalytics.reports");
    } catch (e) {
      // Monetary metrics fail for non-YPP channels: retry once without them rather than lose the whole report.
      if (wantRevenue && e instanceof PlatformApiError && e.kind === "validation") {
        q.set("metrics", Object.values(YT_DAILY_METRICS).join(","));
        r = await getJson<any>(ctx.http, `${ANALYTICS}?${q}`, { headers: auth(creds) }, "youtubeAnalytics.reports (no revenue)");
      } else throw e;
    }
    const cols: string[] = (r.columnHeaders ?? []).map((c: any) => c.name);
    const reverse = Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k]));
    return (r.rows ?? []).map((row: any[]) => {
      const metrics: Record<string, number> = {};
      cols.forEach((c, i) => { if (c !== "day" && reverse[c]) metrics[reverse[c]!] = Number(row[i]); });
      return { day: String(row[cols.indexOf("day")]), metrics };
    });
  }

  async getRetention(ctx: AdapterContext, id: string, startDay: string, endDay: string): Promise<RetentionCurve | null> {
    const creds = await ctx.getCredentials();
    const q = new URLSearchParams({
      ids: "channel==MINE", startDate: startDay, endDate: endDay, dimensions: "elapsedVideoTimeRatio",
      metrics: "audienceWatchRatio,relativeRetentionPerformance", filters: `video==${id}`, sort: "elapsedVideoTimeRatio",
    });
    const r = await getJson<any>(ctx.http, `${ANALYTICS}?${q}`, { headers: auth(creds) }, "youtubeAnalytics retention");
    if (!r.rows?.length) return null;
    return {
      points: r.rows.map((row: number[]) => ({ t_ratio: row[0]!, audience_watch_ratio: row[1]!, relative_retention: row[2] })),
      granularity: "percent_1", periodStart: startDay, periodEnd: endDay,
    };
  }

  async getAccountSnapshot(ctx: AdapterContext): Promise<MetricSnapshot> {
    const creds = await ctx.getCredentials();
    const ch = await getJson<any>(ctx.http, `${DATA}/channels?part=statistics&id=${ctx.accountExternalId}`, { headers: auth(creds) }, "channels.list statistics");
    const s = ch.items?.[0]?.statistics ?? {};
    const metrics: Record<string, number> = {};
    if (s.subscriberCount !== undefined && !s.hiddenSubscriberCount) metrics.subscribers = Number(s.subscriberCount);
    if (s.viewCount !== undefined) metrics.lifetime_views = Number(s.viewCount);
    if (s.videoCount !== undefined) metrics.video_count = Number(s.videoCount);
    return { metrics, missing: metrics.subscribers === undefined ? ["subscribers"] : [], freshness: "realtime_counter", apiStatus: "ok", note: "subscriberCount is rounded by YouTube (3 significant figures)" };
  }
}

function auth(c: Credentials) {
  return { authorization: `Bearer ${c.access_token}` };
}

export const ytDay = isoDay;
