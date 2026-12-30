import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'stream';

const files = new Map<string, number>();
vi.mock('../lib/storage', async () => ({
  ...(await vi.importActual<typeof import('../lib/storage')>('../lib/storage')),
  isStorageConfigured: () => true,
  headObject: vi.fn(async ({ storageKey }: { storageKey: string }) => (files.has(storageKey) ? { contentLength: files.get(storageKey)!, contentType: 'audio/webm' } : null)),
  getObjectStream: vi.fn(async () => ({ body: Readable.from([Buffer.from('sound')]), contentLength: 5 })),
  deleteObject: vi.fn(async ({ storageKey }: { storageKey: string }) => void files.delete(storageKey)),
}));
const heard = vi.fn(async (): Promise<{ detectedLanguage: 'en'; transcript: string } | null> => ({ detectedLanguage: 'en', transcript: 'The Shepherd gives us rest before He leads us.' }));
vi.mock('../lib/translation', async () => ({
  ...(await vi.importActual<typeof import('../lib/translation')>('../lib/translation')),
  isTranslationConfigured: () => true,
  transcribeAudioOnly: () => heard(),
  transcribeAndStoreMessageAudio: vi.fn(async () => {}),
  translateText: vi.fn(async () => ({ detectedLanguage: 'en', translatedBody: 'Le Berger nous donne le repos.' })),
}));
const drafted = [0, 1, 2].map((n) => ({ textEn: `Question ${n + 1}?`, textFr: `Question ${n + 1} ?`, options: ['a', 'b', 'c', 'd'].map((x) => ({ textEn: x, textFr: x })), correctIndex: n }));
vi.mock('../lib/teachingQuiz', () => ({ draftQuizQuestions: vi.fn(async () => drafted) }));
const pushes: { ids: string[]; title: string; body: string }[] = [];
vi.mock('../lib/pushLocalized', () => ({ pushToPersonsLocalized: vi.fn(async (ids: string[], build: (fr: boolean) => { title: string; body: string }) => void pushes.push({ ids, ...build(false) })) }));

import { prisma } from '../lib/prisma';
import { draftQuizQuestions } from '../lib/teachingQuiz';
import { generateStorageKey } from '../lib/attachmentPolicy';
import { ratingCardInfos, rate } from '../lib/teachingCards';
import { momentOf } from '../lib/scriptureProgram';
import {
  answerQuiz, changeTurn, createProgram, dropVoice, giveVoice, listTurns, myTurn, postDueTurns, prepareDue, previewProgram, programMessage, quizFor, remindTurns, removeTurn, scriptureAllowedIn, stopProgram, readWords, saveWords, voiceKeyOf, voiceSentInGroup,
} from '../lib/scriptureTurns';

// The daily scripture teaching from the pasted list to the King's Tokens.
let n = 0;
const MIN = 60_000;
const HOUR = 60 * MIN;
const START = momentOf('2027-02-01', 0); // a Monday
let group: { id: string };
let boss: { id: string };
const people: { id: string; name: string }[] = [];
async function person(name: string, join = true) {
  n += 1;
  const p = await prisma.person.create({ data: { name, whatsappNumber: `+2377533${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  if (join) await prisma.communityMembership.create({ data: { personId: p.id, communityId: group.id } });
  return p;
}
const settings = { startDate: '2027-02-01', days: 7, perDay: [3, 2, 3, 2, 3, 2, 2], times: [360, 780, 1140] };
const TEXT = 'Marie Example, Psalm 23:1-3\nPaul Example, Romans 8:14\nRuth Example, Isaiah 40:31';
const input = (over = {}) => ({ communityId: group.id, text: TEXT, settings, ...over });
const voice = (durationMs = 300_000) => {
  const storageKey = generateStorageKey(group.id);
  files.set(storageKey, 5000);
  return { storageKey, mimeType: 'audio/webm', byteSize: 5000, durationMs };
};
const turnsOf = (personId: string) => prisma.scriptureTurn.findMany({ where: { personId }, orderBy: { startsAt: 'asc' } });
const settle = async () => { for (let i = 0; i < 40 && !(await prisma.privateMessage.count({ where: { senderPersonId: boss.id } })); i += 1) await new Promise((r) => setTimeout(r, 25)); };

beforeEach(async () => {
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: new Date('2026-12-02T00:00:00Z') } as any, update: { tokensStartAt: new Date('2026-12-02T00:00:00Z') } });
  files.clear();
  pushes.length = 0;
  people.length = 0;
  heard.mockClear();
  group = await prisma.community.create({ data: { name: `Scripture Test Group ${Date.now()}${n}`, autoPlacementEligible: false } });
  boss = await person('National Coordinator', false);
  await prisma.user.create({ data: { name: 'Central Admin', email: `scr-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: boss.id } });
  for (const name of ['Marie Example', 'Paul Example', 'Ruth Example']) people.push(await person(name));
});
afterEach(async () => {
  await prisma.scriptureProgram.deleteMany({ where: { communityId: group.id } });
});

