import { describe, it, expect } from 'vitest';
import { prisma } from '../lib/prisma';
import { ensurePresence } from '../lib/gatheringPresence';

// Fifteen phones entering a room at once: two requests of one phone may arrive together.
describe('a presence row asked for twice at the same moment', () => {
  it('is made once, and neither request fails', async () => {
    const person = await prisma.person.create({ data: { name: 'Twice', whatsappNumber: `+2377499${String(Date.now()).slice(-6)}` } });
    const group = await prisma.community.create({ data: { name: `Presence ${Date.now()}`, autoPlacementEligible: false } });
    const event = await prisma.assemblyEvent.create({ data: { communityId: group.id, title: 'Meditation', startsAt: new Date(), endsAt: new Date(Date.now() + 3_600_000), gatheringKind: 'MEDITATION' } });
    const rows = await Promise.all(Array.from({ length: 8 }, () => ensurePresence(event.id, person.id, { startAt: new Date() })));
    expect(new Set(rows.map((r) => r.id)).size).toBe(1);
  });
});
