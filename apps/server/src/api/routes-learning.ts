import { ExperimentResultInput, HypothesisInput } from "@holdup/contract";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { db, many, one } from "../db/pool.js";
import { activeExperiments, assignContent, createExperiment, createHypothesis, evaluateExperiment, recordExperimentResult, setExperimentStatus } from "../learning/experiments.js";
import { patternReport } from "../learning/patterns.js";
import { activeRules, allRules, decideProposal, proposeRuleChange, relevantFindings, rollbackRule, ruleHistory, setRuleStatus } from "../learning/rules.js";
import { getContent } from "../content/service.js";
import { need } from "./app.js";

const actorOf = (req: FastifyRequest) => req.principal?.name ?? "unknown";

export async function registerLearningRoutes(app: FastifyInstance) {
  const prod = { preHandler: need("production") };
  const read = { preHandler: need("read") };
  const owner = { preHandler: need("owner") };

  app.get("/api/rules/active", prod, async (req) => {
    const q = req.query as any;
    return activeRules({ platform: q.platform, category: q.category, stage: q.stage });
  });
  app.get("/api/rules", read, async () => ({ rules: await allRules(), proposals: await many(db(), `SELECT * FROM rule_change_proposals ORDER BY created_at DESC LIMIT 100`), playbooks: await many(db(), `SELECT version_no, notes, created_at, created_by FROM playbook_versions ORDER BY version_no DESC`) }));
  app.get("/api/rules/:id/history", read, async (req) => ruleHistory((req.params as any).id));
  app.post("/api/rules/proposals", prod, async (req) => proposeRuleChange(req.body as any, actorOf(req)));
  app.post("/api/rules/proposals/:id/decide", owner, async (req) => {
    const b = z.object({ approve: z.boolean(), note: z.string().optional() }).parse(req.body);
    return decideProposal((req.params as any).id, b.approve, "owner", b.note);
  });
  app.post("/api/rules/:id/rollback", owner, async (req) => {
    const b = z.object({ to_version: z.number().int().positive(), reason: z.string().min(3) }).parse(req.body);
    return rollbackRule((req.params as any).id, b.to_version, "owner", b.reason);
  });
  app.post("/api/rules/:id/status", owner, async (req) => {
    const b = z.object({ status: z.enum(["validated", "active", "deprecated", "rejected", "experimental"]) }).parse(req.body);
    return setRuleStatus((req.params as any).id, b.status, "owner");
  });

  app.get("/api/findings", prod, async (req) => {
    const q = req.query as any;
    return relevantFindings({ platform: q.platform, topic: q.topic, limit: q.limit ? Number(q.limit) : undefined });
  });
  app.post("/api/findings", prod, async (req) => {
    const b = z.object({
      kind: z.enum(["platform_requirement", "platform_policy", "recommendation", "research", "creator_report", "anecdote"]), topic: z.string(), platforms: z.array(z.string()).default(["all"]),
      claim: z.string().min(10), evidence: z.string().optional(), source_title: z.string(), source_url: z.string().url(), source_tier: z.number().int().min(1).max(5),
      published_at: z.string().optional(), retrieved_at: z.string(), confidence: z.enum(["low", "medium", "high"]), limitations: z.string().optional(), review_by: z.string().optional(),
      verification: z.enum(["primary_page_read", "search_excerpt_only", "owner_supplied"]),
    }).parse(req.body);
    return one(db(), `INSERT INTO knowledge_findings (kind, topic, platforms, claim, evidence, source_title, source_url, source_tier, published_at, retrieved_at, confidence, limitations, review_by, verification)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (source_url, claim) DO UPDATE SET retrieved_at=EXCLUDED.retrieved_at, confidence=EXCLUDED.confidence RETURNING *`,
      [b.kind, b.topic, b.platforms, b.claim, b.evidence ?? null, b.source_title, b.source_url, b.source_tier, b.published_at ?? null, b.retrieved_at, b.confidence, b.limitations ?? null, b.review_by ?? null, b.verification]);
  });

  app.get("/api/observations", read, async () => many(db(), `SELECT * FROM observations ORDER BY created_at DESC LIMIT 200`));
  app.post("/api/observations", prod, async (req) => {
    const b = z.object({ kind: z.string(), description: z.string().min(10), content_refs: z.array(z.string()).default([]), evidence: z.record(z.unknown()).default({}) }).parse(req.body);
    const ids = [];
    for (const r of b.content_refs) ids.push((await getContent(r)).id);
    return one(db(), `INSERT INTO observations (kind, description, content_ids, evidence, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [b.kind, b.description, ids, b.evidence, actorOf(req)]);
  });
  app.get("/api/hypotheses", read, async () => many(db(), `SELECT * FROM hypotheses ORDER BY created_at DESC`));
  app.post("/api/hypotheses", prod, async (req) => {
    const b = HypothesisInput.parse(req.body);
    return createHypothesis(b.statement, b.rationale, b.observation_ids ?? [], b.finding_ids ?? [], actorOf(req));
  });

  app.get("/api/experiments", read, async () => many(db(), `SELECT e.*, (SELECT json_agg(json_build_object('content', c.code, 'arm', a.arm, 'by', a.assigned_by)) FROM experiment_assignments a JOIN content c ON c.id=a.content_id WHERE a.experiment_id=e.id) assignments FROM experiments e ORDER BY e.created_at DESC`));
  app.get("/api/experiments/active", prod, async (req) => activeExperiments((req.query as any).platform));
  app.post("/api/experiments", prod, async (req) => {
    const b = z.object({
      research_question: z.string().min(10), hypothesis_code: z.string().optional(), supporting_observations: z.string().optional(),
      design: z.enum(["randomized", "quasi_experimental", "observational"]), control_condition: z.string(), experimental_condition: z.string(), primary_variable: z.string(),
      controlled_variables: z.array(z.string()).optional(), target_platforms: z.array(z.string()).optional(), primary_metric: z.string(), secondary_metrics: z.array(z.string()).optional(),
      min_videos_per_arm: z.number().int().min(3).optional(), comparison_age_hours: z.number().int().positive().optional(), planned_duration_days: z.number().int().positive().optional(),
    }).parse(req.body);
    return createExperiment(b, actorOf(req));
  });
  // Starting/abandoning an experiment changes what gets produced → owner only.
  app.post("/api/experiments/:code/status", owner, async (req) => setExperimentStatus((req.params as any).code, z.object({ status: z.enum(["active", "abandoned"]) }).parse(req.body).status, "owner"));
  app.post("/api/experiments/:code/assign", prod, async (req) => {
    const b = z.object({ content_ref: z.string(), arm: z.enum(["control", "treatment"]).optional() }).parse(req.body);
    return assignContent((req.params as any).code, (await getContent(b.content_ref)).id, actorOf(req), b.arm);
  });
  app.post("/api/experiments/:code/evaluate", prod, async (req) => evaluateExperiment((req.params as any).code, actorOf(req)));
  app.post("/api/experiments/:code/result", prod, async (req) => {
    const b = ExperimentResultInput.parse({ ...(req.body as any), experiment_code: (req.params as any).code });
    return recordExperimentResult(b.experiment_code, b.status, b.conclusion, b.recommended_action, actorOf(req));
  });

  app.get("/api/patterns", read, async (req) => {
    const q = req.query as any;
    return patternReport({ platform: q.platform ?? "youtube", metric: q.metric ?? "views", ageHours: q.age ? Number(q.age) : 168 });
  });
}
