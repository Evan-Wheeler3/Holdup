import { useState } from "react";
import { api, fmt } from "../api";
import { Card, Collapsible, Loading, Seg, Status, useApi } from "../ui";

const CAT_LABEL: Record<string, string> = { safety_compliance: "Safety & compliance (locked)", brand: "Brand (locked)", performance: "Evidence-backed performance", creative_preference: "Creative preferences", experimental: "Experimental" };

export function Learning() {
  const [tab, setTab] = useState("rules");
  return <>
    <h1>Rules & experiments</h1>
    <div className="sub">The learning system proposes; you approve. No rule changes because one video did well or badly.</div>
    <div className="toolbar"><Seg value={tab} options={[{ v: "rules", l: "Production rules" }, { v: "experiments", l: "Experiments" }, { v: "hypotheses", l: "Hypotheses" }, { v: "findings", l: "Research findings" }]} onChange={setTab} /></div>
    {tab === "rules" && <Rules />}{tab === "experiments" && <Experiments />}{tab === "hypotheses" && <Hypotheses />}{tab === "findings" && <Findings />}
  </>;
}

function Rules() {
  const { data, error, reload } = useApi<any>("/api/rules");
  if (!data) return <Loading error={error} loading />;
  const pending = data.proposals.filter((p: any) => p.status === "pending");
  const cats = ["safety_compliance", "brand", "performance", "creative_preference", "experimental"];
  return <>
    {pending.length > 0 && <Card title={`Proposed changes awaiting you (${pending.length})`}>{pending.map((p: any) => <div key={p.id} className="card" style={{ marginBottom: 8 }}>
      <div><b>{p.rule_id ?? "New rule"}</b> · proposed by {p.proposed_by} · {fmt.date(p.created_at)}</div><p>{p.proposed.description}</p><div className="muted">Why: {p.rationale}</div>
      <div className="tiny">Evidence: {JSON.stringify(p.evidence)}</div>
      <div className="row" style={{ marginTop: 8 }}><button className="btn primary" onClick={async () => { await api(`/api/rules/proposals/${p.id}/decide`, { method: "POST", json: { approve: true } }); reload(); }}>Approve</button>
        <button className="btn danger" onClick={async () => { await api(`/api/rules/proposals/${p.id}/decide`, { method: "POST", json: { approve: false } }); reload(); }}>Reject</button></div></div>)}</Card>}
    <div style={{ height: 12 }} />
    {cats.map((cat) => { const rules = data.rules.filter((r: any) => r.category === cat); return rules.length ? <Collapsible key={cat} title={`${CAT_LABEL[cat]} (${rules.length})`} open={cat !== "experimental"}>
      <table><tbody>{rules.map((r: any) => <tr key={r.id}><td style={{ width: 110 }}><code>{r.id}</code><div className="tiny">v{r.version}</div></td><td><b>{r.title}</b><div className="muted">{r.description}</div><div className="tiny">stages: {r.production_stages.join(", ")} · platforms: {r.platforms.join(", ")}</div></td>
        <td><Status s={r.status} /><div className="tiny">confidence: {r.confidence}</div></td><td><RuleHistory id={r.id} /></td></tr>)}</tbody></table></Collapsible> : null; })}
    <div style={{ height: 12 }} />
    <Collapsible title={`Playbook versions (${data.playbooks.length})`}><table><tbody>{data.playbooks.map((p: any) => <tr key={p.version_no}><td>v{p.version_no}</td><td>{p.notes}</td><td>{fmt.date(p.created_at)}</td></tr>)}</tbody></table></Collapsible>
  </>;
}

function RuleHistory({ id }: { id: string }) {
  const [rows, setRows] = useState<any[] | null>(null);
  return <>{!rows ? <button className="btn" onClick={async () => setRows(await api(`/api/rules/${id}/history`))}>History</button> :
    <div className="tiny">{rows.map((v) => <div key={v.version}>v{v.version} · {v.status} · {v.change_reason}
      {v.version !== rows.at(-1).version && <button className="btn" style={{ padding: "1px 6px", marginLeft: 6 }} onClick={async () => { const reason = prompt(`Roll ${id} back to v${v.version}? Reason:`); if (reason) { await api(`/api/rules/${id}/rollback`, { method: "POST", json: { to_version: v.version, reason } }); setRows(await api(`/api/rules/${id}/history`)); } }}>roll back</button>}</div>)}</div>}</>;
}

