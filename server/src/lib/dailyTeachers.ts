import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { recordAudit } from './audit';
import { centralAdminPerson } from './trainingWelcome';
import { DailyReadingError, awardTeacherReward } from './dailyReadings';
import { blockOfDay, capToBlock, round6, teacherRewardAt } from './tokenProtocol';
import { isSealed } from './tokenSeal';
import { backfillShares } from './tokenShares';

// The reward teachers of the daily teaching. The Teacher's reward is the author's (the central admin's) by default. He keeps his own
// short list of reward teachers (a separate, smaller list than the teachers who practise in the weekly rota), may name one of them
// for a day, and the reward moves to that person only when he confirms "Taught" and only while the day's token block is still open.
// Nothing a member does (a voice note, for example) decides who is paid.

export type TeacherDecision = 'TAUGHT' | 'NOT_TAUGHT';

export async function dailyTeachersList() {
  const rows = await prisma.dailyTeacher.findMany({ orderBy: { addedAt: 'asc' }, select: { personId: true, addedAt: true, person: { select: { name: true } } } });
  return rows.map((r) => ({ personId: r.personId, name: r.person.name, addedAt: r.addedAt.toISOString() }));
}

/** The teachers already on the central admin's practising list (with a member account), not yet reward teachers: for "pick from my list". */
export async function practisingCandidates() {
  const [rows, have] = await Promise.all([
    prisma.teachingTeacher.findMany({ where: { personId: { not: null }, active: true }, select: { personId: true, name: true } }),
    prisma.dailyTeacher.findMany({ select: { personId: true } }),
  ]);
  const taken = new Set(have.map((h) => h.personId));
  return rows
    .filter((r): r is { personId: string; name: string } => Boolean(r.personId) && !taken.has(r.personId as string))
    .map((r) => ({ personId: r.personId, name: r.name }));
}

export async function addDailyTeacher(personId: string, byUserId: string | null) {
  const person = await prisma.person.findUnique({ where: { id: personId }, select: { id: true, erasedAt: true } });
  if (!person || person.erasedAt) throw new DailyReadingError('That person was not found.', 404, 'NOT_FOUND');
  const founder = await centralAdminPerson();
  if (founder?.id === personId) throw new DailyReadingError('You are the author: the reward is already yours by default.', 400, 'SELF');
  await prisma.dailyTeacher.upsert({ where: { personId }, create: { personId }, update: {} });
  await recordAudit({ action: 'DAILY_TEACHER_ADDED', targetType: 'Person', targetId: personId, actorId: byUserId });
}

export async function removeDailyTeacher(personId: string, byUserId: string | null) {
  await prisma.dailyTeacher.deleteMany({ where: { personId } });
  // Days still waiting for a decision no longer name this person.
  await prisma.dailyReading.updateMany({ where: { teacherPersonId: personId, teacherDecision: null }, data: { teacherPersonId: null } });
  await recordAudit({ action: 'DAILY_TEACHER_REMOVED', targetType: 'Person', targetId: personId, actorId: byUserId });
}

/** Names one reward teacher for a day (or nobody). Nothing is paid by naming. */
export async function nameDayTeacher(readingId: string, personId: string | null, byUserId: string | null) {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId }, select: { id: true, teacherDecision: true } });
  if (!reading) throw new DailyReadingError('Day not found.', 404, 'NOT_FOUND');
  if (reading.teacherDecision === 'TAUGHT') throw new DailyReadingError('This day is already confirmed. Choose "Did not teach" first to change it.', 409, 'CONFIRMED');
  if (personId) {
    const ok = await prisma.dailyTeacher.findUnique({ where: { personId }, select: { id: true } });
    if (!ok) throw new DailyReadingError('Only reward teachers can be named. Add this person to your reward teachers first.', 400, 'NOT_A_TEACHER');
  }
  await prisma.dailyReading.update({ where: { id: readingId }, data: { teacherPersonId: personId, teacherDecision: null, teacherDecidedAt: null } });
  await recordAudit({ action: 'DAILY_TEACHER_NAMED', targetType: 'DailyReading', targetId: readingId, actorId: byUserId, metadata: { personId } });
}

