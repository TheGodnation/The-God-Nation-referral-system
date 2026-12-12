import { describe, it, expect, afterEach, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import { processTrainingReminders, reminderText } from '../lib/trainingReminders';
import { progressFor, type StudentProgress } from '../lib/studentProgress';

// Every 3 days the founder's profile tells each student how far they have gone and how ready they are for the exam.
const DAY = 24 * 60 * 60 * 1000;
// 10:00 UTC = 11:00 in Cameroon: daytime.
const NOON = new Date('2026-12-05T10:00:00Z');
let n = 0;

async function founder() {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Founder ${n}`, whatsappNumber: `+2378500${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  await prisma.user.create({ data: { name: 'Founder', email: `tr-admin-${n}@test.local`, passwordHash: await bcrypt.hash('x', 4), role: 'ADMIN', personId: person.id } });
  return person;
}
async function student(name: string, over: { agreedDaysAgo?: number | null; status?: 'ACTIVE' | 'REVOKED'; lang?: 'en' | 'fr' } = {}) {
  n += 1;
  const person = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2378600${String(n).padStart(5, '0')}`, preferredLanguage: over.lang ?? 'en', profileCompletedAt: new Date() } });
  const agreedDaysAgo = over.agreedDaysAgo === undefined ? 4 : over.agreedDaysAgo;
  await prisma.trainingEnrollment.create({
    data: { personId: person.id, status: over.status ?? 'ACTIVE', activatedAt: new Date(NOON.getTime() - 10 * DAY), agreedAt: agreedDaysAgo === null ? null : new Date(NOON.getTime() - agreedDaysAgo * DAY) },
  });
  return person;
}
async function book(order: number, pages = 100) {
  const b = await prisma.libraryBook.create({ data: { kind: 'TRAINING', titleEn: `Book title ${order}`, titleFr: `Titre ${order}`, trainingOrder: order, pageCount: pages, storageKey: `library/x${order}.pdf`, byteSize: 10 } });
  const exam = await prisma.assessment.create({ data: { titleEn: `Exam ${order}`, trainingBookId: b.id, passMark: 70, status: 'PUBLISHED' } });
  return { book: b, examId: exam.id };
}
const textsTo = async (toId: string) => (await prisma.privateMessage.findMany({ where: { conversation: { OR: [{ memberPersonId: toId }, { initiatorPersonId: toId }] }, senderPersonId: { not: toId } }, orderBy: { createdAt: 'asc' } })).map((m) => m.body ?? '');

afterEach(() => vi.restoreAllMocks());

describe('The reminder text', () => {
  const base: StudentProgress = {
    personId: 'p',
    booksPassed: 2,
    totalBooks: 16,
    currentBook: { id: 'b', order: 3, titleEn: 'Kingdom Keys', titleFr: 'Clés du Royaume' },
    page: 45,
    pageCount: 90,
    percentRead: 50,
    lastReadAt: null,
    readiness: 'READING',
    lastScore: null,
    finished: false,
  };
  const url = 'https://thegodnationacademy.org/member/school';
  it('says where the student is, books passed and what to do next, in English', () => {
    const t = reminderText(base, 'Grace Mbah', false, '— The Founder', url);
    expect(t).toMatch(/Hello Grace/);
    expect(t).toContain('Book 3: Kingdom Keys — you are at page 45 of 90 (50%).');
    expect(t).toContain('Books passed: 2 of 16.');
    expect(t).toContain('Keep reading.');
    expect(t).toContain(url);
    expect(t).not.toMatch(/FCFA|pay/i);
  });
  it('tells a student who is nearly done that the exam is ready, one who failed to ask for a retake, and one who has not started to read a few pages', () => {
    expect(reminderText({ ...base, readiness: 'READY', percentRead: 95, page: 85 }, 'G', false, '—', url)).toContain('you can take its exam when you feel ready');
    expect(reminderText({ ...base, readiness: 'FAILED', lastScore: { percentage: 55, passed: false, bookOrder: 3, at: null } }, 'G', false, '—', url)).toContain('Your last exam score was 55%. Read the book again, then ask for a retake.');
    expect(reminderText({ ...base, readiness: 'NOT_STARTED', page: null, percentRead: 0 }, 'G', false, '—', url)).toMatch(/not started reading yet[\s\S]*read a few pages today/);
    expect(reminderText({ ...base, readiness: 'WAITING_NEXT', currentBook: null }, 'G', false, '—', url)).toContain('Your next book is waiting');
  });
  it('is in French for a French speaker', () => {
    const t = reminderText(base, 'Grace Mbah', true, '— Le fondateur', url);
    expect(t).toContain('Bonjour Grace');
    expect(t).toContain('Livre 3 : Clés du Royaume — vous êtes à la page 45 sur 90 (50 %).');
    expect(t).toContain('Livres réussis : 2 sur 16.');
    expect(t).toContain('Continuez à lire.');
  });
});

describe('Working out how far a student has gone', () => {
  it('finds the current book, the page, how ready they are, and the last exam score', async () => {
    const b1 = await book(1);
    const b2 = await book(2);
    const s = await student('Climber');
    await prisma.trainingBookOpen.createMany({ data: [{ personId: s.id, bookId: b1.book.id }, { personId: s.id, bookId: b2.book.id }] });
    const attempt = await prisma.attempt.create({ data: { personId: s.id, assessmentId: b1.examId, attemptNumber: 1, status: 'SUBMITTED', submittedAt: new Date(), percentage: 82, passed: true, score: 82, maxScore: 100 } });
    expect(attempt.id).toBeTruthy();
    await prisma.readingProgress.create({ data: { personId: s.id, bookId: b2.book.id, page: 95, pageCount: 100, updatedAt: new Date(NOON.getTime() - 2 * DAY) } });
    const p = (await progressFor([s.id])).get(s.id)!;
    expect(p.booksPassed).toBe(1);
    expect(p.currentBook).toMatchObject({ order: 2 });
    expect(p).toMatchObject({ page: 95, pageCount: 100, percentRead: 95, readiness: 'READY' });
    expect(p.lastScore).toMatchObject({ percentage: 82, passed: true, bookOrder: 1 });
    expect(p.lastReadAt?.toISOString()).toBe(new Date(NOON.getTime() - 2 * DAY).toISOString());
  });
});

describe('The 3-day reminder', () => {
  it('goes to a student who agreed 3 or more days ago, once, then not again for 3 days; it carries the real progress', async () => {
    const f = await founder();
    const b1 = await book(1);
    const s = await student('Reader');
    await prisma.trainingBookOpen.create({ data: { personId: s.id, bookId: b1.book.id } });
    await prisma.readingProgress.create({ data: { personId: s.id, bookId: b1.book.id, page: 50, pageCount: 100, updatedAt: NOON } });
    expect(await processTrainingReminders(NOON)).toBe(1);
    const sent = await textsTo(s.id);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('you are at page 50 of 100 (50%)');
    expect(sent[0]).toContain('Keep reading.');
    // The message comes from the founder's profile.
    const msg = await prisma.privateMessage.findFirst({ where: { body: sent[0] } });
    expect(msg?.senderPersonId).toBe(f.id);
    expect((await prisma.trainingEnrollment.findUnique({ where: { personId: s.id } }))?.lastProgressReminderAt).not.toBeNull();
    // Not again straight away, nor 2 days later; yes 3 days later.
    expect(await processTrainingReminders(NOON)).toBe(0);
    expect(await processTrainingReminders(new Date(NOON.getTime() + 2 * DAY))).toBe(0);
    expect(await processTrainingReminders(new Date(NOON.getTime() + 3 * DAY))).toBe(1);
    expect(await textsTo(s.id)).toHaveLength(2);
  });

  it('does not go to someone who agreed less than 3 days ago, a stopped training, or at night', async () => {
    await founder();
    await book(1);
    const fresh = await student('Fresh', { agreedDaysAgo: 1 });
    const stopped = await student('Stopped', { status: 'REVOKED' });
    expect(await processTrainingReminders(NOON)).toBe(0);
    for (const p of [fresh, stopped]) expect(await textsTo(p.id)).toHaveLength(0);
    // At night in Cameroon (23:00 UTC = 00:00 there) nothing goes even to a due student.
    const due = await student('Due');
    expect(await processTrainingReminders(new Date('2026-12-05T23:00:00Z'))).toBe(0);
    expect(await textsTo(due.id)).toHaveLength(0);
  });

  it('goes to older students too (who never went through "Begin"), counted from when their training started', async () => {
    await founder();
    await book(1);
    const older = await student('Older', { agreedDaysAgo: null }); // training started 10 days ago
    const newOlder = await student('New Older', { agreedDaysAgo: null });
    await prisma.trainingEnrollment.update({ where: { personId: newOlder.id }, data: { activatedAt: new Date(NOON.getTime() - 1 * DAY) } });
    expect(await processTrainingReminders(NOON)).toBe(1);
    expect(await textsTo(older.id)).toHaveLength(1);
    expect(await textsTo(newOlder.id)).toHaveLength(0);
  });

  it('writes in French to a French speaker and stops for someone who has passed every book', async () => {
    await founder();
    const b1 = await book(1);
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', trainingBooksTotal: 1 }, update: { trainingBooksTotal: 1 } });
    try {
      const fr = await student('Francophone', { lang: 'fr' });
      await prisma.trainingBookOpen.create({ data: { personId: fr.id, bookId: b1.book.id } });
      const done = await student('Finished');
      await prisma.trainingBookOpen.create({ data: { personId: done.id, bookId: b1.book.id } });
      await prisma.attempt.create({ data: { personId: done.id, assessmentId: b1.examId, attemptNumber: 1, status: 'SUBMITTED', submittedAt: new Date(), percentage: 90, passed: true, score: 90, maxScore: 100 } });
      expect(await processTrainingReminders(NOON)).toBe(1);
      expect((await textsTo(fr.id))[0]).toContain('Bonjour');
      expect(await textsTo(done.id)).toHaveLength(0);
    } finally {
      await prisma.settings.update({ where: { id: 'singleton' }, data: { trainingBooksTotal: 16 } });
    }
  });
});

describe('Withdrawn (the founder, 12 December 2026)', () => {
  it('the 3-day message is switched off for everyone', async () => {
    const mod = await import('../lib/trainingReminders');
    expect(mod.TRAINING_REMINDERS_ENABLED).toBe(false);
  });

  it('removes every "how your studies are going" message already sent from the founder, in English and French, and nothing else', async () => {
    const f = await founder();
    const a = await student('Anna');
    const b = await student('Bruno', { lang: 'fr' });
    await book(1);
    await processTrainingReminders(new Date(NOON.getTime() + 5 * DAY));
    const { sendPrivateNotice } = await import('../lib/privateNotice');
    await sendPrivateNotice(f.id, a.id, 'Welcome to the Leadership Academy 🙏 keep this one');
    expect((await textsTo(a.id)).some((t) => t.includes('Here is how your studies are going.'))).toBe(true);
    expect((await textsTo(b.id)).some((t) => t.includes('Voici où en sont vos études.'))).toBe(true);
    // The withdrawal migration, run again here (it is idempotent).
    const fs = await import('fs');
    const path = await import('path');
    const sql = fs.readFileSync(path.join(__dirname, '../../prisma/migrations/20270318090000_withdraw_study_reminders/migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(sql.split('\n').filter((l) => !l.startsWith('--')).join('\n'));
    expect(await textsTo(a.id)).toEqual(['Welcome to the Leadership Academy 🙏 keep this one']);
    expect(await textsTo(b.id)).toEqual([]);
  });
});
