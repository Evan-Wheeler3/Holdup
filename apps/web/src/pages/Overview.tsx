import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, fmt, PLATFORM_COLOR, PLATFORM_NAME } from "../api";
import { Card, ChartTip, Collapsible, Kpi, Loading, Mock, Platform, RANGES, Seg, Status, useApi } from "../ui";

function PlatformBlock({ p }: { p: any }) {
  const t = p.totals ?? {};
  const lt = p.lifetime_totals_for_videos_in_range;
  const series = p.daily_series.map((d: any) => ({ day: d.day, views: d.metrics.views ?? null, engaged: d.metrics.engaged_views ?? null }));
  return <Card title={<span className="row"><Platform p={p.platform} /> <span className="muted">{p.account.name}</span> <Mock mode={p.account.data_mode} /> <Status s={p.account.status} /></span>}
    right={<span className="tiny">{p.data_through ? `daily data through ${fmt.day(p.data_through)}` : "no daily data yet"}</span>}>
    <div className="kpis">
      <Kpi label={p.platform === "youtube" ? "Views (plays)" : "Plays"} value={fmt.compact(t.views ?? lt?.plays)} note={p.platform === "youtube" ? "incl. replays" : lt ? "lifetime, reels in range" : undefined} />
      {p.platform === "youtube" && <Kpi label="Engaged views" value={fmt.compact(t.engaged_views)} note={t.engaged_view_ratio !== undefined ? `${fmt.pct(t.engaged_view_ratio)} of views · monetization basis` : "monetization basis"} />}
      <Kpi label={p.platform === "youtube" ? "Subscribers" : "Followers"} value={fmt.n(p.counters?.subscribers)} note={p.subscriber_growth !== null ? `${p.subscriber_growth >= 0 ? "+" : ""}${fmt.n(p.subscriber_growth)} in range` : "growth: no history yet"} />
      <Kpi label="Watch time" value={t.watch_minutes !== undefined || lt?.watch_minutes !== undefined ? `${fmt.compact((t.watch_minutes ?? lt?.watch_minutes) / 60)} h` : "—"} />
      <Kpi label="Avg view duration" value={fmt.s(t.avg_view_duration_s ?? lt?.avg_view_duration_s)} />
      <Kpi label="Avg % viewed" value={t.avg_pct_viewed !== undefined ? `${fmt.n(t.avg_pct_viewed, 1)}%` : "—"} note={p.platform === "facebook" ? "not provided by Meta" : undefined} />
      <Kpi label="Likes / comments / shares" value={`${fmt.compact(t.likes ?? lt?.likes)} / ${fmt.compact(t.comments)} / ${fmt.compact(t.shares)}`} />
      <Kpi label="Engagement rate" value={fmt.pct(t.engagement_rate, 2)} note="(likes+comments+shares) ÷ views" />
      {p.platform === "facebook" && <Kpi label="Reach" value={fmt.compact(lt?.reach)} note="unique accounts, lifetime" />}
      <Kpi label="Swipe-away rate" value="—" note={p.platform === "youtube" ? "Studio only; not in API" : "not provided"} />
      <Kpi label="Est. revenue" value={fmt.usd(t.estimated_revenue_usd)} note={t.estimated_rpm_engaged !== undefined ? `ESTIMATE · ${fmt.usd(t.estimated_rpm_engaged)} / 1k engaged` : "ESTIMATE · requires YPP"} />
      <Kpi label="Published" value={fmt.n(p.videos_published)} note={p.publishing_frequency_per_day !== null ? `${fmt.n(p.publishing_frequency_per_day, 2)} / day` : undefined} />
    </div>
    {series.length > 1 && <div style={{ height: 220, marginTop: 12 }} role="img" aria-label={`${PLATFORM_NAME[p.platform]} daily views`}>
      <div className="tiny" style={{ marginBottom: 4 }}>Daily views{series.some((s: any) => s.engaged !== null) ? " (solid) and engaged views (dashed)" : ""} — {PLATFORM_NAME[p.platform]}</div>
      <ResponsiveContainer><LineChart data={series} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="var(--grid)" vertical={false} />
        <XAxis dataKey="day" tickFormatter={fmt.day} stroke="var(--text-3)" tickLine={false} axisLine={false} minTickGap={30} />
        <YAxis tickFormatter={fmt.compact} stroke="var(--text-3)" tickLine={false} axisLine={false} width={44} />
        <Tooltip content={<ChartTip fmtLabel={fmt.day} fmtValue={fmt.n} />} cursor={{ stroke: "var(--text-3)" }} />
        <Line type="monotone" dataKey="views" name="Views" stroke={PLATFORM_COLOR[p.platform]} strokeWidth={2} dot={false} activeDot={{ r: 4 }} />
        <Line type="monotone" dataKey="engaged" name="Engaged views" stroke={PLATFORM_COLOR[p.platform]} strokeDasharray="4 3" strokeWidth={2} dot={false} />
      </LineChart></ResponsiveContainer>
    </div>}
    {p.notes && <div className="note">{p.notes}</div>}
  </Card>;
}

