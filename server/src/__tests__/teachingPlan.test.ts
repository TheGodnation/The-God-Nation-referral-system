import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const pushes: { ids: string[]; title: string; body: string }[] = [];
vi.mock('../lib/pushLocalized', () => ({ pushToPersonsLocalized: vi.fn(async (ids: string[], build: (fr: boolean) => { title: string; body: string }) => void pushes.push({ ids, ...build(false) })) }));
let hqId: string | null = null;
vi.mock('../lib/tree', async () => ({ ...(await vi.importActual<typeof import('../lib/tree')>('../lib/tree')), getHeadquartersCommunityId: vi.fn(async () => hqId) }));

import { prisma } from '../lib/prisma';
import { greetingFor, momentOf, monthsAfter, parseTeachings, planPlaces, roundSize, type PlanSettings } from '../lib/scriptureProgram';
import { addBook, createPlan, getRoster, guideFor, withoutReadAloud, loadShippedTeachingBooks, nextNumber, previewPlan, saveRoster, seedRoster, syncPlan } from '../lib/teachingPlan';
import { remindTurns, tellTeachersOfYellowButton, yellowButtonNote } from '../lib/scriptureTurns';

// The teaching plan: the founder's decisions of 30 December 2026 (two a day, not Monday or Saturday, everybody about every 10 days).
const agreed: PlanSettings = { startDate: '2027-01-05', endDate: monthsAfter('2027-01-05', 2), perDay: [0, 2, 2, 2, 2, 0, 2], times: [960, 1200], everyDays: 10 };

describe('the places of a teaching plan', () => {
  it('13 teachers: 14 places a round with one empty, each keeping the same time, about every 10 days, for two months', () => {
    expect(agreed.endDate).toBe('2027-03-05');
    const size = roundSize(13, agreed);
    expect(size).toBe(14);
    const places = planPlaces(agreed, size);
    expect(places.slice(12, 16).map((p) => [p.date, p.minute, p.slot])).toEqual([['2027-01-13', 960, 12], ['2027-01-13', 1200, 13], ['2027-01-14', 960, 0], ['2027-01-14', 1200, 1]]);
    const first = places.filter((p) => p.slot === 0);
    expect(first.map((p) => p.date)).toEqual(['2027-01-05', '2027-01-14', '2027-01-24', '2027-02-03', '2027-02-12', '2027-02-23', '2027-03-04']);
    expect(new Set(first.map((p) => p.minute))).toEqual(new Set([960]));
    // Never a Monday or a Saturday.
    expect(places.some((p) => [1, 6].includes(new Date(`${p.date}T00:00:00Z`).getUTCDay()))).toBe(false);
  });
  it('more teachers than 10 days hold: one place each in the round', () => {
    expect(roundSize(20, agreed)).toBe(20);
    expect(roundSize(3, { ...agreed, everyDays: 0 })).toBe(3);
  });
});

describe('teachings pasted as text', () => {
  it('each title line followed by its key scripture starts a teaching; numbered points stay in the text', () => {
    const got = parseTeachings('My book\n\n1. SPEAK TO THE MOUNTAIN\nKey scripture: Mark 11:23 · 7 minutes\n\nOpening\n\n1. Say it.\n2. Believe it.\n\n# 2. Stand firm\n*Key scripture: Ephesians 6:13*\nStand.');
    expect(got.map((g) => [g.number, g.title, g.scripture])).toEqual([[1, 'SPEAK TO THE MOUNTAIN', 'Mark 11:23'], [2, 'Stand firm', 'Ephesians 6:13']]);
    expect(got[0].body).toContain('2. Believe it.');
    expect(got[1].body).toBe('Stand.');
    expect(parseTeachings('Just a letter with no teaching.')).toEqual([]);
  });
});

describe('Secrets of Dominion, kept sealed', () => {
  it('has its 112 guides in the sealed file and is left out without the key', async () => {
    const file = path.resolve(__dirname, '../../../teaching-books/secrets-of-dominion.enc');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('Speak');
    delete process.env.CLINIC_ANSWERS_KEY;
    expect(await loadShippedTeachingBooks()).toBe(0);
  });
});

