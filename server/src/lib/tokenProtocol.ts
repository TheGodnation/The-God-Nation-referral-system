import { Prisma } from '@prisma/client';

// ---------------------------------------------------------------------------
// The King's Token protocol: "Proof of Faithfulness" (decided by the central admin on 2 December 2026).
//
// Like Bitcoin, time is counted in blocks: one block per day (the Cameroon calendar day), block 1 being 1 December 2026,
// and every 1,461 blocks (4 years) the rewards halve. At most 1,000,000,000 tokens will ever exist.
//
// Unlike Bitcoin, a block is not shared out among whoever is there: each correct answer earns a fixed reward (a faithful
// member knows what an answer is worth, and nobody gets thousands of tokens just for being early). Each block also has a
// ceiling: members together can never earn more than 49% of the block's subsidy in one block (the treasury, Faithful Keeper
// pool and project shares, 51 for every 49, come on top: see lib/tokenShares.ts), so the 1 billion can never be passed however
// large the community grows. What a block does not give out is never created, by anyone: the real total ends below 1 billion.
//
// Amounts have 6 decimals; once a halved reward is smaller than 0.000001 it is 0, and mining ends (about 2110).
// ---------------------------------------------------------------------------

/** Block 1: 1 December 2026 (midnight UTC of the Cameroon date, like DailyReading.date). */
export const GENESIS_DAY = new Date(Date.UTC(2026, 11, 1));
export const BLOCKS_PER_HALVING = 1461;
export const MAX_SUPPLY = 1_000_000_000;
/** The members' part of a block: of every 100 tokens created, 49 go to members, 21 to the treasury and the Faithful Keeper pool,
 * and 30 to the project (see lib/tokenShares.ts). */
export const MEMBER_PERCENT = 49;

/** The reward for one correct answer in the first 4 years (blocks 1 to 1,461); it halves with every halving. */
export const BASE_REWARDS = {
  /** A daily teaching answered within 72 hours (10 since 6 December 2026, decided by the central admin; 2 before). */
  DAILY_EARLY: 10,
  /** A daily teaching answered from day 4 to day 7 (5 since 6 December 2026; 1 before). */
  DAILY_NORMAL: 5,
  /** A Dominion Clinic exam, or the quiz of a teaching taught from the month's book (5 since 6 December 2026; 1 before). */
  EXAM: 5,
} as const;
export type RewardKind = keyof typeof BASE_REWARDS;
/** The Teacher's reward for one day's teaching in the first 4 years, together with the teacher's own answers that day (200 since
 * 6 December 2026, decided by the central admin; 25 before); it halves like every reward. */
export const TEACHER_REWARD = 200;
/** Present at the start and at the end of a Headquarters gathering (group Bible meditation or prayer), from 6 December 2026. */
export const GATHERING_REWARD = 200;
/** The inviter's reward, in two halves (6 December 2026): when the invited person takes part for the first time, and when they stay. */
export const INVITE_REWARD = 200;
/** A Leadership Academy student's reward for each book paid for and finished (200 since the correction of 6 December 2026). */
export const BOOK_REWARD = 200;
/** The daily scripture teaching (amounts of 30 December 2026): each right answer, more when all three are right (100 in all), and the
 * teacher's own amount. */
export const SCRIPTURE_ANSWER_REWARD = 20;
export const SCRIPTURE_ALL_RIGHT_REWARD = 40;
export const SCRIPTURE_TEACHER_REWARD = 400;
/** At most this many invited people bring their inviter a reward in one calendar month (Cameroon). */
export const INVITES_PER_MONTH = 10;
/** "Stayed": the invited person paid a first book, or answered this many daily teachings. */
export const STAY_DAILY_ANSWERS = 10;
/** The rewards decided on 6 December 2026 apply from that day (Cameroon), earlier days and exams being raised once, see lib/tokenRewards.ts. */
export const NEW_REWARDS_FROM = new Date('2026-12-05T23:00:00Z');

const DAY_MS = 24 * 60 * 60 * 1000;
const CAMEROON_OFFSET_MS = 60 * 60 * 1000;
const MICRO = 1e6;
/** The whole subsidy of a block in the first era, in millionths: half of the supply spread over 1,461 blocks. */
const FIRST_SUBSIDY_MICRO = Math.floor((MAX_SUPPLY * MICRO) / 2 / BLOCKS_PER_HALVING);

