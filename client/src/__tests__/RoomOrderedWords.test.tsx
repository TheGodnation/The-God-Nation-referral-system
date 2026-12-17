import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../i18n';
import { roomWordLabel } from '../lib/roomWordLabel';
import { GatheringRoom } from '../components/chat/GatheringRoom';
import type { GatheringInfo, LeaderWord, RoomInfo } from '../components/chat/GatheringCard';

// The Headquarters room's ordered words (the founder, 17 December 2026): the leader's directions and teachings are listed first to
// last, so someone who comes in late follows from the first one; one teaching is "My teaching for tonight", more become Part 1, Part 2.

afterEach(() => vi.unstubAllGlobals());

const word = (id: string, kind: 'DIRECTION' | 'TEACHING' | 'PRAYER_CALL', seq: number, of: number): LeaderWord => ({
  id, kind, seq, of, personId: 'f', name: 'Evangelist Stanley', photoUrl: null, isFounder: true, createdAt: new Date().toISOString(), en: { durationMs: 15_000 }, fr: null, note: null,
});
const room = (over: Partial<RoomInfo> = {}): RoomInfo => ({
  step: 'MEDITATE', stepAt: null, closedAt: null, serverNow: new Date().toISOString(), sharingsOn: true, topicsOn: false, listening: 5,
  contributionsOpen: false, topicsOpen: false, meditationEndsAt: null, reactions: { AMEN: 0, POWER: 0, GLORY: 0, LOVE: 0 }, recentReactions: [], comments: [],
  myWord: null, closingWord: null, ordered: true, leaderWords: [], me: { minutes: 1, required: 30, counted: false, amen: false, reacted: false }, canLead: false,
  queue: { paused: false, heads: { en: null, fr: null }, items: [], suspended: [] }, ...over,
});
const info = (r: RoomInfo): GatheringInfo => ({ eventId: 'e1', startsAt: new Date(Date.now() - 600_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), rounds: [], topics: [], leaders: [], room: r, canLead: r.canLead } as unknown as GatheringInfo);
const props = { onInfo: () => {}, onRefresh: async () => {}, onClose: () => {}, canRemoveAll: false };
const view = (r: RoomInfo) => <MemoryRouter><GatheringRoom info={info(r)} {...props} /></MemoryRouter>;

