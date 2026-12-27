import { describe, expect, it, vi } from 'vitest';
import { KeepSending } from '../core/keepSending';
import { clean, crashReport, updateNeed } from '../core/appHealth';

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('sending without a chat open', () => {
  function make(waiting: { n: number }, sends: (() => Promise<unknown>)) {
    const timers: { fn: () => void; ms: number }[] = [];
    const k = new KeepSending({ waiting: () => waiting.n > 0, send: sends, setTimer: (fn, ms) => timers.push({ fn, ms }), clearTimer: (i) => { timers.splice((i as number) - 1, 1); } });
    return { k, timers };
  }

  it('asks nothing when nothing waits, and sends at once when something does', async () => {
    const w = { n: 0 };
    const send = vi.fn(async () => { w.n = 0; });
    const { k, timers } = make(w, send);
    k.start();
    await settle();
    expect(send).not.toHaveBeenCalled();
    expect(timers).toHaveLength(0);
    w.n = 1;
    k.now(); // the network is back
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(0);
  });

  it('tries again later and later while something still waits, at once when the network is back, and not once the app is away', async () => {
    const w = { n: 1 };
    const send = vi.fn().mockRejectedValue(new Error('offline'));
    const { k, timers } = make(w, send);
    k.start();
    await settle();
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      waits.push(timers[0].ms);
      timers[0].fn();
      await settle();
    }
    expect(waits).toEqual([10_000, 20_000, 40_000, 80_000, 120_000, 120_000]);
    k.now();
    await settle();
    expect(timers[0].ms).toBe(10_000);
    k.stop();
    expect(timers).toHaveLength(0);
    const before = send.mock.calls.length;
    k.now();
    await settle();
    expect(send).toHaveBeenCalledTimes(before);
  });
});

describe('an error report', () => {
  it('says what went wrong and nothing about the person', () => {
    const e = new Error('Could not open https://x.example/a?key=1 for ada@example.com, +237 699 12 34 56');
    e.stack = `Error: x\n at f (https://host/index.android.bundle:1:234)\n at g (file:///data/user/0/files/a.db)\n ${'A'.repeat(43)}`;
    const r = crashReport(e, true, '2.0.0 (100)', 'android 14');
    expect(r).toMatchObject({ kind: 'app', fatal: true, version: '2.0.0 (100)', message: 'Error: Could not open [link] for [email], [number]' });
    expect(r.stack).toContain('bundle:1:234');
    expect(r.stack).not.toMatch(/data\/user|AAAA/);
    expect(crashReport('plain words', false, '', '').message).toBe('Error: plain words');
    expect(clean('x'.repeat(20) + ' y', 5)).toHaveLength(5);
  });
});

describe('a new version', () => {
  it('is offered, or asked for when this one is too old; nothing when the server says nothing', () => {
    expect(updateNeed(100, { min: 0, latest: 0 })).toBe('none');
    expect(updateNeed(100, { min: 0, latest: 101 })).toBe('offer');
    expect(updateNeed(100, { min: 101, latest: 101 })).toBe('must');
    expect(updateNeed(101, { min: 101, latest: 101 })).toBe('none');
    for (const odd of [null, 'x', { min: 'a' }]) expect(updateNeed(100, odd)).toBe('none');
    expect(updateNeed(Number.NaN, { min: 5, latest: 5 })).toBe('none');
  });
});
