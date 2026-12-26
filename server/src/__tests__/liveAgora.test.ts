import { describe, it, expect } from 'vitest';
import { agoraDriver, agoraProblems, agoraSettings, agoraToken } from '../lib/liveAgora';
import { markHere, hereNow, forgetEvent } from '../lib/livePresence';
import { driverFor, providerChoices } from '../lib/liveKit';

const APP = '0123456789abcdef0123456789abcdef';
const CERT = 'fedcba9876543210fedcba9876543210';

describe('the Agora settings are checked in plain words', () => {
  it('accepts 32-character values, and says what is missing or mixed up, never showing a value', () => {
    expect(agoraSettings({ AGORA_APP_ID: APP, AGORA_APP_CERTIFICATE: CERT } as never)).toEqual({ appId: APP, certificate: CERT });
    expect(agoraProblems({} as never)).toEqual(['AGORA_APP_ID is missing.', 'AGORA_APP_CERTIFICATE is missing.']);
    expect(agoraProblems({ AGORA_APP_ID: 'wss://x', AGORA_APP_CERTIFICATE: CERT } as never)[0]).toContain('AGORA_APP_ID should be 32');
    expect(agoraProblems({ AGORA_APP_ID: APP, AGORA_APP_CERTIFICATE: APP } as never)[0]).toContain('the same as AGORA_APP_ID');
    expect(agoraSettings({ AGORA_APP_ID: APP } as never)).toBeNull();
    for (const p of agoraProblems({ AGORA_APP_ID: 'x'.repeat(10), AGORA_APP_CERTIFICATE: CERT } as never)) expect(p).not.toContain(CERT);
  });
});

describe('a pass into an Agora channel: the right to speak is in the signed pass', () => {
  const s = { appId: APP, certificate: CERT };
  it('makes a different pass for a listener, a speaker with a limited turn, and the host', () => {
    const now = Date.parse('2026-12-26T20:00:00Z');
    const listener = agoraToken(s, 'room1', 'p1', false, undefined, now);
    const speakerShort = agoraToken(s, 'room1', 'p1', true, new Date(now + 120_000), now);
    const speakerLong = agoraToken(s, 'room1', 'p1', true, new Date(now + 240_000), now);
    const host = agoraToken(s, 'room1', 'p1', true, undefined, now);
    for (const t of [listener, speakerShort, speakerLong, host]) expect(t.startsWith('007')).toBe(true);
    expect(new Set([listener, speakerShort, speakerLong, host]).size).toBe(4);
  });
  it('is not available until the two settings are in the environment', async () => {
    expect(agoraDriver.configured()).toBe(false);
    expect(await agoraDriver.pass('r', 'p', 'n', false)).toBeNull();
    expect(driverFor('agora')).toBe(agoraDriver);
    expect(providerChoices().find((c) => c.id === 'agora')!.configured).toBe(false);
  });
});

describe('who is listening comes from the pages\' heartbeat', () => {
  it('remembers people for about 50 seconds, forgets the silent, and forgets an ended event', () => {
    const t = 1_000_000;
    markHere('e1', 'a', t);
    markHere('e1', 'b', t + 30_000);
    expect(hereNow('e1', t + 40_000).sort()).toEqual(['a', 'b']);
    expect(hereNow('e1', t + 60_000)).toEqual(['b']);
    expect(hereNow('e2', t)).toEqual([]);
    forgetEvent('e1');
    expect(hereNow('e1', t + 31_000)).toEqual([]);
  });
});
