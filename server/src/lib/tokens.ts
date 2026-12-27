import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { reconcileHolds, spendSettings } from './tokenSpend';
import { estimateFactors, activityOf } from './tokenSharing';
import { SEAL_AFTER_DAYS } from './tokenSeal';
import { blockAt, capToBlock, dayOfBlock, MEMBER_REASONS, minedSoFar, protocolSchedule, protocolStatus, rewardPerAnswer, round6 } from './tokenProtocol';
import { chainView, isSealed } from './tokenSeal';
import { allocations, createShares } from './tokenShares';

// ---------------------------------------------------------------------------
// King's Token — earning.
//
// Members earn tokens by answering correctly in a Dominion Clinic exam (or in the quiz of a teaching that is taught from a portion of
// the month's book: the same quiz, one portion at a time, instead of a monthly exam) and in the daily teaching. What one correct
// answer earns follows the King's Token protocol (lib/tokenProtocol.ts): blocks of one day from 1 December 2026, a halving every
// 1,461 blocks, a ceiling per block and at most 1 billion tokens ever (decided by the central admin on 2 December 2026; before that
// it was 1 per correct answer for ever, and before that 8 halving every 4 years: entries already credited stay as they are in the
// permanent ledger). With every member reward, the treasury, Faithful Keeper pool and project shares are created (49 / 16 + 5 / 30,
// see lib/tokenShares.ts). Every gain
// is an entry in the permanent ledger (TokenEntry), which is only ever added to.
//
// The start day is set once by the central admin ("Start counting"); exams taken before it earn nothing.
// ---------------------------------------------------------------------------

/** The general treasury's share: 16 for every 49 members earn (see lib/tokenShares.ts for the whole 49 / 21 / 30 split). */
export const FOUNDATION_SHARE_NUMERATOR = 16;
export const FOUNDATION_SHARE_DENOMINATOR = 49;
export const FOUNDATION_LOCK_YEARS = 4;

/** The same calendar moment `years` later (UTC); 29 February falls back to 28 February. */
export function addYears(date: Date, years: number): Date {
  const d = new Date(date.getTime());
  const month = d.getUTCMonth();
  d.setUTCFullYear(d.getUTCFullYear() + years);
  if (d.getUTCMonth() !== month) d.setUTCDate(0);
  return d;
}

/** The general treasury's 16 for every 49 a member earned. */
export function foundationShareOf(tokens: number): number {
  return round6((tokens * FOUNDATION_SHARE_NUMERATOR) / FOUNDATION_SHARE_DENOMINATOR);
}

export async function tokensStartAt(): Promise<Date | null> {
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { tokensStartAt: true } });
  return s?.tokensStartAt ?? null;
}

export type AwardResult = { awarded: false } | { awarded: true; tokens: number; foundation: number };

/**
 * Credits the tokens for one submitted Dominion Clinic exam try. Idempotent
 * and safe to call again: it credits only the member's FIRST submitted try of
 * an exam, only when it was taken on or after the start day, and never twice.
 */
