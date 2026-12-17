import { prisma } from './prisma';

/** Someone is "in the room" when their phone said "still here" this recently (a little more than the room's own limit, so a slow phone still counts). */
export const IN_ROOM_WITHIN_MS = 4 * 60 * 1000;

/** Who has the room open on the screen now. Phone alerts for the Headquarters room go to everybody else, never to them (they see it on the screen). */
export async function inRoomIds(eventId: string, now: Date): Promise<Set<string>> {
  const rows = await prisma.gatheringPresence.findMany({ where: { eventId, lastPingAt: { gt: new Date(now.getTime() - IN_ROOM_WITHIN_MS) } }, select: { personId: true } });
  return new Set(rows.map((r) => r.personId));
}
