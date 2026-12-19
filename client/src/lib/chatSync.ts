import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, NetworkError, RequestCancelled } from './api';
import { useLiveConnected } from './liveLine';
import type { ChatMessage, ChatReaction, ChatTranslation, ChatTranscript } from '../components/chat/types';
import type { OutgoingMessage } from '../components/chat/ChatComposer';

// Helpers that keep the chats light on slow / expensive networks:
//  - ask only for NEW messages (plus a tiny list of recent changes),
//  - check less often when the chat is quiet,
//  - keep messages typed while offline and send them when the network
//    comes back (WhatsApp's 🕓 clock).

export interface RecentChange {
  id: string;
  deleted?: boolean;
  deletedBySender?: boolean;
  /** Set (with the new text) when the message was edited. */
  edited?: boolean;
  body?: string | null;
  reactions?: ChatReaction[];
  status?: 'sent' | 'delivered' | 'read';
  translation?: ChatTranslation | null;
  transcript?: ChatTranscript | null;
}

/** Adds newly arrived messages after what we already have (no repeats);
 * messages still being sent stay at the end. A message we already have that comes again among the new ones was moved later by
 * the server (a teaching's rating card is kept after the teacher's last voice note): it moves to its new place. */
export function appendNew(prev: ChatMessage[], items: ChatMessage[]): ChatMessage[] {
  const pending = prev.filter((m) => m.pending);
  const incoming = new Set(items.map((m) => m.id));
  return [...prev.filter((m) => !m.pending && !incoming.has(m.id)), ...items, ...pending];
}

/** Applies ticks / reactions / removals reported for recent messages. */
export function applyRecent(prev: ChatMessage[], recent: RecentChange[] | undefined): ChatMessage[] {
  if (!recent || recent.length === 0) return prev;
  const byId = new Map(recent.map((r) => [r.id, r]));
  let changed = false;
  const next = prev.map((m) => {
    const r = byId.get(m.id);
    if (!r) return m;
    const updated: ChatMessage = {
      ...m,
      reactions: r.reactions ?? m.reactions,
      status: r.status ?? m.status,
      translation: r.translation !== undefined ? r.translation : m.translation,
      transcript: r.transcript !== undefined ? r.transcript : m.transcript,
      ...(r.edited && !m.deleted ? { edited: true, body: r.body ?? m.body } : {}),
      ...(r.deleted && !m.deleted
        ? { deleted: true, deletedBySender: r.deletedBySender, body: null, attachments: [], replyTo: null, reactions: [], edited: false, forwarded: false }
        : {}),
    };
    if (
      updated.status !== m.status ||
      updated.deleted !== m.deleted ||
      updated.body !== m.body ||
      JSON.stringify(updated.reactions ?? []) !== JSON.stringify(m.reactions ?? []) ||
      JSON.stringify(updated.translation ?? null) !== JSON.stringify(m.translation ?? null) ||
      JSON.stringify(updated.transcript ?? null) !== JSON.stringify(m.transcript ?? null)
    ) {
      changed = true;
      return updated;
    }
    return m;
  });
  return changed ? next : prev;
}

/**
 * The id of the newest message we have from the server (not a pending one), to ask for what came after it. A teaching's rating card
 * is skipped: the server moves it later when a voice note of the teaching arrives, and asking "after the card" would then miss that
 * voice note. Asking after the message before it brings the voice note and the card again, in their right order.
 */
export function lastServerId(messages: ChatMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) if (!messages[i].pending && messages[i].kind !== 'TEACHING_RATING') return messages[i].id;
  for (let i = messages.length - 1; i >= 0; i--) if (!messages[i].pending) return messages[i].id;
  return null;
}

/**
 * Calls `poll` every `baseMs` while something is happening, and slows
 * down (up to every 30 s) while the chat is quiet. `poll` returns true when
 * something happened (new message, someone typing). Only polls while the
 * screen is visible; polls straight away when the screen comes back.
 * Returns `poke()` to poll now and go back to the fast pace.
 */
export function useAdaptivePoll(poll: () => Promise<boolean>, baseMs: number, enabled = true) {
  const pollRef = useRef(poll);
  pollRef.current = poll;
  const delay = useRef(baseMs);
  const timer = useRef<number | null>(null);
  const running = useRef(false);
  // A signal that arrives while a check is under way: one more check follows at once, so nothing is missed.
  const again = useRef(false);
  // While the live line is open the server tells us about news, so this check is only a safety net, every 30 s.
  const live = useLiveConnected();
  const liveRef = useRef(live);
  liveRef.current = live;

  const schedule = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(tick, delay.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tick = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return;
    }
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      schedule();
      return;
    }
    running.current = true;
    let active = false;
    try {
      active = await pollRef.current();
    } catch {
      active = false;
    }
    running.current = false;
    // With the live line open the check is only a safety net (30 s), except while someone is typing or recording: then it keeps
    // the usual pace, so the sign goes away soon after they stop.
    delay.current = liveRef.current ? (active ? baseMs : 30000) : active ? baseMs : Math.min(30000, Math.round(delay.current * 1.6));
    if (again.current) {
      again.current = false;
      void tick();
      return;
    }
    schedule();
  }, [baseMs, schedule]);

  const poke = useCallback(() => {
    delay.current = baseMs;
    void tick();
  }, [baseMs, tick]);

  useEffect(() => {
    if (!enabled) return;
    delay.current = baseMs;
    schedule();
    const onVisible = () => document.visibilityState === 'visible' && poke();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, baseMs, schedule, poke]);

  // The line opening (or coming back) means we may have missed something: look now, then settle to the slow pace.
  const wasLive = useRef(live);
  useEffect(() => {
    if (enabled && live && !wasLive.current) poke();
    wasLive.current = live;
  }, [live, enabled, poke]);

  return poke;
}

