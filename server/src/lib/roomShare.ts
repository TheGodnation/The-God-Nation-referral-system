// Everybody in the Meditation and Prayer Room asks for the same room every few seconds, and a new message in an assembly's chat makes
// every open phone ask at the same moment. What is the same for all of them (the voices, the words, the comments, the messages ...) is
// read once and shared for a second, so that a full room or chat costs the server little more than one person in it. What belongs to
// one person (their presence, their reactions, what they may see) is always read and decided for them.

/** Reads something once: the same name gives the same answer. */
export type ReadOnce = <T>(name: string, read: () => Promise<T>) => Promise<T>;

const KEEP_MS = 1000;

export function readOnce(): ReadOnce {
  const answers = new Map<string, Promise<unknown>>();
  return <T>(name: string, read: () => Promise<T>) => {
    const known = answers.get(name) as Promise<T> | undefined;
    if (known) return known;
    const asked = read();
    answers.set(name, asked);
    // A failed reading is not kept: the next phone asks again.
    asked.catch(() => answers.delete(name));
    return asked;
  };
}

const rooms = new Map<string, { until: number; once: ReadOnce }>();

/** The readings shared by the phones in this room or chat (its id) at this moment. ROOM_SHARE=off (server setting) reads everything for each phone, as before. */
export function sharedReads(eventId: string, now = Date.now()): ReadOnce {
  if (process.env.ROOM_SHARE === 'off') return readOnce();
  const current = rooms.get(eventId);
  if (current && current.until > now) return current.once;
  for (const [id, r] of rooms) if (r.until <= now) rooms.delete(id);
  const once = readOnce();
  rooms.set(eventId, { until: now + KEEP_MS, once });
  return once;
}

/** Something changed in the room or chat: the next phone reads it anew. */
export function forgetSharedReads(eventId: string): void {
  rooms.delete(eventId);
}