function Experiments() {
  const { data, error, reload } = useApi<any[]>("/api/experiments");
  if (!data) return <Loading error={error} loading />;
  if (!data.length) return <div className="empty">No experiments yet. Claude proposes them via MCP (propose_experiment); you activate them here.</div>;
  return <>{data.map((e) => <Card key={e.id} title={<span><code>{e.code}</code> {e.research_question}</span>} right={<Status s={e.status} />}>
    <div className="grid g2"><table><tbody>{[["Design", e.design], ["Variable", e.primary_variable], ["Control", e.control_condition], ["Treatment", e.experimental_condition], ["Controlled", e.controlled_variables.join(", ")], ["Primary metric", `${e.primary_metric} at ${e.comparison_age_hours} h`],
      ["Minimum evidence", `${e.min_videos_per_arm} videos per arm`], ["Platforms", e.target_platforms.join(", ")], ["Looks taken", e.looks_taken]].map(([k, v]) => <tr key={k as string}><th>{k}</th><td>{v}</td></tr>)}</tbody></table>
      <div>{e.design !== "randomized" && <div className="note warn">{e.design.replace("_", "-")}: results show association, not cause.</div>}
        <div className="tiny">Assignments: {(e.assignments ?? []).map((a: any) => `${a.content}:${a.arm}`).join(", ") || "none"}</div>
        {e.results && <div className="note"><b>{e.results.verdict}</b> — {e.results.reasons.join(" ")}</div>}
        {e.conclusion && <div className="note"><b>Conclusion ({e.confidence}):</b> {e.conclusion} {e.recommended_action && <div>Action: {e.recommended_action}</div>}</div>}
        <div className="row">{e.status === "draft" && <button className="btn primary" onClick={async () => { await api(`/api/experiments/${e.code}/status`, { method: "POST", json: { status: "active" } }); reload(); }}>Activate</button>}
          {["draft", "active"].includes(e.status) && <button className="btn danger" onClick={async () => { if (confirm("Abandon experiment?")) { await api(`/api/experiments/${e.code}/status`, { method: "POST", json: { status: "abandoned" } }); reload(); } }}>Abandon</button>}</div></div></div>
  </Card>)}</>;
}

function Hypotheses() {
  const { data, error } = useApi<any[]>("/api/hypotheses");
  if (!data) return <Loading error={error} loading />;
  return <Card>{data.length ? <table><tbody>{data.map((h) => <tr key={h.id}><td><code>{h.code}</code></td><td>{h.statement}<div className="tiny">{h.rationale}</div></td><td><Status s={h.status} /><div className="tiny">{h.confidence}</div></td></tr>)}</tbody></table> : <div className="empty">No hypotheses recorded yet</div>}</Card>;
}

function Findings() {
  const { data, error } = useApi<any[]>("/api/findings?limit=100");
  if (!data) return <Loading error={error} loading />;
  return <Card title="Source-backed knowledge base" right={<span className="tiny">tier 1 = official docs … 5 = anecdotal</span>}>
    <div className="scroll"><table><thead><tr><th>Claim</th><th>Kind</th><th>Tier</th><th>Confidence</th><th>Source</th><th>Retrieved</th><th>Review by</th></tr></thead><tbody>
      {data.map((f) => <tr key={f.id}><td>{f.claim}{f.limitations && <div className="tiny">Limits: {f.limitations}</div>}</td><td className="tiny">{f.kind.replace(/_/g, " ")}</td><td>{f.source_tier}</td><td>{f.confidence}</td>
        <td><a href={f.source_url} target="_blank" rel="noreferrer">{f.source_title}</a><div className="tiny">{f.verification.replace(/_/g, " ")}</div></td><td>{f.retrieved_at}</td><td>{f.review_by}{f.needs_review && <Status s="expired" />}</td></tr>)}</tbody></table></div></Card>;
}
