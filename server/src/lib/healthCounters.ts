// Tiny in-memory counters for the health note. No imports on purpose, so any file can use them without a circular import.
// They are written into the database every hour (and when the server is told to stop) by lib/healthWatch.ts.

export interface HealthCounts {
  pushSent: number;
  pushFailed: number;
  livePeak: number;
  /** Times the phone app itself stopped with an error (reported at its next opening). */
  appCrashes: number;
  /** How long messages took to reach an open phone: how many within each of ARRIVAL_STEPS (the last: longer than all). */
  arrivals: number[];
}

export const ARRIVAL_STEPS_MS = [500, 1000, 2000, 5000, 10_000, 30_000];
const none = (): HealthCounts => ({ pushSent: 0, pushFailed: 0, livePeak: 0, appCrashes: 0, arrivals: new Array(ARRIVAL_STEPS_MS.length + 1).fill(0) });

let counts: HealthCounts = none();

export function notePush(sent: number, failed: number): void {
  counts.pushSent += sent;
  counts.pushFailed += failed;
}

export function noteAppCrash(): void {
  counts.appCrashes += 1;
}

/** A message reached a phone that was on the live line when it was written, this long after. */
export function noteArrival(ms: number): void {
  const i = ARRIVAL_STEPS_MS.findIndex((step) => ms <= step);
  counts.arrivals[i < 0 ? ARRIVAL_STEPS_MS.length : i] += 1;
}

export function noteLiveConnections(n: number): void {
  if (n > counts.livePeak) counts.livePeak = n;
}

export function peekCounts(): HealthCounts {
  return { ...counts, arrivals: [...counts.arrivals] };
}

/** Returns what was counted and starts again from zero. */
export function takeCounts(): HealthCounts {
  const taken = counts;
  counts = none();
  return taken;
}
