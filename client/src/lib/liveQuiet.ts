import { useEffect, useSyncExternalStore } from 'react';

// While someone records in the prayer room (what they understood, a prayer point), the live goes quiet on their own phone, so that its
// sound is not in their recording. Everybody else goes on hearing it.

let recording = 0;
const listeners = new Set<() => void>();
const changed = (by: number) => {
  recording += by;
  listeners.forEach((l) => l());
};

/** The live is quiet on this phone for as long as `active` is true. */
export function useQuietWhile(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    changed(1);
    return () => changed(-1);
  }, [active]);
}

export function useLiveQuiet(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, () => recording > 0, () => false);
}
