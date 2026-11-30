import { openAsBlob } from "node:fs";
import { basename } from "node:path";

/** Thin HTTP client for the Hold Up API. Auth: an API token with `production,read` scopes. */
export class HoldupClient {
  constructor(private base = process.env.HOLDUP_API_URL ?? "http://localhost:8787", private token = process.env.HOLDUP_API_TOKEN ?? "") {}

  async req<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data: any;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw new Error(`Hold Up API ${method} ${path} → ${res.status}: ${typeof data === "object" ? JSON.stringify(data) : data}`);
    return data as T;
  }

  async upload<T = any>(path: string, filePath: string, fields: Record<string, string | number | undefined> = {}): Promise<T> {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.append(k, String(v));
    form.append("file", await openAsBlob(filePath), basename(filePath));
    const res = await fetch(`${this.base}${path}`, { method: "POST", headers: { authorization: `Bearer ${this.token}` }, body: form });
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`Hold Up API upload ${path} → ${res.status}: ${JSON.stringify(data)}`);
    return data as T;
  }

  get = <T = any>(p: string) => this.req<T>("GET", p);
  post = <T = any>(p: string, b?: unknown) => this.req<T>("POST", p, b ?? {});
  put = <T = any>(p: string, b: unknown) => this.req<T>("PUT", p, b);
  patch = <T = any>(p: string, b: unknown) => this.req<T>("PATCH", p, b);
}

export const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
