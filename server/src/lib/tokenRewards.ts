import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { tokensStartAt } from './tokens';
import { createShares, backfillShares } from './tokenShares';
import { isSealed } from './tokenSeal';
import { referrerOf } from './referralEarnings';
import { catchAllPersonId } from './catchAll';
import { isCentralAdminPerson } from './centralAdmin';
import { pushToPersonsLocalized } from './pushLocalized';
import { BOOK_REWARD, blockAt, capToBlock, fixedRewardAt, GATHERING_REWARD, INVITE_REWARD, NEW_REWARDS_FROM, rewardPerAnswer, round6 } from './tokenProtocol';

// The King's Token rewards decided by the central admin on 6 December 2026 (generous for the first generation):
//   - 10 per correct answer of a daily teaching in the first 72 hours, 5 after; 5 per correct answer of a Dominion Clinic exam;
//   - the day's teacher 200 (with their own answers that day), present at a Headquarters gathering 200;
//   - the inviter 400 when someone they invited takes part for the first time (answers a daily teaching, or is present at a
//     gathering): only from 6 December, never for a registration alone, so empty or fake accounts earn nothing;
//   - a Leadership Academy student 500 for each book paid for (payment confirmed) and finished (its exam passed).
// Every reward halves every 4 years, belongs to the block of its day, never passes the block's limit, and gets the usual shares.
// The days and exams already rewarded before 6 December are raised once to the new amounts, in their own block, while that
// block is still open (sealed blocks are never touched).

/** The block a reward belongs to: its own day's, or today's when that one is already sealed. */
async function blockFor(at: Date, now: Date): Promise<number | null> {
  const block = blockAt(at);
  return (await isSealed(prisma, block)) ? blockAt(now) : block;
}

/** Raises the daily teaching answers, exam answers and gathering rewards given before 6 December to the new amounts (open blocks only). */
export async function raisePastRewards(): Promise<number> {
  const rows = await prisma.tokenEntry.findMany({
    where: { kind: 'EARNED', personId: { not: null }, reason: { in: ['DAILY_READING', 'CLINIC_EXAM', 'GATHERING_PRESENCE'] } },
    select: { id: true, reason: true, amount: true, blockNumber: true, correctAnswers: true, dailyAttemptId: true },
  });
  const attempts = await prisma.dailyReadingAttempt.findMany({ where: { id: { in: rows.flatMap((r) => (r.dailyAttemptId ? [r.dailyAttemptId] : [])) } }, select: { id: true, doubled: true } });
  const doubled = new Map(attempts.map((a) => [a.id, a.doubled]));
  let raised = 0;
  for (const r of rows) {
    const block = r.blockNumber;
    let rate: number | null = null;
    let wanted: number;
    if (r.reason === 'GATHERING_PRESENCE') wanted = fixedRewardAt(GATHERING_REWARD, block);
    else {
      rate = r.reason === 'CLINIC_EXAM' ? rewardPerAnswer('EXAM', block) : rewardPerAnswer(doubled.get(r.dailyAttemptId ?? '') ? 'DAILY_EARLY' : 'DAILY_NORMAL', block);
      wanted = round6((r.correctAnswers ?? 0) * rate);
    }
    const have = r.amount.toNumber();
    if (wanted - have <= 0.0000005) continue;
    if (await isSealed(prisma, block)) continue;
    const done = await prisma.$transaction(async (tx) => {
      const more = await capToBlock(tx, block, round6(wanted - have));
      if (more <= 0) return false;
      const amount = round6(have + more);
      await tx.tokenEntry.update({ where: { id: r.id }, data: { amount: new Prisma.Decimal(amount), ...(rate !== null ? { ratePerAnswer: new Prisma.Decimal(rate) } : {}) } });
      if (r.dailyAttemptId) await tx.dailyReadingAttempt.update({ where: { id: r.dailyAttemptId }, data: { tokens: new Prisma.Decimal(amount) } });
      return true;
    });
    if (done) raised += 1;
  }
  if (raised > 0) {
    await backfillShares();
    console.log('[tokens] earlier rewards raised to the amounts of 6 December 2026', { raised });
  }
  return raised;
}

