import { AccessToken, RoomServiceClient, TrackType } from 'livekit-server-sdk';
import { agoraDriver } from './liveAgora';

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

// ---- What the live-event logic asks of the sound service, behind a small interface (so each service plugs in, and tests need no network) ----

export type LiveProvider = 'livekit' | 'agora' | 'daily';
export const LIVE_PROVIDERS: LiveProvider[] = ['livekit', 'agora', 'daily'];
export const PROVIDER_LABEL: Record<LiveProvider, string> = { livekit: 'LiveKit', agora: 'Agora', daily: 'Daily' };
export const isLiveProvider = (v: unknown): v is LiveProvider => typeof v === 'string' && (LIVE_PROVIDERS as string[]).includes(v);

export interface LiveDriver {
  /** Whether this service's settings are in place on the server. */
  configured(): boolean;
  /** Lets one person speak in the room (true) or only listen (false). */
  setCanSpeak(room: string, identity: string, canSpeak: boolean): Promise<void>;
  /** Who is in the room right now (identity = person id), and whether their microphone is on (undefined: the service cannot say). */
  listParticipants(room: string): Promise<{ identity: string; name: string; micOn?: boolean }[]>;
  /** Closes the room and sends everyone out. */
  closeRoom(room: string): Promise<void>;
  /** A pass into the room, or null when the service is not set up. */
  pass(room: string, identity: string, name: string, canSpeak: boolean, speakUntil?: Date): Promise<{ url: string; token: string } | null>;
}

/** One person in the room as LiveKit reports them: their microphone is on when they send sound that is not muted. */
export function listenerOf(p: { identity: string; name: string; tracks?: { type: TrackType; muted: boolean }[] }): { identity: string; name: string; micOn: boolean } {
  return { identity: p.identity, name: p.name, micOn: (p.tracks ?? []).some((t) => t.type === TrackType.AUDIO && !t.muted) };
}

export const liveKitDriver: LiveDriver = {
  configured: () => liveKitSettings() !== null,
  async setCanSpeak(room, identity, canSpeak) {
    const s = liveKitSettings();
    if (!s) return;
    await roomService(s).updateParticipant(room, identity, undefined, { canSubscribe: true, canPublish: canSpeak, canPublishData: true });
  },
  async listParticipants(room) {
    const s = liveKitSettings();
    if (!s) return [];
    try {
      return (await roomService(s).listParticipants(room)).map(listenerOf);
    } catch {
      return []; // the room does not exist yet (nobody has joined)
    }
  },
  async closeRoom(room) {
    const s = liveKitSettings();
    if (!s) return;
    await roomService(s).deleteRoom(room).catch(() => {});
  },
  async pass(room, identity, name, canSpeak, _speakUntil) {
    const s = liveKitSettings();
    if (!s) return null;
    return { url: s.url, token: await makeToken(s, { room, identity, name, canPublish: canSpeak }) };
  },
};

// Daily plugs in here when its account is connected (its settings are not on the server yet).
const notYet: LiveDriver = {
  configured: () => false,
  async setCanSpeak() {},
  async listParticipants() { return []; },
  async closeRoom() {},
  async pass() { return null; },
};
const drivers: Record<LiveProvider, LiveDriver> = { livekit: liveKitDriver, agora: agoraDriver, daily: notYet };

let override: LiveDriver | null = null;
export const driverFor = (provider: string): LiveDriver => override ?? (isLiveProvider(provider) ? drivers[provider] : notYet);
/** Tests only: one stand-in used for every service. */
export function setLiveDriverForTests(d: LiveDriver | null): void {
  override = d;
}

/** The services that are set up, and which one a new event uses unless the host picks another (LIVE_PROVIDER, else the first set up). */
export function providerChoices(env: NodeJS.ProcessEnv = process.env): { id: LiveProvider; label: string; configured: boolean; isDefault: boolean }[] {
  const configured = LIVE_PROVIDERS.filter((p) => driverFor(p).configured());
  const wanted = String(env.LIVE_PROVIDER ?? '').trim().toLowerCase();
  const def = (isLiveProvider(wanted) && configured.includes(wanted) ? wanted : configured[0]) ?? 'livekit';
  return LIVE_PROVIDERS.map((id) => ({ id, label: PROVIDER_LABEL[id], configured: configured.includes(id), isDefault: id === def }));
}
