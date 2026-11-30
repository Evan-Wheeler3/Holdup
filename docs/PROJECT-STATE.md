# Project state

_Last updated: 2026-11-30 (session 1, after owner decisions: YouTube only, no AI label, captions, Central time, run on Mac)._

## Summary
Phase 0 is complete. Phase 1 (analytics MVP) and Phase 2 (production integration + publishing) are **built and
tested against fakes**, but **nothing is connected to a live account yet**: that needs the owner actions in
`BLOCKERS.md` (Google Cloud OAuth client, Meta app, review mailbox, always-on host).
No real analytics have been collected, and the learning system has not improved anything yet.

## What works (verified)
- Server: 75 integration tests on real Postgres + ffmpeg (approvals, safeguards, publishing, queue, snapshots, package extraction, adapters against fake HTTP, rules, experiments, API auth). MCP: story reader on real Vasa files.
- Live local run: MCP stdio → API → worker: register Vasa (211 words, 21 lines, 35 shots), upload render, extract package, create approval, send review email (dev outbox).
- Dashboard renders (desktop and mobile) against the local server with labelled mock data.

## What is built but unverified live
YouTube/Facebook OAuth, discovery, analytics, publishing; SMTP/IMAP; deployment via docker-compose.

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
1. **Owner:** B-06 is done ✅. Next: B-05 (app password for steadyhandstn@gmail.com), then on the Mac: fill `.env`, run `bash ops/mac/install.sh`, open http://localhost:8787 → Integrations → *Connect YouTube*. (YouTube only; Facebook deferred.)
2. **Claude (next session):** after the first live connection, check `/api/system/health` and the dead-job list, compare 3 imported videos' daily views with YouTube Studio, fix any API mismatches, and update API-CAPABILITIES.md verification levels to `docs_read`/live-verified.
3. If the owner can't connect yet: prepare the animation-repo changes (stage-0 `start_production` call, `run_mac.sh` → `register-cli.ts`, `publish.json`) — this needs push access to `claude-animated-shorts`.
