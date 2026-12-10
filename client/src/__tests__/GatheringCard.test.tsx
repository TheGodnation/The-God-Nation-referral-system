import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GatheringCard, type GatheringInfo, type RoomInfo } from '../components/chat/GatheringCard';
import { GatheringRoom } from '../components/chat/GatheringRoom';

// The card of a group Bible meditation or prayer in the chat (small, with one big button) and the Meditation and Prayer Room it
// opens: the steps the leaders steer, the one sentence and the one big button, the two lists of voices, the reactions and comments,
// the closing "Amen, I was here" and the leaders' words.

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
const HERE = { 'POST /api/gatherings/e1/here': () => ({ body: { counted: true } }) };
async function enter(routes: Record<string, (body: any) => { status?: number; body: unknown }>, data: GatheringInfo) {
  mockFetch({ 'GET /api/gatherings/e1': () => ({ body: data }), ...HERE, ...routes });
  render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
  fireEvent.click(await screen.findByTestId('gathering-enter'));
  return screen.findByTestId('gathering-room');
}

const MIN = 60_000;
const at = (m: number) => new Date(Date.now() + m * MIN).toISOString();
const sharing = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, personId: `p-${id}`, name, photoUrl: null, isOwn: false, createdAt: at(-2), en: { durationMs: 161_000, byteSize: 1000 }, fr: null, note: null, ...over,
});
const roomOf = (over: Partial<RoomInfo> = {}): RoomInfo => ({
  step: 'SHARING', stepAt: null, closedAt: null, serverNow: new Date().toISOString(), sharingsOn: true, topicsOn: false, listening: 34,
  reactions: { AMEN: 12, POWER: 5, GLORY: 0, LOVE: 0 }, recentReactions: [], comments: [], myWord: null, closingWord: null,
  me: { minutes: 12, required: 30, counted: false, amen: false, reacted: false }, canLead: false, ...over,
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
  room: roomOf(),
  ...over,
});

const topic = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, personId: `p-${id}`, name, photoUrl: null, isOwn: false, text: `Topic of ${name}`, audio: null, private: false, createdAt: at(-10 + Number(id)), ...over });
const round = (id: string, over: Record<string, unknown> = {}) => ({
  id, topicId: '1', title: null, privateTopic: false, startedBy: 'Evangelist Stanley', startedByMe: false, startedAt: at(-1), endsAt: at(1), plannedMs: 120_000, active: true,
  instruction: { durationMs: 25_000, byteSize: 1000 }, joined: 21, faces: [], voices: [], mix: null, mine: { joined: false, sent: false }, ...over,
});
const prayerInfo = (over: Partial<GatheringInfo> = {}) =>
  info({ kind: 'PRAYER', title: 'Group prayer', sharings: [], founderWord: null, leaders: [{ personId: 'l1', name: 'Ruth Bih', photoUrl: null, role: 'LEAD' }, { personId: 'l2', name: 'Eric Mbah', photoUrl: null, role: 'HELPER' }], topics: [topic('1', 'Marie Nkeng'), topic('2', 'John Fon')], ...over });


describe('The card in the chat', () => {
  it('is small and clear: LIVE with the count, the scripture, who is present with the reactions, and one big button', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info() }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-live')).toHaveTextContent('LIVE · 34');
    expect(screen.getByTestId('gathering-scripture')).toHaveTextContent('His delight is in the law of the Lord.');
    expect(screen.getByTestId('gathering-present')).toHaveTextContent('2 present');
    expect(screen.getByTestId('gathering-reactions')).toHaveTextContent('🙏 12 🔥 5');
    expect(screen.getByTestId('gathering-enter')).toHaveTextContent('Enter the room');
    // No tapping "I was here" on the card any more: nothing but the room's button.
    expect(screen.queryByTestId('presence-start')).toBeNull();
    expect(screen.queryByTestId('gathering-sharings')).toBeNull();
    expect(screen.getByTestId('gathering-card-e1')).not.toHaveTextContent("King's Tokens");
  });

  it('before the start it says when; once the leaders closed it, the button says to listen', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ startsAt: at(4), endsAt: at(64), room: roomOf({ step: 'BEFORE' }) }) }) });
    const { unmount } = render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-status')).toHaveTextContent('Starts at');
    expect(screen.queryByTestId('gathering-live')).toBeNull();
    unmount();
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ room: roomOf({ step: 'CLOSED', closedAt: at(-5) }) }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-status')).toHaveTextContent('listen at your own pace');
    expect(screen.getByTestId('gathering-enter')).toHaveTextContent('Listen to the room');
  });

  it('after the tokens are received, only that member sees it on the card', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info({ mine: { startAt: at(-30), endAt: null, tokens: 200 } }) }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    expect(await screen.findByTestId('gathering-reward')).toHaveTextContent("+200 King's Tokens received");
  });
});

