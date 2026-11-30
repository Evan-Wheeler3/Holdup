import { randomInt } from "node:crypto";
import { db, many, maybeOne, one } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { metricAtAge } from "./metrics.js";
import { evaluate } from "./stats.js";

export interface ExperimentInput {
  research_question: string; hypothesis_code?: string; supporting_observations?: string;
  design: "randomized" | "quasi_experimental" | "observational";
  control_condition: string; experimental_condition: string; primary_variable: string; controlled_variables?: string[];
  target_platforms?: string[]; primary_metric: string; secondary_metrics?: string[];
  min_videos_per_arm?: number; comparison_age_hours?: number; planned_duration_days?: number;
}

export async function createExperiment(input: ExperimentInput, actor: string) {
  const dup = await maybeOne(db(), `SELECT code, status FROM experiments WHERE lower(primary_variable)=lower($1) AND lower(experimental_condition)=lower($2) AND status IN ('completed_not_supported','abandoned')`, [input.primary_variable, input.experimental_condition]);
  const h = input.hypothesis_code ? await maybeOne<{ id: string }>(db(), `SELECT id FROM hypotheses WHERE code=$1`, [input.hypothesis_code]) : undefined;
  const row = await one(db(),
    `INSERT INTO experiments (code, research_question, hypothesis_id, supporting_observations, design, control_condition, experimental_condition, primary_variable,
       controlled_variables, target_platforms, primary_metric, secondary_metrics, min_videos_per_arm, comparison_age_hours, planned_duration_days, created_by)
     VALUES ('EXP-' || lpad(nextval('experiment_code_seq')::text,3,'0'), $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
    [input.research_question, h?.id ?? null, input.supporting_observations ?? null, input.design, input.control_condition, input.experimental_condition, input.primary_variable,
      input.controlled_variables ?? [], input.target_platforms ?? ["youtube"], input.primary_metric, input.secondary_metrics ?? [], input.min_videos_per_arm ?? 5,
      input.comparison_age_hours ?? 168, input.planned_duration_days ?? 21, actor]);
  if (h) await db().query(`UPDATE hypotheses SET status='testing', updated_at=now() WHERE id=$1`, [h.id]);
  await audit(actor, "experiment.created", "experiment", row.id, { code: row.code });
  return { ...row, warning: dup ? `A similar experiment (${(dup as any).code}) already concluded ${(dup as any).status}. Check before repeating.` : undefined };
}

export async function setExperimentStatus(code: string, status: "active" | "abandoned", actor: string) {
  const row = await one(db(), `UPDATE experiments SET status=$2, started_at=CASE WHEN $2='active' THEN COALESCE(started_at, now()) ELSE started_at END,
    ended_at=CASE WHEN $2='abandoned' THEN now() ELSE ended_at END WHERE code=$1 RETURNING *`, [code, status]);
  await audit(actor, `experiment.${status}`, "experiment", row.id, {});
  return row;
}

/** Balanced randomization: the arm with fewer videos gets the next one; ties broken by a cryptographic coin flip. */
export async function assignContent(code: string, contentId: string, actor: string, manualArm?: "control" | "treatment") {
  const e = await one<any>(db(), `SELECT * FROM experiments WHERE code=$1`, [code]);
  if (e.status !== "active") throw Object.assign(new Error(`Experiment ${code} is ${e.status}`), { statusCode: 409 });
  const existing = await maybeOne(db(), `SELECT arm FROM experiment_assignments WHERE experiment_id=$1 AND content_id=$2`, [e.id, contentId]);
  if (existing) return { arm: (existing as any).arm, already: true };
  let arm = manualArm;
  if (!arm) {
    const counts = await many<{ arm: string; n: number }>(db(), `SELECT arm, count(*)::int n FROM experiment_assignments WHERE experiment_id=$1 GROUP BY arm`, [e.id]);
    const c = counts.find((x) => x.arm === "control")?.n ?? 0, t = counts.find((x) => x.arm === "treatment")?.n ?? 0;
    arm = c < t ? "control" : t < c ? "treatment" : randomInt(2) === 0 ? "control" : "treatment";
  }
  await db().query(`INSERT INTO experiment_assignments (experiment_id, content_id, arm, assigned_by) VALUES ($1,$2,$3,$4)`, [e.id, contentId, arm, manualArm ? "manual" : "random"]);
  await audit(actor, "experiment.assigned", "experiment", e.id, { contentId, arm, by: manualArm ? "manual" : "random" });
  return { arm, condition: arm === "treatment" ? e.experimental_condition : e.control_condition, already: false };
}

/** Evaluate at equal publication age. Increments the look counter (peeking guard). */
export async function evaluateExperiment(code: string, actor: string) {
  const e = await one<any>(db(), `UPDATE experiments SET looks_taken=looks_taken+1 WHERE code=$1 RETURNING *`, [code]);
  const rows = await many<{ arm: string; pub_id: string; platform: string }>(db(),
    `SELECT ea.arm, p.id pub_id, p.platform FROM experiment_assignments ea JOIN publications p ON p.content_id=ea.content_id
     WHERE ea.experiment_id=$1 AND p.platform = ANY($2) AND p.status IN ('published','imported')`, [e.id, e.target_platforms]);
  const values: Record<string, number[]> = { control: [], treatment: [] };
  const methods = new Set<string>();
  const pending: string[] = [];
  for (const r of rows) {
    const v = await metricAtAge(r.pub_id, e.primary_metric, e.comparison_age_hours);
    if (!v) { pending.push(r.pub_id); continue; }
    values[r.arm]!.push(v.value); methods.add(v.method);
  }
  const verdict = evaluate(values.control!, values.treatment!, { minPerArm: e.min_videos_per_arm, look: e.looks_taken });
  if (pending.length) verdict.reasons.push(`${pending.length} publication(s) not yet at ${e.comparison_age_hours} h or missing data — excluded.`);
  if (e.design !== "randomized") verdict.reasons.push(`Design is ${e.design}: results are associations, not causal estimates.`);
  if (new Set(rows.map((r) => r.platform)).size > 1) verdict.reasons.push("Multiple platforms pooled — metric definitions differ; prefer one platform per experiment.");
  const results = { evaluated_at: new Date().toISOString(), look: e.looks_taken, metric: e.primary_metric, age_hours: e.comparison_age_hours, methods: [...methods], ...verdict };
  await db().query(`UPDATE experiments SET results=$2 WHERE id=$1`, [e.id, results]);
  await audit(actor, "experiment.evaluated", "experiment", e.id, { verdict: verdict.verdict, look: e.looks_taken });
  return results;
}

export async function recordExperimentResult(code: string, status: string, conclusion: string, recommended: string | undefined, actor: string) {
  const e = await one<any>(db(), `SELECT * FROM experiments WHERE code=$1`, [code]);
  if (["completed_supported", "completed_not_supported"].includes(status)) {
    const v = e.results?.verdict;
    const expected = status === "completed_supported" ? "supported" : "not_supported";
    if (v !== expected) throw Object.assign(new Error(`Cannot record ${status}: latest evaluation verdict is '${v ?? "none"}'. Record 'inconclusive' or gather more evidence.`), { statusCode: 409 });
  }
  const confidence = e.design === "randomized" && e.results?.stats?.n_control >= 10 ? "medium" : "low";
  const row = await one(db(), `UPDATE experiments SET status=$2, conclusion=$3, recommended_action=$4, confidence=$5, ended_at=now() WHERE id=$1 RETURNING *`, [e.id, status, conclusion, recommended ?? null, confidence]);
  if (e.hypothesis_id) {
    const hs = status === "completed_supported" ? "supported" : status === "completed_not_supported" ? "rejected" : status === "inconclusive" ? "inconclusive" : "open";
    await db().query(`UPDATE hypotheses SET status=$2, confidence=$3, updated_at=now() WHERE id=$1`, [e.hypothesis_id, hs, confidence]);
  }
  await audit(actor, "experiment.result", "experiment", e.id, { status, conclusion });
  return row;
}

export async function activeExperiments(platform?: string) {
  return many(db(), `SELECT e.code, e.research_question, e.primary_variable, e.control_condition, e.experimental_condition, e.design, e.primary_metric, e.target_platforms,
      e.min_videos_per_arm, e.comparison_age_hours,
      (SELECT count(*)::int FROM experiment_assignments a WHERE a.experiment_id=e.id AND a.arm='control') n_control,
      (SELECT count(*)::int FROM experiment_assignments a WHERE a.experiment_id=e.id AND a.arm='treatment') n_treatment
    FROM experiments e WHERE e.status='active' AND ($1::text IS NULL OR $1 = ANY(e.target_platforms)) ORDER BY e.created_at`, [platform ?? null]);
}

export async function createHypothesis(statement: string, rationale: string | undefined, observationIds: string[], findingIds: string[], actor: string) {
  const row = await one(db(), `INSERT INTO hypotheses (code, statement, rationale, observation_ids, finding_ids, created_by)
    VALUES ('H-' || lpad(nextval('hypothesis_code_seq')::text,3,'0'), $1,$2,$3,$4,$5) RETURNING *`, [statement, rationale ?? null, observationIds, findingIds, actor]);
  await audit(actor, "hypothesis.created", "hypothesis", row.id, { code: row.code });
  return row;
}
