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
  leaders: [], canLead: false, topics: [], rounds: [], activeRoundId: null,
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
    // No promise of King's Tokens on the card.
    expect(screen.queryByTestId('gathering-reward')).toBeNull();
    expect(screen.getByTestId(`gathering-card-e1`)).not.toHaveTextContent("King's Tokens");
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

  it('once there at the start, invites the member to take part (no word about King\'s Tokens)', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ mine: { startAt: at(-30), endAt: null, tokens: null, tookPart: false } }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    const hint = await screen.findByTestId('take-part-hint');
    expect(hint).toHaveTextContent('share what touched you');
    expect(hint).not.toHaveTextContent("King's Tokens");
  });

  it('after both, the received tokens are said', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ mine: { startAt: at(-30), endAt: at(-1), tokens: 25 } }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-reward')).toHaveTextContent("+25 King's Tokens received");
    expect(screen.getByTestId('presence-start')).toHaveTextContent('✓ I was here at the start');
    expect(screen.getByTestId('presence-end')).toHaveTextContent('✓ I stayed to the end');
  });

  it('the share button opens the recording sheet with the member’s language first; the time line shows the real times', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ direction: 'Read slowly three times.', questions: ['Which tree am I?', 'What will I change?'] }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    const share = await screen.findByTestId('gathering-share');
    expect(screen.getByTestId('gathering-stage')).toHaveTextContent('Meditate quietly');
    expect(screen.getByTestId('gathering-stage')).toHaveTextContent('Closing prayer');
    expect(screen.getByTestId('gathering-direction')).toHaveTextContent('Read slowly three times.');
    expect(screen.getByTestId('gathering-questions').querySelectorAll('li')).toHaveLength(2);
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
    expect(await screen.findByTestId('gathering-status')).toHaveTextContent('Starts at');
    expect(screen.queryByTestId('gathering-share')).toBeNull();
    expect(screen.getByText('No sharing yet.')).toBeInTheDocument();
  });
});

const topic = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, personId: `p-${id}`, name, photoUrl: null, isOwn: false, text: `Topic of ${name}`, audio: null, private: false, createdAt: at(-10 + Number(id)), ...over });
const round = (id: string, over: Record<string, unknown> = {}) => ({
  id, topicId: '1', title: null, privateTopic: false, startedBy: 'Evangelist Stanley', startedByMe: false, startedAt: at(-1), endsAt: at(1), plannedMs: 120_000, active: true,
  instruction: { durationMs: 25_000, byteSize: 1000 }, joined: 21, faces: [], voices: [], mix: null, mine: { joined: false, sent: false }, ...over,
});
const prayerInfo = (over: Partial<GatheringInfo> = {}) =>
  info({ kind: 'PRAYER', title: 'Group prayer', sharings: [], founderWord: null, leaders: [{ personId: 'l1', name: 'Ruth Bih', photoUrl: null, role: 'LEAD' }, { personId: 'l2', name: 'Eric Mbah', photoUrl: null, role: 'HELPER' }], topics: [topic('1', 'Marie Nkeng'), topic('2', 'John Fon')], ...over });