interface QueuedItem {
  tempId: string;
  out: OutgoingMessage;
  message: ChatMessage;
}

// Waiting messages are kept per member: `outbox:<personId>:<chat>`. So on a shared phone a message one person typed
// offline can never be sent from the next person's account, and signing out removes them (see clearAllOutboxes).
export const outboxStorageKey = (ownerId: string | undefined, chatKey: string) => `outbox:${ownerId ?? 'me'}:${chatKey}`;

function readOutbox(key: string): QueuedItem[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as QueuedItem[]) : [];
  } catch {
    return [];
  }
}

function writeOutbox(key: string, items: QueuedItem[]) {
  try {
    if (items.length) localStorage.setItem(key, JSON.stringify(items));
    else localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/** Removes every waiting message on this phone (at sign-out), including ones saved before they were kept per member. */
export function clearAllOutboxes(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('outbox:')) localStorage.removeItem(k);
  } catch {
    /* Storage unavailable: nothing was kept. */
  }
}

/** Waiting messages saved before they were kept per member have no known owner: they are dropped, never sent. */
export function dropUnownedOutboxes(): void {
  try {
    for (const k of Object.keys(localStorage)) if (/^outbox:(group|private):/.test(k)) localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

/**
 * Messages typed while the network was down. They show with a 🕓 and are
 * sent by themselves when the network comes back (also after reopening
 * the app). `send` posts one message; `onSent` / `onRefused` report back.
 */
export function useOutbox(
  ownerId: string | undefined,
  chatKey: string,
  send: (out: OutgoingMessage, signal?: AbortSignal) => Promise<void>,
  onSent: (tempId: string) => void,
  onRefused: (tempId: string, err: unknown) => void,
) {
  const storageKey = outboxStorageKey(ownerId, chatKey);
  const [queued, setQueued] = useState<QueuedItem[]>(() => readOutbox(storageKey));
  const queueRef = useRef(queued);
  queueRef.current = queued;
  // Another member on this phone (or another chat): show and send only their own waiting messages.
  const loadedKey = useRef(storageKey);
  useEffect(() => {
    if (loadedKey.current === storageKey) return;
    loadedKey.current = storageKey;
    const items = readOutbox(storageKey);
    queueRef.current = items;
    setQueued(items);
  }, [storageKey]);
  const flushing = useRef(false);
  // Being sent right now (so a delete can stop it), and deleted while waiting.
  const inflight = useRef(new Map<string, AbortController>());
  const sendRef = useRef(send);
  sendRef.current = send;
  const onSentRef = useRef(onSent);
  onSentRef.current = onSent;
  const onRefusedRef = useRef(onRefused);
  onRefusedRef.current = onRefused;

  const update = useCallback(
    (items: QueuedItem[]) => {
      queueRef.current = items;
      setQueued(items);
      writeOutbox(storageKey, items);
    },
    [storageKey],
  );

  const flush = useCallback(async () => {
    if (flushing.current || queueRef.current.length === 0) return;
    flushing.current = true;
    try {
      for (const item of [...queueRef.current]) {
        // Deleted by the person since this round began: never send it.
        if (!queueRef.current.some((q) => q.tempId === item.tempId)) continue;
        const controller = new AbortController();
        inflight.current.set(item.tempId, controller);
        try {
          await sendRef.current(item.out, controller.signal);
          update(queueRef.current.filter((q) => q.tempId !== item.tempId));
          onSentRef.current(item.tempId);
        } catch (err) {
          if (err instanceof RequestCancelled) continue; // deleted while being sent: already removed
          if (err instanceof NetworkError) break; // still offline — try later
          update(queueRef.current.filter((q) => q.tempId !== item.tempId));
          onRefusedRef.current(item.tempId, err instanceof ApiError ? err : null);
        } finally {
          inflight.current.delete(item.tempId);
        }
      }
    } finally {
      flushing.current = false;
    }
  }, [update]);

  const enqueue = useCallback(
    (tempId: string, out: OutgoingMessage, message: ChatMessage) => {
      update([...queueRef.current, { tempId, out, message: { ...message, pending: true, queued: true } }]);
    },
    [update],
  );

  /** Deletes a message that is still waiting for network (or being sent): it is taken out and never sent. */
  const cancel = useCallback(
    (tempId: string) => {
      update(queueRef.current.filter((q) => q.tempId !== tempId));
      inflight.current.get(tempId)?.abort();
    },
    [update],
  );

  useEffect(() => {
    const onBack = () => void flush();
    const onReach = (e: Event) => (e as CustomEvent<boolean>).detail && void flush();
    window.addEventListener('online', onBack);
    window.addEventListener('api-reachable', onReach);
    const timer = window.setInterval(() => queueRef.current.length && void flush(), 15000);
    void flush();
    return () => {
      window.removeEventListener('online', onBack);
      window.removeEventListener('api-reachable', onReach);
      window.clearInterval(timer);
    };
  }, [flush]);

  return { queued, enqueue, cancel };
}

/** A fresh ID for one outgoing message. It stays with the message through every retry, so a send that is repeated is never a copy. */
export function newClientId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // fall through
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}
