import { describe, expect, it } from 'vitest';
import { mergeThread, readSoFar, unreadIds } from '../core/thread';

const msg = (n: number, extra: object = {}) => ({ id: `m${n}`, createdAt: new Date(1_700_000_000_000 + n * 1000).toISOString(), body: `hello ${n}`, isOwn: false, ...extra });

describe('scrolling back', () => {
  it('puts the older messages before the kept ones, once each, the kept copy winning', () => {
    const merged = mergeThread([msg(1), msg(2), msg(3, { body: 'old copy' })], [msg(3), msg(4)]);
    expect(merged.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(merged[2].body).toBe('hello 3');
    const kept = [msg(1)];
    expect(mergeThread([], kept)).toBe(kept);
  });
});

describe('what is unread', () => {
  const thread = [msg(1), msg(2, { isOwn: true }), msg(3), msg(4, { kind: 'JOINED' }), msg(5), msg(6, { isOwn: true })];
  it('is the newest messages written by others, as the server counts them', () => {
    expect(unreadIds(thread, 0)).toEqual([]);
    expect(unreadIds(thread, 2)).toEqual(['m3', 'm5']);
    expect(unreadIds(thread, 9)).toEqual(['m1', 'm3', 'm5']);
  });
  it('goes down only as far as was seen without skipping one', () => {
    expect(readSoFar(['a', 'b', 'c'], new Set(['a', 'b']))).toEqual({ upTo: 'b', rest: ['c'] });
    expect(readSoFar(['a', 'b', 'c'], new Set(['b', 'c']))).toEqual({ upTo: null, rest: ['a', 'b', 'c'] });
    expect(readSoFar([], new Set(['x']))).toEqual({ upTo: null, rest: [] });
  });
});
