import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { PrayerSection } from '../components/chat/PrayerSection';
import type { GatheringInfo, PrayerRoundItem } from '../components/chat/GatheringCard';

// A very poor line: the voice prayed on the phone is kept and sent again until it gets through (the phone says so), and a voice that
// is refused for good (the prayer is over) stops being tried.

const uploads: string[] = [];
let uploadFails = 0;
vi.mock('../lib/chatMedia', async (orig) => ({
  ...(await orig<typeof import('../lib/chatMedia')>()),
  uploadChatFile: vi.fn(async () => {
    uploads.push('up');
    if (uploadFails > 0) {
      uploadFails -= 1;
      throw new Error('network');
    }
    return { storageKey: 'k', mimeType: 'audio/webm', byteSize: 100 };
  }),
}));
vi.mock('../components/chat/useVoiceRecorder', () => ({
  useVoiceRecorder: () => ({ active: false, elapsed: 0, start: async () => true, stop: async () => ({ blob: new Blob(['x'], { type: 'audio/webm' }), mime: 'audio/webm', durationMs: 5000 }) }),
}));

const at = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const round = (over: Partial<PrayerRoundItem> = {}): PrayerRoundItem => ({
  id: 'r1', topicId: null, title: 'For the nations', privateTopic: false, startedBy: 'Stanley', startedByMe: false, startedAt: at(-1), endsAt: at(1), plannedMs: 120_000,
  active: true, instruction: null, joined: 3, faces: [], voices: [], mix: null, mine: { joined: false, sent: false }, ...over,
});
const info = (rounds: PrayerRoundItem[], activeRoundId: string | null): GatheringInfo =>
  ({ eventId: 'e1', communityId: 'c1', kind: 'PRAYER', title: 'Group prayer', cancelled: false, endsAt: at(30), canLead: false, leaders: [], topics: [], rounds, activeRoundId, room: { topicsOpen: true } }) as unknown as GatheringInfo;

afterEach(() => {
  vi.unstubAllGlobals();
  uploads.length = 0;
  uploadFails = 0;
});

describe('A prayer voice on a very poor line', () => {
  it('is kept and sent again until it gets through', async () => {
    uploadFails = 2;
    let posted = 0;
    const joined = info([round({ mine: { joined: true, sent: false } })], 'r1');
    const finished = info([round({ active: false, endsAt: at(-1), mine: { joined: true, sent: true } })], null);
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      let body: unknown = {};
      if (method === 'POST' && url.endsWith('/join')) body = joined;
      if (method === 'POST' && url.endsWith('/voice')) {
        posted += 1;
        body = finished;
      }
      return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body });
    }));
    const onInfo = vi.fn();
    const { rerender } = render(<PrayerSection info={info([round()], 'r1')} onInfo={onInfo} now={Date.now()} />);
    fireEvent.click(screen.getByTestId('join-prayer'));
    await waitFor(() => expect(onInfo).toHaveBeenCalled());
    // The prayer ends (the leader's Amen): the phone stops recording and starts sending.
    rerender(<PrayerSection info={info([round({ active: false, endsAt: at(-0.1), mine: { joined: true, sent: false } })], null)} onInfo={onInfo} now={Date.now()} />);
    await waitFor(() => expect(screen.getByText(/Your prayer is saved/)).toBeInTheDocument());
    // The line comes back: it goes through at once.
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(uploads.length).toBeGreaterThanOrEqual(2));
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(posted).toBe(1), { timeout: 4000 });
    expect(uploads).toHaveLength(3);
  });
});
