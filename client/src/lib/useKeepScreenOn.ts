import { useEffect } from 'react';

// While `on`, the phone's screen does not go to sleep: many phones stop a page's microphone and sound soon after the screen does (the
// host of a live speaks for minutes without touching it). Where the phone has no such thing, or refuses, nothing changes.

type Lock = { release: () => Promise<void> };

export function useKeepScreenOn(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    let lock: Lock | null = null;
    let gone = false;
    const ask = async () => {
      try {
        const nav = navigator as unknown as { wakeLock?: { request: (type: 'screen') => Promise<Lock> } };
        const got = await nav.wakeLock?.request('screen');
        if (gone) void got?.release().catch(() => {});
        else lock = got ?? null;
      } catch {
        /* the phone may refuse: the live still works */
      }
    };
    void ask();
    // The lock is lost when the page goes out of sight: asked for again when it comes back.
    const again = () => {
      if (document.visibilityState === 'visible') void ask();
    };
    document.addEventListener('visibilitychange', again);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', again);
      void lock?.release().catch(() => {});
    };
  }, [on]);
}
