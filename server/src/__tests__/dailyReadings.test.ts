import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { blockOfDay } from '../lib/tokenProtocol';
import { EmailService } from '../lib/email';
import { getOrCreateConversation } from '../lib/communityConversation';
import { bootstrap } from './testUtils';
import { tokenRanking } from '../lib/tokens';
import { centralAdminPerson } from '../lib/trainingWelcome';
import { backfillShares } from '../lib/tokenShares';
import { addDailyTeacher, decideDayTeacher, nameDayTeacher, removeDailyTeacher } from '../lib/dailyTeachers';
import { dailyCardInfos, answerReading, awardTeacherReward, backfillTeacherRewards, postReading, cameroonDay, dateLineFor, loadShippedBooks, withSealedAnswers, BOOKS, shippedPicture, parseBook, postDueReadings, readingForMember, scoreLabel, optionOrder } from '../lib/dailyReadings';

// The Dominion Clinic daily teaching: the month's book read from its source file, the card posted in Headquarters (after the
// oral teaching, at 7:20 when nobody taught, or 20 minutes after the last voice note), one try at the five questions within 7
// days, King's Tokens doubled for the first 72 hours, and the answers kept back until the member has answered.

const app = createApp();
const PASSWORD = 'GoodPass123!';
const BOOK = path.resolve(__dirname, '../../../dominion-clinic-month-1/dominion_clinic_month1_days_source.md');
let n = 0;

