import { RtcTokenBuilder } from 'agora-token';
import type { LiveDriver } from './liveKit';

// Agora as the sound service of a live event. Settings (in Render): AGORA_APP_ID and AGORA_APP_CERTIFICATE (32 letters and digits each).
//
// Agora has no call that switches one person's microphone on or off. So the server decides who may speak by the pass it signs: a listener's
// pass has no right to send sound at all; the pass of the person whose turn it is has the right to send sound only until their turn ends
// (Agora itself refuses sound after that moment). The server never relies on the person's own screen for this.
// The "url" the page receives is the App ID. Who is in the room comes from the page's own heartbeat (lib/livePresence.ts), because Agora
// does not tell us the names.

const HEX32 = /^[0-9a-f]{32}$/i;
const SIX_HOURS = 6 * 3600;

export function agoraSettings(env: NodeJS.ProcessEnv = process.env): { appId: string; certificate: string } | null {
  const appId = (env.AGORA_APP_ID ?? '').trim();
  const certificate = (env.AGORA_APP_CERTIFICATE ?? '').trim();
  return HEX32.test(appId) && HEX32.test(certificate) ? { appId, certificate } : null;
}

/** What is wrong with the Agora settings, in plain words (empty when they look right). Never includes a value. */
export function agoraProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const appId = (env.AGORA_APP_ID ?? '').trim();
  const certificate = (env.AGORA_APP_CERTIFICATE ?? '').trim();
  const out: string[] = [];
  if (!appId) out.push('AGORA_APP_ID is missing.');
  else if (!HEX32.test(appId)) out.push('AGORA_APP_ID should be 32 letters and digits. A different value may have been pasted here.');
  if (!certificate) out.push('AGORA_APP_CERTIFICATE is missing.');
  else if (!HEX32.test(certificate)) out.push('AGORA_APP_CERTIFICATE should be 32 letters and digits. A different value may have been pasted here.');
  else if (certificate === appId) out.push('AGORA_APP_CERTIFICATE is the same as AGORA_APP_ID. The two values must be different.');
  return out;
}

/** A pass into the channel, with the right to send sound only when `canSpeak`, and then only until `speakUntil`. */
export function agoraToken(s: { appId: string; certificate: string }, channel: string, account: string, canSpeak: boolean, speakUntil?: Date, now = Date.now()): string {
  const speakSeconds = !canSpeak ? 0 : speakUntil ? Math.max(1, Math.ceil((speakUntil.getTime() - now) / 1000) + 1) : SIX_HOURS;
  return RtcTokenBuilder.buildTokenWithUidAndPrivilege(s.appId, s.certificate, channel, account, SIX_HOURS, SIX_HOURS, Math.min(speakSeconds, SIX_HOURS), 0, 0);
}

export const agoraDriver: LiveDriver = {
  configured: () => agoraSettings() !== null,
  // Enforced by the signed pass (see above): nothing to call.
  async setCanSpeak() {},
  async listParticipants() {
    return [];
  },
  async closeRoom() {},
  async pass(room, identity, _name, canSpeak, speakUntil) {
    const s = agoraSettings();
    if (!s) return null;
    return { url: s.appId, token: agoraToken(s, room, identity, canSpeak, speakUntil) };
  },
};
