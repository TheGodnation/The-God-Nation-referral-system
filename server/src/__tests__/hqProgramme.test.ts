import { describe, it, expect } from 'vitest';
import { prisma } from '../lib/prisma';
import { seedHqProgramme, HQ_PROGRAMME } from '../lib/hqProgramme';

// The founder's HQ programme is added once: two weekly events in HQ, in his name, HQ members told once each.
async function setup() {
  const hq = await prisma.community.create({ data: { name: 'HQ Programme Test' } });
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: hq.id }, update: { headquartersCommunityId: hq.id } });
  const founder = await prisma.person.create({ data: { name: 'Founder', whatsappNumber: '+237690000001' } });
  await prisma.user.create({ data: { name: 'Founder', email: 'hqp-founder@test.local', passwordHash: 'x', role: 'ADMIN', personId: founder.id } });
  const member = await prisma.person.create({ data: { name: 'Member', whatsappNumber: '+237690000002' } });
  for (const p of [founder, member]) await prisma.communityMembership.create({ data: { personId: p.id, communityId: hq.id, status: 'ACTIVE' } });
  return { hq, founder, member };
}

describe('HQ programme', () => {
  it('adds the Monday meditation and the Saturday prayer once, every week at 20:00 Cameroon, and tells HQ once each', async () => {
    const { hq, founder, member } = await setup();
    const now = Date.UTC(2026, 11, 5, 12, 0); // Saturday 5 December
    expect(await seedHqProgramme(now)).toBe(2);
    expect(await seedHqProgramme(now)).toBe(0);
    const events = await prisma.assemblyEvent.findMany({ where: { communityId: hq.id }, orderBy: { startsAt: 'asc' } });
    const firstMonday = events.find((e) => e.title === HQ_PROGRAMME[0].title)!;
    const firstSaturday = events.find((e) => e.title === HQ_PROGRAMME[1].title)!;
    expect(firstMonday.startsAt.toISOString()).toBe('2026-12-07T19:00:00.000Z');
    expect(firstSaturday.startsAt.toISOString()).toBe('2026-12-12T19:00:00.000Z');
    expect(events.every((e) => e.endsAt.getTime() - e.startsAt.getTime() === 3600_000 && e.createdByPersonId === founder.id)).toBe(true);
    expect(await prisma.notification.count({ where: { recipientPersonId: member.id, type: 'EVENT_NEW' } })).toBe(2);
    expect(await prisma.notification.count({ where: { recipientPersonId: founder.id, type: 'EVENT_NEW' } })).toBe(0);
    for (const p of HQ_PROGRAMME) {
      expect(p.description.length).toBeLessThanOrEqual(6000);
      expect(p.title.length).toBeLessThanOrEqual(200);
    }
  });

  it('starts on the next week when the first date has passed', async () => {
    const { hq } = await setup();
    await seedHqProgramme(Date.UTC(2026, 11, 8, 12, 0)); // Tuesday 8 December
    const first = await prisma.assemblyEvent.findFirst({ where: { communityId: hq.id, title: HQ_PROGRAMME[0].title }, orderBy: { startsAt: 'asc' } });
    expect(first?.startsAt.toISOString()).toBe('2026-12-14T19:00:00.000Z');
  });
});
