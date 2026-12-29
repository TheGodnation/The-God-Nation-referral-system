import { useEffect, useRef } from 'react';
import { liveApi } from './liveEvent';
import type { SoundReport } from './liveSoundReport';

// While connected to a live: tells the server every 10 seconds that this person is here (the host's list of who is listening), and how
// the sound is on this phone (see liveSoundReport.ts).

export function useLiveBeat(eventId: string, connected: boolean, hostId: string | undefined, report?: (hostId: string) => Promise<SoundReport | null>): void {
  const ref = useRef({ hostId, report });
  ref.current = { hostId, report };
  useEffect(() => {
    if (!connected) return undefined;
    const beat = async () => {
      let sound: SoundReport | null = null;
      try {
        sound = (await ref.current.report?.(ref.current.hostId ?? '')) ?? null;
      } catch {
        /* the sound report is best effort: being here is still said */
      }
      await (sound ? liveApi.here(eventId, sound) : liveApi.here(eventId)).catch(() => {});
    };
    void beat();
    const timer = window.setInterval(() => void beat(), 10_000);
    return () => window.clearInterval(timer);
  }, [connected, eventId]);
}