describe('The room', () => {
  it('shows the steps, the one sentence and the scripture, the two lists of voices and the one big button; the phone says "still here"', async () => {
    const room = await enter({}, info());
    expect(room).toBeInTheDocument();
    expect(screen.getByTestId('room-steps')).toHaveTextContent('Meditate');
    expect(screen.getByTestId('room-step-listen')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('room-status')).toHaveTextContent('Everyone is sharing');
    expect(within(room).getByTestId('gathering-scripture')).toHaveTextContent('His delight is in the law of the Lord.');
    // Two lists, one tap apart: English first for an English speaker; the voices of the other language one tap away.
    expect(screen.getByTestId('list-en')).toHaveTextContent('🇬🇧 3');
    expect(screen.getByTestId('list-fr')).toHaveTextContent('🇫🇷 2');
    const rows = screen.getByTestId('gathering-sharings').querySelectorAll('li');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('🇬🇧 ▶ 2:41');
    fireEvent.click(screen.getByTestId('list-fr'));
    const french = screen.getByTestId('gathering-sharings').querySelectorAll('li');
    expect(french).toHaveLength(2);
    expect(french[0]).toHaveTextContent('🇫🇷 ▶ 2:30');
    expect(screen.getByTestId('gathering-founder')).toHaveTextContent('Meditate day and night.');
    expect(screen.getByTestId('gathering-share')).toHaveTextContent('Share what touched you');
    expect(screen.getByTestId('room-here')).toHaveTextContent('You\'re here · 12 min');
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url === '/api/gatherings/e1/here')).toBe(true));
  });

  it('the share button first asks the language: no guessing, either language for anyone', async () => {
    await enter({}, info());
    fireEvent.click(screen.getByTestId('gathering-share'));
    const sheet = screen.getByTestId('gathering-recorder');
    expect(screen.getByTestId('choose-language')).toBeInTheDocument();
    expect(sheet).toHaveTextContent('3 to 5 minutes');
    expect(screen.queryByTestId('recorder-en')).toBeNull();
    fireEvent.click(screen.getByTestId('speak-fr'));
    const blocks = sheet.querySelectorAll('[data-testid^="recorder-"]');
    expect(blocks[0]).toHaveAttribute('data-testid', 'recorder-fr');
    expect(blocks[1]).toHaveTextContent('(optional)');
    expect(screen.getByTestId('gathering-send')).toBeDisabled();
  });

  it('the steps follow what the leaders choose: meditate, then my word, then the prayer', async () => {
    const data = info({ room: roomOf({ step: 'MEDITATE' }), openingEndsAt: at(18) });
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: data }), ...HERE });
    const { rerender } = render(<GatheringRoom info={data} onInfo={() => {}} onRefresh={async () => {}} onClose={() => {}} canRemoveAll={false} />);
    expect(screen.getByTestId('room-step-meditate')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('room-status')).toHaveTextContent('Meditate quietly · 18 min left');
    const word = { id: 'w1', kind: 'WORD' as const, personId: 'f', name: 'Evangelist Stanley', photoUrl: null, isFounder: true, createdAt: at(0), en: { durationMs: 180_000 }, fr: null, note: 'Think on this.' };
    rerender(<GatheringRoom info={{ ...data, room: roomOf({ step: 'WORD', myWord: word }) }} onInfo={() => {}} onRefresh={async () => {}} onClose={() => {}} canRemoveAll={false} />);
    expect(screen.getByTestId('room-status')).toHaveTextContent('Evangelist Stanley is speaking');
    expect(screen.getByTestId('room-word')).toHaveTextContent('Think on this.');
    rerender(<GatheringRoom info={{ ...data, topics: [], rounds: [], room: roomOf({ step: 'PRAYER', topicsOn: true }) }} onInfo={() => {}} onRefresh={async () => {}} onClose={() => {}} canRemoveAll={false} />);
    expect(screen.getByTestId('room-step-pray')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('room-status')).toHaveTextContent('Time to pray');
  });

  it('a leader sees the control strip; a member does not; each button takes the room to its step', async () => {
    const lead = info({ canLead: true, room: roomOf({ canLead: true, step: 'MEDITATE' }) });
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: lead }), ...HERE, 'PUT /api/gatherings/e1/step': () => ({ body: { ...lead, room: roomOf({ canLead: true, step: 'SHARING' }) } }) });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    fireEvent.click(await screen.findByTestId('gathering-enter'));
    fireEvent.click(screen.getByTestId('leader-sharings'));
    await waitFor(() => expect(screen.getByTestId('room-status')).toHaveTextContent('Everyone is sharing'));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ step: 'SHARING' });
    expect(screen.getByTestId('leader-close')).toHaveTextContent('Close with my word');
  });

  it('a member has no control strip', async () => {
    await enter({}, info());
    expect(screen.queryByTestId('room-leader')).toBeNull();
  });

  it('the closing word opens its recorder for a leader (English and/or French, with words)', async () => {
    const lead = info({ canLead: true, room: roomOf({ canLead: true }) });
    await enter({}, lead);
    fireEvent.click(screen.getByTestId('leader-close'));
    const sheet = screen.getByTestId('gathering-recorder');
    expect(sheet).toHaveTextContent('Closing word');
    expect(screen.queryByTestId('choose-language')).toBeNull();
    expect(screen.getByTestId('recorder-en')).toBeInTheDocument();
    expect(screen.getByTestId('recorder-fr')).toBeInTheDocument();
    expect(screen.getByTestId('gathering-send')).toHaveTextContent('Send the closing word');
  });

  it('once the live part is closed: the closing word is pinned, and one green "Amen, I was here" button; after it, thanks', async () => {
    const closing = { id: 'c1', kind: 'CLOSING' as const, personId: 'f', name: 'Evangelist Stanley', photoUrl: null, isFounder: true, createdAt: at(-1), en: { durationMs: 600_000 }, fr: { durationMs: 590_000 }, note: 'Go and be faithful.' };
    const closed = info({ room: roomOf({ step: 'CLOSED', closedAt: at(-1), closingWord: closing }) });
    mockFetch({
      'GET /api/gatherings/e1': () => ({ body: closed }), ...HERE,
      'POST /api/gatherings/e1/amen': () => ({ body: { ...closed, room: roomOf({ step: 'CLOSED', closedAt: at(-1), closingWord: closing, me: { minutes: 40, required: 30, counted: true, amen: true, reacted: false } }) } }),
    });
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    fireEvent.click(await screen.findByTestId('gathering-enter'));
    expect(screen.getByTestId('room-closing-word')).toHaveTextContent('Go and be faithful.');
    expect(screen.getByTestId('room-status')).toHaveTextContent('Listen at your own pace');
    // The minutes stopped counting when it closed: no more "still here".
    expect(calls.some((c) => c.url === '/api/gatherings/e1/here')).toBe(false);
    fireEvent.click(screen.getByTestId('room-amen'));
    await waitFor(() => expect(screen.getByTestId('room-amen-done')).toHaveTextContent('Thank you for being here'));
    expect(screen.getByTestId('room-here')).toHaveTextContent('Counted present');
    expect(screen.queryByTestId('room-amen')).toBeNull();
  });

  it('a closing word that arrives while the member is in the room plays at once, over whatever was playing', async () => {
    const played: string[] = [];
    class FakeAudio {
      src: string;
      onended: (() => void) | null = null;
      constructor(src: string) {
        this.src = src;
      }
      pause() {}
      play() {
        played.push(this.src);
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Audio', FakeAudio);
    const data = info();
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: data }), ...HERE, 'GET /api/gatherings/e1/words/c1/url': () => ({ body: { url: 'https://files.example/closing.webm' } }) });
    const props = { onInfo: () => {}, onRefresh: async () => {}, onClose: () => {}, canRemoveAll: false };
    const { rerender } = render(<GatheringRoom info={data} {...props} />);
    expect(played).toEqual([]);
    const closing = { id: 'c1', kind: 'CLOSING' as const, personId: 'f', name: 'Evangelist Stanley', photoUrl: null, isFounder: true, createdAt: at(0), en: { durationMs: 600_000 }, fr: null, note: null };
    rerender(<GatheringRoom info={{ ...data, room: roomOf({ step: 'CLOSED', closedAt: at(0), closingWord: closing }) }} {...props} />);
    await waitFor(() => expect(played).toEqual(['https://files.example/closing.webm']));
  });

  it('reactions are one tap with their names written; a comment goes to one stream and a leader can remove one', async () => {
    const comment = { id: 'm1', personId: 'p9', name: 'Marie Nkeng', photoUrl: null, isOwn: false, isFounder: false, body: 'Powerful word 🔥', createdAt: at(-1) };
    const data = info({ canLead: true, room: roomOf({ canLead: true, comments: [comment] }) });
    await enter({
      'POST /api/gatherings/e1/reactions': () => ({ status: 201, body: data }),
      'POST /api/gatherings/e1/comments': () => ({ status: 201, body: data }),
      'DELETE /api/gatherings/e1/comments/m1': () => ({ body: { ...data, room: roomOf({ canLead: true, comments: [] }) } }),
    }, data);
    expect(screen.getByTestId('room-reactions')).toHaveTextContent('Amen');
    expect(screen.getByTestId('room-reactions')).toHaveTextContent('Power');
    expect(screen.getByTestId('room-reactions')).toHaveTextContent('Glory');
    expect(screen.getByTestId('room-reactions')).toHaveTextContent('Love');
    fireEvent.click(screen.getByTestId('react-AMEN'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'AMEN' }));
    fireEvent.change(screen.getByTestId('comment-input'), { target: { value: 'Amen!' } });
    fireEvent.click(screen.getByTestId('comment-send'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/comments') && c.method === 'POST')?.body).toEqual({ body: 'Amen!' }));
    expect(screen.getByTestId('room-comments')).toHaveTextContent('Powerful word');
    fireEvent.click(screen.getByTestId('comment-remove'));
    await waitFor(() => expect(screen.getByTestId('room-comments')).toHaveTextContent('Be the first to write a word.'));
  });
});


