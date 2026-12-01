import cookie from "@fastify/cookie";
import formbody from "@fastify/formbody";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ZodError } from "zod";
import { config } from "../config.js";
import { principal, type Principal, can } from "../auth/session.js";
import { registerAuthRoutes } from "./routes-auth.js";
import { registerDashboardRoutes } from "./routes-dashboard.js";
import { registerProductionRoutes } from "./routes-production.js";
import { registerLearningRoutes } from "./routes-learning.js";
import { registerReviewRoutes } from "./routes-review.js";

declare module "fastify" { interface FastifyRequest { principal?: Principal } }

export function httpError(statusCode: number, message: string) { return Object.assign(new Error(message), { statusCode }); }

/** Route guard: `scope` = production | read | owner */
export function need(scope: "production" | "read" | "owner") {
  return async (req: FastifyRequest) => {
    const p = await principal(req);
    if (!p) throw httpError(401, "Authentication required");
    if (scope === "owner" ? p.kind !== "owner" : !can(p, scope)) throw httpError(403, `Requires ${scope} access`);
    req.principal = p;
  };
}

/** Query values can be secrets (OAuth `code`/`state`, signed review-link tokens): log only the parameter names. */
export function redactUrl(url: string): string {
  const i = url.indexOf("?");
  if (i < 0) return url;
  const names = url.slice(i + 1).split("&").filter(Boolean).map((kv) => kv.split("=")[0]);
  return `${url.slice(0, i)}?${names.map((n) => `${n}=[redacted]`).join("&")}`;
}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config().NODE_ENV === "test" ? false : {
      level: "info",
      redact: ["req.headers.authorization", "req.headers.cookie"],
      serializers: {
        req: (req: { method: string; url: string; hostname?: string; ip?: string }) =>
          ({ method: req.method, url: redactUrl(req.url), host: req.hostname, remoteAddress: req.ip }),
      },
    },
    bodyLimit: 5 * 1024 * 1024,
    trustProxy: true,
  });
  await app.register(cookie);
  await app.register(formbody);
  await app.register(multipart, { limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 1 } });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ZodError) return reply.status(400).send({ error: "validation", issues: err.issues });
    const status = err.statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.status(status).send({ error: err.message ?? "error" });
  });

  app.get("/api/health", async () => ({ ok: true, time: new Date().toISOString() }));
  await registerAuthRoutes(app);
  await registerDashboardRoutes(app);
  await registerProductionRoutes(app);
  await registerLearningRoutes(app);
  await registerReviewRoutes(app);

  const webDist = join(dirname(fileURLToPath(import.meta.url)), "../../../web/dist");
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist, prefix: "/" });
    app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api") ? reply.status(404).send({ error: "not found" }) : reply.sendFile("index.html")));
  }
  return app;
}
