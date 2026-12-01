# Operations

## Run on your Mac (recommended start — no server needed)
1. `brew install postgresql@16 ffmpeg node pnpm`
2. Clone this repo, `cp .env.example .env`, and set at least: `DATABASE_URL=postgres://localhost/holdup`,
   `PUBLIC_BASE_URL=http://localhost:8787`, `CREDENTIALS_KEY` and `APP_SECRET` (`openssl rand -base64 32`),
   `OWNER_PASSWORD_HASH`, `OWNER_EMAIL`, the Google client ID/secret (BLOCKERS B-06), mail settings (B-05), `WORKER_ENABLED=1`.
3. `bash ops/mac/install.sh` → runs in the background, starts at login, restarts if it crashes. Dashboard: http://localhost:8787.
4. Google OAuth redirect URI for this setup: `http://localhost:8787/api/oauth/callback/youtube` (localhost redirects are allowed for web clients).

How it behaves on a Mac:
- Review emails carry the video itself (or a phone-sized preview copy when the full render is over the email limit); you approve by **replying** from your phone. Review *links* are left out because your phone can't reach `localhost`.
- While the Mac sleeps, nothing runs; on wake, missed work runs once: reply approvals are processed, due publishing happens, and late analytics snapshots are recorded with the `delayed` flag (never back-filled with invented values).
- To keep the 1 h / 3 h snapshots on time, set *Prevent automatic sleeping when the display is off* while on the power adapter.

## Run locally (manual)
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

## Daily learning loop (Mac)
Every morning at 07:30 `ops/mac/learning-loop.sh` updates `claude-animated-shorts/videos/LEARNING-LOG.md` on `main`:
1. `apps/server/src/learning/log-report.ts` generates the data table from the database (no AI-written numbers).
2. If the data changed, `claude -p` (Opus, `ops/mac/learning-prompt.md`) revises observations, hypotheses, experiments,
   "Guidance for the next video" and "Proposed rule changes"; new observations/proposals are also sent to the platform.
3. Guards in the script: only `videos/LEARNING-LOG.md` may change and the generated table must be untouched, else the run
   is discarded. Rule files are never edited (owner approves proposals).
Works in a private detached checkout (`~/HoldUp/learning-worktree`), never the owner's working copy.
Install: `bash ops/mac/install-learning.sh`. Try: `bash ops/mac/learning-loop.sh --dry-run --force` (read-only; result in
`~/Library/Application Support/HoldUp/`). Log: `~/Library/Logs/holdup-learning.log`. Model: `LEARNING_MODEL` (default opus).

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
