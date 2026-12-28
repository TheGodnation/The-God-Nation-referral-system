import { describe, it, expect } from 'vitest';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma';
import { coordinatorCard } from '../lib/coordinatorCard';
import { sendPrivateNotice } from '../lib/privateNotice';

// The drop-down card: only what the National Coordinator wrote themselves, until it is read.
let n = 0;
const person = (name: string) => prisma.person.create({ data: { name: `${name} ${++n}`, whatsappNumber: `+2378700${String(n).padStart(5, '0')}` } });
async function coordinator() {
  const p = await person('Founder');
  await prisma.user.create({ data: { name: 'Founder', email: `cc-${++n}-${Date.now()}@test.local`, passwordHash: await bcrypt.hash('GoodPass123!', 4), role: 'ADMIN', personId: p.id } });
  return p;
}

describe("The National Coordinator's drop-down card", () => {
  it('leaves out the automatic messages, shows what was written by hand, and goes once read', async () => {
    const founder = await coordinator();
    const member = await person('Marie');
    expect(await sendPrivateNotice(founder.id, member.id, 'Welcome, automatically')).toBe(true);
    expect(await coordinatorCard(member.id)).toBeNull();

    expect(await sendPrivateNotice(founder.id, member.id, 'Please lead the prayer', { byHand: true })).toBe(true);
    const card = await coordinatorCard(member.id);
    expect(card).toMatchObject({ body: 'Please lead the prayer', name: founder.name });

    // A later automatic message does not hide what was written by hand.
    await sendPrivateNotice(founder.id, member.id, 'A reminder, automatically');
    expect((await coordinatorCard(member.id))?.messageId).toBe(card!.messageId);

    await prisma.privateConversationRead.create({ data: { conversationId: card!.conversationId, personId: member.id, lastReadAt: new Date(Date.now() + 1000) } });
    expect(await coordinatorCard(member.id)).toBeNull();
  });

  it("is never made from another member's message, nor shown to the Coordinator", async () => {
    const founder = await coordinator();
    const a = await person('Ruth');
    const b = await person('Paul');
    await sendPrivateNotice(a.id, b.id, 'Hello Paul', { byHand: true });
    expect(await coordinatorCard(b.id)).toBeNull();
    await sendPrivateNotice(a.id, founder.id, 'Hello Coordinator', { byHand: true });
    expect(await coordinatorCard(founder.id)).toBeNull();
  });
});
