import { afterEach, describe, expect, it } from "vitest";
import { inboxSearchQuery } from "../src/approvals/inbound.js";
import { setConfigForTests } from "../src/config.js";

describe("mailbox poll candidate filter", () => {
  afterEach(() => setConfigForTests({}));

  it("same-mailbox mode only opens unseen mail from the owner (the rest of a real inbox is never touched)", () => {
    setConfigForTests({ OWNER_EMAIL: "Owner@Example.com", IMAP_USER: "owner@example.com" });
    expect(inboxSearchQuery()).toEqual({ seen: false, from: "Owner@Example.com" });
  });

  it("dedicated-mailbox mode opens every unseen message", () => {
    setConfigForTests({ OWNER_EMAIL: "owner@example.com", IMAP_USER: "studio.mailbox@example.com" });
    expect(inboxSearchQuery()).toEqual({ seen: false });
  });
});
