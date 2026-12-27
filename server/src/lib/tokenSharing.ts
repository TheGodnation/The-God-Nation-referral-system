import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { MEMBER_REASONS, memberCeiling, round6 } from './tokenProtocol';
import { SHARES, shareOf } from './tokenShares';

// Fair sharing of a day's limit (decided by the central admin on 6 December 2026). Rewards are given in full as they come. When
// a block closes (8 days after its day, just before it is sealed) and its members' rewards together pass the block's limit, the
// limit is shared out instead of "first come, first served":
//   - each activity is sure to get at least its part of the limit if it needs it: study (the daily teaching and the exams) 40%,
//     the group meditation and prayer 25%, invites 15%, the Leadership Academy books 15%, the day's teacher 5%;
//   - what an activity does not need goes to the others (a day with no meditation gives its part to the daily teaching...);
//   - inside an activity everyone is lowered by the same proportion: more correct answers still earn more.
// Until then, a reward in a block already past its limit is shown as "about" (its estimated final amount).

export type Activity = 'STUDY' | 'GATHERING' | 'INVITE' | 'BOOK' | 'TEACHER';
export const ACTIVITY_SHARES: Record<Activity, number> = { STUDY: 40, GATHERING: 25, INVITE: 15, BOOK: 15, TEACHER: 5 };

export function activityOf(reason: string): Activity | null {
  if (reason === 'DAILY_READING' || reason === 'CLINIC_EXAM' || reason === 'SCRIPTURE_QUIZ') return 'STUDY';
  if (reason === 'GATHERING_PRESENCE') return 'GATHERING';
  if (reason === 'INVITE_REWARD') return 'INVITE';
  if (reason === 'LEADERSHIP_BOOK') return 'BOOK';
  if (reason === 'TEACHER_REWARD') return 'TEACHER';
  return null;
}

/**
 * What proportion of its rewards each activity keeps (1 = all), given what each wanted and the limit. Pure.
 * Each activity is guaranteed its part of what is left; an activity needing less than its part keeps everything and frees the
 * rest for the others, until every remaining activity needs more than its part, which it then gets.
 */
export function fairFactors(wants: Partial<Record<Activity, number>>, limit: number): Record<Activity, number> {
  const factors: Record<Activity, number> = { STUDY: 1, GATHERING: 1, INVITE: 1, BOOK: 1, TEACHER: 1 };
  const total = Object.values(wants).reduce((a, b) => a + (b ?? 0), 0);
  if (total <= limit) return factors;
  let remaining = limit;
  let active = (Object.keys(ACTIVITY_SHARES) as Activity[]).filter((a) => (wants[a] ?? 0) > 0);
  for (;;) {
    const weight = active.reduce((s, a) => s + ACTIVITY_SHARES[a], 0);
    const satisfied = active.filter((a) => (wants[a] ?? 0) <= (remaining * ACTIVITY_SHARES[a]) / weight);
    if (satisfied.length === 0) {
      for (const a of active) factors[a] = Math.max(0, Math.min(1, (remaining * ACTIVITY_SHARES[a]) / weight / (wants[a] ?? 1)));
      break;
    }
    for (const a of satisfied) remaining -= wants[a] ?? 0;
    active = active.filter((a) => !satisfied.includes(a));
    if (active.length === 0) break;
  }
  return factors;
}

type Client = Prisma.TransactionClient | typeof prisma;

async function memberRows(client: Client, block: number) {
  return client.tokenEntry.findMany({
    where: { blockNumber: block, personId: { not: null }, kind: 'EARNED', reason: { in: MEMBER_REASONS } },
    select: { id: true, reason: true, amount: true, dailyAttemptId: true },
  });
}

function wantsOf(rows: { reason: string; amount: Prisma.Decimal }[]) {
  const wants: Partial<Record<Activity, number>> = {};
  for (const r of rows) {
    const a = activityOf(r.reason);
    if (a) wants[a] = (wants[a] ?? 0) + r.amount.toNumber();
  }
  return wants;
}

/** Each open block's proportions right now (for showing "about"): only blocks already past their limit are listed. */
export async function estimateFactors(blocks: number[]): Promise<Map<number, Record<Activity, number>>> {
  const out = new Map<number, Record<Activity, number>>();
  for (const block of [...new Set(blocks)]) {
    const rows = await memberRows(prisma, block);
    const wants = wantsOf(rows);
    const total = Object.values(wants).reduce((a, b) => a + (b ?? 0), 0);
    if (total > memberCeiling(block)) out.set(block, fairFactors(wants, memberCeiling(block)));
  }
  return out;
}

/** Lowers a block's rewards (with their shares) to share out its limit fairly, inside the sealing transaction. Returns how many changed. */
export async function settleBlock(tx: Prisma.TransactionClient, block: number): Promise<number> {
  const rows = await memberRows(tx, block);
  const limit = memberCeiling(block);
  const wants = wantsOf(rows);
  const total = Object.values(wants).reduce((a, b) => a + (b ?? 0), 0);
  if (total <= limit) return 0;
  const factors = fairFactors(wants, limit);
  let changed = 0;
  for (const r of rows) {
    const a = activityOf(r.reason);
    if (!a || factors[a] >= 1) continue;
    // Rounded down to the millionth, so the block never passes its limit.
    const amount = Math.floor(r.amount.toNumber() * factors[a] * 1e6) / 1e6;
    await tx.tokenEntry.update({ where: { id: r.id }, data: { amount: new Prisma.Decimal(amount) } });
    if (r.dailyAttemptId) await tx.dailyReadingAttempt.update({ where: { id: r.dailyAttemptId }, data: { tokens: new Prisma.Decimal(amount) } });
    for (const s of SHARES) {
      const where = s.reason === 'FOUNDATION_SHARE' ? { sourceEntryId: r.id, reason: s.reason } : { shareOfEntryId: r.id, reason: s.reason };
      await tx.tokenEntry.updateMany({ where, data: { amount: new Prisma.Decimal(shareOf(amount, s.parts)) } });
    }
    changed += 1;
  }
  console.log('[token-sharing] block shared out fairly', { block, wanted: round6(total), limit: round6(limit), factors });
  return changed;
}
