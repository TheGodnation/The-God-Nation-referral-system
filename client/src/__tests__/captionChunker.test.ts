import { describe, it, expect } from 'vitest';
import { ClipCutter, MAX_CLIP_MS, MIN_CLIP_MS, MIN_VOICED_MS, PAUSE_MS, VOICE_LEVEL } from '../lib/captionChunker';

const LOUD = VOICE_LEVEL * 4;
const QUIET = 0;
function run(c: ClipCutter, ms: number, level: number): boolean {
  let cut = false;
  for (let t = 0; t < ms && !cut; t += 100) cut = c.feed(100, level);
  return cut;
}

describe('cutting the voice into clips for the captions', () => {
  it('does not cut during speech, then cuts at the first pause after the minimum time', () => {
    const c = new ClipCutter();
    expect(run(c, MIN_CLIP_MS - 200, LOUD)).toBe(false);
    expect(run(c, PAUSE_MS - 100, QUIET)).toBe(false);
    expect(run(c, 300, QUIET)).toBe(true);
    expect(c.worthSending).toBe(true);
  });

  it('does not cut at a pause that comes too early, but never lets a clip run past the maximum', () => {
    const c = new ClipCutter();
    expect(run(c, 1000, LOUD)).toBe(false);
    expect(run(c, 1500, QUIET)).toBe(false); // a pause, but only 2.5 s in
    const d = new ClipCutter();
    expect(run(d, MAX_CLIP_MS + 500, LOUD)).toBe(true);
  });

  it('a clip with hardly any speech is not worth sending, and a new clip starts clean', () => {
    const c = new ClipCutter();
    run(c, 300, LOUD);
    run(c, MIN_CLIP_MS + PAUSE_MS, QUIET);
    expect(300 < MIN_VOICED_MS).toBe(true);
    expect(c.worthSending).toBe(false);
    c.reset();
    run(c, 2000, LOUD);
    expect(c.worthSending).toBe(true);
    c.reset();
    expect(c.worthSending).toBe(false);
  });
});
