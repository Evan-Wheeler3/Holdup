import { describe, expect, it } from "vitest";
import { bucketKey } from "../src/jobs/scheduler.js";
import { offsetLabel } from "../src/analytics/collector.js";
import { backoffSeconds } from "../src/jobs/queue.js";

describe("scheduler buckets", () => {
  it("minute buckets are stable within a minute", () => {
    const r = { type: "x", everyMinutes: 1 };
    expect(bucketKey(r, new Date("2026-12-01T10:00:05Z"))!.key).toBe(bucketKey(r, new Date("2026-12-01T10:00:55Z"))!.key);
  });
  it("daily jobs only enqueue after their time and catch up once on wake", () => {
    const r = { type: "d", everyMinutes: 1440, atMinuteOfDayUtc: 600 };
    expect(bucketKey(r, new Date("2026-12-01T09:59:00Z"))).toBeNull();
    expect(bucketKey(r, new Date("2026-12-01T10:01:00Z"))!.key).toBe("d:2026-12-01");
    expect(bucketKey(r, new Date("2026-12-01T23:00:00Z"))!.key).toBe("d:2026-12-01");
  });
  it("labels and backoff", () => {
    expect(offsetLabel(60)).toBe("1h");
    expect(offsetLabel(2160)).toBe("36h");
    expect(offsetLabel(10080)).toBe("7d");
    expect(backoffSeconds(1)).toBe(30);
    expect(backoffSeconds(10)).toBe(6 * 3600);
  });
});
