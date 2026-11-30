# Roadmap

Deadline context: YouTube's YPP changes take effect **1 Feb 2027** (verified). Today: 30 Nov 2026.

## Phase 0 — Discovery & architecture ✅ (2026-11-30)
Repo inspected, API capabilities researched (partly blocked), docs + traceability, schema, contract, milestones.

## Phase 1 — Operational analytics MVP (target: 7 Dec 2026)
- ✅ App foundation, DB, jobs, scheduler, dashboard, YouTube/Facebook adapters + OAuth flows, discovery/backfill, snapshots.
- ⬜ Owner: Google Cloud OAuth client (B-06), Meta app (B-08), host (B-04).
- ⬜ First live connection; fix whatever real responses reveal; verify metric names; Facebook live test.
- ⬜ Import existing videos; confirm daily data matches Studio for 3 videos.

## Phase 2 — Production integration & publishing (target: 14 Dec 2026)
- ✅ MCP server, story reader, register CLI, package extraction, email review, reply parsing, links, publishing orchestrator, manual-publish mode.
- ⬜ Owner: review mailbox (B-05); submit YouTube API audit (B-03).
- ⬜ Add `start_production` / `register-cli` hooks to claude-animated-shorts `PRODUCTION-PIPELINE.md` and `run_mac.sh` (needs push access to that repo).
- ⬜ Platform-metadata templates (title ≤100, description, hashtags per platform) generated from STORY.md.
- ⬜ First real end-to-end video.

## Phase 3 — Diagnostics (weeks 3–4)
- ✅ Retention ↔ timeline UI and detectors.
- ⬜ Emit camera/character/sfx/music/transition events from `story.ts` + `cues.md` in the animation repo.
- ⬜ Cross-video retention comparison UI (API exists: `/api/compare/retention`).
- ⬜ Structured diagnostic report per video at 48 h and 7 d (emailed).

## Phase 4 — Continuous learning (weeks 3–4)
- ✅ Hypotheses, experiments (randomized, guarded), rules/versioning/rollback, knowledge base, pattern report.
- ⬜ Record production characteristics at production time (hook type, opening visual, narration speed, shot-duration stats, loopability…) — computed automatically from timeline where possible.
- ⬜ First experiment proposals once ≥10 comparable videos exist.
- ⬜ Rule-change regression monitor (compare playbook versions at equal age; recommend rollback).
- ⬜ Scheduled research refresh for findings past `review_by`.

## Phase 5 — Autonomous operation
Scheduled production via an unattended Claude worker (B-07), automatic revision routing, recurring analysis,
daily/weekly summary emails, budget enforcement (`budgets`, `production_runs`), validated rule auto-promotion
(setting exists, off), reliability hardening, data-retention purge job, link-approval-requires-login option.

## Phase 6 — Expansion
Instagram Reels (Graph API), TikTok (Content Posting API + audit), Snapchat (verify API), sponsorship pipeline UI,
forecasting, additional production workflows, SMS notifications (Twilio — paid, needs approval).