describe('the pasted program', () => {
  it('is looked at first (nothing is sent), then sent: each person gets one message with all their days', async () => {
    const look = await previewProgram(input(), START);
    expect(look).toMatchObject({ people: 3, teachings: 17, least: 5, most: 6, toCheck: [], without: [] });
    expect(look.turns[0]).toMatchObject({ name: 'Marie Example', date: '2027-02-01', scripture: 'Psalm 23:1-3' });
    expect(await prisma.scriptureTurn.count({ where: { communityId: group.id } })).toBe(0);
    const made = await createProgram(input(), boss.id, START);
    expect(made).toMatchObject({ teachings: 17, people: 3 });
    await settle();
    await new Promise((r) => setTimeout(r, 300));
    const messages = await prisma.privateMessage.findMany({ where: { senderPersonId: boss.id } });
    expect(messages).toHaveLength(3);
    expect(messages.some((m) => m.body!.includes('Psalm 23:1-3') && m.body!.includes('10 minutes at most'))).toBe(true);
    expect((await listTurns(group.id, START)).length).toBe(17);
  });

  it('a name with two members, or none, waits for a choice; a line can be left out', async () => {
    const twin = await person('Ruth Example');
    const look = await previewProgram(input({ text: `${TEXT}\nMy program` }), START);
    expect(look.toCheck.map((c) => [c.index, c.name, c.candidates.length])).toEqual([[2, 'Ruth Example', 2], [3, 'My program', 0]]);
    await expect(createProgram(input({ text: `${TEXT}\nMy program` }), boss.id, START)).rejects.toMatchObject({ code: 'TO_CHECK' });
    const ok = await previewProgram(input({ text: `${TEXT}\nMy program`, choices: { 2: twin.id, 3: null } }), START);
    expect(ok.toCheck).toEqual([]);
    expect(ok.turns.some((t) => t.personId === twin.id)).toBe(true);
  });

  it('only in a test group until it is opened', async () => {
    expect(scriptureAllowedIn('Headquarters', '')).toBe(false);
    expect(scriptureAllowedIn('Headquarters', 'all')).toBe(true);
    // "headquarters" opens that one group, and no other.
    expect(scriptureAllowedIn('Headquarters', 'headquarters', true)).toBe(true);
    expect(scriptureAllowedIn('Bonaberi Assembly', 'headquarters')).toBe(false);
    const hq = await prisma.community.create({ data: { name: `Headquarters ${Date.now()}` } });
    await expect(previewProgram(input({ communityId: hq.id }), START)).rejects.toMatchObject({ code: 'TEST_GROUP_ONLY' });
  });

  it('a teaching is given to another person, changed, or taken out; the program is stopped', async () => {
    const { programId } = await createProgram(input(), boss.id, START);
    const [first] = await turnsOf(people[0].id);
    await giveVoice(first.id, people[0].id, voice(), START);
    await changeTurn(first.id, { personId: people[1].id, scripture: 'John 15:4-7' }, boss.id, START);
    expect(await prisma.scriptureTurn.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ personId: people[1].id, scripture: 'John 15:4-7', status: 'PLANNED', voiceKey: null });
    expect(files.size).toBe(0);
    await expect(changeTurn(first.id, { startsAt: new Date(START.getTime() - HOUR).toISOString() }, boss.id, START)).rejects.toMatchObject({ code: 'PAST' });
    await expect(changeTurn(first.id, { personId: boss.id }, boss.id, START)).rejects.toMatchObject({ code: 'NOT_MEMBER' });
    await removeTurn(first.id);
    expect(await stopProgram(programId)).toBe(16);
    expect(await listTurns(group.id, START)).toEqual([]);
  });

  it('the message, in French', () => {
    const text = programMessage(true, { group: 'Test', turns: [{ startsAt: momentOf('2027-02-01', 360), scripture: '' }], guidance: 'Le repos.', link: 'x' });
    expect(text).toContain('*lundi 1 février, 06:00* : le passage vous sera donné');
    expect(text).toContain('10 minutes au plus');
  });
});