async function member(name: string, opts: { admin?: boolean } = {}) {
  n += 1;
  const email = `daily${n}@example.com`;
  const person = await prisma.person.create({ data: { name, whatsappNumber: `+2377500${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash(PASSWORD, 4) } });
  if (opts.admin) await prisma.user.create({ data: { name: 'Central Admin', email: `daily-admin-${n}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
  const raw = request.agent(app);
  const ip = `10.175.${Math.floor(n / 256) % 256}.${n % 256}`;
  const call = (m: 'get' | 'post' | 'put' | 'delete', p: string) => raw[m](p).set('X-Forwarded-For', ip);
  const { csrf } = await bootstrap(raw as any);
  const res = await call('post', '/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
  if (res.body.codeRequired) {
    const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
    await call('post', '/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: PASSWORD });
    const code = spy.mock.calls[spy.mock.calls.length - 1][0].code as string;
    await call('post', '/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
    spy.mockRestore();
  }
  return {
    person,
    get: (p: string) => call('get', p),
    post: (p: string, body?: unknown) => call('post', p).set('X-CSRF-Token', csrf).send(body as object),
    put: (p: string, body?: unknown) => call('put', p).set('X-CSRF-Token', csrf).send(body as object),
    del: (p: string) => call('delete', p).set('X-CSRF-Token', csrf),
  };
}

let hqId = '';
let conversationId = '';
async function headquarters() {
  const hq = await prisma.community.create({ data: { name: `HQ daily ${Date.now()}-${++n}` } });
  hqId = hq.id;
  await prisma.settings.upsert({ where: { id: 'singleton' }, update: { headquartersCommunityId: hq.id }, create: { id: 'singleton', headquartersCommunityId: hq.id } as any });
  conversationId = (await getOrCreateConversation(hq.id)).id;
}
async function voiceNote(personId: string, at: Date) {
  const m = await prisma.message.create({ data: { conversationId, senderPersonId: personId, createdAt: at } });
  await prisma.messageAttachment.create({ data: { messageId: m.id, storageKey: `voice/${m.id}.webm`, originalFilename: 'v.webm', mimeType: 'audio/webm', byteSize: 10, uploadedByPersonId: personId } });
}
const at = (iso: string) => new Date(iso);
const DAY1 = at('2026-12-01T00:00:00Z');

beforeEach(async () => {
  await prisma.dailyReadingImage.deleteMany();
  await prisma.dailyReadingAttempt.deleteMany();
  await prisma.dailyReadingRead.deleteMany();
  await prisma.dailyReading.deleteMany();
  await prisma.settings.updateMany({ data: { tokensStartAt: null } });
  await headquarters();
});
afterEach(() => vi.restoreAllMocks());

/** The letters a member must tap to give these original answers (each member sees the options in their own order). */
function shownBy(personId: string, readingId: string, originals: ('A' | 'B' | 'C')[]): ('A' | 'B' | 'C')[] {
  return originals.map((c, qi) => (['A', 'B', 'C'] as const)[optionOrder(personId, readingId, qi).indexOf(c)]);
}

describe('the month\'s book', () => {
  it('reads all 31 days, each with its title, teaching, five questions (A, B, C), answers and reasons', () => {
    const days = parseBook(fs.readFileSync(BOOK, 'utf8'));
    expect(days).toHaveLength(31);
    expect(days.map((d) => d.dayNumber)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    expect(days[0].date.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(days[30].date.toISOString()).toBe('2026-12-31T00:00:00.000Z');
    expect(days[0].hookTitle).toBe('You Were Made to Rule, and the Door Is Open');
    expect(days[0].dateLine).toBe('Day 1 | Tuesday, 1 December 2026');
    expect(days[0].body).toMatch(/^In a village, there lived a family of farmers\./);
    expect(days[0].body).toMatch(/\*\*Source:\*\* Genesis 1:26-28\./);
    for (const d of days) {
      expect(d.questions).toHaveLength(5);
      expect(d.answers).toHaveLength(5);
      // Nothing of the answers or the questions is in the teaching the reader sees.
      expect(d.body).not.toMatch(/\*Answers:|\*Why:|\*\*Five questions\*\*/);
      for (const a of d.answers) {
        expect(['A', 'B', 'C']).toContain(a.correct);
        expect(a.why.length).toBeGreaterThan(5);
      }
    }
    expect(days[0].answers.map((a) => a.correct)).toEqual(['B', 'A', 'B', 'A', 'A']);
    expect(days[0].answers[0].why).toBe('The power is given, and it must be learned and used.');
    expect(days[0].questions[1]).toEqual({ text: 'What does "dominion" mean?', options: { A: 'Everything around you is brought under control, and you come out victorious in God\'s plan', B: 'You run away from problems', C: 'You wait for problems to go' } });
  });

  it('loads into the app once, and refreshes a day\'s text only while it is not posted', async () => {
    expect(await loadShippedBooks()).toBe(31);
    expect(await loadShippedBooks()).toBe(0);
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    await prisma.dailyReading.update({ where: { id: day1.id }, data: { hookTitle: 'Changed', postedAt: new Date() } });
    await loadShippedBooks();
    expect((await prisma.dailyReading.findUniqueOrThrow({ where: { id: day1.id } })).hookTitle).toBe('Changed');
  });

  it('rates a score of five', () => {
    expect([5, 4, 3, 2, 1, 0].map(scoreLabel)).toEqual(['EXCELLENT', 'VERY_GOOD', 'GOOD', 'KEEP_GOING', 'KEEP_GOING', 'POOR']);
  });
});

describe('posting the card in Headquarters', () => {
  it('waits until 7:20 Cameroon time, then posts by itself when nobody taught', async () => {
    await member('Central Poster', { admin: true });
    await loadShippedBooks();
    expect(await postDueReadings(at('2026-12-01T06:19:00Z'))).toBe(0); // 7:19 in Cameroon
    expect(await postDueReadings(at('2026-12-01T06:20:00Z'))).toBe(1); // 7:20
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    expect(day1.postedVia).toBe('AUTO');
    const card = await prisma.message.findUniqueOrThrow({ where: { id: day1.messageId! } });
    expect(card).toMatchObject({ kind: 'DAILY_READING', conversationId });
    expect(await postDueReadings(at('2026-12-01T06:30:00Z'))).toBe(0); // never twice
  });

  it('waits for the teacher while there is a teaching, and posts 20 minutes after the last voice note if they forget', async () => {
    await member('Central Poster', { admin: true });
    const teacher = await member('Morning Teacher');
    await loadShippedBooks();
    await voiceNote(teacher.person.id, at('2026-12-01T06:05:00Z')); // 7:05
    await voiceNote(teacher.person.id, at('2026-12-01T06:15:00Z')); // 7:15
    expect(await postDueReadings(at('2026-12-01T06:20:00Z'))).toBe(0);
    expect(await postDueReadings(at('2026-12-01T06:34:00Z'))).toBe(0);
    expect(await postDueReadings(at('2026-12-01T06:35:00Z'))).toBe(1); // 20 minutes after 7:15
    expect((await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } })).postedVia).toBe('SAFETY');
  });

  it('posts at once when the person who taught taps the button, and only they or an administrator may', async () => {
    await member('Central Poster', { admin: true });
    const teacher = await member('Morning Teacher');
    const other = await member('Just A Member');
    await loadShippedBooks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at('2026-12-01T06:40:00Z'));
    try {
      await voiceNote(teacher.person.id, at('2026-12-01T06:10:00Z'));
      expect((await other.get('/api/member/daily-readings/today')).body.canPost).toBe(false);
      expect((await other.post('/api/member/daily-readings/today/post')).status).toBe(403);
      expect((await teacher.get('/api/member/daily-readings/today')).body).toMatchObject({ canPost: true, reading: { dayNumber: 1, posted: false } });
      expect((await teacher.post('/api/member/daily-readings/today/post')).status).toBe(200);
      expect((await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } })).postedVia).toBe('TEACHER');
      expect((await teacher.post('/api/member/daily-readings/today/post')).status).toBe(409);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows nobody the button before the teaching starts at 6:45, not even the central admin', async () => {
    const admin = await member('Early Admin', { admin: true });
    await loadShippedBooks();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(at('2026-12-01T05:04:00Z')); // 6:04
      expect((await admin.get('/api/member/daily-readings/today')).body).toMatchObject({ canPost: false, reading: { dayNumber: 1, posted: false } });
      expect((await admin.post('/api/member/daily-readings/today/post')).status).toBe(403);
      vi.setSystemTime(at('2026-12-01T05:45:00Z')); // 6:45
      expect((await admin.get('/api/member/daily-readings/today')).body.canPost).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('posts a past day that was never posted', async () => {
    await member('Central Poster', { admin: true });
    await loadShippedBooks();
    expect(await postDueReadings(at('2026-12-03T05:00:00Z'))).toBe(2); // days 1 and 2 at once; day 3 waits for 7:20
    expect(cameroonDay(at('2026-12-02T23:30:00Z')).toISOString()).toBe('2026-12-03T00:00:00.000Z'); // 00:30 in Cameroon is already the 3rd
  });
});

describe('reading and answering', () => {
  it('keeps the answers back until the member answers, then shows them with the reasons, the rating and double tokens', async () => {
    await member('Central Poster', { admin: true });
    const reader = await member('Faithful Reader');
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at('2026-12-01T06:20:00Z'));
    try {
      await postDueReadings();
      const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
      const page = await reader.get(`/api/member/daily-readings/${day1.id}`);
      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({ dayNumber: 1, hookTitle: 'You Were Made to Rule, and the Door Is Open', canAnswer: true, doubleNow: true, result: null });
      expect(JSON.stringify(page.body)).not.toMatch(/"correct"|"why"|The power is given, and it must be learned/);
      expect(await prisma.dailyReadingRead.count({ where: { readingId: day1.id, personId: reader.person.id } })).toBe(1);

      vi.setSystemTime(at('2026-12-02T10:00:00Z')); // within 72 hours
      const answered = await reader.post(`/api/member/daily-readings/${day1.id}/answers`, { choices: shownBy(reader.person.id, day1.id, ['B', 'A', 'B', 'A', 'C']) });
      expect(answered.status).toBe(200);
      expect(answered.body.result).toMatchObject({ correct: 4, total: 5, label: 'VERY_GOOD', tokens: 40, doubled: true });
      // The review uses the letters in the order this member saw the options.
      const [shownC, shownA] = shownBy(reader.person.id, day1.id, ['A', 'A', 'A', 'A', 'C']).slice(4).concat(shownBy(reader.person.id, day1.id, ['A', 'A', 'A', 'A', 'A']).slice(4));
      expect(answered.body.result.review[4]).toEqual({ chosen: shownC, correct: shownA, why: 'Image means a copy that shows what God is like.' });
      expect(answered.body.canAnswer).toBe(false);
      // One try only.
      expect((await reader.post(`/api/member/daily-readings/${day1.id}/answers`, { choices: shownBy(reader.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']) })).status).toBe(409);
      const entries = await prisma.tokenEntry.findMany({ where: { reason: 'DAILY_READING', personId: reader.person.id } });
      expect(entries.map((e) => e.amount.toNumber())).toEqual([40]);
      // The reward belongs to the block of the teaching's day (King's Token protocol), and the page says what an answer earns.
      expect(entries[0].blockNumber).toBe(blockOfDay(day1.date));
      expect(answered.body.rates).toMatchObject({ early: 10, normal: 5 });
      expect(await prisma.tokenEntry.count({ where: { reason: 'FOUNDATION_SHARE', sourceEntryId: entries[0].id } })).toBe(1);

      // The card shows who answered, with the rating and the tokens.
      await prisma.communityMembership.create({ data: { personId: reader.person.id, communityId: hqId, status: 'ACTIVE' } as any });
      const chat = await reader.get(`/api/communities/${hqId}/conversation/messages`);
      const card = chat.body.items.find((m: any) => m.kind === 'DAILY_READING');
      expect(card.dailyCard).toMatchObject({ dayNumber: 1, image: 'daily-images/day-1-wide.jpg', readCount: 1, answeredCount: 1, mine: { answered: true, correct: 4, tokens: 40 } });
      expect(card.dailyCard.answerers).toEqual([expect.objectContaining({ name: 'Faithful Reader', correct: 4, label: 'VERY_GOOD', tokens: 40 })]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives 5 tokens per correct answer after 72 hours, and closes after 7 days', async () => {
    await member('Central Poster', { admin: true });
    const late = await member('Late Reader');
    const later = await member('Too Late Reader');
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    const r = await answerReading(late.person.id, day1.id, shownBy(late.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']), 'en', at('2026-12-04T07:00:00Z'));
    expect(r.result).toMatchObject({ correct: 5, label: 'EXCELLENT', tokens: 25, doubled: false });
    await expect(answerReading(later.person.id, day1.id, shownBy(later.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']), 'en', at('2026-12-08T06:21:00Z'))).rejects.toMatchObject({ code: 'CLOSED' });
  });

  it('records the score but no tokens before the King\'s Token count has started', async () => {
    await member('Central Poster', { admin: true });
    const reader = await member('Early Reader');
    await loadShippedBooks();
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    const r = await answerReading(reader.person.id, day1.id, shownBy(reader.person.id, day1.id, ['B', 'A', 'A', 'A', 'A']), 'en', at('2026-12-01T08:00:00Z'));
    expect(r.result).toMatchObject({ correct: 4, tokens: 0 });
    expect(await prisma.tokenEntry.count({ where: { reason: 'DAILY_READING', personId: reader.person.id } })).toBe(0);
  });

  it('does not open a day that is not posted yet', async () => {
    const reader = await member('Eager Reader');
    await loadShippedBooks();
    const day2 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: at('2026-12-02T00:00:00Z') } });
    expect((await reader.get(`/api/member/daily-readings/${day2.id}`)).status).toBe(404);
    expect((await reader.post(`/api/member/daily-readings/${day2.id}/answers`, { choices: ['A', 'A', 'A', 'A', 'A'] })).status).toBe(404);
  });
});

describe('the card shows the opening of the teaching', () => {
  it('takes the first paragraph, plain, cut at a word', async () => {
    const { excerptOf } = await import('../lib/dailyReadings');
    expect(excerptOf('In a village, there lived a family of farmers.\n\n## Next')).toBe('In a village, there lived a family of farmers.');
    const long = excerptOf(`**Bold** start ${'word '.repeat(100)}`, 60);
    expect(long.startsWith('Bold start word')).toBe(true);
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(61);
  });
});

describe('the month\'s book ships with the app', () => {
  it('becomes the month\'s book in the library once, with its PDF, unless the central admin already set one up', async () => {
    const storage = await import('../lib/storage');
    vi.spyOn(storage, 'isStorageConfigured').mockReturnValue(true);
    const put = vi.spyOn(storage, 'putObject').mockResolvedValue(undefined);
    const { ensureShippedClinicBooks, SHIPPED_BOOKS } = await import('../lib/shippedClinicBook');
    await prisma.monthlyDevotional.deleteMany({ where: { titleEn: SHIPPED_BOOKS[0].titleEn } });
    expect(await ensureShippedClinicBooks()).toBe(1);
    expect(await ensureShippedClinicBooks()).toBe(0);
    const d = await prisma.monthlyDevotional.findFirstOrThrow({ where: { titleEn: SHIPPED_BOOKS[0].titleEn }, include: { book: true } });
    expect(d.status).toBe('PUBLISHED');
    expect(d.book?.storageKey).toMatch(/^library\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/);
    expect(d.book?.byteSize).toBeGreaterThan(100000);
    // The French edition goes in with it: its own PDF and title, for French speakers.
    expect(d.book?.storageKeyFr).toMatch(/^library\/[0-9a-f-]{36}\/fr-[0-9a-f-]{36}\.pdf$/);
    expect(d.book?.byteSizeFr).toBeGreaterThan(100000);
    expect(d.book?.titleFr).toBe('Clinique de la Domination, Mois 1 : Vous avez été créé pour régner');
    expect(d.titleFr).toBe('Clinique de la Domination, Mois 1 : Vous avez été créé pour régner');
    expect(put).toHaveBeenCalledTimes(2);
    // It carries the book's cover picture in the app.
    const cover = await prisma.libraryBookCover.findUniqueOrThrow({ where: { bookId: d.book!.id } });
    expect(cover).toMatchObject({ mimeType: 'image/jpeg', source: 'MANUAL' });
    expect(d.book?.coverVersion).toMatch(/^shipped-/);
    // And its French cover, for French speakers.
    expect(await prisma.libraryBookCoverFr.findUniqueOrThrow({ where: { bookId: d.book!.id } })).toMatchObject({ mimeType: 'image/jpeg', source: 'MANUAL' });
    expect(d.book?.coverFrVersion).toMatch(/^shipped-/);
    // A cover the central admin chose by hand is never replaced.
    await prisma.libraryBookCover.update({ where: { bookId: d.book!.id }, data: { data: Buffer.from('admin-picture') } });
    await prisma.libraryBook.update({ where: { id: d.book!.id }, data: { coverVersion: 'admin1' } });
    await ensureShippedClinicBooks();
    expect(Buffer.from((await prisma.libraryBookCover.findUniqueOrThrow({ where: { bookId: d.book!.id } })).data).toString()).toBe('admin-picture');
    // A corrected edition (a different file) replaces the pages of the same book; the book itself stays, so deliveries stay.
    await prisma.libraryBook.update({ where: { id: d.book!.id }, data: { byteSize: 123 } });
    expect(await ensureShippedClinicBooks()).toBe(1);
    const after = await prisma.libraryBook.findUniqueOrThrow({ where: { id: d.book!.id } });
    expect(after.storageKey).not.toBe(d.book?.storageKey);
    expect(after.byteSize).toBe(d.book?.byteSize);
    expect(put).toHaveBeenCalledTimes(3);
    await prisma.monthlyDevotional.delete({ where: { id: d.id } });
  });
});

describe('the Teacher\'s reward', () => {
  it('gives the author 200 King\'s Tokens a day once, openly named, with its shares, whoever posts the card; answering then earns nothing more', async () => {
    const teacher = await member('Central Poster', { admin: true });
    const poster = await member('Morning Poster');
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    expect(await postReading(day1.id, 'TEACHER', poster.person.id, at('2026-12-01T06:40:00Z'))).toBe(true);
    const reward = await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day1.id } });
    expect(reward).toMatchObject({ personId: teacher.person.id, reason: 'TEACHER_REWARD', kind: 'EARNED', blockNumber: 1 });
    expect(reward.amount.toNumber()).toBe(200); // the Teacher's reward (200 since 6 December 2026), not the 50 a student earns
    const shareOfReward = (await prisma.tokenEntry.findFirstOrThrow({ where: { sourceEntryId: reward.id } })).amount.toNumber();
    expect(shareOfReward).toBeCloseTo((200 * 16) / 49, 5); // its shares follow: 16 for every 49
    const shares = await prisma.tokenEntry.findMany({ where: { OR: [{ shareOfEntryId: reward.id }, { sourceEntryId: reward.id }] } });
    expect(shares.map((x) => x.reason).sort()).toEqual(['ECOSYSTEM_SHARE', 'FOUNDATION_SHARE', 'FOUNDER_SHARE', 'KEEPER_POOL_SHARE', 'LIQUIDITY_SHARE', 'PARTNERS_SHARE', 'TEAM_SHARE']);
    // Only once.
    expect(await awardTeacherReward(day1.id, at('2026-12-01T07:00:00Z'))).toBe(0);
    // The teacher may still answer, to encourage the members, but earns nothing more.
    const r = await answerReading(teacher.person.id, day1.id, shownBy(teacher.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']), 'en', at('2026-12-01T08:00:00Z'));
    expect(r.result).toMatchObject({ correct: 5, tokens: 0 });
  });

  it('goes to the central admin when the day was posted by itself, and tops up the author who had already answered', async () => {
    const author = await member('Central Author', { admin: true });
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    const auto = await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day1.id } });
    expect(auto).toMatchObject({ reason: 'TEACHER_REWARD', personId: (await centralAdminPerson())!.id });
    expect(auto.amount.toNumber()).toBe(200);

    // A day posted before the reward existed: the author answered 3 of 5 early (30 tokens), and the start-up gives the other 170 (200 in all).
    const day2 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: at('2026-12-02T00:00:00Z') } });
    await prisma.dailyReading.update({ where: { id: day2.id }, data: { postedAt: at('2026-12-02T06:40:00Z'), postedVia: 'TEACHER', postedByPersonId: author.person.id } });
    const key = (await prisma.dailyReading.findUniqueOrThrow({ where: { id: day2.id } })).answers as any[];
    const three = key.map((a: any, i: number) => (i < 3 ? a.correct : a.correct === 'A' ? 'B' : 'A'));
    await answerReading(author.person.id, day2.id, shownBy(author.person.id, day2.id, three), 'en', at('2026-12-02T08:00:00Z'));
    expect(await backfillTeacherRewards(at('2026-12-02T09:00:00Z'))).toBe(1);
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day2.id } })).amount.toNumber()).toBe(170); // 200 in all with the 30 earned by answering
  });

  it('raises a reward given earlier for 10 to 200 (with its shares) while its block is open, and never touches a sealed block', async () => {
    await member('Central Raise', { admin: true });
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    const entry = await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day1.id } });
    // As it was before 4 December 2026: 10, with its shares at 10.
    await prisma.tokenEntry.update({ where: { id: entry.id }, data: { amount: 10 } });
    await backfillShares();
    expect((await prisma.tokenEntry.findFirstOrThrow({ where: { sourceEntryId: entry.id } })).amount.toNumber()).toBeCloseTo((10 * 16) / 49, 5);
    expect(await backfillTeacherRewards(at('2026-12-04T09:00:00Z'))).toBe(1);
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { id: entry.id } })).amount.toNumber()).toBe(200);
    expect((await prisma.tokenEntry.findFirstOrThrow({ where: { sourceEntryId: entry.id } })).amount.toNumber()).toBeCloseTo((200 * 16) / 49, 5);
    // Run again: nothing more.
    expect(await backfillTeacherRewards(at('2026-12-04T10:00:00Z'))).toBe(0);
    // A sealed block is never touched.
    await prisma.tokenEntry.update({ where: { id: entry.id }, data: { amount: 10 } });
    await prisma.tokenBlock.create({ data: { number: 1, day: DAY1, entries: 1, total: 10, entriesHash: 'e'.repeat(64), prevHash: '0'.repeat(64), hash: 'f'.repeat(64) } });
    expect(await backfillTeacherRewards(at('2026-12-10T09:00:00Z'))).toBe(0);
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { id: entry.id } })).amount.toNumber()).toBe(10);
    await prisma.tokenBlock.deleteMany({ where: { number: 1 } });
  });

  it('is the author\'s by default, whoever sends a voice note or taps; a reward teacher gets it only after the central admin confirms "Taught", and only while the day\'s block is open', async () => {
    const admin = await member('Central Author Two', { admin: true });
    const teacher = await member('Chosen Reward Teacher');
    const sneaky = await member('First Voice Note Person');
    const other = await member('Just A Student');
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    // Day 1: somebody sends a voice note first and the safety net posts: the voice note decides nothing, the reward is the author's.
    await voiceNote(sneaky.person.id, at('2026-12-01T06:05:00Z'));
    await postDueReadings(at('2026-12-01T06:40:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    expect(day1.postedVia).toBe('SAFETY');
    const r1 = await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day1.id } });
    expect(r1).toMatchObject({ personId: admin.person.id, reason: 'TEACHER_REWARD' });
    expect(r1.amount.toNumber()).toBe(200);
    // Day 2: nobody taught; it posts itself and the reward is the author's too.
    await postDueReadings(at('2026-12-02T06:20:00Z'));
    const day2 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: at('2026-12-02T00:00:00Z') } });
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day2.id } })).personId).toBe(admin.person.id);
    // Day 3: only people on the reward list can be named. Naming pays nothing; "Taught" moves the reward; "Did not teach" brings it back.
    const day3 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: at('2026-12-03T00:00:00Z') } });
    expect(await postReading(day3.id, 'TEACHER', admin.person.id, at('2026-12-03T06:30:00Z'))).toBe(true);
    const day3Posted = await prisma.dailyReading.findUniqueOrThrow({ where: { id: day3.id } });
    await expect(nameDayTeacher(day3.id, teacher.person.id, null)).rejects.toMatchObject({ code: 'NOT_A_TEACHER' });
    await addDailyTeacher(teacher.person.id, null);
    await nameDayTeacher(day3.id, teacher.person.id, null);
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day3.id } })).personId).toBe(admin.person.id);
    await decideDayTeacher(day3.id, 'TAUGHT', null);
    const r3 = await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day3.id } });
    expect(r3.personId).toBe(teacher.person.id);
    expect(r3.amount.toNumber()).toBe(200);
    // Only the day's teacher sees the reward amount; everyone sees who taught.
    expect((await teacher.get(`/api/member/daily-readings/${day3.id}`)).body.teacherReward).toBe(200);
    expect((await other.get(`/api/member/daily-readings/${day3.id}`)).body.teacherReward).toBeNull();
    expect((await other.get(`/api/member/daily-readings/${day3.id}`)).body.taughtBy).toBe('Chosen Reward Teacher');
    const cards = await dailyCardInfos(other.person.id, [day3Posted.messageId!], 'en', at('2026-12-03T09:00:00Z'));
    expect(cards.get(day3Posted.messageId!)?.taughtBy).toBe('Chosen Reward Teacher');
    await decideDayTeacher(day3.id, 'NOT_TAUGHT', null);
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day3.id } })).personId).toBe(admin.person.id);
    expect((await other.get(`/api/member/daily-readings/${day3.id}`)).body.taughtBy).toBeNull();
    // Once the day's block is sealed, the reward can no longer move (a sealed block is never touched).
    await decideDayTeacher(day3.id, 'TAUGHT', null);
    await prisma.tokenBlock.create({ data: { number: 3, day: at('2026-12-03T00:00:00Z'), entries: 1, total: 25, entriesHash: 'a'.repeat(64), prevHash: '0'.repeat(64), hash: 'b'.repeat(64) } });
    await expect(decideDayTeacher(day3.id, 'NOT_TAUGHT', null)).rejects.toMatchObject({ code: 'SEALED' });
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { teacherReadingId: day3.id } })).personId).toBe(teacher.person.id);
    await prisma.tokenBlock.deleteMany({ where: { number: 3 } });
    // Taught needs a named teacher; removing someone from the list clears days still waiting for a decision.
    await expect(decideDayTeacher(day2.id, 'TAUGHT', null)).rejects.toMatchObject({ code: 'NO_TEACHER' });
    await nameDayTeacher(day2.id, teacher.person.id, null);
    await removeDailyTeacher(teacher.person.id, null);
    expect((await prisma.dailyReading.findUniqueOrThrow({ where: { id: day2.id } })).teacherPersonId).toBeNull();
  });

  it('keeps the central admin out of the miners\' ranking, and counts a teacher\'s reward in the ranking', async () => {
    const admin = await member('Central Ranked', { admin: true });
    const teacher = await member('Ranked Teacher');
    const reader = await member('Ranked Reader');
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    await postReading(day1.id, 'TEACHER', teacher.person.id, at('2026-12-01T06:40:00Z'));
    await answerReading(admin.person.id, day1.id, shownBy(admin.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']), 'en', at('2026-12-01T08:00:00Z'));
    await answerReading(reader.person.id, day1.id, shownBy(reader.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']), 'en', at('2026-12-01T08:00:00Z'));
    // A teacher's reward counts in the ranking (since 6 December 2026).
    await prisma.tokenEntry.create({ data: { personId: teacher.person.id, kind: 'EARNED', reason: 'TEACHER_REWARD', amount: 25, blockNumber: 1 } });
    const ranking = await tokenRanking(reader.person.id, 10_000);
    const names = ranking.items.map((r) => r.name);
    expect(names).toContain('Ranked Reader');
    expect(names).not.toContain('Central Ranked');
    expect(names).toContain('Ranked Teacher');
    expect((await tokenRanking(admin.person.id, 10_000)).me).toBeNull();
  });
});

describe('the central admin\'s records', () => {
  it('shows each day (read, answered, scores, tokens, who has not read) and each member\'s month, to the central admin only', async () => {
    const admin = await member('Central Recorder', { admin: true });
    const a = await member('Reader Ada');
    const b = await member('Reader Ben');
    const c = await member('Not Yet Reader');
    for (const p of [a, b, c]) await prisma.communityMembership.create({ data: { personId: p.person.id, communityId: hqId, status: 'ACTIVE' } as any });
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    await answerReading(a.person.id, day1.id, shownBy(a.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']), 'en', at('2026-12-01T09:00:00Z')); // 5/5 early: 50
    await answerReading(b.person.id, day1.id, shownBy(b.person.id, day1.id, ['A', 'A', 'B', 'C', 'C']), 'en', at('2026-12-05T09:00:00Z')); // 2/5 late: 10

    expect((await a.get('/api/member/central-daily-records')).status).toBe(403);
    const overview = await admin.get('/api/member/central-daily-records');
    expect(overview.status).toBe(200);
    expect(overview.body.days[0]).toMatchObject({ dayNumber: 1, read: 2, answered: 2, early: 1, averageScore: 3.5, tokens: 60, ratings: { EXCELLENT: 1, KEEP_GOING: 1 } });

    const detail = await admin.get(`/api/member/central-daily-records/${day1.id}`);
    expect(detail.body.people.map((p: any) => [p.name, p.correct, p.label, p.tokens])).toEqual([['Reader Ada', 5, 'EXCELLENT', 50], ['Reader Ben', 2, 'KEEP_GOING', 10]]);
    expect(detail.body.notRead.map((p: any) => p.name)).toContain('Not Yet Reader');

    const months = await admin.get('/api/member/central-daily-records/members');
    expect(months.body.daysPosted).toBe(1);
    expect(months.body.members.map((m: any) => [m.name, m.answered, m.correct, m.tokens])).toEqual([['Reader Ada', 1, 5, 50], ['Reader Ben', 1, 2, 10]]);
  });
});

describe('sharing a day', () => {
  it('opens a posted day to anyone, with the teaching and the five questions but never the right answers or reasons, and its picture', async () => {
    await member('Central Poster', { admin: true });
    await loadShippedBooks();
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    const day2 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: at('2026-12-02T00:00:00Z') } });

    const visitor = request(app);
    const open = await visitor.get(`/api/daily-share/${day1.id}`);
    expect(open.status).toBe(200);
    expect(open.body).toMatchObject({ dayNumber: 1, hookTitle: day1.hookTitle, images: { square: 'daily-images/day-1-square.jpg', wide: 'daily-images/day-1-wide.jpg', custom: false } });
    expect(open.body.body.length).toBeGreaterThan(200);
    expect(open.body.questions).toHaveLength(5);
    expect(open.body.questions[0]).toEqual({ text: expect.any(String), options: { A: expect.any(String), B: expect.any(String), C: expect.any(String) } });
    expect(Object.keys(open.body)).not.toContain('answers');
    expect((await visitor.get(`/api/daily-share/${day2.id}`)).status).toBe(404);
    // The share buttons printed in the book use the day's date: it opens even before the day is posted (it is in the book).
    expect((await visitor.get('/api/daily-share/2026-12-01')).body).toMatchObject({ id: day1.id, dayNumber: 1 });
    expect((await visitor.get('/api/daily-share/2026-12-02')).body).toMatchObject({ id: day2.id, dayNumber: 2 });
    expect(Object.keys((await visitor.get('/api/daily-share/2026-12-02')).body)).not.toContain('answers');
    expect((await visitor.get('/api/daily-share/2026-13-45')).status).toBe(404);
    expect((await visitor.get('/api/daily-share/2026-12-01/square.jpg')).headers.location).toBe('/daily-images/day-1-square.jpg');

    const pic = await visitor.get(`/api/daily-share/${day1.id}/wide.jpg`);
    expect(pic.status).toBe(302);
    expect(pic.headers.location).toBe('/daily-images/day-1-wide.jpg');
  });

  it('scores a visitor\'s five picks with the right answers and reasons, records nothing, and lets the same picks count once they have joined', async () => {
    await member('Central Poster', { admin: true });
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at('2026-12-01T06:20:00Z'));
    try {
      await postDueReadings();
      const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
      const agent = request.agent(app);
      const { csrf } = await bootstrap(agent as never);
      const check = (choices: unknown, id = day1.id) => agent.post(`/api/daily-share/${id}/check`).set('X-CSRF-Token', csrf).send({ choices });
      // The book's order (nothing shuffled): the right letters of day 1 are B, A, B, A, A.
      const res = await check(['B', 'A', 'B', 'A', 'C']);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: day1.id, correct: 4, total: 5, label: 'VERY_GOOD' });
      expect(res.body.review.map((r: any) => [r.chosen, r.correct])).toEqual([['B', 'B'], ['A', 'A'], ['B', 'B'], ['A', 'A'], ['C', 'A']]);
      expect(res.body.review[4].why).toBe('Image means a copy that shows what God is like.');
      expect((await check(['A', 'B', 'A', 'B', 'B'])).body).toMatchObject({ correct: 0, label: 'POOR' });
      expect((await check(['B', 'A', 'B', 'A', 'A'])).body).toMatchObject({ correct: 5, label: 'EXCELLENT' });
      // Not five picks, or not letters: refused. A day not posted yet: not found (but a date from the book opens).
      expect((await check(['B', 'A'])).status).toBe(400);
      expect((await check(['B', 'A', 'B', 'A', 'Z'])).status).toBe(400);
      expect((await check(['B', 'A', 'B', 'A', 'A'], 'nonexistent-day')).status).toBe(404);
      expect((await check(['B', 'A', 'B', 'A', 'A'], '2026-12-01')).body).toMatchObject({ correct: 5 });
      // Without the security token it is refused, like the other visitor actions.
      expect((await agent.post(`/api/daily-share/${day1.id}/check`).send({ choices: ['B', 'A', 'B', 'A', 'A'] })).status).toBe(403);
      // Nothing recorded and nothing earned.
      expect(await prisma.dailyReadingAttempt.count()).toBe(0);
      expect(await prisma.tokenEntry.count({ where: { reason: 'DAILY_READING' } })).toBe(0);

      // Once a visitor joins, the same picks (original letters) are registered as their one try, whatever order the app shuffles to.
      const joined = await member('Joined Visitor');
      vi.setSystemTime(at('2026-12-02T10:00:00Z'));
      const reg = await joined.post(`/api/member/daily-readings/${day1.id}/answers`, { choices: ['B', 'A', 'B', 'A', 'C'], original: true });
      expect(reg.status).toBe(200);
      expect(reg.body.result).toMatchObject({ correct: 4, total: 5, label: 'VERY_GOOD', tokens: 40, doubled: true });
      expect((await joined.post(`/api/member/daily-readings/${day1.id}/answers`, { choices: ['B', 'A', 'B', 'A', 'A'], original: true })).status).toBe(409);
      const attempt = await prisma.dailyReadingAttempt.findFirstOrThrow({ where: { personId: joined.person.id } });
      expect(attempt.choices).toEqual(['B', 'A', 'B', 'A', 'C']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives a member the day\'s pictures for sharing', async () => {
    await member('Central Poster', { admin: true });
    const reader = await member('Sharer Sam');
    await loadShippedBooks();
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    const res = await reader.get(`/api/member/daily-readings/${day1.id}`);
    expect(res.body.images).toMatchObject({ square: 'daily-images/day-1-square.jpg', custom: false });
  });

  it('lets the central admin put their own picture on any day (both sizes from one upload), and go back to the ready-made one', async () => {
    const admin = await member('Picture Admin', { admin: true });
    const plain = await member('Plain Member');
    await loadShippedBooks();
    const day3 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: at('2026-12-03T00:00:00Z') } });
    const sharp = (await import('sharp')).default;
    const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#336699' } }).png().toBuffer();
    const image = `data:image/png;base64,${png.toString('base64')}`;

    expect((await plain.put(`/api/member/central-daily-records/${day3.id}/image`, { image })).status).toBe(403);
    expect((await admin.put(`/api/member/central-daily-records/${day3.id}/image`, { image: 'data:text/plain;base64,aGk=' })).status).toBe(400);
    expect((await admin.put(`/api/member/central-daily-records/${day3.id}/image`, { image: 'data:image/png;base64,aGVsbG8=' })).status).toBe(400);
    expect((await admin.put(`/api/member/central-daily-records/${day3.id}/image`, { image })).status).toBe(200);

    const list = await admin.get('/api/member/central-daily-records/images');
    expect(list.body.days).toHaveLength(31);
    const row = list.body.days.find((d: any) => d.dayNumber === 3);
    expect(row.posted).toBe(false);
    expect(row.images.custom).toBe(true);
    expect(row.images.square).toMatch(new RegExp(`^api/daily-share/${day3.id}/square\\.jpg\\?v=`));
    expect(row.images.full).toMatch(new RegExp(`^api/daily-share/${day3.id}/full\\.jpg\\?v=`));

    const stored = await prisma.dailyReadingImage.findUniqueOrThrow({ where: { readingId: day3.id } });
    expect((await sharp(Buffer.from(stored.square)).metadata())).toMatchObject({ width: 1080, height: 1080, format: 'jpeg' });
    expect((await sharp(Buffer.from(stored.wide)).metadata())).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    const served = await request(app).get(`/api/daily-share/${day3.id}/square.jpg`);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/jpeg');
    // The whole picture, nothing cut (the group card and the page show it as uploaded).
    expect(stored.hasFull).toBe(true);
    expect((await sharp(Buffer.from(stored.full!)).metadata())).toMatchObject({ width: 800, height: 600, format: 'jpeg' });
    const fullServed = await request(app).get(`/api/daily-share/${day3.id}/full.jpg`);
    expect(fullServed.status).toBe(200);
    expect(fullServed.headers['content-type']).toBe('image/jpeg');
    // The link card (WhatsApp, Facebook): the whole picture on a blurred copy of itself, small, like the updates' cards.
    expect(stored.card).toBeTruthy();
    expect((await sharp(Buffer.from(stored.card!)).metadata())).toMatchObject({ width: 1200, height: 630, format: 'jpeg' });
    expect(Buffer.from(stored.card!).length).toBeLessThan(300 * 1024);
    const cardServed = await request(app).get(`/api/daily-share/${day3.id}/card.jpg`);
    expect(cardServed.status).toBe(200);
    expect(cardServed.headers['content-type']).toBe('image/jpeg');
    await prisma.dailyReading.update({ where: { id: day3.id }, data: { postedAt: new Date('2026-12-03T05:00:00Z') } });
    const { dailyPreview } = await import('../lib/dailyReadings');
    expect((await dailyPreview(day3.id, 'en'))?.image).toMatch(new RegExp(`^api/daily-share/${day3.id}/card\\.jpg\\?v=`));

    expect((await admin.del(`/api/member/central-daily-records/${day3.id}/image`)).status).toBe(200);
    const after = await admin.get('/api/member/central-daily-records/images');
    expect(after.body.days.find((d: any) => d.dayNumber === 3).images).toMatchObject({ square: 'daily-images/day-3-square.jpg', custom: false });
    // Back to the ready-made picture, the link card and the whole picture too.
    expect((await dailyPreview(day3.id, 'en'))?.image).toBe('daily-images/day-3-wide.jpg');
    expect((await request(app).get(`/api/daily-share/${day3.id}/card.jpg`)).headers.location).toBe('/daily-images/day-3-wide.jpg');
    expect((await request(app).get(`/api/daily-share/${day3.id}/full.jpg`)).headers.location).toBe('/daily-images/day-3-wide.jpg');
    expect(after.body.days.find((d: any) => d.dayNumber === 3).images.full).toBe('daily-images/day-3-wide.jpg');
  });
});

