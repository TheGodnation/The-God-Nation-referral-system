import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useLiveConnected, useLivePoke, resetLiveLineForTests, type LivePoke } from '../lib/liveLine';
import { useAdaptivePoll } from '../lib/chatSync';

// The client half of the live line: opens while a screen is on, passes the signals on, reconnects, and rests when refused.
class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  readyState = 0;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
    this.onclose?.();
  }
  say(m: unknown) {
    this.readyState = 1;
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

const seen: LivePoke[] = [];
function Probe() {
  useLivePoke((p) => seen.push(p));
  const live = useLiveConnected();
  return <p data-testid="status">{live ? 'live' : 'quiet'}</p>;
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
  seen.length = 0;
  resetLiveLineForTests();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('The live line (phone side)', () => {
  it('opens when a screen is on, is live after the hello, and passes signals on', () => {
    render(<Probe />);
    expect(FakeSocket.all).toHaveLength(1);
    expect(FakeSocket.all[0].url).toMatch(/^wss?:\/\/.+\/api\/live$/);
    expect(screen.getByTestId('status')).toHaveTextContent('quiet');
    act(() => FakeSocket.all[0].say({ t: 'hello', v: 1 }));
    expect(screen.getByTestId('status')).toHaveTextContent('live');
    act(() => FakeSocket.all[0].say({ t: 'poke', k: 'g', id: 'c1' }));
    act(() => FakeSocket.all[0].say({ t: 'poke', k: 'p', id: 'x9' }));
    expect(seen).toEqual([{ k: 'g', id: 'c1' }, { k: 'p', id: 'x9' }]);
  });

  it('reconnects after a drop, and tells the screens to catch up once it is back', () => {
    render(<Probe />);
    act(() => FakeSocket.all[0].say({ t: 'hello' }));
    act(() => FakeSocket.all[0].close());
    expect(screen.getByTestId('status')).toHaveTextContent('quiet');
    act(() => {
      vi.advanceTimersByTime(3100);
    });
    expect(FakeSocket.all).toHaveLength(2);
    act(() => FakeSocket.all[1].say({ t: 'hello' }));
    expect(screen.getByTestId('status')).toHaveTextContent('live');
    expect(seen).toContainEqual({ k: '*', id: '' });
  });

  it('rests for a few minutes when it is refused three times in a row', () => {
    render(<Probe />);
    for (let i = 0; i < 3; i++) {
      act(() => FakeSocket.all[i].close());
      act(() => {
        vi.advanceTimersByTime(40_000);
      });
    }
    const afterThree = FakeSocket.all.length;
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(FakeSocket.all.length).toBe(afterThree);
    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(FakeSocket.all.length).toBeGreaterThan(afterThree);
  });

  it('sends a ping now and then, and closes a while after the last screen has gone', () => {
    const { unmount } = render(<Probe />);
    act(() => FakeSocket.all[0].say({ t: 'hello' }));
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    expect(FakeSocket.all[0].sent.some((s) => s.includes('ping'))).toBe(true);
    unmount();
    expect(FakeSocket.all[0].readyState).toBe(1);
    act(() => {
      vi.advanceTimersByTime(21_000);
    });
    expect(FakeSocket.all[0].readyState).toBe(3);
  });
});

let checks = 0;
// Whether the check found something going on (new messages, someone typing or recording).
let somethingGoingOn = true;
function Chat() {
  const poke = useAdaptivePoll(async () => {
    checks += 1;
    return somethingGoingOn;
  }, 5000);
  useLivePoke((p) => p.k === 'g' && poke());
  return null;
}

describe('A chat with the live line', () => {
  it('asks every few seconds without the line, and only as a safety net with it; a signal asks at once', async () => {
    checks = 0;
    somethingGoingOn = true;
    render(<Chat />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    expect(checks).toBeGreaterThanOrEqual(2);
    // The line comes up: one look at once (nothing may have been missed), then the slow pace once things are quiet.
    somethingGoingOn = false;
    const before = checks;
    await act(async () => FakeSocket.all[0].say({ t: 'hello' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(checks).toBe(before + 1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(checks).toBe(before + 1);
    await act(async () => FakeSocket.all[0].say({ t: 'poke', k: 'g', id: 'c1' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(checks).toBe(before + 2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(checks).toBeGreaterThanOrEqual(before + 3);
    // While someone is typing or recording the checks keep the usual pace, so the sign goes away soon after they stop.
    somethingGoingOn = true;
    await act(async () => FakeSocket.all[0].say({ t: 'poke', k: 'g', id: 'c1' }));
    const during = checks;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(16_000);
    });
    expect(checks).toBeGreaterThanOrEqual(during + 3);
  });
});

describe('Message IDs made on the phone', () => {
  it('are unique, and accepted by the server rule (8 to 64 letters, digits, dash, underscore)', async () => {
    const { newClientId } = await import('../lib/chatSync');
    const ids = new Set(Array.from({ length: 50 }, () => newClientId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});
