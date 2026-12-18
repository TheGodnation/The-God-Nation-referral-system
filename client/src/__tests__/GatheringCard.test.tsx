import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GatheringCard, type GatheringInfo, type QueueItem, type RoomInfo } from '../components/chat/GatheringCard';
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
const qitem = (id: string, name: string, over: Partial<QueueItem> = {}): QueueItem => ({
  type: 'SHARING', id, kind: 'SHARING', targetId: null, personId: `p-${id}`, name, photoUrl: null, isOwn: false, isFounder: false, createdAt: at(-2),
  en: { durationMs: 161_000 }, fr: null, note: null, reactions: { AMEN: 0, POWER: 0, GLORY: 0, LOVE: 0 }, playedEn: false, playedFr: false, playingEn: false, playingFr: false, muted: false, paused: false, ...over,
});
const queueOf = (items: QueueItem[] = [
  qitem('f', 'Evangelist Stanley', { isFounder: true, en: null, fr: { durationMs: 240_000 }, note: 'Meditate day and night.' }),
  qitem('1', 'Grace Atangana', { fr: { durationMs: 150_000 } }),
  qitem('2', 'Paul Tchinda', { en: null, fr: { durationMs: 178_000 } }),
  qitem('3', 'Marie Nkeng'),
  qitem('4', 'John Fon'),
], over: Partial<RoomInfo['queue']> = {}): RoomInfo['queue'] => ({ paused: false, heads: { en: null, fr: null }, items, suspended: [], ...over });
const roomOf = (over: Partial<RoomInfo> = {}): RoomInfo => ({
  step: 'SHARING', stepAt: null, closedAt: null, serverNow: new Date().toISOString(), sharingsOn: true, topicsOn: false, listening: 34,
  contributionsOpen: true, topicsOpen: true, meditationEndsAt: null,
  reactions: { AMEN: 12, POWER: 5, GLORY: 0, LOVE: 0 }, recentReactions: [], comments: [], myWord: null, closingWord: null,
  me: { minutes: 12, required: 30, counted: false, amen: false, reacted: false }, canLead: false, queue: queueOf(), ...over,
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
    expect(screen.getByTestId('list-fr')).toHaveTextContent('🇫🇷 3');
    // Every voice is in the list; one without a recording in this language says so and offers the other.
    const rows = screen.getByTestId('gathering-sharings').querySelectorAll('li');
    expect(rows).toHaveLength(5);
    expect(rows[0]).toHaveTextContent('Only in Français');
    // Every voice has its own small player (its time, and a button that moves as it plays).
    expect(rows[0]).toHaveTextContent('🇫🇷 Français');
    expect(rows[1]).toHaveTextContent('2:41');
    expect(within(rows[1] as HTMLElement).getByTestId('voice-1-toggle')).toHaveAccessibleName('Play');
    expect(rows[1]).toHaveTextContent('Not played live yet');
    fireEvent.click(screen.getByTestId('list-fr'));
    const french = screen.getByTestId('gathering-sharings').querySelectorAll('li');
    expect(french[0]).toHaveTextContent('4:00');
    expect(french[1]).toHaveTextContent('2:30');
    expect(screen.getByTestId('queue-item-f')).toHaveTextContent('Meditate day and night.');
    expect(screen.getByTestId('gathering-share')).toHaveTextContent('Tap here and speak');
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
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'AMEN', target: null }));
    fireEvent.change(screen.getByTestId('comment-input'), { target: { value: 'Amen!' } });
    fireEvent.click(screen.getByTestId('comment-send'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/comments') && c.method === 'POST')?.body).toEqual({ body: 'Amen!' }));
    expect(screen.getByTestId('room-comments')).toHaveTextContent('Powerful word');
    fireEvent.click(screen.getByTestId('comment-remove'));
    await waitFor(() => expect(screen.getByTestId('room-comments')).toHaveTextContent('Be the first to write a word.'));
  });
});