describe('the plan from the saved list', () => {
  let n = 0;
  let group: { id: string };
  let boss: { id: string };
  let bookId: string;
  const people: { id: string; name: string }[] = [];
  async function person(name: string, join = true) {
    n += 1;
    const p = await prisma.person.create({ data: { name, whatsappNumber: `+2377544${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
    if (join) await prisma.communityMembership.create({ data: { personId: p.id, communityId: group.id } });
    return p;
  }
  const NOW = momentOf('2027-01-01', 600);
  const input = (over = {}) => ({ bookId, firstNumber: 1, startDate: '2027-01-05', months: 2, perDay: [0, 2, 2, 2, 2, 0, 2], times: [960, 1200], everyDays: 10, ...over });
  const messages = async (to: string) => (await prisma.privateMessage.findMany({ where: { senderPersonId: boss.id }, include: { conversation: true }, orderBy: { createdAt: 'asc' } })).filter((m) => JSON.stringify(m.conversation).includes(to));
  const settle = async (count: number) => { for (let i = 0; i < 60 && (await prisma.privateMessage.count({ where: { senderPersonId: boss.id } })) < count; i += 1) await new Promise((r) => setTimeout(r, 25)); };

  beforeEach(async () => {
    pushes.length = 0;
    people.length = 0;
    group = await prisma.community.create({ data: { name: `Scripture Test Group ${Date.now()}${n}`, autoPlacementEligible: false } });
    hqId = group.id;
    boss = await person('National Coordinator', false);
    await prisma.user.create({ data: { name: 'Central Admin', email: `plan-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: boss.id } });
    for (let i = 1; i <= 13; i += 1) people.push(await person(`Teacher Number${String(i).padStart(2, '0')}`));
    bookId = (await addBook('Test book', Array.from({ length: 112 }, (_, i) => `# ${i + 1}. Title ${i + 1}\nKey scripture: Psalm ${i + 1}:1\nBody ${i + 1}`).join('\n\n'))).id;
  });
  afterEach(async () => {
    await prisma.scriptureProgram.deleteMany({ where: { communityId: group.id } });
    await prisma.teacherRoster.deleteMany({ where: { communityId: group.id } });
    await prisma.teachingBook.deleteMany({ where: { id: bookId } });
  });

  it('saves the first list from the setting once, keeping a name it cannot find for the coordinator to choose', async () => {
    expect(await seedRoster('Teacher Number03; Teacher Middle Number04 ;Nobody Here')).toBe(3);
    expect((await getRoster(group.id)).map((r) => [r.name, Boolean(r.personId)])).toEqual([['Teacher Number03', true], ['Teacher Number04', true], ['Nobody Here', false]]);
    expect(await seedRoster('Teacher Number05')).toBe(0);
    await expect(createPlan(input(), boss.id, NOW)).rejects.toMatchObject({ code: 'TO_CHECK' });
  });

  it('shares the dates and the guides out in the order of the list, tells each teacher, and reads each guide to its teacher only', async () => {
    await saveRoster(group.id, people.map((p) => ({ personId: p.id })));
    const look = await previewPlan(input(), NOW);
    expect(look.teachings).toBe(82);
    expect(look.emptyPerRound).toBe(1);
    expect(look.turns.slice(0, 2).map((t) => [t.name, t.number, t.startsAt])).toEqual([['Teacher Number01', 1, '2027-01-05T15:00:00.000Z'], ['Teacher Number02', 2, '2027-01-05T19:00:00.000Z']]);
    const made = await createPlan(input(), boss.id, NOW);
    expect(made).toMatchObject({ teachings: 82, people: 13 });
    await settle(26);
    const [mine] = await messages(people[0].id);
    expect(mine.body).toContain('Psalm 1:1, Title 1');
    expect(mine.body).toContain('*10 minutes*');
    expect(mine.body).not.toContain('/member/chats/group/');
    expect(mine.body).toMatch(/Read your full guide: \S+\/member\/scripture-guide\/\S+/);
    expect(mine.body).toContain('*My instructions for your teaching*');
    expect(mine.body).toContain('Beloved Ambassador of the Kingdom, Teacher Number01,');
    const first = await prisma.scriptureTurn.findFirstOrThrow({ where: { programId: made.programId }, orderBy: { startsAt: 'asc' } });
    expect(await guideFor(first.id, people[0].id, 'en')).toMatchObject({ number: 1, title: 'Title 1', body: 'Body 1' });
    // With no language asked, the guide opens in the teacher's own language.
    expect(await guideFor(first.id, people[0].id, 'auto')).toMatchObject({ lang: 'en' });
    await prisma.person.update({ where: { id: people[0].id }, data: { preferredLanguage: 'fr' } });
    expect(await guideFor(first.id, people[0].id, 'auto')).toMatchObject({ lang: 'fr', greeting: expect.stringContaining('Royaume') });
    await prisma.person.update({ where: { id: people[0].id }, data: { preferredLanguage: 'en' } });
    await expect(guideFor(first.id, people[1].id, 'en')).rejects.toMatchObject({ code: 'NO_GUIDE' });
    await expect(createPlan(input(), boss.id, NOW)).rejects.toMatchObject({ code: 'RUNNING' });
    expect(await nextNumber(group.id, bookId)).toBe(83);
  });

  it('gives a new teacher the empty place and the next teachings, without moving anybody; a teacher taken off loses the days to come', async () => {
    await saveRoster(group.id, people.map((p) => ({ personId: p.id })));
    const made = await createPlan(input(), boss.id, NOW);
    const before = await prisma.scriptureTurn.findMany({ where: { programId: made.programId }, select: { id: true, startsAt: true, personId: true, scripture: true } });
    const newcomer = await person('Newcomer Teacher');
    await saveRoster(group.id, [...people, newcomer].map((p) => ({ personId: p.id })));
    const result = await syncPlan(group.id, boss.id, NOW);
    expect(result).toEqual({ added: ['Newcomer Teacher'], removed: 0, waiting: [] });
    const theirs = await prisma.scriptureTurn.findMany({ where: { personId: newcomer.id }, orderBy: { startsAt: 'asc' } });
    expect(theirs[0]).toMatchObject({ scripture: 'Psalm 83:1', startsAt: momentOf('2027-01-13', 1200) });
    const after = await prisma.scriptureTurn.findMany({ where: { id: { in: before.map((t) => t.id) } }, select: { id: true, startsAt: true, personId: true, scripture: true } });
    expect(after).toEqual(expect.arrayContaining(before));
    // Nobody is put on a time that is taken.
    const all = await prisma.scriptureTurn.findMany({ where: { programId: made.programId }, select: { startsAt: true } });
    expect(new Set(all.map((t) => t.startsAt.getTime())).size).toBe(all.length);
    await saveRoster(group.id, [...people.slice(1), newcomer].map((p) => ({ personId: p.id })));
    expect((await syncPlan(group.id, boss.id, NOW)).removed).toBe(1);
    expect(await prisma.scriptureTurn.count({ where: { personId: people[0].id } })).toBe(0);
  });

  it('when every place is taken, a new teacher has Saturday at noon, the next Monday at noon, weekly; nobody moves', async () => {
    const fourteen = [...people, await person('Teacher Number14')];
    await saveRoster(group.id, fourteen.map((p) => ({ personId: p.id })));
    const made = await createPlan(input(), boss.id, NOW);
    const before = await prisma.scriptureTurn.findMany({ where: { programId: made.programId }, orderBy: { startsAt: 'asc' }, select: { id: true, startsAt: true, personId: true, guideId: true } });
    const first = await person('Saturday Teacher');
    await saveRoster(group.id, [...fourteen, first].map((p) => ({ personId: p.id })));
    expect(await syncPlan(group.id, boss.id, NOW)).toEqual({ added: ['Saturday Teacher'], removed: 0, waiting: [] });
    const second = await person('Monday Teacher');
    const third = await person('Third Teacher');
    await saveRoster(group.id, [...fourteen, first, second, third].map((p) => ({ personId: p.id })));
    // The day for a third one is still to be decided.
    expect(await syncPlan(group.id, boss.id, NOW)).toEqual({ added: ['Monday Teacher'], removed: 0, waiting: ['Third Teacher'] });
    const days = async (id: string) => (await prisma.scriptureTurn.findMany({ where: { personId: id }, orderBy: { startsAt: 'asc' } })).map((t) => t.startsAt.toISOString().slice(0, 16));
    // Noon in Cameroon is 11:00 UTC.
    expect(await days(first.id)).toEqual(['2027-01-09T11:00', '2027-01-16T11:00', '2027-01-23T11:00', '2027-01-30T11:00', '2027-02-06T11:00', '2027-02-13T11:00', '2027-02-20T11:00', '2027-02-27T11:00']);
    expect(await days(second.id)).toEqual(['2027-01-11T11:00', '2027-01-18T11:00', '2027-01-25T11:00', '2027-02-01T11:00', '2027-02-08T11:00', '2027-02-15T11:00', '2027-02-22T11:00', '2027-03-01T11:00']);
    expect(await prisma.scriptureTurn.findMany({ where: { id: { in: before.map((t) => t.id) } }, orderBy: { startsAt: 'asc' }, select: { id: true, startsAt: true, personId: true, guideId: true } })).toEqual(before);
    const all = await prisma.scriptureTurn.findMany({ where: { programId: made.programId }, select: { guideId: true } });
    expect(new Set(all.map((t) => t.guideId)).size).toBe(all.length);
  });

  it('sends each new teacher two messages, the dates and then the yellow microphone; a teacher added later too, and nobody twice', async () => {
    await saveRoster(group.id, people.map((p) => ({ personId: p.id })));
    await createPlan(input(), boss.id, NOW);
    await settle(26);
    const both = await messages(people[0].id);
    expect(both.map((m) => m.body.includes('*yellow microphone* at the bottom'))).toEqual([false, true]);
    expect(both[1].body).not.toContain('has been removed');
    const newcomer = await person('Newcomer Teacher');
    await saveRoster(group.id, [...people, newcomer].map((p) => ({ personId: p.id })));
    await syncPlan(group.id, boss.id, NOW);
    await settle(28);
    expect((await messages(newcomer.id)).map((m) => m.body.includes('*yellow microphone* at the bottom'))).toEqual([false, true]);
    // The catch-up at start finds nobody left to tell.
    expect(await tellTeachersOfYellowButton(NOW)).toBe(0);
    expect(await prisma.privateMessage.count({ where: { senderPersonId: boss.id } })).toBe(28);
  });

  it('catches up a teacher who had the dates and not the second message, once', async () => {
    await saveRoster(group.id, people.map((p) => ({ personId: p.id })));
    await createPlan(input(), boss.id, NOW);
    await settle(26);
    const [, second] = await messages(people[0].id);
    await prisma.privateMessage.delete({ where: { id: second.id } });
    await prisma.teachingReminderLog.deleteMany({ where: { key: `scr:note:yellow:${people[0].id}` } });
    expect(await tellTeachersOfYellowButton(NOW)).toBe(1);
    expect(await tellTeachersOfYellowButton(NOW)).toBe(0);
    expect(await messages(people[0].id)).toHaveLength(2);
  });

  it('reminds at 6 in the morning every second day, the day before and on the day, then two hours before and at the time', async () => {
    await saveRoster(group.id, [{ personId: people[0].id }]);
    await createPlan(input({ everyDays: 30 }), boss.id, NOW);
    const sent: string[] = [];
    // The teaching is Tuesday 5 January at 16:00.
    for (const [date, minute] of [['2027-01-01', 360], ['2027-01-02', 360], ['2027-01-02', 365], ['2027-01-03', 360], ['2027-01-04', 360], ['2027-01-04', 1080], ['2027-01-05', 360], ['2027-01-05', 14 * 60], ['2027-01-05', 14 * 60 + 5], ['2027-01-05', 16 * 60]] as const) {
      pushes.length = 0;
      await remindTurns(momentOf(date, minute));
      for (const p of pushes) sent.push(`${date} ${minute} ${p.title} | ${p.body}`);
    }
    expect(sent.map((s) => s.split(' ').slice(0, 2).join(' '))).toEqual(['2027-01-02 360', '2027-01-04 360', '2027-01-05 360', '2027-01-05 840', '2027-01-05 960']);
    expect(sent[1]).toContain('You teach tomorrow at 16:00');
    expect(sent[2]).toContain('You teach today at 16:00');
    expect(sent[3]).toContain('You teach at 16:00');
    expect(sent[4]).toContain('It is your time');
  });
});

