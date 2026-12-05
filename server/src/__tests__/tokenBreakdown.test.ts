import { describe, it, expect } from 'vitest';
import { prisma } from '../lib/prisma';
import { breakdownOf, balanceOf } from '../lib/tokens';

// The line at the top of the King's Tokens page: what was earned, what was used toward training books, and what is left.
let n = 0;
async function person() {
  n += 1;
  return prisma.person.create({ data: { name: `Token Person ${n}`, whatsappNumber: `+2378900${String(n).padStart(5, '0')}` } });
}
const entry = (personId: string, reason: 'CLINIC_EXAM' | 'DAILY_READING' | 'TEACHER_REWARD' | 'SPEND_HOLD' | 'SPEND_RELEASE', amount: number, bookPaymentId?: string, attemptKey?: string) =>
  prisma.tokenEntry.create({ data: { personId, kind: 'EARNED', reason, amount, bookPaymentId: bookPaymentId ?? null, dailyAttemptId: attemptKey ?? null } });

describe('Why a balance is what it is', () => {
  it('earned 100 and 15 used toward a training book that waits for its payment: 85 left, 15 shown as waiting', async () => {
    const p = await person();
    await entry(p.id, 'CLINIC_EXAM', 60);
    await entry(p.id, 'DAILY_READING', 40, undefined, `a-${p.id}`);
    await entry(p.id, 'SPEND_HOLD', -15, `pay-${p.id}`);
    expect(await breakdownOf(p.id)).toEqual({ studied: 100, usedOnBooks: 15, waiting: 15 });
    expect((await balanceOf(p.id)).total).toBe(85);
  });

  it('a payment that went through is used (no longer waiting); a rejected one gives the tokens back', async () => {
    const p = await person();
    await entry(p.id, 'CLINIC_EXAM', 100);
    await entry(p.id, 'SPEND_HOLD', -20, `ok-${p.id}`);
    // Confirmed: the treasury's half is written (it belongs to no member).
    await prisma.tokenEntry.create({ data: { personId: null, kind: 'EARNED', reason: 'TREASURY_SHARE', amount: 10, bookPaymentId: `ok-${p.id}` } });
    await entry(p.id, 'SPEND_HOLD', -10, `no-${p.id}`);
    await entry(p.id, 'SPEND_RELEASE', 10, `no-${p.id}`);
    expect(await breakdownOf(p.id)).toEqual({ studied: 100, usedOnBooks: 20, waiting: 0 });
    expect((await balanceOf(p.id)).total).toBe(80);
  });

  it('someone who used nothing sees 0 used and 0 waiting', async () => {
    const p = await person();
    await entry(p.id, 'CLINIC_EXAM', 12);
    expect(await breakdownOf(p.id)).toEqual({ studied: 12, usedOnBooks: 0, waiting: 0 });
  });
});
