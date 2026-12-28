import { describe, it, expect, vi, afterEach } from 'vitest';
import { pickRecorderMime } from '../lib/chatMedia';

// Voice notes must play on everybody's phone: AAC in MP4 where the phone can make it, else WebM; never MP4 with whatever sound.
const supports = (types: string[]) => vi.stubGlobal('MediaRecorder', { isTypeSupported: (t: string) => types.includes(t) });
afterEach(() => vi.unstubAllGlobals());

describe('the format a voice note is recorded in', () => {
  it('is MP4 with AAC sound when the phone can', () => {
    supports(['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus']);
    expect(pickRecorderMime('audio')).toBe('audio/mp4;codecs=mp4a.40.2');
  });
  it('is WebM when the phone has no AAC, rather than Opus inside MP4', () => {
    supports(['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']);
    expect(pickRecorderMime('audio')).toBe('audio/webm;codecs=opus');
  });
  it('is still MP4 for a phone that records nothing else', () => {
    supports(['audio/mp4']);
    expect(pickRecorderMime('audio')).toBe('audio/mp4');
  });
});
