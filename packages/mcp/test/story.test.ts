import { describe, expect, it } from "vitest";
import { ContentRegistration, Timeline } from "@holdup/contract";
import { normalizeWords, parseFactTable, parseStoryYaml, readStory } from "../src/story.js";

// Fixture copied verbatim from claude-animated-shorts/videos/vasa-warship (real production files).
const DIR = new URL("./fixtures/vasa-warship", import.meta.url).pathname;

describe("story package reader", () => {
  it("reads the real Vasa package into the integration contract", () => {
    const pkg = readStory(DIR);
    expect(pkg.missing).toEqual([]);
    expect(pkg.registration.story_id).toBe("vasa-warship");
    expect(pkg.registration.working_title).toBe("The Warship That Sailed for Twenty Minutes");
    expect(() => ContentRegistration.parse(pkg.registration)).not.toThrow();
    const t = Timeline.parse(pkg.timeline);
    expect(t.words.length).toBeGreaterThan(100);
    expect(t.words[0]).toMatchObject({ word: "Sweden's", start: 0 });
    expect(t.lines[0]!.line).toBe("L01");
    expect(t.shots.length).toBeGreaterThan(20);
    expect(t.shots[0]).toMatchObject({ id: 1, a: 0, b: 64 });
    expect(pkg.script?.script_text.length).toBeGreaterThan(100);
  });
  it("accepts the compact {w,a,b} words.json written by older stories", () => {
    const words = normalizeWords([{ w: "The", a: 0, b: 0.08 }, { word: "road", line: "L01", start: 0.08, end: 0.26 }]);
    const t = Timeline.parse({ fps: 30, words, lines: [], shots: [], events: [] });
    expect(t.words).toEqual([{ word: "The", start: 0, end: 0.08 }, { word: "road", line: "L01", start: 0.08, end: 0.26 }]);
  });
  it("parses the sourced fact table including owner-decision flags", () => {
    const md = require("node:fs").readFileSync(`${DIR}/STORY.md`, "utf8");
    const rows = parseFactTable(md);
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.some((r) => r.status?.includes("UNVERIFIED: owner decision"))).toBe(true);
    expect(rows.find((r) => r.url?.includes("vasamuseet.se"))).toBeTruthy();
    expect(parseStoryYaml(md).script_status).toBe("approved");
  });
});
