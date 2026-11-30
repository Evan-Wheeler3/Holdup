# Blockers & owner actions

Ordered by what unblocks the most. ☐ = open.

| ID | Blocker | Who | What to do | Unblocks |
|---|---|---|---|---|
| ☐ B-03 | ~~YouTube API audit for public uploads~~ **No longer required for public uploads** — YouTube reversed the private-only restriction on 2 Nov 2026 (verified, revision history). The audit/quota-extension form is only needed if we ever exceed **100 uploads/day** | — | Nothing now | — |
| ☐ B-06 | **Google Cloud OAuth client** (the one thing needed to go live) | Owner | console.cloud.google.com → new project "Hold Up Studio" → enable *YouTube Data API v3* + *YouTube Analytics API* → OAuth consent screen (External, add your Google account as test user, then **Publish app** so refresh tokens don't expire after 7 days) → Credentials → OAuth client (Web) with redirect `http://localhost:8787/api/oauth/callback/youtube` (when running on your Mac) → put ID/secret in `.env` | YouTube connection, historical import, analytics collection |
| ⏸ B-08 | **Meta app** — *deferred: YouTube only for now (owner, 2026-11-30)* | Owner, later | When Facebook is wanted: developers.facebook.com → Create app → Facebook Login for Business → redirect `<host>/api/oauth/callback/facebook`; request `pages_show_list, pages_read_engagement, pages_manage_posts, read_insights`; then add `facebook` to Settings → `default_platforms` | Facebook Reels |
| ☐ B-05 | **Mailbox for review emails** (recommended: a separate free Gmail) | Owner | The server needs a mailbox password to send review emails and read your replies. A Gmail app password unlocks the *whole* inbox, so a separate studio Gmail keeps your personal mail out of reach. Steps: new Gmail → 2-step verification → app password → IMAP on → put values in `.env`; `OWNER_EMAIL` = the address you reply from. (Using your personal Gmail also works technically — your call.) | Review emails + reply approvals |
| ◐ B-04 | **Where it runs** — *start on your Mac (free)* | Owner | Run `bash ops/mac/install.sh` (starts at login, restarts on crash). Optional: prevent sleep on power adapter. Trade-offs while the Mac sleeps: reply approvals, scheduled publishing and analytics snapshots wait until it wakes (snapshots are marked *delayed*). Move to a small always-on server (~US$4–6/mo) later only if that hurts | Everything runs |
| ✅ B-01 | ~~Developer-doc network access~~ — owner approved adding developers.google.com, developers.facebook.com, graph.facebook.com, rupload.facebook.com to the environment (2026-11-30). Note: the WebFetch tool still can't reach them; fetch with curl from the shell. Meta's insights reference renders client-side only — verify metric names on the first live call | — | — | — |
| ◐ B-02 | **2027 YPP subscriber requirement** | Claude (watch) | Official blog post read in full: confirms 20M Shorts views / 8,000 hours for new applicants from 1 Feb 2027 but **doesn't mention subscribers**. Assume 1,000 still applies; re-check the help center (answer/72851) after 1 Feb | Monetization dashboard accuracy |
| ☐ B-07 | **Unattended production worker** | Later (Phase 5) | Options: Claude Code scheduled tasks / headless `claude -p` on the always-on host with the animation repo; renders still need the Mac (no GPU in cloud). Cost/budget approval needed | Automatic revision execution, scheduled production |
| ✅ B-09 | ~~Owner decisions~~ — resolved 2026-11-30: **no AI label** (R-SAFE-003 v2), **captions with the spoken word highlighted** (R-CREA-004 v2), **Central time** (`timezone=America/Chicago`), **YouTube only** for now | — | — | — |
| ☐ B-10 | **YouTube "Stayed to watch"** | Owner (ongoing, 1 min/video) | Not in any API. Optionally copy from Studio into the video page's manual metrics at 48 h / 7 d | Hook analysis on the most important Shorts metric |

## Monetization reality check (not a blocker, a constraint)
Qualifying for YPP before 1 Feb 2027 on the current Shorts path needs 1,000 subscribers and 10M qualified
Shorts views within 90 days. The channel has ~30 subscribers and ~30,000 lifetime views. At ~2 videos/day for
~60 days (~120 videos), that requires an average of ~83,000 qualified views per video, i.e. a large step change in
distribution, most plausibly from a few breakout videos. After 1 Feb the entry bar doubles to 20M (new applicants)
and, even once admitted, Shorts ad revenue needs ≥10M qualified views per 90 days each month. Plan the business
assuming the 2027 rules.
