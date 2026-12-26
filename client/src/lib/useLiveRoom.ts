import { useCallback, useEffect, useRef, useState } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';

// The sound of a live event (LiveKit): joins the room with the pass the server gave, plays what others say, and switches this person's
// microphone on only when the server has given them the turn (the server decides; the room refuses a microphone it did not allow).

export type RoomStatus = 'idle' | 'connecting' | 'connected' | 'error';

export function useLiveRoom() {
  const roomRef = useRef<Room | null>(null);
  const audioEls = useRef<HTMLElement[]>([]);
  const [status, setStatus] = useState<RoomStatus>('idle');
  const [talking, setTalking] = useState<Set<string>>(new Set());
  const [micOn, setMicOn] = useState(false);
  const [error, setError] = useState('');

  const leave = useCallback(() => {
    const room = roomRef.current;
    roomRef.current = null;
    audioEls.current.forEach((el) => el.remove());
    audioEls.current = [];
    setMicOn(false);
    setTalking(new Set());
    setStatus('idle');
    if (room) void room.disconnect().catch(() => {});
  }, []);

  useEffect(() => leave, [leave]);

  /** Must run from a tap (the phone only lets a page play sound after one). */
  const join = useCallback(async (pass: { url: string; token: string; provider?: string }, opts: { speak: boolean }) => {
    leave();
    // This version of the page can carry the sound of LiveKit only; the other services are added here as they are connected.
    if (pass.provider && pass.provider !== 'livekit') {
      setStatus('error');
      setError('provider');
      return;
    }
    setStatus('connecting');
    setError('');
    const room = new Room({ adaptiveStream: false, dynacast: false });
    roomRef.current = room;
    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind !== Track.Kind.Audio) return;
      const el = track.attach();
      el.style.display = 'none';
      document.body.appendChild(el);
      audioEls.current.push(el);
    });
    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      track.detach().forEach((el) => el.remove());
    });
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => setTalking(new Set(speakers.map((s) => s.identity))));
    room.on(RoomEvent.Disconnected, () => {
      if (roomRef.current === room) {
        roomRef.current = null;
        setStatus('idle');
        setMicOn(false);
      }
    });
    try {
      await room.connect(pass.url, pass.token);
      await room.startAudio().catch(() => {});
      setStatus('connected');
      if (opts.speak) await room.localParticipant.setMicrophoneEnabled(true).then(() => setMicOn(true)).catch(() => setError('mic'));
    } catch {
      setStatus('error');
      setError('connect');
      roomRef.current = null;
    }
  }, [leave]);

  /** Switches the microphone on or off. Switching on is tried a few times: the server's permission reaches the room a moment later. */
  const setMic = useCallback(async (on: boolean): Promise<boolean> => {
    const room = roomRef.current;
    if (!room) return false;
    for (let attempt = 0; attempt < (on ? 6 : 1); attempt += 1) {
      try {
        await room.localParticipant.setMicrophoneEnabled(on);
        setMicOn(on);
        return true;
      } catch {
        if (!on) break;
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    setMicOn(room.localParticipant.isMicrophoneEnabled);
    return false;
  }, []);

  return { status, talking, micOn, error, join, leave, setMic };
}
