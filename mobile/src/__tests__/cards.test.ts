import { afterEach, describe, expect, it, vi } from 'vitest';
import { cardOf, gatheringOf, ratedLine, ratingOf, turnOf } from '../core/cards';
import { journeyOf } from '../core/journey';
import { copyText, MAX_FORWARD, selectionActions } from '../core/selection';
import { actionsFor } from '../core/messageActions';
import { forwardBody } from '../core/forward';
import { ChatSync } from '../core/chatSync';
import { setLang } from '../core/texts';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const msg = (over: object = {}) => ({ id: 'm1', createdAt: '2026-12-27T10:00:00Z', body: null, isOwn: false, senderName: 'Ada', senderPersonId: 'p1', ...over });
afterEach(() => setLang('en'));

describe('the special cards', () => {
  it('a teaching: what it has, where the reader is, how the assembly does, and its page', () => {
    const teaching = { id: 't1', title: 'Faith', mediaKind: 'AUDIO', hasText: true, closesAt: '2027-01-01T00:00:00Z', myState: 'NEW', myPercentage: null, totals: { members: 10, finished: 4, taken: 3, passed: 2, top: [] } };
    expect(cardOf(msg({ teaching }), NOW)).toEqual({ type: 'teaching', title: 'Faith', parts: '📖 Written · 🎧 Audio', status: 'Not opened yet', tone: 'plain', totals: '4 of 10 finished · 2 of 3 passed the quiz', to: '/member/teachings/t1' });
    expect(cardOf(msg({ teaching: { ...teaching, myState: 'PASSED', myPercentage: 84.6 } }), NOW)).toMatchObject({ status: 'Passed — 85%', tone: 'good' });
    expect(cardOf(msg({ teaching: { ...teaching, closesAt: '2026-01-01T00:00:00Z' } }), NOW)).toMatchObject({ status: 'Closed' });
    expect(cardOf(msg({ teaching: { ...teaching, id: '../admin' } }), NOW)).toBeNull();
  });
  it('the reading of the day: early, later, closed, answered', () => {
    const dailyCard = { readingId: 'r1', image: 'daily/1.jpg', dayNumber: 7, dateLine: 'Sunday', hookTitle: 'Rise', excerpt: 'Once', doubleUntil: '2026-12-28T00:00:00Z', openUntil: '2027-01-02T00:00:00Z', rates: { early: 2, normal: 1 }, readCount: 5, answeredCount: 3, answerers: [], mine: { read: true, answered: false, correct: null, tokens: null, canAnswer: true } };
    const of = (over: object = {}) => cardOf(msg({ kind: 'DAILY_READING', dailyCard: { ...dailyCard, ...over } }), NOW) as any;
    expect(of()).toMatchObject({ day: 7, image: '/daily/1.jpg', button: 'Read and answer the 5 questions', counts: '5 read · 3 answered', to: '/member/daily/r1', score: '' });
    expect(of().note).toMatch(/^⚡ Double King's Tokens: 2 per correct answer/);
    expect(of({ doubleUntil: '2026-12-27T00:00:00Z' }).note).toMatch(/^1 King's Token/);
    expect(of({ openUntil: '2026-12-27T00:00:00Z' }).note).toMatch(/are over/);
    expect(of({ mine: { answered: true, correct: 4 } })).toMatchObject({ score: '✓ You scored 4/5', button: 'Read again and see the answers' });
    expect(of({ image: '../../x' }).image).toBeNull();
  });
  it('the rating of a teaching', () => {
    const r = ratingOf({ teacherName: 'Ben', topic: 'Hope', total: 1, counts: { GOOD: 1 }, myLevel: 'GOOD', canRate: true, isOwnTeaching: false })!;
    expect(r).toMatchObject({ mine: 'GOOD', counts: { GOOD: 1, EXCELLENT: 0 }, canRate: true });
    expect(ratedLine(r)).toBe('1 person has rated');
    expect(ratedLine({ ...r, total: 0 })).toBe('Nobody has rated yet.');
    expect(ratingOf({ myLevel: 'BAD' })!.mine).toBeNull();
    expect(cardOf(msg({ kind: 'TEACHING_RATING', ratingCard: null }))).toBeNull();
  });
  it('a gathering: before, live, ended, cancelled', () => {
    expect(cardOf(msg({ kind: 'GATHERING', gathering: { eventId: 'e1' } }))).toEqual({ type: 'gathering', eventId: 'e1' });
    const g = { kind: 'MEDITATION', title: 'Group Bible meditation', scriptureRef: 'John 3', scripture: 'For God', startsAt: '2026-12-27T11:30:00Z', endsAt: '2026-12-27T13:00:00Z', cancelled: false, present: { count: 3, faces: [{ personId: 'p', name: 'Ada', photoUrl: null }] }, mine: { tokens: null }, room: { step: 'MEDITATE', topicsOn: true, listening: 5, reactions: { AMEN: 4, POWER: 0 } } };
    expect(gatheringOf(g, NOW)).toMatchObject({ kicker: 'Corporate meditation and prayer', title: 'John 3', live: 'LIVE · 5', status: '', button: 'Enter the room', present: '3 present', reactions: '🙏 4', on: true });
    expect(gatheringOf(g, NOW - 3600_000)).toMatchObject({ live: '', button: 'Enter the room' });
    expect(gatheringOf(g, NOW - 3600_000)!.status).toMatch(/^Starts at/);
    expect(gatheringOf({ ...g, room: { ...g.room, step: 'CLOSED' } }, NOW + 9 * 3600_000)).toMatchObject({ live: '', button: 'Listen to the room', on: false });
    expect(gatheringOf({ ...g, cancelled: true }, NOW)).toMatchObject({ button: '', live: '', on: false });
    for (const bad of [null, {}, { room: {} }]) expect(gatheringOf(bad)).toBeNull();
  });
});

describe('the daily scripture teaching', () => {
  const at = '2027-02-01T05:00:00.000Z';
  it('the card carries the three questions, and everyone with their remark, score and King\'s Tokens', () => {
    const quiz = { turnId: 't1', voiceId: 'a1', teacher: { personId: 'm', photoUrl: '/api/p/m.jpg' }, state: 'OPEN', answered: 2, mine: { correct: 3, tokens: 50 }, people: [{ personId: 'p', name: 'Paul', correct: 3, tokens: 50 }, { personId: 'r', name: 'Ruth', correct: 2, tokens: 20 }] };
    const r = ratingOf({ teacherName: 'Marie', topic: 'Psalm 23', total: 1, counts: { EXCELLENT: 1 }, raters: [{ personId: 'p', name: 'Paul', level: 'EXCELLENT' }], myLevel: null, canRate: true, quiz })!;
    expect(r.quiz).toMatchObject({ turnId: 't1', voiceId: 'a1', open: true, ready: true, mine: 'You: 3 out of 3', mineTokens: '👑 50', teacherPhoto: '/api/p/m.jpg' });
    expect(r.quiz!.people.map((p) => [p.name, p.level, p.score, p.tokens])).toEqual([['Paul', 'EXCELLENT', '3 out of 3', '👑 50'], ['Ruth', null, '2 out of 3', '👑 20']]);
    expect(ratingOf({ teacherName: 'Marie', topic: 'x' })!.quiz).toBeNull();
    expect(ratingOf({ quiz: { turnId: '../x', state: 'OPEN' } })!.quiz).toBeNull();
  });
  it('my own turn, in Cameroon time whatever the phone\'s own time zone', () => {
    expect(turnOf({ turn: { id: 't1', startsAt: at, scripture: 'Psalm 23:1-3', kept: true, keptMs: 372000, live: false, maxMs: 420000 } })).toMatchObject({ time: '06:00', when: 'You teach on Monday 1 February at 06:00 (Cameroon time)', kept: true, scripture: 'Psalm 23:1-3' });
    expect(turnOf({ turn: null })).toBeNull();
    expect(turnOf({ turn: { id: 't1', startsAt: at, scripture: '' } })!.scripture).toBe('Your scripture will be given to you');
  });
  it('gives the recording; after a cut the file already up is not sent a second time', async () => {
    let fail = true;
    const uploadFile = vi.fn(async () => ({ ok: true, status: 200 }));
    const fetchFn = vi.fn(async (u: string, _i?: any) => {
      if (u.endsWith('/authorize')) return { ok: true, status: 200, json: async () => ({ uploadUrl: 'https://up', storageKey: 'k1' }) };
      if (fail) { fail = false; throw new Error('cut'); }
      return { ok: true, status: 201, json: async () => ({ posted: false }) };
    });
    const s = new ChatSync({ store: {} as never, origin: 'https://x.example', fetchFn: fetchFn as never, accessToken: async () => 'T', uploadFile });
    const file = { uri: 'file://v', mimeType: 'audio/mp4', name: 'v.m4a', size: 9, durationMs: 300000 };
    expect(await s.giveTeaching('t1', 'g1', file)).toHaveProperty('problem');
    expect(await s.giveTeaching('t1', 'g1', file)).toEqual({ posted: false });
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchFn.mock.calls.at(-1)![1].body)).toEqual({ storageKey: 'k1', mimeType: 'audio/mp4', byteSize: 9, durationMs: 300000 });
  });
});

