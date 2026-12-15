import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import {
  bookOpenedText,
  bookPassedText,
  cameroonDayStart,
  nudgeText,
  processStudentNudges,
  sendBookOpenedMessage,
  sendBookPassedMessage,
  sendEncouragement,
  setWalkMessages,
  walkMessagesOn,
  walkToday,
} from '../lib/studentWalk';

// "Walking with each student": the founder's milestone messages, the gentle 7-day nudge, and his page of the day.
const DAY = 24 * 60 * 60 * 1000;
const NOON = new Date('2026-12-15T10:00:00Z'); // 11:00 in Cameroon
let n = 0;

async function founder() {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Founder ${n}`, whatsappNumber: `+2378700${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.user.create({ data: { name: 'Founder', email: `wk-admin-${n}@test.local`, passwordHash: await bcrypt.hash('x', 4), role: 'ADMIN', personId: person.id } });
  return person;
}
async function student(name: string, over: { agreedDaysAgo?: number | null; credited?: number; lang?: 'en' | 'fr' } = {}) {
  n += 1;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2378800${String(n).padStart(5, '0')}`, preferredLanguage: over.lang ?? 'en', profileCompletedAt: new Date() } });
  const agreedDaysAgo = over.agreedDaysAgo === undefined ? 10 : over.agreedDaysAgo;
  await prisma.trainingEnrollment.create({
    data: {
      personId: person.id,
      status: 'ACTIVE',
      booksCredited: over.credited ?? 0,
      activatedAt: new Date(NOON.getTime() - 20 * DAY),
      agreedAt: agreedDaysAgo === null ? null : new Date(NOON.getTime() - agreedDaysAgo * DAY),
    },
  });
  return person;
}
async function book(order: number) {
  let b = await prisma.libraryBook.findFirst({ where: { kind: 'TRAINING', trainingOrder: order }, include: { exam: true } });
  if (!b) {
    const made = await prisma.libraryBook.create({ data: { kind: 'TRAINING', titleEn: `Walk book ${order}`, trainingOrder: order, pageCount: 100, storageKey: `library/w${order}.pdf`, byteSize: 10 } });
    await prisma.assessment.create({ data: { titleEn: `Walk exam ${order}`, trainingBookId: made.id, passMark: 70, status: 'PUBLISHED' } });
    b = await prisma.libraryBook.findFirstOrThrow({ where: { id: made.id }, include: { exam: true } });
  }
  return { book: b, examId: b.exam!.id };
}
const attempt = (personId: string, assessmentId: string, passed: boolean, when = new Date(), number = 1) =>
  prisma.attempt.create({ data: { personId, assessmentId, attemptNumber: number, status: 'SUBMITTED', submittedAt: when, percentage: passed ? 85 : 40, passed, score: passed ? 85 : 40, maxScore: 100 } });
const textsTo = async (toId: string) => (await prisma.privateMessage.findMany({ where: { conversation: { OR: [{ memberPersonId: toId }, { initiatorPersonId: toId }] }, senderPersonId: { not: toId } }, orderBy: { createdAt: 'asc' } })).map((m) => m.body ?? '');

beforeEach(async () => {
  await setWalkMessages(true);
});
afterEach(() => vi.restoreAllMocks());

describe('the words', () => {
  const base = { french: false, name: 'Grace Mbah', signature: '— The Founder', book: 2, passed: 2, total: 16 };
  it('Book N completed, with how many are done, and nothing about payment', () => {
    const t = bookPassedText(base);
    expect(t).toContain('✅ Book 2 completed');
    expect(t).toContain('Well done, Grace! You passed Book 2: 2 of 16.');
    expect(t).not.toMatch(/FCFA|pay/i);
  });
  it('halfway, and the last book with the invitation to the team', () => {
    expect(bookPassedText({ ...base, passed: 8 })).toContain('You are halfway.');
    const all = bookPassedText({ ...base, book: 16, passed: 16 });
    expect(all).toContain('All 16 books are completed!');
    expect(all).toContain('invited to join THE GOD NATION team');
  });
  it('in French', () => {
    expect(bookPassedText({ ...base, french: true })).toContain('Livre 2 terminé');
    expect(bookOpenedText(true, 'Grace', 3, '—')).toContain('Le Livre 3 est ouvert');
    expect(nudgeText(true, 'Grace', 3, '—')).toContain('Comment se passe le Livre 3');
  });
});

describe('the "Book N completed" message', () => {
  it('goes to the student on the first pass only, from the founder, and counts the books passed', async () => {
    await founder();
    const b1 = await book(1);
    await book(2);
    const s = await student('Passer');
    const first = await attempt(s.id, b1.examId, true);
    expect(await sendBookPassedMessage(s.id, b1.examId, first.id, true)).toBe(true);
    const [msg] = (await textsTo(s.id)).slice(-1);
    expect(msg).toContain('Book 1 completed');
    expect(msg).toMatch(/1 of \d+/);
    // Another pass of the same exam says nothing again; a fail says nothing.
    const second = await attempt(s.id, b1.examId, true, new Date(), 2);
    expect(await sendBookPassedMessage(s.id, b1.examId, second.id, true)).toBe(false);
    expect(await sendBookPassedMessage(s.id, b1.examId, second.id, false)).toBe(false);
  });

  it('says nothing for an exam that is not a leadership book, and nothing when the founder switched the messages off', async () => {
    await founder();
    const b1 = await book(1);
    const s = await student('Quiet');
    const a = await attempt(s.id, b1.examId, true);
    await setWalkMessages(false);
    expect(await walkMessagesOn()).toBe(false);
    expect(await sendBookPassedMessage(s.id, b1.examId, a.id, true)).toBe(false);
    await setWalkMessages(true);
    const other = await prisma.assessment.create({ data: { titleEn: 'Not a book exam', passMark: 50, status: 'PUBLISHED' } });
    const a2 = await attempt(s.id, other.id, true);
    expect(await sendBookPassedMessage(s.id, other.id, a2.id, true)).toBe(false);
  });
});

describe('"Book N is now open"', () => {
  it('goes out when the book before was passed in the last 14 days; not for Book 1, not when it was passed long ago', async () => {
    await founder();
    const b1 = await book(1);
    await book(2);
    const s = await student('Opener');
    expect(await sendBookOpenedMessage(s.id, 1, NOON)).toBe(false);
    expect(await sendBookOpenedMessage(s.id, 2, NOON)).toBe(false); // nothing passed yet
    await attempt(s.id, b1.examId, true, new Date(NOON.getTime() - 3 * DAY));
    expect(await sendBookOpenedMessage(s.id, 2, NOON)).toBe(true);
    expect((await textsTo(s.id)).slice(-1)[0]).toContain('Book 2 is now open');

    const old = await student('Old pass');
    await attempt(old.id, b1.examId, true, new Date(NOON.getTime() - 40 * DAY));
    expect(await sendBookOpenedMessage(old.id, 2, NOON)).toBe(false);
  });
});

describe('the gentle nudge', () => {
  it('goes once to a quiet student who began in the app, by day, and not again for 7 days', async () => {
    await founder();
    await book(1);
    const quiet = await student('Quiet one', { agreedDaysAgo: 10 });
    await processStudentNudges(NOON);
    const got = (await textsTo(quiet.id)).filter((t) => /How is/.test(t));
    expect(got).toHaveLength(1);
    expect(got[0]).toContain('I am here');
    await processStudentNudges(new Date(NOON.getTime() + 2 * DAY));
    expect((await textsTo(quiet.id)).filter((t) => /How is/.test(t))).toHaveLength(1);
    await processStudentNudges(new Date(NOON.getTime() + 8 * DAY));
    expect((await textsTo(quiet.id)).filter((t) => /How is/.test(t))).toHaveLength(2);
  });

  it('leaves out WhatsApp-credited students, people who have not agreed yet, someone who read lately, the night, and a switched-off founder', async () => {
    await founder();
    const b1 = await book(1);
    const credited = await student('Credited', { credited: 3 });
    const notAgreed = await student('Not agreed', { agreedDaysAgo: null });
    const reader = await student('Reader', { agreedDaysAgo: 10 });
    await prisma.readingProgress.create({ data: { personId: reader.id, bookId: b1.book.id, page: 20, pageCount: 100, updatedAt: new Date(NOON.getTime() - 1 * DAY) } });
    const quiet = await student('Night quiet');
    await processStudentNudges(new Date('2026-12-15T23:30:00Z')); // 00:30 in Cameroon
    await setWalkMessages(false);
    await processStudentNudges(NOON);
    expect((await textsTo(quiet.id)).filter((t) => /How is/.test(t))).toHaveLength(0);
    await setWalkMessages(true);
    await processStudentNudges(NOON);
    for (const p of [credited, notAgreed, reader]) expect((await textsTo(p.id)).filter((t) => /How is/.test(t))).toHaveLength(0);
    expect((await textsTo(quiet.id)).filter((t) => /How is/.test(t))).toHaveLength(1);
  });
});

describe("the founder's page of the day", () => {
  it('lists who passed today, who has been quiet, and sends encouragement only to those who passed', async () => {
    await founder();
    const b1 = await book(1);
    const passer = await student('Today passer');
    const other = await student('Other quiet', { agreedDaysAgo: 12 });
    await attempt(passer.id, b1.examId, true, new Date(NOON.getTime() - 1 * 60 * 60 * 1000));
    const today = await walkToday(NOON);
    expect(today.passedToday.map((p) => p.personId)).toContain(passer.id);
    expect(today.passedToday.find((p) => p.personId === passer.id)?.books).toEqual([1]);
    expect(today.quiet.map((q) => q.personId)).toContain(other.id);
    expect(today.messagesOn).toBe(true);

    // Only the person who passed is reached, even when the founder also asks for someone else.
    const sent = await sendEncouragement([passer.id, other.id], NOON);
    expect(sent).toBe(1);
    expect((await textsTo(passer.id)).slice(-1)[0]).toContain('I saw that you passed a book');
    expect((await textsTo(other.id)).filter((t) => /passed a book/.test(t))).toHaveLength(0);
  });

  it('the day starts at midnight in Cameroon', () => {
    expect(cameroonDayStart(new Date('2026-12-15T10:00:00Z')).toISOString()).toBe('2026-12-14T23:00:00.000Z');
    expect(cameroonDayStart(new Date('2026-12-15T23:30:00Z')).toISOString()).toBe('2026-12-15T23:00:00.000Z');
  });
});
