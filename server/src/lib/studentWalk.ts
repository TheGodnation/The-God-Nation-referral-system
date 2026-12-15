import { prisma } from './prisma';
import { startAdaptiveLoop } from './activity';
import { isCameroonDaytime } from './nudgeRules';
import { isFrench, sendPrivateNotice } from './privateNotice';
import { centralAdminPerson } from './trainingWelcome';
import { progressFor } from './studentProgress';

// "Walking with each student" (decided by the founder on 15 December 2026). From his own profile, in the student's private chat:
//  - a short message when a book is passed ("Well done, Book 2 completed, 2 of 16"), halfway, and when every book is done (with the
//    invitation to join the team);
//  - a short message when the next book opens;
//  - a gentle nudge when a student who began in the app has been quiet for 7 days;
//  - for him, one page of the day (who started, who passed, who is quiet) and, with his approval, a word of encouragement to those who
//    passed.
// All of it is switched ON, and he can switch the messages OFF (Settings.content.walkMessagesOff). Nothing here ever mentions payment
// in the milestone messages: the Google Play app shows this chat too and must not steer anyone to a payment.

const DAY = 24 * 60 * 60 * 1000;
export const QUIET_DAYS = 7;
const PER_TICK = 30;
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** Whether the founder's automatic messages (milestones and nudges) are on. They are, until he switches them off. */
export async function walkMessagesOn(): Promise<boolean> {
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { content: true } });
  const content = (s?.content as Record<string, unknown> | null) ?? {};
  return String(content.walkMessagesOff ?? '') !== 'true';
}

export async function setWalkMessages(on: boolean): Promise<void> {
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { content: true } });
  const content = { ...((s?.content as Record<string, unknown> | null) ?? {}) };
  if (on) delete content.walkMessagesOff;
  else content.walkMessagesOff = 'true';
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', content: content as never }, update: { content: content as never } });
}

export interface MilestoneInput {
  french: boolean;
  name: string;
  signature: string;
  book: number;
  passed: number;
  total: number;
}

/** "Book N completed" for a passed exam. Pure: the same words in a test and in the app. */
export function bookPassedText(i: MilestoneInput): string {
  const first = firstName(i.name);
  const all = i.total > 0 && i.passed >= i.total;
  const half = !all && i.total > 1 && i.passed === Math.ceil(i.total / 2);
  if (i.french) {
    return [
      all ? `🎓 Les ${i.total} livres sont terminés !` : `✅ Livre ${i.book} terminé`,
      all
        ? `Félicitations, ${first} ! Vous avez réussi tous les livres. Vous serez invité(e) à rejoindre l’équipe THE GOD NATION, pour faire avancer l’Évangile par le multimédia. Je vous écrirai bientôt.`
        : `Bravo, ${first} ! Vous avez réussi le Livre ${i.book} : ${i.passed} sur ${i.total}.${half ? ' Vous êtes à la moitié du chemin. Continuez !' : ' Continuez ainsi, je suis avec vous.'}`,
      i.signature,
    ].join('\n');
  }
  return [
    all ? `🎓 All ${i.total} books are completed!` : `✅ Book ${i.book} completed`,
    all
      ? `Congratulations, ${first}! You have passed every book. You will be invited to join THE GOD NATION team, as we advance the Gospel through multimedia. I will write to you soon.`
      : `Well done, ${first}! You passed Book ${i.book}: ${i.passed} of ${i.total}.${half ? ' You are halfway. Keep going!' : ' Keep going, I am with you.'}`,
    i.signature,
  ].join('\n');
}

export function bookOpenedText(french: boolean, name: string, book: number, signature: string): string {
  const first = firstName(name);
  return french
    ? [`📖 Le Livre ${book} est ouvert`, `${first}, votre prochain livre est ouvert. Bonne lecture ! Si vous avez une question, écrivez-moi ici.`, signature].join('\n')
    : [`📖 Book ${book} is now open`, `${first}, your next book is open. Happy reading! If you have a question, write to me here.`, signature].join('\n');
}

export function nudgeText(french: boolean, name: string, book: number | null, signature: string): string {
  const first = firstName(name);
  return french
    ? `Bonjour ${first} 🙏 Comment se passe ${book ? `le Livre ${book}` : 'votre étude'} ? Je suis là si vous avez besoin de moi : écrivez-moi ici.\n${signature}`
    : `Hello ${first} 🙏 How is ${book ? `Book ${book}` : 'your study'} going? I am here if you need me: write to me here.\n${signature}`;
}

