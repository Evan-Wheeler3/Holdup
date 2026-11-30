import { useState } from "react";
import { api, fmt } from "../api";
import { Card, Kpi, Loading, Status, useApi } from "../ui";

export function Monetization() {
  const { data, error, loading } = useApi<any>("/api/monetization");
  return <>
    <h1>Monetization</h1>
    <div className="sub">Requirements come from official pages with their verification status. Progress uses the closest data the API provides, labelled when it is a proxy.</div>
    <Loading error={error} loading={loading && !data} />
    {data && <>
      <div className="kpis" style={{ marginBottom: 12 }}>
        <Kpi label="Days until 1 Feb 2027 YPP change" value={data.days_to_2027_change} />
        <Kpi label="Views / day (30-day avg)" value={fmt.compact(data.pace.views_per_day_30d)} note="channel Analytics views" />
        <Kpi label="Needed / day for 10M in 90 days" value="≈111k" note="sustained for 90 days" />
        <Kpi label="Multiple of current pace needed" value={data.pace.multiple_of_current_pace_needed ? `${fmt.n(data.pace.multiple_of_current_pace_needed, 0)}×` : "—"} />
      </div>
      <div className="note">{data.pace.note}</div>
      <Card title="Requirements">
        <div className="scroll"><table><thead><tr><th>Program / path</th><th>Requirement</th><th className="num">Threshold</th><th>Window</th><th>Effective</th><th>Progress</th><th>Verification</th></tr></thead><tbody>
          {data.requirements.map((r: any) => <tr key={r.id} style={{ opacity: r.active ? 1 : 0.75 }}>
            <td>{r.program}<div className="tiny">{r.path} · {r.applies_to.replace(/_/g, " ")}</div></td><td>{r.label}</td><td className="num">{fmt.n(r.threshold)}</td><td>{r.window_days ? `${r.window_days} days` : "—"}</td>
            <td className="tiny">{r.effective_from ?? "now"} → {r.effective_to ?? "…"} {r.active ? <Status s="active" /> : ""}</td>
            <td style={{ minWidth: 180 }}>{r.pct !== null ? <><div className="bar"><i style={{ width: `${Math.max(1, r.pct * 100)}%` }} /></div><div className="tiny">{fmt.n(r.current)} ({fmt.pct(r.pct, 2)}) · {fmt.n(r.remaining)} to go</div></> : <span className="tiny">no data yet</span>}{r.basis !== "no data" && <div className="tiny">{r.basis}</div>}</td>
            <td className="tiny"><a href={r.source_url} target="_blank" rel="noreferrer">{r.verification.replace(/_/g, " ")}</a> · {r.verified_at}{r.notes && <div>{r.notes}</div>}</td></tr>)}</tbody></table></div>
      </Card>
      <div style={{ height: 12 }} />
      <Scenario />
    </>}
  </>;
}

export function Scenario() {
  const [s, setS] = useState({ annual_target_usd: 75000, rpm_per_1000_engaged: 0.05, videos_per_day: 2 });
  const [out, setOut] = useState<any[]>([]);
  const run = async () => setOut(await Promise.all([75000, 100000, 250000, 1000000].map((target) => api("/api/business/scenario", { method: "POST", json: { ...s, annual_target_usd: target } }))));
  return <Card title="Hypothetical revenue scenarios" right={<span className="pill warn">HYPOTHETICAL — not a forecast</span>}>
    <div className="toolbar">
      <label>Assumed RPM per 1,000 engaged views $<input type="number" step="0.01" value={s.rpm_per_1000_engaged} onChange={(e) => setS({ ...s, rpm_per_1000_engaged: Number(e.target.value) })} style={{ width: 90 }} /></label>
      <label>Videos / day <input type="number" step="0.5" value={s.videos_per_day} onChange={(e) => setS({ ...s, videos_per_day: Number(e.target.value) })} style={{ width: 70 }} /></label>
      <button className="btn primary" onClick={run}>Calculate</button>
    </div>
    {out.length > 0 && <><table><thead><tr><th>Annual target</th><th className="num">Engaged views / year</th><th className="num">/ day</th><th className="num">/ video</th></tr></thead><tbody>
      {out.map((o) => <tr key={o.assumptions.annual_target_usd}><td>{fmt.usd(o.assumptions.annual_target_usd)}</td><td className="num">{fmt.compact(o.required_engaged_views_per_year)}</td><td className="num">{fmt.compact(o.required_engaged_views_per_day)}</td><td className="num">{fmt.compact(o.required_engaged_views_per_video)}</td></tr>)}</tbody></table>
      <div className="note warn">{out[0].note}</div></>}
  </Card>;
}
