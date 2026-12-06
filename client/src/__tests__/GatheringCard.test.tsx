import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GatheringCard, type GatheringInfo } from '../components/chat/GatheringCard';

// The card of a group Bible meditation or prayer in the chat: the scripture, the stage, who is present, the two presence buttons
// (and the King's Tokens), the founder's word first, the sharings with their language chips, and the recording sheet.

const calls: { url: string; method: string; body: any }[] = [];
function mockFetch(routes: Record<string, (body: any) => { status?: number; body: unknown }>) {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const key = Object.keys(routes).sort((a, b) => b.length - a.length).find((k) => {
      const [m, p] = k.split(' ');
      return m === method && url.startsWith(p);
    });
    const res = key ? routes[key](body) : { status: 404, body: { error: 'not found' } };
    const status = res.status ?? 200;
    return Promise.resolve({ ok: status < 300, status, headers: { get: () => 'application/json' }, json: async () => res.body });
  }));
}
afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

const MIN = 60_000;
const at = (m: number) => new Date(Date.now() + m * MIN).toISOString();
const sharing = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, personId: `p-${id}`, name, photoUrl: null, isOwn: false, createdAt: at(-2), en: { durationMs: 161_000, byteSize: 1000 }, fr: null, note: null, ...over,
});
const info = (over: Partial<GatheringInfo> = {}): GatheringInfo => ({
  eventId: 'e1', communityId: 'hq', kind: 'MEDITATION', title: 'Group Bible meditation',
  // Started 35 minutes ago: the sharing stage.
  startsAt: at(-35), endsAt: at(25), cancelled: false, stage: 'SHARING',
  scriptureRef: 'Psalm 1:1–3', scripture: 'His delight is in the law of the Lord.',
  present: { count: 2, faces: [{ personId: 'a', name: 'Grace Atangana', photoUrl: null }, { personId: 'b', name: 'Paul Tchinda', photoUrl: null }] },
  mine: { startAt: null, endAt: null, tokens: null },
  windows: { startOpensAt: at(-40), startClosesAt: at(-5), endOpensAt: at(15), endClosesAt: at(40) },
  reward: 25, sharingOpen: true, isFounder: false, maxMs: 250_000,
  founderWord: sharing('f', 'Evangelist Stanley', { fr: { durationMs: 240_000, byteSize: 1000 }, note: 'Meditate day and night.' }),
  sharings: [sharing('1', 'Grace Atangana', { fr: { durationMs: 150_000, byteSize: 1000 } }), sharing('2', 'Paul Tchinda', { en: null, fr: { durationMs: 178_000, byteSize: 1000 } }), sharing('3', 'Marie Nkeng'), sharing('4', 'John Fon')],
  ...over,
});

describe('Gathering card', () => {
  it('shows the scripture, the stage, who is present, the founder’s word first and three sharings with their language chips', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info() }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-card-e1')).toBeInTheDocument();
    expect(screen.getByTestId('gathering-scripture')).toHaveTextContent('His delight is in the law of the Lord.');
    expect(screen.getByTestId('gathering-stage').querySelector('[aria-current="step"]')).toHaveTextContent('Sharing');
    expect(screen.getByTestId('gathering-present')).toHaveTextContent('2 present');
    expect(screen.getByTestId('gathering-founder')).toHaveTextContent('Evangelist Stanley');
    expect(screen.getByTestId('gathering-founder')).toHaveTextContent('Meditate day and night.');
    const rows = screen.getByTestId('gathering-sharings').querySelectorAll('li');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('🇬🇧 ▶ 2:41');
    expect(rows[0]).toHaveTextContent('🇫🇷 ▶ 2:30');
    expect(rows[1]).not.toHaveTextContent('🇬🇧');
    fireEvent.click(screen.getByTestId('gathering-see-all'));
    expect(screen.getByTestId('gathering-sharings').querySelectorAll('li')).toHaveLength(4);
    expect(screen.getByTestId('gathering-reward')).toHaveTextContent("+25 King's Tokens");
    // Start is closed (35 minutes in), the end opens later.
    expect(screen.getByTestId('presence-start')).toBeDisabled();
    expect(screen.getByTestId('presence-end')).toBeDisabled();
    expect(screen.getByTestId('presence-end')).toHaveTextContent('🔒');
  });

  it('“I am here” marks the start; at the end the tokens are shown', async () => {
    const start = info({ startsAt: at(-3), endsAt: at(57), stage: 'MEDITATE', windows: { startOpensAt: at(-8), startClosesAt: at(27), endOpensAt: at(47), endClosesAt: at(72) } });
    mockFetch({
      'GET /api/gatherings/e1': () => ({ body: start }),
      'POST /api/gatherings/e1/presence': () => ({ body: { tokens: 0, card: { ...start, mine: { startAt: at(0), endAt: null, tokens: null }, present: { ...start.present, count: 3 } } } }),
    });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    const btn = await screen.findByTestId('presence-start');
    expect(btn).toHaveTextContent('I am here');
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('presence-start')).toHaveTextContent('✓ I was here at the start'));
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ phase: 'START' });
    expect(screen.getByTestId('gathering-present')).toHaveTextContent('3 present');
  });

  it('after both, the received tokens are said', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ mine: { startAt: at(-30), endAt: at(-1), tokens: 25 } }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-reward')).toHaveTextContent("+25 King's Tokens received");
    expect(screen.getByTestId('presence-start')).toHaveTextContent('✓ I was here at the start');
    expect(screen.getByTestId('presence-end')).toHaveTextContent('✓ I stayed to the end');
  });

  it('a prayer card says “Share a prayer request”; the button opens the recording sheet with the member’s language first', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ kind: 'PRAYER' }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    const share = await screen.findByTestId('gathering-share');
    expect(share).toHaveTextContent('Share a prayer request');
    expect(screen.getByTestId('gathering-stage')).toHaveTextContent('Prayer requests');
    fireEvent.click(share);
    const sheet = screen.getByTestId('gathering-recorder');
    expect(sheet).toHaveTextContent('2 to 3 minutes');
    const blocks = sheet.querySelectorAll('[data-testid^="recorder-"]');
    expect(blocks[0]).toHaveAttribute('data-testid', 'recorder-en');
    expect(blocks[1]).toHaveTextContent('(optional)');
    expect(screen.getByTestId('gathering-send')).toBeDisabled();
  });

  it('before the start it says when it starts; no share button once sharing is closed', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ startsAt: at(4), endsAt: at(64), stage: 'BEFORE', sharingOpen: false, sharings: [], founderWord: null }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-stage')).toHaveTextContent('Starts at');
    expect(screen.queryByTestId('gathering-share')).toBeNull();
    expect(screen.getByText('No sharing yet.')).toBeInTheDocument();
  });
});
