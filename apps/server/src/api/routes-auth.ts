import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getAdapter } from "../adapters/registry.js";
import { upsertAccount } from "../auth/accounts.js";
import { clearSession, issueSession, principal } from "../auth/session.js";
import { config } from "../config.js";
import { db, maybeOne } from "../db/pool.js";
import { enqueue } from "../jobs/queue.js";
import { audit } from "../lib/audit.js";
import { randomToken, verifyPassword } from "../lib/crypto.js";
import { httpError, need } from "./app.js";

const attempts = new Map<string, { n: number; until: number }>();

export async function registerAuthRoutes(app: FastifyInstance) {
  app.post("/api/auth/login", async (req, reply) => {
    const { password } = z.object({ password: z.string().min(1) }).parse(req.body);
    const ip = req.ip;
    const a = attempts.get(ip);
    if (a && a.n >= 5 && a.until > Date.now()) throw httpError(429, "Too many attempts; wait 15 minutes");
    const hash = config().OWNER_PASSWORD_HASH;
    if (!hash || !verifyPassword(password, hash)) {
      attempts.set(ip, { n: (a?.n ?? 0) + 1, until: Date.now() + 15 * 60_000 });
      await audit("anonymous", "auth.login_failed", null, null, { ip });
      throw httpError(401, hash ? "Wrong password" : "OWNER_PASSWORD_HASH not configured");
    }
    attempts.delete(ip);
    issueSession(reply);
    await audit("owner", "auth.login", null, null, { ip });
    return { ok: true };
  });
  app.post("/api/auth/logout", async (_req, reply) => { clearSession(reply); return { ok: true }; });
  app.get("/api/auth/me", async (req) => {
    const p = await principal(req);
    return { authenticated: Boolean(p), principal: p?.name ?? null };
  });

  // OAuth: owner starts connection from the dashboard.
  app.get("/api/connect/:platform", { preHandler: need("owner") }, async (req, reply) => {
    const { platform } = req.params as { platform: string };
    const adapter = getAdapter(platform);
    if (!adapter.isConfigured()) throw httpError(409, `${adapter.displayName} app credentials are not configured (see OPERATIONS.md)`);
    const state = randomToken(24);
    await db().query(`INSERT INTO oauth_states (state, platform) VALUES ($1,$2)`, [state, platform]);
    return reply.redirect(adapter.buildAuthUrl(state, `${config().PUBLIC_BASE_URL}/api/oauth/callback/${platform}`));
  });

  app.get("/api/oauth/callback/:platform", async (req, reply) => {
    const { platform } = req.params as { platform: string };
    const q = z.object({ state: z.string(), code: z.string().optional(), error: z.string().optional() }).parse(req.query);
    const st = await maybeOne<{ platform: string }>(db(), `UPDATE oauth_states SET consumed_at=now() WHERE state=$1 AND consumed_at IS NULL AND created_at > now() - interval '15 minutes' RETURNING platform`, [q.state]);
    if (!st || st.platform !== platform) throw httpError(400, "Invalid or expired OAuth state");
    if (q.error || !q.code) throw httpError(400, `Authorization was not granted: ${q.error ?? "no code"}`);
    const adapter = getAdapter(platform);
    const accounts = await adapter.exchangeCode(q.code, `${config().PUBLIC_BASE_URL}/api/oauth/callback/${platform}`, fetch);
    if (!accounts.length) throw httpError(400, "No channel/page found for this login");
    for (const acc of accounts) await upsertAccount(platform, acc, adapter.dataMode);
    await enqueue("content.discover", {}, { idempotencyKey: `content.discover:connect:${platform}:${Date.now()}` });
    await enqueue("analytics.daily", {}, { idempotencyKey: `analytics.daily:connect:${platform}:${Date.now()}` });
    return reply.redirect(`/settings?connected=${platform}&n=${accounts.length}`);
  });

  app.post("/api/accounts/:id/disconnect", { preHandler: need("owner") }, async (req) => {
    const { id } = req.params as { id: string };
    await db().query(`UPDATE platform_accounts SET status='disconnected', updated_at=now() WHERE id=$1`, [id]);
    await db().query(`DELETE FROM oauth_credentials WHERE account_id=$1`, [id]);
    await audit("owner", "account.disconnected", "platform_account", id, {});
    return { ok: true };
  });
}