describe('Ordered words in the room', () => {
  it('names them: only one of a kind has no number; several are first, second… and Part 1, Part 2', () => {
    const t = i18n.getFixedT('en');
    expect(roomWordLabel(t, { kind: 'DIRECTION', seq: 1, of: 1 })).toBe('Direction for tonight');
    expect(roomWordLabel(t, { kind: 'DIRECTION', seq: 1, of: 3 })).toBe('First direction');
    expect(roomWordLabel(t, { kind: 'DIRECTION', seq: 3, of: 3 })).toBe('Third direction');
    expect(roomWordLabel(t, { kind: 'TEACHING', seq: 1, of: 1 })).toBe('My teaching for tonight');
    expect(roomWordLabel(t, { kind: 'TEACHING', seq: 2, of: 2 })).toBe('Teaching · Part 2');
    const fr = i18n.getFixedT('fr');
    expect(roomWordLabel(fr, { kind: 'DIRECTION', seq: 2, of: 2 })).toBe('Deuxième consigne');
    expect(roomWordLabel(fr, { kind: 'TEACHING', seq: 1, of: 1 })).toBe('Mon enseignement de ce soir');
  });

  it('lists them first to last, and someone who comes in late gets no pop-up for what was already there', () => {
    render(view(room({ leaderWords: [word('a', 'DIRECTION', 1, 2), word('b', 'DIRECTION', 2, 2), word('c', 'TEACHING', 1, 1)] })));
    const list = screen.getByTestId('leader-words');
    expect(within(list).getByTestId('leader-word-1')).toHaveTextContent('1 · First direction');
    expect(within(list).getByTestId('leader-word-2')).toHaveTextContent('2 · Second direction');
    expect(within(list).getByTestId('leader-word-3')).toHaveTextContent('3 · My teaching for tonight');
    expect(screen.queryByTestId('leader-popup')).toBeNull();
  });

  it('a new word comes as a pop-up for the members, not for the leader who sent it', () => {
    const first = room({ leaderWords: [word('a', 'DIRECTION', 1, 1)] });
    const { rerender } = render(view(first));
    expect(screen.queryByTestId('leader-popup')).toBeNull();
    rerender(view(room({ leaderWords: [word('a', 'DIRECTION', 1, 2), word('b', 'DIRECTION', 2, 2)] })));
    expect(screen.getByTestId('popup-label')).toHaveTextContent('Second direction');
    // The leader's own screen: no pop-up.
  });

  it('the leader records a direction or a teaching, with the next name shown; other groups keep "My word"', () => {
    render(view(room({ canLead: true, leaderWords: [word('a', 'DIRECTION', 1, 1)] })));
    expect(screen.getByTestId('leader-direction')).toHaveTextContent('Second direction');
    expect(screen.getByTestId('leader-teaching')).toHaveTextContent('My teaching for tonight');
    expect(screen.queryByTestId('leader-word')).toBeNull();
  });

  it('in a room that is not the Headquarters one nothing changes', () => {
    render(view(room({ ordered: false, canLead: true, leaderWords: [] })));
    expect(screen.getByTestId('leader-word')).toBeInTheDocument();
    expect(screen.queryByTestId('leader-words')).toBeNull();
    expect(screen.queryByTestId('leader-direction')).toBeNull();
  });

  it('the Prayer topics step: a sixth step on the bar, the call comes as a numbered pop-up, members are told they agree to share their topic', () => {
    const t = i18n.getFixedT('en');
    expect(roomWordLabel(t, { kind: 'PRAYER_CALL', seq: 1, of: 1 })).toBe('Prayer topics: send yours');
    expect(roomWordLabel(t, { kind: 'PRAYER_CALL', seq: 2, of: 2 })).toBe('Prayer topics · Call 2');
    const { rerender } = render(view(room({ step: 'SHARING', leaderWords: [word('a', 'DIRECTION', 1, 1)] })));
    expect(screen.getByTestId('room-step-topics')).toBeInTheDocument();
    expect(screen.getByTestId('room-step-listen')).toHaveTextContent('Share');
    rerender(view(room({ step: 'TOPICS', topicsOpen: true, leaderWords: [word('a', 'DIRECTION', 1, 1), word('c', 'PRAYER_CALL', 1, 1)] })));
    expect(screen.getByTestId('room-step-topics')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('popup-label')).toHaveTextContent('Prayer topics: send yours');
    expect(screen.getByTestId('now-line')).toHaveTextContent('you agree that the leader may read it or play it');
  });

  it('the leader has the Prayer topics step button and the call; other groups do not', () => {
    const { rerender } = render(view(room({ canLead: true })));
    expect(screen.getByTestId('leader-topics-step')).toBeInTheDocument();
    expect(screen.getByTestId('leader-call')).toHaveTextContent('Prayer topics: send yours');
    rerender(view(room({ canLead: true, ordered: false })));
    expect(screen.queryByTestId('leader-topics-step')).toBeNull();
    expect(screen.queryByTestId('room-step-topics')).toBeNull();
  });

  it('the Headquarters prayer: one 2-minute start button for the leader, and the prayers are named First prayer, Second prayer…', () => {
    const topic = { id: 't1', personId: 'p1', name: 'Ruth', photoUrl: null, isOwn: false, text: 'My exams', audio: null, private: false, createdAt: new Date().toISOString() };
    const round = { id: 'r2', number: 2, topicId: 't1', title: null, privateTopic: false, startedBy: 'Stanley', startedByMe: true, startedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 90_000).toISOString(), plannedMs: 120_000, active: true, instruction: null, joined: 3, faces: [], voices: [], mix: null, mine: { joined: false, sent: false } };
    const full = (r: RoomInfo, extra: Record<string, unknown>) => <MemoryRouter><GatheringRoom info={{ ...info(r), leaders: [], topics: [topic], ...extra } as unknown as GatheringInfo} {...props} /></MemoryRouter>;
    const { rerender } = render(full(room({ step: 'TOPICS', canLead: true, topicsOpen: true }), { rounds: [] }));
    const chips = screen.getByTestId('start-chips').querySelectorAll('button');
    expect(chips).toHaveLength(1);
    expect(chips[0]).toHaveTextContent('2 min');
    rerender(full(room({ step: 'PRAYER' }), { rounds: [round], activeRoundId: 'r2' }));
    expect(screen.getByTestId('praying-now')).toHaveTextContent('Second prayer · For Ruth');
  });

  it('a private welcome for the person who comes in (their own first name, only on their screen), and a "joined" line for the others', () => {
    render(view(room({ meName: 'Esther Fon', step: 'MEDITATE', recentJoins: { names: ['Joseph', 'Marie'], more: 3 } })));
    expect(screen.getByTestId('welcome-pop')).toHaveTextContent('Welcome, Esther');
    expect(screen.getByTestId('welcome-pop')).toHaveTextContent('Only you see this');
    expect(screen.getByTestId('welcome-pop')).toHaveTextContent('Meditating now');
    expect(screen.getByTestId('room-joined')).toHaveTextContent('Joseph, Marie and 3 more joined');
    expect(screen.getByTestId('room-banner')).toHaveTextContent('Meditating now');
    expect(screen.getByTestId('room-how')).toHaveTextContent('How it works');
    // The leader does not get the member welcome.
  });

  it('at every new step the member gets an alert on the screen that says what to do; the leader who moved it does not', () => {
    const { rerender } = render(view(room({ step: 'MEDITATE' })));
    expect(screen.queryByTestId('step-alert')).toBeNull();
    rerender(view(room({ step: 'SHARING' })));
    expect(screen.getByTestId('step-alert-title')).toHaveTextContent('Sharing');
    expect(screen.getByTestId('step-alert')).toHaveTextContent('3 to 5 minutes');
    fireEvent.click(screen.getByTestId('step-alert-ok'));
    expect(screen.queryByTestId('step-alert')).toBeNull();
    rerender(view(room({ step: 'TOPICS' })));
    expect(screen.getByTestId('step-alert-title')).toHaveTextContent('Prayer topics');
    rerender(view(room({ step: 'PRAYER' })));
    expect(screen.getByTestId('step-alert-title')).toHaveTextContent('Prayer');
    const lead = render(view(room({ step: 'MEDITATE', canLead: true })));
    lead.rerender(view(room({ step: 'SHARING', canLead: true })));
    expect(within(lead.container).queryByTestId('step-alert')).toBeNull();
  });

  it('the leader desk: what is on now, one big button for the next step, what was sent in order', () => {
    const words = [word('a', 'DIRECTION', 1, 2), word('b', 'DIRECTION', 2, 2), word('c', 'TEACHING', 1, 1)];
    const { rerender } = render(view(room({ canLead: true, step: 'WELCOME', leaderWords: words })));
    expect(screen.getByTestId('desk-now')).toHaveTextContent('Welcome');
    expect(screen.getByTestId('desk-next')).toHaveTextContent('Next: Meditation · 20 min');
    expect(screen.getByTestId('desk-sent').children).toHaveLength(3);
    expect(screen.getByTestId('desk-sent').children[0]).toHaveTextContent('1 · First direction');
    expect(screen.getByTestId('desk-sent').children[2]).toHaveTextContent('3 · My teaching for tonight');
    for (const [step, label] of [['MEDITATE', 'Next: Sharing'], ['SHARING', 'Next: Prayer topics'], ['TOPICS', 'Next: Prayer'], ['PRAYER', 'Close the evening with my word']] as const) {
      rerender(view(room({ canLead: true, step, leaderWords: words })));
      expect(screen.getByTestId('desk-next')).toHaveTextContent(label);
    }
    expect(screen.queryByTestId('room-leader')).toBeNull();
  });
});
