import { agreementRequired } from './assemblyAgreement';
import { isCentralAdminPerson } from './centralAdmin';
import { prisma } from './prisma';
import { aboutPerson } from './viewerCache';
import { findActiveScopedRole, personBelongsToContext } from './leadership';
import { activeMute } from './sanctions';

/**
 * Phase 3M.1: a person has access to a Community's conversation if EITHER
 * relationship holds — an ACTIVE CommunityMembership for that exact
 * Community, OR an ACTIVE SCOPED_LEADER RoleAssignment for that exact
 * Community. These two relationships are never merged into one check or
 * one stored record: a Community Leader who ends their role but remains an
 * active member keeps access purely because personBelongsToContext still
 * holds, and a member who becomes inactive but is also an active leader
 * keeps access purely because findActiveScopedRole still holds. Both
 * checks are re-evaluated on every call — never cached.
 */
export async function hasConversationAccess(personId: string, communityId: string): Promise<boolean> {
  const [isMember, leaderRole, centralAdmin] = await Promise.all([
    personBelongsToContext(personId, 'COMMUNITY', communityId),
    findActiveScopedRole(personId, 'COMMUNITY', communityId),
    // The central admin's own member profile opens every assembly.
    isCentralAdminPerson(personId),
  ]);
  return isMember || Boolean(leaderRole) || centralAdmin;
}

/**
 * Community Posting Policy — whether personId may CREATE a new message in
 * communityId's conversation right now, given that Community's current
 * postingPolicy. This is the ONLY place postingPolicy is ever consulted —
 * read access (hasConversationAccess above), unread counts, "delete for
 * me", and moderation are all completely untouched by this value.
 *
 * EVERYONE: identical to the pre-existing hasConversationAccess check — an
 * active member or an active exact-Community SCOPED_LEADER. LEADERS_ONLY:
 * narrows this to isCommunityAdministrator alone (an ACTIVE SCOPED_LEADER
 * RoleAssignment for this EXACT Community — the same exact-match check
 * already used for message moderation, never inherited from a parent/child
 * Community and never satisfied by a role held in a different Community).
 * Returns false for a nonexistent Community — callers are expected to have
 * already confirmed existence via contextTargetExists.
 */
export type PostKind = 'text' | 'voice' | 'any';

export async function canPostCommunityMessage(personId: string, communityId: string, kind: PostKind = 'any'): Promise<boolean> {
  return (await postingBlock(personId, communityId, kind)) === null;
}

/**
 * Why personId may not post here now (null when they may). `kind` is what they are sending: a voice note ('voice'), anything
 * else ('text': text, photos, files), or not known yet ('any': the writing box, typing). The central admin always may.
 */
export async function postingBlock(personId: string, communityId: string, kind: PostKind = 'any'): Promise<PostingBlock | null> {
  // Asked together, then decided in the order below.
  const [community, standing] = await Promise.all([prisma.community.findUnique({ where: { id: communityId }, select: { postingPolicy: true } }), standingIn(personId, communityId)]);
  return postingBlockOf(community?.postingPolicy ?? null, standing, kind);
}
export type PostingBlock = 'NOT_FOUND' | 'MUTED' | 'STOPPED' | 'AGREEMENT' | 'ADMIN_ONLY' | 'VOICE_ONLY' | 'LEADERS_ONLY' | 'NO_ACCESS';

/** Where a person stands in an assembly right now, read in one go: what they may see and do there follows from it. */
export async function standingIn(personId: string, communityId: string) {
  const [central, role, membership, mute, mustAgree] = await Promise.all([
    isCentralAdminPerson(personId),
    findActiveScopedRole(personId, 'COMMUNITY', communityId),
    prisma.communityMembership.findUnique({ where: { personId_communityId: { personId, communityId } }, select: { status: true, joinedAt: true } }),
    activeMute(personId, communityId),
    agreementRequired(personId, communityId),
  ]);
  return {
    central,
    /** As hasConversationAccess and isCommunityAdministrator. */
    access: membership?.status === 'ACTIVE' || Boolean(role) || central,
    administrator: Boolean(role) || central,
    joinedAt: membership?.joinedAt ?? null,
    mute,
    mustAgree,
  };
}
export type Standing = Awaited<ReturnType<typeof standingIn>>;

/** The same for reading a chat, kept for a moment (viewerCache.ts). Never for deciding whether somebody may write. */
export const standingToRead = (personId: string, communityId: string) => aboutPerson(`standing:${personId}:${communityId}`, () => standingIn(personId, communityId));
/** From when this person sees the chat, for reading it (kept with their standing). */
export const cutoffToRead = (s: Standing, personId: string, conversationId: string, newMemberHistoryFrom: Date | null) =>
  aboutPerson(`cutoff:${personId}:${conversationId}:${newMemberHistoryFrom?.getTime() ?? ''}`, () => historyCutoffOf(s, conversationId, newMemberHistoryFrom));

