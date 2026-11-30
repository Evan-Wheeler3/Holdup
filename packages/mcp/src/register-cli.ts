/**
 * Register a finished story from claude-animated-shorts without opening Claude Code.
 *   tsx src/register-cli.ts <path/to/videos/story-id> [--render final.mp4] [--request-approval meta.json]
 * meta.json = { "youtube": {title, description, hashtags, ai_disclosure}, "facebook": {...}, "publish_at": "ISO" }
 * Intended to be called at the end of run_mac.sh so registration happens automatically after rendering.
 */
import { readFileSync } from "node:fs";
import { HoldupClient } from "./client.js";
import { readStory } from "./story.js";

const args = process.argv.slice(2);
const dir = args[0];
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!dir) { console.error("usage: register-cli <story_dir> [--render file.mp4] [--request-approval meta.json]"); process.exit(1); }

const api = new HoldupClient();
const pkg = readStory(dir);
console.log(`files found: ${pkg.found.join(", ") || "none"}; missing: ${pkg.missing.join(", ") || "none"}`);
const content = await api.post("/api/content", pkg.registration);
console.log(`content ${content.code} (${content.story_id}) playbook v${content.playbook_version}`);
if (pkg.script) console.log(`script revision ${(await api.post(`/api/content/${content.code}/scripts`, { ...pkg.script, note: "register-cli" })).revision_no}`);
console.log("timeline", await api.put(`/api/content/${content.code}/timeline`, pkg.timeline));
const render = flag("--render");
if (render) {
  const r = await api.upload(`/api/content/${content.code}/render`, render);
  console.log(`render v${r.version_no} sha256 ${r.sha256.slice(0, 12)}… ${r.created ? "NEW" : "unchanged"}; package extraction: ${r.package_extraction}`);
}
const metaPath = flag("--request-approval");
if (metaPath) {
  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  const { publish_at, notes, ...platforms } = meta;
  const a = await api.post(`/api/content/${content.code}/approval`, { platforms, publish_at, notes });
  console.log(`approval ${a.code} requested — review email queued to the owner`);
}
