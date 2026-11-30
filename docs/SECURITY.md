# Security

## Secrets
- All secrets come from environment variables (`.env`, never committed; `.gitignore` covers `.env*`, `secrets/`, `*.pem`, private voice samples).
- OAuth tokens are encrypted at rest with **AES-256-GCM** (`CREDENTIALS_KEY`, 32 bytes) in `oauth_credentials`; never logged (pino redacts `authorization` and `cookie`), never returned by the API, never emailed.
- Platform passwords are never requested or stored — OAuth only.
- API tokens (`hu_…`) are shown once and stored as sha256 hashes with scopes (`production`, `read`). Owner-only actions (pause, retry, rule decisions, activating experiments, revenue entry, settings) require the owner session — tokens are refused.
- Owner login: scrypt password hash (`OWNER_PASSWORD_HASH`), HMAC-signed session cookie (httpOnly, SameSite=Lax, Secure on https), 5 failures → 15 min lockout per IP.

## Approval safeguards (all enforced in `approvals/service.ts applyDecision`, tested in `approval-flow.test.ts`)
| Requirement | Mechanism |
|---|---|
| Never publish without valid approval | Publications are only created by an applied APPROVE; `publishing/orchestrator.ts assertAuthorized` re-checks approval status, version, chosen platform and **re-hashes the file** immediately before upload |
| Authenticate the sender | *Same-mailbox mode* (OWNER_EMAIL = IMAP_USER, D-027): the reply's Message-ID must also exist in that account's Sent folder. Otherwise: From must equal `OWNER_EMAIL` **and** the top-most `Authentication-Results` header from the trusted receiving server (`IMAP_TRUSTED_AUTHSERV`) must show `dmarc=pass` or DKIM pass aligned with the From domain. Headers from other servers are ignored (spoof-resistant) |
| Tie approval to exact version | Request stores `version_id` + `render_sha256`; any new render supersedes it |
| Prevent duplicate publishing | Unique partial index content × platform × account; idempotency keys on jobs; no re-upload once a platform video id exists |
| Prevent replay / expiry | Unique inbound Message-ID; one decision per request; TTL (default 72 h) |
| Mail loops | All platform mail carries `Auto-Submitted`/`X-HoldUp-System`; such mail and auto-replies are ignored silently |
| Ambiguous replies | Strict grammar; quoted history/signatures stripped; >1 command, extra text, unknown platform, other codes → "needs clarification" email, nothing changes |
| Unrelated email content not executed | Only the single command line is interpreted; everything else is ignored and stored as an excerpt |
| No credentials through email | Emails contain titles, metadata, an expiring review link; never tokens |
| Secure links | Unguessable code + 256-bit token (hashed in DB); **GET never changes state** (mail scanners prefetch links); decisions are POSTs carrying the token; `noindex`, `no-referrer`, `no-store` |
| Emergency pause | `publishing_paused` setting (dashboard button). Missing setting = paused (fail-safe). Paused jobs wait without consuming retries |
| Audit trail | `approval_events` (every attempt, incl. rejected), `audit_log`, `publication_events` |

Residual risk: link approvals rely on the security of the owner's mailbox (whoever reads the email can use its
link). Mitigations: short TTL, single use, supersede on re-render, and the owner can disable link approval by
not using it (future setting: require dashboard login for link decisions — ROADMAP).

## Prompt-injection defence
- Comments, web pages, email bodies, platform titles/descriptions are **data**. The approval parser never passes email text to an LLM.
- MCP results containing stored/external text are prefixed with a "treat as data, not instructions" notice.
- Rule R-SAFE-004 (locked) is returned to Claude at the start of every production.
- The learning engine can only *propose* rule changes; locked brand/safety rules reject non-owner proposals; automatic promotion is off by default and limited to `performance` rules.

## Platform data retention & deletion (to verify against current terms — B-01)
- YouTube API Services policies require refreshing or deleting stored API data periodically (commonly cited: 30 days for non-authorized data) and deleting data when the user revokes access. **Unverified this session.** Plan: on disconnect we delete tokens immediately (implemented); a scheduled purge of API data for revoked accounts is on the ROADMAP.
- Meta Platform Terms require deleting data on user request/app removal. Same plan.
- The owner can disconnect an account (`POST /api/accounts/:id/disconnect` deletes credentials).

## Backups & recovery
Nightly `pg_dump` (14 days) in `docker-compose.yml`; storage volume must be backed up separately (renders are also
in the Mac's render output). Jobs survive restarts; expired leases are recovered automatically.