export async function awardClinicTokens(attemptId: string): Promise<AwardResult> {
  const none: AwardResult = { awarded: false };
  const start = await tokensStartAt();
  if (!start) return none;

  const attempt = await prisma.attempt.findUnique({
    where: { id: attemptId },
    select: { id: true, personId: true, assessmentId: true, status: true, submittedAt: true, assessment: { select: { weekNumber: true, devotionalId: true, teaching: { select: { portionBookId: true } } } } },
  });
  if (!attempt || attempt.status !== 'SUBMITTED' || !attempt.submittedAt) return none;
  // Only a Dominion Clinic exam earns here: a monthly exam, or the quiz of a teaching taught from a portion of the book.
  const monthlyExam = attempt.assessment.weekNumber !== null && Boolean(attempt.assessment.devotionalId);
  const bookTeaching = Boolean(attempt.assessment.teaching?.portionBookId);
  if (!monthlyExam && !bookTeaching) return none;
  if (attempt.submittedAt.getTime() < start.getTime()) return none;
  // The block of the day it was taken; a try credited late, once that block is sealed, counts in today's block instead.
  let block = blockAt(attempt.submittedAt);
  if (await isSealed(prisma, block)) block = blockAt(new Date());
  const rate = rewardPerAnswer('EXAM', block);
  if (rate <= 0) return none;

  // First try only: it must be the earliest submitted try of this exam.
  const first = await prisma.attempt.findFirst({
    where: { personId: attempt.personId, assessmentId: attempt.assessmentId, status: 'SUBMITTED' },
    orderBy: { attemptNumber: 'asc' },
    select: { id: true },
  });
  if (!first || first.id !== attempt.id) return none;

  const correct = await prisma.answer.count({ where: { attemptId: attempt.id, wasCorrect: true } });
  if (correct === 0) return none;

  const already = await prisma.tokenEntry.findFirst({
    where: { personId: attempt.personId, assessmentId: attempt.assessmentId, reason: 'CLINIC_EXAM' },
    select: { id: true },
  });
  if (already) return none;

  let tokens = 0;
  let foundation = 0;
  try {
    await prisma.$transaction(async (tx) => {
      // Never more than the block can still give.
      tokens = await capToBlock(tx, block, round6(correct * rate));
      foundation = foundationShareOf(tokens);
      if (tokens <= 0) return;
      const entry = await tx.tokenEntry.create({
        data: {
          personId: attempt.personId,
          kind: 'EARNED',
          reason: 'CLINIC_EXAM',
          amount: new Prisma.Decimal(tokens),
          assessmentId: attempt.assessmentId,
          attemptId: attempt.id,
          correctAnswers: correct,
          ratePerAnswer: new Prisma.Decimal(rate),
          blockNumber: block,
          createdAt: attempt.submittedAt!,
        },
      });
      // The treasury, keeper pool and project shares, created with the reward in the same block.
      foundation = await createShares(tx, { id: entry.id, amount: tokens, createdAt: attempt.submittedAt!, blockNumber: block, assessmentId: attempt.assessmentId });
    });
  } catch (err) {
    // A concurrent twin already credited this exam: nothing to do.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return none;
    throw err;
  }
  if (tokens <= 0) return none;
  return { awarded: true, tokens, foundation };
}

/** Credits any exam tries that were submitted since the start day but never credited (a safety net). */
export async function settleClinicTokens(personId: string): Promise<void> {
  const start = await tokensStartAt();
  if (!start) return;
  const attempts = await prisma.attempt.findMany({
    where: {
      personId,
      status: 'SUBMITTED',
      submittedAt: { gte: start },
      assessment: { OR: [{ weekNumber: { not: null }, devotionalId: { not: null } }, { teaching: { is: { portionBookId: { not: null } } } }] },
    },
    select: { id: true, assessmentId: true },
    orderBy: { submittedAt: 'asc' },
  });
  if (attempts.length === 0) return;
  const credited = await prisma.tokenEntry.findMany({
    where: { personId, reason: 'CLINIC_EXAM', assessmentId: { in: attempts.map((a) => a.assessmentId) } },
    select: { assessmentId: true },
  });
  const done = new Set(credited.map((c) => c.assessmentId));
  const seen = new Set<string>();
  for (const a of attempts) {
    if (done.has(a.assessmentId) || seen.has(a.assessmentId)) continue;
    seen.add(a.assessmentId);
    await awardClinicTokens(a.id).catch((err) => console.error('[tokens] settle failed', { error: err instanceof Error ? err.message : String(err) }));
  }
}

const num = (d: Prisma.Decimal | null | undefined) => (d ? d.toNumber() : 0);

export interface TokenBalance {
  earned: number;
  bought: number;
  total: number;
}

export async function balanceOf(personId: string | null): Promise<TokenBalance> {
  // personId null is the general treasury: its share of rewards and its half of spends (the keeper pool and project shares are apart).
  const where = personId === null ? { personId: null, reason: { in: ['FOUNDATION_SHARE', 'TREASURY_SHARE'] as ('FOUNDATION_SHARE' | 'TREASURY_SHARE')[] } } : { personId };
  const rows = await prisma.tokenEntry.groupBy({ by: ['kind'], where, _sum: { amount: true } });
  const earned = num(rows.find((r) => r.kind === 'EARNED')?._sum.amount);
  const bought = num(rows.find((r) => r.kind === 'BOUGHT')?._sum.amount);
  return { earned, bought, total: round6(earned + bought) };
}

