# Learning methodology

The platform does not retrain a model. It keeps an evidence base (snapshots, retention, production timelines,
experiments, research findings) and turns it into a versioned production playbook that Claude retrieves before
every video. **It has not yet improved anything** — there is no post-platform performance data yet. This page
describes how claims of improvement will be earned.

## Principles
1. Observations ≠ hypotheses ≠ conclusions. Each is a separate record type.
2. Compare videos at **equal publication age** (`learning/metrics.ts metricAtAge`): a snapshot within 0.85–1.25× of the target age, else the sum of the platform's daily rows for the first N calendar days. Never extrapolate a video that is younger than the comparison age.
3. Never combine platforms in one comparison (different metric definitions; `metric_definitions.comparable_group`).
4. Rank-based statistics on log-scaled values so one viral video cannot dominate (Mann–Whitney U, Hodges–Lehmann shift). Values > 5× the median are flagged as outliers.
5. Minimum evidence per arm (default 5, configurable ≥3) before any verdict; otherwise `insufficient_evidence`.
6. **Peeking guard:** every evaluation increments `looks_taken`; α = 0.05 / looks. Repeatedly checking makes a "win" harder, not easier.
7. A `completed_supported` / `completed_not_supported` result can only be recorded if the latest evaluation agrees. Non-randomized designs are labelled quasi-experimental/observational and capped at "low" confidence.
8. One variable per experiment; controlled variables listed. No near-duplicate videos to manufacture split tests.
9. Similar concluded experiments are surfaced when a new one is proposed (`createExperiment` warning; `get_historical_findings`).
10. External best practices inform hypotheses; Hold Up's own data decides rules.

## Cycle → implementation
| Step | Where |
|---|---|
| Collect | snapshots at offsets, daily sweep, retention (`analytics/collector.ts`) |
| Normalize | normalized metric keys, ms→s, `metric_definitions` |
| Out/under-performers | `patternReport` (≥2× / ≤0.5× median at equal age) |
| Extract characteristics | `content` columns + `attributes`, timeline events, assets |
| Compare / patterns | `patternReport` groups (category, topic, hook type, narration, animation, duration, publish time, playbook version, origin); n<5 flagged |
| Hypotheses | `record_hypothesis` |
| Research | `knowledge_findings` with source tiers and review dates |
| Design experiments | `propose_experiment` (owner activates) |
| Produce | `assign_to_experiment` (balanced randomization) |
| Evaluate | `evaluate_experiment` (guards above) |
| Validate/reject | `record_experiment_result` → hypothesis status |
| Update rules | `propose_rule_change` → owner approves → new rule version + playbook version |
| Monitor | `content.playbook_version` lets any metric be split by rule version; rollback re-issues an old version |

## Retention diagnostics
`diagnostics/retention.ts`: retention points are mapped to seconds via the video's duration. Detected:
hook retention at 3 s, early abandonment (> 35 points lost in 3 s), significant drops (1-s loss > max(3 points,
3× the video's median per-second loss)), plateaus (≥ 3 s with < 1 point change), rewatch (ratio > 1 or rises),
end retention. Each finding gets the narration window, current shot (duration), nearby events (cuts, camera,
audio) and frames within ±1.5 s, plus **candidate factors** (e.g. "shot held > 4.5 s", "slow narration") —
explicitly not causes. YouTube's 100-bucket curve → confidence "medium" at most; coarser data → "low"; Facebook
(no curve ingested) → diagnostics unavailable, said so.

## Known confounders (always reported with comparisons)
Topic popularity, seed-audience distribution, geography, video age beyond the comparison point, platform changes
(e.g. YouTube's Mar 2025 view-count change: `views` now counts every start/replay; use `engaged_views` for
monetization and historical comparability), publishing cadence, and small samples.

## Rule promotion
Initially every material change needs owner approval. `auto_rule_promotion` (default disabled) may later allow
promoting `performance` rules only, after ≥2 supporting experiments at high confidence. Brand and safety rules are
locked and never auto-modified.