describe('the French edition', () => {
  const FR = path.resolve(__dirname, '../../../dominion-clinic-month-1/dominion_clinic_month1_days_source_fr.md');

  it('has, for every French day, the same date and the same correct letters as the English day', () => {
    const en = parseBook(fs.readFileSync(BOOK, 'utf8'));
    const fr = parseBook(fs.readFileSync(FR, 'utf8'));
    expect(fr.map((d) => d.dayNumber)).toEqual(en.map((d) => d.dayNumber)); // all 31 days
    for (const d of fr) {
      const e = en.find((x) => x.dayNumber === d.dayNumber)!;
      expect(d.date).toEqual(e.date);
      expect(d.answers.map((a) => a.correct)).toEqual(e.answers.map((a) => a.correct));
      expect(d.body).not.toMatch(/The God Nation Digital Home/);
    }
  });

  it('shows French readers the French day (also a day already posted), with a French date line, and English readers the English', async () => {
    const reader = await member('Lectrice Française');
    await member('Central Poster', { admin: true });
    await loadShippedBooks();
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    await loadShippedBooks(); // a later start-up: the French also reaches the posted day
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    expect(day1.hookTitleFr).toBe('Vous avez été créé pour régner, et la porte est ouverte');
    const fr = await readingForMember(reader.person.id, day1.id, 'fr');
    expect(fr).toMatchObject({ hookTitle: day1.hookTitleFr, dateLine: 'Jour 1 | Mardi 1er décembre 2026', bookTitle: 'Clinique de la Domination, décembre 2026' });
    expect(fr.questions[0].text).toMatch(/tracteur/);
    const en = await readingForMember(reader.person.id, day1.id, 'en');
    expect(en).toMatchObject({ hookTitle: day1.hookTitle, dateLine: day1.dateLine });
    expect(dateLineFor({ dayNumber: 2, date: at('2026-12-02T00:00:00Z'), dateLine: '' }, 'fr')).toBe('Jour 2 | Mercredi 2 décembre 2026');
  });
});