export function postingBlockOf(postingPolicy: string | null, s: Standing, kind: PostKind = 'any'): PostingBlock | null {
  if (postingPolicy === null) return 'NOT_FOUND';
  if (s.central) return null;
  // A muted or stopped person can read but not write (see lib/sanctions.ts).
  if (s.mute) return s.mute.silent ? 'STOPPED' : 'MUTED';
  // A new member who has not yet agreed to the assembly's rules can read and react, but not post or reply.
  if (s.mustAgree) return 'AGREEMENT';
  // The central admin's switch: only the central admin posts, or only voice notes go through.
  if (postingPolicy === 'ADMIN_ONLY') return 'ADMIN_ONLY';
  if (postingPolicy === 'VOICE_ONLY' && kind === 'text') return 'VOICE_ONLY';
  if (postingPolicy === 'LEADERS_ONLY') return s.administrator ? null : 'LEADERS_ONLY';
  return s.access ? null : 'NO_ACCESS';
}

/**
 * Every Community has exactly one Conversation (Conversation.communityId is
 * unique). A new Community gets one eagerly, in the same transaction as its
 * creation (see adminCommunities.ts). This lazily creates one for any
 * Community that predates Phase 3M.1, the first time its conversation is
 * accessed — `upsert` makes this race-safe under the same unique
 * constraint, so concurrent callers can never create two.
 */
export async function getOrCreateConversation(communityId: string) {
  // Almost always there already: a plain look is lighter than an upsert.
  const existing = await prisma.conversation.findUnique({ where: { communityId } });
  if (existing) return existing;
  return prisma.conversation.upsert({
    where: { communityId },
    create: { communityId },
    update: {},
  });
}

/**
 * Phase 3M.7 — read-state helpers. A LAST-READ CURSOR (lastReadAt), not a
 * per-message flag like AnnouncementRead: a Conversation is a continuous
 * stream, so tracking "has this Person read THIS message" per message
 * would grow without bound. Never consulted by hasConversationAccess — a
 * read row is state about what a Person has seen, never proof of what they
 * may see.
 */

/**
 * Advances personId's read cursor for this conversation to `upTo`, but
 * never moves it backwards — a stale/out-of-order client request can never
 * regress an already-later cursor. Idempotent: repeating the same `upTo`
 * (or an older one) is a safe no-op once the cursor already covers it.
 */
export async function markCommunityConversationRead(personId: string, conversationId: string, upTo: Date): Promise<void> {
  const advanced = await prisma.communityConversationRead.updateMany({
    where: { personId, conversationId, lastReadAt: { lt: upTo } },
    data: { lastReadAt: upTo },
  });
  if (advanced.count > 0) return;
  // Either no row exists yet (first-ever read), or one exists whose cursor
  // is already >= upTo (a stale request) — upsert's `create` only fires in
  // the former case; its `update: {}` is a deliberate no-op in the latter,
  // so the existing (later) cursor is never overwritten.
  await prisma.communityConversationRead.upsert({
    where: { personId_conversationId: { personId, conversationId } },
    create: { personId, conversationId, lastReadAt: upTo },
    update: {},
  });
}

/**
 * Number of messages in this conversation newer than personId's read
 * cursor, excluding personId's own messages (a Person's own newly sent
 * message is never counted as "unread" for themselves). No cursor row at
 * all means everything (other than the Person's own messages) is unread.
 */
export async function getCommunityConversationUnreadCount(personId: string, conversationId: string, communityId: string, knownCutoff?: Date | null): Promise<number> {
  const [read, cutoff] = await Promise.all([
    prisma.communityConversationRead.findUnique({ where: { personId_conversationId: { personId, conversationId } } }),
    // A caller that has already worked the cutoff out passes it on.
    knownCutoff !== undefined ? knownCutoff : historyCutoffFor(personId, communityId, conversationId),
  ]);
  return prisma.message.count({
    where: {
      conversationId,
      kind: 'USER',
      senderPersonId: { not: personId },
      AND: [...(read ? [{ createdAt: { gt: read.lastReadAt } }] : []), ...(cutoff ? [{ createdAt: { gte: cutoff } }] : [])],
    },
  });
}