describe('how a teacher is greeted', () => {
  it('"Beloved Ambassador of the Kingdom" for everyone in English, the brother\'s or the sister\'s form in French', () => {
    expect(greetingFor(false, 'Sister Ruth Example', 'FEMALE')).toBe('Beloved Ambassador of the Kingdom, Ruth Example,');
    expect(greetingFor(true, 'Ruth Exemple', 'FEMALE')).toBe('Bien-aimée Ambassadrice du Royaume, Ruth Exemple,');
    expect(greetingFor(true, 'Ambassador Paul Exemple', 'MALE')).toBe('Bien-aimé Ambassadeur du Royaume, Paul Exemple,');
    expect(greetingFor(true, 'Dominique Exemple', null)).toBe('Bien-aimé(e) Ambassadeur / Ambassadrice du Royaume, Dominique Exemple,');
  });
});

describe('the guide as a teacher reads it', () => {
  it('shows each verse by itself, without "read this aloud" above it', () => {
    const body = '**Read this key scripture aloud:**\n\n> A verse ~ Mark 1:1\n\n## One\n\n**Lisez à haute voix ce verset :**\n\n> Un verset ~ Marc 1:1';
    expect(withoutReadAloud(body)).toBe('> A verse ~ Mark 1:1\n\n## One\n\n> Un verset ~ Marc 1:1');
  });
});

describe('the yellow microphone note', () => {
  it('says where the button is, when to use it and when to use the ordinary one, in the teacher’s language', () => {
    const en = yellowButtonNote(false, 'Beloved, Example,', 'Example Assembly');
    expect(en).toContain('*yellow microphone* at the bottom, beside the blue one');
    expect(en).toContain('If your time will clash');
    expect(en).toContain('*blue* microphone');
    expect(yellowButtonNote(true, 'Bien-aimé, Exemple,', 'Example Assembly')).toContain('*micro jaune* en bas, à côté du micro bleu');
  });
});