describe('each member sees the answer options in their own order', () => {
  it('keeps the same order for a member, differs between members, and scores the option itself, not the letter', async () => {
    const orders = new Set<string>();
    for (let i = 0; i < 12; i += 1) orders.add(optionOrder(`person-${i}`, 'reading-1', 0).join(''));
    expect(orders.size).toBeGreaterThan(1);
    expect(optionOrder('person-1', 'reading-1', 0)).toEqual(optionOrder('person-1', 'reading-1', 0));
    for (let q = 0; q < 5; q += 1) expect([...optionOrder('person-1', 'reading-1', q)].sort()).toEqual(['A', 'B', 'C']);

    await member('Central Poster', { admin: true });
    const a = await member('Order Reader A');
    await loadShippedBooks();
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    // What the member is shown is the same options, rearranged.
    const page = await readingForMember(a.person.id, day1.id, 'en', at('2026-12-01T07:00:00Z'));
    const original = (day1.questions as any[])[0].options;
    const order = optionOrder(a.person.id, day1.id, 0);
    expect(page.questions[0].options).toEqual({ A: original[order[0]], B: original[order[1]], C: original[order[2]] });
    // Tapping the letter that shows the right option is right; the attempt keeps the original letters.
    const r = await answerReading(a.person.id, day1.id, shownBy(a.person.id, day1.id, ['B', 'A', 'B', 'A', 'A']), 'en', at('2026-12-01T08:00:00Z'));
    expect(r.result).toMatchObject({ correct: 5 });
    const attempt = await prisma.dailyReadingAttempt.findFirstOrThrow({ where: { personId: a.person.id } });
    expect(attempt.choices).toEqual(['B', 'A', 'B', 'A', 'A']);
  });
});