describe('several messages together', () => {
  const actionsOf = (m: any) => actionsFor(m, 'c1', { id: null, name: '' }, true, undefined, Date.parse('2026-12-27T10:05:00Z'));
  const mine = msg({ id: 'a', isOwn: true, body: 'One' });
  const theirs = msg({ id: 'b', body: 'Deux', translation: { sourceLanguage: 'fr', translatedBody: 'Two' } });
  it('only what can be done with every one of them', () => {
    expect(selectionActions([mine], actionsOf)).toMatchObject({ forward: true, hide: true, everyone: true, pin: false });
    expect(selectionActions([mine, theirs], actionsOf)).toMatchObject({ forward: true, hide: false, everyone: false });
    expect(selectionActions([], actionsOf)).toEqual({ copy: null, forward: false, hide: false, everyone: false, pin: false });
    expect(selectionActions(Array.from({ length: MAX_FORWARD + 1 }, () => theirs), actionsOf).forward).toBe(false);
  });
  it('are copied with their time and writer, as they are read', () => {
    expect(copyText([mine, theirs, msg({ body: null })])).toMatch(/^\[\d\d:\d\d, 27\/12\/2026\] You: One\n\[\d\d:\d\d, 27\/12\/2026\] Ada: Two$/);
  });
  it('are forwarded in one go', () => {
    expect(forwardBody('c1', ['a', 'b'], ['p:x']).source).toEqual({ kind: 'group', chatId: 'c1', messageIds: ['a', 'b'] });
    expect(forwardBody('c1', ['a'], ['p:x']).source).toEqual({ kind: 'group', chatId: 'c1', messageId: 'a' });
  });
});