describe('the reminders', () => {
  it('in the morning every second day, the day before and on the day, about their next teaching only; not once it is recorded; then "it is your time"', async () => {
    await createProgram(input({ settings: { ...settings, times: [780], perDay: [1, 1, 1, 1, 1, 1, 1] } }), boss.id, START);
    const mine = () => pushes.filter((p) => p.ids.includes(people[2].id));
    // Ruth teaches on Wednesday at 1 pm: two days before there is nothing, the day before there is one.
    await remindTurns(momentOf('2027-02-01', 361));
    expect(mine()).toHaveLength(0);
    await remindTurns(momentOf('2027-02-02', 361));
    await remindTurns(momentOf('2027-02-02', 370));
    expect(mine()).toHaveLength(1);
    expect(mine()[0].title).toContain('Isaiah 40:31');
    expect(mine()[0].body).toContain('tomorrow at 13:00');
    await remindTurns(momentOf('2027-02-02', 1081)); // no evening reminder
    expect(mine()).toHaveLength(1);
    const [t] = await turnsOf(people[2].id);
    await giveVoice(t.id, people[2].id, voice(), momentOf('2027-02-02', 1100));
    pushes.length = 0;
    await remindTurns(momentOf('2027-02-03', 361));
    // Recorded: no more about that one.
    expect(mine().every((p) => !p.title.includes('Isaiah 40:31'))).toBe(true);
    const [marie] = await turnsOf(people[0].id);
    pushes.length = 0;
    await remindTurns(marie.startsAt);
    await remindTurns(new Date(marie.startsAt.getTime() + MIN));
    expect(pushes.filter((p) => p.title.includes('your time'))).toHaveLength(1);
  });
});