/** The same count for all of a person's assemblies together (by community id), in a handful of questions whatever their number. */
export async function getCommunityConversationUnreadCounts(personId: string, conversations: { id: string; communityId: string }[]): Promise<Map<string, number>> {
  if (conversations.length === 0) return new Map();
  const [reads, cutoffs] = await Promise.all([
    prisma.communityConversationRead.findMany({ where: { personId, conversationId: { in: conversations.map((c) => c.id) } }, select: { conversationId: true, lastReadAt: true } }),
    historyCutoffsFor(personId, conversations),
  ]);
  const readAt = new Map(reads.map((r) => [r.conversationId, r.lastReadAt]));
  const rows = await prisma.message.groupBy({
    by: ['conversationId'],
    where: {
      kind: 'USER',
      senderPersonId: { not: personId },
      OR: conversations.map((c) => {
        const read = readAt.get(c.id);
        const cutoff = cutoffs.get(c.id);
        return { conversationId: c.id, AND: [...(read ? [{ createdAt: { gt: read } }] : []), ...(cutoff ? [{ createdAt: { gte: cutoff } }] : [])] };
      }),
    },
    _count: { _all: true },
  });
  const byConversation = new Map(rows.map((r) => [r.conversationId, r._count._all]));
  return new Map(conversations.map((c) => [c.communityId, byConversation.get(c.id) ?? 0]));
}

/** How many earlier messages a newcomer to an assembly sees. */
export const NEW_MEMBER_HISTORY_MESSAGES = 30;

/**
 * "Last 30 messages for newcomers": someone who joins an assembly sees the
 * 30 latest messages from before they joined, plus everything since — not
 * years of history, but not an empty chat either (the unread badge then shows
 * there are messages waiting). Returns the createdAt from which messages are
 * shown, or null when everything is shown:
 *  - the central admin and the assembly's leaders always see everything;
 *  - members who joined before the rule was introduced
 *    (Settings.newMemberHistoryFrom) keep their full history;
 *  - when fewer than 30 earlier messages exist, everything is shown.
 */
export async function historyCutoffFor(personId: string, communityId: string, conversationId: string): Promise<Date | null> {
  return (await historyCutoffsFor(personId, [{ id: conversationId, communityId }])).get(conversationId) ?? null;
}

/** The same for several assemblies at once, by conversation id (an assembly that shows everything is null). */
export async function historyCutoffsFor(personId: string, conversations: { id: string; communityId: string }[]): Promise<Map<string, Date | null>> {
  const communityId = { in: conversations.map((c) => c.communityId) };
  const [central, leads, memberships, settings] = await Promise.all([
    isCentralAdminPerson(personId),
    prisma.roleAssignment.findMany({ where: { personId, roleType: 'SCOPED_LEADER', status: 'ACTIVE', communityId }, select: { communityId: true } }),
    prisma.communityMembership.findMany({ where: { personId, communityId }, select: { communityId: true, joinedAt: true } }),
    prisma.settings.findUnique({ where: { id: 'singleton' }, select: { newMemberHistoryFrom: true } }),
  ]);
  const led = new Set(leads.map((l) => l.communityId));
  const joinedAt = new Map(memberships.map((m) => [m.communityId, m.joinedAt]));
  const entries = await Promise.all(
    conversations.map(async (c): Promise<[string, Date | null]> => {
      const joined = joinedAt.get(c.communityId);
      if (central || led.has(c.communityId) || !joined) return [c.id, null];
      if (settings && joined < settings.newMemberHistoryFrom) return [c.id, null];
      return [c.id, await oldestShownBefore(c.id, joined)];
    }),
  );
  return new Map(entries);
}

/** The same rule when the person's standing is already known. */
export async function historyCutoffOf(s: Standing, conversationId: string, newMemberHistoryFrom: Date | null): Promise<Date | null> {
  if (s.administrator || !s.joinedAt) return null;
  if (newMemberHistoryFrom && s.joinedAt < newMemberHistoryFrom) return null;
  return oldestShownBefore(conversationId, s.joinedAt);
}

async function oldestShownBefore(conversationId: string, joinedAt: Date): Promise<Date | null> {
  const oldestShown = await prisma.message.findMany({
    where: { conversationId, createdAt: { lt: joinedAt }, deletedAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: NEW_MEMBER_HISTORY_MESSAGES - 1,
    take: 1,
    select: { createdAt: true },
  });
  return oldestShown[0]?.createdAt ?? null;
}

/**
 * Phase 3M.8C — a Person's own "delete for me" visibility preference,
 * restricted to their OWN messages only (senderPersonId === personId is
 * checked by the caller, e.g. communityConversations.ts, before this is
 * ever invoked — this function itself does not re-check ownership, so it
 * must never be called for a message the caller doesn't already know
 * belongs to that Person). Upsert makes repeating the action a safe no-op
 * (the unique (messageId, personId) constraint is what actually enforces
 * idempotency). Never touches Message.deletedAt/deletedByPersonId, and
 * never recorded as a moderation audit event — this is a personal
 * preference, not a deletion of the shared Message.
 */
export async function hideMessageForPerson(personId: string, messageId: string): Promise<void> {
  await prisma.messageHiddenForPerson.upsert({
    where: { messageId_personId: { messageId, personId } },
    create: { messageId, personId },
    update: {},
  });
}
