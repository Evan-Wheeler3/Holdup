# API capabilities — verified status

Checked **2026-11-30**. Verification levels:
- **docs_read** — official page read in full.
- **search_excerpt** — only search-engine excerpts of the official page were readable. Treat as likely but re-verify.
  (Developer-doc hosts were unblocked late in session 1; the key facts below were then re-checked against the official pages.)
- **unverified** — from engineering knowledge of the API; implemented, but not checked against current docs this session.

Nothing below was tested against a live account yet (no credentials). The adapters' declared capabilities
(`apps/server/src/adapters/*`) carry the same verification flags and are shown in the dashboard (Integrations).

## YouTube Partner Program / monetization (business rules)
| Fact | Level | Source |
|---|---|---|
| Until 31 Jan 2027 the Shorts path to YPP: **1,000 subscribers + 10M qualified Shorts views in the last 90 days** (or 4,000 long-form watch hours in 12 months). Meeting it doesn't guarantee entry; review takes ~1 month; no active strikes | docs_read | [support.google.com/youtube/answer/72851](https://support.google.com/youtube/answer/72851) |
| "Qualified Shorts views" = views of public Shorts in the Shorts Feed; excludes private/unlisted/deleted, ad campaigns, image posts. Shorts Feed hours don't count toward watch hours | docs_read | same |
| "Starting February 1, 2027" YPP changes; creators must accept updated terms in Studio **by 31 Jan 2027** to keep fully monetizing | docs_read | same |
| From 1 Feb 2027 **new applicants** need **20M qualified Shorts views / 90 days** or 8,000 watch hours / 365 days; existing members' entry status unaffected; fan funding/shopping thresholds unchanged | docs_read | [blog.youtube … ypp updates 2027](https://blog.youtube/news-and-events/youtube-partner-program-updates-2027-new-opportunities-earn/) |
| Whether the **1,000-subscriber** requirement changes on 1 Feb 2027 | **not stated** in the official post (assume unchanged) | BLOCKERS B-02 |
| From 1 Feb 2027, earning Shorts Feed ad revenue each month requires **10M qualified Shorts views over the 90 days ending the 15th of the previous month** — applies to all YPP members; below it you stay in YPP and keep long-form revenue | docs_read | [support.google.com/youtube/answer/12504220](https://support.google.com/youtube/answer/12504220) |
| Creator Pool split by share of **engaged views** per country after music licensing; creators keep **45%** of allocated revenue; no per-view rate published | docs_read | same |
| Inactivity: monetization may be turned off after 6+ months without uploads | docs_read | answer/72851 |

**Implication (stated plainly):** the channel's ~30,000 lifetime views are ~0.3% of 10M-in-90-days. Qualifying
before 1 Feb 2027 under the current thresholds requires roughly **111,000 qualified views per day sustained** —
in practice one or more videos going broadly viral within the next ~60 days. The platform tracks this
honestly; it cannot make it likely. See `docs/DECISIONS.md` D-016.

## YouTube Data API v3 (publishing, discovery, counters)
| Capability | Implementation | Level |
|---|---|---|
| OAuth 2.0 (web flow, offline refresh token). Scopes: `youtube.upload`, `youtube.readonly`, `yt-analytics.readonly`, `yt-analytics-monetary.readonly` | `youtube.ts` | unverified |
| A Google Cloud OAuth app in **Testing** mode issues refresh tokens that expire after 7 days → publish the consent screen to Production (unverified "sensitive scope" apps show a warning screen but work for the owner) | ops | unverified |
| **Since 2 Nov 2026, uploads from unverified API projects are NO LONGER restricted to private** ("This change reverses the policy announced on July 28, 2020"). Privacy defaults to public if unset; the same entry notes certain uploads might default to private | API publishing on by default; optional manual-publish mode remains | **docs_read** ([revision history](https://developers.google.com/youtube/v3/revision_history), [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert)) |
| Quota: **100 `videos.insert` calls/day in a separate Video Uploads bucket (1 unit each)**, 100 `search.list`, 10,000 units/day for everything else. More needs the audit/quota-extension form | quota errors → job deferred 1 h | **docs_read** ([quota costs](https://developers.google.com/youtube/v3/determine_quota_cost)) |
| videos.insert scopes include `youtube.upload` (also `youtube`, `youtube.force-ssl`, `youtubepartner`) | `YOUTUBE_SCOPES` | docs_read |
| Resumable upload (`uploadType=resumable`, 8 MiB chunks, resume via `Content-Range: bytes */N`) | `publish()` | unverified (tested against a fake server) |
| Scheduling: `status.privacyStatus=private` + `status.publishAt` (both settable on insert) | `publish()` | docs_read |
| AI disclosure: `status.containsSyntheticMedia` — lets the owner disclose *realistic* altered or synthetic content | `publish()` (omitted when owner leaves it unset) | docs_read |
| Processing status: `videos.list part=status,processingDetails` (`uploadStatus` processed/rejected/failed) | `getPublishStatus()` | unverified |
| Content discovery: uploads playlist via `channels.list` + `playlistItems.list` + `videos.list` | `listContent()` | unverified |
| **Shorts are not flagged by the API** — inferred from duration ≤ 180 s and labelled "inferred" | `listContent()` | — |
| Public counters (`statistics.viewCount/likeCount/commentCount`) — near-real-time, the only source fine enough for 1–12 h snapshots | `getVideoSnapshot()` | unverified |
| Subscriber count is rounded (3 significant figures) | noted in UI | unverified |

## YouTube Analytics API v2
| Capability | Implementation | Level |
|---|---|---|
| Time-period dimensions are day / week / month (finest is `day` — **no hourly**); ~1–3 day latency (latency unverified) | `getVideoDaily/getAccountDaily` | docs_read (dimensions page) |
| `engagedViews` metric listed in the metrics reference (Mar 2025 Shorts view-count change: "views" counts every start/replay) | mapped to `engaged_views` | docs_read |
| Retention: `elapsedVideoTimeRatio` dimension × `audienceWatchRatio` ("absolute ratio of viewers watching the video at the given point"), `relativeRetentionPerformance` (<0.5 = worse than similar-length videos) | `getRetention()` | docs_read |
| `estimatedRevenue` needs the monetary scope **and** YPP; adapter retries without revenue metrics if refused | `analyticsDaily()` | unverified |
| **"Viewed vs. swiped away" / "stayed to watch" is Studio-only** (not in API) | manual entry endpoint | consistent with Windsor field docs |
| Audience (age/gender/country) dimensions exist; not yet ingested | — | unverified |

## Meta — Facebook Reels
| Capability | Implementation | Level |
|---|---|---|
| Reels Publishing API: `POST /{page-id}/video_reels upload_phase=start` → upload bytes to `rupload.facebook.com` (headers `offset`, `file_size`, `Authorization: OAuth <page token>`) → `upload_phase=finish` with `video_state` DRAFT / SCHEDULED / PUBLISHED; resume with `offset = status.uploading_phase.bytes_transfered` | `facebook.ts publish()` | **docs_read** ([guide](https://developers.facebook.com/docs/video-api/guides/reels-publishing)) |
| Pages only; **30 API-published reels per rolling 24 h** per Page | documented | docs_read |
| Scheduling: `video_state=SCHEDULED` + `scheduled_publish_time` (unix s), **in the future and within 29 days** | enforced before upload | docs_read |
| Specs: 9:16; 1080×1920 recommended, **min 540×960**; **3–90 s** (Page story reels ≤ 60 s); H.264/H.265, fixed frame rate, closed GOP 2–5 s, 4:2:0 | our 1440×2560, 45–60 s renders comply (GOP not checked) | docs_read |
| Status fields: `video_status` + `uploading_phase` / `processing_phase` / `publishing_phase` | `getPublishStatus()` | docs_read |
| Publishing permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`; we also request `read_insights` (+ `business_management` for Business-owned Pages) for analytics | `FACEBOOK_SCOPES` | docs_read (publishing three) / unverified (insights) |
| Graph API version in current docs examples: v27.0 | `META_GRAPH_VERSION` default v27.0 | docs_read |
| An app in Development mode can be used by people with a role on the app (the owner) without App Review | ops | unverified — verify (B-01) |
| Long-lived user token (~60 days) → Page tokens that don't expire | `exchangeCode()` | unverified |
| Reel insights `/{video-id}/video_insights` (reference page renders client-side; could not be read as text): `fb_reels_total_plays`, `blue_reels_play_count` (definitions conflict between sources), `post_impressions_unique`, `post_video_avg_time_watched` (ms), `post_video_view_time` (ms), `post_video_followers`, `post_video_likes_by_reaction_type`, `post_video_social_actions` — **lifetime totals only** | `getVideoSnapshot()` | search_excerpt |
| Reel retention graph metric exists per Meta docs but name/shape inconsistent in excerpts → **not ingested** | diagnostics lowered to "low"/unavailable | search_excerpt |
| Several Page Insights metrics deprecated (June 2026 notice) → only `followers_count`/`fan_count` counters used | `getAccountSnapshot()` | search_excerpt |
| Facebook monetization earnings via API | **not supported** (manual revenue entry) | — |

## Instagram / TikTok / Snapchat (Phase 6 — declared, not integrated)
- Instagram Reels: Graph API content publishing (professional account linked to a Page). Not verified this session.
- TikTok: Content Posting API requires an app audit before public posting. Not verified this session.
- Snapchat Spotlight: availability of a public publishing API **unverified**.

## Windsor.ai (existing third-party connector — bootstrap only)
The owner's Windsor.ai account already has the YouTube channel connected (used for `LEARNING-LOG.md` in the
animation repo). **Trial = last 30 days of history only**; older data needs a paid plan (not approved; D-012).
The platform's own collection uses the official APIs; Windsor exports can be imported once as
`source='windsor_import'` (`apps/server/src/analytics/import-windsor.ts`).
