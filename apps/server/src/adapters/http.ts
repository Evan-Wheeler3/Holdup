import { PlatformApiError } from "./types.js";

/** Classify an HTTP error response from a platform into retryable / permanent. */
export async function toApiError(res: Response, label: string): Promise<PlatformApiError> {
  let body: any = undefined;
  const text = await res.text().catch(() => "");
  try { body = JSON.parse(text); } catch { body = text.slice(0, 500); }
  const reason: string =
    body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? body?.error?.type ?? body?.error?.code?.toString() ?? "";
  const message = body?.error?.message ?? (typeof body === "string" ? body : res.statusText);
  const quota = /quota|dailyLimitExceeded|rateLimitExceeded|userRateLimitExceeded/i.test(reason) || body?.error?.code === 4 || body?.error?.code === 32 || body?.error?.code === 613;
  if (res.status === 401 || body?.error?.code === 190) return new PlatformApiError(`${label}: auth failed — ${message}`, res.status, false, "auth", body);
  if (res.status === 429 || quota) return new PlatformApiError(`${label}: quota/rate limit — ${message}`, res.status, true, quota ? "quota" : "rate_limit", body);
  if (res.status >= 500) return new PlatformApiError(`${label}: server error ${res.status} — ${message}`, res.status, true, "server", body);
  if (res.status === 400 || res.status === 403 || res.status === 404) return new PlatformApiError(`${label}: ${res.status} — ${message}`, res.status, false, "validation", body);
  return new PlatformApiError(`${label}: ${res.status} — ${message}`, res.status, false, "unknown", body);
}

export async function getJson<T = any>(http: (u: string, i?: RequestInit) => Promise<Response>, url: string, init: RequestInit, label: string): Promise<T> {
  let res: Response;
  try { res = await http(url, init); }
  catch (e) { throw new PlatformApiError(`${label}: network error — ${(e as Error).message}`, 0, true, "network"); }
  if (!res.ok) throw await toApiError(res, label);
  return (await res.json()) as T;
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
