import { useEffect, useRef, useSyncExternalStore } from 'react';

// The live line (client half of server/src/lib/liveLine.ts): a WebSocket kept open while a chat screen is on, so a new message
// is known at once. It carries only a tiny signal ("something changed in this chat"); the screen then fetches the change the same
// way it always did. If the line cannot be opened (blocked, switched off on the server, bad network), the screens keep asking
// every few seconds as before, so nothing depends on it.

export type LivePoke = { k: 'g' | 'p' | 'e' | '*'; id: string };

const HEARTBEAT_MS = 30_000;
const SILENT_LIMIT_MS = 70_000;
const CLOSE_AFTER_UNUSED_MS = 20_000;
// After a drop (for example a server update that disconnects everyone at once) each phone waits a random time up to this long,
// doubling each try, so thousands of phones do not come back in the same second.
const RECONNECT_BASE_MS = 3000;

let socket: WebSocket | null = null;
let connected = false;
let users = 0;
let failures = 0;
let pausedUntil = 0;
let backoffMs = RECONNECT_BASE_MS;
let lastHeard = 0;
let reconnectTimer: number | null = null;
let heartbeatTimer: number | null = null;
let closeTimer: number | null = null;
let wasDown = false;

const pokeListeners = new Set<(p: LivePoke) => void>();
const statusListeners = new Set<() => void>();

function setConnected(next: boolean) {
  if (connected === next) return;
  connected = next;
  statusListeners.forEach((l) => l());
}

function emit(p: LivePoke) {
  pokeListeners.forEach((l) => {
    try {
      l(p);
    } catch {
      // one screen's error never stops the others
    }
  });
}

function clearTimers() {
  if (reconnectTimer) window.clearTimeout(reconnectTimer);
  if (heartbeatTimer) window.clearInterval(heartbeatTimer);
  reconnectTimer = heartbeatTimer = null;
}

function scheduleReconnect() {
  if (users === 0 || reconnectTimer) return;
  const wait = Math.max(Math.random() * backoffMs, pausedUntil - Date.now());
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null;
    open();
  }, wait);
  backoffMs = Math.min(30_000, backoffMs * 2);
}

function open() {
  if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (users === 0 || socket) return;
  if (navigator.onLine === false) return scheduleReconnect();
  let ws: WebSocket;
  try {
    ws = new WebSocket(`${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/api/live`);
  } catch {
    failures += 1;
    return scheduleReconnect();
  }
  socket = ws;
  let greeted = false;
  lastHeard = Date.now();
  ws.onmessage = (event) => {
    lastHeard = Date.now();
    let m: { t?: string; k?: 'g' | 'p'; id?: string };
    try {
      m = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (m.t === 'hello') {
      greeted = true;
      failures = 0;
      backoffMs = RECONNECT_BASE_MS;
      setConnected(true);
      // After a gap, every open screen catches up once.
      if (wasDown) emit({ k: '*', id: '' });
      wasDown = false;
    } else if (m.t === 'poke' && (m.k === 'g' || m.k === 'p') && typeof m.id === 'string') {
      emit({ k: m.k, id: m.id });
    }
  };
  ws.onclose = () => {
    if (socket === ws) socket = null;
    if (heartbeatTimer) window.clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    setConnected(false);
    wasDown = true;
    if (!greeted) {
      failures += 1;
      // Refused again and again (switched off, blocked by a network): rest for a few minutes; the screens ask by themselves meanwhile.
      if (failures >= 3) pausedUntil = Date.now() + 5 * 60_000;
    }
    scheduleReconnect();
  };
  ws.onerror = () => {
    // onclose follows
  };
  heartbeatTimer = window.setInterval(() => {
    if (Date.now() - lastHeard > SILENT_LIMIT_MS) {
      // A line that went silent without closing (a phone that changed network): drop it and open a new one.
      try {
        ws.close();
      } catch {
        // ignore
      }
      return;
    }
    try {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'ping' }));
    } catch {
      // ignore
    }
  }, HEARTBEAT_MS);
}

function acquire() {
  users += 1;
  if (closeTimer) window.clearTimeout(closeTimer);
  closeTimer = null;
  open();
}

function release() {
  users = Math.max(0, users - 1);
  if (users > 0) return;
  closeTimer = window.setTimeout(() => {
    closeTimer = null;
    if (users > 0) return;
    clearTimers();
    const ws = socket;
    socket = null;
    setConnected(false);
    wasDown = true;
    try {
      ws?.close();
    } catch {
      // ignore
    }
  }, CLOSE_AFTER_UNUSED_MS);
}

if (typeof document !== 'undefined') {
  // Back in the app (or the network came back): open the line at once instead of waiting for the next try.
  const wake = () => {
    if (users > 0 && !socket) {
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
      backoffMs = RECONNECT_BASE_MS;
      pausedUntil = 0;
      failures = 0;
      open();
    }
  };
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && wake());
  window.addEventListener('online', wake);
}

/** Calls `onPoke` whenever the server says something changed; keeps the line open while the screen is on. */
/** Asks every list and number that listens to the live line to load again (after "Mark all as read"). */
export function refreshEverythingNow(): void {
  emit({ k: '*', id: '' });
}

export function useLivePoke(onPoke: (p: LivePoke) => void): void {
  const ref = useRef(onPoke);
  ref.current = onPoke;
  useEffect(() => {
    const listener = (p: LivePoke) => ref.current(p);
    pokeListeners.add(listener);
    acquire();
    return () => {
      pokeListeners.delete(listener);
      release();
    };
  }, []);
}

/** True while the live line is open (the screens then check much less often). */
export function useLiveConnected(): boolean {
  return useSyncExternalStore(
    (cb) => {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    () => connected,
    () => false,
  );
}

/** For tests. */
export function resetLiveLineForTests(): void {
  clearTimers();
  socket?.close();
  socket = null;
  connected = false;
  users = 0;
  failures = 0;
  pausedUntil = 0;
  backoffMs = RECONNECT_BASE_MS;
  wasDown = false;
  pokeListeners.clear();
  statusListeners.clear();
}
