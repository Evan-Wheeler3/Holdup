# Testing

## Run
```bash
# Postgres reachable at TEST_DATABASE_URL (default postgres://postgres@localhost:5432/holdup_test).
# The suite DROPs and recreates the public schema — it refuses any database whose name doesn't end in _test.
pnpm --filter @holdup/server test     # 11 files, 75 tests (2026-11-30)
pnpm --filter @holdup/mcp test        # story reader against real Vasa files
pnpm -r typecheck && pnpm --filter @holdup/web build
```
ffmpeg/ffprobe must be on PATH (synthetic test videos are generated with `lavfi`).

## What is covered
| File | Covers |
|---|---|
| `parser.test.ts` | Reply grammar, quoted-history stripping, ambiguity → clarification, sender authentication (DMARC, aligned DKIM, spoofed authserv) |
| `stats.test.ts` | Normal CDF, Mann–Whitney, Hodges–Lehmann, min-n guard, viral-outlier robustness, peeking guard |
| `retention.test.ts` | Drop, early abandonment, rewatch detection; confidence by granularity |
| `scheduler.test.ts` | Time buckets, daily catch-up, offset labels, backoff |
| `queue.test.ts` | Idempotent enqueue, SKIP LOCKED concurrency, retry→dead, permanent errors, retry-later, lease recovery, timeouts |
| `approval-flow.test.ts` | Email content, APPROVE / ONLY / HOLD→APPROVE, replay, non-owner, failed auth, ambiguous, expiry, supersede on re-render, REVISE receipt ≠ execution, platform-not-proposed, no-render guard |
| `publishing.test.ts` | Publish→status→snapshots scheduled, no double upload, partial failure + independent retry, transient errors, global pause, checksum tamper, unapproved refusal, snapshot append/unchanged/delayed/quota rows, manual-publish mode + discovery linking |
| `package.test.ts` | Script dedupe, frames per shot, spaced motion samples with intervals, clips, scene changes, contact sheet, idempotent re-run, timeline/render mismatch warning |
| `adapters.test.ts` | Capability declarations; YouTube resumable upload incl. scheduling/AI-disclosure fields, resume from offset, analytics + retention parsing, quota classification, counters; Facebook start/rupload/finish scheduled, insights normalization |
| `learning.test.ts` | Targeted rules by stage, locked rules, auto-promotion off, proposal→version→playbook, rollback; experiment randomization balance, insufficient evidence, result guard |
| `api.test.ts` | 401/403 by scope, owner login/session forgery, review GET-doesn't-decide / POST decides / wrong token, multipart render upload |
| `mcp/test/story.test.ts` | Real Vasa STORY/SCRIPT/words/lines/shots parsed into the contract; fact table incl. owner-decision flags |

## Manual / live checks performed (2026-11-30)
- Live stdio MCP session against a running server + worker: 26 tools listed; `start_production`, `register_video` (real Vasa files: 211 words, 21 lines, 35 shots), `register_rendered_video`, `request_video_approval`, `check_approval_status` (created → notified), `get_analytics`. Found and fixed a crash when the shot list is longer than the render.
- Dashboard pages load against the dev server (see CHANGELOG for screenshots).

## Not tested (and why)
- Real YouTube/Meta API calls — no OAuth apps/credentials yet (B-06, B-08); Meta hosts blocked in the build environment (B-01).
- Real SMTP/IMAP delivery (B-05).
- Load/long-running behaviour of the worker over days.
