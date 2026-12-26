import { describe, it, expect } from 'vitest';
import { prisma } from '../lib/prisma';
import { cancelEveningOf26December } from '../lib/cancelledEvening';
import { processEventReminders } from '../lib/eventReminders';
import { postDueGatheringCards } from '../lib/gatherings';

const at = (iso: string) => new Date(iso);
describe('the Headquarters evening of 26 December 2026', () => {
  it('cancels everything still on at that hour in Headquarters and nothing else, so nothing rings and no card is posted', async () => {
    const hq = await prisma.community.create({ data: { name: 'HQ evening' } });
    const other = await prisma.community.create({ data: { name: 'Other evening' } });
    await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: hq.id }, update: { headquartersCommunityId: hq.id } });
    const make = (communityId: string, title: string, start: string, cancelledAt: Date | null = null) =>
      prisma.assemblyEvent.create({ data: { communityId, title, startsAt: at(start), endsAt: new Date(at(start).getTime() + 3600_000), gatheringKind: 'PRAYER', cancelledAt, reminderSentAt: at('2026-12-26T18:00:00Z') } });
    const first = at('2026-12-26T10:00:00Z');
    const already = await make(hq.id, 'cancelled by him', '2026-12-26T19:00:00Z', first);
    const twin = await make(hq.id, 'still on', '2026-12-26T19:00:00Z');
    const nextWeek = await make(hq.id, 'next week', '2027-01-02T19:00:00Z');
    const elsewhere = await make(other.id, 'another assembly', '2026-12-26T19:00:00Z');

    expect(await cancelEveningOf26December(at('2026-12-26T18:20:00Z'))).toBe(1);
    expect(await cancelEveningOf26December(at('2026-12-26T18:21:00Z'))).toBe(0);
    const get = async (id: string) => (await prisma.assemblyEvent.findUniqueOrThrow({ where: { id } })).cancelledAt;
    expect(await get(already.id)).toEqual(first);
    expect(await get(twin.id)).not.toBeNull();
    expect(await get(nextWeek.id)).toBeNull();
    expect(await get(elsewhere.id)).toBeNull();

    await prisma.assemblyEvent.update({ where: { id: elsewhere.id }, data: { cancelledAt: first } });
    expect(await processEventReminders(at('2026-12-26T19:00:30Z').getTime())).toBe(0);
    expect(await postDueGatheringCards(at('2026-12-26T18:56:00Z').getTime())).toBe(0);
  });

  it('does nothing once the evening is over', async () => {
    expect(await cancelEveningOf26December(at('2026-12-26T21:00:00Z'))).toBe(0);
  });
});
