import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useLivePoke } from './liveLine';

// The live captions of an event: the lines come from the server (a few seconds behind the voice) and each reader chooses the language they
// read them in (English, French, or off). The choice is remembered on this phone.

export interface Caption { id: number; speakerPersonId: string; speakerName: string; lang: 'en' | 'fr'; original: string; en: string; fr: string; createdAt: string }
export type CaptionChoice = 'en' | 'fr' | 'off';

const KEY = 'live-caption-choice';
const MAX_KEPT = 60;

export function readChoice(fallback: 'en' | 'fr'): CaptionChoice {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'en' || v === 'fr' || v === 'off' ? v : fallback;
  } catch {
    return fallback;
  }
}

export function useCaptionChoice(fallback: 'en' | 'fr'): [CaptionChoice, (c: CaptionChoice) => void] {
  const [choice, setChoice] = useState<CaptionChoice>(() => readChoice(fallback));
  const set = useCallback((c: CaptionChoice) => {
    setChoice(c);
    try {
      window.localStorage.setItem(KEY, c);
    } catch {
      /* not remembered */
    }
  }, []);
  return [choice, set];
}

export function useLiveCaptions(eventId: string, communityId: string | undefined, enabled: boolean): Caption[] {
  const [lines, setLines] = useState<Caption[]>([]);
  const last = useRef(0);
  const busy = useRef(false);

  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await api.getLive<{ captions: Caption[] }>(`/api/live-events/${encodeURIComponent(eventId)}/captions?after=${last.current}`, { timeoutMs: 8000 });
      if (r.captions.length > 0) {
        last.current = r.captions[r.captions.length - 1].id;
        setLines((cur) => [...cur, ...r.captions].slice(-MAX_KEPT));
      }
    } catch {
      /* the next check tries again */
    } finally {
      busy.current = false;
    }
  }, [eventId]);

  useEffect(() => {
    if (!enabled) return undefined;
    void load();
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [enabled, load]);

  useLivePoke((p) => {
    if (enabled && ((p.k === 'e' && (!communityId || p.id === communityId)) || p.k === '*')) void load();
  });
  return lines;
}
