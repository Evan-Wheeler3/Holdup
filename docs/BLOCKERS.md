# Blockers & owner actions

Ordered by what unblocks the most. ☐ = open.

| ID | Blocker | Who | What to do | Unblocks |
|---|---|---|---|---|
| ☐ B-03 | **YouTube API audit.** Uploads from an unaudited Google Cloud project are forced to *private* | Owner | Create the Google Cloud project (B-06), then submit the "YouTube API Services – Audit and Quota Extension Form" (support.google.com/youtube/contact/yt_api_form). Can take weeks — **start now** | Automatic public YouTube publishing. Until then: approve by email → upload manually in Studio with the emailed title/description → platform auto-links it (D-014) |
| ☐ B-06 | **Google Cloud OAuth client** | Owner | console.cloud.google.com → new project "Hold Up Studio" → enable *YouTube Data API v3* + *YouTube Analytics API* → OAuth consent screen (External, add your Google account as test user, then **Publish app** so refresh tokens don't expire after 7 days) → Credentials → OAuth client (Web) with redirect `https://<your host>/api/oauth/callback/youtube` → put ID/secret in `.env` | YouTube connection, historical import, analytics collection |
| ☐ B-08 | **Meta app** | Owner | developers.facebook.com → Create app (Business) → add *Facebook Login for Business* → redirect `https://<host>/api/oauth/callback/facebook` → add yourself as admin; request `pages_show_list, pages_read_engagement, pages_manage_posts, read_insights` → ID/secret in `.env`. Confirm the Hold Up Facebook **Page** exists (Reels API publishes to Pages only) | Facebook connection + publishing |
| ☐ B-05 | **Dedicated review mailbox** | Owner | Create a new Gmail account for the studio, enable 2-step verification, create an app password, enable IMAP. Put SMTP/IMAP values in `.env`. Set `OWNER_EMAIL` to the address you'll reply from | Email review + reply approvals |
| ☐ B-04 | **Always-on host** (cost decision) | Owner | Choose: (a) small VPS ≈ US$4–6/month, (b) free-tier cloud VM (Oracle/Google e2-micro; limited, may be reclaimed), (c) an always-on home machine. Need a domain or free DuckDNS-style hostname for https review links | Scheduled collection & publishing when the Mac sleeps |
| ☐ B-01 | **Developer-doc network access in the build environment** | Owner (optional) | Cloud sessions can't reach developers.google.com / developers.facebook.com / graph.facebook.com, so several API details are "search_excerpt"/"unverified" (API-CAPABILITIES.md). Allow those hosts in the Claude Code environment settings, or verify on first live run | Full doc verification; live Facebook calls from cloud sessions |
| ☐ B-02 | **Verify 2027 YPP subscriber requirement** | Claude (next session) | Read blog.youtube 2027 post in full; confirm whether 1,000 subscribers still applies for new applicants after 1 Feb 2027 | Monetization dashboard accuracy |
| ☐ B-07 | **Unattended production worker** | Later (Phase 5) | Options: Claude Code scheduled tasks / headless `claude -p` on the always-on host with the animation repo; renders still need the Mac (no GPU in cloud). Cost/budget approval needed | Automatic revision execution, scheduled production |
| ☐ B-09 | **Owner decisions** | Owner | (1) AI-disclosure default per platform for animated content (currently "platform default" unless set per video). (2) Is R-CREA-004 "no captions" open to an experiment? (3) Default posting times/timezone (currently America/New_York) | Metadata defaults, experiment backlog |
| ☐ B-10 | **YouTube "Stayed to watch"** | Owner (ongoing, 1 min/video) | Not in any API. Optionally copy from Studio into the video page's manual metrics at 48 h / 7 d | Hook analysis on the most important Shorts metric |

## Monetization reality check (not a blocker, a constraint)
Qualifying for YPP before 1 Feb 2027 on the current Shorts path needs 1,000 subscribers and 10M qualified
Shorts views within 90 days. The channel has ~30 subscribers and ~30,000 lifetime views. At ~2 videos/day for
~60 days (~120 videos), that requires an average of ~83,000 qualified views per video, i.e. a large step change in
distribution, most plausibly from a few breakout videos. After 1 Feb the entry bar doubles to 20M (new applicants)
and, even once admitted, Shorts ad revenue needs ≥10M qualified views per 90 days each month. Plan the business
assuming the 2027 rules.
