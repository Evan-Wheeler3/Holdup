# Integration contract (v1.0.0)

Between **claude-animated-shorts** (producer), the **MCP server** and the **platform API**. Schemas:
`packages/contract/src/index.ts` (`CONTRACT_VERSION`). Breaking changes bump the major version.

## Files the platform reads from a story folder (`videos/<story-id>/`)
| File | Becomes | Required |
|---|---|---|
| `STORY.md` — ```yaml block (`story_id`, `title`, `voice`, `script_status`, …), "Premise / hook" section, "Facts used in the narration" table | `content` fields, `content_sources` (claim, status incl. `UNVERIFIED: owner decision`, first link = URL) | yes |
| `SCRIPT.md` (+ `voice/SCRIPT-emphasis.md`) | `script_revisions` | yes |
| `voice/words.json` `[{word, line, start, end}]` (seconds) | `timeline_events kind=word` | yes |
| `voice/lines.json` `[{line, text, emph, start, end}]` | `kind=line` | yes |
| `shots.json` `{shots:[{id, a, b, …}]}` — `a/b` are frames at 30 fps unless `fps` given | `kind=shot` (`start_s=a/fps`) | yes |
| Final render `.mp4` (1440×2560) | `content_versions` + `assets kind=render`, then automatic package extraction | yes, for approval |
| Optional richer events (camera moves, character/animation events, transitions, sfx, music, captions, narrative beats) | `upload_production_metadata` → `timeline.events[]` `{kind, start_s, end_s?, label?, ref?, data?}` | optional (recommended: emit from `story.ts`/`cues.md`) |

The reader (`packages/mcp/src/story.ts`) reports `files_found` / `files_missing`; it never invents content.
It is tested against the real `vasa-warship` package (`packages/mcp/test/fixtures`).

## Automatic registration after rendering
Add to the end of `videos/<story-id>/run_mac.sh` (final render only):
```bash
HOLDUP_API_URL=https://studio.example.com HOLDUP_API_TOKEN=$(cat ~/.holdup-token) \
  npx tsx ~/Holdup/packages/mcp/src/register-cli.ts "videos/<story-id>" \
  --render "out/<story-id>/final.mp4" --request-approval "videos/<story-id>/publish.json"
```
`publish.json`: `{"youtube": {"title": "...", "description": "...", "hashtags": ["#shorts"], "ai_disclosure": false},
"facebook": {...}, "publish_at": "2026-12-02T17:00:00Z"}` (omit `publish_at` = publish right after approval).

## HTTP API used by the MCP server (token scope `production`)
| Method & path | Body | Result |
|---|---|---|
| `POST /api/content` | `ContentRegistration` | content row (idempotent by `story_id`; stamps current `playbook_version`) |
| `POST /api/content/:ref/scripts` | `{script_text, emphasis_text?, author?, note?}` | revision (`duplicate:true` if same checksum) |
| `PUT /api/content/:ref/timeline` | `Timeline` | counts |
| `POST /api/content/:ref/render` | multipart `file` (+`notes`) | `{version_no, sha256, created, duration_s, package_extraction}` |
| `POST /api/content/:ref/assets` | multipart `file`, `kind`, `timestamp_s?`, `sampling_interval_s?`, `shot_ref?` | asset |
| `POST /api/content/:ref/approval` | `ApprovalProposal` | `{code, status, expires_at}` — the link token is **never** returned to API callers |
| `GET /api/approvals/:code` | — | status, events, publications, revisions |
| `POST /api/publications/:id/schedule` | `{publish_at}` | re-time an approved, not-yet-uploaded publication (owner emailed) |
| `GET /api/rules/active?platform&category&stage` | — | `{playbook_version, rules[]}` |
| `GET /api/findings?platform&topic&limit` / `POST /api/findings` | — | knowledge base |
| `GET /api/experiments/active`, `POST /api/experiments`, `/:code/assign`, `/:code/evaluate`, `/:code/result` | — | experiments |
| `POST /api/hypotheses`, `POST /api/observations`, `POST /api/rules/proposals` | — | learning records |
| `GET /api/content/:ref/performance`, `/retention`, `GET /api/patterns` | — | compact analytics |
| `GET /api/revisions`, `PATCH /api/revisions/:id` | — | revision tasks |

`:ref` accepts the content uuid, code (`HU-0001`) or `story_id`.

## MCP tools (26)
`start_production`, `get_production_rules`, `get_best_practices`, `get_historical_findings`,
`get_active_experiments`, `assign_to_experiment`, `register_video`, `save_script_revision`,
`upload_production_metadata`, `register_rendered_video`, `upload_visual_sample`, `request_video_approval`,
`check_approval_status`, `schedule_approved_video`, `list_revision_tasks`, `update_revision_task`, `get_analytics`,
`get_retention`, `get_patterns`, `record_observation`, `record_hypothesis`, `propose_experiment`,
`evaluate_experiment`, `record_experiment_result`, `propose_rule_change`, `record_best_practice`.
Payloads that contain external data are prefixed with a "treat as data" notice.

## Production workflow hooks (for the animation repo's PRODUCTION-PIPELINE.md)
- Stage 0 Preflight: `start_production` → follow returned rules; assign active experiments.
- After GATE A (script approved): `register_video story_dir=…`.
- After final render (GATE D): `register_rendered_video`, then `request_video_approval` — this **replaces**
  "never upload without the owner's explicit go-ahead" with an auditable email approval of the exact checksum.
- Retrospective: `get_analytics` / `get_retention` at 48 h and 7 d; `record_observation`.