describe('the reward teachers screen (central admin)', () => {
  it('lets only the central admin keep the list, name a day\'s teacher and confirm; a list teacher can be picked from the practising teachers', async () => {
    const admin = await member('Central Roster', { admin: true });
    const plain = await member('Plain Member');
    const practising = await member('Practising Teacher');
    const anyone = await member('Any Member Added');
    await prisma.teachingTeacher.create({ data: { name: 'Practising Teacher', personId: practising.person.id, dayOfWeek: 2, startMinute: 420, startTopic: 1 } });
    await loadShippedBooks();
    await prisma.settings.updateMany({ data: { tokensStartAt: at('2026-11-01T00:00:00Z') } });
    expect((await plain.get('/api/member/central-daily-records/teachers')).status).toBe(403);
    expect((await plain.post('/api/member/central-daily-records/teachers', { personId: anyone.person.id })).status).toBe(403);
    // The practising teachers are offered, but only the ones he picks become reward teachers (and any member can be added too).
    const first = await admin.get('/api/member/central-daily-records/teachers');
    expect(first.body.teachers).toEqual([]);
    expect(first.body.candidates.map((c: any) => c.personId)).toContain(practising.person.id);
    expect(first.body.candidates.map((c: any) => c.personId)).not.toContain(anyone.person.id);
    expect((await admin.post('/api/member/central-daily-records/teachers', { personId: anyone.person.id })).status).toBe(201);
    const after = await admin.post('/api/member/central-daily-records/teachers', { personId: practising.person.id });
    expect(after.body.teachers.map((t: any) => t.personId).sort()).toEqual([anyone.person.id, practising.person.id].sort());
    expect(after.body.candidates.map((c: any) => c.personId)).not.toContain(practising.person.id);
    expect((await admin.post('/api/member/central-daily-records/teachers', { personId: admin.person.id })).status).toBe(400);
    // A posted day: name, confirm, and the day's record shows who holds the reward.
    await postDueReadings(at('2026-12-01T06:20:00Z'));
    const day1 = await prisma.dailyReading.findUniqueOrThrow({ where: { date: DAY1 } });
    expect((await admin.put(`/api/member/central-daily-records/${day1.id}/teacher`, { personId: plain.person.id })).status).toBe(400);
    const named = await admin.put(`/api/member/central-daily-records/${day1.id}/teacher`, { personId: anyone.person.id });
    expect(named.body).toMatchObject({ named: { personId: anyone.person.id }, decision: null, rewardOwner: { personId: admin.person.id } });
    expect((await plain.post(`/api/member/central-daily-records/${day1.id}/teacher-decision`, { decision: 'TAUGHT' })).status).toBe(403);
    expect((await admin.post(`/api/member/central-daily-records/${day1.id}/teacher-decision`, { decision: 'MAYBE' })).status).toBe(400);
    const taught = await admin.post(`/api/member/central-daily-records/${day1.id}/teacher-decision`, { decision: 'TAUGHT' });
    expect(taught.body).toMatchObject({ decision: 'TAUGHT', rewardOwner: { personId: anyone.person.id }, rewardAmount: 200, blockClosed: false });
    const detail = await admin.get(`/api/member/central-daily-records/${day1.id}`);
    expect(detail.body.teacher).toMatchObject({ decision: 'TAUGHT', named: { name: 'Any Member Added' } });
    // Changing the named teacher after "Taught" is refused until "Did not teach".
    expect((await admin.put(`/api/member/central-daily-records/${day1.id}/teacher`, { personId: practising.person.id })).status).toBe(409);
    expect((await admin.del(`/api/member/central-daily-records/teachers/${anyone.person.id}`)).status).toBe(200);
  });
});

