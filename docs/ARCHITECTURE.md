# Architecture

## Shape
One TypeScript monorepo, one Postgres database, one always-on process (API + worker) that can be split in two.

```
 claude-animated-shorts (Mac)                       Hold Up Studio (always-on host)
 ┌────────────────────────┐   MCP (stdio)   ┌──────────────┐  HTTPS + API token   ┌─────────────────────────────┐
 │ Claude Code            │ ──────────────▶ │ packages/mcp │ ───────────────────▶ │ apps/server  (Fastify)      │
 │  run_mac.sh → render   │                 └──────────────┘                      │  routes-production (MCP)    │
 │  register-cli.ts ──────┼──────────── multipart render upload ───────────────▶ │  routes-dashboard (owner)   │
 └────────────────────────┘                                                       │  routes-learning            │
                                                                                  │  routes-review (phone)      │
 Owner's phone ── review email (SMTP) ◀──────────────────────────────────────────│  durable job worker         │
      │  reply "APPROVE HU-…" ──▶ dedicated mailbox ──IMAP poll──────────────────▶│  scheduler (time buckets)   │
      └─ or secure link → /review/:code (POST to decide) ────────────────────────▶│                             │
                                                                                  └──────┬──────────┬───────────┘
 Dashboard (React, apps/web) ◀── owner session cookie ───────────────────────────────────┘          │
                                                                                         Postgres   │ adapters
                                                                                         + storage/ ▼
                                                                         YouTube Data/Analytics API, Meta Graph API
```

## Modules (requirement §4 separation)
| Concern | Module |
|---|---|
| Frontend dashboard | `apps/web` (React + Recharts, hash routing, served as static files by the API) |
| Backend API | `apps/server/src/api/*` (Fastify, Zod validation, error handler) |
| Database | Postgres 16, SQL migrations in `db/migrations`, `src/db/*` (pg pool, `tx()`) |
| Asset storage | `src/storage/store.ts` — content-addressed local disk (`<code>/<kind>/<sha256>.<ext>`); swappable for S3/R2 behind the same functions |
| Platform integrations | `src/adapters/*` — one `PlatformAdapter` interface, explicit `Capabilities` |
| Authentication | `src/auth/*` — owner password → HMAC session cookie; hashed API tokens with scopes; OAuth for platforms |
| Background jobs | `src/jobs/queue.ts` + `worker.ts` — Postgres table, `FOR UPDATE SKIP LOCKED`, leases, backoff, dead-letter, idempotency keys, timeouts |
| Scheduling | `src/jobs/scheduler.ts` — recurring work as idempotent time-bucket jobs (catch-up after downtime) |
| Analytics ingestion | `src/analytics/collector.ts` (snapshots at offsets, daily sweep, discovery), `import-windsor.ts` |
| Publishing | `src/publishing/orchestrator.ts` |
| Approval management | `src/approvals/*` |
| AI analysis / diagnostics | `src/diagnostics/retention.ts`, `src/learning/patterns.ts` |
| Experimentation | `src/learning/experiments.ts`, `stats.ts`, `metrics.ts` |
| Knowledge management | `knowledge_findings` + `routes-learning` `/api/findings` |
| Production rule management | `src/learning/rules.ts` (versions, playbook snapshots, proposals, rollback) |
| MCP server | `packages/mcp/src/index.ts` (26 tools) |

## Key flows
**Render → review.** `register_rendered_video` uploads the file → `registerRender` hashes it; a new checksum = new
`content_versions` row and any pending approval is superseded → `package.extract` job (ffmpeg) builds frames per
shot, evenly spaced motion samples, clips, scene-change frames, contact sheet, thumbnail. `request_video_approval`
creates an `approval_requests` row bound to `(version_id, render_sha256)` with an unguessable code and a hashed
link token → `approval.notify` job emails the owner.

**Decision.** Email reply → IMAP poll → `processInbound`: owner address + DMARC/aligned-DKIM from the trusted
receiving server → strict parser → `applyDecision` (one transaction: replay check by Message-ID, state, expiry,
latest-version checksum, platform subset). Link decisions go through the same `applyDecision`.

**Publish.** Approval creates one `publications` row per platform account (unique per content × platform × account)
and a `publish.run` job. At run time the orchestrator re-checks: not paused, approval still `approved`, same
version, platform chosen, **file re-hashed equals approved checksum**. Uploads are resumable; upload session state
is persisted; once a platform video ID exists the job never uploads again (only reconciles). Failures are
per-publication, so a Facebook failure never touches YouTube.

**Analytics.** On `published`, one `analytics.snapshot` job per configured offset (1h … 90d). Snapshots are
append-only with requested vs actual time, age, freshness, missing metrics, delayed/unchanged flags; failures write
an error row then retry. A daily sweep pulls platform daily series + retention, channel counters, and weekly
long-term snapshots after the last offset.

## Deployment
Requirement: must not depend on a sleeping MacBook. Supported targets (decision pending, BLOCKERS B-04):
`docker-compose.yml` (Postgres + app + nightly `pg_dump`) on any always-on Linux host — a small VPS
(~US$4–6/month) or a free-tier VM; TLS via a reverse proxy so review links work on the phone.
Rendering stays on the Mac (per the animation pipeline); only registration/upload crosses the network.

## Why these choices
See `docs/DECISIONS.md` (D-001 … ). Summary: TypeScript everywhere (matches Remotion pipeline); Postgres for
relational integrity + durable jobs without Redis; email via SMTP/IMAP on a dedicated mailbox (free, no domain
needed); no paid APIs.
