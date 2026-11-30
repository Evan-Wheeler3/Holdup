# Data schema

Source of truth: `db/migrations/*.sql` (applied in order, recorded in `schema_migrations`). This page explains intent.
Conventions: uuid keys; `timestamptz`; `data_mode` (`production` | `mock`) on accounts, content and publications;
history tables are append-only.

## Content
| Table | Purpose |
|---|---|
| `content` | Permanent master record per original video. `code` (HU-0001), `story_id` (folder in the animation repo), titles, topic, category, hook text/type, narrative, narration/animation style, duration, `playbook_version` used, production time/cost, `origin` (`produced` / `imported_existing`), `attributes` (jsonb characteristics for pattern analysis) |
| `content_versions` | One row per distinct render checksum. Approvals bind to a version |
| `script_revisions` | Numbered script revisions, deduplicated by sha256 |
| `content_sources` | Research claims + URL + verification status (parsed from STORY.md fact table) |
| `timeline_events` | Word, line, shot, scene, camera, character, animation, transition, sfx, music, caption, narrative events with `start_s/end_s` (shots keep source frames + fps in `data`) |
| `assets` | Render, frames (shot representative / scene change), `motion_frames` (with `sampling_interval_s`), `motion_clip`, contact sheet, thumbnail, manifests. Unique on (content, kind, sha256, timestamp) — the same pixels at two times are two samples |

## Approvals & publishing
| Table | Purpose |
|---|---|
| `approval_requests` | `code` (HU-XXXX-XXXX), `version_id`, `render_sha256`, `proposal` (per-platform title/description/hashtags/AI disclosure, `publish_at`), `status` (pending, held, approved, rejected, revision_requested, expired, superseded), hashed link token, expiry. At most one live (pending/held) per content |
| `approval_events` | Audit of every attempt incl. rejected ones; unique inbound `message_id` (replay protection) |
| `revision_tasks` | Owner revision instructions; status distinguishes *received* (`queued`) from *executed* (`completed`) |
| `publications` | One per content × platform × account (partial unique index). Idempotency key, platform video id (unique per platform), URL, status, attempts, last error, resumable upload session (no tokens), schedule |
| `publication_events` | Upload progress, retries, status polls |

## Analytics
| Table | Purpose |
|---|---|
| `analytics_snapshots` | Append-only. `schedule_label` (1h…90d, long_term, manual), `requested_at`, `collected_at`, `age_hours_at_collection`, reporting period, `freshness` (realtime_counter / daily_aggregate / lifetime), `api_status`, `metrics` (normalized keys), `missing_metrics`, `unchanged`, `delayed`, `source` (api / windsor_import / manual / mock) |
| `video_daily_metrics` | Platform-reported daily rows per video (PK publication × day × source) |
| `retention_curves` | Retention points (`t_ratio`, `audience_watch_ratio`, `relative_retention`), granularity, period |
| `channel_snapshots`, `channel_daily_metrics` | Account-level counters and daily series |
| `metric_definitions` | Per-platform definition, platform metric name, comparable group, unit, granularity — drives "never combine incompatible metrics" |

## Learning
| Table | Purpose |
|---|---|
| `observations` | Recorded observations with evidence and content ids |
| `hypotheses` | H-001… statements, status (open/testing/supported/rejected/inconclusive/retired) |
| `experiments` | EXP-001… full design: question, hypothesis, design (randomized / quasi / observational), control/treatment, primary variable, controlled variables, platforms, primary + secondary metrics, minimum per arm, comparison age, duration, results, confidence, conclusion, recommended action, `looks_taken` |
| `experiment_assignments` | content × arm, `assigned_by` random/manual |
| `knowledge_findings` | Source-backed findings: kind (platform requirement/policy vs recommendation…), source, URL, tier 1–5, published/retrieved dates, confidence, limitations, review-by, verification method |
| `production_rules` / `production_rule_versions` | Rule identity + immutable versions (description, platforms, categories, stages, evidence, related experiments, confidence, status, approvals). `locked` = brand/safety |
| `playbook_versions` | Immutable snapshot of rule versions in force; `content.playbook_version` references it |
| `rule_change_proposals` | Proposed changes awaiting owner decision |

## Business & system
`monetization_requirements` (threshold, window, effective dates, source, verification), `revenue_entries`
(`actual` vs `estimated`), `expenses`, `sponsorships`, `jobs`, `production_runs` (one running per kind — overlap guard),
`system_settings` (pause, offsets, TTL, budgets, auto-promotion), `audit_log`, `api_tokens`, `platform_accounts`,
`oauth_credentials` (AES-256-GCM ciphertext), `oauth_states`.

## Normalized metric keys
`views`, `engaged_views`, `public_view_count`, `watch_minutes`, `avg_view_duration_s`, `avg_pct_viewed`, `likes`,
`comments`, `shares`, `subs_gained`, `subs_lost`, `estimated_revenue_usd`, `plays`, `replays`, `reach`,
`followers_gained`, `stayed_to_watch_pct` (manual). Facebook ms values are converted to seconds/minutes on ingest.
