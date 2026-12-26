import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';

// The live events (LiveKit). The three settings come from Render's environment (never from the code or the chat):
//   LIVEKIT_URL         the project's address, "wss://…"
//   LIVEKIT_API_KEY     the key's public part, "API…"
//   LIVEKIT_API_SECRET  the key's secret
// Everything here is shaped so a wrong setting (for example a value pasted into the wrong name) is found at once, in plain words,
// without ever showing the secret.

export interface LiveKitSettings { url: string; apiKey: string; apiSecret: string }

export function readLiveKitEnv(env: NodeJS.ProcessEnv = process.env): { url: string; apiKey: string; apiSecret: string } {
  return { url: (env.LIVEKIT_URL ?? '').trim(), apiKey: (env.LIVEKIT_API_KEY ?? '').trim(), apiSecret: (env.LIVEKIT_API_SECRET ?? '').trim() };
}

/** What is wrong with the three settings, in plain words (empty when they look right). Never includes a value. */
export function liveKitProblems(s: { url: string; apiKey: string; apiSecret: string }): string[] {
  const out: string[] = [];
  if (!s.url) out.push('LIVEKIT_URL is missing.');
  else if (!/^wss:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}\/?$/.test(s.url)) out.push(s.url.startsWith('API') || !s.url.includes('.') ? 'LIVEKIT_URL does not look like an address (it should start with wss://). A different value may have been pasted here.' : 'LIVEKIT_URL should look like wss://something.livekit.cloud.');
  if (!s.apiKey) out.push('LIVEKIT_API_KEY is missing.');
  else if (!/^API[A-Za-z0-9]{6,}$/.test(s.apiKey)) out.push('LIVEKIT_API_KEY should start with "API" and be one short word. A different value may have been pasted here.');
  if (!s.apiSecret) out.push('LIVEKIT_API_SECRET is missing.');
  else if (/^(wss|https?):\/\//i.test(s.apiSecret) || /^API[A-Za-z0-9]{6,}$/.test(s.apiSecret)) out.push('LIVEKIT_API_SECRET looks like the address or the key, not the secret. The values may be in each other\'s places.');
  else if (s.apiSecret.length < 30) out.push('LIVEKIT_API_SECRET looks too short to be the secret.');
  return out;
}

/** The settings when they look right, otherwise null. */
export function liveKitSettings(env: NodeJS.ProcessEnv = process.env): LiveKitSettings | null {
  const s = readLiveKitEnv(env);
  return liveKitProblems(s).length === 0 ? s : null;
}

/** The https address of the same project (the server's own calls to LiveKit use https, the phones' media use wss). */
export function httpUrlOf(wss: string): string {
  return wss.replace(/^wss:/, 'https:').replace(/\/$/, '');
}

export function roomService(s: LiveKitSettings): RoomServiceClient {
  return new RoomServiceClient(httpUrlOf(s.url), s.apiKey, s.apiSecret);
}

/**
 * A pass into one room. Members get a listen-only pass; the host's can also speak. Passes are short (they only have to last until the
 * person has joined); the room itself decides, at every moment, who may speak (see updateParticipant in the live-event routes).
 */
export async function makeToken(s: LiveKitSettings, opts: { room: string; identity: string; name: string; canPublish: boolean; ttlSeconds?: number }): Promise<string> {
  const t = new AccessToken(s.apiKey, s.apiSecret, { identity: opts.identity, name: opts.name, ttl: opts.ttlSeconds ?? 6 * 3600 });
  t.addGrant({ room: opts.room, roomJoin: true, canSubscribe: true, canPublish: opts.canPublish, canPublishData: true });
  return t.toJwt();
}

// ---- What the live-event logic asks of LiveKit, behind a small interface (so it can be tested without a network) ----

export interface LiveDriver {
  /** Lets one person speak in the room (true) or only listen (false). */
  setCanSpeak(room: string, identity: string, canSpeak: boolean): Promise<void>;
  /** Who is in the room right now (identity = person id). */
  listParticipants(room: string): Promise<{ identity: string; name: string }[]>;
  /** Closes the room and sends everyone out. */
  closeRoom(room: string): Promise<void>;
  /** A pass into the room, or null when LiveKit is not set up. */
  pass(room: string, identity: string, name: string, canSpeak: boolean): Promise<{ url: string; token: string } | null>;
}

export const realDriver: LiveDriver = {
  async setCanSpeak(room, identity, canSpeak) {
    const s = liveKitSettings();
    if (!s) return;
    await roomService(s).updateParticipant(room, identity, undefined, { canSubscribe: true, canPublish: canSpeak, canPublishData: true });
  },
  async listParticipants(room) {
    const s = liveKitSettings();
    if (!s) return [];
    try {
      return (await roomService(s).listParticipants(room)).map((p) => ({ identity: p.identity, name: p.name }));
    } catch {
      return []; // the room does not exist yet (nobody has joined)
    }
  },
  async closeRoom(room) {
    const s = liveKitSettings();
    if (!s) return;
    await roomService(s).deleteRoom(room).catch(() => {});
  },
  async pass(room, identity, name, canSpeak) {
    const s = liveKitSettings();
    if (!s) return null;
    return { url: s.url, token: await makeToken(s, { room, identity, name, canPublish: canSpeak }) };
  },
};

let driver: LiveDriver = realDriver;
export const liveDriver = (): LiveDriver => driver;
/** Tests only. */
export function setLiveDriverForTests(d: LiveDriver | null): void {
  driver = d ?? realDriver;
}
