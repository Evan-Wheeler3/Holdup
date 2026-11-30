import { describe, expect, it } from "vitest";
import { detect, retentionAt, toSeconds } from "../src/diagnostics/retention.js";

function curve(fn: (t: number) => number, duration: number) {
  return toSeconds(Array.from({ length: 101 }, (_, i) => ({ t_ratio: i / 100, audience_watch_ratio: fn((i / 100) * duration) })), duration);
}

describe("retention detection", () => {
  it("interpolates", () => {
    const s = [{ t: 0, r: 1 }, { t: 10, r: 0.5 }];
    expect(retentionAt(s, 5)).toBeCloseTo(0.75);
  });
  it("finds a cliff at ~10 s and labels it as an observation", () => {
    const d = 40;
    const s = curve((t) => (t < 10 ? 0.9 - t * 0.01 : 0.65 - (t - 10) * 0.005), d);
    const f = detect(s, d, "percent_1");
    const drop = f.find((x) => x.type === "significant_drop");
    expect(drop).toBeTruthy();
    expect(drop!.at_s).toBeGreaterThan(8);
    expect(drop!.at_s).toBeLessThan(11);
    expect(drop!.confidence).toBe("medium");
  });
  it("flags early abandonment and uses low confidence for coarse data", () => {
    const d = 30;
    const s = curve((t) => (t < 3 ? 1 - t * 0.2 : 0.4 - (t - 3) * 0.005), d);
    const f = detect(s, d, "coarse");
    expect(f.some((x) => x.type === "early_abandonment")).toBe(true);
    expect(f.every((x) => x.confidence === "low")).toBe(true);
  });
  it("detects rewatch when ratio exceeds 1", () => {
    const d = 20;
    const f = detect(curve((t) => 1.2 - t * 0.01, d), d, "percent_1");
    expect(f.some((x) => x.type === "rewatch")).toBe(true);
  });
});
