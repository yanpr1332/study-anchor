import { describe, expect, it } from "vitest";
import type { MailRecord } from "./mail-model";
import { inboxMailIdentity, mailThreadReferences, organizeInboxThreads } from "./mail-threads";

const account = "student@example.edu";
function entry(uid: number, id: string, links: string[] = [], patch: Partial<MailRecord> = {}): MailRecord {
  return { account, uidValidity: 7, uid, messageId: id, threadReferences: links,
    subject: "Same subject", from: "Fixture", date: null, receivedAt: "2026-12-01T00:00:00Z", ...patch };
}

describe("inbox conversation hints", () => {
  it("links cached direct and transitive references and leaves unrelated equal subjects alone", () => {
    const a = entry(1, "<a@local>"), b = entry(2, "<b@local>", ["<a@local>"]),
      c = entry(3, "<c@local>", ["<b@local>", "<missing@local>"]),
      d = entry(4, "<d@local>", ["<missing@local>"]);
    const result = organizeInboxThreads(account, [d, c, a, b]);
    expect(result.get(inboxMailIdentity(c))).toEqual([a, b, c]);
    expect(result.has(inboxMailIdentity(d))).toBe(false);
  });

  it("rejects ambiguous, missing, self, different case, other-account and other-generation links", () => {
    const a = entry(1, "<a@local>"), duplicate = entry(2, "<a@local>", ["<b@local>"]),
      b = entry(3, "<b@local>", ["<a@local>", "<B@local>", "<b@local>", "<foreign@local>", "<old@local>"]),
      foreign = entry(4, "<foreign@local>", [], {account:"other@example.edu"}),
      old = entry(5, "<old@local>", [], {uidValidity:6}),
      missing = entry(6, "", ["<b@local>"]);
    expect(organizeInboxThreads(account, [a, duplicate, b, foreign, old, missing]).size).toBe(0);
    expect(organizeInboxThreads(null, [a, b]).size).toBe(0);
  });

  it("bounds reference parsing and does not extract IDs from malformed values or comments", () => {
    expect(mailThreadReferences(["(look <x@local>)", "<a@local>\t<b@local>", "<a@local>"]))
      .toEqual(["<a@local>", "<b@local>"]);
    expect(mailThreadReferences([Array.from({length:33}, (_, i) => "<x" + i + "@local>").join(" ")])).toEqual([]);
  });
});
