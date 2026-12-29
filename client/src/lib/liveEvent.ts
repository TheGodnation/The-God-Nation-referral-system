import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { readCookie } from './cookies';
import { useLiveConnected, useLivePoke } from './liveLine';
import type { SoundReport } from './liveSoundReport';

// The live event as the website sees it (server: lib/liveEvents.ts). The state is asked every few seconds (and at once when the live
// line says something changed); the countdown on screen is worked out here from the server's clock, so it stays right on a slow line.

export interface LivePerson { personId: string; name: string; photoUrl: string | null }
export interface LiveTurn extends LivePerson { handId: string; invited: boolean; endsAt: string | null; secondsLeft: number | null; startsBefore: string | null }
export interface LiveState {
  serverNow: string;
  event: { id: string; communityId: string; provider: string; title: string; status: 'LIVE' | 'ENDED'; doorOpen: boolean; openMics?: boolean; turnSeconds: number; startedAt: string; endedAt: string | null; warningSeconds: number; callWindowSeconds: number };
  host: LivePerson;
  speaking: LiveTurn | null;
  called: LiveTurn | null;
  line: (LivePerson & { handId: string; position: number; invited: boolean })[];
  me: { isHost: boolean; personId: string; handId: string | null; status: 'WAITING' | 'CALLED' | 'SPEAKING' | null; position: number | null; /** The host muted them while the other microphones are open. */ muted?: boolean };
  listening: number;
  listeners?: (LivePerson & { canSpeak?: boolean; /** Their microphone is on now (undefined: not known). */ micOn?: boolean })[];
}

export interface CurrentLive { id: string; title: string; hostName: string; doorOpen: boolean; startedAt: string }

/** The live event going on now in a group (for the card in the chat), kept fresh by the live line, and whether this person may start one here. */
export function useCurrentLive(communityId: string): { event: CurrentLive | null; canStart: boolean } {
  const [now, setNow] = useState<{ event: CurrentLive | null; canStart: boolean }>({ event: null, canStart: false });
  const live = useLiveConnected();
  const load = useCallback(() => {
    api.get<{ event: CurrentLive | null; canStart?: boolean }>(`/api/live-events/current?communityId=${encodeURIComponent(communityId)}`, { timeoutMs: 8000 }).then((r) => setNow({ event: r.event, canStart: r.canStart === true })).catch(() => {});
  }, [communityId]);
  useEffect(() => {
    if (!communityId) return undefined;
    load();
    const timer = window.setInterval(load, live ? 60_000 : 15_000);
    return () => window.clearInterval(timer);
  }, [communityId, live, load]);
  useLivePoke((p) => {
    if ((p.k === 'e' && p.id === communityId) || p.k === '*') load();
  });
  return now;
}

