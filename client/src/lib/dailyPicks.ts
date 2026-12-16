// A visitor's picks on the shared day (/daily/:id) are kept on their phone for a week, so that once they join or sign in their first
// answers are registered as their one try at that day (decided by the central admin on 16 December 2026). The picks are in the
// book's own order (the letters of the shared page), never the member's shuffled order.
export type DailyPick = 'A' | 'B' | 'C';
const KEY = 'godnation:daily-picks:';
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export function saveDailyPicks(dayId: string, choices: DailyPick[]): void {
  try {
    localStorage.setItem(KEY + dayId, JSON.stringify({ choices, at: Date.now() }));
  } catch {
    /* private mode: the visitor can still see the score, only the later registering is lost */
  }
}

export function loadDailyPicks(dayId: string): DailyPick[] | null {
  try {
    const raw = localStorage.getItem(KEY + dayId);
    if (!raw) return null;
    const v = JSON.parse(raw) as { choices?: unknown; at?: unknown };
    const ok = Array.isArray(v.choices) && v.choices.length === 5 && v.choices.every((c) => c === 'A' || c === 'B' || c === 'C');
    if (!ok || typeof v.at !== 'number' || Date.now() - v.at > KEEP_MS) {
      localStorage.removeItem(KEY + dayId);
      return null;
    }
    return v.choices as DailyPick[];
  } catch {
    return null;
  }
}

export function clearDailyPicks(dayId: string): void {
  try {
    localStorage.removeItem(KEY + dayId);
  } catch {
    /* nothing to clear */
  }
}
