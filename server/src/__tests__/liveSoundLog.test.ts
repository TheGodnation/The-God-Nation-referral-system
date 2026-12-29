import { describe, expect, it } from 'vitest';
import { soundLine } from '../lib/liveSoundLog';

const at = { eventId: '11111111-aaaa', personId: '22222222-bbbb', host: false, userAgent: 'Mozilla/5.0 (Linux; Android 8.1.0; JSN-L22) Chrome/101.0' };
const sound = { mic: true, dead: false, sentKB: 40, level: 0.12, voices: 3, playing: 2, noisy: 1, hostKB: 38, hostLevel: 0.2, blocked: false, net: 'good' };

describe('the sound line written for each phone in a live', () => {
  it('says what this phone sends and receives, without names', () => {
    expect(soundLine(sound, at)).toBe('[live-sound] ev=11111111 who=22222222 member mic=on level=0.12 sent=40KB host=38KB level=0.2 voices=3 playing=2 noisy=1 net=good android=8.1.0 chrome=101');
    expect(soundLine({ ...sound, mic: false, hostLevel: -1, blocked: true }, at)).toContain('mic=off host=NOT-RECEIVED voices=3 playing=2 noisy=1 BLOCKED');
    expect(soundLine({ ...sound, dead: true }, { ...at, host: true })).toContain('HOST mic=TAKEN voices=3');
  });
  it('writes nothing for anything else', () => {
    expect(soundLine(undefined, at)).toBeNull();
    expect(soundLine({ ...sound, net: 'x'.repeat(50) }, at)).toBeNull();
  });
});