export interface TokenHistoryItem {
  id: string;
  at: string;
  reason: 'CLINIC_EXAM' | 'DAILY_READING' | 'TEACHER_REWARD' | 'GATHERING_PRESENCE' | 'INVITE_REWARD' | 'LEADERSHIP_BOOK' | 'SCRIPTURE_QUIZ' | 'FOUNDATION_SHARE' | 'SPEND_HOLD' | 'SPEND_RELEASE' | 'TREASURY_SHARE' | 'SPEND_BURN';
  kind: 'EARNED' | 'BOUGHT' | 'BURNED';
  amount: number;
  correctAnswers: number | null;
  ratePerAnswer: number | null;
  examNumber: number | null;
  monthTitleEn: string | null;
  monthTitleFr: string | null;
  /** A spend or its release: the book it paid toward. */
  bookNumber: number | null;
  /** In a day already past its limit and not yet closed: about what the reward will finally be (the limit is shared out fairly). */
  estimate: number | null;
  /** When that day closes and the amount becomes final. */
  finalOn: string | null;
}

/** A member's own ledger, newest first, with the exam each reward came from. */
export async function historyOf(personId: string, take = 100): Promise<TokenHistoryItem[]> {
  const rows = await prisma.tokenEntry.findMany({ where: { personId }, orderBy: { createdAt: 'desc' }, take });
  const ids = [...new Set(rows.map((r) => r.assessmentId).filter((x): x is string => Boolean(x)))];
  const exams = ids.length
    ? await prisma.assessment.findMany({ where: { id: { in: ids } }, select: { id: true, weekNumber: true, devotional: { select: { titleEn: true, titleFr: true } } } })
    : [];
  const byId = new Map(exams.map((e) => [e.id, e]));
  const paymentIds = [...new Set(rows.map((r) => r.bookPaymentId).filter((x): x is string => Boolean(x)))];
  const payments = paymentIds.length ? await prisma.bookPayment.findMany({ where: { id: { in: paymentIds } }, select: { id: true, bookNumber: true } }) : [];
  const bookOf = new Map(payments.map((p) => [p.id, p.bookNumber]));
  // Days past their limit and not yet closed: the estimated final amount (lib/tokenSharing.ts).
  const openBlocks = [...new Set(rows.flatMap((r) => (r.blockNumber && MEMBER_REASONS.includes(r.reason as (typeof MEMBER_REASONS)[number]) ? [r.blockNumber] : [])))];
  const sealed = new Set((await prisma.tokenBlock.findMany({ where: { number: { in: openBlocks } }, select: { number: true } })).map((b) => b.number));
  const factors = await estimateFactors(openBlocks.filter((b) => !sealed.has(b)));
  return rows.map((r) => {
    const exam = r.assessmentId ? byId.get(r.assessmentId) : undefined;
    const activity = activityOf(r.reason);
    const factor = r.blockNumber && activity ? factors.get(r.blockNumber)?.[activity] : undefined;
    const estimate = factor !== undefined && factor < 1 ? Math.floor(num(r.amount) * factor * 1e6) / 1e6 : null;
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      // A member's own entries never carry the treasury, keeper pool or project shares (those belong to no member).
      reason: r.reason as TokenHistoryItem['reason'],
      kind: r.kind,
      amount: num(r.amount),
      correctAnswers: r.correctAnswers,
      ratePerAnswer: r.ratePerAnswer ? r.ratePerAnswer.toNumber() : null,
      examNumber: exam?.weekNumber ?? null,
      monthTitleEn: exam?.devotional?.titleEn ?? null,
      monthTitleFr: exam?.devotional?.titleFr ?? null,
      bookNumber: r.bookPaymentId ? (bookOf.get(r.bookPaymentId) ?? null) : r.leadershipBookKey ? Number(r.leadershipBookKey.split(':').pop()) || null : null,
      estimate,
      finalOn: estimate !== null && r.blockNumber ? new Date(dayOfBlock(r.blockNumber).getTime() + SEAL_AFTER_DAYS * 24 * 60 * 60 * 1000).toISOString() : null,
    };
  });
}

