import { describe, expect, it } from "vitest";
import { ownText, parseReply, verifySenderAuth } from "../src/approvals/parser.js";

const C = "HU-K3Q9-7MPX";

describe("approval reply parser", () => {
  it("parses the documented commands", () => {
    expect(parseReply(`APPROVE ${C}`)).toEqual({ ok: true, command: { action: "approve", code: C, platforms: null } });
    expect(parseReply(`approve ${C.toLowerCase()}`)).toMatchObject({ ok: true, command: { action: "approve", code: C } });
    expect(parseReply(`APPROVE ${C} YOUTUBE ONLY`)).toEqual({ ok: true, command: { action: "approve", code: C, platforms: ["youtube"] } });
    expect(parseReply(`APPROVE ${C} youtube, facebook only`)).toMatchObject({ ok: true, command: { platforms: ["youtube", "facebook"] } });
    expect(parseReply(`HOLD ${C}`)).toEqual({ ok: true, command: { action: "hold", code: C } });
    expect(parseReply(`REJECT ${C}: not funny`)).toEqual({ ok: true, command: { action: "reject", code: C, reason: "not funny" } });
    expect(parseReply(`REVISE ${C}: make the hook shorter\nand fix the ending`)).toEqual({ ok: true, command: { action: "revise", code: C, instructions: "make the hook shorter\nand fix the ending" } });
  });

  it("ignores quoted history and signatures", () => {
    const body = `APPROVE ${C}\n\nSent from my iPhone\n\nOn Mon, 1 Dec 2026, Hold Up <x@y> wrote:\n> REJECT ${C}\n> APPROVE HU-AAAA-BBBB`;
    expect(parseReply(body)).toMatchObject({ ok: true, command: { action: "approve" } });
    expect(ownText(`hello\n-- \nsig REJECT`)).toBe("hello");
  });

  it("treats ambiguous replies as needing clarification", () => {
    expect(parseReply("yes looks good")).toMatchObject({ ok: false, reason: "no_command" });
    expect(parseReply(`APPROVE ${C}\nREJECT ${C}`)).toMatchObject({ ok: false, reason: "multiple_commands" });
    expect(parseReply(`APPROVE ${C} looks great!`)).toMatchObject({ ok: false, reason: "ambiguous" });
    expect(parseReply(`APPROVE please ${C}`)).toMatchObject({ ok: false, reason: "ambiguous" });
    expect(parseReply(`APPROVE ${C} MYSPACE ONLY`)).toMatchObject({ ok: false, reason: "unknown_platform" });
    expect(parseReply(`REVISE ${C}`)).toMatchObject({ ok: false, reason: "missing_instructions" });
    expect(parseReply(`APPROVE ${C}\nalso see HU-AAAA-BBBB`)).toMatchObject({ ok: false, reason: "ambiguous" });
    expect(parseReply(`APPROVE ${C}`, "HU-ZZZZ-ZZZZ")).toMatchObject({ ok: false, reason: "code_mismatch" });
  });

  it("does not treat commands embedded mid-sentence as commands", () => {
    expect(parseReply(`I don't want you to APPROVE ${C} yet`)).toMatchObject({ ok: false, reason: "no_command" });
  });
});

describe("sender authentication", () => {
  const owner = "owner@gmail.com";
  it("accepts DMARC pass from the trusted receiver", () => {
    expect(verifySenderAuth(["mx.google.com; dkim=pass header.i=@gmail.com header.s=x; spf=pass smtp.mailfrom=owner@gmail.com; dmarc=pass (p=NONE) header.from=gmail.com"], "mx.google.com", owner).ok).toBe(true);
  });
  it("accepts aligned DKIM without DMARC", () => {
    expect(verifySenderAuth(["mx.google.com; dkim=pass header.d=gmail.com; spf=neutral"], "mx.google.com", owner).ok).toBe(true);
  });
  it("rejects spoofed headers from untrusted servers and failures", () => {
    expect(verifySenderAuth(["evil.example; dkim=pass header.d=gmail.com; dmarc=pass"], "mx.google.com", owner).ok).toBe(false);
    expect(verifySenderAuth(["mx.google.com; dkim=fail; spf=fail; dmarc=fail"], "mx.google.com", owner).ok).toBe(false);
    expect(verifySenderAuth(["mx.google.com; dkim=pass header.d=attacker.com; spf=pass"], "mx.google.com", owner).ok).toBe(false);
    expect(verifySenderAuth([], "mx.google.com", owner).ok).toBe(false);
  });
});
