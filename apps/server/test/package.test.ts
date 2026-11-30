import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractPackage } from "../src/content/package.js";
import { registerContent, registerRender, setTimeline, addScriptRevision } from "../src/content/service.js";
import { closeDb, db } from "../src/db/pool.js";
import { ready, testVideo, uniq } from "./helpers.js";

beforeAll(ready);
afterAll(closeDb);

describe("production package", () => {
  it("registers script revisions without duplicates", async () => {
    const c = await registerContent({ story_id: uniq("pkg"), working_title: "Pkg" }, "test");
    const a = await addScriptRevision(c.code, { script_text: "Line one." }, "test");
    const b = await addScriptRevision(c.code, { script_text: "Line one." }, "test");
    const d = await addScriptRevision(c.code, { script_text: "Line one, revised." }, "test");
    expect(a.duplicate).toBe(false); expect(b.duplicate).toBe(true); expect(d.revision_no).toBe(2);
  });

  it("extracts timestamped frames, spaced motion samples, clips and a contact sheet", async () => {
    const c = await registerContent({ story_id: uniq("pkg"), working_title: "Pkg", sources: [{ claim: "x", url: "https://example.com", status: "CONFIRMED" }] }, "test");
    await setTimeline(c.code, {
      fps: 30,
      words: [{ word: "Hello", line: "L01", start: 0, end: 0.4 }, { word: "world", line: "L01", start: 0.4, end: 0.9 }],
      lines: [{ line: "L01", text: "Hello world", start: 0, end: 0.9 }],
      shots: [{ id: 1, a: 0, b: 60 }, { id: 2, a: 60, b: 120 }],
      events: [{ kind: "transition", start_s: 2, label: "cut" }],
    }, "test");
    const r = await registerRender(c.code, testVideo("pkg", 4, "purple"), "test", { durationSeconds: 4 });
    const again = await registerRender(c.code, testVideo("pkg", 4, "purple"), "test");
    expect(again.created).toBe(false);
    const out = await extractPackage(r.version.id);
    expect(out.counts.frame).toBe(2);
    expect(out.counts.motion_frames).toBe(12);
    expect(out.counts.motion_clip).toBe(2);
    expect(out.counts.contact_sheet).toBe(1);
    expect(out.counts.scene_change).toBeGreaterThanOrEqual(1); // the synthetic video switches at 2 s
    const samples = (await db().query(`SELECT timestamp_s, sampling_interval_s, shot_ref FROM assets WHERE content_id=$1 AND kind='motion_frames' AND shot_ref='1' ORDER BY timestamp_s`, [c.id])).rows;
    expect(samples).toHaveLength(6);
    expect(Number(samples[0].timestamp_s)).toBeCloseTo(1 / 6, 2); // first sample centred in its interval
    expect(Number(samples[5].timestamp_s)).toBeGreaterThan(1.7); // spans the whole shot, not adjacent frames
    expect(Number(samples[0].sampling_interval_s)).toBeCloseTo(2 / 6, 3);
    // idempotent re-run adds nothing
    await extractPackage(r.version.id);
    const n = (await db().query(`SELECT count(*)::int n FROM assets WHERE content_id=$1 AND kind='motion_frames'`, [c.id])).rows[0].n;
    expect(n).toBe(12);
  });
});

describe("timeline/render mismatch", () => {
  it("samples only in-range shots and reports the mismatch instead of failing", async () => {
    const c = await registerContent({ story_id: uniq("mm"), working_title: "Mismatch" }, "test");
    await setTimeline(c.code, { fps: 30, shots: [{ id: 1, a: 0, b: 60 }, { id: 2, a: 60, b: 900 }, { id: 3, a: 900, b: 1700 }] }, "test");
    const r = await registerRender(c.code, testVideo("pkg", 4, "purple"), "test");
    const out = await extractPackage(r.version.id);
    expect(out.counts.frame).toBe(2);
    expect(out.warnings.join(" ")).toMatch(/do not match/);
  });
});
