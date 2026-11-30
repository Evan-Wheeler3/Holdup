export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, { credentials: "same-origin", ...rest, headers: { ...(json !== undefined ? { "content-type": "application/json" } : {}), ...(rest.headers ?? {}) }, body: json !== undefined ? JSON.stringify(json) : rest.body });
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) throw new ApiError(res.status, (data && data.error) || res.statusText);
  return data as T;
}

export const fmt = {
  n: (v: unknown, d = 0) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : Number(v).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 })),
  compact: (v: unknown) => (v === null || v === undefined ? "—" : Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(Number(v))),
  pct: (v: unknown, d = 1) => (v === null || v === undefined ? "—" : `${(Number(v) * 100).toFixed(d)}%`),
  usd: (v: unknown) => (v === null || v === undefined ? "—" : Number(v).toLocaleString(undefined, { style: "currency", currency: "USD" })),
  date: (v: unknown) => (v ? new Date(String(v)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—"),
  day: (v: unknown) => (v ? new Date(String(v)).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—"),
  s: (v: unknown) => (v === null || v === undefined ? "—" : `${Number(v).toFixed(1)} s`),
};

export const PLATFORM_COLOR: Record<string, string> = { youtube: "var(--series-1)", facebook: "var(--series-2)", mock: "var(--series-3)" };
export const PLATFORM_NAME: Record<string, string> = { youtube: "YouTube Shorts", facebook: "Facebook Reels", instagram: "Instagram Reels", tiktok: "TikTok", snapchat: "Snapchat Spotlight", mock: "Mock (dev)" };