export function encouragementText(french: boolean, name: string, signature: string): string {
  const first = firstName(name);
  return french
    ? `🙏 Bravo, ${first} ! J’ai vu que vous avez réussi un livre. Continuez : je marche avec vous.\n${signature}`
    : `🙏 Well done, ${first}! I saw that you passed a book. Keep going: I am walking with you.\n${signature}`;
}

/**
 * After a submitted exam: the first time a leadership book's exam is passed (and only then), the founder's "Book N completed" message.
 * Never throws. Returns whether it was sent.
 */
export async function sendBookPassedMessage(personId: string, assessmentId: string, attemptId: string, passed: boolean): Promise<boolean> {
  try {
    if (!passed || !(await walkMessagesOn())) return false;
    const book = await prisma.libraryBook.findFirst({ where: { kind: 'TRAINING', exam: { id: assessmentId } }, select: { trainingOrder: true } });
    if (!book || book.trainingOrder === null) return false;
    const earlier = await prisma.attempt.count({ where: { personId, assessmentId, passed: true, status: 'SUBMITTED', id: { not: attemptId } } });
    if (earlier > 0) return false;
    const [from, who, progress] = await Promise.all([
      centralAdminPerson(),
      prisma.person.findUnique({ where: { id: personId }, select: { name: true, preferredLanguage: true, erasedAt: true } }),
      progressFor([personId]),
    ]);
    const p = progress.get(personId);
    if (!from || from.id === personId || !who || who.erasedAt || !p) return false;
    return await sendPrivateNotice(
      from.id,
      personId,
      bookPassedText({ french: isFrench(who.preferredLanguage), name: who.name, signature: `— ${from.name}`, book: book.trainingOrder, passed: p.booksPassed, total: p.totalBooks }),
    );
  } catch (err) {
    console.error('[walk] passed message not sent', { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

/**
 * A book just opened for the student (after the one before it was passed in the app, in the last 14 days): "Book N is now open".
 * Book 1 has its own welcome, and books opened long ago or credited from WhatsApp say nothing. Never throws.
 */
export async function sendBookOpenedMessage(personId: string, bookOrder: number, now = new Date()): Promise<boolean> {
  try {
    if (bookOrder <= 1 || !(await walkMessagesOn())) return false;
    const previous = await prisma.libraryBook.findFirst({ where: { kind: 'TRAINING', trainingOrder: bookOrder - 1 }, select: { exam: { select: { id: true } } } });
    if (!previous?.exam) return false;
    const recent = await prisma.attempt.findFirst({
      where: { personId, assessmentId: previous.exam.id, status: 'SUBMITTED', passed: true, submittedAt: { gte: new Date(now.getTime() - 14 * DAY) } },
      select: { id: true },
    });
    if (!recent) return false;
    const [from, who] = await Promise.all([centralAdminPerson(), prisma.person.findUnique({ where: { id: personId }, select: { name: true, preferredLanguage: true, erasedAt: true } })]);
    if (!from || from.id === personId || !who || who.erasedAt) return false;
    return await sendPrivateNotice(from.id, personId, bookOpenedText(isFrench(who.preferredLanguage), who.name, bookOrder, `— ${from.name}`));
  } catch (err) {
    console.error('[walk] opened message not sent', { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

/** Start of today in Cameroon (UTC+1), as a UTC instant. */
export function cameroonDayStart(now = new Date()): Date {
  const shifted = now.getTime() + 60 * 60 * 1000;
  return new Date(Math.floor(shifted / DAY) * DAY - 60 * 60 * 1000);
}

export interface WalkToday {
  messagesOn: boolean;
  started: number;
  passedToday: { personId: string; name: string; books: number[] }[];
  waitingNext: number;
  quiet: { personId: string; name: string; book: number | null; days: number | null }[];
}

/** The founder's page of the day: who started today, who passed a book, who waits for the next one, who has been quiet. */
export async function walkToday(now = new Date()): Promise<WalkToday> {
  const since = cameroonDayStart(now);
  const quietBefore = new Date(now.getTime() - QUIET_DAYS * DAY);
  const [started, passes, active] = await Promise.all([
    prisma.trainingEnrollment.count({ where: { status: 'ACTIVE', activatedAt: { gte: since } } }),
    prisma.attempt.findMany({
      where: { status: 'SUBMITTED', passed: true, submittedAt: { gte: since }, assessment: { trainingBook: { isNot: null } }, person: { erasedAt: null } },
      select: { personId: true, person: { select: { name: true } }, assessment: { select: { trainingBook: { select: { trainingOrder: true } } } } },
    }),
    prisma.trainingEnrollment.findMany({
      where: { status: 'ACTIVE', person: { erasedAt: null } },
      select: { personId: true, agreedAt: true, activatedAt: true, person: { select: { name: true } } },
      take: 3000,
    }),
  ]);
  const byPerson = new Map<string, { personId: string; name: string; books: number[] }>();
  for (const p of passes) {
    const e = byPerson.get(p.personId) ?? { personId: p.personId, name: p.person.name, books: [] };
    const order = p.assessment.trainingBook?.trainingOrder;
    if (order && !e.books.includes(order)) e.books.push(order);
    byPerson.set(p.personId, e);
  }
  const progress = await progressFor(active.map((a) => a.personId));
  let waitingNext = 0;
  const quiet: WalkToday['quiet'] = [];
  for (const a of active) {
    const p = progress.get(a.personId);
    if (!p || p.finished) continue;
    if (p.readiness === 'WAITING_NEXT') waitingNext += 1;
    const lastActive = [p.lastReadAt, p.lastScore?.at ?? null, a.activatedAt].filter((d): d is Date => Boolean(d)).sort((x, y) => y.getTime() - x.getTime())[0];
    if (lastActive && lastActive < quietBefore) {
      quiet.push({ personId: a.personId, name: a.person.name, book: p.currentBook?.order ?? null, days: Math.floor((now.getTime() - lastActive.getTime()) / DAY) });
    }
  }
  quiet.sort((x, y) => (y.days ?? 0) - (x.days ?? 0));
  return { messagesOn: await walkMessagesOn(), started, passedToday: [...byPerson.values()], waitingNext, quiet: quiet.slice(0, 40) };
}

/** The founder's word of encouragement to the people he chose (only those who passed a book today). Returns how many it reached. */
export async function sendEncouragement(personIds: string[], now = new Date()): Promise<number> {
  const from = await centralAdminPerson();
  if (!from) return 0;
  const today = await walkToday(now);
  const allowed = new Map(today.passedToday.map((p) => [p.personId, p]));
  const chosen = personIds.filter((id) => allowed.has(id) && id !== from.id);
  if (chosen.length === 0) return 0;
  const people = await prisma.person.findMany({ where: { id: { in: chosen } }, select: { id: true, name: true, preferredLanguage: true } });
  let sent = 0;
  for (const p of people) {
    if (await sendPrivateNotice(from.id, p.id, encouragementText(isFrench(p.preferredLanguage), p.name, `— ${from.name}`))) sent += 1;
  }
  return sent;
}

/**
 * The gentle nudge: a student who began in the app (said "Yes, I agree"), is still on a book, and has been quiet for 7 days gets one
 * kind message, at most once every 7 days, by day in Cameroon. Students credited from WhatsApp, and anyone who finished, get nothing
 * (the old 3-day reminder confused them). Returns how many went out.
 */
export async function processStudentNudges(now = new Date()): Promise<number> {
  if (!isCameroonDaytime(now) || !(await walkMessagesOn())) return 0;
  const founder = await centralAdminPerson();
  if (!founder) return 0;
  const cutoff = new Date(now.getTime() - QUIET_DAYS * DAY);
  const due = await prisma.trainingEnrollment.findMany({
    where: {
      status: 'ACTIVE',
      agreedAt: { not: null, lte: cutoff },
      booksCredited: 0,
      OR: [{ lastProgressReminderAt: null }, { lastProgressReminderAt: { lte: cutoff } }],
      person: { erasedAt: null, isTestData: false },
      personId: { not: founder.id },
    },
    orderBy: { lastProgressReminderAt: { sort: 'asc', nulls: 'first' } },
    take: PER_TICK,
    select: { personId: true, activatedAt: true, person: { select: { name: true, preferredLanguage: true } } },
  });
  if (due.length === 0) return 0;
  const progress = await progressFor(due.map((d) => d.personId));
  let sent = 0;
  for (const d of due) {
    const p = progress.get(d.personId);
    if (!p || p.finished) continue;
    const lastActive = [p.lastReadAt, p.lastScore?.at ?? null, d.activatedAt].filter((x): x is Date => Boolean(x)).sort((a, b) => b.getTime() - a.getTime())[0];
    if (lastActive && lastActive > cutoff) continue;
    if (await sendPrivateNotice(founder.id, d.personId, nudgeText(isFrench(d.person.preferredLanguage), d.person.name, p.currentBook?.order ?? null, `— ${founder.name}`))) {
      await prisma.trainingEnrollment.update({ where: { personId: d.personId }, data: { lastProgressReminderAt: now } });
      sent += 1;
    }
  }
  return sent;
}

export function startStudentNudgeLoop(): void {
  startAdaptiveLoop(() => processStudentNudges(), (err) => console.error('[walk] nudge tick failed', { error: err instanceof Error ? err.message : String(err) }));
}