export interface RankingRow {
  rank: number;
  name: string;
  total: number;
  isMe: boolean;
}

/**
 * Members ranked by every token they have earned over time: the Dominion Clinic exams and the teaching quizzes, a teacher's
 * reward, being present at a group meditation or prayer, inviting, and the Leadership Academy books (all the member rewards,
 * since 6 December 2026).
 * Spending or giving tokens never lowers a rank; the foundation's share is not counted. Members with the same total share a
 * rank. Only a name and a total are shown. The central admin is never in the ranking (decided by him on 3 December 2026: he
 * writes and teaches the questions).
 */
export async function tokenRanking(personId: string, take = 200) {
  const sums = await prisma.tokenEntry.groupBy({
    by: ['personId'],
    where: { personId: { not: null }, person: { erasedAt: null }, reason: { in: MEMBER_REASONS }, kind: 'EARNED' },
    _sum: { amount: true },
  });
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', personId: { not: null } }, select: { personId: true } });
  const hidden = new Set(admins.map((a) => a.personId as string));
  const ranked = sums
    .map((r) => ({ personId: r.personId as string, total: round6(num(r._sum.amount)) }))
    .filter((r) => r.total > 0 && !hidden.has(r.personId))
    .sort((a, b) => b.total - a.total);
  let last = Number.NaN;
  let lastRank = 0;
  const withRank = ranked.map((r, i) => {
    if (r.total !== last) {
      last = r.total;
      lastRank = i + 1;
    }
    return { ...r, rank: lastRank };
  });
  const shown = withRank.slice(0, take);
  const mine = withRank.find((r) => r.personId === personId) ?? null;
  const ids = [...new Set([...shown.map((r) => r.personId), ...(mine ? [mine.personId] : [])])];
  const people = ids.length ? await prisma.person.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const row = (r: (typeof withRank)[number]): RankingRow => ({ rank: r.rank, name: nameOf.get(r.personId) ?? '', total: r.total, isMe: r.personId === personId });
  return {
    count: withRank.length,
    items: shown.map(row),
    me: mine ? row(mine) : null,
  };
}

/** The protocol as members and the central admin see it: the block, the rewards now, the next halving, the schedule and what is mined. */
function protocolView(started: boolean, mined: { total: number; thisBlock: number }, now: Date) {
  const protocol = protocolStatus(now);
  return {
    // Kept for older screens: what an exam answer earns now, and when that halves.
    clinicRate: started ? protocol.rates.exam : null,
    nextHalving: started && protocol.nextHalving ? { at: protocol.nextHalving.on, rate: protocol.nextHalving.rates.exam } : null,
    protocol: { ...protocol, mined: mined.total, minedThisBlock: mined.thisBlock },
    schedule: protocolSchedule(),
  };
}

/** What the member sees: their own balance and history, the foundation's balance, the rate now and the next halving. */
export interface TokenBreakdown {
  /** Everything earned by studying and teaching (Dominion Clinic exams, teaching quizzes, daily teaching, teacher's reward). */
  studied: number;
  /** Tokens used toward training books: held when the member says "I have paid", given back if the payment is rejected. */
  usedOnBooks: number;
  /** Of those, the ones still waiting for the payment to be confirmed (they come back if it is not). */
  waiting: number;
}

/** Why a member's balance is what it is: what they earned, and what they used toward training books. */
export async function breakdownOf(personId: string): Promise<TokenBreakdown> {
  const rows = await prisma.tokenEntry.groupBy({ by: ['reason'], where: { personId }, _sum: { amount: true } });
  const sum = (reason: string) => num(rows.find((r) => r.reason === reason)?._sum.amount);
  const studied = MEMBER_REASONS.reduce((n, r) => n + sum(r), 0);
  // A hold is negative and its release positive: what is left is what was really used.
  const usedOnBooks = -(sum('SPEND_HOLD') + sum('SPEND_RELEASE'));
  // Holds with no settlement and no release yet are still waiting for the payment to be confirmed.
  const holds = await prisma.tokenEntry.findMany({ where: { personId, reason: 'SPEND_HOLD', bookPaymentId: { not: null } }, select: { bookPaymentId: true, amount: true } });
  let waiting = 0;
  if (holds.length) {
    const ids = holds.map((h) => h.bookPaymentId as string);
    const done = await prisma.tokenEntry.findMany({ where: { bookPaymentId: { in: ids }, reason: { in: ['TREASURY_SHARE', 'SPEND_RELEASE'] } }, select: { bookPaymentId: true } });
    const finished = new Set(done.map((d) => d.bookPaymentId));
    waiting = holds.filter((h) => !finished.has(h.bookPaymentId as string)).reduce((n, h) => n - num(h.amount), 0);
  }
  return { studied: round6(studied), usedOnBooks: round6(Math.max(0, usedOnBooks)), waiting: round6(Math.max(0, waiting)) };
}

