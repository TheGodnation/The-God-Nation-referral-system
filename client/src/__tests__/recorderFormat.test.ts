import { describe, it, expect, vi, afterEach } from 'vitest';
import { pickRecorderMime } from '../lib/chatMedia';

// Voice notes: WebM where the phone can (the server turns it into AAC for everybody); Apple's phones record AAC themselves.
const supports = (types: string[], vendor = 'Google Inc.') => {
  vi.stubGlobal('MediaRecorder', { isTypeSupported: (t: string) => types.includes(t) });
  vi.stubGlobal('navigator', { vendor });
};
afterEach(() => vi.unstubAllGlobals());

describe('the format a voice note is recorded in', () => {
  it('is WebM on an Android phone, even one that offers AAC', () => {
    supports(['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus']);
    expect(pickRecorderMime('audio')).toBe('audio/webm;codecs=opus');
  });
  it('is MP4 with AAC sound on an Apple phone', () => {
    supports(['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus'], 'Apple Computer, Inc.');
    expect(pickRecorderMime('audio')).toBe('audio/mp4;codecs=mp4a.40.2');
  });
  it('is still MP4 for a phone that records nothing else', () => {
    supports(['audio/mp4']);
    expect(pickRecorderMime('audio')).toBe('audio/mp4');
  });
});