describe("a month whose answers are kept sealed (the repository is public)", () => {
  const seal = (key: Buffer, value: object) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
  };
  const january = path.resolve(__dirname, '../../../dominion-clinic-month-2');
  const teaching = () => fs.readFileSync(path.join(january, 'dominion_clinic_month2_days_source.md'), 'utf8');
  const stand = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, '*Answers: 1 A, 2 B, 3 C, 4 A, 5 B.*\n\n*Why: 1. One. 2. Two. 3. Three. 4. Four. 5. Five.*']));

  it('the January teachings are whole: 31 days from 1 January, five questions each, and no answer written in them', () => {
    const key = crypto.randomBytes(32);
    expect(teaching()).not.toMatch(/Answers:|Why:/);
    const days = parseBook(withSealedAnswers(teaching(), seal(key, stand), key.toString('base64'))!);
    expect(days.map((d) => d.dayNumber)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));
    expect(days[0].date.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(days[30].date.toISOString()).toBe('2027-01-31T00:00:00.000Z');
    expect(days[0].hookTitle).toBe('You Made the Same Promise Last January. What Happened?');
    expect(days[0].answers[2]).toEqual({ correct: 'C', why: 'Three.' });
    expect(BOOKS[1].answersFile).toBe('dominion-clinic-month-2/answers.enc');
  });

  it('is not loaded without the key, or with a wrong one', async () => {
    const sealed = fs.readFileSync(path.join(january, 'answers.enc'), 'utf8');
    expect(withSealedAnswers(teaching(), sealed, undefined)).toBeNull();
    expect(withSealedAnswers(teaching(), sealed, crypto.randomBytes(32).toString('base64'))).toBeNull();
    delete process.env.CLINIC_ANSWERS_KEY;
    expect(await loadShippedBooks()).toBe(31);
    expect(await prisma.dailyReading.count({ where: { bookTitle: 'Dominion Clinic, January 2027' } })).toBe(0);
  });
});