export async function memberTokenView(personId: string, now = new Date()) {
  await settleClinicTokens(personId);
  await reconcileHolds(personId);
  const start = await tokensStartAt();
  const [balance, foundation, history, spend, mined] = await Promise.all([balanceOf(personId), balanceOf(null), historyOf(personId), spendSettings(), minedSoFar(prisma, blockAt(now))]);
  const started = Boolean(start && start.getTime() <= now.getTime());
  return {
    started,
    startsAt: start ? start.toISOString() : null,
    // Spending is switched on by the central admin when tokens are announced.
    usable: spend.enabled,
    spend,
    balance,
    breakdown: await breakdownOf(personId),
    foundation: { total: foundation.total },
    ...protocolView(started, mined, now),
    chain: await chainView(now),
    allocations: await allocations(now),
    history,
  };
}

/** The central admin's picture: the start day, tokens earned and held by the foundation, and the rate now. */
export async function adminTokenSummary(now = new Date()) {
  const start = await tokensStartAt();
  const [earned, foundation, members, entries] = await Promise.all([
    prisma.tokenEntry.aggregate({ where: { personId: { not: null }, reason: { in: MEMBER_REASONS } }, _sum: { amount: true } }),
    prisma.tokenEntry.aggregate({ where: { personId: null, kind: { not: 'BURNED' }, reason: { in: ['FOUNDATION_SHARE', 'TREASURY_SHARE'] } }, _sum: { amount: true } }),
    prisma.tokenEntry.groupBy({ by: ['personId'], where: { personId: { not: null } } }),
    prisma.tokenEntry.count(),
  ]);
  const [burned, spent, spend, mined] = await Promise.all([
    prisma.tokenEntry.aggregate({ where: { kind: 'BURNED' }, _sum: { amount: true } }),
    prisma.tokenEntry.aggregate({ where: { reason: 'SPEND_HOLD' }, _sum: { amount: true } }),
    spendSettings(),
    minedSoFar(prisma, blockAt(now)),
  ]);
  const started = Boolean(start && start.getTime() <= now.getTime());
  return {
    started,
    startsAt: start ? start.toISOString() : null,
    ...protocolView(started, mined, now),
    chain: await chainView(now),
    allocations: await allocations(now),
    spend,
    burnedTotal: num(burned._sum.amount),
    spentTotal: -num(spent._sum.amount),
    earnedTotal: num(earned._sum.amount),
    foundationTotal: num(foundation._sum.amount),
    members: members.length,
    entries,
  };
}

export type SetStartResult = { ok: true; startsAt: string } | { ok: false; status: 400 | 409; error: string };

/**
 * Sets the day tokens start counting. Allowed only while it has not started:
 * once the day has arrived the schedule is fixed for everyone and cannot move.
 */
export async function setTokensStart(at: Date, now = new Date()): Promise<SetStartResult> {
  if (Number.isNaN(at.getTime())) return { ok: false, status: 400, error: 'That date is not valid.' };
  const current = await tokensStartAt();
  if (current && current.getTime() <= now.getTime()) {
    return { ok: false, status: 409, error: 'Tokens have already started counting. The start day can no longer be changed.' };
  }
  if (at.getTime() < now.getTime() - 60 * 1000) return { ok: false, status: 400, error: 'Choose today or a day in the future.' };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: at }, update: { tokensStartAt: at } });
  return { ok: true, startsAt: at.toISOString() };
}
