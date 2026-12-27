import { describe, it, expect, vi, beforeEach } from 'vitest';

// Agora's adapter, with the Agora page code replaced by a note-taker: listeners join as audience; to speak the adapter first takes a fresh
// pass (the server gives it only for the person's turn), then becomes a host and publishes; afterwards it goes back to audience.
const calls: string[] = [];
const handlers: Record<string, (...a: any[]) => any> = {};
const track = { stop: vi.fn(), close: vi.fn() };
const remote = { audioTrack: { setVolume: (v: number) => calls.push(`volume:${v}`), play: () => {} } };
const client = {
  remoteUsers: [remote],
  on: (e: string, h: (...a: any[]) => any) => { handlers[e] = h; },
  enableAudioVolumeIndicator: () => calls.push('volume'),
  setClientRole: async (r: string) => { calls.push(`role:${r}`); },
  join: async (...a: unknown[]) => { calls.push(`join:${a.join('|')}`); },
  renewToken: async (t: string) => { calls.push(`renew:${t}`); },
  publish: async () => { calls.push('publish'); },
  unpublish: async () => { calls.push('unpublish'); },
  subscribe: async () => { calls.push('subscribe'); },
  leave: async () => { calls.push('leave'); },
};
vi.mock('agora-rtc-sdk-ng', () => ({ default: { setLogLevel: () => {}, createClient: () => client, createMicrophoneAudioTrack: async () => track } }));

beforeEach(() => {
  calls.length = 0;
  track.stop.mockClear();
  track.close.mockClear();
});

describe('the Agora adapter', () => {
  it('joins as audience with the App ID, channel, pass and account', async () => {
    const { agoraAdapter } = await import('../lib/liveRoomAgora');
    const talking = vi.fn();
    const a = agoraAdapter({ onTalking: talking, onDisconnected: vi.fn(), freshPass: async () => ({ url: 'app', token: 'speak-token' }) });
    await a.connect({ url: 'app', token: 'listen-token', room: 'ge-1', identity: 'p1' });
    expect(calls).toEqual(['volume', 'role:audience', 'join:app|ge-1|listen-token|p1']);
    handlers['volume-indicator']([{ uid: 'p9', level: 40 }, { uid: 'p8', level: 1 }]);
    expect(talking).toHaveBeenCalledWith(new Set(['p9']));
  });

  it('is silent on this phone while its person records, and heard again after', async () => {
    const { agoraAdapter } = await import('../lib/liveRoomAgora');
    const a = agoraAdapter({ onTalking: vi.fn(), onDisconnected: vi.fn(), freshPass: async () => ({ url: 'app', token: 't' }) });
    await a.connect({ url: 'app', token: 'listen-token', room: 'ge-1', identity: 'p1' });
    calls.length = 0;
    a.setQuiet(true);
    // Someone who starts to speak meanwhile is silent too.
    await handlers['user-published'](remote, 'audio');
    a.setQuiet(false);
    expect(calls).toEqual(['volume:0', 'subscribe', 'volume:0', 'volume:100']);
  });

  it('speaks only after a fresh pass: renew, host, publish; and goes back to audience at the end', async () => {
    const { agoraAdapter } = await import('../lib/liveRoomAgora');
    const a = agoraAdapter({ onTalking: vi.fn(), onDisconnected: vi.fn(), freshPass: async () => ({ url: 'app', token: 'speak-token' }) });
    await a.connect({ url: 'app', token: 'listen-token', room: 'ge-1', identity: 'p1' });
    calls.length = 0;
    await a.setMic(true);
    expect(calls).toEqual(['renew:speak-token', 'role:host', 'publish']);
    expect(a.micOn()).toBe(true);
    calls.length = 0;
    await a.setMic(false);
    expect(calls).toEqual(['unpublish', 'role:audience']);
    expect(track.close).toHaveBeenCalled();
    expect(a.micOn()).toBe(false);
    await a.disconnect();
    expect(calls[calls.length - 1]).toBe('leave');
  });

  it('renews the pass when Agora warns that it will run out, and reports a lost connection', async () => {
    const { agoraAdapter } = await import('../lib/liveRoomAgora');
    const gone = vi.fn();
    const a = agoraAdapter({ onTalking: vi.fn(), onDisconnected: gone, freshPass: async () => ({ url: 'app', token: 'again' }) });
    await a.connect({ url: 'app', token: 't', room: 'r', identity: 'p1' });
    calls.length = 0;
    await handlers['token-privilege-will-expire']();
    expect(calls).toEqual(['renew:again']);
    handlers['connection-state-change']('DISCONNECTED');
    expect(gone).toHaveBeenCalled();
  });
});