describe('the chat with the National Coordinator', () => {
  it('a student\'s journey, only while studying', () => {
    const books = [{ trainingOrder: 2, unlocked: true }, { trainingOrder: 1, unlocked: true, exam: { passed: true } }, { trainingOrder: 3, unlocked: false }];
    expect(journeyOf({ training: { enrollment: 'ACTIVE', books, totalBooks: 16 } })).toEqual({ done: 1, total: 16, current: 2 });
    for (const none of [null, {}, { training: { enrollment: 'REQUESTED', books } }, { training: { enrollment: 'ACTIVE', books: [] } }]) expect(journeyOf(none)).toBeNull();
  });
  it('the conditions wait only in their own chat; "I agree" asks for approval, as the Play Store app does', async () => {
    const fetchFn = vi.fn(async (_u: string, _i?: any) => ({ ok: true, status: 200, json: async () => ({ pending: true, conversationId: 'c9' }) }));
    const s = new ChatSync({ store: {} as never, origin: 'https://x.example', fetchFn, accessToken: async () => 'T' });
    expect(await s.agreementPending('p:c9')).toBe(true);
    expect(await s.agreementPending('p:other')).toBe(false);
    expect(await s.agree()).toBe(true);
    expect(JSON.parse(fetchFn.mock.calls.at(-1)![1].body)).toEqual({ approval: true });
  });
});
