import { useCallback, useEffect, useState, type ReactNode } from "react";
import { api, PLATFORM_COLOR, PLATFORM_NAME } from "./api";

export function useApi<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true); setError(null);
    try { setData(await api<T>(path)); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  }, [path]);
  useEffect(() => { void load(); }, [load, ...deps]);
  return { data, error, loading, reload: load };
}

export function Card({ title, right, children, className = "" }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{(title || right) && <header><h2>{title}</h2><div>{right}</div></header>}{children}</section>;
}
export function Collapsible({ title, children, open = false, right }: { title: ReactNode; children: ReactNode; open?: boolean; right?: ReactNode }) {
  return <details className="card" open={open}><summary><h2>{title}</h2>{right}</summary>{children}</details>;
}
export function Kpi({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return <div className="kpi"><div className="l">{label}</div><div className="v">{value}</div>{note && <div className="n">{note}</div>}</div>;
}
export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return <div className="seg" role="group">{options.map((o) => <button key={o.v} className={o.v === value ? "on" : ""} onClick={() => onChange(o.v)}>{o.l}</button>)}</div>;
}
export function Platform({ p }: { p: string }) {
  return <span className="row" style={{ gap: 6, display: "inline-flex" }}><span className="dot" style={{ background: PLATFORM_COLOR[p] ?? "var(--text-3)" }} />{PLATFORM_NAME[p] ?? p}</span>;
}
const STATUS_CLASS: Record<string, string> = {
  published: "good", approved: "good", connected: "good", succeeded: "good", active: "good", validated: "good", completed_supported: "good", supported: "good", imported: "good",
  pending: "warn", held: "warn", queued: "warn", scheduled: "warn", processing: "warn", uploading: "warn", revision_requested: "warn", needs_reauth: "warn", experimental: "warn", testing: "warn", draft: "warn", proposed: "warn",
  failed: "bad", rejected: "bad", dead: "bad", expired: "bad", disconnected: "bad", completed_not_supported: "bad", deprecated: "bad",
};
export function Status({ s }: { s: string | null | undefined }) {
  const v = s ?? "unknown";
  const icon = STATUS_CLASS[v] === "good" ? "✓" : STATUS_CLASS[v] === "bad" ? "✕" : STATUS_CLASS[v] === "warn" ? "●" : "";
  return <span className={`pill ${STATUS_CLASS[v] ?? ""}`}>{icon} {v.replace(/_/g, " ")}</span>;
}
export const Mock = ({ mode }: { mode?: string }) => (mode === "mock" ? <span className="pill mock" title="Development data — not real">MOCK DATA</span> : null);
export function Loading({ error, loading }: { error?: string | null; loading?: boolean }) {
  if (error) return <div className="note bad">{error}</div>;
  return loading ? <div className="empty">Loading…</div> : null;
}
export function ChartTip({ active, payload, label, fmtLabel, fmtValue }: any) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tip"><div className="tiny">{fmtLabel ? fmtLabel(label) : label}</div>{payload.map((p: any) => <div key={p.dataKey}><span className="dot" style={{ background: p.color, marginRight: 6 }} />{p.name}: <b>{fmtValue ? fmtValue(p.value) : p.value}</b></div>)}</div>;
}
export const RANGES = [{ v: "24h", l: "24h" }, { v: "7d", l: "7d" }, { v: "30d", l: "30d" }, { v: "90d", l: "90d" }, { v: "365d", l: "1y" }, { v: "lifetime", l: "Lifetime" }] as const;
