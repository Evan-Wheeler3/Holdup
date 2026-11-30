import { RuleChangeProposalInput } from "@holdup/contract";
import type { z } from "zod";
import { db, many, maybeOne, one, tx, type Queryable } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { getSetting } from "../lib/settings.js";

export interface RuleView {
  id: string; category: string; title: string; status: string; locked: boolean; version: number;
  description: string; platforms: string[]; content_categories: string[]; production_stages: string[];
  confidence: string; evidence: unknown; related_experiments: string[]; validated_at: string | null; approved_at: string | null;
}

const RULE_SELECT = `SELECT r.id, r.category, r.title, r.status, r.locked, v.version, v.description, v.platforms, v.content_categories, v.production_stages,
  v.confidence, v.evidence, v.related_experiments, v.validated_at, v.approved_at
  FROM production_rules r JOIN production_rule_versions v ON v.rule_id=r.id AND v.version=r.current_version`;

/**
 * Targeted retrieval: only rules in force (active/validated/experimental) that apply to the platform, category
 * and stage asked for. Keeps Claude's context small.
 */
export async function activeRules(f: { platform?: string; category?: string; stage?: string } = {}): Promise<{ playbook_version: number; rules: RuleView[] }> {
  const rules = await many<RuleView>(db(), `${RULE_SELECT}
    WHERE r.status IN ('active','validated','experimental')
      AND ($1::text IS NULL OR 'all' = ANY(v.platforms) OR $1 = ANY(v.platforms))
      AND ($2::text IS NULL OR 'all' = ANY(v.content_categories) OR $2 = ANY(v.content_categories))
      AND ($3::text IS NULL OR 'all' = ANY(v.production_stages) OR $3 = ANY(v.production_stages))
    ORDER BY CASE r.category WHEN 'safety_compliance' THEN 0 WHEN 'brand' THEN 1 WHEN 'performance' THEN 2 WHEN 'creative_preference' THEN 3 ELSE 4 END, r.id`,
    [f.platform ?? null, f.category ?? null, f.stage ?? null]);
  const pb = await one<{ v: number }>(db(), `SELECT max(version_no) v FROM playbook_versions`);
  return { playbook_version: pb.v, rules };
}

export async function ruleHistory(ruleId: string) {
  return many(db(), `SELECT * FROM production_rule_versions WHERE rule_id=$1 ORDER BY version`, [ruleId]);
}

export async function allRules() {
  return many(db(), `${RULE_SELECT} ORDER BY r.category, r.id`);
}

