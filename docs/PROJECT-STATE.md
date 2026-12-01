# Project state

_Last updated: 2026-11-30 (Mac install live: YouTube connected, analytics flowing, mailbox fix)._

## Summary
Phase 0 is complete. Phase 1 (analytics MVP) is **live on the owner's Mac** (launchd service, Postgres 16):
YouTube @holdupanimation connected; 27 uploads imported; per-video daily analytics (252 rows / 23 videos) and
retention curves collected from the API; 118 days of channel daily metrics. Phase 2 (publishing + email approvals)
is built and tested; the review-email → reply loop is verified live (REJECT test), but no live APPROVE or
API upload has been done yet. The learning system has not improved anything yet.

## What works (verified)
- **Live (2026-11-30):** YouTube OAuth (4 scopes), `content.discover` import, `analytics.daily` backfill incl. retention, IMAP polling in same-mailbox mode (owner-only filter, D-029), SMTP send (one clarification notice). No dead jobs.
- **Live email loop (2026-11-30, HU-GY3H-9U5H):** register-cli → render upload → package extraction (18 frames, thumbnail, contact sheet) → review email with 2.2 MB phone preview → owner replied REJECT from the phone → Sent-folder auth passed → rejected, confirmation emailed, no publication created. Test was scheduled for 2027 as a safety net.
- Server: 79 integration tests on real Postgres + ffmpeg (approvals, safeguards, publishing, queue, snapshots, package extraction, adapters against fake HTTP, rules, experiments, API auth, inbox filter, log redaction). MCP: story reader on real Vasa files.
- Live local run: MCP stdio → API → worker: register Vasa (211 words, 21 lines, 35 shots), upload render, extract package, create approval, send review email (dev outbox).
- Dashboard renders (desktop and mobile) against the local server with labelled mock data.

## What is built but unverified live
YouTube publishing (API upload) and an APPROVE reply leading to a publish; analytics snapshots
(1 h / 3 h …) on a newly published video; Facebook (deferred); deployment via docker-compose.
Imported view counts not yet cross-checked against YouTube Studio by the owner (3 videos listed in next action).

## Current limitations (known)
- YouTube API uploads: default quota 100/day (plenty for 1–2 videos/day). The 2020 private-only restriction was lifted on 2 Nov 2026 (verified), so no audit is needed to publish publicly. Optional manual-publish mode exists per platform.
- "Qualified Shorts views" is shown as a proxy (API lacks it). "Stayed to watch" is Studio-only (manual entry).
- Facebook retention curve not ingested (metric unverified) → no Facebook timeline diagnostics.
- Timeline has words/lines/shots only; camera/sfx/music events need emitting from the animation repo.
- No unattended Claude worker: revision tasks queue until a Claude Code session picks them up.
- Platform-metadata generation is manual (Claude supplies it per request).
- Meta reel-insight metric names and token lifetimes still unverified (reference page renders client-side); verify on first live call.

## Requirements status
See `docs/REQUIREMENTS.md`: 51 tracked; Done 23 · Built 13 · Partial 11 · Planned 4 (blocked items noted inline).

## Exact next action
1. **Owner:** compare views (publish date → 28 Nov) in YouTube Studio with the platform: "Why are Barrels Shaped like that??" 2,871 · "That annoying seatbelt lock…" 1,467 · "November 11, 2026" 1,193. Report any large gap.
2. **Claude:** connect the animation repo (`claude-animated-shorts`): stage-0 `start_production` call, `run_mac.sh` → `register-cli.ts` after render, `request_video_approval`; then run one real video through review email → reply APPROVE → API publish, and confirm the 1 h / 3 h snapshots. Update API-CAPABILITIES.md verification levels to live-verified for what was exercised.
3. Note for future sessions: `.gitignore`'s `storage/` previously hid `apps/server/src/storage/` (re-created 2026-11-30 from its call sites; now un-ignored). The `@holdup/contract` typecheck script needs `typescript` as a devDependency.