export function useLiveEvent(eventId: string, communityIdHint?: string) {
  const [state, setState] = useState<LiveState | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const offset = useRef(0);
  const live = useLiveConnected();
  const community = useRef(communityIdHint ?? '');

  const refresh = useCallback(async () => {
    try {
      const s = await api.getLive<LiveState>(`/api/live-events/${encodeURIComponent(eventId)}/state`, { timeoutMs: 10000 });
      offset.current = Date.parse(s.serverNow) - Date.now();
      community.current = s.event.communityId;
      setState(s);
      setError(null);
    } catch (e) {
      const err = e as { status?: number; message?: string };
      if (err.status === 403 || err.status === 404) setError({ status: err.status, message: err.message ?? '' });
    }
  }, [eventId]);

  useEffect(() => {
    void refresh();
    const poll = window.setInterval(() => void refresh(), live ? 8000 : 3000);
    const tick = window.setInterval(() => setNow(Date.now()), 500);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [refresh, live]);

  useLivePoke((p) => {
    if (p.k === '*' || (p.k === 'e' && (!community.current || p.id === community.current))) void refresh();
  });

  /** Seconds left in a turn, from the server's clock. */
  const secondsLeft = useCallback((endsAt: string | null) => (endsAt ? Math.max(0, Math.ceil((Date.parse(endsAt) - (now + offset.current)) / 1000)) : null), [now]);
  /** Seconds left of the time to tap "Start speaking". */
  const startLeft = useCallback((startsBefore: string | null) => (startsBefore ? Math.max(0, Math.ceil((Date.parse(startsBefore) - (now + offset.current)) / 1000)) : null), [now]);

  return { state, error, refresh, secondsLeft, startLeft };
}

export interface SoundService { id: 'livekit' | 'agora' | 'daily'; label: string; configured: boolean; isDefault: boolean }

export const liveApi = {
  providers: () => api.get<{ providers: SoundService[] }>('/api/live-events/providers', { timeoutMs: 8000 }),
  start: (communityId: string, title: string, provider?: string) => api.post<{ id: string }>('/api/live-events', { communityId, title, ...(provider ? { provider } : {}) }),
  join: (id: string) => api.post<{ url: string; token: string; role: 'host' | 'speaker' | 'listener'; openMics?: boolean; provider: string; room: string; identity: string }>(`/api/live-events/${id}/join`),
  /** A short clip of the speaker's voice, for the live captions (best effort). */
  sendCaption: async (id: string, clip: Blob) => {
    const headers: Record<string, string> = { 'Content-Type': clip.type || 'audio/webm' };
    const csrf = readCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(`/api/live-events/${encodeURIComponent(id)}/captions`, { method: 'POST', credentials: 'include', headers, body: clip });
    return res.ok;
  },
  /** A few seconds of the live, for those who will listen to it later (only the host's page sends them). */
  sendRecording: async (id: string, take: string, seq: number, piece: Blob) => {
    const headers: Record<string, string> = { 'Content-Type': piece.type || 'audio/webm' };
    const csrf = readCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const gone = new AbortController();
    const timer = window.setTimeout(() => gone.abort(), 60_000);
    try {
      const res = await fetch(`/api/live-events/${encodeURIComponent(id)}/recording?take=${take}&seq=${seq}`, { method: 'POST', credentials: 'include', headers, body: piece, signal: gone.signal });
      if (!res.ok) throw new ApiError(res.status, 'not kept');
    } finally {
      window.clearTimeout(timer);
    }
  },
  recordingDone: async (id: string) => void (await api.post(`/api/live-events/${id}/recording/done`)),
  here: (id: string, sound?: SoundReport) => api.post(`/api/live-events/${id}/here`, sound ? { sound } : undefined),
  raise: (id: string) => api.post(`/api/live-events/${id}/hand`),
  lower: (id: string) => api.delete(`/api/live-events/${id}/hand`),
  startTurn: (id: string) => api.post(`/api/live-events/${id}/start-turn`),
  openMics: (id: string, open: boolean) => api.post(`/api/live-events/${id}/open-mics`, { open }),
  door: (id: string, open: boolean) => api.post(`/api/live-events/${id}/door`, { open }),
  next: (id: string) => api.post(`/api/live-events/${id}/next`),
  call: (id: string, personId: string) => api.post(`/api/live-events/${id}/call`, { personId }),
  letSpeak: (id: string, personId: string) => api.post(`/api/live-events/${id}/let-speak`, { personId }),
  mute: (id: string, personId: string) => api.post(`/api/live-events/${id}/mute`, { personId }),
  stop: (id: string) => api.post(`/api/live-events/${id}/stop`),
  extend: (id: string, seconds: number) => api.post(`/api/live-events/${id}/extend`, { seconds }),
  turnSeconds: (id: string, seconds: number) => api.post(`/api/live-events/${id}/turn-seconds`, { seconds }),
  remove: (id: string, handId: string) => api.post(`/api/live-events/${id}/remove`, { handId }),
  end: (id: string) => api.post(`/api/live-events/${id}/end`),
};
