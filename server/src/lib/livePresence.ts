// Who is listening to a live event right now, from the pages' own heartbeat (every 20 seconds or so): provider-independent, kept in memory
// (a restart empties it and the pages fill it again within seconds).
const HERE_MS = 50_000;
const here = new Map<string, Map<string, number>>();

export function markHere(eventId: string, personId: string, now = Date.now()): void {
  let m = here.get(eventId);
  if (!m) {
    m = new Map();
    here.set(eventId, m);
    if (here.size > 300) here.delete(here.keys().next().value as string);
  }
  m.set(personId, now);
}

export function hereNow(eventId: string, now = Date.now()): string[] {
  const m = here.get(eventId);
  if (!m) return [];
  const out: string[] = [];
  for (const [id, at] of m) {
    if (now - at <= HERE_MS) out.push(id);
    else m.delete(id);
  }
  return out;
}

export function forgetEvent(eventId: string): void {
  here.delete(eventId);
}
