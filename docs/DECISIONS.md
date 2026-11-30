# Decisions (ADR log)

Reversible engineering decisions taken independently are marked **(reversible)**. Decisions needing the owner are in BLOCKERS.md.

| ID | Date | Decision | Why | Status |
|---|---|---|---|---|
| D-001 | 2026-11-30 | TypeScript monorepo (pnpm workspaces): `apps/server`, `apps/web`, `packages/mcp`, `packages/contract` | Same language as the Remotion pipeline; one contract package shared by API, MCP and the story reader | accepted (reversible) |
| D-002 | 2026-11-30 | PostgreSQL 16 as the only datastore; plain SQL migrations; `pg` driver, no ORM | Relational integrity for approvals/publishing; durable jobs in the same DB (no Redis); free; easy backups | accepted (reversible) |
| D-003 | 2026-11-30 | Own durable job queue on Postgres (`FOR UPDATE SKIP LOCKED`, leases, idempotency keys, backoff, dead-letter, timeouts) instead of pg-boss/BullMQ | Small, fully tested, transactional enqueue with business writes (e.g. approval → publish jobs in one tx) | accepted (reversible) |
| D-004 | 2026-11-30 | Recurring schedules as idempotent time-bucket jobs | A host that was down catches up exactly once per missed bucket; no cron daemon needed | accepted |
| D-005 | 2026-11-30 | Fastify API + React/Vite dashboard served as static files by the same process | One deployable; desktop-first, responsive; Recharts for charts | accepted (reversible) |
| D-006 | 2026-11-30 | Email approvals via a **dedicated mailbox** (SMTP out, IMAP polling in) | Free, no domain/DNS or paid inbound-webhook service; works with Gmail app passwords. Alternative later: Postmark/SES inbound (paid) or Cloudflare Email Workers (free, needs a domain) | accepted — needs owner to create mailbox (B-05) |
| D-007 | 2026-11-30 | Sender authentication = owner address + DMARC/aligned-DKIM from the trusted receiving server's `Authentication-Results` | From headers alone are spoofable; the receiving provider's verdict is the strongest free signal | accepted |
| D-008 | 2026-11-30 | Review links: GET shows, POST decides; token hashed; TTL 72 h | Mail security scanners prefetch links; must not auto-approve | accepted |
| D-009 | 2026-11-30 | Approval codes `HU-XXXX-XXXX` (8 random chars, unambiguous alphabet) | Typable on a phone; ~40 bits, combined with sender auth and expiry | accepted |
| D-010 | 2026-11-30 | Hourly-scale snapshots use YouTube's public counters only; daily metrics come from the Analytics API's day rows | Requirement: never fabricate hourly data from daily aggregates | accepted |
| D-011 | 2026-11-30 | Content-addressed local asset storage; frames de-duplicated on disk but recorded per timestamp | Checksums prevent mismatched assets; static shots still yield one record per sample (needed for stagnation analysis) | accepted (reversible: S3/R2 later) |
| D-012 | 2026-11-30 | Windsor.ai used only as a one-time bootstrap import (`source='windsor_import'`), not as the collection pipeline | It's a third-party service on a 30-day trial; paid plan not approved. Official APIs are the system of record | accepted |
| D-013 | 2026-11-30 | Revision requests are queued for the next Claude Code session (MCP `list_revision_tasks`); owner told explicitly the revision is not yet done | No unattended Claude worker exists yet; must distinguish receipt from execution | accepted — automation is Phase 5 (B-07) |
| D-014 | 2026-11-30 | YouTube uploads until API audit: platform uploads via API (forced private by YouTube) are NOT used for public publishing. Fallback = **manual upload by owner + automatic linking** by `content.discover` (title match to the approved publication) | Unverified API projects are restricted to private; audit takes time | **superseded by D-020** |
| D-015 | 2026-11-30 | Statistics: Mann–Whitney on log values + Hodges–Lehmann, α/looks peeking guard, min n per arm | Robust to viral outliers and to repeated checking with tiny samples | accepted |
| D-016 | 2026-11-30 | Monetization dashboard shows "qualified Shorts views" as a labelled **proxy** (channel Analytics views) | The API doesn't expose qualified Shorts views | accepted |
| D-017 | 2026-11-30 | Imported rules (playbook v1) come from the animation repo's PRODUCTION-PIPELINE.md / SKILL.md, all with confidence "unrated" | They are preferences/reference-study defaults, not validated by Hold Up's own data | accepted |
| D-018 | 2026-11-30 | Experiments can be drafted by Claude but only the owner activates/abandons them | Activating changes what gets produced | accepted |
| D-019 | 2026-11-30 | Deployment target: docker-compose on an always-on Linux host (VPS or free VM) + TLS reverse proxy | Requirement: not dependent on a sleeping MacBook. Hosting choice/cost needs owner approval | proposed (B-04) |
| D-020 | 2026-11-30 | YouTube publishes through the API by default (`manual_publish_platforms` = `[]`, migration 004). Manual-publish mode (upload-pack email + auto-link by exact title) stays available per platform in Settings | Official revision history: since 2 Nov 2026 unverified-project uploads are no longer forced private | accepted |
| D-021 | 2026-11-30 | Meta Graph API default version v27.0; Facebook schedules beyond 29 days are rejected before upload | Matches current official Reels guide | accepted (reversible) |
