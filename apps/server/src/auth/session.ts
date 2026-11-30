import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "../config.js";
import { db, maybeOne } from "../db/pool.js";
import { hmac, randomToken, safeEqual, sha256 } from "../lib/crypto.js";

const COOKIE = "hu_session";
const TTL_MS = 14 * 86400_000;

export function issueSession(reply: FastifyReply) {
  const exp = Date.now() + TTL_MS;
  const nonce = randomToken(12);
  const payload = `owner.${exp}.${nonce}`;
  reply.setCookie(COOKIE, `${payload}.${hmac(payload)}`, { httpOnly: true, sameSite: "lax", secure: config().PUBLIC_BASE_URL.startsWith("https"), path: "/", maxAge: TTL_MS / 1000 });
}

export function clearSession(reply: FastifyReply) { reply.clearCookie(COOKIE, { path: "/" }); }

function sessionValid(raw: string | undefined): boolean {
  if (!raw) return false;
  const i = raw.lastIndexOf(".");
  if (i < 0) return false;
  const payload = raw.slice(0, i), sig = raw.slice(i + 1);
  if (!safeEqual(sig, hmac(payload))) return false;
  const exp = Number(payload.split(".")[1]);
  return exp > Date.now();
}

export interface Principal { kind: "owner" | "token"; name: string; scopes: string[] }

export async function principal(req: FastifyRequest): Promise<Principal | null> {
  const authz = req.headers.authorization;
  if (authz?.startsWith("Bearer ")) {
    const tok = authz.slice(7).trim();
    const row = await maybeOne<{ id: string; name: string; scopes: string[] }>(db(), `UPDATE api_tokens SET last_used_at=now() WHERE token_hash=$1 AND revoked_at IS NULL RETURNING id, name, scopes`, [sha256(tok)]);
    return row ? { kind: "token", name: `token:${row.name}`, scopes: row.scopes } : null;
  }
  if (sessionValid(req.cookies?.[COOKIE])) return { kind: "owner", name: "owner", scopes: ["*"] };
  return null;
}

export async function createApiToken(name: string, scopes: string[]): Promise<string> {
  const token = `hu_${randomToken(32)}`;
  await db().query(`INSERT INTO api_tokens (name, token_hash, scopes) VALUES ($1,$2,$3)`, [name, sha256(token), scopes]);
  return token;
}

/** Scopes: production (MCP / pipeline), read (analytics), owner-only actions need the owner session. */
export const can = (p: Principal, scope: string) => p.kind === "owner" || p.scopes.includes("*") || p.scopes.includes(scope);
