// Tiny in-memory counters for the health note. No imports on purpose, so any file can use them without a circular import.
// They are written into the database every hour (and when the server is told to stop) by lib/healthWatch.ts.

export interface HealthCounts {
  pushSent: number;
  pushFailed: number;
  livePeak: number;
}

let counts: HealthCounts = { pushSent: 0, pushFailed: 0, livePeak: 0 };

export function notePush(sent: number, failed: number): void {
  counts.pushSent += sent;
  counts.pushFailed += failed;
}

export function noteLiveConnections(n: number): void {
  if (n > counts.livePeak) counts.livePeak = n;
}

export function peekCounts(): HealthCounts {
  return { ...counts };
}

/** Returns what was counted and starts again from zero. */
export function takeCounts(): HealthCounts {
  const taken = counts;
  counts = { pushSent: 0, pushFailed: 0, livePeak: 0 };
  return taken;
}
