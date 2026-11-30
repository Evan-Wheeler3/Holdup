import { fmt } from "../api";
import { Card, Collapsible, Loading, Mock, Platform, Status, useApi } from "../ui";

export function Library() {
  const { data, error, loading } = useApi<any[]>("/api/content");
  return <>
    <h1>Content library</h1>
    <div className="sub">One permanent master record per original video; platform publications hang off it.</div>
    <Card><Loading error={error} loading={loading && !data} />
      <div className="scroll"><table><thead><tr><th>Code</th><th>Title</th><th>Status</th><th>Origin</th><th className="num">Len</th><th>Rules</th><th className="num">Version</th><th>Publications</th></tr></thead>
        <tbody>{(data ?? []).map((c) => <tr key={c.id} className="click" onClick={() => (location.hash = `/content/${c.code}`)}>
          <td><code>{c.code}</code> <Mock mode={c.data_mode} /></td><td>{c.final_title ?? c.working_title}<div className="tiny">{c.story_id}</div></td><td><Status s={c.status} /></td><td className="tiny">{c.origin}</td>
          <td className="num">{c.duration_seconds ? `${Math.round(c.duration_seconds)}s` : "—"}</td><td>{c.playbook_version ? `v${c.playbook_version}` : "—"}</td><td className="num">{c.latest_version ?? "—"}</td>
          <td>{(c.publications ?? []).map((p: any, i: number) => <div key={i}><Platform p={p.platform} /> <Status s={p.status} /></div>)}</td></tr>)}</tbody></table></div>
      {data && !data.length && <div className="empty">No content yet. Claude registers videos through the MCP server (register_video).</div>}
    </Card>
  </>;
}

export function ContentDetail({ id }: { id: string }) {
  const { data, error, loading } = useApi<any>(`/api/content/${encodeURIComponent(id)}`);
  if (!data) return <Loading error={error} loading={loading} />;
  const c = data.content;
  const byKind = (k: string) => data.assets.filter((a: any) => a.kind === k);
  const counts = data.timeline.reduce((m: any, e: any) => ({ ...m, [e.kind]: (m[e.kind] ?? 0) + 1 }), {});
  return <>
    <a href="#/library" className="tiny">← Library</a>
    <h1>{c.final_title ?? c.working_title}</h1>
    <div className="sub"><code>{c.code}</code> · {c.story_id} · <Status s={c.status} /> · playbook v{c.playbook_version ?? "—"} <Mock mode={c.data_mode} /></div>
    <div className="grid g2">
      <Card title="Record">
        <table><tbody>{[["Topic", c.topic], ["Category", c.category], ["Hook", c.hook_text], ["Hook type", c.hook_type], ["Narrative", c.narrative_structure], ["Narration", c.narration_style], ["Animation", c.animation_style],
          ["Audience", c.intended_audience], ["Duration", fmt.s(c.duration_seconds)], ["Production date", c.production_date], ["Production time", c.production_time_minutes ? `${c.production_time_minutes} min` : null], ["Est. cost", c.estimated_cost_usd !== null ? fmt.usd(c.estimated_cost_usd) : null], ["Source", c.source_path]]
          .map(([k, v]) => <tr key={k as string}><th>{k}</th><td>{v ?? <span className="tiny">—</span>}</td></tr>)}</tbody></table>
      </Card>
      <Card title="Versions & publications">
        <table><thead><tr><th>v</th><th>Checksum</th><th>Duration</th><th>Registered</th></tr></thead><tbody>{data.versions.map((v: any) => <tr key={v.id}><td>{v.version_no}</td><td><code>{v.render_sha256?.slice(0, 12)}</code></td><td>{fmt.s(v.duration_seconds)}</td><td>{fmt.date(v.created_at)}</td></tr>)}</tbody></table>
        <div style={{ height: 8 }} />
        {data.publications.map((p: any) => <div key={p.id} className="row" style={{ justifyContent: "space-between" }}><span><Platform p={p.platform} /> {p.title}</span><span><Status s={p.status} /> {p.public_url && <a href={p.public_url} target="_blank" rel="noreferrer">↗</a>} {p.platform_video_id && <a href={`#/video/${p.id}`}>analytics</a>}</span></div>)}
        {data.experiments.map((e: any) => <div key={e.code} className="tiny">Experiment {e.code}: {e.arm} ({e.primary_variable})</div>)}
      </Card>
    </div>
    <div style={{ height: 12 }} />
    <Collapsible title={`Timeline — ${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(", ") || "empty"}`}>
      <div className="scroll" style={{ maxHeight: 360 }}><table><thead><tr><th>Kind</th><th>Start</th><th>End</th><th>Label</th><th>Ref</th></tr></thead><tbody>{data.timeline.filter((e: any) => e.kind !== "word").map((e: any, i: number) => <tr key={i}><td>{e.kind}</td><td>{fmt.s(e.start_s)}</td><td>{fmt.s(e.end_s)}</td><td>{e.label}</td><td>{e.ref}</td></tr>)}</tbody></table></div>
    </Collapsible>
    <div style={{ height: 12 }} />
    <Collapsible title={`Visual package — ${data.assets.length} assets`} open>
      {byKind("contact_sheet").map((a: any) => <img key={a.id} src={`/api/assets/${a.id}/file`} alt="Contact sheet" style={{ maxWidth: "100%", borderRadius: 8 }} />)}
      <div className="tiny" style={{ margin: "8px 0" }}>{["frame", "motion_frames", "motion_clip", "thumbnail"].map((k) => `${byKind(k).length} ${k}`).join(" · ")}</div>
      <div className="frames">{byKind("frame").filter((a: any) => a.meta?.role === "scene_change").map((a: any) => <figure key={a.id}><img loading="lazy" src={`/api/assets/${a.id}/file`} alt={`Scene change at ${a.timestamp_s}s`} /><figcaption>change @ {Number(a.timestamp_s).toFixed(1)}s</figcaption></figure>)}</div>
    </Collapsible>
    <div style={{ height: 12 }} />
    <Collapsible title={`Script revisions (${data.scripts.length})`}>{data.scripts.map((s: any) => <details key={s.id}><summary>Rev {s.revision_no} · {s.author} · {fmt.date(s.created_at)} {s.note && `· ${s.note}`}</summary><pre style={{ whiteSpace: "pre-wrap" }}>{s.script_text}</pre></details>)}</Collapsible>
    <div style={{ height: 12 }} />
    <Collapsible title={`Research sources (${data.sources.length})`}><table><tbody>{data.sources.map((s: any) => <tr key={s.id}><td>{s.claim}</td><td className="tiny">{s.status}</td><td>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.title ?? "source"}</a> : "—"}</td></tr>)}</tbody></table></Collapsible>
    <div style={{ height: 12 }} />
    <Collapsible title={`Approvals (${data.approvals.length})`}><table><tbody>{data.approvals.map((a: any) => <tr key={a.id}><td><code>{a.code}</code></td><td><Status s={a.status} /></td><td>{fmt.date(a.created_at)}</td><td className="tiny">{a.decision ? JSON.stringify(a.decision) : ""}</td></tr>)}</tbody></table></Collapsible>
  </>;
}
