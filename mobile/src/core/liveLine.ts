// The live line from the phone app: a WebSocket to /api/live opened with the phone's token. It carries only a tiny signal
// ("something changed in this chat"); the screen then asks the server for the change. If the line cannot be opened or breaks, the
// screen keeps asking every few seconds, so nothing depends on it. (The website's own half is client/src/lib/liveLine.ts.)

export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send(data: string): void;
  close(): void;
}

export type Poke = { k: 'g' | 'p' | 'e' | '*'; id: string };

export interface LiveLineDeps {
  url: string;
  accessToken: () => Promise<string | null>;
  open: (url: string, token: string) => SocketLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  random?: () => number;
  now?: () => number;
}

const HEARTBEAT_MS = 30_000;
const SILENT_LIMIT_MS = 70_000;
const BASE_MS = 3000;
const MAX_MS = 60_000;

export class LiveLine {
  private socket: SocketLike | null = null;
  private running = false;
  private connected = false;
  private backoff = BASE_MS;
  private lastHeard = 0;
  private reconnectTimer: unknown = null;
  private heartbeatTimer: unknown = null;
  private pokeCbs = new Set<(p: Poke) => void>();
  private statusCbs = new Set<(connected: boolean) => void>();
  private readonly setT: (fn: () => void, ms: number) => unknown;
  private readonly clearT: (t: unknown) => void;
  private readonly rand: () => number;
  private readonly now: () => number;

  constructor(private readonly d: LiveLineDeps) {
    this.setT = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearT = d.clearTimer ?? ((t) => clearTimeout(t as never));
    this.rand = d.random ?? Math.random;
    this.now = d.now ?? Date.now;
  }

  get isConnected(): boolean {
    return this.connected;
  }

  onPoke(cb: (p: Poke) => void): () => void {
    this.pokeCbs.add(cb);
    return () => this.pokeCbs.delete(cb);
  }

  onStatus(cb: (connected: boolean) => void): () => void {
    this.statusCbs.add(cb);
    return () => this.statusCbs.delete(cb);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.backoff = BASE_MS;
    void this.connect();
  }

  stop(): void {
    this.running = false;
    this.teardown();
    this.setConnected(false);
  }

  private setConnected(v: boolean): void {
    if (this.connected === v) return;
    this.connected = v;
    this.statusCbs.forEach((cb) => cb(v));
  }

  private teardown(): void {
    if (this.reconnectTimer) this.clearT(this.reconnectTimer);
    if (this.heartbeatTimer) this.clearT(this.heartbeatTimer);
    this.reconnectTimer = this.heartbeatTimer = null;
    const s = this.socket;
    this.socket = null;
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      try {
        s.close();
      } catch {
        /* already closed */
      }
    }
  }

  private async connect(): Promise<void> {
    if (!this.running) return;
    const token = await this.d.accessToken();
    if (!this.running) return;
    if (!token) return this.scheduleReconnect();
    let s: SocketLike;
    try {
      s = this.d.open(this.d.url, token);
    } catch {
      return this.scheduleReconnect();
    }
    this.socket = s;
    this.lastHeard = this.now();
    s.onopen = () => {
      this.lastHeard = this.now();
    };
    s.onmessage = (e) => {
      this.lastHeard = this.now();
      let m: any;
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m?.t === 'hello') {
        this.backoff = BASE_MS;
        this.setConnected(true);
        this.armHeartbeat();
        // The line was down for a while: whatever came meanwhile must be fetched.
        this.pokeCbs.forEach((cb) => cb({ k: '*', id: '*' }));
      } else if (m?.t === 'poke' && (m.k === 'g' || m.k === 'p' || m.k === 'e') && typeof m.id === 'string') {
        this.pokeCbs.forEach((cb) => cb({ k: m.k, id: m.id }));
      }
    };
    const dropped = () => {
      if (this.socket !== s) return;
      this.teardown();
      this.setConnected(false);
      if (this.running) this.scheduleReconnect();
    };
    s.onclose = dropped;
    s.onerror = dropped;
  }

  private armHeartbeat(): void {
    if (this.heartbeatTimer) this.clearT(this.heartbeatTimer);
    const tick = () => {
      if (!this.running || !this.socket) return;
      if (this.now() - this.lastHeard > SILENT_LIMIT_MS) {
        // Nothing heard for too long: the line is dead without saying so.
        const s = this.socket;
        s.onclose?.();
        return;
      }
      try {
        this.socket.send(JSON.stringify({ t: 'ping' }));
      } catch {
        /* the close handler will deal with it */
      }
      this.heartbeatTimer = this.setT(tick, HEARTBEAT_MS);
    };
    this.heartbeatTimer = this.setT(tick, HEARTBEAT_MS);
  }

  private scheduleReconnect(): void {
    if (!this.running || this.reconnectTimer) return;
    // A random wait so that many phones do not come back in the same second after the server restarts.
    const wait = this.backoff * (0.5 + this.rand());
    this.backoff = Math.min(MAX_MS, this.backoff * 2);
    this.reconnectTimer = this.setT(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, wait);
  }
}
