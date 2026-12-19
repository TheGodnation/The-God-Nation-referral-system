import { describe, it, expect, afterEach } from 'vitest';
import { prisma } from '../lib/prisma';
import { cardSkippedOn, postDueGatheringCards } from '../lib/gatherings';

// A day the founder chose: the event stays (not cancelled) and its card is not posted in the chat.
afterEach(() => {
  delete process.env.NO_GATHERING_CARD_DATES;
});

describe('Days without a gathering card', () => {
  it('matches the day in Cameroon time, and nothing when the list is empty', () => {
    // 22:30 UTC on 19 December is 23:30 in Cameroon: still the 19th. 23:30 UTC is 00:30 on the 20th.
    expect(cardSkippedOn(new Date('2026-12-19T22:30:00Z'), '2026-12-19')).toBe(true);
    expect(cardSkippedOn(new Date('2026-12-19T23:30:00Z'), '2026-12-19')).toBe(false);
    expect(cardSkippedOn(new Date('2026-12-19T18:00:00Z'), ' 2026-12-18 , 2026-12-19 ')).toBe(true);
    expect(cardSkippedOn(new Date('2026-12-19T18:00:00Z'), '')).toBe(false);
    expect(cardSkippedOn(new Date('2026-12-19T18:00:00Z'), undefined)).toBe(false);
  });

  it('does not post the card of an event on such a day, keeps the event, and posts the card of other days', async () => {
    const person = await prisma.person.create({ data: { name: 'Card owner', whatsappNumber: '+237669900001' } });
    const community = await prisma.community.create({ data: { name: 'Card skip group' } });
    const soon = new Date(Date.now() + 2 * 60_000);
    const make = (title: string, startsAt: Date) =>
      prisma.assemblyEvent.create({ data: { communityId: community.id, title, startsAt, endsAt: new Date(startsAt.getTime() + 3600_000), gatheringKind: 'PRAYER', createdByPersonId: person.id } });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Douala', year: 'numeric', month: '2-digit', day: '2-digit' }).format(soon);
    const skipped = await make('Skipped evening', soon);
    process.env.NO_GATHERING_CARD_DATES = today;
    await postDueGatheringCards();
    const after = await prisma.assemblyEvent.findUnique({ where: { id: skipped.id } });
    expect(after?.gatheringMessageId).toBeNull();
    expect(after?.cancelledAt).toBeNull();
    // Without the setting the same event gets its card.
    delete process.env.NO_GATHERING_CARD_DATES;
    await postDueGatheringCards();
    expect((await prisma.assemblyEvent.findUnique({ where: { id: skipped.id } }))?.gatheringMessageId).not.toBeNull();
  });
});
