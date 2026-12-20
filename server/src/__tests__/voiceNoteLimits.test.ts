import { describe, it, expect } from 'vitest';
import { maxBytesForMime } from '../lib/attachmentPolicy';

const MB = 1024 * 1024;

// A voice note can last up to an hour: at 64 kbps that is about 29 MB, so the audio limit is 32 MB. Other files keep their limits.
describe('Voice note size limit', () => {
  it('lets a voice note of an hour through (every voice format), and keeps the other limits', () => {
    for (const mime of ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg']) {
      expect(maxBytesForMime(mime)).toBe(32 * MB);
      expect(maxBytesForMime(mime)!).toBeGreaterThan((64_000 / 8) * 3600); // an hour at 64 kbps
    }
    expect(maxBytesForMime('image/jpeg')).toBe(8 * MB);
    expect(maxBytesForMime('application/pdf')).toBe(15 * MB);
    expect(maxBytesForMime('video/mp4')).toBe(60 * MB);
    expect(maxBytesForMime('audio/wav')).toBe(20 * MB);
  });
});
