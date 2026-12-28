import { prisma } from './prisma';

// "You have been added to a new group": which of a member's groups are new to them. A group counts when the member was put in it
// lately, after they already belonged somewhere (their first group, given at sign-up, has its own welcome card), and they have not
// opened its chat since.

const NEW_FOR_MS = 14 * 24 * 60 * 60 * 1000;
/** Groups given together at sign-up are not "added later". */
const SIGN_UP_GAP_MS = 10 * 60 * 1000;

interface Row {
  communityId: string;
  status: 'ACTIVE' | 'INACTIVE';
  joinedAt: Date;
  createdAt: Date;
}

export async function groupsJustAddedTo(personId: string, memberships: Row[], now = new Date()): Promise<Set<string>> {
  const recent = memberships.filter(
    (m) =>
      m.status === 'ACTIVE' &&
      now.getTime() - m.joinedAt.getTime() < NEW_FOR_MS &&
      memberships.some((other) => other.communityId !== m.communityId && m.joinedAt.getTime() - other.createdAt.getTime() >= SIGN_UP_GAP_MS),
  );
  if (recent.length === 0) return new Set();
  const reads = await prisma.communityConversationRead.findMany({
    where: { personId, conversation: { communityId: { in: recent.map((m) => m.communityId) } } },
    select: { lastReadAt: true, conversation: { select: { communityId: true } } },
  });
  const readAt = new Map(reads.map((r) => [r.conversation.communityId, r.lastReadAt.getTime()]));
  return new Set(recent.filter((m) => (readAt.get(m.communityId) ?? 0) < m.joinedAt.getTime()).map((m) => m.communityId));
}