const halve = (micro: number, era: number) => Math.floor(micro / 2 ** era);
export const round6 = (n: number) => Math.round(n * MICRO) / MICRO;

/** The Cameroon calendar day of a moment (midnight UTC of that date). */
export function cameroonDate(at: Date): Date {
  const local = new Date(at.getTime() + CAMEROON_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}

/** The block of a calendar day (midnight UTC of the date); null before 1 December 2026. */
export function blockOfDay(day: Date): number | null {
  const n = Math.floor((day.getTime() - GENESIS_DAY.getTime()) / DAY_MS) + 1;
  return n >= 1 ? n : null;
}

/** The block a moment falls in (by the Cameroon date); null before 1 December 2026. */
export function blockAt(at: Date): number | null {
  return blockOfDay(cameroonDate(at));
}

/** The calendar day of a block (midnight UTC of the date). */
export function dayOfBlock(block: number): Date {
  return new Date(GENESIS_DAY.getTime() + (block - 1) * DAY_MS);
}

/** 0 for blocks 1 to 1,461, 1 after the first halving, and so on. Days before block 1 count as the first era. */
export function eraOf(block: number | null): number {
  return block === null ? 0 : Math.floor((block - 1) / BLOCKS_PER_HALVING);
}

/** What one correct answer earns in this block (0 once mining has ended). */
export function rewardPerAnswer(kind: RewardKind, block: number | null): number {
  return halve(BASE_REWARDS[kind] * MICRO, eraOf(block)) / MICRO;
}

/** What the teacher of a day's teaching receives in this block (0 once mining has ended). */
export function teacherRewardAt(block: number | null): number {
  return halve(TEACHER_REWARD * MICRO, eraOf(block)) / MICRO;
}

/** A fixed reward (gathering, invite, book) in this block, halved like every reward. */
export function fixedRewardAt(base: number, block: number | null): number {
  return halve(base * MICRO, eraOf(block)) / MICRO;
}

/** The whole subsidy of a block (members and treasury together). */
export function blockSubsidy(block: number | null): number {
  return halve(FIRST_SUBSIDY_MICRO, eraOf(block)) / MICRO;
}

/** The most members together can earn in one block. */
export function memberCeiling(block: number | null): number {
  return Math.floor((halve(FIRST_SUBSIDY_MICRO, eraOf(block)) * MEMBER_PERCENT) / 100) / MICRO;
}

/** The first era in which no answer earns anything any more. */
function endEra(): number {
  let era = 0;
  while (Object.values(BASE_REWARDS).some((r) => halve(r * MICRO, era) > 0)) era += 1;
  return era;
}
/** The last block in which tokens can be mined. */
export const LAST_BLOCK = endEra() * BLOCKS_PER_HALVING;

export interface EraRow {
  era: number;
  fromBlock: number;
  toBlock: number;
  from: string;
  to: string;
  dailyEarly: number;
  dailyNormal: number;
  exam: number;
  teacher: number;
  memberCeiling: number;
}

/** The published schedule, era by era (the first `count` eras). */
export function protocolSchedule(count = 6): EraRow[] {
  const rows: EraRow[] = [];
  for (let era = 0; era < count; era += 1) {
    const fromBlock = era * BLOCKS_PER_HALVING + 1;
    const toBlock = (era + 1) * BLOCKS_PER_HALVING;
    rows.push({
      era: era + 1,
      fromBlock,
      toBlock,
      from: dayOfBlock(fromBlock).toISOString(),
      to: dayOfBlock(toBlock).toISOString(),
      dailyEarly: rewardPerAnswer('DAILY_EARLY', fromBlock),
      dailyNormal: rewardPerAnswer('DAILY_NORMAL', fromBlock),
      exam: rewardPerAnswer('EXAM', fromBlock),
      teacher: teacherRewardAt(fromBlock),
      memberCeiling: memberCeiling(fromBlock),
    });
  }
  return rows;
}

export interface ProtocolStatus {
  /** Today's block, or null before 1 December 2026. */
  block: number | null;
  genesis: string;
  blocksPerHalving: number;
  /** Halvings so far (0 in the first 4 years). */
  halvings: number;
  /** Where today is inside its 4 years: 1 to 1,461. */
  blockInEra: number | null;
  rates: { dailyEarly: number; dailyNormal: number; exam: number; teacher: number; gathering: number; invite: number; book: number };
  memberCeiling: number;
  nextHalving: { block: number; on: string; rates: { dailyEarly: number; dailyNormal: number; exam: number; teacher: number } } | null;
  maxSupply: number;
  memberPercent: number;
  lastBlock: number;
  endsOn: string;
}

/** Where the protocol stands on `now`: block, rewards, ceiling and the next halving. */
export function protocolStatus(now = new Date()): ProtocolStatus {
  const block = blockAt(now);
  const era = eraOf(block);
  const ratesFor = (b: number | null) => ({
    dailyEarly: rewardPerAnswer('DAILY_EARLY', b),
    dailyNormal: rewardPerAnswer('DAILY_NORMAL', b),
    exam: rewardPerAnswer('EXAM', b),
    teacher: teacherRewardAt(b),
    gathering: fixedRewardAt(GATHERING_REWARD, b),
    invite: fixedRewardAt(INVITE_REWARD, b) * 2,
    book: fixedRewardAt(BOOK_REWARD, b),
  });
  const nextBlock = (era + 1) * BLOCKS_PER_HALVING + 1;
  return {
    block,
    genesis: GENESIS_DAY.toISOString(),
    blocksPerHalving: BLOCKS_PER_HALVING,
    halvings: era,
    blockInEra: block === null ? null : ((block - 1) % BLOCKS_PER_HALVING) + 1,
    rates: ratesFor(block),
    memberCeiling: memberCeiling(block),
    nextHalving: nextBlock > LAST_BLOCK ? null : { block: nextBlock, on: dayOfBlock(nextBlock).toISOString(), rates: ratesFor(nextBlock) },
    maxSupply: MAX_SUPPLY,
    memberPercent: MEMBER_PERCENT,
    lastBlock: LAST_BLOCK,
    endsOn: dayOfBlock(LAST_BLOCK).toISOString(),
  };
}

/** What members earn: the exams, the daily teaching's questions, and the day's teacher's reward. All count in the members' 49. */
export const MEMBER_REASONS: ('CLINIC_EXAM' | 'DAILY_READING' | 'TEACHER_REWARD' | 'GATHERING_PRESENCE' | 'INVITE_REWARD' | 'LEADERSHIP_BOOK' | 'SCRIPTURE_QUIZ')[] = [
  'CLINIC_EXAM',
  'DAILY_READING',
  'TEACHER_REWARD',
  'GATHERING_PRESENCE',
  'INVITE_REWARD',
  'LEADERSHIP_BOOK',
  'SCRIPTURE_QUIZ',
];

/**
 * Inside the transaction that credits a member: whether the block still takes rewards (a sealed block never does). Since
 * 6 December 2026 a reward is given in full even past the block's limit: when the block closes, its limit is shared out fairly
 * among the activities (lib/tokenSharing.ts), instead of the last rewards of the day getting nothing. A lock per block keeps a
 * reward from slipping in while the block is being sealed.
 */
export async function capToBlock(tx: Prisma.TransactionClient, block: number | null, wanted: number): Promise<number> {
  if (block === null || wanted <= 0) return Math.max(0, wanted);
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(${BigInt(7_340_000_000 + block)})::text AS locked`;
  if (await tx.tokenBlock.findUnique({ where: { number: block }, select: { number: true } })) return 0;
  return round6(wanted);
}

/** Tokens mined so far (members and treasury) and what members have earned in today's block. */
export async function minedSoFar(client: Prisma.TransactionClient | { tokenEntry: Prisma.TransactionClient['tokenEntry'] }, block: number | null) {
  const [all, today] = await Promise.all([
    client.tokenEntry.aggregate({ where: { kind: 'EARNED', reason: { in: [...MEMBER_REASONS, 'FOUNDATION_SHARE', 'KEEPER_POOL_SHARE', 'FOUNDER_SHARE', 'TEAM_SHARE', 'PARTNERS_SHARE', 'ECOSYSTEM_SHARE', 'LIQUIDITY_SHARE'] } }, _sum: { amount: true } }),
    block === null
      ? Promise.resolve(null)
      : client.tokenEntry.aggregate({ where: { blockNumber: block, personId: { not: null }, kind: 'EARNED', reason: { in: MEMBER_REASONS } }, _sum: { amount: true } }),
  ]);
  return { total: round6(all._sum.amount?.toNumber() ?? 0), thisBlock: round6(today?._sum.amount?.toNumber() ?? 0) };
}