/**
 * "Taught": the day's reward moves from the author to the named reward teacher, once. "Did not teach": it is the author's again.
 * Only while the day's token block is still open (a sealed block is never touched).
 */
export async function decideDayTeacher(readingId: string, decision: TeacherDecision, byUserId: string | null) {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId }, select: { id: true, date: true, postedAt: true, teacherPersonId: true } });
  if (!reading) throw new DailyReadingError('Day not found.', 404, 'NOT_FOUND');
  if (!reading.postedAt) throw new DailyReadingError('This day is not posted yet.', 409, 'NOT_POSTED');
  const author = (await centralAdminPerson())?.id ?? null;
  if (!author) throw new DailyReadingError('The central admin profile was not found.', 404, 'NO_AUTHOR');
  if (decision === 'TAUGHT') {
    if (!reading.teacherPersonId) throw new DailyReadingError('Name the teacher first.', 400, 'NO_TEACHER');
    const ok = await prisma.dailyTeacher.findUnique({ where: { personId: reading.teacherPersonId }, select: { id: true } });
    if (!ok) throw new DailyReadingError('This person is no longer a reward teacher.', 400, 'NOT_A_TEACHER');
  }
  const target = decision === 'TAUGHT' ? (reading.teacherPersonId as string) : author;
  const block = blockOfDay(reading.date);
  const existing = await prisma.tokenEntry.findUnique({ where: { teacherReadingId: readingId }, select: { id: true, personId: true, amount: true } });
  if (existing && existing.personId !== target) {
    if (await isSealed(prisma, block)) throw new DailyReadingError("This day's token block is already closed, so the reward cannot move any more.", 409, 'SEALED');
    await prisma.$transaction(async (tx) => {
      // The reward changes hands; the day's answers of the new owner count inside the 25 as before. Raised if needed, never lowered.
      const answered = await tx.dailyReadingAttempt.findFirst({ where: { readingId, personId: target }, select: { tokens: true } });
      const wanted = round6(teacherRewardAt(block) - (answered ? answered.tokens.toNumber() : 0));
      const more = await capToBlock(tx, block, round6(wanted - existing.amount.toNumber()));
      await tx.tokenEntry.update({ where: { id: existing.id }, data: { personId: target, amount: new Prisma.Decimal(more > 0 ? round6(existing.amount.toNumber() + more) : existing.amount.toNumber()) } });
    });
    await backfillShares();
  }
  await prisma.dailyReading.update({ where: { id: readingId }, data: { teacherDecision: decision, teacherDecidedAt: new Date() } });
  // A day with no reward entry yet (it was never created) gets it now, for whoever it belongs to.
  if (!existing) await awardTeacherReward(readingId);
  await recordAudit({ action: decision === 'TAUGHT' ? 'DAILY_TEACHER_CONFIRMED' : 'DAILY_TEACHER_UNCONFIRMED', targetType: 'DailyReading', targetId: readingId, actorId: byUserId, metadata: { teacherPersonId: reading.teacherPersonId } });
}

/** For the day's record: who is named, what was decided, who holds the reward, and whether the block is still open. */
export async function dayTeacherView(readingId: string) {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId }, select: { id: true, date: true, teacherPersonId: true, teacherDecision: true, teacherDecidedAt: true } });
  if (!reading) return null;
  const [named, entry, sealed] = await Promise.all([
    reading.teacherPersonId ? prisma.person.findUnique({ where: { id: reading.teacherPersonId }, select: { id: true, name: true } }) : null,
    prisma.tokenEntry.findUnique({ where: { teacherReadingId: readingId }, select: { personId: true, amount: true, person: { select: { name: true } } } }),
    isSealed(prisma, blockOfDay(reading.date)),
  ]);
  return {
    named: named ? { personId: named.id, name: named.name } : null,
    decision: (reading.teacherDecision as TeacherDecision | null) ?? null,
    decidedAt: reading.teacherDecidedAt?.toISOString() ?? null,
    rewardOwner: entry?.personId ? { personId: entry.personId, name: entry.person?.name ?? '' } : null,
    rewardAmount: entry ? entry.amount.toNumber() : null,
    blockClosed: sealed,
  };
}
