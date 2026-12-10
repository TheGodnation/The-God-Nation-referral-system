import { prisma } from './prisma';

// A person the central admin paused in the room. Only queries here (the actions are in gatheringQueue.ts), so that every part of
// the room can ask "is this person paused?" without a loop of imports.

export interface ActiveSuspension {
  id: string;
  personId: string;
  scope: 'ROOM' | 'DAY' | 'UNTIL_LIFTED';
  until: Date | null;
  told: boolean;
}

/** The suspensions in force for a gathering now: this room only, for a day (until a time), or until lifted. */
export async function activeSuspensions(eventId: string, now = new Date(), personId?: string): Promise<ActiveSuspension[]> {
  const rows = await prisma.gatheringSuspension.findMany({
    where: {
      liftedAt: null,
      ...(personId ? { personId } : {}),
      OR: [{ scope: 'ROOM', eventId }, { scope: 'DAY', until: { gt: now } }, { scope: 'UNTIL_LIFTED' }],
    },
    select: { id: true, personId: true, scope: true, until: true, told: true },
  });
  return rows;
}

/** The person's suspension, if any (the one they were told about first). */
export async function suspensionOf(personId: string, eventId: string, now = new Date()): Promise<ActiveSuspension | null> {
  const rows = await activeSuspensions(eventId, now, personId);
  return rows.find((r) => r.told) ?? rows[0] ?? null;
}

/** Everyone paused in this room: what they send stays hidden from the others. */
export async function suspendedIds(eventId: string, now = new Date()): Promise<Set<string>> {
  return new Set((await activeSuspensions(eventId, now)).map((s) => s.personId));
}
