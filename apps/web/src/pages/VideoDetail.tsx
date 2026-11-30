import { useMemo, useRef, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmt } from "../api";
import { Card, ChartTip, Collapsible, Kpi, Loading, Platform, Status, useApi } from "../ui";

export function VideoDetail({ id }: { id: string }) {
  const an = useApi<any>(`/api/publications/${id}/analytics`);
  const dg = useApi<any>(`/api/publications/${id}/diagnostics`);
  const pubs = useApi<any[]>(`/api/videos?mock=1`);
  const pub = pubs.data?.find((p) => p.publication_id === id);
  const content = useApi<any>(pub ? `/api/content/${pub.content_id}` : null, [pub?.content_id]);
  const video = useRef<HTMLVideoElement>(null);
  const [t, setT] = useState(0);
  const seek = (s: number) => { if (video.current) { video.current.currentTime = s; void video.current.play().catch(() => {}); } setT(s); };

  const c = content.data;
  const render = c?.assets?.find((a: any) => a.kind === "render" && a.version_id === c?.versions?.at(-1)?.id);
  const words = useMemo(() => (c?.timeline ?? []).filter((e: any) => e.kind === "word"), [c]);
  const shots = useMemo(() => (c?.timeline ?? []).filter((e: any) => e.kind === "shot"), [c]);
  // Only the current render version's frames (older versions stay in the library page).
  const latestVersionId = c?.versions?.at(-1)?.id;
  const reps = useMemo(() => (c?.assets ?? []).filter((a: any) => a.kind === "frame" && a.meta?.role === "shot_representative" && a.version_id === latestVersionId), [c, latestVersionId]);
  const dur = Number(c?.content?.duration_seconds ?? dg.data?.duration ?? 0);
  const series = (dg.data?.series ?? []).map((p: any) => ({ t: Number(p.t.toFixed(2)), r: p.r }));
  const curShot = shots.find((s: any) => t >= Number(s.start_s) && t < Number(s.end_s));
  const latest = an.data?.snapshots?.filter((s: any) => ["ok", "partial"].includes(s.api_status)).at(-1);

  return <>
    <a href="#/videos" className="tiny">← Videos</a>
    <h1>{pub?.title ?? "Video"}</h1>
    <div className="sub row">{pub && <Platform p={pub.platform} />} {pub?.code} · published {fmt.date(pub?.published_at)} {pub?.public_url && <a href={pub.public_url} target="_blank" rel="noreferrer">open on platform ↗</a>}</div>
    {latest && <div className="kpis" style={{ marginBottom: 12 }}>{Object.entries(latest.metrics).map(([k, v]) => <Kpi key={k} label={k.replace(/_/g, " ")} value={fmt.n(v, 1)} note={`${latest.schedule_label} · ${latest.freshness}${latest.delayed ? " · delayed" : ""}`} />)}</div>}
    <div className="grid" style={{ gridTemplateColumns: "minmax(260px, 340px) minmax(0, 1fr)" }}>
      <Card title="Player">
        {render ? <video ref={video} src={`/api/assets/${render.id}/file`} controls playsInline style={{ width: "100%", borderRadius: 8, background: "#000" }} onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} />
          : <div className="empty">{c ? "No render stored (imported video). Retention is shown without frames." : "Loading…"}</div>}
        <div className="tiny" style={{ marginTop: 6 }}>t = {t.toFixed(2)} s {curShot && `· shot ${curShot.ref}`}</div>
      </Card>
      <Card title="Retention vs. timeline" right={dg.data?.available && <span className="tiny">{dg.data.granularity} · {dg.data.source} · {fmt.date(dg.data.curve_collected_at)}</span>}>
        <Loading error={dg.error} loading={dg.loading && !dg.data} />
        {dg.data && !dg.data.available && <div className="note warn">{dg.data.note}</div>}
        {series.length > 0 && <div style={{ height: 240 }} role="img" aria-label="Audience retention by second">
          <ResponsiveContainer><LineChart data={series} onClick={(e: any) => e?.activeLabel !== undefined && seek(Number(e.activeLabel))} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="var(--grid)" vertical={false} />
            <XAxis dataKey="t" type="number" domain={[0, dur || "dataMax"]} tickFormatter={(v) => `${v}s`} stroke="var(--text-3)" tickLine={false} axisLine={false} />
            <YAxis tickFormatter={(v) => `${Math.round(v * 100)}%`} stroke="var(--text-3)" tickLine={false} axisLine={false} width={52} />
            <Tooltip content={<ChartTip fmtLabel={(l: number) => `${l}s`} fmtValue={(v: number) => fmt.pct(v)} />} />
            {(dg.data?.findings ?? []).filter((f: any) => f.type === "significant_drop").map((f: any) => <ReferenceLine key={f.at_s} x={Number(f.at_s.toFixed(2))} stroke="var(--bad)" strokeDasharray="3 3" />)}
            <ReferenceLine x={Number(t.toFixed(2))} stroke="var(--accent)" strokeWidth={2} />
            <Line dataKey="r" name="Audience" stroke="var(--series-1)" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart></ResponsiveContainer></div>}
        {shots.length > 0 && dur > 0 && <><div className="tiny" style={{ margin: "8px 0 4px" }}>Shots (click to seek)</div>
          <div className="shotstrip" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * dur); }}>
            {shots.map((s: any) => <i key={s.ref} title={`Shot ${s.ref}: ${Number(s.start_s).toFixed(1)}–${Number(s.end_s).toFixed(1)} s`} className={curShot?.ref === s.ref ? "cur" : ""} style={{ left: `${(s.start_s / dur) * 100}%`, width: `${((s.end_s - s.start_s) / dur) * 100}%` }} />)}
            <b style={{ left: `${(t / dur) * 100}%` }} /></div></>}
      </Card>
    </div>
    <div style={{ height: 12 }} />
    {words.length > 0 && <Card title="Transcript (click a word to seek)"><div className="transcript">{words.map((w: any, i: number) =>
      <span key={i} className={t >= Number(w.start_s) && t < Number(w.end_s) ? "cur" : ""} onClick={() => seek(Number(w.start_s))}>{w.label} </span>)}</div></Card>}
    {reps.length > 0 && <><div style={{ height: 12 }} /><Card title="Representative frame per shot"><div className="frames">{reps.map((f: any) =>
      <figure key={f.id} className={curShot?.ref === f.shot_ref ? "cur" : ""} onClick={() => seek(Number(f.timestamp_s))}><img loading="lazy" src={`/api/assets/${f.id}/file`} alt={`Shot ${f.shot_ref} at ${Number(f.timestamp_s).toFixed(1)} s`} /><figcaption>#{f.shot_ref} · {Number(f.timestamp_s).toFixed(1)}s</figcaption></figure>)}</div></Card></>}
    <div style={{ height: 12 }} />
    {dg.data?.available && <Card title="Diagnostic findings" right={<span className="tiny">observations & candidate factors — not causes</span>}>
      <div className="note">{dg.data.disclaimer}</div>
      <table><thead><tr><th>At</th><th>Finding</th><th>Confidence</th><th>Context</th><th>Factors to examine</th></tr></thead><tbody>
        {dg.data.findings.map((f: any, i: number) => <tr key={i} className="click" onClick={() => seek(f.at_s)}>
          <td>{f.at_s.toFixed(1)}s</td><td><b>{f.type.replace(/_/g, " ")}</b><div className="muted">{f.description}</div></td><td><Status s={f.confidence} /></td>
          <td className="tiny">{f.context ? <>{f.context.narration && <div>“{f.context.narration}”</div>}{f.context.shot && <div>Shot {f.context.shot.ref} ({f.context.shot.duration_s.toFixed(1)} s)</div>}{f.context.nearby_events.map((e: any, j: number) => <div key={j}>{e.kind} @ {e.start_s.toFixed(1)}s {e.label}</div>)}{f.context.words_per_second !== undefined && <div>{f.context.words_per_second.toFixed(1)} words/s</div>}</> : "—"}</td>
          <td className="tiny">{f.possible_factors.join("; ") || "—"}</td></tr>)}</tbody></table></Card>}
    <div style={{ height: 12 }} />
    <Collapsible title={`Analytics snapshots (${an.data?.snapshots?.length ?? 0})`}>
      <div className="scroll"><table><thead><tr><th>Label</th><th>Requested</th><th>Collected</th><th className="num">Age h</th><th>Freshness</th><th>Status</th><th>Flags</th><th>Metrics</th><th>Missing</th></tr></thead><tbody>
        {(an.data?.snapshots ?? []).map((s: any) => <tr key={s.id}><td>{s.schedule_label}</td><td>{fmt.date(s.requested_at)}</td><td>{fmt.date(s.collected_at)}</td><td className="num">{fmt.n(s.age_hours_at_collection, 1)}</td><td>{s.freshness}</td><td><Status s={s.api_status === "ok" ? "succeeded" : s.api_status} /></td>
          <td className="tiny">{[s.delayed && "delayed", s.unchanged && "unchanged", s.source !== "api" && s.source].filter(Boolean).join(", ")}</td><td className="tiny">{Object.entries(s.metrics).map(([k, v]) => `${k}=${fmt.n(v, 1)}`).join(" · ")}</td><td className="tiny">{s.missing_metrics.join(", ")}{s.note && ` ${s.note}`}</td></tr>)}</tbody></table></div>
    </Collapsible>
    <div style={{ height: 12 }} />
    <Collapsible title={`Daily rows (${an.data?.daily?.length ?? 0})`}><div className="scroll"><table><tbody>{(an.data?.daily ?? []).map((d: any) => <tr key={d.day + d.source}><td>{d.day}</td><td className="tiny">{Object.entries(d.metrics).map(([k, v]) => `${k}=${fmt.n(v, 1)}`).join(" · ")}</td><td className="tiny">{d.source}</td></tr>)}</tbody></table></div></Collapsible>
    <div style={{ height: 12 }} />
    <Collapsible title="Publishing log"><table><tbody>{(an.data?.events ?? []).map((e: any, i: number) => <tr key={i}><td>{fmt.date(e.at)}</td><td>{e.event}</td><td className="tiny">{JSON.stringify(e.detail)}</td></tr>)}</tbody></table></Collapsible>
  </>;
}
