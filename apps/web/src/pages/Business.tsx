import { useState } from "react";
import { api, fmt } from "../api";
import { Card, Kpi, Loading, useApi } from "../ui";
import { Scenario } from "./Monetization";

export function Business() {
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const { data, error, loading, reload } = useApi<any>(`/api/business?from=${from}&to=${to}`);
  const [rev, setRev] = useState({ platform: "youtube", kind: "actual", period_start: "", period_end: "", amount_usd: "", source: "YouTube payment" });
  const [exp, setExp] = useState({ day: new Date().toISOString().slice(0, 10), category: "software", amount_usd: "", notes: "" });
  return <>
    <h1>Business</h1>
    <div className="toolbar"><label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
    <Loading error={error} loading={loading && !data} />
    {data && <>
      <div className="kpis">
        <Kpi label="Gross revenue (actual)" value={fmt.usd(data.gross_actual_usd)} />
        <Kpi label="Expenses" value={fmt.usd(data.expenses_usd)} />
        <Kpi label="Profit (actual)" value={fmt.usd(data.profit_actual_usd)} />
        <Kpi label="YouTube estimated revenue" value={fmt.usd(data.estimated_youtube_revenue_usd)} note="ESTIMATE — not income" />
        <Kpi label="Cost per video" value={fmt.usd(data.cost_per_video_usd)} />
      </div>
      <div className="note">{data.note}</div>
      <div className="grid g2">
        <Card title="Record revenue"><div className="grid" style={{ gap: 6 }}>
          <select value={rev.platform} onChange={(e) => setRev({ ...rev, platform: e.target.value })}>{["youtube", "facebook", "instagram", "tiktok", "sponsorship", "other"].map((p) => <option key={p}>{p}</option>)}</select>
          <select value={rev.kind} onChange={(e) => setRev({ ...rev, kind: e.target.value })}><option value="actual">actual (paid)</option><option value="estimated">estimated</option></select>
          <div className="row"><input type="date" value={rev.period_start} onChange={(e) => setRev({ ...rev, period_start: e.target.value })} /> → <input type="date" value={rev.period_end} onChange={(e) => setRev({ ...rev, period_end: e.target.value })} /></div>
          <input placeholder="Amount USD" value={rev.amount_usd} onChange={(e) => setRev({ ...rev, amount_usd: e.target.value })} />
          <input placeholder="Source" value={rev.source} onChange={(e) => setRev({ ...rev, source: e.target.value })} />
          <button className="btn primary" onClick={async () => { await api("/api/revenue", { method: "POST", json: { ...rev, amount_usd: Number(rev.amount_usd) } }); reload(); }}>Save</button></div></Card>
        <Card title="Record expense"><div className="grid" style={{ gap: 6 }}>
          <input type="date" value={exp.day} onChange={(e) => setExp({ ...exp, day: e.target.value })} />
          <select value={exp.category} onChange={(e) => setExp({ ...exp, category: e.target.value })}>{["ai_compute", "software", "hosting", "assets", "other"].map((p) => <option key={p}>{p}</option>)}</select>
          <input placeholder="Amount USD" value={exp.amount_usd} onChange={(e) => setExp({ ...exp, amount_usd: e.target.value })} />
          <input placeholder="Notes" value={exp.notes} onChange={(e) => setExp({ ...exp, notes: e.target.value })} />
          <button className="btn primary" onClick={async () => { await api("/api/expenses", { method: "POST", json: { ...exp, amount_usd: Number(exp.amount_usd) } }); reload(); }}>Save</button></div></Card>
      </div>
      <div style={{ height: 12 }} />
      <div className="grid g2">
        <Card title="Revenue by platform"><table><tbody>{data.revenue.map((r: any, i: number) => <tr key={i}><td>{r.platform}</td><td>{r.kind}</td><td className="num">{fmt.usd(r.total)}</td></tr>)}</tbody></table>{!data.revenue.length && <div className="empty">No revenue recorded</div>}</Card>
        <Card title="Sponsorships"><table><tbody>{data.sponsorships.map((s: any) => <tr key={s.id}><td>{s.sponsor}</td><td>{s.status}</td><td className="num">{fmt.usd(s.amount_usd)}</td></tr>)}</tbody></table>{!data.sponsorships.length && <div className="empty">No sponsorships yet</div>}</Card>
      </div>
      <div style={{ height: 12 }} />
      <Scenario />
    </>}
  </>;
}
