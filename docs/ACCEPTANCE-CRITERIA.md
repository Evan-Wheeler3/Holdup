# Acceptance criteria

The brief's "definition of success" (§21), each with a concrete, checkable test. ✅ verified · 🟡 verified with mocks/fakes only · ⬜ not yet.

| # | Criterion | How it is verified | Status |
|---|---|---|---|
| 1 | Produce an animated video with Claude Code | Existing pipeline (animation repo) | ✅ (pre-existing) |
| 2 | Script, shots, frames and render registered automatically | `register_video story_dir=…` + `register_rendered_video` (or `register-cli.ts` from `run_mac.sh`) creates content, script rev, 211 words / 21 lines / 35 shots for Vasa, version + checksum, then the package job extracts frames/samples/clips/sheet | 🟡 live run against local server with the real Vasa files + a synthetic render; real final render not yet available |
| 3 | Receive the completed video by email | Review email with attachment (≤18 MB) or link, metadata, ID, instructions | 🟡 composed + written to dev outbox; needs SMTP (B-05) |
| 4 | Review on phone | `/review/:code` mobile page, Range-streamed video, buttons | 🟡 tested via HTTP; not yet opened on a phone |
| 5 | Reply with approval or revision | IMAP poll → authenticated parser → decision; confirmation email | 🟡 `processInbound` tested with real header formats; IMAP not connected (B-05) |
| 6 | Approved video published to YouTube and Facebook automatically | Orchestrator → adapters | 🟡 tested with fakes; **YouTube public upload blocked until API audit (B-03)** → manual-publish mode with auto-link; Facebook needs Meta app (B-08) |
| 7 | See performance in a central dashboard | Overview / Videos / Video pages | 🟡 renders; no live data until OAuth (B-06) |
| 8 | Analytics collected automatically | Snapshot jobs at 14 offsets, daily sweep, discovery | 🟡 tested with mock adapter |
| 9 | Compare retention against the production timeline | Video page: retention chart ↔ player ↔ transcript ↔ shots ↔ frames; findings with context | 🟡 detection tested on synthetic curves |
| 10 | Evidence-based improvement recommendations | Pattern report + diagnostics + hypotheses | ⬜ needs real data (≥5 comparable videos per group) |
| 11 | Track experiments across videos | Experiments with randomized assignment and guarded evaluation | 🟡 tested |
| 12 | Validated findings incorporated into production rules | Proposal → owner approval → new rule version → `start_production` returns it | 🟡 tested; no validated finding exists yet |

## Release gates
- **Phase 1 accepted** when: YouTube connected via OAuth on the always-on host; existing videos imported; dashboard shows real daily data; snapshot/daily jobs running for 48 h without dead jobs.
- **Phase 2 accepted** when: one real video goes render → email → reply APPROVE → published (YouTube via manual mode or API after audit; Facebook via API) → auto-linked → snapshots collected at 1 h and 3 h.
