import { describe, it, expect } from 'vitest';
import { maxBytesForMime } from '../lib/attachmentPolicy';

const MB = 1024 * 1024;

// The recorder stops at 15 minutes (64 kbps is about 7 MB), well inside the audio file limit.
describe('Voice note size limit', () => {
  it('lets a voice note of 15 minutes through with room to spare, and keeps the other limits', () => {
    for (const mime of ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg']) {
      expect(maxBytesForMime(mime)).toBe(20 * MB);
      expect(maxBytesForMime(mime)!).toBeGreaterThan((64_000 / 8) * 15 * 60 * 2);
    }
    expect(maxBytesForMime('image/jpeg')).toBe(8 * MB);
    expect(maxBytesForMime('video/mp4')).toBe(60 * MB);
  });
});
