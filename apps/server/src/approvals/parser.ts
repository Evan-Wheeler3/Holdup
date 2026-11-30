/**
 * Strict parser for approval replies. Only the owner's own new text is considered (quoted history is cut),
 * exactly one command is allowed, and anything ambiguous yields `needs_clarification` — never a guess.
 *
 * Accepted (case-insensitive, command must start a line):
 *   APPROVE <code>
 *   APPROVE <code> YOUTUBE ONLY            APPROVE <code> YOUTUBE, FACEBOOK ONLY
 *   REJECT <code>                          REJECT <code>: <reason>
 *   REVISE <code>: <instructions>          (instructions required; may continue on following lines)
 *   HOLD <code>
 */
export type Command =
  | { action: "approve"; code: string; platforms: string[] | null }
  | { action: "reject"; code: string; reason: string | null }
  | { action: "revise"; code: string; instructions: string }
  | { action: "hold"; code: string };

export type ParseResult =
  | { ok: true; command: Command }
  | { ok: false; reason: "no_command" | "multiple_commands" | "ambiguous" | "missing_instructions" | "unknown_platform" | "code_mismatch"; detail: string };

export const CODE_RE = /HU-[23456789A-HJ-NP-Z]{4}-[23456789A-HJ-NP-Z]{4}/;
const KNOWN_PLATFORMS = ["youtube", "facebook", "instagram", "tiktok", "snapchat"];

/** Remove quoted history, signatures and forwarded content from a plain-text reply. */
export function ownText(body: string): string {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const l = line.trim();
    if (/^>/.test(l)) break;
    if (/^On .{4,200}wrote:\s*$/i.test(l)) break;
    if (/^-{2,}\s*(Original Message|Forwarded message)/i.test(l)) break;
    if (/^(From|Sent|De):\s/i.test(l) && out.length > 0) break;
    if (/^--\s*$/.test(l)) break; // signature delimiter
    if (/^Sent from my /i.test(l)) break;
    if (/^_{5,}$/.test(l)) break;
    out.push(line);
  }
  return out.join("\n").trim();
}

function normalizePlatforms(raw: string): { platforms: string[]; unknown: string[] } {
  const parts = raw.toLowerCase().split(/[\s,&+/]+|\band\b/).map((s) => s.trim()).filter(Boolean);
  const alias: Record<string, string> = { yt: "youtube", "youtube": "youtube", shorts: "youtube", fb: "facebook", facebook: "facebook", reels: "facebook", ig: "instagram", instagram: "instagram", tiktok: "tiktok", snapchat: "snapchat" };
  const platforms: string[] = []; const unknown: string[] = [];
  for (const p of parts) { const n = alias[p]; if (n && KNOWN_PLATFORMS.includes(n)) { if (!platforms.includes(n)) platforms.push(n); } else unknown.push(p); }
  return { platforms, unknown };
}

export function parseReply(body: string, expectedCode?: string): ParseResult {
  const text = ownText(body);
  const lines = text.split("\n");
  const cmdRe = /^\s*\**\s*(APPROVE|REJECT|REVISE|HOLD)\b\s*(.*)$/i;
  const hits = lines.map((l, i) => ({ i, m: cmdRe.exec(l) })).filter((h) => h.m);
  if (hits.length === 0) {
    // A bare yes/ok/approved without the command format is deliberately NOT accepted.
    return { ok: false, reason: "no_command", detail: "No line starts with APPROVE, REJECT, REVISE or HOLD followed by the approval ID." };
  }
  if (hits.length > 1) return { ok: false, reason: "multiple_commands", detail: "More than one command found; send exactly one." };
  const { i, m } = hits[0]!;
  const action = m![1]!.toLowerCase() as Command["action"];
  const rest = m![2]!.replace(/\*+$/, "").trim();
  const codeM = CODE_RE.exec(rest.toUpperCase());
  if (!codeM || rest.toUpperCase().indexOf(codeM[0]) !== 0) {
    return { ok: false, reason: "ambiguous", detail: `The ${action.toUpperCase()} command must be followed immediately by the approval ID (format HU-XXXX-XXXX).` };
  }
  const code = codeM[0];
  if (expectedCode && code !== expectedCode) return { ok: false, reason: "code_mismatch", detail: `Approval ID ${code} does not match this request.` };
  const tail = rest.slice(code.length).trim();
  const otherLines = lines.slice(i + 1).join("\n").trim();
  // Other lines mentioning a different approval code are ambiguous.
  const otherCodes = [...text.toUpperCase().matchAll(new RegExp(CODE_RE.source, "g"))].map((x) => x[0]).filter((c) => c !== code);
  if (otherCodes.length) return { ok: false, reason: "ambiguous", detail: "The reply mentions more than one approval ID." };

  switch (action) {
    case "approve": {
      if (tail === "" || /^[.!]*$/.test(tail)) return { ok: true, command: { action, code, platforms: null } };
      const only = /^[:\-–]?\s*(.+?)\s+ONLY[.!]*$/i.exec(tail);
      if (!only) return { ok: false, reason: "ambiguous", detail: `Unrecognized text after APPROVE ${code}: "${tail.slice(0, 80)}". Use "APPROVE ${code}" or "APPROVE ${code} YOUTUBE ONLY".` };
      const { platforms, unknown } = normalizePlatforms(only[1]!);
      if (unknown.length || platforms.length === 0) return { ok: false, reason: "unknown_platform", detail: `Unknown platform(s): ${unknown.join(", ") || "(none given)"}.` };
      return { ok: true, command: { action, code, platforms } };
    }
    case "hold":
      if (tail && !/^[.!]*$/.test(tail)) return { ok: false, reason: "ambiguous", detail: `Unrecognized text after HOLD ${code}.` };
      return { ok: true, command: { action, code } };
    case "reject": {
      const reason = tail.replace(/^[:\-–]\s*/, "").trim() || otherLines || null;
      return { ok: true, command: { action, code, reason } };
    }
    case "revise": {
      const first = tail.replace(/^[:\-–]\s*/, "").trim();
      const instructions = [first, otherLines].filter(Boolean).join("\n").trim();
      if (!instructions) return { ok: false, reason: "missing_instructions", detail: `REVISE needs instructions: "REVISE ${code}: <what to change>".` };
      return { ok: true, command: { action, code, instructions: instructions.slice(0, 5000) } };
    }
  }
}

/** Parse Authentication-Results headers. Only headers stamped by the trusted receiving server are considered. */
export function verifySenderAuth(authResults: string[], trustedAuthserv: string, fromAddress: string): { ok: boolean; detail: string } {
  const fromDomain = fromAddress.split("@")[1]?.toLowerCase() ?? "";
  const trusted = authResults.filter((h) => h.trim().toLowerCase().startsWith(trustedAuthserv.toLowerCase()));
  if (!trusted.length) return { ok: false, detail: `No Authentication-Results header from ${trustedAuthserv}` };
  // Use the first (top-most, most recently added) trusted header.
  const h = trusted[0]!.toLowerCase();
  const dmarc = /dmarc=pass/.test(h);
  const dkimDomains = [...h.matchAll(/dkim=pass[^;]*?header\.(?:i|d)=@?([a-z0-9.-]+)/g)].map((x) => x[1]!);
  const dkimAligned = dkimDomains.some((d) => d === fromDomain || d.endsWith("." + fromDomain));
  if (dmarc || dkimAligned) return { ok: true, detail: dmarc ? "dmarc=pass" : `dkim=pass aligned (${fromDomain})` };
  return { ok: false, detail: `Neither DMARC pass nor aligned DKIM pass for ${fromDomain}` };
}
