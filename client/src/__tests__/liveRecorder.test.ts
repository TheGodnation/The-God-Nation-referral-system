import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startLiveRecorder } from '../lib/liveRecorder';

// The recording of a live on the teacher's page: people who start and stop speaking are mixed in and out, every piece reaches the server in
// order whatever the line does, and "done" comes last. (With a real browser and real sound it was checked by hand.)
let rec: FakeRecorder;
class FakeRecorder {
  static isTypeSupported = (t: string) => t === 'audio/webm';
  state = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor() { rec = this; }
  start() { this.state = 'recording'; }
  piece(text = 'x') { this.ondataavailable?.({ data: new Blob([text]) }); }
  stop() { this.state = 'inactive'; this.piece('last'); this.onstop?.(); }
}
const wired = new Set<unknown>();
class FakeAudio {
  state = 'running';
  createMediaStreamDestination() { return { stream: {} }; }
  createMediaStreamSource(s: { t: unknown[] }) { const t = s.t[0]; return { connect: () => wired.add(t), disconnect: () => wired.delete(t) }; }
  resume = async () => {};
  close = async () => {};
}
const track = () => ({ readyState: 'live' }) as MediaStreamTrack;
const settle = () => vi.advanceTimersByTimeAsync(5);

beforeEach(() => {
  vi.useFakeTimers();
  wired.clear();
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('AudioContext', FakeAudio);
  vi.stubGlobal('MediaStream', class { constructor(public t: unknown[]) {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the recorder of a live', () => {
  it('mixes in whoever speaks, and takes them out again', async () => {
    const host = track();
    const guest = track();
    let now = [host];
    const stop = startLiveRecorder({ tracks: () => now, send: async () => {}, done: async () => {} })!;
    expect([...wired]).toEqual([host]);
    now = [host, guest];
    await vi.advanceTimersByTimeAsync(600);
    expect(wired.size).toBe(2);
    now = [host];
    await vi.advanceTimersByTimeAsync(600);
    expect([...wired]).toEqual([host]);
    stop();
  });

  it('sends a piece again until it has arrived, keeps the order, and says "done" once after the last', async () => {
    const log: string[] = [];
    let line = false;
    const stop = startLiveRecorder({
      tracks: () => [], wait: async () => { line = true; },
      send: async (_t, seq) => { if (!line) throw new Error('no network'); log.push(`p${seq}`); },
      done: async () => void log.push('done'),
    })!;
    rec.piece();
    rec.piece();
    await settle();
    stop();
    stop();
    await settle();
    expect(log).toEqual(['p0', 'p1', 'p2', 'done']);
  });

  it('gives up and says so when the server refuses; no recorder on this phone gives nothing', async () => {
    const failed = vi.fn();
    const done = vi.fn(async () => {});
    const send = vi.fn(async () => { throw Object.assign(new Error('no'), { status: 409 }); });
    const stop = startLiveRecorder({ tracks: () => [], send, done, onFailed: failed })!;
    rec.piece();
    await settle();
    rec.piece();
    stop();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(done).not.toHaveBeenCalled();
    vi.stubGlobal('MediaRecorder', undefined);
    expect(startLiveRecorder({ tracks: () => [], send, done })).toBeNull();
  });
});
