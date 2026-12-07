import type { MailRecord } from "./mail-model";

const idPattern = /^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+>$/;
const maxReferences = 32;

export function canonicalMailThreadId(value: unknown): string | null {
  return typeof value === "string" && value.length <= 255 && idPattern.test(value) &&
    value.endsWith(">") ? value : null;
}

export function mailThreadReferences(values: readonly string[]): string[] {
  // Discard unsupported tokens rather than pulling IDs out of comments or broken fields.
  const ids = new Set<string>();
  for (const value of values) {
    if (!value || value.length > 8192) continue;
    const parsed = value.trim().split(/[ \t]+/).map(canonicalMailThreadId);
    if (parsed.length > maxReferences || parsed.some(id => id === null)) continue;
    for (const id of parsed) if (id && ids.size < maxReferences) ids.add(id);
  }
  return [...ids];
}

export function inboxMailIdentity(item: MailRecord): string {
  return JSON.stringify([item.account, item.uidValidity, item.uid]);
}

/** Read-only graph of visible cached headers for the active account and mailbox generation. */
export function organizeInboxThreads(
  account: string | null,
  messages: readonly MailRecord[],
): Map<string, readonly MailRecord[]> {
  const related = new Map<string, readonly MailRecord[]>();
  if (!account) return related;
  const byValidity = new Map<number, MailRecord[]>();
  for (const message of messages) {
    if (message.account !== account) continue;
    const group = byValidity.get(message.uidValidity) ?? [];
    group.push(message);
    byValidity.set(message.uidValidity, group);
  }
  for (const group of byValidity.values()) {
    const idIndex = new Map<string, number | null>();
    const edges = group.map(() => new Set<number>());
    for (const [i, message] of group.entries()) {
      const id = canonicalMailThreadId(message.messageId);
      if (id) idIndex.set(id, idIndex.has(id) ? null : i);
    }
    for (const [i, message] of group.entries()) {
      const ownId = canonicalMailThreadId(message.messageId);
      if (!ownId || idIndex.get(ownId) !== i) continue;
      for (const value of (message.threadReferences ?? []).slice(0, maxReferences)) {
        const id = canonicalMailThreadId(value);
        const target = id ? idIndex.get(id) : undefined;
        if (typeof target !== "number" || target === i) continue;
        edges[i].add(target);
        edges[target].add(i);
      }
    }
    const visited = new Set<number>();
    for (const [i] of group.entries()) {
      if (visited.has(i) || !edges[i].size) continue;
      const queue = [i];
      visited.add(i);
      for (let k = 0; k < queue.length; k++) {
        for (const next of edges[queue[k]]) {
          if (!visited.has(next)) { visited.add(next); queue.push(next); }
        }
      }
      const members = queue.map(index => group[index]).sort((a, b) => a.uid - b.uid);
      for (const member of members) related.set(inboxMailIdentity(member), members);
    }
  }
  return related;
}