/** Anyone (incl. the learning engine) may PROPOSE. Locked brand/safety rules cannot be changed by proposals at all. */
export async function proposeRuleChange(input: z.input<typeof RuleChangeProposalInput>, actor: string) {
  const p = RuleChangeProposalInput.parse(input);
  if (p.rule_id) {
    const r = await maybeOne<{ locked: boolean; category: string }>(db(), `SELECT locked, category FROM production_rules WHERE id=$1`, [p.rule_id]);
    if (!r) throw Object.assign(new Error(`Unknown rule ${p.rule_id}`), { statusCode: 404 });
    if (r.locked && actor !== "owner") throw Object.assign(new Error(`${p.rule_id} is a locked ${r.category} rule; only the owner can change it directly.`), { statusCode: 403 });
  }
  const material = !p.rule_id || p.category !== "experimental";
  const row = await one(db(), `INSERT INTO rule_change_proposals (rule_id, proposed, rationale, evidence, material, proposed_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [p.rule_id ?? null, p, p.rationale, JSON.stringify(p.evidence), material, actor]);
  await audit(actor, "rule.proposed", "rule_change_proposal", row.id, { rule_id: p.rule_id });
  return row;
}

async function newPlaybookVersion(q: Queryable, note: string, by: string) {
  const next = await one<{ n: number }>(q, `SELECT COALESCE(max(version_no),0)+1 n FROM playbook_versions`);
  await q.query(`INSERT INTO playbook_versions (version_no, rule_refs, notes, created_by)
    SELECT $1, jsonb_agg(jsonb_build_object('rule_id', id, 'version', current_version) ORDER BY id), $2, $3 FROM production_rules WHERE status IN ('active','validated','experimental')`, [next.n, note, by]);
  return next.n;
}

/** Owner decision on a proposal. Approval creates a new rule version and a new playbook snapshot. */
export async function decideProposal(id: string, approve: boolean, actor: string, note?: string) {
  return tx(async (q) => {
    const p = await one<any>(q, `SELECT * FROM rule_change_proposals WHERE id=$1 FOR UPDATE`, [id]);
    if (p.status !== "pending") throw Object.assign(new Error(`Proposal is ${p.status}`), { statusCode: 409 });
    if (!approve) {
      await q.query(`UPDATE rule_change_proposals SET status='rejected', decided_at=now(), decided_by=$2, decision_note=$3 WHERE id=$1`, [id, actor, note ?? null]);
      await audit(actor, "rule.proposal_rejected", "rule_change_proposal", id, {}, q);
      return { status: "rejected" };
    }
    const d = p.proposed;
    let ruleId: string = p.rule_id;
    let version = 1;
    if (!ruleId) {
      const cat = d.category ?? "experimental";
      const prefix = cat === "performance" ? "R-PERF" : cat === "experimental" ? "R-EXP" : "R-CREA";
      const n = await one<{ n: number }>(q, `SELECT count(*)::int + 1 n FROM production_rules WHERE id LIKE $1`, [`${prefix}-%`]);
      ruleId = `${prefix}-${String(n.n).padStart(3, "0")}`;
      await q.query(`INSERT INTO production_rules (id, category, title, status, current_version) VALUES ($1,$2,$3,$4,1)`, [ruleId, cat, d.title ?? d.description.slice(0, 80), cat === "experimental" ? "experimental" : "active"]);
    } else {
      const cur = await one<{ current_version: number }>(q, `SELECT current_version FROM production_rules WHERE id=$1 FOR UPDATE`, [ruleId]);
      version = cur.current_version + 1;
    }
    const prev = version > 1 ? await one<any>(q, `SELECT * FROM production_rule_versions WHERE rule_id=$1 AND version=$2`, [ruleId, version - 1]) : null;
    const status = d.category === "experimental" ? "experimental" : (prev?.status ?? "active");
    await q.query(`INSERT INTO production_rule_versions (rule_id, version, description, platforms, content_categories, production_stages, evidence, related_experiments, confidence, status, change_reason, proposed_by, approved_by, approved_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())`,
      [ruleId, version, d.description, d.platforms ?? prev?.platforms ?? ["all"], d.content_categories ?? prev?.content_categories ?? ["all"], d.production_stages ?? prev?.production_stages ?? ["all"],
        JSON.stringify(d.evidence ?? []), d.related_experiments ?? [], (d.evidence ?? []).length ? "medium" : "low", status, p.rationale, p.proposed_by, actor]);
    await q.query(`UPDATE production_rules SET current_version=$2, status=$3 WHERE id=$1`, [ruleId, version, status]);
    await q.query(`UPDATE rule_change_proposals SET status='approved', decided_at=now(), decided_by=$2, decision_note=$3, rule_id=$4 WHERE id=$1`, [id, actor, note ?? null, ruleId]);
    const pb = await newPlaybookVersion(q, `Approved proposal ${id.slice(0, 8)} → ${ruleId} v${version}`, actor);
    await audit(actor, "rule.version_created", "production_rule", ruleId, { version, playbook: pb }, q);
    return { status: "approved", rule_id: ruleId, version, playbook_version: pb };
  });
}

/** Roll a rule back to an earlier version by re-issuing it as a new version (history is never rewritten). */
export async function rollbackRule(ruleId: string, toVersion: number, actor: string, reason: string) {
  return tx(async (q) => {
    const target = await one<any>(q, `SELECT * FROM production_rule_versions WHERE rule_id=$1 AND version=$2`, [ruleId, toVersion]);
    const cur = await one<{ current_version: number }>(q, `SELECT current_version FROM production_rules WHERE id=$1 FOR UPDATE`, [ruleId]);
    const v = cur.current_version + 1;
    await q.query(`INSERT INTO production_rule_versions (rule_id, version, description, platforms, content_categories, production_stages, evidence, related_experiments, confidence, status, change_reason, proposed_by, approved_by, approved_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12, now())`,
      [ruleId, v, target.description, target.platforms, target.content_categories, target.production_stages, JSON.stringify(target.evidence), target.related_experiments, target.confidence, target.status, `Rollback to v${toVersion}: ${reason}`, actor]);
    await q.query(`UPDATE production_rules SET current_version=$2, status=$3 WHERE id=$1`, [ruleId, v, target.status]);
    const pb = await newPlaybookVersion(q, `Rollback ${ruleId} to v${toVersion}`, actor);
    await audit(actor, "rule.rollback", "production_rule", ruleId, { to: toVersion, new_version: v, playbook: pb }, q);
    return { rule_id: ruleId, version: v, playbook_version: pb };
  });
}

/** Status-only change (deprecate / reject / promote). Locked rules can only be changed by the owner. */
export async function setRuleStatus(ruleId: string, status: "validated" | "active" | "deprecated" | "rejected" | "experimental", actor: string) {
  const r = await one<{ locked: boolean; category: string }>(db(), `SELECT locked, category FROM production_rules WHERE id=$1`, [ruleId]);
  if (r.locked && actor !== "owner") throw Object.assign(new Error("Locked rule"), { statusCode: 403 });
  if (actor !== "owner") {
    // Automatic promotion only for performance rules, only when enabled, never for brand/safety.
    const auto = await getSetting<{ enabled: boolean }>("auto_rule_promotion", { enabled: false });
    if (!auto.enabled || r.category !== "performance") throw Object.assign(new Error("Automatic rule promotion is disabled or not allowed for this rule category"), { statusCode: 403 });
  }
  await db().query(`UPDATE production_rules SET status=$2 WHERE id=$1`, [ruleId, status]);
  await db().query(`UPDATE production_rule_versions SET status=$2, validated_at=CASE WHEN $2='validated' THEN now() ELSE validated_at END WHERE rule_id=$1 AND version=(SELECT current_version FROM production_rules WHERE id=$1)`, [ruleId, status]);
  const pb = await newPlaybookVersion(db(), `${ruleId} → ${status}`, actor);
  await audit(actor, "rule.status", "production_rule", ruleId, { status, playbook: pb });
  return { rule_id: ruleId, status, playbook_version: pb };
}

export async function relevantFindings(f: { platform?: string; topic?: string; limit?: number }) {
  return many(db(), `SELECT id, kind, topic, platforms, claim, source_title, source_url, source_tier, published_at, retrieved_at, confidence, limitations, review_by, verification,
      (review_by IS NOT NULL AND review_by < current_date) AS needs_review
    FROM knowledge_findings WHERE status='current'
      AND ($1::text IS NULL OR 'all' = ANY(platforms) OR $1 = ANY(platforms))
      AND ($2::text IS NULL OR topic=$2)
    ORDER BY source_tier, retrieved_at DESC LIMIT $3`, [f.platform ?? null, f.topic ?? null, f.limit ?? 15]);
}
