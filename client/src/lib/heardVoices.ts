// The voice messages this phone has played to the end (their ids): the questions of a scripture teaching open at once for whoever has
// listened to it in the chat. Kept on this phone only; when it cannot be kept, the questions' own page lets the person listen there.

const KEY = 'chat:heard';
const KEEP = 200;
const read = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export function noteHeard(id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...read().filter((x) => x !== id)].slice(0, KEEP)));
  } catch {
    /* no room, or not allowed: nothing is lost but the memory of it */
  }
}
export const wasHeard = (id: string): boolean => read().includes(id);