describe('each month has its own day pictures', () => {
  it('December stays where it is, January has its own folder, and all of January\'s are there', () => {
    expect(shippedPicture(new Date('2026-12-01T00:00:00Z'), 1, 'wide')).toBe('daily-images/day-1-wide.jpg');
    expect(shippedPicture(new Date('2026-12-01T00:00:00Z'), 1, 'wide', 'fr')).toBe('daily-images/day-1-wide.jpg');
    for (let day = 1; day <= 31; day++) {
      const date = new Date(Date.UTC(2027, 0, day));
      for (const kind of ['wide', 'square'] as const) {
        const file = shippedPicture(date, day, kind);
        expect(file).toBe(`daily-images/2027-01/day-${day}-${kind}.jpg`);
        expect(fs.existsSync(path.resolve(__dirname, '../../../client/public', file))).toBe(true);
        const french = shippedPicture(date, day, kind, 'fr');
        expect(french).toBe(`daily-images/2027-01/day-${day}-${kind}-fr.jpg`);
        expect(fs.existsSync(path.resolve(__dirname, '../../../client/public', french))).toBe(true);
      }
    }
  });
});

describe('January is in French too', () => {
  const january = path.resolve(__dirname, '../../../dominion-clinic-month-2');
  it('has 31 French days with the same dates and questions, no answer written in them, and both files named', () => {
    const text = fs.readFileSync(path.join(january, 'dominion_clinic_month2_days_source_fr.md'), 'utf8');
    expect(text).not.toMatch(/Answers:|Why:/);
    const stand = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [i + 1, '*Answers: 1 A, 2 B, 3 C, 4 A, 5 B.*\n\n*Why: 1. Un. 2. Deux. 3. Trois. 4. Quatre. 5. Cinq.*']));
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(JSON.stringify(stand)), c.final()]);
    const days = parseBook(withSealedAnswers(text, Buffer.concat([iv, c.getAuthTag(), body]).toString('base64'), key.toString('base64'))!);
    expect(days.map((d) => d.date.toISOString().slice(0, 10))).toEqual(Array.from({ length: 31 }, (_, i) => `2027-01-${String(i + 1).padStart(2, '0')}`));
    expect(days.every((d) => d.hookTitle && d.body && d.questions.length === 5)).toBe(true);
    expect(BOOKS[1].frFile).toBe('dominion-clinic-month-2/dominion_clinic_month2_days_source_fr.md');
    expect(BOOKS[1].frAnswersFile).toBe('dominion-clinic-month-2/answers_fr.enc');
  });
});