function VideoList({ rows }: { rows: any[] }) {
  if (!rows.length) return <div className="empty">No published videos yet</div>;
  return <table><tbody>{rows.map((v) => <tr key={v.publication_id} className="click" onClick={() => (location.hash = `/video/${v.publication_id}`)}>
    <td><Platform p={v.platform} /></td><td>{v.title}</td><td className="num">{fmt.compact(v._views)}</td></tr>)}</tbody></table>;
}

export function Overview() {
  const [range, setRange] = useState("30d");
  const [mock, setMock] = useState(false);
  const { data, error, loading, reload } = useApi<any>(`/api/dashboard/home?range=${range}${mock ? "&mock=1" : ""}`);
  return <>
    <h1>Overview</h1>
    <div className="sub">Each platform is reported with its own definitions. Totals are never added across platforms.</div>
    <div className="toolbar">
      <Seg value={range} options={RANGES as any} onChange={setRange} />
      <label className="row tiny" style={{ gap: 6 }}><input type="checkbox" checked={mock} onChange={(e) => setMock(e.target.checked)} /> include mock data</label>
      {data && <button className={`btn ${data.publishing_paused ? "primary" : "danger"}`} style={{ marginLeft: "auto" }}
        onClick={async () => { if (data.publishing_paused || confirm("Pause ALL publishing now?")) { await api("/api/system/pause", { method: "POST", json: { paused: !data.publishing_paused } }); reload(); } }}>
        {data.publishing_paused ? "▶ Resume publishing" : "⏸ Emergency pause"}</button>}
    </div>
    {range === "24h" && <div className="note warn">YouTube and Meta report video analytics daily or as lifetime totals; there is no true hourly breakdown. The 24 h view uses the latest daily rows. Per-video hourly snapshots (public counters) are on each video's page.</div>}
    <Loading error={error} loading={loading && !data} />
    {data && <>
      {data.publishing_paused && <div className="note bad">⏸ Publishing is paused. Approved videos will wait until you resume.</div>}
      {!data.overview.platforms.length && <div className="note warn">No platform accounts connected yet. Go to <a href="#/settings">Integrations</a> to connect YouTube and Facebook.</div>}
      <div className="grid">{data.overview.platforms.map((p: any) => <PlatformBlock key={p.account.id} p={p} />)}</div>
      <div style={{ height: 12 }} />
      <div className="grid g3">
        <Card title="Pending approvals" right={<a href="#/approvals" className="tiny">all</a>}>{data.pending_approvals.length ? <table><tbody>{data.pending_approvals.map((a: any) => <tr key={a.code}><td><code>{a.code}</code></td><td>{a.working_title}</td><td><Status s={a.status} /></td></tr>)}</tbody></table> : <div className="empty">Nothing waiting</div>}</Card>
        <Card title="Upcoming & in-flight posts">{data.upcoming.length ? <table><tbody>{data.upcoming.map((p: any) => <tr key={p.id}><td><Platform p={p.platform} /></td><td>{p.title}</td><td>{p.scheduled_for ? fmt.date(p.scheduled_for) : ""} <Status s={p.status} /></td></tr>)}</tbody></table> : <div className="empty">None scheduled</div>}</Card>
        <Card title="Active experiments" right={<a href="#/learning" className="tiny">all</a>}>{data.active_experiments.length ? <table><tbody>{data.active_experiments.map((e: any) => <tr key={e.code}><td><code>{e.code}</code></td><td>{e.primary_variable}</td><td className="num">{e.n_control}/{e.n_treatment} of ≥{e.min_videos_per_arm}</td></tr>)}</tbody></table> : <div className="empty">No active experiments</div>}</Card>
      </div>
      <div style={{ height: 12 }} />
      <div className="grid g2">
        <Card title="Top videos (cumulative views)"><VideoList rows={data.top_videos} /></Card>
        <Card title="Lowest videos (≥ 7 days old)"><VideoList rows={data.bottom_videos} /></Card>
      </div>
      {data.revisions_open.length > 0 && <><div style={{ height: 12 }} /><Collapsible title={`Open revision requests (${data.revisions_open.length})`} open>
        <table><tbody>{data.revisions_open.map((r: any) => <tr key={r.id}><td>{r.working_title}</td><td>{r.instructions}</td><td><Status s={r.status} /></td></tr>)}</tbody></table></Collapsible></>}
      <div style={{ height: 12 }} />
      <Collapsible title="Metric definitions"><div className="scroll"><table><thead><tr><th>Platform</th><th>Metric</th><th>Platform name</th><th>Definition</th><th>Granularity</th></tr></thead><tbody>
        {data.overview.metric_definitions.map((m: any) => <tr key={m.platform + m.metric_key}><td>{PLATFORM_NAME[m.platform]}</td><td>{m.label}</td><td><code>{m.platform_metric}</code></td><td>{m.definition}</td><td>{m.granularity}</td></tr>)}</tbody></table></div></Collapsible>
    </>}
  </>;
}
