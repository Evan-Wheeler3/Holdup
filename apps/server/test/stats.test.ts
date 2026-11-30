import { describe, expect, it } from "vitest";
import { evaluate, hodgesLehmann, mannWhitney, median, normCdf } from "../src/learning/stats.js";

describe("statistics", () => {
  it("normal CDF", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 5);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3);
  });
  it("median and Hodges–Lehmann", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(hodgesLehmann([10, 11, 12], [1, 2, 3])).toBe(9);
  });
  it("Mann–Whitney detects clear separation and not identical groups", () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8], b = [11, 12, 13, 14, 15, 16, 17, 18];
    expect(mannWhitney(b, a).p).toBeLessThan(0.01);
    expect(mannWhitney([1, 2, 3, 4, 5], [1, 2, 3, 4, 5]).p).toBeGreaterThan(0.9);
  });
  it("refuses a verdict below minimum sample size", () => {
    expect(evaluate([1, 2], [100, 200], { minPerArm: 5, look: 1 }).verdict).toBe("insufficient_evidence");
  });
  it("one viral outlier does not create a win", () => {
    const control = [1000, 1100, 900, 1200, 1050, 950];
    const treatment = [1000, 1080, 920, 1150, 990, 500000];
    const r = evaluate(control, treatment, { minPerArm: 5, look: 1 });
    expect(r.verdict).toBe("inconclusive");
    expect(r.stats!.outliers.length).toBe(1);
  });
  it("alpha shrinks with each look (peeking guard)", () => {
    const control = [100, 110, 105, 98, 102, 99], treatment = [130, 125, 140, 128, 135, 131];
    const first = evaluate(control, treatment, { minPerArm: 5, look: 1 });
    const many = evaluate(control, treatment, { minPerArm: 5, look: 1000 });
    expect(first.verdict).toBe("supported");
    expect(many.stats!.alpha_used).toBeCloseTo(0.00005);
    expect(many.verdict).toBe("inconclusive");
  });
});
