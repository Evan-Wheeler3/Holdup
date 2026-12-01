import { describe, expect, it } from "vitest";
import { analyticsDay } from "../src/analytics/collector.js";

describe("analytics day boundary", () => {
  it("uses the Pacific calendar day, so evening uploads keep their publish day", () => {
    // "Stupid Phil Won't Leave!": 8:26 pm Pacific on 18 Nov = 04:26 UTC on 19 Nov. YouTube reports its launch-day
    // views under 2026-11-18; starting the backfill at the UTC date lost ~1,250 of its 1,786 views.
    expect(analyticsDay(new Date("2026-11-19T04:26:38Z"))).toBe("2026-11-18");
    expect(analyticsDay(new Date("2026-11-15T18:00:00Z"))).toBe("2026-11-15");
  });
});
