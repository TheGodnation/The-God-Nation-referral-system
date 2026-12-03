import { agreementRequired } from './assemblyAgreement';
import { isCentralAdminPerson } from './centralAdmin';
import { prisma } from './prisma';
import { findActiveScopedRole, personBelongsToContext, isCommunityAdministrator } from './leadership';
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
export async function postingBlock(personId: string, communityId: string, kind: PostKind = 'any'): Promise<'NOT_FOUND' | 'MUTED' | 'STOPPED' | 'AGREEMENT' | 'ADMIN_ONLY' | 'VOICE_ONLY' | 'LEADERS_ONLY' | 'NO_ACCESS' | null> {
  const community = await prisma.community.findUnique({ where: { id: communityId }, select: { postingPolicy: true } });
  if (!community) return 'NOT_FOUND';
  if (await isCentralAdminPerson(personId)) return (await hasConversationAccess(personId, communityId)) ? null : 'NO_ACCESS';
  // A muted or stopped person can read but not write (see lib/sanctions.ts).
  const mute = await activeMute(personId, communityId);
  if (mute) return mute.silent ? 'STOPPED' : 'MUTED';
  // A new member who has not yet agreed to the assembly's rules can read and react, but not post or reply.
  if (await agreementRequired(personId, communityId)) return 'AGREEMENT';
  // The central admin's switch: only the central admin posts, or only voice notes go through.
  if (community.postingPolicy === 'ADMIN_ONLY') return 'ADMIN_ONLY';
  if (community.postingPolicy === 'VOICE_ONLY' && kind === 'text') return 'VOICE_ONLY';
  if (community.postingPolicy === 'LEADERS_ONLY') {
    return (await isCommunityAdministrator(personId, communityId)) ? null : 'LEADERS_ONLY';
  }
  return (await hasConversationAccess(personId, communityId)) ? null : 'NO_ACCESS';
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
export async function getCommunityConversationUnreadCount(personId: string, conversationId: string, communityId: string): Promise<number> {
  const [read, cutoff] = await Promise.all([
    prisma.communityConversationRead.findUnique({ where: { personId_conversationId: { personId, conversationId } } }),
    historyCutoffFor(personId, communityId, conversationId),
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
  if (await isCommunityAdministrator(personId, communityId)) return null;
  const [membership, settings] = await Promise.all([
    prisma.communityMembership.findUnique({ where: { personId_communityId: { personId, communityId } }, select: { joinedAt: true } }),
    prisma.settings.findUnique({ where: { id: 'singleton' }, select: { newMemberHistoryFrom: true } }),
  ]);
  if (!membership) return null;
  if (settings && membership.joinedAt < settings.newMemberHistoryFrom) return null;
  const oldestShown = await prisma.message.findMany({
    where: { conversationId, createdAt: { lt: membership.joinedAt }, deletedAt: null },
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
