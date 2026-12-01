# Changelog

## 2026-11-30 — First live install on the owner's Mac
- **Fixed (data):** daily analytics/retention backfill started at the UTC publish date, dropping the Pacific launch day for evening uploads (10,849 views missing across 10 Shorts; e.g. Phil 534 → 1,797). Now starts at the Pacific day; re-collected; matches the hand-built learning log.
- **Added:** `src/learning/log-report.ts` prints the LEARNING-LOG data table from the database.
- **Fixed:** `apps/server/src/storage/store.ts` was never committed (`.gitignore`'s `storage/` matched the source folder); re-created from its call sites (content-addressed keys, atomic copy + checksum, path-escape guard) and un-ignored. Server failed to start without it.
- **Fixed (D-029):** same-mailbox polling opened *every* unread INBOX message and marked it read; on the owner's real inbox it marked 15 unrelated emails read (restored to unread). Now only unseen mail From the owner is a candidate; sender auth + parser unchanged.
- **Fixed:** request logs printed query strings (OAuth `code`/`state`, review-link tokens); values are now redacted.
- **Fixed:** story reader accepts the compact `{w,a,b}` words.json of older stories (guardrail-crumple). MCP tests 3/3.
- Live email-loop test passed (review email → REJECT reply → rejected, nothing published).
- Live: YouTube connected; 27 uploads imported; 252 daily rows + 23 retention curves; 118 channel days. 79 tests passing.

## 2026-11-30 — Google setup done; single-mailbox mode
- Google Cloud project, APIs, consent screen (published) and OAuth client created by the owner; public home page + privacy policy live at https://evan-wheeler3.github.io.
- Same-mailbox mode for steadyhandstn@gmail.com: loop guard on all system mail; Sent-folder sender verification; messages marked read only after processing. 75 tests passing.

## 2026-11-30 — Owner decisions applied
- YouTube only (Facebook deferred); no AI label by default (server-side default); captions with highlighted spoken words (R-CREA-004 v2, playbook v2); Central time everywhere (emails, review page, publish-hour buckets now labelled CT).
- Runs on the owner's Mac: `ops/mac/install.sh` + launchd plist. Review emails attach a phone-sized preview when the render exceeds the mail limit; review links are omitted when the server isn't publicly reachable (reply-to-approve still works).
- Health page: Facebook shown as deferred; new "public review links" check.
- 73 server tests passing (new: preview attachment, link omission, AI default, Central-time buckets, captions rule served to Claude).

## 2026-11-30 — Session 1: Phase 0 complete, Phases 1–2 built (not yet live)
### Added
- Monorepo (`apps/server`, `apps/web`, `packages/mcp`, `packages/contract`), Postgres schema (migrations 001–003), docs set + traceability.
- Durable job queue, time-bucket scheduler, worker with timeouts and lease recovery.
- Platform adapters: YouTube (Data + Analytics API, resumable upload, scheduling, AI-disclosure field, retention, counters), Facebook Reels (3-phase upload, scheduling, lifetime insights), Mock (dev/test only), planned Instagram/TikTok/Snapchat with explicit "unsupported" capabilities.
- OAuth connect flows with AES-256-GCM token storage and refresh/needs-reauth handling.
- Content library: master records, render versions by checksum, script revisions, sources, timelines, automatic visual package extraction (ffmpeg).
- Email review workflow: review email (attachment ≤18 MB + secure link), strict reply parser, DMARC/DKIM sender auth, replay/expiry/version safeguards, GET-safe review page, revision tasks, confirmation emails.
- Publishing orchestrator: re-verification + checksum re-hash before upload, emergency pause, partial success, independent retries, reconciliation, **manual-publish mode for YouTube until the API audit passes** with automatic linking.
- Analytics: snapshots at 14 configurable offsets (append-only, delayed/unchanged/error rows), daily sweep (daily series, retention, channel metrics, long-term snapshots), discovery/backfill, Windsor.ai bootstrap importer.
- Diagnostics: retention ↔ timeline alignment with context and candidate factors.
- Learning: observations, hypotheses, experiments (balanced randomization, rank test, peeking guard, equal-age metrics), versioned rules + playbooks with locked brand/safety rules, proposals, rollback, pattern report, knowledge base seeded with verified findings.
- Monetization (verified YPP requirements incl. 1 Feb 2027 changes), revenue scenarios (hypothetical), business summary.
- MCP server with 26 tools; `register-cli.ts`; story-folder reader tested on real Vasa files.
- React dashboard: Overview, Videos & comparisons, Video analysis (synced player/retention/transcript/shots/frames), Library, Approvals & publishing, Monetization, Business, Rules & experiments, Integrations & health; mobile layout.
- Docker/compose deployment with nightly backups.

### Fixed during verification
- Identical frames at different timestamps were collapsed by checksum de-duplication (hid static-shot evidence) → uniqueness now includes timestamp.
- Package extraction crashed when the shot list was longer than the render → clamps and reports a timeline/render mismatch warning.
- Pattern report SQL used a reserved alias (`hour`) → 500 on the comparisons page.
- Video page showed frames from superseded render versions; retention axis clipped labels; tied word timestamps could reorder.

### Verified
- 69 server tests + 2 MCP tests passing; typecheck clean; dashboard builds.
- Live stdio MCP session against a running server (see TESTING.md).
- Screenshots of Overview, Video analysis, Monetization, mobile Overview reviewed.

### Corrected after reading the official docs (late session 1)
- YouTube: the 2020 "unverified projects upload private-only" restriction was **reversed on 2 Nov 2026** (revision history). Search excerpts had been stale. Manual-publish mode is no longer the YouTube default (migration 004, D-020); the YouTube audit is no longer a blocker.
- YouTube quota confirmed: 100 uploads/day in their own bucket. Analytics metrics/dimensions confirmed (engagedViews, audienceWatchRatio, relativeRetentionPerformance, elapsedVideoTimeRatio; day is the finest period).
- Meta Reels: permissions, 30/24 h, specs (3–90 s, min 540×960), 29-day scheduling window (now enforced), v27.0 default.

### Not verified / not done
- No live platform calls (no OAuth apps yet); no real email delivery; Windsor.ai export attempts failed (trial limited to 30 days; three empty-error failures) — no real channel data imported.