describe('teaching in the group', () => {
  const program = () => createProgram(input(), boss.id, START);
  const chat = () => prisma.message.findMany({ where: { conversation: { communityId: group.id } }, orderBy: { createdAt: 'asc' }, include: { attachments: true } });

  it('recorded ahead: kept (with its questions ready), posted by itself at its time with the card right under it, and the teacher gets 400', async () => {
    await program();
    const [t] = await turnsOf(people[0].id);
    expect(await myTurn(people[0].id, group.id, START)).toMatchObject({ id: t.id, scripture: 'Psalm 23:1-3', kept: false, live: false, maxMs: 600_000 });
    await expect(giveVoice(t.id, people[1].id, voice(), START)).rejects.toMatchObject({ status: 404 });
    await expect(giveVoice(t.id, people[0].id, voice(700_000), START)).rejects.toMatchObject({ code: 'TOO_LONG' });
    await expect(giveVoice(t.id, people[0].id, voice(500), START)).rejects.toMatchObject({ code: 'TOO_SHORT' });
    expect(await giveVoice(t.id, people[0].id, voice(), START)).toEqual({ posted: false });
    expect(await myTurn(people[0].id, group.id, START)).toMatchObject({ kept: true, keptMs: 300_000 });
    expect(await voiceKeyOf(t.id, boss.id)).toBeTruthy();
    await expect(voiceKeyOf(t.id, people[1].id)).rejects.toMatchObject({ status: 404 });
    await prepareDue();
    expect((await listTurns(group.id, START))[0]).toMatchObject({ status: 'KEPT', questions: drafted });
    expect(await postDueTurns(new Date(t.startsAt.getTime() - MIN))).toBe(0);
    expect(await postDueTurns(t.startsAt)).toBe(1);
    expect(await postDueTurns(t.startsAt)).toBe(0);
    const [voiceMessage, card] = await chat();
    expect(voiceMessage).toMatchObject({ senderPersonId: people[0].id, transcribedBody: expect.stringContaining('Shepherd'), kind: 'USER' });
    expect(voiceMessage.attachments[0].durationMs).toBe(300_000);
    expect(card.kind).toBe('TEACHING_RATING');
    expect(card.createdAt.getTime()).toBeGreaterThan(voiceMessage.createdAt.getTime());
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { scriptureTurnId: t.id } }))).toMatchObject({ personId: people[0].id, reason: 'TEACHER_REWARD' });
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { scriptureTurnId: t.id } })).amount.toNumber()).toBe(400);
    expect(pushes.some((p) => p.body.includes('is teaching now') && !p.ids.includes(people[0].id))).toBe(true);
  });

  it('live at their time: posted at once; held back by the National Coordinator: not posted; deleted by the person: to record again', async () => {
    await program();
    const [t] = await turnsOf(people[0].id);
    expect(await giveVoice(t.id, people[0].id, voice(), new Date(t.startsAt.getTime() + 5 * MIN))).toEqual({ posted: true });
    const [p] = await turnsOf(people[1].id);
    await giveVoice(p.id, people[1].id, voice(), START);
    await changeTurn(p.id, { held: true }, boss.id, START);
    expect(await postDueTurns(p.startsAt)).toBe(0);
    await dropVoice(p.id, people[1].id);
    expect(await myTurn(people[1].id, group.id, START)).toMatchObject({ kept: false });
  });

  it('the teacher reads the written words, corrects them, and the questions are made again from their own words', async () => {
    await program();
    const [t] = await turnsOf(people[0].id);
    await giveVoice(t.id, people[0].id, voice(), START);
    await prepareDue();
    expect(await readWords(t.id, people[0].id)).toEqual({ state: 'ready', words: 'The Shepherd gives us rest before He leads us.' });
    await expect(readWords(t.id, people[1].id)).rejects.toMatchObject({ status: 404 });
    vi.mocked(draftQuizQuestions).mockClear();
    await saveWords(t.id, people[0].id, 'The Good Shepherd gives us rest.', START);
    await prepareDue();
    expect(draftQuizQuestions).toHaveBeenLastCalledWith(expect.objectContaining({ text: expect.stringContaining('The Good Shepherd gives us rest.') }));
    expect(await myTurn(people[0].id, group.id, START)).toMatchObject({ kept: true, words: 'checked' });
    await postDueTurns(t.startsAt);
    const [voiceMessage] = await chat();
    expect(voiceMessage.transcribedBody).toBe('The Good Shepherd gives us rest.');
    await expect(saveWords(t.id, people[0].id, 'Too late', t.startsAt)).rejects.toMatchObject({ code: 'POSTED' });
  });

  it('when the sound cannot be written down, the questions are made from the teacher\'s guide, so there are always questions', async () => {
    await program();
    const [t] = await turnsOf(people[0].id);
    const book = await prisma.teachingBook.create({ data: { slug: `fallback-${Date.now()}`, title: 'Book', titleFr: 'Livre', guides: { create: [{ number: 1, title: 'Rest', scripture: 'Psalm 23:2', body: 'He makes me lie down in green pastures.' }] } }, include: { guides: true } });
    await prisma.scriptureTurn.update({ where: { id: t.id }, data: { guideId: book.guides[0].id } });
    for (let i = 0; i < 3; i += 1) heard.mockResolvedValueOnce(null);
    await giveVoice(t.id, people[0].id, voice(), START);
    vi.mocked(draftQuizQuestions).mockClear();
    for (let i = 1; i <= 3; i += 1) await prepareDue(new Date(Date.now() + i * 10 * MIN));
    expect(draftQuizQuestions).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('green pastures') }));
    expect((await readWords(t.id, people[0].id)).state).toBe('failed');
    expect((await listTurns(group.id, START))[0]).toMatchObject({ questions: drafted });
  });

  it('an older app that just sends a voice message at the time: it is the teaching; a short word before it is not', async () => {
    await program();
    const [t] = await turnsOf(people[0].id);
    const send = async (ms: number, at: Date) => {
      const conversation = await prisma.conversation.upsert({ where: { communityId: group.id }, create: { communityId: group.id }, update: {} });
      const m = await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: people[0].id, createdAt: at, transcribedBody: 'The Shepherd gives us rest.' } });
      return voiceSentInGroup(people[0].id, group.id, m, ms, at);
    };
    expect(await send(8_000, t.startsAt)).toBe(false);
    expect(await send(200_000, new Date(t.startsAt.getTime() - 3 * HOUR))).toBe(false);
    expect(await send(200_000, new Date(t.startsAt.getTime() + MIN))).toBe(true);
    await prepareDue();
    expect(heard).not.toHaveBeenCalled();
    expect((await prisma.scriptureTurn.findUniqueOrThrow({ where: { id: t.id } })).questions).toEqual(drafted);
  });
});

