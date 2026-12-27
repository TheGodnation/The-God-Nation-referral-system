import type { ServerMessage } from './chatStore';

// The messages on the screen: the newest ones kept on the phone, together with the older ones brought in by scrolling back; and which
// of them were really seen (the "unread" number goes down only as messages come on the screen, as on the website). Pure logic.

const at = (m: ServerMessage) => Date.parse(m.createdAt);
const byTime = (a: ServerMessage, b: ServerMessage) => at(a) - at(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Both lists as one, oldest first; where both have a message, the phone's kept copy (the fresher one) wins. */
export function mergeThread(older: ServerMessage[], kept: ServerMessage[]): ServerMessage[] {
  if (older.length === 0) return kept;
  const byId = new Map(older.map((m) => [m.id, m]));
  for (const m of kept) byId.set(m.id, m);
  return [...byId.values()].sort(byTime);
}

/** A message somebody wrote (not the "joined" lines or a card posted by the system), by someone else: what the server counts as unread. */
const counts = (m: ServerMessage) => !(m as Record<string, unknown>).kind && !(m as Record<string, unknown>).isOwn;

/** The ids of the unread messages, oldest first: the newest `count` written by others. Shorter than `count` when not all are here yet. */
export function unreadIds(messages: ServerMessage[], count: number): string[] {
  const out: string[] = [];
  for (let i = messages.length - 1; i >= 0 && out.length < count; i -= 1) if (counts(messages[i])) out.push(messages[i].id);
  return out.reverse();
}

/** How far the member has read: the last of the unread seen without skipping any, and what stays unread. */
export function readSoFar(unread: string[], seen: ReadonlySet<string>): { upTo: string | null; rest: string[] } {
  let n = 0;
  while (n < unread.length && seen.has(unread[n])) n += 1;
  return { upTo: n ? unread[n - 1] : null, rest: unread.slice(n) };
}
