/**
 * Reads a story package from claude-animated-shorts (videos/<story-id>/) into the integration contract.
 * Pure file parsing — no network. Missing files are reported, never invented.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { ContentRegistration, Timeline } from "@holdup/contract";

export interface StoryPackage {
  registration: ContentRegistration;
  script?: { script_text: string; emphasis_text?: string };
  timeline: Timeline;
  found: string[];
  missing: string[];
}

const read = (p: string) => (existsSync(p) ? readFileSync(p, "utf8") : undefined);

/**
 * voice/words.json comes in two shapes: the current `{word, line?, start, end}` (Vasa onward) and the compact
 * `{w, a, b}` written by older stories (e.g. guardrail-crumple). Convert compact rows; leave anything else as is
 * so the contract's validation still reports genuinely malformed files.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- validated by the contract on the API side
export function normalizeWords(rows: unknown): any {
  if (!Array.isArray(rows)) return rows;
  return rows.map((r) => {
    if (r && typeof r === "object" && !("word" in r) && "w" in r && "a" in r && "b" in r) {
      const { w, a, b, ...rest } = r as { w: unknown; a: unknown; b: unknown };
      return { ...rest, word: w, start: a, end: b };
    }
    return r;
  });
}

/** Parse the ```yaml block at the top of STORY.md (flat key: value pairs only). */
export function parseStoryYaml(md: string): Record<string, string> {
  const m = /```ya?ml\n([\s\S]*?)```/.exec(md);
  const out: Record<string, string> = {};
  if (!m) return out;
  for (const line of m[1]!.split("\n")) {
    const kv = /^([a-z_]+):\s*(.*?)\s*(#.*)?$/.exec(line.trim());
    if (kv) out[kv[1]!] = kv[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

/** Fact table rows: | Line | Claim | Tag | Source | … → claims with the first markdown link as URL. */
export function parseFactTable(md: string) {
  const rows: { claim: string; url?: string; title?: string; status?: string }[] = [];
  const section = md.split(/^## /m).find((s) => /^Facts used/i.test(s));
  if (!section) return rows;
  for (const line of section.split("\n")) {
    if (!line.startsWith("|") || /^\|\s*-/.test(line) || /\|\s*Line\s*\|/i.test(line)) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length < 4) continue;
    const link = /\[([^\]]+)\]\((https?:[^)]+)\)/.exec(cells[3]!);
    rows.push({ claim: `${cells[0]}: ${cells[1]}`.slice(0, 500), status: cells[2]!.replace(/\*\*/g, "").slice(0, 200), url: link?.[2], title: link?.[1] });
  }
  return rows;
}

export function readStory(dir: string): StoryPackage {
  const found: string[] = [], missing: string[] = [];
  const get = (rel: string) => { const v = read(join(dir, rel)); (v === undefined ? missing : found).push(rel); return v; };
  const story = get("STORY.md") ?? "";
  const y = parseStoryYaml(story);
  const scriptMd = get("SCRIPT.md");
  const emph = get("voice/SCRIPT-emphasis.md");
  const words = get("voice/words.json");
  const lines = get("voice/lines.json");
  const shots = get("shots.json");
  const storyId = (y.story_id || basename(dir)).toLowerCase();
  const hook = /## Premise \/ hook\n([\s\S]*?)\n##/.exec(story)?.[1]?.trim();
  const shotsJson = shots ? JSON.parse(shots) : undefined;
  const registration: ContentRegistration = {
    story_id: storyId,
    working_title: y.title || storyId,
    hook_text: hook?.split("\n")[0]?.slice(0, 500),
    narration_style: y.voice ? y.voice.split(" ")[0] : undefined,
    animation_style: "2D toon cards in inked 3D world (Remotion/three.js)",
    source_repo: "Evan-Wheeler3/claude-animated-shorts",
    source_path: `videos/${basename(dir)}`,
    sources: parseFactTable(story),
    attributes: { script_status: y.script_status, target_duration_seconds: y.target_duration_seconds, research: y.research },
  };
  return {
    registration,
    script: scriptMd ? { script_text: scriptMd, emphasis_text: emph } : undefined,
    timeline: {
      fps: shotsJson?.fps ?? 30,
      words: words ? normalizeWords(JSON.parse(words)) : [],
      lines: lines ? JSON.parse(lines) : [],
      shots: shotsJson?.shots ?? (Array.isArray(shotsJson) ? shotsJson : []),
      events: [],
    },
    found, missing,
  };
}
