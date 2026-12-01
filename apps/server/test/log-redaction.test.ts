import { describe, expect, it } from "vitest";
import { redactUrl } from "../src/api/app.js";

describe("request log URL redaction", () => {
  it("keeps the path and parameter names but never the values (OAuth codes, review tokens)", () => {
    expect(redactUrl("/api/oauth/callback/youtube?state=abc&iss=https://accounts.google.com&code=4/0Secret"))
      .toBe("/api/oauth/callback/youtube?state=[redacted]&iss=[redacted]&code=[redacted]");
    expect(redactUrl("/review/HU-K3Q9-7MPX?t=signed.token")).toBe("/review/HU-K3Q9-7MPX?t=[redacted]");
  });

  it("leaves URLs without a query unchanged", () => {
    expect(redactUrl("/api/health")).toBe("/api/health");
  });
});
