import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmt } from "../api";
import { Card, ChartTip, Loading, Platform, Seg, useApi } from "../ui";

const DIMS = [
  ["category", "Category"], ["topic", "Topic"], ["hook_type", "Hook type"], ["narration_style", "Narration"], ["animation_style", "Animation style"],
  ["duration_bucket", "Duration"], ["publish_hour_bucket", "Publish time"], ["playbook_version", "Rule version"], ["origin", "Origin"],
] as const;

export function Videos() {
  const [platform, setPlatform] = useState("youtube");
  const [dim, setDim] = useState<string>("duration_bucket");
  const [metric, setMetric] = useState("views");
  const [age, setAge] = useState(168);
  const [q, setQ] = useState("");
  const vids = useApi<any[]>(`/api/videos?platform=${platform}`);
  const pat = useApi<any>(`/api/patterns?platform=${platform}&metric=${metric}&age=${age}`);
  const rows = useMemo(() => (vids.data ?? []).filter((v) => !q || `${v.title} ${v.code} ${v.category ?? ""} ${v.topic ?? ""}`.toLowerCase().includes(q.toLowerCase())), [vids.data, q]);
  const groups = (pat.data?.groups?.[dim] ?? []).map((g: any) => ({ ...g, label: `${g.value} (n=${g.n})` }));
  return <>
    <h1>Videos & comparisons</h1>
    <div className="sub">Comparisons use each video's value at the same publication age, so new and old videos are compared fairly.</div>
    <div className="toolbar">
      <Seg value={platform} options={[{ v: "youtube", l: "YouTube" }, { v: "facebook", l: "Facebook" }]} onChange={setPlatform} />
      <select value={metric} onChange={(e) => setMetric(e.target.value)}>
        {(platform === "youtube" ? ["views", "engaged_views", "public_view_count", "likes", "shares", "subs_gained", "watch_minutes", "avg_pct_viewed"] : ["plays", "reach", "likes", "followers_gained", "watch_minutes"]).map((m) => <option key={m}>{m}</option>)}
      </select>
      <Seg value={String(age)} options={[{ v: "24", l: "at 24h" }, { v: "72", l: "72h" }, { v: "168", l: "7d" }, { v: "720", l: "30d" }]} onChange={(v) => setAge(Number(v))} />
      <select value={dim} onChange={(e) => setDim(e.target.value)}>{DIMS.map(([v, l]) => <option key={v} value={v}>Compare by: {l}</option>)}</select>
    </div>
    <Card title={`Median ${metric} at ${age} h by ${DIMS.find((d) => d[0] === dim)?.[1]}`} right={pat.data && <span className="tiny">{pat.data.n} videos · overall median {fmt.n(pat.data.overall_median)}</span>}>
      <Loading error={pat.error} loading={pat.loading && !pat.data} />
      {groups.length ? <div style={{ height: Math.max(140, groups.length * 34 + 40) }}>
        <ResponsiveContainer><BarChart data={groups} layout="vertical" margin={{ left: 10, right: 16 }} barCategoryGap={6}>
          <CartesianGrid stroke="var(--grid)" horizontal={false} />
          <XAxis type="number" tickFormatter={fmt.compact} stroke="var(--text-3)" tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="label" width={170} stroke="var(--text-2)" tickLine={false} axisLine={false} />
          <Tooltip content={<ChartTip fmtValue={fmt.n} />} cursor={{ fill: "var(--surface-2)" }} />
          <Bar dataKey="median" name="Median" fill={platform === "youtube" ? "var(--series-1)" : "var(--series-2)"} radius={[0, 4, 4, 0]} />
        </BarChart></ResponsiveContainer></div> : pat.data && <div className="empty">Not enough videos at this age with data.</div>}
      {pat.data && <>{groups.some((g: any) => !g.sufficient) && <div className="note warn">Groups with fewer than 5 videos are too small to support conclusions.</div>}
        <details><summary className="tiny">Caveats</summary><ul className="tiny">{pat.data.caveats.map((c: string) => <li key={c}>{c}</li>)}</ul></details></>}
    </Card>
    <div style={{ height: 12 }} />
    <Card title="All videos" right={<input placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} />}>
      <Loading error={vids.error} loading={vids.loading && !vids.data} />
      <div className="scroll"><table><thead><tr><th>Video</th><th>Published</th><th className="num">Views</th><th className="num">Engaged</th><th className="num">Avg % viewed</th><th className="num">Likes</th><th>Category</th><th>Hook</th><th className="num">Len</th><th>Rules</th><th>Experiments</th></tr></thead>
        <tbody>{rows.map((v) => { const d = v.daily_totals ?? {}; const s = v.latest_snapshot ?? {};
          return <tr key={v.publication_id} className="click" onClick={() => (location.hash = `/video/${v.publication_id}`)}>
            <td><div>{v.title}</div><div className="tiny"><Platform p={v.platform} /> · {v.code}</div></td><td>{fmt.day(v.published_at)}</td>
            <td className="num">{fmt.n(d.views ?? s.public_view_count ?? s.plays)}</td><td className="num">{fmt.n(d.engaged_views)}</td>
            <td className="num">{v.avg_pct_viewed !== null ? `${fmt.n(v.avg_pct_viewed, 1)}%` : "—"}</td><td className="num">{fmt.n(d.likes ?? s.likes)}</td>
            <td>{v.category ?? "—"}</td><td>{v.hook_type ?? "—"}</td><td className="num">{v.duration_seconds ? `${Math.round(v.duration_seconds)}s` : "—"}</td>
            <td>{v.playbook_version ? `v${v.playbook_version}` : "—"}</td><td className="tiny">{v.experiments ?? ""}</td></tr>; })}</tbody></table>
        {!rows.length && !vids.loading && <div className="empty">No videos yet. Connect an account to import existing videos.</div>}</div>
    </Card>
  </>;
}
