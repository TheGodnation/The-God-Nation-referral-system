import { prisma } from './prisma';
import { readOnce, type ReadOnce } from './roomShare';

export const REACTION_KINDS = ['AMEN', 'POWER', 'GLORY', 'LOVE'] as const;
export type ReactionKind = (typeof REACTION_KINDS)[number];
export type Counts = Record<ReactionKind, number>;

/** Every kind of reaction this person gave in the room, to a voice or (no target) to the room itself. */
export function reactionsOf(eventId: string, personId: string, own: ReadOnce) {
  return own('reactions', () => prisma.gatheringReaction.findMany({ where: { eventId, personId }, select: { targetId: true, kind: true }, distinct: ['targetId', 'kind'] }));
}

/**
 * What was given to each voice of the room (a member's sharing, a leader's word, the closing word, a prayed-together recording):
 * the count of each reaction, and which ones this viewer gave (they show lit).
 */
export async function reactionTallies(eventId: string, viewerId: string, ids: string[], shared: ReadOnce = readOnce(), own: ReadOnce = readOnce()) {
  const zero = (): Counts => ({ AMEN: 0, POWER: 0, GLORY: 0, LOVE: 0 });
  if (ids.length === 0) return { counts: zero, mine: (_id: string): ReactionKind[] => [] } as { counts: (id: string) => Counts; mine: (id: string) => ReactionKind[] };
  const [given, mine] = await Promise.all([
    shared('tallies', () => prisma.gatheringReaction.groupBy({ by: ['targetId', 'kind'], where: { eventId, targetId: { not: null } }, _count: { _all: true } })),
    reactionsOf(eventId, viewerId, own),
  ]);
  return {
    counts: (id: string): Counts => {
      const out = zero();
      for (const g of given) if (g.targetId === id && (REACTION_KINDS as readonly string[]).includes(g.kind)) out[g.kind as ReactionKind] = g._count._all;
      return out;
    },
    mine: (id: string): ReactionKind[] => mine.filter((m) => m.targetId === id).map((m) => m.kind as ReactionKind),
  };
}