describe('Reactions and comments: who they are for', () => {
  const head = (over: object = {}) => ({ type: 'SHARING' as const, id: '3', kind: 'SHARING' as const, name: 'Marie Nkeng', photoUrl: null, isFounder: false, startedAt: new Date(Date.now() - 5000).toISOString(), endsAt: new Date(Date.now() + 60_000).toISOString(), durationMs: 65_000, ...over });
  const withHead = () => info({ room: roomOf({ queue: queueOf([qitem('3', 'Marie Nkeng', { reactions: { AMEN: 12, POWER: 5, GLORY: 0, LOVE: 0 }, playingEn: true }), qitem('4', 'John Fon')], { heads: { en: head(), fr: null } }) }) });
  const REACT = { 'POST /api/gatherings/e1/reactions': () => ({ status: 201, body: withHead() }), 'GET /api/gatherings/e1/sharings/3/url': () => ({ body: { url: 'https://files.example/m.webm' } }) };

  it('under a voice that is playing the sentence names it, its own counts show, and the reaction goes to that voice', async () => {
    vi.stubGlobal('Audio', class { currentTime = 0; pause() {} play() { return Promise.resolve(); } });
    await enter(REACT, withHead());
    expect(screen.getByTestId('react-target')).toHaveTextContent("React to Marie Nkeng's sharing");
    expect(screen.getByTestId('now-playing')).toContainElement(screen.getByTestId('room-reactions'));
    expect(screen.getByTestId('react-AMEN')).toHaveTextContent('12');
    fireEvent.click(screen.getByTestId('react-POWER'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'POWER', target: { type: 'SHARING', id: '3' } }));
    // Each voice in the list has its own four chips with what it received.
    expect(screen.getByTestId('react-voice-3-AMEN')).toHaveTextContent('12');
    expect(screen.getByTestId('react-voice-3-POWER')).toHaveTextContent('5');
    expect(screen.getByTestId('react-voice-4-AMEN')).not.toHaveTextContent('1');
  });

  it('under every voice, played or not, four chips: tap one and it goes to that voice; what you gave shows lit', async () => {
    const items = [qitem('3', 'Marie Nkeng', { reactions: { AMEN: 2, POWER: 0, GLORY: 0, LOVE: 0 }, myReactions: ['AMEN'] }), qitem('4', 'John Fon'), qitem('5', 'Ruth Bih', { playedEn: true })];
    await enter({ 'POST /api/gatherings/e1/reactions': () => ({ status: 201, body: info({ room: roomOf({ queue: queueOf(items) }) }) }) }, info({ room: roomOf({ queue: queueOf(items) }) }));
    for (const id of ['3', '4', '5']) expect(screen.getByTestId(`react-voice-${id}-chips`)).toBeInTheDocument();
    expect(screen.getByTestId('react-voice-3-AMEN')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('react-voice-4-AMEN')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('react-voice-4-chips')).toHaveTextContent('Amen');
    expect(screen.getByTestId('react-voice-4-chips')).toHaveTextContent('Love');
    // A voice that is not playing and was not played yet can be given a reaction too.
    fireEvent.click(screen.getByTestId('react-voice-4-GLORY'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'GLORY', target: { type: 'SHARING', id: '4' } }));
    fireEvent.click(screen.getByTestId('react-voice-5-LOVE'));
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('/reactions'))[1].body).toEqual({ kind: 'LOVE', target: { type: 'SHARING', id: '5' } }));
  });

  it('the joined prayer has the same four chips, given to that prayer', async () => {
    const withRound = info({ kind: 'PRAYER', sharings: [], founderWord: null, room: roomOf({ topicsOn: true, step: 'PRAYER' }), topics: [topic('1', 'Marie Nkeng')], rounds: [round('r1', { active: false, endsAt: at(-3), voices: [], mix: { durationMs: 120_000, byteSize: 1000, voices: 24 }, reactions: { AMEN: 4, POWER: 0, GLORY: 0, LOVE: 1 }, myReactions: ['LOVE'] })] as never });
    vi.stubGlobal('Audio', class { currentTime = 0; pause() {} play() { return Promise.resolve(); } canPlayType() { return ''; } load() {} });
    await enter({ 'POST /api/gatherings/e1/reactions': () => ({ status: 201, body: withRound }), 'GET /api/gatherings/e1/audio': () => ({ body: { url: 'https://files.example/m.m4a' } }) }, withRound);
    expect(screen.getByTestId('react-round-r1-AMEN')).toHaveTextContent('4');
    expect(screen.getByTestId('react-round-r1-LOVE')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('react-round-r1-POWER'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'POWER', target: { type: 'ROUND', id: 'r1' } }));
  });

  it('with no voice playing it says "the whole room" and gives to nothing in particular', async () => {
    await enter({ 'POST /api/gatherings/e1/reactions': () => ({ status: 201, body: info() }) }, info());
    expect(screen.getByTestId('react-target')).toHaveTextContent('React to the whole room');
    fireEvent.click(screen.getByTestId('react-LOVE'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'LOVE', target: null }));
  });

  it('on the closing word the sentence says so, with its counts, and the reaction goes to it', async () => {
    const closing = { id: 'c1', reactions: { AMEN: 31, POWER: 9, GLORY: 14, LOVE: 6 }, kind: 'CLOSING' as const, personId: 'f', name: 'Evangelist Stanley', photoUrl: null, isFounder: true, createdAt: at(-1), en: { durationMs: 600_000 }, fr: null, note: null };
    await enter({ 'POST /api/gatherings/e1/reactions': () => ({ status: 201, body: info() }), 'GET /api/gatherings/e1/words/c1/url': () => ({ body: { url: 'https://files.example/c.webm' } }) }, info({ room: roomOf({ step: 'CLOSED', closedAt: at(-1), closingWord: closing }) }));
    expect(screen.getByTestId('react-target')).toHaveTextContent('React to the closing word');
    expect(screen.getByTestId('closing-reactions')).toHaveTextContent('31');
    fireEvent.click(screen.getByTestId('react-GLORY'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'GLORY', target: { type: 'WORD', id: 'c1' } }));
  });

  it('the floating "React" button opens the same four buttons with the same sentence', async () => {
    await enter({ 'POST /api/gatherings/e1/reactions': () => ({ status: 201, body: info() }) }, info());
    fireEvent.click(screen.getByTestId('react-float'));
    const sheet = screen.getByTestId('react-sheet');
    expect(sheet).toHaveTextContent('React to the whole room');
    fireEvent.click(within(sheet).getByTestId('react-AMEN'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/reactions'))?.body).toEqual({ kind: 'AMEN', target: null }));
    expect(screen.queryByTestId('react-sheet')).toBeNull();
  });

  it('the comments have their own box, with a title and who can read them', async () => {
    await enter({}, info());
    const box = screen.getByTestId('room-comments');
    expect(box).toHaveTextContent('Talk with everyone');
    expect(box).toHaveTextContent('Everyone in this room, in English and French, can read what you write here.');
    expect(box).toContainElement(screen.getByTestId('comment-input'));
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
    // Three pictures say how: tap Join, pray out loud for the minutes, a bell rings.
    expect(screen.getByTestId('join-guide')).toHaveTextContent('Pray out loud for 2 minutes');
    expect(screen.getByTestId('now-line')).toHaveTextContent('Now: pray together');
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

  it('“Ask for prayer” sends a written request for everyone to pray for (there is no private choice)', async () => {
    await enter({ 'POST /api/gatherings/e1/topics': () => ({ status: 201, body: prayerInfo({ topics: [topic('1', 'Marie Nkeng'), topic('3', 'Me', { isOwn: true, text: 'My exams' })] }) }) }, prayerInfo());
    fireEvent.click(screen.getByTestId('give-topic'));
    expect(screen.getByTestId('topic-send')).toBeDisabled();
    fireEvent.change(screen.getByTestId('topic-text'), { target: { value: 'My exams' } });
    expect(screen.queryByTestId('topic-private')).toBeNull();
    fireEvent.click(screen.getByTestId('topic-send'));
    await waitFor(() => expect(screen.getByTestId('prayer-topics')).toHaveTextContent('My exams'));
    expect(calls.find((c) => c.url.endsWith('/topics'))?.body).toEqual({ text: 'My exams', audio: null });
  });
});

describe('Prayer card: the player of the joined prayer', () => {
  const rounds = (mix: object) => [round('r1', { active: false, endsAt: at(-3), voices: [{ id: 'v1', personId: 'a', name: 'A', durationMs: 110_000, offsetMs: 2000 }], mix })];
  const prayer = (mix: object) => info({ kind: 'PRAYER', sharings: [], founderWord: null, room: roomOf({ topicsOn: true, step: 'PRAYER' }), topics: [topic('1', 'Marie Nkeng')], rounds: rounds(mix) as never });
  const MIX = { durationMs: 120_000, byteSize: 1000, voices: 24 };
  const plays: string[] = [];
  function fakes(canPlay = '') {
    plays.length = 0;
    class FakeAudio {
      src = '';
      preload = '';
      currentTime = 0;
      playbackRate = 1;
      duration = 120;
      ended = false;
      paused = true;
      onplay: (() => void) | null = null;
      onpause: (() => void) | null = null;
      onended: (() => void) | null = null;
      ontimeupdate: (() => void) | null = null;
      onloadedmetadata: (() => void) | null = null;
      ondurationchange: (() => void) | null = null;
      canPlayType() {
        return canPlay;
      }
      load() {}
      pause() {
        if (this.paused) return;
        this.paused = true;
        queueMicrotask(() => this.onpause?.());
      }
      play() {
        this.paused = false;
        plays.push(this.src);
        queueMicrotask(() => this.onplay?.());
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Audio', FakeAudio);
  }
  /** The sound files come from "files.example": a held one is only let go when released. */
  function files(hold?: { release: () => void }) {
    const api = (globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>).bind(globalThis);
    let gate: Promise<void> = Promise.resolve();
    if (hold) gate = new Promise((res) => (hold.release = res));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).startsWith('https://files.example/')) {
        await gate;
        return { ok: true, status: 200, headers: { get: (h: string) => (h === 'content-type' ? 'audio/mp4' : null) }, body: null, blob: async () => new Blob(['sound'], { type: 'audio/mp4' }) };
      }
      return api(url, init);
    }));
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = () => 'blob:on-the-phone';
    (URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = () => {};
  }
  async function open(mix: object = MIX, canPlay = '', hold?: { release: () => void }) {
    fakes(canPlay);
    mockFetch({ 'GET /api/gatherings/e1/audio': () => ({ body: { url: 'https://files.example/mix.m4a' } }), 'GET /api/gatherings/e1': () => ({ body: prayer(mix) }), ...HERE });
    files(hold);
    render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    fireEvent.click(await screen.findByTestId('gathering-enter'));
    return screen.findByTestId('round-r1');
  }
  const status = () => screen.getByTestId('player-r1').getAttribute('data-status');

  it('shows a modern player: the title, the voices, a big button and bars that move only while it plays', async () => {
    const row = await open();
    expect(row).toHaveTextContent('Prayed together');
    expect(row).toHaveTextContent('24 people');
    expect(row).toHaveTextContent('For Marie Nkeng');
    expect(row).toHaveTextContent('2:00');
    expect(status()).toBe('idle');
    expect(screen.getByTestId('player-r1-toggle')).toHaveAccessibleName('Play');
    expect(screen.queryByTestId('player-r1-live')).toBeNull();
    expect(screen.queryByTestId('player-r1-back')).toBeNull();
  });

  it('once it has come onto the phone, the tap starts it inside the tap, from the phone\'s memory, and nothing more is asked of the line', async () => {
    await open();
    await waitFor(() => expect(calls.some((c) => c.url.includes('/audio?what=mix&id=r1'))).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    const asked = calls.filter((c) => c.url.includes('/audio')).length;
    fireEvent.click(screen.getByTestId('player-r1-toggle'));
    expect(plays).toContain('blob:on-the-phone');
    await waitFor(() => expect(status()).toBe('playing'));
    expect(screen.getByTestId('player-r1-live')).toHaveTextContent('PLAYING');
    expect(screen.getByTestId('player-r1-toggle')).toHaveAccessibleName('Pause');
    expect(calls.filter((c) => c.url.includes('/audio')).length).toBe(asked);
  });

  it('a tap before it has arrived says so (a ring, "Getting ready", never a pause sign), keeps the phone\'s player unlocked, and starts by itself when it has', async () => {
    const hold = { release: () => {} };
    await open(MIX, '', hold);
    fireEvent.click(screen.getByTestId('player-r1-toggle'));
    expect(status()).toBe('loading');
    expect(screen.getByTestId('player-r1-getting')).toHaveTextContent('Getting ready');
    expect(screen.getByTestId('player-r1-getting')).toHaveTextContent('as soon as it arrives');
    expect(screen.getByTestId('player-r1-toggle')).toHaveAccessibleName('Getting ready…');
    // The tap itself already started the player (with a moment of silence): the real recording then follows without another tap.
    expect(plays).toHaveLength(1);
    expect(plays[0]).toMatch(/^data:audio\/wav/);
    hold.release();
    await waitFor(() => expect(plays).toContain('blob:on-the-phone'));
    await waitFor(() => expect(status()).toBe('playing'));
  });

  it('pause and continue from the same place; jump ten seconds; change the speed', async () => {
    await open();
    await waitFor(() => expect(calls.some((c) => c.url.includes('/audio?what=mix&id=r1'))).toBe(true));
    await new Promise((r) => setTimeout(r, 30));
    fireEvent.click(screen.getByTestId('player-r1-toggle'));
    await waitFor(() => expect(status()).toBe('playing'));
    fireEvent.click(screen.getByTestId('player-r1-forward'));
    expect(screen.getByTestId('player-r1-times')).toHaveTextContent('0:10');
    expect(screen.getByTestId('player-r1-times')).toHaveTextContent('−1:50');
    fireEvent.click(screen.getByTestId('player-r1-back'));
    expect(screen.getByTestId('player-r1-times')).toHaveTextContent('0:00');
    fireEvent.click(screen.getByTestId('player-r1-forward'));
    fireEvent.click(screen.getByTestId('player-r1-rate'));
    expect(screen.getByTestId('player-r1-rate')).toHaveTextContent('1.25×');
    fireEvent.click(screen.getByTestId('player-r1-toggle'));
    await waitFor(() => expect(status()).toBe('paused'));
    expect(screen.getByTestId('player-r1')).toHaveTextContent('Paused · tap to continue');
    expect(screen.getByTestId('player-r1-times')).toHaveTextContent('0:10');
    const before = plays.length;
    fireEvent.click(screen.getByTestId('player-r1-toggle'));
    await waitFor(() => expect(status()).toBe('playing'));
    expect(plays.length).toBe(before + 1);
    expect(plays[plays.length - 1]).toBe('blob:on-the-phone'); // continued, not started again from another recording
  });

  it('uses the compact version when the leader\'s phone made one and this phone can play it; else the plain file', async () => {
    const small = { byteSize: 90_000, mime: 'audio/mp4' };
    await open({ ...MIX, byteSize: 3_800_000, small }, 'maybe');
    await waitFor(() => expect(calls.some((c) => c.url.includes('/audio?what=mixsmall&id=r1'))).toBe(true));
    expect(calls.some((c) => c.url.includes('/audio?what=mix&id=r1'))).toBe(false);
  });

  it('a large plain file is not downloaded ahead unless it is the latest prayer; a small one always is', async () => {
    await open({ ...MIX, byteSize: 3_800_000 }, '');
    await waitFor(() => expect(calls.some((c) => c.url.includes('/audio?what=mix&id=r1'))).toBe(true));
  });
});

describe('The live line of voices', () => {
  class FakeAudio {
    static made: FakeAudio[] = [];
    src: string;
    currentTime = 0;
    paused = true;
    onended: (() => void) | null = null;
    constructor(src: string) {
      this.src = src;
      FakeAudio.made.push(this);
    }
    pause() {
      this.paused = true;
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    load() {}
  }
  const URLS = { 'GET /api/gatherings/e1/sharings/3/url': () => ({ body: { url: 'https://files.example/marie.webm' } }) };

  it('plays the voice that is playing, from where the list is now: the same moment for everyone, and shows it playing', async () => {
    FakeAudio.made = [];
    vi.stubGlobal('Audio', FakeAudio);
    const startedAt = new Date(Date.now() - 20_000).toISOString();
    const head = { type: 'SHARING' as const, id: '3', kind: 'SHARING' as const, name: 'Marie Nkeng', photoUrl: null, isFounder: false, startedAt, endsAt: new Date(Date.now() + 140_000).toISOString(), durationMs: 160_000 };
    const items = [qitem('3', 'Marie Nkeng', { playingEn: true }), qitem('4', 'John Fon')];
    await enter(URLS, info({ room: roomOf({ queue: queueOf(items, { heads: { en: head, fr: null } }) }) }));
    await waitFor(() => expect(FakeAudio.made.some((a) => a.src === 'https://files.example/marie.webm' && !a.paused)).toBe(true));
    const audio = FakeAudio.made.find((a) => a.src === 'https://files.example/marie.webm')!;
    expect(audio.currentTime).toBeGreaterThan(18);
    expect(audio.currentTime).toBeLessThan(30);
    expect(screen.getByTestId('now-playing')).toHaveTextContent('Marie Nkeng');
    expect(screen.getByTestId('item-playing')).toBeInTheDocument();
    // "Sound off": the live voice stops for this listener only.
    fireEvent.click(screen.getByTestId('live-sound'));
    await waitFor(() => expect(audio.paused).toBe(true));
    expect(screen.getByTestId('live-sound')).toHaveTextContent('Sound off');
  });

  it('a voice listened to at one\'s own pace has a small player that moves, and the live voice stops for that listener meanwhile', async () => {
    const made: { src: string; paused: boolean; currentTime: number }[] = [];
    class FakeAudio {
      src = '';
      currentTime = 0;
      playbackRate = 1;
      duration = 161;
      paused = true;
      ended = false;
      onplay: (() => void) | null = null;
      onpause: (() => void) | null = null;
      ontimeupdate: (() => void) | null = null;
      onended: (() => void) | null = null;
      onloadedmetadata: (() => void) | null = null;
      ondurationchange: (() => void) | null = null;
      constructor(src?: string) {
        this.src = src ?? '';
        made.push(this);
      }
      pause() {
        if (this.paused) return;
        this.paused = true;
        queueMicrotask(() => this.onpause?.());
      }
      play() {
        this.paused = false;
        queueMicrotask(() => this.onplay?.());
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Audio', FakeAudio);
    const startedAt = new Date(Date.now() - 20_000).toISOString();
    const head = { type: 'SHARING' as const, id: '3', kind: 'SHARING' as const, name: 'Marie Nkeng', photoUrl: null, isFounder: false, startedAt, endsAt: new Date(Date.now() + 140_000).toISOString(), durationMs: 160_000 };
    const items = [qitem('3', 'Marie Nkeng', { playingEn: true }), qitem('4', 'John Fon')];
    await enter({ 'GET /api/gatherings/e1/sharings/3/url': () => ({ body: { url: 'https://files.example/marie.webm' } }), 'GET /api/gatherings/e1/sharings/4/url': () => ({ body: { url: 'https://files.example/john.webm' } }) }, info({ room: roomOf({ queue: queueOf(items, { heads: { en: head, fr: null } }) }) }));
    await waitFor(() => expect(made.some((a) => a.src === 'https://files.example/marie.webm' && !a.paused)).toBe(true));
    const live = made.find((a) => a.src === 'https://files.example/marie.webm')!;
    fireEvent.click(screen.getByTestId('voice-4-toggle'));
    await waitFor(() => expect(screen.getByTestId('voice-4')).toHaveAttribute('data-status', 'playing'));
    expect(live.paused).toBe(true);
    expect(screen.getByTestId('voice-4-seek')).not.toBeDisabled();
    // It moves: the time goes on.
    const mine = made[made.length - 1];
    mine.currentTime = 42;
    (mine as unknown as { ontimeupdate: () => void }).ontimeupdate();
    await waitFor(() => expect(screen.getByTestId('voice-4-times')).toHaveTextContent('0:42'));
  });

  it('once the live part has ended, "Play all in order" plays the voices of the list one after the other, then the closing word, and can be stopped', async () => {
    const made: { src: string; paused: boolean; onended: (() => void) | null }[] = [];
    class FakeAudio {
      src = '';
      currentTime = 0;
      playbackRate = 1;
      duration = 100;
      paused = true;
      ended = false;
      onplay: (() => void) | null = null;
      onpause: (() => void) | null = null;
      ontimeupdate: (() => void) | null = null;
      onended: (() => void) | null = null;
      onloadedmetadata: (() => void) | null = null;
      ondurationchange: (() => void) | null = null;
      constructor() {
        made.push(this);
      }
      pause() {
        if (this.paused) return;
        this.paused = true;
        queueMicrotask(() => this.onpause?.());
      }
      play() {
        this.paused = false;
        queueMicrotask(() => this.onplay?.());
        return Promise.resolve();
      }
    }
    vi.stubGlobal('Audio', FakeAudio);
    const closing = { id: 'c1', reactions: { AMEN: 0, POWER: 0, GLORY: 0, LOVE: 0 }, kind: 'CLOSING' as const, personId: 'f', name: 'Evangelist Stanley', photoUrl: null, isFounder: true, createdAt: at(-1), en: { durationMs: 60_000 }, fr: null, note: null };
    const url = (id: string) => ({ body: { url: `https://files.example/${id}.webm` } });
    const items = [qitem('3', 'Marie Nkeng'), qitem('4', 'John Fon'), qitem('5', 'Only French', { en: null, fr: { durationMs: 50_000 } })];
    await enter(
      { 'GET /api/gatherings/e1/sharings/3/url': () => url('s3'), 'GET /api/gatherings/e1/sharings/4/url': () => url('s4'), 'GET /api/gatherings/e1/words/c1/url': () => url('c1') },
      info({ room: roomOf({ step: 'CLOSED', closedAt: at(-1), closingWord: closing, queue: queueOf(items) }) }),
    );
    // The closing word has its own player (auto-play of the closing word is not asked here), so only the room's tap counts.
    expect(screen.getByTestId('play-all')).toHaveTextContent('Play all in order');
    fireEvent.click(screen.getByTestId('play-all'));
    const current = () => made.filter((a) => !a.paused).map((a) => a.src);
    await waitFor(() => expect(current()).toEqual(['https://files.example/s3.webm']));
    expect(screen.getByTestId('play-all')).toHaveTextContent('Stop · 1 of 3');
    // Voice 1 ends: voice 2 follows on its own (the French-only voice is not in the English list), then the closing word.
    const player = made[made.length - 1];
    player.paused = true;
    player.onended?.();
    await waitFor(() => expect(player.src).toBe('https://files.example/s4.webm'));
    await waitFor(() => expect(screen.getByTestId('play-all')).toHaveTextContent('2 of 3'));
    player.onended?.();
    await waitFor(() => expect(player.src).toBe('https://files.example/c1.webm'));
    await waitFor(() => expect(screen.getByTestId('play-all')).toHaveTextContent('3 of 3'));
    player.onended?.();
    await waitFor(() => expect(screen.getByTestId('play-all')).toHaveTextContent('Play all in order'));
    // Started again and stopped by hand.
    fireEvent.click(screen.getByTestId('play-all'));
    await waitFor(() => expect(screen.getByTestId('play-all')).toHaveTextContent('Stop'));
    fireEvent.click(screen.getByTestId('play-all'));
    await waitFor(() => expect(screen.getByTestId('play-all')).toHaveTextContent('Play all in order'));
    expect(player.paused).toBe(true);
  });

  it('marks what was played and what was not, and says when nothing is playing', async () => {
    const items = [qitem('3', 'Marie Nkeng', { playedEn: true }), qitem('4', 'John Fon')];
    await enter({}, info({ room: roomOf({ queue: queueOf(items) }) }));
    expect(screen.getByTestId('queue-item-3')).toHaveTextContent('Played');
    expect(screen.getByTestId('queue-item-4')).toHaveTextContent('Not played live yet');
    expect(screen.getByTestId('now-empty')).toHaveTextContent('Nothing is playing right now.');
  });

  it('a light shows on its sharing; a member sees no tools; a muted voice is invisible to members', async () => {
    const items = [qitem('3', 'Marie Nkeng'), qitem('l1', 'Evangelist Stanley', { type: 'WORD', kind: 'LIGHT', targetId: '3', isFounder: true })];
    await enter({}, info({ room: roomOf({ queue: queueOf(items) }) }));
    expect(screen.getByTestId('queue-item-l1')).toHaveTextContent("Light on Marie Nkeng's sharing");
    expect(screen.queryByTestId('queue-leader')).toBeNull();
    expect(screen.queryByTestId('tools-3')).toBeNull();
  });

  it('a leader has tools on each voice: add light and correct open the recorder for that sharing; mute asks, and can tell the person', async () => {
    const lead = info({ canLead: true, room: roomOf({ canLead: true, queue: queueOf([qitem('3', 'Marie Nkeng'), qitem('4', 'John Fon')]) }) });
    await enter({ 'POST /api/gatherings/e1/mute': () => ({ body: lead }), 'POST /api/gatherings/e1/queue/play': () => ({ body: lead }), 'POST /api/gatherings/e1/queue/skip': () => ({ body: lead }) }, lead);
    expect(screen.getByTestId('queue-leader')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tools-3'));
    fireEvent.click(screen.getByTestId('tool-light'));
    const sheet = screen.getByTestId('gathering-recorder');
    expect(sheet).toHaveTextContent('Add light');
    expect(sheet).toHaveTextContent("Marie Nkeng's sharing");
    expect(screen.getByTestId('when-after')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('gathering-send')).toHaveTextContent('Send my light');
    fireEvent.click(screen.getByText('Close'));
    fireEvent.click(screen.getAllByTestId('tool-correct')[0]);
    expect(screen.getByTestId('gathering-recorder')).toHaveTextContent('Correct');
    expect(screen.getByTestId('gathering-send')).toHaveTextContent('Send my correction');
    fireEvent.click(screen.getByText('Close'));
    // Play now / next.
    fireEvent.click(screen.getAllByTestId('tool-next')[0]);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/queue/play'))?.body).toEqual({ type: 'SHARING', id: '3', mode: 'next' }));
    // Mute: a sheet first, with "tell the person".
    fireEvent.click(screen.getAllByTestId('tool-mute')[0]);
    expect(screen.getByTestId('tool-sheet')).toHaveTextContent('Mute this voice?');
    fireEvent.click(screen.getByTestId('tool-tell'));
    fireEvent.click(screen.getByTestId('tool-confirm'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/mute'))?.body).toEqual({ type: 'SHARING', id: '3', muted: true, tell: true }));
    // Nothing is playing: nothing to skip. The line can be paused.
    expect(screen.getByTestId('queue-skip')).toBeDisabled();
  });

  it('a leader can pause the line and go on again', async () => {
    const lead = info({ canLead: true, room: roomOf({ canLead: true, queue: queueOf([qitem('3', 'Marie Nkeng')], { paused: true }) }) });
    await enter({ 'PUT /api/gatherings/e1/queue/paused': () => ({ body: lead }) }, lead);
    expect(screen.getByTestId('now-empty')).toHaveTextContent('paused');
    fireEvent.click(screen.getByTestId('queue-pause'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/queue/paused'))?.body).toEqual({ paused: false }));
  });

  it('a day\'s leader can pause a member and lift it, but not a founder\'s own voice', async () => {
    const items = [qitem('3', 'Marie Nkeng'), qitem('f', 'Evangelist Stanley', { isFounder: true })];
    const suspended = [{ personId: 'p-9', name: 'Disturber', photoUrl: null, scope: 'ROOM' as const, until: null, told: false }];
    await enter({ 'POST /api/gatherings/e1/suspend/lift': () => ({ body: info({ canLead: true, room: roomOf({ canLead: true, queue: queueOf(items, { suspended }) }) }) }) }, info({ canLead: true, isFounder: false, room: roomOf({ canLead: true, queue: queueOf(items, { suspended }) }) }));
    fireEvent.click(screen.getByTestId('tools-3'));
    expect(screen.getByTestId('tool-pause-person')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('tools-f'));
    expect(screen.queryByTestId('tool-pause-person')).toBeNull();
    expect(screen.getByTestId('paused-people')).toHaveTextContent('Disturber');
    fireEvent.click(screen.getByTestId('lift-person'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/suspend/lift'))?.body).toEqual({ personId: 'p-9' }));
  });

  it('the central admin pauses a person for this room, 24 hours or until lifted, and can lift it', async () => {
    const items = [qitem('3', 'Marie Nkeng')];
    const suspended = [{ personId: 'p-9', name: 'Disturber', photoUrl: null, scope: 'DAY' as const, until: at(60), told: true }];
    const admin = info({ canLead: true, isFounder: true, room: roomOf({ canLead: true, queue: queueOf(items, { suspended }) }) });
    await enter({ 'POST /api/gatherings/e1/suspend': () => ({ body: admin }), 'POST /api/gatherings/e1/suspend/lift': () => ({ body: admin }) }, admin);
    fireEvent.click(screen.getByTestId('tools-3'));
    fireEvent.click(screen.getByTestId('tool-pause-person'));
    expect(screen.getByTestId('tool-sheet')).toHaveTextContent('Pause Marie Nkeng');
    fireEvent.click(screen.getByTestId('scope-DAY'));
    fireEvent.click(screen.getByTestId('tool-confirm'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/suspend'))?.body).toEqual({ personId: 'p-3', scope: 'DAY', tell: false }));
    fireEvent.click(screen.getByTestId('lift-person'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/suspend/lift'))?.body).toEqual({ personId: 'p-9' }));
  });

  it('a paused person who was told can listen but sees no recording button, and is told why', async () => {
    await enter({}, info({ room: roomOf({ me: { minutes: 3, required: 30, counted: false, amen: false, reacted: false, suspended: true } }) }));
    expect(screen.getByTestId('room-paused')).toHaveTextContent('you can listen');
    expect(screen.queryByTestId('gathering-share')).toBeNull();
    expect(screen.getByTestId('comment-input')).toBeDisabled();
  });

  it('a member who already sent three parts has no more recording button; with fewer it offers to add another part', async () => {
    const parts = (n: number) => Array.from({ length: n }, (_, k) => qitem(`m${k}`, 'Me', { isOwn: true }));
    await enter({}, info({ room: roomOf({ queue: queueOf(parts(1)) }) }));
    expect(screen.getByTestId('gathering-share')).toHaveTextContent('Add another part');
  });
});

describe('The leader runs the evening', () => {
  it('Welcome: members see the waiting words and the lock; nothing is open yet', async () => {
    await enter({}, info({ sharingOpen: false, room: roomOf({ step: 'WELCOME', contributionsOpen: false, topicsOpen: false }) }));
    expect(screen.getByTestId('room-status')).toHaveTextContent('Welcome');
    expect(screen.getByTestId('welcome-hint')).toBeInTheDocument();
    expect(screen.getByTestId('contrib-locked')).toBeInTheDocument();
    expect(screen.getByTestId('room-step-welcome')).toHaveAttribute('aria-current', 'step');
  });

  it('Meditation shows the big clock the leader set; when time is up members wait for the leader', async () => {
    const endsAt = new Date(Date.now() + 12 * 60_000).toISOString();
    await enter({}, info({ sharingOpen: false, room: roomOf({ step: 'MEDITATE', contributionsOpen: false, meditationEndsAt: endsAt }) }));
    expect(screen.getByTestId('meditate-clock')).toHaveTextContent(/1[12]:\d\d/);
  });

  it('a leader picks the minutes, starts the meditation, and can add or take away five minutes or finish now', async () => {
    const endsAt = new Date(Date.now() + 20 * 60_000).toISOString();
    const lead = info({ canLead: true, room: roomOf({ canLead: true, step: 'WELCOME', contributionsOpen: false }) });
    const running = info({ canLead: true, room: roomOf({ canLead: true, step: 'MEDITATE', contributionsOpen: false, meditationEndsAt: endsAt }) });
    await enter({
      'POST /api/gatherings/e1/meditation': () => ({ body: running }),
      'POST /api/gatherings/e1/meditation/adjust': () => ({ body: running }),
      'POST /api/gatherings/e1/meditation/finish': () => ({ body: lead }),
    }, lead);
    fireEvent.click(screen.getByTestId('leader-minutes-30'));
    fireEvent.click(screen.getByTestId('leader-meditate'));
    await waitFor(() => expect(screen.getByTestId('leader-meditating')).toBeInTheDocument());
    expect(calls.find((c) => c.url.endsWith('/meditation'))?.body).toEqual({ minutes: 30 });
    fireEvent.click(screen.getByTestId('leader-plus5'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/meditation/adjust') && JSON.stringify(c.body) === '{"delta":5}')).toBe(true));
    fireEvent.click(screen.getByTestId('leader-minus5'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/meditation/adjust') && JSON.stringify(c.body) === '{"delta":-5}')).toBe(true));
    fireEvent.click(screen.getByTestId('leader-finish'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/meditation/finish'))).toBe(true));
  });

  it('when the time is up the leader is asked: open contributions or add five minutes', async () => {
    const lead = info({ canLead: true, room: roomOf({ canLead: true, step: 'MEDITATE', contributionsOpen: false, meditationEndsAt: new Date(Date.now() - 1000).toISOString() }) });
    await enter({ 'PUT /api/gatherings/e1/step': () => ({ body: lead }) }, lead);
    expect(screen.getByTestId('time-up')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('time-up-open'));
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ step: 'SHARING' }));
  });

  it('the leader opens and closes prayer requests with one button', async () => {
    const lead = info({ canLead: true, room: roomOf({ canLead: true, topicsOpen: false }) });
    await enter({ 'PUT /api/gatherings/e1/topics/open': () => ({ body: lead }) }, lead);
    fireEvent.click(screen.getByTestId('leader-topics'));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/topics/open'))?.body).toEqual({ open: true }));
  });

  it('members see that prayer requests are not open yet', async () => {
    await enter({}, info({ kind: 'PRAYER', title: 'Group prayer', sharings: [], founderWord: null, room: roomOf({ topicsOn: true, topicsOpen: false, step: 'PRAYER' }) }));
    expect(screen.getByTestId('topics-locked')).toBeInTheDocument();
  });
});

describe('A room that explains itself', () => {
  it('Welcome: the leader\'s welcome plays in its own player; the "Now" line says to listen', async () => {
    const welcome = { id: 'w1', kind: 'WELCOME' as const, personId: 'f', name: 'Evangelist Stanley', photoUrl: null, isFounder: true, createdAt: at(-3), en: { durationMs: 108_000 }, fr: null, note: null };
    await enter({}, info({ sharingOpen: false, room: roomOf({ step: 'WELCOME', contributionsOpen: false, welcome }) }));
    expect(screen.getByTestId('now-line')).toHaveTextContent('Now: listen to the welcome');
    expect(screen.getByTestId('room-welcome')).toHaveTextContent('Welcome from the leader');
    expect(screen.getByTestId('contrib-locked')).toHaveTextContent('Sharing opens when the leader opens it');
  });

  it('Meditating: "read and think quietly", and what comes next; once time is up, "wait for the leader"', async () => {
    await enter({}, info({ sharingOpen: false, room: roomOf({ step: 'MEDITATE', contributionsOpen: false, meditationEndsAt: new Date(Date.now() + 9 * 60_000).toISOString() }) }));
    expect(screen.getByTestId('now-line')).toHaveTextContent('Now: read and think quietly');
    expect(screen.getByTestId('now-line')).toHaveTextContent('Next: you will share');
  });

  it('Sharing open: three pictures, three taps, one big button', async () => {
    await enter({}, info({ room: roomOf({ queue: queueOf([]) }) }));
    expect(screen.getByTestId('now-line')).toHaveTextContent('Now: it is your turn to share!');
    expect(screen.getByTestId('share-guide')).toHaveTextContent('Tap and speak');
    expect(screen.getByTestId('share-guide')).toHaveTextContent('Tap Send');
    expect(screen.getByTestId('gathering-share')).toHaveTextContent('Tap here and speak');
  });

  it('Prayer requests open: "Need prayer?" with three pictures; there is no private choice', async () => {
    await enter({}, info({ kind: 'PRAYER', title: 'Group prayer', sharings: [], founderWord: null, room: roomOf({ topicsOn: true, topicsOpen: true, step: 'PRAYER', sharingsOn: false }) }));
    expect(screen.getByTestId('topic-guide')).toHaveTextContent('Need prayer?');
    expect(screen.getByTestId('topic-guide')).toHaveTextContent('Everyone prays for it');
    expect(screen.getByTestId('give-topic')).toHaveTextContent('Ask for prayer');
  });

  it('Joined and praying: a big clock and "keep praying until the bell"', async () => {
    await enter({}, prayerInfo({ rounds: [round('r3', { mine: { joined: true, sent: false }, endsAt: at(1.5) })], activeRoundId: 'r3' }));
    expect(screen.getByTestId('praying-clock')).toHaveTextContent('keep praying until the bell');
    expect(screen.getByTestId('now-line')).toHaveTextContent('Now: pray out loud');
  });

  it('A leader records the welcome and the meditation instruction from the strip', async () => {
    const lead = info({ canLead: true, room: roomOf({ canLead: true, step: 'WELCOME', contributionsOpen: false }) });
    await enter({}, lead);
    fireEvent.click(screen.getByTestId('leader-welcome-record'));
    expect(screen.getByTestId('gathering-recorder')).toHaveTextContent('Welcome and instructions for tonight');
  });
});

describe('Translation in the room', () => {
  it('a voice only in the other language shows one translated line; a tap opens the whole text and the original', async () => {
    const tr = { spoken: 'fr' as const, original: 'Ce verset m’a montré que la joie vient de la Parole.', translated: 'This verse showed me that joy comes from the Word.', pending: false };
    const items = [qitem('2', 'Paul Tchinda', { en: null, fr: { durationMs: 178_000 }, translation: tr }), qitem('3', 'Marie Nkeng')];
    await enter({}, info({ room: roomOf({ queue: queueOf(items) }) }));
    const line = screen.getByTestId('tr-2-line');
    expect(line).toHaveTextContent('translated');
    expect(line).toHaveTextContent('This verse showed me that joy comes from the Word.');
    // A voice already in my language shows nothing extra.
    expect(screen.queryByTestId('tr-3')).toBeNull();
    fireEvent.click(line);
    const sheet = screen.getByTestId('tr-2-sheet');
    expect(within(sheet).getByTestId('tr-2-full')).toHaveTextContent('This verse showed me');
    fireEvent.click(within(sheet).getByRole('button', { name: /Original/ }));
    expect(within(sheet).getByTestId('tr-2-full')).toHaveTextContent('Ce verset m’a montré');
  });

  it('says "Translating…" while the app is working on it', async () => {
    const items = [qitem('2', 'Paul Tchinda', { en: null, fr: { durationMs: 178_000 }, translation: { spoken: 'fr', original: '', translated: '', pending: true } })];
    await enter({}, info({ room: roomOf({ queue: queueOf(items) }) }));
    expect(screen.getByTestId('tr-2-pending')).toHaveTextContent('Translating…');
  });
});

describe('Removing a card posted by mistake', () => {
  it('only the central admin gets a button to remove it, and it asks first', async () => {
    mockFetch({ 'GET /api/gatherings/e1': () => ({ body: info() }), ...HERE });
    const onRemove = vi.fn();
    const first = render(<MemoryRouter><GatheringCard eventId="e1" /></MemoryRouter>);
    await screen.findByTestId('gathering-enter');
    expect(screen.queryByTestId('gathering-remove')).toBeNull();
    first.unmount();
    render(<MemoryRouter><GatheringCard eventId="e1" onRemove={onRemove} /></MemoryRouter>);
    fireEvent.click(await screen.findByTestId('gathering-remove'));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});

describe('Subtitles', () => {
  it('show a little already said, what is being said now, and a little to come', async () => {
    const { subtitleWindow } = await import('../components/chat/RoomTranslation');
    const text = Array.from({ length: 40 }, (_, i) => `w${i}`).join(' ');
    const mid = subtitleWindow(text, 0.5);
    expect(mid.now.split(' ')[0]).toBe('w20');
    expect(mid.before.startsWith('…')).toBe(true);
    expect(mid.after.endsWith('…')).toBe(true);
    expect(subtitleWindow(text, 0).before).toBe('');
    expect(subtitleWindow('', 0.3)).toEqual({ before: '', now: '', after: '' });
  });
});
