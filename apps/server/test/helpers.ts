import { execFileSync } from "node:child_process";
import { mkdirSync, existsSync } from "node:fs";
import { MockAdapter } from "../src/adapters/mock/mock.js";
import { registerAdapter, resetAdaptersForTests } from "../src/adapters/registry.js";
import { upsertAccount } from "../src/auth/accounts.js";
import { db } from "../src/db/pool.js";
import { migrate } from "../src/db/migrate.js";

let migrated = false;
export async function ready() {
  if (!migrated) { await migrate(); migrated = true; }
  await db().query(`UPDATE system_settings SET value='false' WHERE key='publishing_paused'`);
  // Tests exercise the API upload path; manual mode is tested explicitly.
  await db().query(`UPDATE system_settings SET value='[]' WHERE key='manual_publish_platforms'`);
}

/** Register mock adapters under youtube/facebook names (test-only) and connect one account each. */
export async function mockPlatforms() {
  resetAdaptersForTests();
  const yt = new MockAdapter("youtube");
  const fb = new MockAdapter("facebook");
  registerAdapter(yt); registerAdapter(fb); registerAdapter(new MockAdapter("mock"));
  const ytAcc = await upsertAccount("youtube", { externalAccountId: `yt-test-${Math.random()}`, displayName: "Test YT", credentials: { access_token: "x" } }, "mock");
  const fbAcc = await upsertAccount("facebook", { externalAccountId: `fb-test-${Math.random()}`, displayName: "Test FB", credentials: { access_token: "x" } }, "mock");
  return { yt, fb, ytAcc, fbAcc };
}

export async function disconnectAll() {
  await db().query(`UPDATE platform_accounts SET status='disconnected'`);
}

/** Generate a small real MP4 with ffmpeg (color bars + tone), cached by name. */
export function testVideo(name = "a", seconds = 4, color = "red"): string {
  mkdirSync("/tmp/holdup-test-media", { recursive: true });
  const p = `/tmp/holdup-test-media/${name}.mp4`;
  if (!existsSync(p)) {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=270x480:d=${seconds}:r=30`, "-f", "lavfi", "-i", `testsrc=s=270x480:d=${seconds}:r=30`,
      "-filter_complex", "[0:v][1:v]blend=all_expr='if(gt(T,2),B,A)'[v]", "-map", "[v]", "-c:v", "libx264", "-pix_fmt", "yuv420p", p]);
  }
  return p;
}

export const uniq = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;
