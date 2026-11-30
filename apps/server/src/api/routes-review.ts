import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { applyDecision, verifyLinkToken, type ApprovalRow } from "../approvals/service.js";
import type { Command } from "../approvals/parser.js";
import { db, maybeOne, one } from "../db/pool.js";
import { pathForKey } from "../storage/store.js";
import { streamFile } from "./stream.js";
import { formatWhen } from "../approvals/notify.js";
import { getSetting } from "../lib/settings.js";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>
<style>
:root{--bg:#fbfaf7;--fg:#1d1b18;--muted:#6b665d;--card:#fff;--line:#e6e1d8;--accent:#c2410c;--ok:#15803d;--bad:#b91c1c}
@media (prefers-color-scheme:dark){:root{--bg:#141311;--fg:#f2efe8;--muted:#a39d92;--card:#1d1b18;--line:#34302a;--accent:#fb923c;--ok:#4ade80;--bad:#f87171}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 system-ui,-apple-system,sans-serif}
main{max-width:560px;margin:0 auto;padding:16px}h1{font-size:20px;margin:8px 0 4px}.muted{color:var(--muted);font-size:14px}
video{width:100%;max-height:70vh;background:#000;border-radius:12px}.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin:12px 0}
.card h3{margin:0 0 6px;font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
button{font:inherit;padding:12px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--fg);width:100%;margin:6px 0;cursor:pointer}
button.primary{background:var(--ok);border-color:var(--ok);color:#fff}button.danger{color:var(--bad)}textarea{width:100%;min-height:90px;font:inherit;padding:8px;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--fg)}
code{background:var(--line);padding:1px 5px;border-radius:4px}.status{font-weight:600}
</style></head><body><main>${body}</main></body></html>`;
}

async function load(code: string, token: string) {
  const a = await verifyLinkToken(code, token);
  if (!a) return null;
  const content = await one<any>(db(), `SELECT * FROM content WHERE id=$1`, [a.content_id]);
  const version = await one<any>(db(), `SELECT * FROM content_versions WHERE id=$1`, [a.version_id]);
  return { a, content, version };
}

function render(a: ApprovalRow, content: any, version: any, token: string, flash?: string, tz = "America/Chicago") {
  const p = a.proposal;
  const live = ["pending", "held"].includes(a.status) && new Date(a.expires_at) > new Date();
  const platforms = Object.keys(p.platforms);
  const meta = platforms.map((pl) => {
    const m = (p.platforms as any)[pl];
    return `<div class="card"><h3>${esc(pl)}</h3><strong>${esc(m.title)}</strong><p>${esc(m.description || "(no description)")}</p><p class="muted">${esc(m.hashtags.join(" "))}</p>
      <p class="muted">AI disclosure: ${m.ai_disclosure === null ? "platform default" : m.ai_disclosure ? "yes" : "no"}</p></div>`;
  }).join("");
  const t = esc(token);
  const form = (action: string, label: string, cls = "", extra = "") => `<form method="post" action="/review/${esc(a.code)}/decide"><input type="hidden" name="t" value="${t}"><input type="hidden" name="action" value="${action}">${extra}<button class="${cls}">${label}</button></form>`;
  const controls = live ? `
    ${form("approve", `Approve — publish to ${platforms.join(" + ")}`, "primary")}
    ${platforms.length > 1 ? platforms.map((pl) => form("approve", `Approve ${esc(pl)} only`, "", `<input type="hidden" name="platforms" value="${esc(pl)}">`)).join("") : ""}
    ${form("hold", "Hold")}
    <form method="post" action="/review/${esc(a.code)}/decide"><input type="hidden" name="t" value="${t}"><input type="hidden" name="action" value="revise">
      <textarea name="instructions" placeholder="What should change?" required></textarea><button>Request revision</button></form>
    ${form("reject", "Reject", "danger")}` : `<p class="status">This request is ${esc(a.status)}${a.status === "pending" ? " (expired)" : ""}. No action available.</p>`;
  return page(`Review ${a.code}`, `
    ${flash ? `<div class="card status">${esc(flash)}</div>` : ""}
    <h1>${esc(content.final_title ?? content.working_title)}</h1>
    <div class="muted">${esc(content.code)} · render v${esc(version.version_no)} · ${version.duration_seconds ? Number(version.duration_seconds).toFixed(1) + " s" : ""} · ID <code>${esc(a.code)}</code></div>
    <video controls playsinline preload="metadata" src="/review/${esc(a.code)}/video?t=${encodeURIComponent(token)}"></video>
    <div class="card"><h3>Schedule</h3>${esc(formatWhen(p.publish_at, tz))}</div>
    ${meta}
    ${p.notes ? `<div class="card"><h3>Notes</h3>${esc(p.notes)}</div>` : ""}
    ${controls}
    <p class="muted">Expires ${esc(formatWhen(new Date(a.expires_at).toISOString(), tz))}. Viewing this page changes nothing; only the buttons do.</p>`);
}

export async function registerReviewRoutes(app: FastifyInstance) {
  app.get("/review/:code", async (req, reply) => {
    const { code } = req.params as { code: string };
    const t = String((req.query as any).t ?? "");
    const d = await load(code, t);
    reply.header("content-type", "text/html; charset=utf-8").header("cache-control", "no-store");
    if (!d) return reply.status(404).send(page("Not found", "<h1>Link not valid</h1><p>This review link is invalid or has been replaced.</p>"));
    return render(d.a, d.content, d.version, t, undefined, await getSetting<string>("timezone", "America/Chicago"));
  });

  app.get("/review/:code/video", async (req, reply) => {
    const { code } = req.params as { code: string };
    const a = await verifyLinkToken(code, String((req.query as any).t ?? ""));
    if (!a) return reply.status(404).send("not found");
    const asset = await maybeOne<{ storage_key: string }>(db(), `SELECT storage_key FROM assets WHERE version_id=$1 AND kind='render'`, [a.version_id]);
    if (!asset) return reply.status(404).send("not found");
    return streamFile(req, reply, pathForKey(asset.storage_key), "video/mp4");
  });

  app.post("/review/:code/decide", async (req, reply) => {
    const { code } = req.params as { code: string };
    const b = z.object({ t: z.string(), action: z.enum(["approve", "reject", "revise", "hold"]), platforms: z.string().optional(), instructions: z.string().optional() }).parse(req.body);
    const d = await load(code, b.t);
    reply.header("content-type", "text/html; charset=utf-8").header("cache-control", "no-store");
    if (!d) return reply.status(404).send(page("Not found", "<h1>Link not valid</h1>"));
    let cmd: Command;
    if (b.action === "approve") cmd = { action: "approve", code, platforms: b.platforms ? b.platforms.split(",") : null };
    else if (b.action === "revise") {
      if (!b.instructions?.trim()) return render(d.a, d.content, d.version, b.t, "Please describe the revision.");
      cmd = { action: "revise", code, instructions: b.instructions.trim().slice(0, 5000) };
    } else if (b.action === "reject") cmd = { action: "reject", code, reason: null };
    else cmd = { action: "hold", code };
    const out = await applyDecision(cmd, { channel: "link", actor: "owner (review link)", rawExcerpt: b.action });
    const fresh = await load(code, b.t);
    return render(fresh!.a, fresh!.content, fresh!.version, b.t, out.message, await getSetting<string>("timezone", "America/Chicago"));
  });
}
