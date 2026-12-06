import { describe, it, expect } from 'vitest';
import { prisma } from '../lib/prisma';
import { awardBookRewards, awardInviteRewards, awardPastBooks, pastBooksToConfirm, raisePastRewards } from '../lib/tokenRewards';
import { blockAt, NEW_REWARDS_FROM } from '../lib/tokenProtocol';
import { fairFactors } from '../lib/tokenSharing';

// The King's Token rewards of 6 December 2026: earlier rewards raised in open blocks, the inviter's 400 at the invited person's
// first participation, and a Leadership Academy student's 500 for each book paid for and finished.

let n = 0;
const MIN = 60_000;
async function person(name: string) {
  n += 1;
  return prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2376570${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
}
async function startTokens() {
  const from = new Date('2026-11-01T00:00:00Z');
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', tokensStartAt: from }, update: { tokensStartAt: from } });
}
async function presentAt(personId: string, at: Date) {
  const c = await prisma.community.create({ data: { name: `Assembly ${n++}` } });
  const e = await prisma.assemblyEvent.create({ data: { communityId: c.id, title: 'Group prayer', startsAt: at, endsAt: new Date(at.getTime() + 60 * MIN), gatheringKind: 'PRAYER' } });
  await prisma.gatheringPresence.create({ data: { eventId: e.id, personId, startAt: at } });
}
async function invite(inviterId: string, invitedId: string) {
  await prisma.friendship.create({ data: { requesterPersonId: inviterId, addresseePersonId: invitedId, status: 'ACCEPTED', origin: 'REFERRAL', respondedAt: new Date() } as any });
}

describe('earlier rewards raised to the new amounts', () => {
  it('raises an exam reward and a gathering reward in an open block, never in a sealed one, and only once', async () => {
    await startTokens();
    const m = await person('Faithful');
    const block = blockAt(new Date())!;
    const exam = await prisma.tokenEntry.create({ data: { personId: m.id, kind: 'EARNED', reason: 'CLINIC_EXAM', amount: 3, correctAnswers: 3, ratePerAnswer: 1, blockNumber: block } });
    const old = await prisma.tokenEntry.create({ data: { personId: m.id, kind: 'EARNED', reason: 'CLINIC_EXAM', amount: 4, correctAnswers: 4, ratePerAnswer: 1, blockNumber: 1 } });
    await prisma.tokenBlock.create({ data: { number: 1, day: new Date('2026-12-01T00:00:00Z'), entries: 1, total: 4, entriesHash: 'e'.repeat(64), prevHash: '0'.repeat(64), hash: 'f'.repeat(64) } });
    expect(await raisePastRewards()).toBe(1);
    const raised = await prisma.tokenEntry.findUniqueOrThrow({ where: { id: exam.id } });
    expect(raised.amount.toNumber()).toBe(15);
    expect(raised.ratePerAnswer!.toNumber()).toBe(5);
    // Its shares follow (16 for every 49 to the treasury).
    expect((await prisma.tokenEntry.findFirstOrThrow({ where: { sourceEntryId: exam.id } })).amount.toNumber()).toBeCloseTo((15 * 16) / 49, 5);
    // The sealed block is never touched.
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { id: old.id } })).amount.toNumber()).toBe(4);
    expect(await raisePastRewards()).toBe(0);
  });

  it('lowers an invite or a book given at the earlier amounts (400 / 500) to 200 while its block is open', async () => {
    await startTokens();
    const m = await person('Early reward');
    const g = await person('Guest');
    const block = blockAt(new Date())!;
    const book = await prisma.tokenEntry.create({ data: { personId: m.id, kind: 'EARNED', reason: 'LEADERSHIP_BOOK', amount: 500, blockNumber: block, leadershipBookKey: `${m.id}:1` } });
    const inv = await prisma.tokenEntry.create({ data: { personId: m.id, kind: 'EARNED', reason: 'INVITE_REWARD', amount: 400, blockNumber: block, invitedPersonId: g.id } });
    expect(await raisePastRewards()).toBe(2);
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { id: book.id } })).amount.toNumber()).toBe(200);
    expect((await prisma.tokenEntry.findUniqueOrThrow({ where: { id: inv.id } })).amount.toNumber()).toBe(200);
  });
});

describe('fair sharing of a day\'s limit', () => {
  it('gives everything below the limit; past it, each activity is sure of its part and what one does not use goes to the others', () => {
    expect(fairFactors({ STUDY: 50_000, GATHERING: 20_000 }, 167_693)).toMatchObject({ STUDY: 1, GATHERING: 1 });
    // A Tuesday with 10,000 answering all 5 (no meditation): the study takes nearly the whole limit.
    const tuesday = fairFactors({ STUDY: 500_000, TEACHER: 200, BOOK: 2_000, INVITE: 4_000 }, 167_693);
    expect(tuesday.TEACHER).toBe(1);
    expect(tuesday.BOOK).toBe(1);
    expect(tuesday.INVITE).toBe(1);
    expect(tuesday.STUDY * 500_000).toBeCloseTo(167_693 - 6_200, 0);
    // A Monday with the meditation too: both need more than their part, and share the limit 40 / 25.
    const monday = fairFactors({ STUDY: 500_000, GATHERING: 2_000_000, TEACHER: 200 }, 167_693);
    expect(monday.TEACHER).toBe(1);
    expect(monday.STUDY * 500_000).toBeCloseTo(((167_693 - 200) * 40) / 65, 0);
    expect(monday.GATHERING * 2_000_000).toBeCloseTo(((167_693 - 200) * 25) / 65, 0);
  });
});

