import { api, fmt } from "../api";
import { Card, Loading, Platform, Status, useApi } from "../ui";

export function Approvals() {
  const ap = useApi<any[]>("/api/approvals");
  const pubs = useApi<any[]>("/api/publications");
  const rev = useApi<any[]>("/api/revisions");
  return <>
    <h1>Approvals & publishing</h1>
    <div className="sub">Approve from the review email (reply or secure link). Nothing publishes without an approval of the exact render.</div>
    <Card title="Approval requests"><Loading error={ap.error} loading={ap.loading && !ap.data} />
      <div className="scroll"><table><thead><tr><th>ID</th><th>Video</th><th>Status</th><th>Created</th><th>Expires</th><th>Decision</th></tr></thead><tbody>
        {(ap.data ?? []).map((a) => <tr key={a.id}><td><code>{a.code}</code></td><td><a href={`#/content/${a.content_code}`}>{a.working_title}</a></td><td><Status s={a.status} /></td><td>{fmt.date(a.created_at)}</td><td>{fmt.date(a.expires_at)}</td>
          <td className="tiny">{a.decision ? `${a.decision.channel ?? ""} ${a.decision.platforms ? a.decision.platforms.join("+") : ""} ${a.decision.instructions ?? a.decision.reason ?? ""}` : ""}</td></tr>)}</tbody></table></div>
      {ap.data && !ap.data.length && <div className="empty">No approval requests yet</div>}
    </Card>
    <div style={{ height: 12 }} />
    <Card title="Publications"><Loading error={pubs.error} />
      <div className="scroll"><table><thead><tr><th>Platform</th><th>Title</th><th>Status</th><th>Scheduled</th><th>Published</th><th className="num">Attempts</th><th>Error</th><th /></tr></thead><tbody>
        {(pubs.data ?? []).map((p) => <tr key={p.id}><td><Platform p={p.platform} /></td><td>{p.title}<div className="tiny">{p.code}</div></td><td><Status s={p.status} /></td><td>{fmt.date(p.scheduled_for)}</td><td>{fmt.date(p.published_at)} {p.public_url && <a href={p.public_url} target="_blank" rel="noreferrer">↗</a>}</td><td className="num">{p.attempts}</td>
          <td className="tiny">{p.last_error}</td><td>{p.status === "failed" && <button className="btn" onClick={async () => { try { await api(`/api/publications/${p.id}/retry`, { method: "POST" }); pubs.reload(); } catch (e) { alert((e as Error).message); } }}>Retry</button>}</td></tr>)}</tbody></table></div>
      {pubs.data && !pubs.data.length && <div className="empty">Nothing published through the platform yet</div>}
    </Card>
    <div style={{ height: 12 }} />
    <Card title="Revision tasks">
      <div className="note">Receiving a revision request is not the same as doing it. Tasks stay "queued" until a Claude Code session picks them up via MCP and registers the revised render.</div>
      <table><tbody>{(rev.data ?? []).map((r) => <tr key={r.id}><td><code>{r.approval_code}</code></td><td>{r.working_title}</td><td>{r.instructions}</td><td><Status s={r.status} /><div className="tiny">{r.worker_note}</div></td></tr>)}</tbody></table>
      {rev.data && !rev.data.length && <div className="empty">No revision requests</div>}
    </Card>
  </>;
}