describe('the card: remarks and three questions', () => {
  async function posted() {
    await createProgram(input(), boss.id, START);
    const [t] = await turnsOf(people[0].id);
    await giveVoice(t.id, people[0].id, voice(), START);
    await prepareDue();
    await postDueTurns(t.startsAt);
    return prisma.scriptureTurn.findUniqueOrThrow({ where: { id: t.id } });
  }
  const card = async (t: { cardMessageId: string | null }, viewer: string) => (await ratingCardInfos(viewer, [t.cardMessageId!], 'en')).get(t.cardMessageId!)!;

  it('the same four remarks as the leaders\' card, by anyone in the group but the teacher; changed or taken back', async () => {
    const t = await posted();
    const r = await rate(people[1].id, { messageId: t.cardMessageId!, level: 'EXCELLENT' });
    expect(r.card).toMatchObject({ teacherName: 'Marie Example', topic: 'Psalm 23:1-3', total: 1, myLevel: 'EXCELLENT', canRate: true });
    await rate(people[1].id, { messageId: t.cardMessageId!, level: 'GOOD' });
    expect((await card(t, people[2].id)).counts).toMatchObject({ EXCELLENT: 0, GOOD: 1 });
    await rate(people[1].id, { messageId: t.cardMessageId!, level: null });
    expect((await card(t, people[2].id)).total).toBe(0);
    await expect(rate(people[0].id, { messageId: t.cardMessageId!, level: 'GOOD' })).rejects.toMatchObject({ code: 'OWN_TEACHING' });
    const outsider = await person('Outsider', false);
    await expect(rate(outsider.id, { messageId: t.cardMessageId!, level: 'GOOD' })).rejects.toMatchObject({ status: 404 });
  });

  it('the answers never leave the server before; 20 for each right one, 100 for all three, once; everybody sees each score and its tokens', async () => {
    const t = await posted();
    const at = new Date(t.startsAt.getTime() + HOUR);
    const before = await quizFor(t.id, people[1].id, at);
    expect(before).toMatchObject({ state: 'OPEN', teacher: 'Marie Example', result: null, rewards: { each: 20, allRight: 40 } });
    expect(JSON.stringify(before)).not.toContain('correctIndex');
    expect((await answerQuiz(t.id, people[1].id, [0, 1, 2], at)).result).toEqual({ correct: 3, tokens: 100 });
    // Again: the first answers count.
    expect((await answerQuiz(t.id, people[1].id, [3, 3, 3], at)).result).toEqual({ correct: 3, tokens: 100 });
    const two = await answerQuiz(t.id, people[2].id, [0, 1, 0], at);
    expect(two.result).toEqual({ correct: 2, tokens: 40 });
    expect(two.questions[2]).toMatchObject({ correctIndex: 2, chosen: 0 });
    const info = await card(t, people[0].id);
    expect(info.quiz).toMatchObject({ state: 'OPEN', answered: 2, mine: null, voiceId: before.voice!.attachmentId });
    expect(info.quiz!.people.map((p) => [p.name, p.correct, p.tokens])).toEqual([['Paul Example', 3, 100], ['Ruth Example', 2, 40]]);
    await expect(answerQuiz(t.id, people[0].id, [0, 1, 2], at)).rejects.toMatchObject({ code: 'OWN' });
    await expect(answerQuiz(t.id, people[1].id, [0], at)).rejects.toMatchObject({ code: 'INCOMPLETE' });
    await expect(answerQuiz(t.id, boss.id, [0, 1, 2], new Date(at.getTime() + 8 * 24 * HOUR))).rejects.toMatchObject({ code: 'CLOSED' });
  });

  it('while the questions are being made, the card says so; after too many tries it goes on without them', async () => {
    heard.mockResolvedValue(null);
    await createProgram(input(), boss.id, START);
    const [t] = await turnsOf(people[0].id);
    await giveVoice(t.id, people[0].id, voice(), START);
    await postDueTurns(t.startsAt);
    const now = await prisma.scriptureTurn.findUniqueOrThrow({ where: { id: t.id } });
    expect((await card(now, people[1].id)).quiz!.state).toBe('PREPARING');
    await expect(answerQuiz(t.id, people[1].id, [0, 1, 2], t.startsAt)).rejects.toMatchObject({ code: 'PREPARING' });
    await prisma.scriptureTurn.update({ where: { id: t.id }, data: { prepareTries: 6 } });
    expect((await card(now, people[1].id)).quiz!.state).toBe('NONE');
    heard.mockResolvedValue({ detectedLanguage: 'en', transcript: 'x' });
  });
});
