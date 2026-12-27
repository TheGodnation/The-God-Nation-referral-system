import { useEffect, useSyncExternalStore } from 'react';

// What must be silent in the prayer room at a given moment, on this person's own phone only; everybody else goes on hearing it.

/** Something several parts of the page can hold on, and any part can look at. */
function signal() {
  let holding = 0;
  const listeners = new Set<() => void>();
  const changed = (by: number) => {
    holding += by;
    listeners.forEach((l) => l());
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  };
  return {
    useHold(active: boolean): void {
      useEffect(() => {
        if (!active) return undefined;
        changed(1);
        return () => changed(-1);
      }, [active]);
    },
    useHeld: (): boolean => useSyncExternalStore(subscribe, () => holding > 0, () => false),
  };
}

const recording = signal();
/** While someone records (what they understood, a prayer point), the live is silent on their phone, so that it is not in their recording. */
export const useQuietWhile = recording.useHold;
export const useLiveQuiet = recording.useHeld;

const listening = signal();
/** While someone listens to an earlier live teaching, the line of voices of the room is silent on their phone. */
export const useListeningWhile = listening.useHold;
export const useListeningElsewhere = listening.useHeld;