describe('the inviter\'s reward', () => {
  it('gives the inviter 200 at the invited person\'s first participation from 6 December, and 200 more when they stay', async () => {
    await startTokens();
    const inviter = await person('Inviter');
    const newcomer = await person('Newcomer');
    const already = await person('Old member');
    const lonely = await person('Nobody invited me');
    await invite(inviter.id, newcomer.id);
    await invite(inviter.id, already.id);
    // Registered but never took part: nothing.
    expect(await awardInviteRewards()).toBe(0);
    // An invited person who already took part before 6 December brings nothing.
    await presentAt(already.id, new Date(NEW_REWARDS_FROM.getTime() - 24 * 60 * MIN));
    await presentAt(already.id, new Date());
    await presentAt(lonely.id, new Date());
    await presentAt(newcomer.id, new Date());
    expect(await awardInviteRewards()).toBe(1);
    const first = await prisma.tokenEntry.findMany({ where: { reason: 'INVITE_REWARD' } });
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ personId: inviter.id, invitedPersonId: newcomer.id });
    expect(first[0].amount.toNumber()).toBe(200);
    expect(await prisma.tokenEntry.count({ where: { shareOfEntryId: first[0].id } })).toBeGreaterThan(0);
    // Taking part again gives nothing more.
    await presentAt(newcomer.id, new Date(Date.now() + MIN));
    expect(await awardInviteRewards()).toBe(0);
    // The newcomer stays: their first book payment is confirmed.
    await prisma.bookPayment.create({ data: { personId: newcomer.id, bookNumber: 1, amount: 1200, method: 'MANUAL', status: 'CONFIRMED', reference: `S${n++}`, decidedAt: new Date() } });
    expect(await awardInviteRewards()).toBe(1);
    const stay = await prisma.tokenEntry.findFirstOrThrow({ where: { inviteStayPersonId: newcomer.id } });
    expect(stay).toMatchObject({ personId: inviter.id, reason: 'INVITE_REWARD' });
    expect(stay.amount.toNumber()).toBe(200);
    expect(await awardInviteRewards()).toBe(0);
  });

  it('rewards at most 10 invited people a month per inviter', async () => {
    await startTokens();
    const inviter = await person('Busy inviter');
    for (let i = 0; i < 12; i += 1) {
      const guest = await person(`Guest ${i}`);
      await invite(inviter.id, guest.id);
      await presentAt(guest.id, new Date());
    }
    expect(await awardInviteRewards()).toBe(10);
    expect(await prisma.tokenEntry.count({ where: { reason: 'INVITE_REWARD', personId: inviter.id } })).toBe(10);
  });
});

describe('the Leadership Academy books', () => {
  async function book(order: number) {
    const b = await prisma.libraryBook.create({ data: { kind: 'TRAINING', titleEn: `Book ${order} ${n++}`, trainingOrder: order } });
    const exam = await prisma.assessment.create({ data: { titleEn: `Exam ${order}`, passMark: 70, status: 'PUBLISHED', trainingBookId: b.id } });
    return { b, exam };
  }
  const pass = (personId: string, assessmentId: string, at: Date, passed = true) =>
    prisma.attempt.create({ data: { personId, assessmentId, attemptNumber: 1, status: 'SUBMITTED', submittedAt: at, passed, percentage: passed ? 90 : 40 } as any });
  const pay = (personId: string, bookId: string, bookNumber: number, at: Date, status: 'CONFIRMED' | 'CLAIMED' = 'CONFIRMED') =>
    prisma.bookPayment.create({ data: { personId, bookId, bookNumber, amount: 1100, method: 'MANUAL', status, reference: `P${n++}`, decidedAt: at } });

  it('gives 200 for each book paid for and finished, only when both are there, once', async () => {
    await startTokens();
    const s = await person('Student');
    const one = await book(1);
    const two = await book(2);
    const now = new Date();
    // Finished but not paid (studying now, paying later): nothing yet.
    await pass(s.id, one.exam.id, now);
    expect(await awardBookRewards()).toBe(0);
    // A payment that is only claimed is not enough.
    await pay(s.id, one.b.id, 1, now, 'CLAIMED');
    expect(await awardBookRewards()).toBe(0);
    await pay(s.id, one.b.id, 1, now);
    expect(await awardBookRewards()).toBe(1);
    // Paid but the exam failed: nothing.
    await pay(s.id, two.b.id, 2, now);
    await pass(s.id, two.exam.id, now, false);
    expect(await awardBookRewards()).toBe(0);
    const entries = await prisma.tokenEntry.findMany({ where: { reason: 'LEADERSHIP_BOOK' } });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ personId: s.id, leadershipBookKey: `${s.id}:1` });
    expect(entries[0].amount.toNumber()).toBe(200);
  });

  it('books finished before 6 December wait for the central admin to confirm them from his record', async () => {
    await startTokens();
    const s = await person('Early student');
    const one = await book(1);
    const two = await book(2);
    const before = new Date(NEW_REWARDS_FROM.getTime() - 3 * 24 * 60 * MIN);
    await pass(s.id, one.exam.id, before);
    await pay(s.id, one.b.id, 1, before);
    await pass(s.id, two.exam.id, before);
    expect(await awardBookRewards()).toBe(0);
    const list = await pastBooksToConfirm();
    expect(list.map((b) => [b.bookNumber, b.given])).toEqual([[1, false]]);
    const results = await awardPastBooks([{ personId: s.id, bookNumber: 1 }, { personId: s.id, bookNumber: 2 }]);
    expect(results.map((r) => r.reason)).toEqual(['GIVEN', 'NOT_PAID_OR_NOT_FINISHED']);
    expect((await pastBooksToConfirm())[0].given).toBe(true);
    expect((await awardPastBooks([{ personId: s.id, bookNumber: 1 }]))[0].reason).toBe('ALREADY');
  });
});
