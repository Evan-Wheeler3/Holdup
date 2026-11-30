# Project state

_Last updated: 2026-11-30 (end of session 1)._

## Summary
Phase 0 is complete. Phase 1 (analytics MVP) and Phase 2 (production integration + publishing) are **built and
tested against fakes**, but **nothing is connected to a live account yet**: that needs the owner actions in
`BLOCKERS.md` (Google Cloud OAuth client, Meta app, review mailbox, always-on host, YouTube API audit).
No real analytics have been collected, and the learning system has not improved anything yet.

## What works (verified)
- Server: 67 integration tests on real Postgres + ffmpeg (approvals, safeguards, publishing, queue, snapshots, package extraction, adapters against fake HTTP, rules, experiments, API auth). MCP: story reader on real Vasa files.
- Live local run: MCP stdio → API → worker: register Vasa (211 words, 21 lines, 35 shots), upload render, extract package, create approval, send review email (dev outbox).
- Dashboard renders (desktop and mobile) against the local server with labelled mock data.

## What is built but unverified live
YouTube/Facebook OAuth, discovery, analytics, publishing; SMTP/IMAP; deployment via docker-compose.

## Current limitations (known)
- YouTube public API uploads blocked until the API audit → manual-publish mode (default for YouTube) emails an upload pack; discovery links the upload by exact title within 6 h.
- "Qualified Shorts views" is shown as a proxy (API lacks it). "Stayed to watch" is Studio-only (manual entry).
- Facebook retention curve not ingested (metric unverified) → no Facebook timeline diagnostics.
- Timeline has words/lines/shots only; camera/sfx/music events need emitting from the animation repo.
- No unattended Claude worker: revision tasks queue until a Claude Code session picks them up.
- Platform-metadata generation is manual (Claude supplies it per request).
- Several API details verified only through search excerpts (BLOCKERS B-01).

## Requirements status
See `docs/REQUIREMENTS.md`: 51 tracked; Done 23 · Built 13 · Partial 11 · Planned 4 (blocked items noted inline).

## Exact next action
1. **Owner:** do B-06 (Google Cloud OAuth client) and B-04 (host), then deploy with `docker compose up -d` and click *Connect YouTube*. Submit the YouTube API audit form (B-03) the same day.
2. **Claude (next session):** after the first live connection, check `/api/system/health` and the dead-job list, compare 3 imported videos' daily views with YouTube Studio, fix any API mismatches, and update API-CAPABILITIES.md verification levels to `docs_read`/live-verified.
3. If the owner can't connect yet: verify B-02 (2027 subscriber requirement), and prepare the animation-repo changes (stage-0 `start_production` call, `run_mac.sh` → `register-cli.ts`, `publish.json`) — this needs push access to `claude-animated-shorts`.
