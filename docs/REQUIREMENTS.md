# Requirements & traceability matrix

Status: **Done** = implemented + automated test + not dependent on unverified live behaviour ·
**Built** = implemented and tested against fakes/mocks, **not yet verified against the live platform** ·
**Partial** = some parts implemented · **Planned** = not started · **Blocked** = needs owner/external action (BLOCKERS.md).
Section numbers refer to the original brief.

| ID | Requirement (brief §) | Implementation | Tests | Status |
|---|---|---|---|---|
| R-01 | Inspect animation repo, reuse integration points (§3, §22) | `packages/mcp/src/story.ts` reads STORY/SCRIPT/words/lines/shots; rules imported from PRODUCTION-PIPELINE.md (playbook v1) | `mcp/test/story.test.ts` (real Vasa files) | Done |
| R-02 | Verify API capabilities from official docs (§3) | `docs/API-CAPABILITIES.md`; per-capability `verification` flags in adapters | `adapters.test.ts` | Partial (key publishing/analytics facts docs_read; Meta insights metric names + token lifetimes still unverified) |
| R-03 | Persistent documentation set (§3) | `CLAUDE.md`, `docs/*` (16 docs) | — | Done |
| R-04 | Traceability matrix (§3) | this file | — | Done |
| R-05 | Modular architecture, TypeScript, relational DB, durable jobs (§4) | `docs/ARCHITECTURE.md`; Postgres; `jobs/queue.ts` | `queue.test.ts` | Done |
| R-06 | Common adapter interface with explicit capabilities; unsupported not simulated (§4) | `adapters/types.ts`, YouTube, Facebook, planned IG/TikTok/Snap | `adapters.test.ts` (all 14 capabilities declared) | Done |
| R-07 | Local dev + always-on deployment; not relying on a sleeping Mac (§4) | `ops/mac/install.sh` (launchd, owner's Mac), `docker-compose.yml` for a server later; time-bucket scheduler catch-up | `scheduler.test.ts` | Built (Mac mode chosen; jobs delayed while it sleeps) |
| R-08 | Main dashboard KPIs (§5) | `analytics/dashboard.ts overview/home`, `web/pages/Overview.tsx` | `api.test.ts` (auth), manual render | Built (no live data yet) |
| R-09 | Comparisons by platform/video/category/topic/style/duration/time/hook/narration/rule version/experiment (§5) | `learning/patterns.ts`, `pages/Videos.tsx` | via `learning.test.ts` (partial) | Partial (publish date-of-week and custom range grouping missing) |
| R-10 | Range presets 24h/7d/30d/90d/annual/lifetime + custom (§5) | `RANGES`, `overview(from,to)` | — | Built (24h shows daily rows with explicit note; custom range API only, no UI picker) |
| R-11 | Never combine incompatible metrics; distinguish raw vs engaged vs monetizable (§5) | per-platform blocks, `metric_definitions`, engaged vs views KPIs | — | Done |
| R-12 | Monetization dashboard with verified requirements, progress, windows, required daily growth, scenarios; estimates ≠ actual (§5, §17) | `business/monetization.ts`, `pages/Monetization.tsx` | — | Built (qualified-views is a labelled proxy, D-016) |
| R-13 | Master content record + platform publication records (§6) | `content`, `publications` | `approval-flow`, `publishing` tests | Done |
| R-14 | Capture content info, scripts + revisions, sources (§6) | `registerContent`, `addScriptRevision`, `content_sources` | `package.test.ts`, `story.test.ts` | Done |
| R-15 | Timestamped production info (words, lines, shots + other events) (§6) | `timeline_events` (12 kinds), `upload_production_metadata` | `package.test.ts` | Partial (pipeline emits words/lines/shots only; camera/sfx/music events need emitting from `story.ts`/`cues.md`) |
| R-16 | Automatic visual package: render, frame per shot, change frames, spaced motion samples with timestamps/intervals, clips, contact sheet, thumbnail, checksums (§6) | `content/package.ts` (auto-queued on render upload) | `package.test.ts` (incl. mismatch) | Done |
| R-17 | MCP server with the listed tools; targeted retrieval (§7) | `packages/mcp/src/index.ts` (26 tools) | live stdio smoke run (recorded in CHANGELOG) | Built |
| R-18 | Rules retrieved before every new video (§7) | `start_production` tool; CLAUDE.md + INTEGRATION-CONTRACT instruct it | — | Built (animation repo pipeline doc not yet updated — next action) |
| R-19 | Review email with title, duration, preview link/attachment, platforms, metadata, schedule, experiments, approval ID, instructions (§8) | `approvals/notify.ts` (attachment or phone-sized preview; link only when reachable; Central time) | `approval-flow.test.ts` | Built (SMTP not configured, B-05) |
| R-20 | Reply commands APPROVE/REJECT/REVISE/HOLD/APPROVE … ONLY (§8) | `approvals/parser.ts` | `parser.test.ts` | Done |
| R-21 | Secure approval links (§8) | `routes-review.ts` (GET view, POST decide) | `api.test.ts` | Done |
| R-22 | Approval triggers publishing without opening Claude Code (§8) | `applyDecision` → `publish.run` jobs | `publishing.test.ts` | Built |
| R-23 | REVISE creates task, preserves instructions, triggers worker when available; re-approval after revision (§8) | `revision_tasks`, `revisions.ts` (queues + tells owner it's not executed); new render supersedes | `approval-flow.test.ts` | Partial (no unattended worker, B-07) |
| R-24 | Safeguards: valid approval, sender auth, exact version, no duplicates, no replay/expiry, re-approval on change, ambiguity → clarification, audit, no creds in email, global pause (§8) | `applyDecision`, `verifySenderAuth`, `assertAuthorized`, unique indexes, `publishing_paused` | `approval-flow`, `publishing`, `parser`, `api` tests | Done |
| R-25 | Optional SMS (§8) | — | — | Planned |
| R-26 | YouTube + Facebook publishing via official APIs/OAuth; platform metadata; AI disclosure; immediate + scheduled (§9) | `youtube.ts`, `facebook.ts`, orchestrator | `adapters.test.ts` (fake HTTP), `publishing.test.ts` | Built (live untested; needs OAuth apps B-06/B-08) |
| R-27 | Track upload progress, status, IDs, URL, timestamps, errors, rejections, retries (§9) | `publications`, `publication_events` | `publishing.test.ts` | Done |
| R-28 | Durable jobs, retries, idempotency, reconciliation, partial success, independent retries (§9) | queue + orchestrator + `content.discover` | `publishing.test.ts`, `queue.test.ts` | Done |
| R-29 | Platform-specific metadata generation (§9) | Claude supplies per-platform metadata in `request_video_approval` | — | Partial (no automatic generator/templates yet) |
| R-30 | Snapshots at 14 configurable offsets + long-term (§10) | `scheduleSnapshots`, `dailySweep` long-term | `publishing.test.ts` | Done |
| R-31 | Append-only snapshots with requested/actual time, period, freshness, status, definitions, missing, delays (§10) | `analytics_snapshots` | `publishing.test.ts` | Done |
| R-32 | Respect quotas; never fabricate hourly from daily (§10) | quota → `RetryLaterError` + error rows; counters vs daily separation (D-010) | `adapters.test.ts`, `publishing.test.ts` | Done |
| R-33 | Backfill existing videos & history (§10) | `discoverContent` + `dailySweep` from publish date; Windsor importer | — | Built (needs OAuth, B-06) |
| R-34 | Video analysis UI: retention + synced player + transcript + shot timeline + frames (§11) | `pages/VideoDetail.tsx`, `diagnostics/retention.ts` | `retention.test.ts` | Built (no live retention yet) |
| R-35 | Auto-detect abandonment, hook, drops, plateaus, rewatch, pacing/confusion/stagnation hints, as hypotheses (§11) | `detect` + `attachContext` | `retention.test.ts` | Partial (animation-quality and cross-video "successful vs unsuccessful" diffs not automated) |
| R-36 | Lower confidence where retention is coarse/absent (§11) | confidence medium/low; Facebook unavailable notice | `retention.test.ts` | Done |
| R-37 | Continuous learning cycle (§12) | `docs/LEARNING-METHODOLOGY.md`, observations/hypotheses/experiments/rules | `learning.test.ts`, `stats.test.ts` | Partial (no scheduled automatic analysis yet) |
| R-38 | Pattern detection across characteristics with confounders (§12) | `patternReport` | — | Partial (many characteristics need recording at production time) |
| R-39 | Experiment record with all listed fields (§13) | `experiments` table | `learning.test.ts` | Done |
| R-40 | Randomization, observational labelling, no premature winners, outliers, equal age, history (§13) | `assignContent`, `evaluate`, `metricAtAge` | `stats.test.ts`, `learning.test.ts` | Done |
| R-41 | Best-practices knowledge base with all metadata, tiers, platform-requirement separation (§14) | `knowledge_findings`, `record_best_practice`, seeded findings | — | Built (no scheduled research refresh yet) |
| R-42 | Versioned playbook: rule fields, statuses, categories, rollback, version per video (§15) | `rules.ts`, `playbook_versions`, `content.playbook_version` | `learning.test.ts` | Done |
| R-43 | Learning proposes; owner approves; locked brand/safety; configurable auto-promotion (§15) | `proposeRuleChange`, `decideProposal`, `setRuleStatus` | `learning.test.ts` | Done |
| R-44 | Monitor after rule changes + rollback recommendations (§15) | split by `playbook_version` in patterns; manual rollback | — | Partial (no automatic regression alert) |
| R-45 | Autonomous orchestration, budgets, job limits, timeouts, no overlap (§16) | job timeouts, `budgets` setting, `production_runs` one-running index | `queue.test.ts` (timeouts) | Partial (Phase 5) |
| R-46 | Business intelligence: actual vs estimated, per video/platform/category, costs, profit, sponsorships, targets, scenarios (§17) | `businessSummary`, `revenueScenario`, Business page | — | Partial (revenue by video/category views not built) |
| R-47 | Security: OAuth, encrypted creds, env secrets, least privilege, webhooks auth, audit, backups, recovery, retries, rate limits, duplicate detection, health, error notifications, shutdown (§18) | SECURITY.md | `api.test.ts`, `approval-flow.test.ts`, `queue.test.ts` | Built (webhook signature N/A — IMAP used; data-retention purge planned) |
| R-48 | Prompt-injection protection (§18) | parser never uses LLM; MCP "data" notice; R-SAFE-004 | `parser.test.ts` | Done |
| R-49 | Instagram / TikTok / Snapchat (§9, Phase 6) | declared in `adapters/planned.ts` | `adapters.test.ts` | Planned |
| R-50 | Daily/weekly summaries (§Phase 5) | — | — | Planned |
| R-51 | Scheduled research refresh (§14) | `review_by` dates surfaced as "needs review" | — | Planned |
