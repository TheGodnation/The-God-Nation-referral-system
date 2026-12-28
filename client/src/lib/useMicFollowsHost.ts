import { useEffect, useRef } from 'react';
import type { LiveState } from './liveEvent';

// A member's microphone follows the host: muted, it goes off; given the word (everybody again, or this person alone), it comes on by
// itself, with no button to find (the founder, 28 December 2026). While it may be on, the person can still switch it off themselves.

export function useMicFollowsHost({ state, room, connected, hold = false }: {
  state: LiveState | null;
  room: { micOn: boolean; setMic: (on: boolean) => Promise<boolean> };
  connected: boolean;
  /** This person is recording: nothing is switched on. */
  hold?: boolean;
}): void {
  const isHost = state?.me.isHost ?? false;
  const may = state ? !state.me.muted && (state.event.openMics === true || state.me.status === 'SPEAKING') : null;
  const called = state?.me.status === 'CALLED';
  const before = useRef<boolean | null>(null);
  useEffect(() => {
    if (!connected) {
      before.current = null;
      return;
    }
    if (isHost || may === null) return; // the host's microphone is only changed by the host's own button
    if (!may && !called && room.micOn) void room.setMic(false);
    if (may && before.current === false && !hold) void room.setMic(true);
    before.current = may;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, isHost, may, called, room.micOn, hold]);
}
