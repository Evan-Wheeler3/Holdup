import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/api/app.js";
import { createApproval } from "../src/approvals/service.js";
import { createApiToken } from "../src/auth/session.js";
import { setConfigForTests } from "../src/config.js";
import { registerContent, registerRender } from "../src/content/service.js";
import { closeDb, db } from "../src/db/pool.js";
import { hashPassword } from "../src/lib/crypto.js";
import { disconnectAll, mockPlatforms, ready, testVideo, uniq } from "./helpers.js";

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => { await ready(); setConfigForTests({ OWNER_PASSWORD_HASH: hashPassword("correct horse") }); app = await buildApp(); });
afterAll(async () => { await app.close(); await closeDb(); });

describe("API security", () => {
  it("requires auth; tokens are scoped; owner-only actions reject tokens", async () => {
    expect((await app.inject({ url: "/api/dashboard/home" })).statusCode).toBe(401);
    const readTok = await createApiToken("ro", ["read"]);
    const prodTok = await createApiToken("mcp", ["production", "read"]);
    expect((await app.inject({ url: "/api/dashboard/home", headers: { authorization: `Bearer ${readTok}` } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/content", headers: { authorization: `Bearer ${readTok}` }, payload: { story_id: "x-y", working_title: "x" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/content", headers: { authorization: `Bearer ${prodTok}` }, payload: { story_id: uniq("api"), working_title: "x" } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/system/pause", headers: { authorization: `Bearer ${prodTok}` }, payload: { paused: true } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/api/dashboard/home", headers: { authorization: "Bearer hu_bogus" } })).statusCode).toBe(401);
  });

  it("owner login sets a session that unlocks owner actions", async () => {
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { password: "wrong" } })).statusCode).toBe(401);
    const ok = await app.inject({ method: "POST", url: "/api/auth/login", payload: { password: "correct horse" } });
    expect(ok.statusCode).toBe(200);
    const cookie = String(ok.headers["set-cookie"]).split(";")[0]!;
    const pause = await app.inject({ method: "POST", url: "/api/system/pause", headers: { cookie }, payload: { paused: true } });
    expect(pause.json()).toEqual({ publishing_paused: true });
    await app.inject({ method: "POST", url: "/api/system/pause", headers: { cookie }, payload: { paused: false } });
    const forged = cookie.replace(/.$/, (c) => (c === "a" ? "b" : "a"));
    expect((await app.inject({ method: "POST", url: "/api/system/pause", headers: { cookie: forged }, payload: { paused: true } })).statusCode).toBe(401);
  });

  it("review link: GET never decides; POST with token does; wrong token is refused", async () => {
    await disconnectAll(); await mockPlatforms();
    const c = await registerContent({ story_id: uniq("rev"), working_title: "Review me" }, "test");
    await registerRender(c.code, testVideo("api-rev", 3, "orange"), "test", { durationSeconds: 3 });
    const { approval, token } = await createApproval(c.code, { platforms: { youtube: { title: "Review me", description: "", hashtags: [], ai_disclosure: false } } }, "test");
    const page = await app.inject({ url: `/review/${approval.code}?t=${encodeURIComponent(token)}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Review me");
    expect((await db().query(`SELECT status FROM approval_requests WHERE id=$1`, [approval.id])).rows[0].status).toBe("pending");
    const video = await app.inject({ url: `/review/${approval.code}/video?t=${encodeURIComponent(token)}`, headers: { range: "bytes=0-99" } });
    expect(video.statusCode).toBe(206);
    expect((await app.inject({ url: `/review/${approval.code}?t=wrong` })).statusCode).toBe(404);
    const bad = await app.inject({ method: "POST", url: `/review/${approval.code}/decide`, payload: { t: "wrong", action: "approve" } });
    expect(bad.statusCode).toBe(404);
    const good = await app.inject({ method: "POST", url: `/review/${approval.code}/decide`, payload: { t: token, action: "approve" } });
    expect(good.body).toContain("approved");
    expect((await db().query(`SELECT status FROM approval_requests WHERE id=$1`, [approval.id])).rows[0].status).toBe("approved");
  });

  it("render upload via multipart creates a version and queues package extraction", async () => {
    const prodTok = await createApiToken("mcp2", ["production", "read"]);
    const c = await registerContent({ story_id: uniq("up"), working_title: "Upload" }, "test");
    const { readFileSync } = await import("node:fs");
    const file = readFileSync(testVideo("api-up", 2, "white"));
    const boundary = "----hu" + Date.now();
    const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="final.mp4"\r\nContent-Type: video/mp4\r\n\r\n`), file, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const res = await app.inject({ method: "POST", url: `/api/content/${c.code}/render`, headers: { authorization: `Bearer ${prodTok}`, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
    expect(res.statusCode).toBe(200);
    const j = res.json();
    expect(j.created).toBe(true);
    expect(j.duration_s).toBeCloseTo(2, 0);
    expect(j.package_extraction).toBe("queued");
  });
});