describe('Prayer card', () => {
  it('shows the leaders, the topics and a finished prayer with its joined recording; no voice sharings', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: prayerInfo({ rounds: [round('r1', { active: false, endsAt: at(-3), voices: [{ id: 'v1', personId: 'a', name: 'A', durationMs: 110_000, offsetMs: 2000 }], mix: { durationMs: 120_000, byteSize: 1000, voices: 24 } })] }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('prayer-section')).toBeInTheDocument();
    expect(screen.getByTestId('prayer-leaders')).toHaveTextContent('Led by Ruth Bih · helped by Eric Mbah');
    expect(screen.getByTestId('gathering-stage')).toHaveTextContent('Praying together');
    expect(screen.queryByTestId('gathering-share')).toBeNull();
    expect(screen.getByTestId('round-r1')).toHaveTextContent('Prayed together · 24 people');
    expect(screen.getByTestId('round-r1')).toHaveTextContent('2:00');
    // A member does not see the leaders' buttons.
    expect(screen.queryByTestId('start-chips')).toBeNull();
    expect(screen.queryByTestId('new-point')).toBeNull();
  });

  it('a leader sees “Start praying” on a topic, and starts a prayer for 2 minutes', async () => {
    const started = prayerInfo({ canLead: true, rounds: [round('r2', { topicId: '2', startedByMe: true })], activeRoundId: 'r2' });
    mockFetch({
      'GET /api/gatherings/e1': () => ({ body: prayerInfo({ canLead: true }) }),
      'POST /api/gatherings/e1/rounds': () => ({ status: 201, body: started }),
    });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    const chips = await screen.findAllByTestId('start-chips');
    expect(chips).toHaveLength(2);
    fireEvent.click(screen.getAllByText(/2 min ▶ Start praying/)[1]);
    fireEvent.click(screen.getByTestId('start-round'));
    await waitFor(() => expect(screen.getByTestId('praying-now')).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/rounds'))?.body).toMatchObject({ topicId: '2', minutes: 2, instruction: null });
    expect(screen.getByTestId('praying-now')).toHaveTextContent('For John Fon');
    expect(screen.getByTestId('amen')).toBeInTheDocument();
  });

  it('a member sees “Join the prayer” while praying goes on; no Amen button for them', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: prayerInfo({ rounds: [round('r3')], activeRoundId: 'r3' }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    const banner = await screen.findByTestId('praying-now');
    expect(banner).toHaveTextContent('For Marie Nkeng');
    expect(banner).toHaveTextContent('21 praying now');
    expect(banner).toHaveTextContent('left');
    expect(screen.getByTestId('join-prayer')).toBeInTheDocument();
    expect(screen.queryByTestId('amen')).toBeNull();
  });

  it('“Give a prayer topic” sends a written, private topic', async () => {
    mockFetch({
      'GET /api/gatherings/e1': () => ({ body: prayerInfo() }),
      'POST /api/gatherings/e1/topics': () => ({ status: 201, body: prayerInfo({ topics: [topic('1', 'Marie Nkeng'), topic('2', 'John Fon'), topic('3', 'Me', { isOwn: true, text: 'My exams', private: true })] }) }),
    });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    fireEvent.click(await screen.findByTestId('give-topic'));
    expect(screen.getByTestId('topic-send')).toBeDisabled();
    fireEvent.change(screen.getByTestId('topic-text'), { target: { value: 'My exams' } });
    fireEvent.click(screen.getByTestId('topic-private'));
    fireEvent.click(screen.getByTestId('topic-send'));
    await waitFor(() => expect(screen.getByTestId('prayer-topics')).toHaveTextContent('My exams'));
    expect(calls.find((c) => c.url.endsWith('/topics'))?.body).toEqual({ text: 'My exams', audio: null, private: true });
    expect(screen.getByTestId('prayer-topics')).toHaveTextContent('private');
  });
});

describe('Prayer card: a joined prayer plays at once', () => {
  it('gets the latest joined prayer ready while the card is on the screen, so the tap does not wait for a download', async () => {
    const audios: { src: string; preload?: string; load: () => void }[] = [];
    class FakeAudio {
      src: string;
      preload = '';
      currentTime = 0;
      onended: (() => void) | null = null;
      constructor(src: string) {
        this.src = src;
        audios.push(this as never);
      }
      load() {}
      pause() {}
      play() {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Audio', FakeAudio);
    mockFetch({
      'GET /api/gatherings/e1/audio': () => ({ body: { url: 'https://files.example/mix.wav' } }),
      'GET /api/gatherings/e1': () => ({ body: prayerInfo({ rounds: [round('r1', { active: false, endsAt: at(-3), voices: [{ id: 'v1', personId: 'a', name: 'A', durationMs: 110_000, offsetMs: 2000 }], mix: { durationMs: 120_000, byteSize: 1000, voices: 24 } })] }) }),
    });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    await screen.findByTestId('round-r1');
    // Nobody has tapped yet: the recording is already being fetched.
    await waitFor(() => expect(audios.some((a) => a.src === 'https://files.example/mix.wav' && a.preload === 'auto')).toBe(true));
    const before = calls.filter((c) => c.url.includes('/audio')).length;
    fireEvent.click(screen.getByText(/2:00/));
    await waitFor(() => expect(screen.getByTestId('round-r1')).toHaveTextContent('❚❚'));
    // Tapping did not ask the server for a second link: it used the one got ready.
    expect(calls.filter((c) => c.url.includes('/audio')).length).toBe(before);
  });
});
