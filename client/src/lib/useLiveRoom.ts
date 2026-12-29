import { useCallback, useEffect, useRef, useState } from 'react';
import { makeAdapter, type PassInfo, type RoomAdapter } from './liveRoomAdapters';
import { reportClientError } from './reportError';
import { useKeepScreenOn } from './useKeepScreenOn';

// The sound of a live event: joins with the pass the server gave (through the adapter of the event's sound service), plays what others
// say, and switches this person's microphone on only when the server has given them the turn.

export type RoomStatus = 'idle' | 'connecting' | 'connected' | 'error';

export function useLiveRoom() {
  const adapter = useRef<RoomAdapter | null>(null);
  const [status, setStatus] = useState<RoomStatus>('idle');
  const [talking, setTalking] = useState<Set<string>>(new Set());
  const [micOn, setMicOn] = useState(false);
  const [error, setError] = useState('');
  const [soundBlocked, setSoundBlocked] = useState(false);
  const quiet = useRef(false);
  const setMicRef = useRef<(on: boolean) => Promise<boolean>>(async () => false);

  const leave = useCallback(() => {
    const a = adapter.current;
    adapter.current = null;
    setMicOn(false);
    setSoundBlocked(false);
    setTalking(new Set());
    setStatus('idle');
    if (a) void a.disconnect();
  }, []);

  useEffect(() => leave, [leave]);
  useKeepScreenOn(status === 'connected');

  /** Must run from a tap (the phone only lets a page play sound after one). `freshPass` asks the server for a new pass when one is needed. */
  const join = useCallback(async (pass: PassInfo, opts: { speak: boolean; freshPass?: () => Promise<PassInfo> }) => {
    leave();
    setStatus('connecting');
    setError('');
    let a: RoomAdapter | null = null;
    try {
      a = await makeAdapter(pass.provider ?? 'livekit', {
        onTalking: setTalking,
        onSoundBlocked: setSoundBlocked,
        onDisconnected: () => {
          if (adapter.current === a) {
            adapter.current = null;
            setStatus('idle');
            setMicOn(false);
          }
        },
        freshPass: opts.freshPass ?? (async () => pass),
        // Muted by the host: the button must say so at once. Given the word back: the microphone comes on by itself (not while
        // this person is recording).
        onMayPublish: (may) => {
          if (adapter.current !== a) return;
          if (!may) void setMicRef.current(false);
          else if (!quiet.current) void setMicRef.current(true);
        },
      });
    } catch {
      a = null;
    }
    if (!a) {
      // A sound service this page does not carry, or one that could not be loaded.
      setStatus('error');
      setError('provider');
      return;
    }
    adapter.current = a;
    try {
      a.setQuiet(quiet.current);
      await a.connect(pass);
      setStatus('connected');
      if (opts.speak)
        await a.setMic(true).then(() => setMicOn(true)).catch((e: unknown) => {
          reportClientError('mic', `could not use the microphone: ${String((e as Error)?.name ?? '')} ${String((e as Error)?.message ?? e).slice(0, 100)}`);
          setError('mic');
        });
    } catch (e) {
      reportClientError('mic', `could not connect the sound: ${String((e as Error)?.message ?? e).slice(0, 120)}`);
      setStatus('error');
      setError('connect');
      adapter.current = null;
    }
  }, [leave]);

  /** Switches the microphone on or off. Switching on is tried a few times: the server's permission reaches the room a moment later. */
  const setMic = useCallback(async (on: boolean): Promise<boolean> => {
    const a = adapter.current;
    if (!a) return false;
    for (let attempt = 0; attempt < (on ? 6 : 1); attempt += 1) {
      try {
        await a.setMic(on);
        setMicOn(on);
        return true;
      } catch {
        if (!on) break;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    setMicOn(a.micOn());
    return false;
  }, []);

  setMicRef.current = setMic;

  /** Silences the live on this phone while its person records something (kept for the next join too). */
  const setQuiet = useCallback((on: boolean) => {
    quiet.current = on;
    adapter.current?.setQuiet(on);
  }, []);

  /** This person's own microphone sound (for the live captions), or null. */
  const localTrack = useCallback(() => adapter.current?.localTrack() ?? null, []);

  /** Everything heard in the live: this person's own microphone and what the others say (for the recording). */
  const heard = useCallback((): MediaStreamTrack[] => {
    const a = adapter.current;
    if (!a) return [];
    const mine = a.localTrack();
    return [...(mine ? [mine] : []), ...a.remoteTracks()];
  }, []);

  const report = useCallback(async (hostId: string) => (await adapter.current?.report?.(hostId)) ?? null, []);

  const playSound = useCallback(() => void adapter.current?.playSound?.().then(() => setSoundBlocked(false)).catch(() => {}), []);

  return { status, talking, micOn, error, soundBlocked, playSound, join, leave, setMic, setQuiet, localTrack, heard, report };
}