describe('Prayer in the room', () => {
  const prayerInfo = (over: Partial<GatheringInfo> = {}) =>
    info({ kind: 'PRAYER', title: 'Group prayer', sharings: [], founderWord: null, room: roomOf({ topicsOn: true, step: 'PRAYER' }), leaders: [{ personId: 'l1', name: 'Ruth Bih', photoUrl: null, role: 'LEAD' }, { personId: 'l2', name: 'Eric Mbah', photoUrl: null, role: 'HELPER' }], topics: [topic('1', 'Marie Nkeng'), topic('2', 'John Fon')], ...over });

  it('shows the leaders, the topics and a finished prayer with its joined recording', async () => {
    await enter({}, prayerInfo({ rounds: [round('r1', { active: false, endsAt: at(-3), voices: [{ id: 'v1', personId: 'a', name: 'A', durationMs: 110_000, offsetMs: 2000 }], mix: { durationMs: 120_000, byteSize: 1000, voices: 24 } })] }));
    expect(screen.getByTestId('prayer-leaders')).toHaveTextContent('Led by Ruth Bih · helped by Eric Mbah');
    expect(screen.getByTestId('round-r1')).toHaveTextContent('Prayed together · 24 people');
    expect(screen.getByTestId('round-r1')).toHaveTextContent('2:00');
    expect(screen.queryByTestId('start-chips')).toBeNull();
    expect(screen.queryByTestId('new-point')).toBeNull();
  });

  it('a leader sees “Start praying” on a topic, and starts a prayer for 2 minutes', async () => {
    const started = prayerInfo({ canLead: true, rounds: [round('r2', { topicId: '2', startedByMe: true })], activeRoundId: 'r2' });
    await enter({ 'POST /api/gatherings/e1/rounds': () => ({ status: 201, body: started }) }, prayerInfo({ canLead: true, room: roomOf({ topicsOn: true, step: 'PRAYER', canLead: true }) }));
    expect((await screen.findAllByTestId('start-chips')).length).toBe(2);
    fireEvent.click(screen.getAllByText(/2 min ▶ Start praying/)[1]);
    fireEvent.click(screen.getByTestId('start-round'));
    await waitFor(() => expect(screen.getByTestId('praying-now')).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'POST' && c.url.endsWith('/rounds'))?.body).toMatchObject({ topicId: '2', minutes: 2, instruction: null });
    expect(screen.getByTestId('praying-now')).toHaveTextContent('For John Fon');
    expect(screen.getByTestId('amen')).toBeInTheDocument();
  });

  it('a member sees “Join the prayer” while praying goes on; no Amen button for them', async () => {
    await enter({}, prayerInfo({ rounds: [round('r3')], activeRoundId: 'r3' }));
    const banner = screen.getByTestId('praying-now');
    expect(banner).toHaveTextContent('For Marie Nkeng');
    expect(banner).toHaveTextContent('21 praying now');
    expect(screen.getByTestId('join-prayer')).toBeInTheDocument();
    expect(screen.queryByTestId('amen')).toBeNull();
  });

  it('on a meditation day a leader can still start a prayer point, and members get no topic button', async () => {
    await enter({}, info({ canLead: true, room: roomOf({ canLead: true, topicsOn: false }) }));
    expect(screen.getByTestId('new-point')).toBeInTheDocument();
  });

  it('on a meditation day a member sees no prayer section at all', async () => {
    await enter({}, info({ room: roomOf({ topicsOn: false }) }));
    expect(screen.queryByTestId('give-topic')).toBeNull();
    expect(screen.queryByTestId('new-point')).toBeNull();
  });

  it('“Give a prayer topic” sends a written, private topic', async () => {
    await enter({ 'POST /api/gatherings/e1/topics': () => ({ status: 201, body: prayerInfo({ topics: [topic('1', 'Marie Nkeng'), topic('3', 'Me', { isOwn: true, text: 'My exams', private: true })] }) }) }, prayerInfo());
    fireEvent.click(screen.getByTestId('give-topic'));
    expect(screen.getByTestId('topic-send')).toBeDisabled();
    fireEvent.change(screen.getByTestId('topic-text'), { target: { value: 'My exams' } });
    fireEvent.click(screen.getByTestId('topic-private'));
    fireEvent.click(screen.getByTestId('topic-send'));
    await waitFor(() => expect(screen.getByTestId('prayer-topics')).toHaveTextContent('My exams'));
    expect(calls.find((c) => c.url.endsWith('/topics'))?.body).toEqual({ text: 'My exams', audio: null, private: true });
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
    await enter({
      'GET /api/gatherings/e1/audio': () => ({ body: { url: 'https://files.example/mix.wav' } }),
    }, info({ kind: 'PRAYER', sharings: [], founderWord: null, room: roomOf({ topicsOn: true, step: 'PRAYER' }), topics: [topic('1', 'Marie Nkeng')], rounds: [round('r1', { active: false, endsAt: at(-3), voices: [{ id: 'v1', personId: 'a', name: 'A', durationMs: 110_000, offsetMs: 2000 }], mix: { durationMs: 120_000, byteSize: 1000, voices: 24 } })] }));
    await screen.findByTestId('round-r1');
    await waitFor(() => expect(audios.some((a) => a.src === 'https://files.example/mix.wav' && a.preload === 'auto')).toBe(true));
    const before = calls.filter((c) => c.url.includes('/audio')).length;
    fireEvent.click(screen.getByText(/2:00/));
    await waitFor(() => expect(screen.getByTestId('round-r1')).toHaveTextContent('❚❚'));
    expect(calls.filter((c) => c.url.includes('/audio')).length).toBe(before);
  });
});
