import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { registerContent } from "../src/content/service.js";
import { closeDb, db } from "../src/db/pool.js";
import { assignContent, createExperiment, evaluateExperiment, recordExperimentResult, setExperimentStatus } from "../src/learning/experiments.js";
import { activeRules, decideProposal, proposeRuleChange, rollbackRule, setRuleStatus } from "../src/learning/rules.js";
import { ready, uniq } from "./helpers.js";

beforeAll(ready);
afterAll(closeDb);

describe("production rules", () => {
  it("returns targeted active rules with the playbook version", async () => {
    const r = await activeRules({ stage: "voice" });
    expect(r.playbook_version).toBeGreaterThanOrEqual(1);
    expect(r.rules.some((x) => x.id === "R-CREA-002")).toBe(true);
    expect(r.rules.some((x) => x.id === "R-CREA-003")).toBe(false); // shotlist/edit only
    expect(r.rules[0]!.category).toBe("safety_compliance");
  });
  it("the learning engine cannot modify locked brand/safety rules", async () => {
    await expect(proposeRuleChange({ rule_id: "R-SAFE-002", description: "Auto-publish without approval", rationale: "faster growth" }, "token:mcp")).rejects.toThrow(/locked/);
  });
  it("cannot auto-promote rules unless enabled", async () => {
    await expect(setRuleStatus("R-CREA-001", "deprecated", "token:mcp")).rejects.toThrow(/disabled/);
  });
  it("approved proposals create a new version + playbook; rollback re-issues an old version", async () => {
    const p = await proposeRuleChange({ rule_id: "R-CREA-001", description: "Runtime 35–50 s soft target.", rationale: "Testing shorter runtime per EXP-x", evidence: [{ experiment: "EXP-x" }] }, "token:mcp");
    const before = (await activeRules()).playbook_version;
    const d = await decideProposal(p.id, true, "owner");
    expect(d).toMatchObject({ status: "approved", rule_id: "R-CREA-001", version: 2 });
    expect(d.playbook_version).toBe(before + 1);
    const rb = await rollbackRule("R-CREA-001", 1, "owner", "performance dropped");
    expect(rb.version).toBe(3);
    const cur = (await activeRules()).rules.find((r) => r.id === "R-CREA-001")!;
    expect(cur.description).toMatch(/45–60/);
    expect(cur.version).toBe(3);
  });
});

describe("experiments", () => {
  it("balanced random assignment, evidence guard, and no premature winner", async () => {
    const e = await createExperiment({ research_question: "Does a question hook beat a statement hook?", design: "randomized", control_condition: "statement hook", experimental_condition: "question hook", primary_variable: "hook_type", primary_metric: "engaged_views", min_videos_per_arm: 3 }, "token:mcp");
    expect(e.code).toMatch(/^EXP-\d{3}$/);
    await setExperimentStatus(e.code, "active", "owner");
    const arms: string[] = [];
    for (let i = 0; i < 6; i++) {
      const c = await registerContent({ story_id: uniq("exp"), working_title: `e${i}` }, "test");
      arms.push((await assignContent(e.code, c.id, "token:mcp")).arm);
    }
    expect(arms.filter((a) => a === "control").length).toBe(3);
    const res = await evaluateExperiment(e.code, "token:mcp");
    expect(res.verdict).toBe("insufficient_evidence");
    await expect(recordExperimentResult(e.code, "completed_supported", "Question hooks win", undefined, "token:mcp")).rejects.toThrow(/Cannot record/);
    const done = await recordExperimentResult(e.code, "inconclusive", "Not enough published videos yet.", undefined, "token:mcp");
    expect(done.status).toBe("inconclusive");
    const looks = (await db().query(`SELECT looks_taken FROM experiments WHERE code=$1`, [e.code])).rows[0].looks_taken;
    expect(looks).toBe(1);
  });
});
