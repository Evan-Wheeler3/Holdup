# Operations

## Run locally (Mac)
```bash
brew install postgresql@16 ffmpeg && brew services start postgresql@16
createdb holdup && createdb holdup_test
git clone <this repo> ~/Holdup && cd ~/Holdup && pnpm install
cp .env.example .env   # fill CREDENTIALS_KEY, APP_SECRET (openssl rand -base64 32), OWNER_EMAIL, DATABASE_URL=postgres://localhost/holdup
pnpm --filter @holdup/server exec tsx src/auth/cli.ts hash-password '<choose a password>'   # → OWNER_PASSWORD_HASH
pnpm --filter @holdup/web build
set -a; source .env; set +a; WORKER_ENABLED=1 pnpm --filter @holdup/server start            # http://localhost:8787
```
Without `SMTP_URL`, review emails are written to `storage/outbox/` (the health page shows "NOT delivered").

## Deploy always-on (docker-compose)
1. Linux host with Docker; DNS name pointing at it.
2. `cp .env.example .env`, fill everything; `PUBLIC_BASE_URL=https://<name>`.
3. `docker compose up -d --build`. Put Caddy in front: `caddy reverse-proxy --from <name> --to 127.0.0.1:8787` (automatic TLS).
4. Open `https://<name>` → sign in → Integrations → Connect YouTube / Facebook.
5. Backups: `backup` service writes `holdup-YYYY-MM-DD.sql.gz` daily (14 kept) to the `backups` volume. Copy them off-box. Restore: `gunzip -c f.sql.gz | psql $DATABASE_URL`.

## Connect platforms
- **YouTube** (BLOCKERS B-06): after Connect, the platform imports all channel uploads as `imported_existing` content, backfills daily analytics from each video's publish date, and starts daily collection.
- **Facebook** (B-08): Connect lists the Pages you manage; every Page you grant is added.
- Reconnect if an account shows `needs_reauth` (expired/revoked token).

## Connect Claude Code (MCP)
```bash
pnpm --filter @holdup/server exec tsx src/auth/cli.ts create-token claude-code production,read   # prints hu_… once
claude mcp add holdup -e HOLDUP_API_URL=https://<host> -e HOLDUP_API_TOKEN=hu_… -- npx tsx ~/Holdup/packages/mcp/src/index.ts
```
Then in the animation repo, Claude calls `start_production` before each video (add this to its PRODUCTION-PIPELINE.md stage 0).

## Bootstrap import from Windsor.ai (optional)
Export YouTube rows (date, video, title, views, engaged_views, minutes, avg duration/% viewed, likes, comments, shares, subs) to JSON, then:
`pnpm --filter @holdup/server exec tsx src/analytics/import-windsor.ts export.json --channel UC… --subscribers 30`.
Rows are tagged `windsor_import`. The trial covers only the last 30 days.

## Daily review flow (owner)
1. Email "[Hold Up] Review HU-XXXX-XXXX" arrives → watch the attachment or tap the preview link.
2. Reply with one line: `APPROVE HU-XXXX-XXXX` (or `… YOUTUBE ONLY`, `REJECT …`, `REVISE …: notes`, `HOLD …`) — or use the buttons on the page.
3. You get a confirmation email ("Done: APPROVE …" / "Please clarify …" / "Revision queued (not yet executed)").
4. "Published on youtube/facebook" email with the URL when live.
**Optional manual-publish mode:** if a platform is listed in Settings → `manual_publish_platforms`, approving sends you an "Upload manually" email (download link + exact title/description/hashtags) instead of calling the API; upload with the exact title and the platform links it within 6 h. Default: empty (YouTube and Facebook publish through their APIs).

## Emergency stop
Dashboard → Overview → **⏸ Emergency pause** (or `POST /api/system/pause {"paused":true}`). Uploads stop before starting; queued jobs wait without using retries. Resume with the same button.

## Health & failures
- Integrations & health page: config checks, scheduler heartbeat, job counts, dead-lettered jobs, adapter capabilities.
- Failed publication → owner email + "Retry" button (other platforms unaffected).
- Quota exhausted → jobs deferred 1 h, snapshots record `quota_exhausted` rows (visible gaps, not silent).
- Logs: JSON (pino) on stdout; tokens/cookies redacted.

## Configuration (dashboard → Settings, owner only)
`analytics_offsets_minutes` (default 1h,3h,5h,10h,12h,24h,36h,48h,72h,7d,14d,30d,60d,90d), `analytics_long_term_interval_days` (7),
`approval_ttl_hours` (72), `auto_rule_promotion` (disabled), `budgets`, `default_platforms`, `timezone`.