/** Gives one reward entry (with its shares) in a block, once (the unique key decides). Returns the tokens given. */
async function give(data: { personId: string; reason: 'INVITE_REWARD' | 'LEADERSHIP_BOOK'; base: number; at: Date; now: Date; key: { invitedPersonId: string } | { leadershipBookKey: string } }): Promise<number> {
  const started = await tokensStartAt();
  if (!started || started.getTime() > data.now.getTime()) return 0;
  const block = await blockFor(data.at, data.now);
  try {
    return await prisma.$transaction(async (tx) => {
      const exists = await tx.tokenEntry.findFirst({ where: data.key, select: { id: true } });
      if (exists) return 0;
      const tokens = await capToBlock(tx, block, round6(fixedRewardAt(data.base, block)));
      if (tokens <= 0) return 0;
      const createdAt = blockAt(data.at) === block ? data.at : data.now;
      const entry = await tx.tokenEntry.create({ data: { personId: data.personId, kind: 'EARNED', reason: data.reason, amount: new Prisma.Decimal(tokens), blockNumber: block, createdAt, ...data.key } });
      await createShares(tx, { id: entry.id, amount: tokens, createdAt, blockNumber: block });
      return tokens;
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return 0;
    throw err;
  }
}

/** When each person first took part (a daily teaching answered, or present at a gathering), for these people. */
async function firstParticipation(personIds: string[]): Promise<Map<string, Date>> {
  const [answers, presences] = await Promise.all([
    prisma.dailyReadingAttempt.groupBy({ by: ['personId'], where: { personId: { in: personIds } }, _min: { createdAt: true } }),
    prisma.gatheringPresence.groupBy({ by: ['personId'], where: { personId: { in: personIds }, startAt: { not: null } }, _min: { startAt: true } }),
  ]);
  const first = new Map<string, Date>();
  for (const a of answers) if (a._min.createdAt) first.set(a.personId, a._min.createdAt);
  for (const p of presences) {
    const at = p._min.startAt;
    if (at && (!first.has(p.personId) || at < first.get(p.personId)!)) first.set(p.personId, at);
  }
  return first;
}

/** The inviter's 400 for each invited person who took part for the first time from 6 December. */
export async function awardInviteRewards(now = new Date()): Promise<number> {
  const [answered, present] = await Promise.all([
    prisma.dailyReadingAttempt.findMany({ where: { createdAt: { gte: NEW_REWARDS_FROM } }, select: { personId: true }, distinct: ['personId'] }),
    prisma.gatheringPresence.findMany({ where: { startAt: { gte: NEW_REWARDS_FROM } }, select: { personId: true }, distinct: ['personId'] }),
  ]);
  const people = [...new Set([...answered, ...present].map((r) => r.personId))];
  if (people.length === 0) return 0;
  const rewarded = new Set((await prisma.tokenEntry.findMany({ where: { invitedPersonId: { in: people } }, select: { invitedPersonId: true } })).map((r) => r.invitedPersonId));
  const waiting = people.filter((p) => !rewarded.has(p));
  if (waiting.length === 0) return 0;
  const first = await firstParticipation(waiting);
  const catchAll = await catchAllPersonId();
  let given = 0;
  for (const personId of waiting) {
    const at = first.get(personId);
    // Only a first participation from 6 December: someone who already took part before brings no invite reward.
    if (!at || at < NEW_REWARDS_FROM) continue;
    const inviter = await referrerOf(personId);
    if (!inviter || inviter === personId || inviter === catchAll || (await isCentralAdminPerson(inviter))) continue;
    const tokens = await give({ personId: inviter, reason: 'INVITE_REWARD', base: INVITE_REWARD, at, now, key: { invitedPersonId: personId } });
    if (tokens > 0) {
      given += 1;
      const name = (await prisma.person.findUnique({ where: { id: personId }, select: { name: true } }))?.name ?? '';
      void pushToPersonsLocalized([inviter], (french) =>
        french
          ? { title: '👑 Merci de l\'avoir invité(e)', body: `${tokenText(tokens)} King's Tokens : ${name} a participé pour la première fois.`, url: '/member/tokens', tag: `invite-reward-${personId}` }
          : { title: '👑 Thank you for inviting', body: `${tokenText(tokens)} King's Tokens: ${name} took part for the first time.`, url: '/member/tokens', tag: `invite-reward-${personId}` },
      );
    }
  }
  return given;
}

const tokenText = (n: number) => (Number.isInteger(n) ? String(n) : String(round6(n)));

/** Every book a student has both paid for (confirmed) and finished (exam passed), with when the second of the two happened. */
async function paidAndFinished(personIds?: string[]): Promise<{ personId: string; bookNumber: number; at: Date }[]> {
  const passes = await prisma.attempt.findMany({
    where: { status: 'SUBMITTED', passed: true, ...(personIds ? { personId: { in: personIds } } : {}), assessment: { trainingBook: { is: { kind: 'TRAINING', trainingOrder: { not: null } } } } },
    select: { personId: true, submittedAt: true, assessment: { select: { trainingBook: { select: { trainingOrder: true } } } } },
  });
  if (passes.length === 0) return [];
  const payments = await prisma.bookPayment.findMany({
    where: { status: 'CONFIRMED', personId: { in: [...new Set(passes.map((p) => p.personId))] }, bookNumber: { not: null } },
    select: { personId: true, bookNumber: true, decidedAt: true, createdAt: true },
  });
  const paidAt = new Map<string, Date>();
  for (const p of payments) {
    const key = `${p.personId}:${p.bookNumber}`;
    const at = p.decidedAt ?? p.createdAt;
    if (!paidAt.has(key) || at < paidAt.get(key)!) paidAt.set(key, at);
  }
  const out = new Map<string, { personId: string; bookNumber: number; at: Date }>();
  for (const p of passes) {
    const bookNumber = p.assessment.trainingBook?.trainingOrder;
    if (!bookNumber || !p.submittedAt) continue;
    const key = `${p.personId}:${bookNumber}`;
    const paid = paidAt.get(key);
    if (!paid) continue;
    const at = paid > p.submittedAt ? paid : p.submittedAt;
    if (!out.has(key) || at < out.get(key)!.at) out.set(key, { personId: p.personId, bookNumber, at });
  }
  return [...out.values()];
}

/** A student's 500 for one book paid for and finished. Returns the tokens given (0 when already given or not allowed). */
export async function awardBook(personId: string, bookNumber: number, at: Date, now = new Date()): Promise<number> {
  const tokens = await give({ personId, reason: 'LEADERSHIP_BOOK', base: BOOK_REWARD, at, now, key: { leadershipBookKey: `${personId}:${bookNumber}` } });
  if (tokens > 0) {
    void pushToPersonsLocalized([personId], (french) =>
      french
        ? { title: '👑 Livre terminé', body: `${tokenText(tokens)} King's Tokens pour le livre ${bookNumber} de l'Académie de leadership. Continuez !`, url: '/member/tokens', tag: `book-reward-${bookNumber}` }
        : { title: '👑 Book finished', body: `${tokenText(tokens)} King's Tokens for book ${bookNumber} of the Leadership Academy. Keep going!`, url: '/member/tokens', tag: `book-reward-${bookNumber}` },
    );
  }
  return tokens;
}

/**
 * The 500 for each book paid for and finished from 6 December (the payment and the passed exam both there, the later of the two
 * on or after that day). The books finished before are given from the central admin's own record (see awardPastBooks).
 */
export async function awardBookRewards(now = new Date()): Promise<number> {
  const due = (await paidAndFinished()).filter((b) => b.at >= NEW_REWARDS_FROM);
  if (due.length === 0) return 0;
  const given = new Set((await prisma.tokenEntry.findMany({ where: { leadershipBookKey: { in: due.map((b) => `${b.personId}:${b.bookNumber}`) } }, select: { leadershipBookKey: true } })).map((r) => r.leadershipBookKey));
  let count = 0;
  for (const b of due) {
    if (given.has(`${b.personId}:${b.bookNumber}`)) continue;
    if ((await awardBook(b.personId, b.bookNumber, b.at, now)) > 0) count += 1;
  }
  return count;
}

/**
 * The books finished before 6 December, from the central admin's record: each listed book is given only when the app also has
 * its confirmed payment and its passed exam (paid and finished), in today's block.
 */
export async function awardPastBooks(list: { personId: string; bookNumber: number }[], now = new Date()) {
  const people = [...new Set(list.map((l) => l.personId))];
  const known = new Map((await paidAndFinished(people)).map((b) => [`${b.personId}:${b.bookNumber}`, b]));
  const results: { personId: string; bookNumber: number; tokens: number; reason: 'GIVEN' | 'ALREADY' | 'NOT_PAID_OR_NOT_FINISHED' }[] = [];
  for (const l of list) {
    const key = `${l.personId}:${l.bookNumber}`;
    if (!known.has(key)) {
      results.push({ ...l, tokens: 0, reason: 'NOT_PAID_OR_NOT_FINISHED' });
      continue;
    }
    const tokens = await awardBook(l.personId, l.bookNumber, now, now);
    results.push({ ...l, tokens, reason: tokens > 0 ? 'GIVEN' : 'ALREADY' });
  }
  return results;
}

/** The books paid for and finished before 6 December, for the central admin to confirm from his record (given or not yet). */
export async function pastBooksToConfirm() {
  const past = (await paidAndFinished()).filter((b) => b.at < NEW_REWARDS_FROM);
  if (past.length === 0) return [];
  const [people, given] = await Promise.all([
    prisma.person.findMany({ where: { id: { in: [...new Set(past.map((b) => b.personId))] } }, select: { id: true, name: true } }),
    prisma.tokenEntry.findMany({ where: { leadershipBookKey: { in: past.map((b) => `${b.personId}:${b.bookNumber}`) } }, select: { leadershipBookKey: true } }),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const done = new Set(given.map((g) => g.leadershipBookKey));
  return past
    .map((b) => ({ personId: b.personId, name: names.get(b.personId) ?? '', bookNumber: b.bookNumber, finishedAt: b.at.toISOString(), given: done.has(`${b.personId}:${b.bookNumber}`) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.bookNumber - b.bookNumber);
}

/** Every 2 minutes: the invite and book rewards that are due. Never overlaps, never throws. */
export function startTokenRewardLoop(): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await awardInviteRewards();
      await awardBookRewards();
    } catch (err) {
      console.error('[tokens] reward tick failed', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 30_000).unref();
  setInterval(() => void tick(), 2 * 60_000).unref();
}
