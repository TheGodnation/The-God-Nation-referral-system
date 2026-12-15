import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { tokensStartAt } from './tokens';
import { createShares, backfillShares } from './tokenShares';
import { isSealed } from './tokenSeal';
import { referrerOf } from './referralEarnings';
import { catchAllPersonId } from './catchAll';
import { isCentralAdminPerson } from './centralAdmin';
import { pushToPersonsLocalized } from './pushLocalized';
import { BOOK_REWARD, blockAt, capToBlock, fixedRewardAt, GATHERING_REWARD, INVITE_REWARD, INVITES_PER_MONTH, NEW_REWARDS_FROM, rewardPerAnswer, round6, STAY_DAILY_ANSWERS } from './tokenProtocol';

// The King's Token rewards decided by the central admin on 6 December 2026 (generous for the first generation):
//   - 10 per correct answer of a daily teaching in the first 72 hours, 5 after; 5 per correct answer of a Dominion Clinic exam;
//   - the day's teacher 200 (with their own answers that day), present at a Headquarters gathering 200;
//   - the inviter 200 when someone they invited takes part for the first time (answers a daily teaching, or is present at a
//     gathering), and 200 more when they stay (pay a first book, or answer 10 daily teachings): only from 6 December, never for
//     a registration alone, at most 10 invited people a month per inviter;
//   - a Leadership Academy student 200 for each book paid for (payment confirmed) and finished (its exam passed).
// When a day's rewards pass its limit, the limit is shared out fairly among the activities (lib/tokenSharing.ts).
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
  raised += await lowerToNewAmounts();
  if (raised > 0) {
    await backfillShares();
    console.log('[tokens] earlier rewards raised to the amounts of 6 December 2026', { raised });
  }
  return raised;
}

/**
 * The correction of 6 December 2026: an invite's first half and a Leadership book are 200 (they were 400 and 500 for a few hours).
 * Rewards given at the earlier amounts are lowered while their block is open; their shares follow (backfillShares).
 */
async function lowerToNewAmounts(): Promise<number> {
  const rows = await prisma.tokenEntry.findMany({
    where: { kind: 'EARNED', personId: { not: null }, OR: [{ reason: 'LEADERSHIP_BOOK' }, { reason: 'INVITE_REWARD', invitedPersonId: { not: null } }] },
    select: { id: true, reason: true, amount: true, blockNumber: true },
  });
  let lowered = 0;
  for (const r of rows) {
    const wanted = fixedRewardAt(r.reason === 'LEADERSHIP_BOOK' ? BOOK_REWARD : INVITE_REWARD, r.blockNumber);
    if (r.amount.toNumber() - wanted <= 0.0000005) continue;
    if (await isSealed(prisma, r.blockNumber)) continue;
    await prisma.tokenEntry.update({ where: { id: r.id }, data: { amount: new Prisma.Decimal(wanted) } });
    lowered += 1;
  }
  return lowered;
}

