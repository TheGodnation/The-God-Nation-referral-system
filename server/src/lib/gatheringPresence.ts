import { Prisma, type GatheringPresence } from '@prisma/client';
import { prisma } from './prisma';

/**
 * A person's presence row for a gathering, made if it is not there. Two requests of the same phone arriving together could both try to
 * make it, and the second then failed with a server error: it now simply takes the one the first made.
 */
export async function ensurePresence(eventId: string, personId: string, create: Omit<Prisma.GatheringPresenceUncheckedCreateInput, 'eventId' | 'personId'>): Promise<GatheringPresence> {
  const where = { eventId_personId: { eventId, personId } };
  try {
    return await prisma.gatheringPresence.upsert({ where, create: { ...create, eventId, personId }, update: {} });
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    return prisma.gatheringPresence.findUniqueOrThrow({ where });
  }
}
