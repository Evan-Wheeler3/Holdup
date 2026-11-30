import { useState } from "react";
import { api, PLATFORM_NAME } from "../api";
import { Card, Collapsible, Loading, Mock, Status, useApi } from "../ui";

const CAPS = ["authentication", "accountDiscovery", "contentDiscovery", "videoPublishing", "scheduledPublishing", "publishingStatus", "accountAnalytics", "videoAnalytics", "audienceAnalytics", "retentionAnalytics", "revenueAnalytics", "comments", "rateLimits", "dataFreshness"];

export function Settings() {
  const h = useApi<any>("/api/system/health");
  const s = useApi<any[]>("/api/settings");
  const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
  if (!h.data) return <Loading error={h.error} loading />;
  const d = h.data;
  return <>
    <h1>Integrations & health</h1>
    {params.get("connected") && <div className="note">Connected {params.get("connected")} ({params.get("n")} account(s)). Import of existing videos and analytics backfill was queued.</div>}
    <div className="grid g2">
      <Card title="Connections">
        {["youtube", "facebook"].map((p) => { const ad = d.adapters.find((a: any) => a.platform === p); const accs = d.accounts.filter((a: any) => a.platform === p);
          return <div key={p} className="row" style={{ justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
            <div><b>{PLATFORM_NAME[p]}</b><div className="tiny">{accs.length ? accs.map((a: any) => <span key={a.display_name}>{a.display_name} <Status s={a.status} /> <Mock mode={a.data_mode} /></span>) : "not connected"}</div></div>
            {ad?.configured ? <a className="btn primary" href={`/api/connect/${p}`}>{accs.length ? "Reconnect" : "Connect"}</a> : <span className="tiny">app credentials not configured (OPERATIONS.md)</span>}</div>; })}
        {d.planned.map((p: any) => <div key={p.platform} className="row" style={{ justifyContent: "space-between", padding: "6px 0" }}><div><b>{p.displayName}</b><div className="tiny">Phase {p.phase} · {p.prerequisites}</div></div><span className="pill">not integrated</span></div>)}
      </Card>
      <Card title="System checks"><table><tbody>{d.checks.map((c: any) => <tr key={c.key}><td><Status s={c.ok ? "succeeded" : "failed"} /></td><td>{c.key.replace(/_/g, " ")}</td><td className="tiny">{c.detail}</td></tr>)}</tbody></table></Card>
    </div>
    <div style={{ height: 12 }} />
    <Collapsible title="Adapter capabilities (declared, with verification status)">
      <div className="scroll"><table><thead><tr><th>Capability</th>{d.adapters.map((a: any) => <th key={a.platform}>{a.name}</th>)}</tr></thead><tbody>
        {CAPS.map((k) => <tr key={k}><th>{k}</th>{d.adapters.map((a: any) => { const c = a.capabilities[k]; return <td key={a.platform} className="tiny" style={{ minWidth: 220 }}>
          <Status s={c.supported === true ? "succeeded" : c.supported === "partial" ? "partial" : "unsupported"} /> <span className="pill">{c.verification.replace(/_/g, " ")}</span><div>{c.notes}</div></td>; })}</tr>)}</tbody></table></div>
    </Collapsible>
    <div style={{ height: 12 }} />
    <Collapsible title={`Jobs (last 7 days)${d.dead_jobs.length ? ` — ${d.dead_jobs.length} failed` : ""}`} open={d.dead_jobs.length > 0}>
      <table><tbody>{d.jobs.map((j: any) => <tr key={j.type + j.status}><td>{j.type}</td><td><Status s={j.status} /></td><td className="num">{j.n}</td></tr>)}</tbody></table>
      {d.dead_jobs.length > 0 && <><h2 style={{ marginTop: 12 }}>Dead-lettered</h2><table><tbody>{d.dead_jobs.map((j: any) => <tr key={j.id}><td>{j.type}</td><td className="tiny">{j.last_error}</td></tr>)}</tbody></table></>}
    </Collapsible>
    <div style={{ height: 12 }} />
    {s.data && <Collapsible title="Settings"><SettingsEditor rows={s.data} reload={s.reload} /></Collapsible>}
  </>;
}

function SettingsEditor({ rows, reload }: { rows: any[]; reload: () => void }) {
  const [edit, setEdit] = useState<Record<string, string>>({});
  return <table><tbody>{rows.filter((r) => r.key !== "publishing_paused").map((r) => <tr key={r.key}><th>{r.key}</th><td>
    <input style={{ width: "100%", fontFamily: "monospace" }} value={edit[r.key] ?? JSON.stringify(r.value)} onChange={(e) => setEdit({ ...edit, [r.key]: e.target.value })} /></td>
    <td>{edit[r.key] !== undefined && <button className="btn" onClick={async () => { try { await api(`/api/settings/${r.key}`, { method: "PUT", json: { value: JSON.parse(edit[r.key]!) } }); setEdit({}); reload(); } catch (e) { alert((e as Error).message); } }}>Save</button>}</td></tr>)}</tbody></table>;
}