/** Gives one reward entry (with its shares) in a block, once (the unique key decides). Returns the tokens given. */
async function give(data: { personId: string; reason: 'INVITE_REWARD' | 'LEADERSHIP_BOOK'; base: number; at: Date; now: Date; key: { invitedPersonId: string } | { inviteStayPersonId: string } | { leadershipBookKey: string } }): Promise<number> {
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

/** The first day of the Cameroon calendar month of a moment (UTC). */
function monthStart(at: Date): Date {
  const local = new Date(at.getTime() + 60 * 60 * 1000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 60 * 60 * 1000);
}

async function nameOf(personId: string) {
  return (await prisma.person.findUnique({ where: { id: personId }, select: { name: true } }))?.name ?? '';
}

/**
 * The inviter's reward, in two halves of 200 (6 December 2026): the first when the invited person takes part for the first time
 * (from 6 December), the second when they stay (pay a first book, or answer 10 daily teachings). At most 10 invited people a
 * month bring their inviter a first half; the others wait for the next month.
 */
export async function awardInviteRewards(now = new Date()): Promise<number> {
  return (await awardInviteFirstHalves(now)) + (await awardInviteSecondHalves(now));
}

async function awardInviteFirstHalves(now: Date): Promise<number> {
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
  const month = monthStart(now);
  let given = 0;
  for (const personId of waiting) {
    const at = first.get(personId);
    // Only a first participation from 6 December: someone who already took part before brings no invite reward.
    if (!at || at < NEW_REWARDS_FROM) continue;
    const inviter = await referrerOf(personId);
    if (!inviter || inviter === personId || inviter === catchAll || (await isCentralAdminPerson(inviter))) continue;
    const thisMonth = await prisma.tokenEntry.count({ where: { personId: inviter, reason: 'INVITE_REWARD', invitedPersonId: { not: null }, createdAt: { gte: month } } });
    if (thisMonth >= INVITES_PER_MONTH) continue;
    // Counted in this month (the reward's moment is now when the participation was in an earlier month).
    const when = at < month ? now : at;
    const tokens = await give({ personId: inviter, reason: 'INVITE_REWARD', base: INVITE_REWARD, at: when, now, key: { invitedPersonId: personId } });
    if (tokens > 0) {
      given += 1;
      const name = await nameOf(personId);
      void pushToPersonsLocalized([inviter], (french) =>
        french
          ? { title: '👑 Merci de l\'avoir invité(e)', body: `${tokenText(tokens)} points King's Token : ${name} a participé pour la première fois.`, url: '/member/tokens', tag: `invite-reward-${personId}` }
          : { title: '👑 Thank you for inviting', body: `${tokenText(tokens)} King's Token points: ${name} took part for the first time.`, url: '/member/tokens', tag: `invite-reward-${personId}` },
      );
    }
  }
  return given;
}

/** When an invited person stayed: their first confirmed book payment, or their 10th daily teaching answered (the earlier). */
async function stayedAt(personId: string): Promise<Date | null> {
  const [payment, answers] = await Promise.all([
    prisma.bookPayment.findFirst({ where: { personId, status: 'CONFIRMED' }, orderBy: { createdAt: 'asc' }, select: { decidedAt: true, createdAt: true } }),
    prisma.dailyReadingAttempt.findMany({ where: { personId }, orderBy: { createdAt: 'asc' }, take: STAY_DAILY_ANSWERS, select: { createdAt: true } }),
  ]);
  const paid = payment ? payment.decidedAt ?? payment.createdAt : null;
  const tenth = answers.length >= STAY_DAILY_ANSWERS ? answers[STAY_DAILY_ANSWERS - 1].createdAt : null;
  if (paid && tenth) return paid < tenth ? paid : tenth;
  return paid ?? tenth;
}

async function awardInviteSecondHalves(now: Date): Promise<number> {
  const firsts = await prisma.tokenEntry.findMany({ where: { reason: 'INVITE_REWARD', invitedPersonId: { not: null } }, select: { personId: true, invitedPersonId: true, createdAt: true } });
  if (firsts.length === 0) return 0;
  const done = new Set((await prisma.tokenEntry.findMany({ where: { inviteStayPersonId: { in: firsts.map((f) => f.invitedPersonId!) } }, select: { inviteStayPersonId: true } })).map((r) => r.inviteStayPersonId));
  let given = 0;
  for (const f of firsts) {
    const invited = f.invitedPersonId!;
    if (done.has(invited) || !f.personId) continue;
    const at = await stayedAt(invited);
    if (!at) continue;
    const when = at < f.createdAt ? f.createdAt : at;
    const tokens = await give({ personId: f.personId, reason: 'INVITE_REWARD', base: INVITE_REWARD, at: when, now, key: { inviteStayPersonId: invited } });
    if (tokens > 0) {
      given += 1;
      const name = await nameOf(invited);
      const inviter = f.personId;
      void pushToPersonsLocalized([inviter], (french) =>
        french
          ? { title: '👑 Votre invité(e) est resté(e)', body: `${tokenText(tokens)} points King's Token : ${name} continue avec The God Nation.`, url: '/member/tokens', tag: `invite-stay-${invited}` }
          : { title: '👑 Your guest stayed', body: `${tokenText(tokens)} King's Token points: ${name} is going on with The God Nation.`, url: '/member/tokens', tag: `invite-stay-${invited}` },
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
        ? { title: '👑 Livre terminé', body: `${tokenText(tokens)} points King's Token pour le livre ${bookNumber} de l'Académie de leadership. Continuez !`, url: '/member/tokens', tag: `book-reward-${bookNumber}` }
        : { title: '👑 Book finished', body: `${tokenText(tokens)} King's Token points for book ${bookNumber} of the Leadership Academy. Keep going!`, url: '/member/tokens', tag: `book-reward-${bookNumber}` },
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

/**
 * Books done on WhatsApp before the app (recorded by the central admin with "WhatsApp credit": books finished, books paid): each book
 * that is both finished and paid for earns the student 200 King's Tokens, once. Only when the central admin asks (never by itself).
 */
async function creditedBookOrders(personIds: string[]): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  if (personIds.length === 0) return out;
  const [books, enrollments] = await Promise.all([
    prisma.libraryBook.findMany({ where: { kind: 'TRAINING', trainingOrder: { not: null } }, orderBy: { trainingOrder: 'asc' }, select: { trainingOrder: true } }),
    prisma.trainingEnrollment.findMany({ where: { personId: { in: personIds }, booksCredited: { gt: 0 }, booksPaid: { gt: 0 } }, select: { personId: true, booksCredited: true, booksPaid: true } }),
  ]);
  const orders = books.map((b) => b.trainingOrder as number);
  for (const e of enrollments) out.set(e.personId, orders.slice(0, Math.min(e.booksCredited, e.booksPaid)));
  return out;
}

/** Gives the tokens for the WhatsApp-era books of these people that have not been given yet. Returns what was given. */
export async function awardCreditedBooks(personIds: string[], now = new Date()): Promise<{ personId: string; books: number; tokens: number }[]> {
  const orders = await creditedBookOrders(personIds);
  const results: { personId: string; books: number; tokens: number }[] = [];
  for (const [personId, list] of orders) {
    let books = 0;
    let tokens = 0;
    for (const n of list) {
      const t = await awardBook(personId, n, now, now);
      if (t > 0) {
        books += 1;
        tokens += t;
      }
    }
    results.push({ personId, books, tokens });
  }
  return results;
}

/** People whose WhatsApp-era books have tokens still to give (for the central admin to approve). */
export async function creditedTokensPending(now = new Date()) {
  const rows = await prisma.trainingEnrollment.findMany({ where: { booksCredited: { gt: 0 }, booksPaid: { gt: 0 } }, select: { personId: true } });
  const orders = await creditedBookOrders(rows.map((r) => r.personId));
  const keys = [...orders].flatMap(([personId, list]) => list.map((n) => `${personId}:${n}`));
  const given = new Set((await prisma.tokenEntry.findMany({ where: { leadershipBookKey: { in: keys } }, select: { leadershipBookKey: true } })).map((g) => g.leadershipBookKey));
  const names = new Map((await prisma.person.findMany({ where: { id: { in: [...orders.keys()] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
  const each = fixedRewardAt(BOOK_REWARD, blockAt(now));
  return [...orders]
    .map(([personId, list]) => {
      const missing = list.filter((n) => !given.has(`${personId}:${n}`)).length;
      return { personId, name: names.get(personId) ?? '', books: list.length, missing, tokens: round6(missing * each) };
    })
    .filter((r) => r.missing > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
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
