import { useEffect, useRef, useState } from 'react';
import { bringToPhone } from '../../lib/audioOnPhone';

// One sound player for a whole card (the prayer card's joined prayer, instruction and topic recordings): a single audio element, kept
// for the life of the card. Its first tap is what a phone needs to allow it to play, so afterwards the sound can start by itself the
// moment a recording has come onto the phone (an iPhone refuses to start a sound that no finger asked for). A recording already on the
// phone starts inside the tap itself.

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused';

export interface PlayerView {
  status: PlayerStatus;
  /** How much of the recording has come onto the phone (0-99), or -1 when that is not known. */
  loadPercent: number;
  time: number;
  duration: number;
  rate: number;
}

export const RATES = [1, 1.25, 1.5, 2] as const;

// A tenth of a second of silence: played inside the tap to unlock the player while the real recording is still coming.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';

interface Entry {
  at: number;
  src: Promise<string>;
  value?: string;
}

/** A recording brought onto the phone stays good for this long (its link may be gone by then, but the copy on the phone is not). */
const READY_MS = 30 * 60_000;

export function usePlayer(onEnded?: (key: string) => void) {
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  const el = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<{ key: string | null; status: PlayerStatus; time: number; duration: number; rate: number }>({ key: null, status: 'idle', time: 0, duration: 0, rate: 1 });
  // Recordings coming onto the phone: percent, or -1 when not known.
  const [coming, setComing] = useState<Record<string, number>>({});
  const entries = useRef<Map<string, Entry>>(new Map());
  const copies = useRef<string[]>([]);
  const wanted = useRef<string | null>(null);
  const unlocking = useRef(false);
  const rate = useRef(1);

  const element = () => {
    if (el.current) return el.current;
    const a = new Audio();
    a.preload = 'auto';
    a.onplay = () => {
      if (unlocking.current) return;
      setState((s) => (s.key === wanted.current ? { ...s, status: 'playing' } : s));
    };
    a.onpause = () => {
      if (unlocking.current || a.ended) return;
      setState((s) => (s.key === wanted.current && s.status !== 'idle' ? { ...s, status: 'paused' } : s));
    };
    a.ontimeupdate = () => {
      if (unlocking.current) return;
      setState((s) => (s.key === wanted.current ? { ...s, time: a.currentTime } : s));
    };
    const meta = () => {
      if (unlocking.current) return;
      if (Number.isFinite(a.duration) && a.duration > 0) setState((s) => (s.key === wanted.current ? { ...s, duration: a.duration } : s));
    };
    a.onloadedmetadata = meta;
    a.ondurationchange = meta;
    a.onended = () => {
      if (unlocking.current) return;
      const finished = wanted.current;
      setState((s) => (s.key === finished ? { ...s, status: 'idle', time: 0 } : s));
      if (finished) endedRef.current?.(finished);
    };
    el.current = a;
    return a;
  };

  useEffect(
    () => () => {
      el.current?.pause();
      copies.current.forEach((u) => URL.revokeObjectURL(u));
    },
    [],
  );

  /** Gets a recording onto the phone (once; a copy is kept), showing how far it has come. */
  const prepare = (key: string, link: () => Promise<string>): Entry => {
    const old = entries.current.get(key);
    if (old && Date.now() - old.at < READY_MS) return old;
    setComing((c) => ({ ...c, [key]: -1 }));
    const entry: Entry = { at: Date.now(), src: Promise.resolve('') };
    entry.src = (async () => {
      const url = await link();
      const local = await bringToPhone(url, (p) => setComing((c) => (key in c ? { ...c, [key]: p } : c)));
      if (local) copies.current.push(local);
      entry.value = local ?? url;
      return entry.value;
    })();
    const done = () =>
      setComing((c) => {
        const n = { ...c };
        delete n[key];
        return n;
      });
    entry.src.then(done, () => {
      entries.current.delete(key);
      done();
    });
    entries.current.set(key, entry);
    return entry;
  };
  const prefetch = (key: string, link: () => Promise<string>) => {
    void prepare(key, link).src.catch(() => {});
  };

  /** The tap on a recording: start it, pause it, or continue it. */
  const toggle = (key: string, link: () => Promise<string>, hintMs: number, onFail?: () => void) => {
    const a = element();
    if (state.key === key && state.status === 'playing') {
      a.pause();
      return;
    }
    if (state.key === key && state.status === 'paused') {
      void a.play().catch(() => onFail?.());
      return;
    }
    // Another recording (or this one, from its start).
    unlocking.current = true;
    a.pause();
    wanted.current = key;
    setState({ key, status: 'loading', time: 0, duration: hintMs / 1000, rate: rate.current });
    const entry = prepare(key, link);
    const start = (src: string) => {
      unlocking.current = false;
      a.src = src;
      a.playbackRate = rate.current;
      a.currentTime = 0;
      void a.play().catch(() => {
        setState((s) => (s.key === key ? { ...s, status: 'paused' } : s));
        onFail?.();
      });
    };
    if (entry.value) {
      start(entry.value);
    } else {
      // Not on the phone yet: this tap unlocks the player, and the recording starts by itself when it has come.
      a.src = SILENCE;
      void a.play().catch(() => {});
      entry.src.then(
        (src) => {
          if (wanted.current === key) start(src);
        },
        () => {
          if (wanted.current !== key) return;
          unlocking.current = false;
          setState({ key: null, status: 'idle', time: 0, duration: 0, rate: rate.current });
          onFail?.();
        },
      );
    }
  };

  const seek = (seconds: number) => {
    const a = el.current;
    if (!a) return;
    const max = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : state.duration;
    a.currentTime = Math.max(0, Math.min(seconds, max || seconds));
    setState((s) => ({ ...s, time: a.currentTime }));
  };
  const skip = (delta: number) => seek((el.current?.currentTime ?? 0) + delta);
  const cycleRate = () => {
    rate.current = RATES[(RATES.indexOf(rate.current as (typeof RATES)[number]) + 1) % RATES.length];
    if (el.current) el.current.playbackRate = rate.current;
    setState((s) => ({ ...s, rate: rate.current }));
  };
  const stop = () => {
    unlocking.current = false;
    wanted.current = null;
    el.current?.pause();
    setState({ key: null, status: 'idle', time: 0, duration: 0, rate: rate.current });
  };

  /** What the screen shows for one recording. */
  const view = (key: string, hintMs: number): PlayerView => {
    const mine = state.key === key;
    return {
      status: mine ? state.status : 'idle',
      loadPercent: key in coming ? coming[key] : -1,
      time: mine ? state.time : 0,
      duration: mine && state.duration > 0 ? state.duration : hintMs / 1000,
      rate: state.rate,
    };
  };

  return { toggle, prefetch, seek, skip, cycleRate, stop, view, coming, active: state.key };
}
