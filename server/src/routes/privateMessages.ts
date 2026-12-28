import { MAX_MESSAGE_CHARS } from '../lib/textLimits';
import { reactorList } from '../lib/reactionList';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { getCommunityConversationUnreadCounts, markCommunityConversationRead } from '../lib/communityConversation';
import { prisma } from '../lib/prisma';
import { badgeOf, centralAdminAmong } from '../lib/centralAdmin';
import { asyncHandler } from '../lib/asyncHandler';
import { requireCsrf } from '../lib/csrf';
import {
  messageSendLimiter,
  communityConversationReadLimiter,
  attachmentUploadAuthorizeLimiter,
  attachmentDownloadLimiter,
  messageReactionLimiter,
  typingLimiter,
  messageHideLimiter,
  chatSearchLimiter,
} from '../lib/rateLimit';
import { isStorageConfigured, createUploadUrl, createDownloadUrl, headObject } from '../lib/storage';
import {
  isAllowedAttachmentMime,
  maxBytesForMime,
  isValidOriginalFilename,
  generatePrivateAttachmentStorageKey,
  isStorageKeyForPrivateConversation,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ORIGINAL_FILENAME_LENGTH,
  MAX_THUMB_DATA_URL_LENGTH,
  MAX_PDF_PAGE_COUNT,
  THUMB_DATA_URL_PATTERN,
} from '../lib/attachmentPolicy';
import { profilePhotoPath } from '../lib/profilePhoto';
import { isCentralAdminPerson } from '../lib/centralAdmin';
import { coordinatorCard } from '../lib/coordinatorCard';
import { pokePrivateConversation } from '../lib/liveLine';
import { isOnline, setTyping, clearTyping, whoIsTyping, whoIsRecording, type TickStatus } from '../lib/presence';
import { parsePagination, paginatedResult } from '../lib/pagination';
import { notifyPrivateMessageReceived, notifyPostLiked } from '../lib/notifications';
import {
  resolvePrivateMessagingActor,
  resolvePrivateConversationRole,
  getPrivateConversationUnreadCount,
  getPrivateConversationUnreadCounts,
  markPrivateConversationRead,
  type PrivateMessagingActor,
} from '../lib/privateMessaging';
import { isBlockedEitherWay } from '../lib/social';
import { EDIT_WINDOW_MS, UNSEND_WINDOW_MS, editMessageSchema, searchQuerySchema } from '../lib/chatActions';
import { currentAttachmentId } from '../lib/audioConvert';

declare global {
  namespace Express {
    interface Request {
      // The acting Person or User for Private Messaging purposes, set only
      // by requirePrivateMessagingActor below — never derived from client
      // input. Unlike every other conversation surface in this codebase,
      // Admin IS resolved here (as a User, never a Person) — see
      // lib/privateMessaging.ts's own comment on why this feature alone
      // needs Admin to be a genuine two-way participant.
      privateMessagingActor?: PrivateMessagingActor;
    }
  }
}

async function requirePrivateMessagingActor(req: Request, res: Response, next: NextFunction) {
  const actor = await resolvePrivateMessagingActor(req);
  if (!actor) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  req.privateMessagingActor = actor;
  next();
}

const router = Router();

router.use(requirePrivateMessagingActor);

type OtherParty =
  | { otherPartyType: 'CENTRAL_AUTHORITY' }
  | {
      otherPartyType: 'LEADER' | 'MEMBER';
      otherPartyName: string | null;
      otherPartyPersonId: string;
      otherPartyPhotoUrl: string | null;
      /** "NATIONAL_COORDINATOR" when the other side is the central admin. */
      otherPartyBadge?: 'NATIONAL_COORDINATOR' | null;
      /** Only for the organization side (a leader or the coordinator), so they know which language to write in. */
      otherPartyLanguage?: 'en' | 'fr';
    };

const photoSelect = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } as const;

// WhatsApp-style quick reactions (same list as group chat).
const ALLOWED_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

type ReactionRow = { emoji: string; personId: string | null; userId: string | null };

function isActorRow(actor: PrivateMessagingActor, row: { personId: string | null; userId: string | null }) {
  return actor.type === 'PERSON' ? row.personId === actor.personId : row.userId === actor.userId;
}

function summarizeReactions(rows: ReactionRow[], actor: PrivateMessagingActor) {
  return ALLOWED_REACTIONS.filter((e) => rows.some((r) => r.emoji === e)).map((emoji) => {
    const mine = rows.filter((r) => r.emoji === emoji);
    return { emoji, count: mine.length, mine: mine.some((r) => isActorRow(actor, r)) };
  });
}

function isOwnMessage(actor: PrivateMessagingActor, m: { senderPersonId: string | null; senderUserId: string | null }) {
  return actor.type === 'PERSON' ? m.senderPersonId === actor.personId : m.senderUserId === actor.userId;
}

/** ✓ / ✓✓ / blue ✓✓ on a message, from when the other side last read the chat and last had the app open. */
function tickOf(createdAt: Date, readAt: Date | null, lastSeenAt: Date | null): TickStatus {
  const t = createdAt.getTime();
  if (readAt && readAt.getTime() >= t) return 'read';
  if (lastSeenAt && lastSeenAt.getTime() >= t) return 'delivered';
  return 'sent';
}

/** The other side of a conversation: when they last read it and (for a
 * person) when their app was last open — for ✓ / ✓✓ / blue ✓✓. */
async function otherSide(
  actor: PrivateMessagingActor,
  conversation: { id: string; memberPersonId: string; initiatorUserId: string | null; initiatorPersonId: string | null },
) {
  const iAmMember = actor.type === 'PERSON' && actor.personId === conversation.memberPersonId;
  const otherPersonId = iAmMember ? conversation.initiatorPersonId : conversation.memberPersonId;
  const otherUserId = iAmMember ? conversation.initiatorUserId : null;
  const [read, person] = await Promise.all([
    otherPersonId
      ? prisma.privateConversationRead.findUnique({ where: { personId_conversationId: { personId: otherPersonId, conversationId: conversation.id } } })
      : otherUserId
        ? prisma.privateConversationRead.findUnique({ where: { userId_conversationId: { userId: otherUserId, conversationId: conversation.id } } })
        : null,
    otherPersonId ? prisma.person.findUnique({ where: { id: otherPersonId }, select: { lastSeenAt: true } }) : null,
  ]);
  const readAt = read?.lastReadAt ?? null;
  const lastSeenAt = person?.lastSeenAt ?? null;
  return {
    otherPersonId,
    readAt,
    lastSeenAt,
    statusOf: (createdAt: Date): TickStatus => tickOf(createdAt, readAt, lastSeenAt),
  };
}

function typingKey(conversationId: string) {
  return `private:${conversationId}`;
}

function actorKey(actor: PrivateMessagingActor) {
  return actor.type === 'PERSON' ? actor.personId : `user:${actor.userId}`;
}

async function resolveOtherParty(
  role: 'MEMBER' | 'INITIATOR',
  conversation: { memberPersonId: string; initiatorUserId: string | null; initiatorPersonId: string | null },
): Promise<OtherParty> {
  if (role === 'MEMBER') {
    if (conversation.initiatorUserId) return { otherPartyType: 'CENTRAL_AUTHORITY' };
    const initiatorId = conversation.initiatorPersonId!;
    const [person, roleCount] = await Promise.all([
      prisma.person.findUnique({ where: { id: initiatorId }, select: photoSelect }),
      prisma.roleAssignment.count({ where: { personId: initiatorId, status: 'ACTIVE' } }),
    ]);
    // A conversation started by another member (friends / same group) is
    // shown as with a member; one started by a leader as with a leader.
    return {
      otherPartyType: roleCount > 0 ? 'LEADER' : 'MEMBER',
      otherPartyName: person?.name ?? null,
      otherPartyPersonId: initiatorId,
      otherPartyPhotoUrl: person ? profilePhotoPath(person) : null,
      otherPartyBadge: badgeOf(await centralAdminAmong([initiatorId]), initiatorId),
    };
  }
  const person = await prisma.person.findUnique({ where: { id: conversation.memberPersonId }, select: { ...photoSelect, preferredLanguage: true } });
  return {
    otherPartyType: 'MEMBER',
    otherPartyName: person?.name ?? null,
    otherPartyPersonId: conversation.memberPersonId,
    otherPartyPhotoUrl: person ? profilePhotoPath(person) : null,
    otherPartyLanguage: person?.preferredLanguage === 'fr' ? 'fr' : 'en',
  };
}

// GET /api/private-messages/unread-summary — the red number on the "Assembly chat" tab (asked by the founder on 15 December 2026):
// how many new messages wait in all the caller's assemblies and in all their private chats, and in which assembly. Light enough
// to be asked every minute from any page. The same counting as the Chats page uses; a person only ever sees their own numbers.
router.get('/unread-summary', asyncHandler(async (req, res) => {
  const actor = req.privateMessagingActor!;
  const where =
    actor.type === 'PERSON'
      ? { OR: [{ memberPersonId: actor.personId }, { initiatorPersonId: actor.personId }] }
      : { initiatorUserId: actor.userId };
  // Each kind is asked at once, not chat by chat: this number is wanted on every page.
  const privateCounts = async () => {
    const chats = await prisma.privateConversation.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300, select: { id: true } });
    return [...(await getPrivateConversationUnreadCounts(actor, chats.map((c) => c.id))).values()];
  };
  const groups: Record<string, number> = {};
  const groupCounts = async () => {
    if (actor.type !== 'PERSON') return;
    const memberships = await prisma.communityMembership.findMany({ where: { personId: actor.personId, status: 'ACTIVE' }, select: { communityId: true } });
    const convs = await prisma.conversation.findMany({ where: { communityId: { in: memberships.map((m) => m.communityId) } }, select: { id: true, communityId: true } });
    const counts = await getCommunityConversationUnreadCounts(actor.personId, convs);
    for (const m of memberships) {
      const n = counts.get(m.communityId) ?? 0;
      if (n > 0) groups[m.communityId] = n;
    }
  };
  const [waiting] = await Promise.all([privateCounts(), groupCounts()]);
  const privateTotal = waiting.reduce((a, b) => a + b, 0);
  const privateChats = waiting.filter((n) => n > 0).length;
  const groupsTotal = Object.values(groups).reduce((a, b) => a + b, 0);
  // "chats": how many chats (assemblies and private chats) have something new. This is the number on the app's icon (like WhatsApp:
  // chats with news, never the count of messages, which can be hundreds).
  res.json({ groups, groupsTotal, privateTotal, total: groupsTotal + privateTotal, chats: Object.keys(groups).length + privateChats });
}));

// GET /api/private-messages/coordinator-card — the card that drops down on any page: the newest thing the National Coordinator wrote
// themselves to this person that they have not read (the automatic messages never bring it up). Small, so it can be asked every
// minute. Private messages are never sent to the translation service, so the words are shown as written.
router.get('/coordinator-card', asyncHandler(async (req, res) => {
  const actor = req.privateMessagingActor!;
  res.json({ card: actor.type === 'PERSON' ? await coordinatorCard(actor.personId) : null });
}));

// POST /api/private-messages/read-all — "Mark all as read": every assembly chat and every private chat of the caller is read up to now.
// Only the caller's own read marks change; nothing is deleted or sent.
router.post('/read-all', communityConversationReadLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const actor = req.privateMessagingActor!;
  const now = new Date();
  const where =
    actor.type === 'PERSON'
      ? { OR: [{ memberPersonId: actor.personId }, { initiatorPersonId: actor.personId }] }
      : { initiatorUserId: actor.userId };
  const chats = await prisma.privateConversation.findMany({ where, select: { id: true }, take: 1000 });
  for (const c of chats) await markPrivateConversationRead(actor, c.id, now);
  let groups = 0;
  if (actor.type === 'PERSON') {
    const memberships = await prisma.communityMembership.findMany({ where: { personId: actor.personId, status: 'ACTIVE' }, select: { communityId: true } });
    for (const m of memberships) {
      const conv = await prisma.conversation.findUnique({ where: { communityId: m.communityId }, select: { id: true } });
      if (!conv) continue;
      await markCommunityConversationRead(actor.personId, conv.id, now);
      groups += 1;
    }
  }
  res.json({ ok: true, privateChats: chats.length, groups });
}));

// GET /api/private-messages/conversations — every PrivateConversation the
// caller currently participates in (either side), newest-activity-first,
// page-based pagination. Never returns another Person's/User's
// conversations — the WHERE clause is always keyed off the server-resolved
// actor identity, never a client-supplied filter.
router.get('/conversations', asyncHandler(async (req, res) => {
  const actor = req.privateMessagingActor!;
  const { page, pageSize, skip, take } = parsePagination(req);

  const where =
    actor.type === 'PERSON'
      ? { OR: [{ memberPersonId: actor.personId }, { initiatorPersonId: actor.personId }] }
      : { initiatorUserId: actor.userId };
  const mine =
    actor.type === 'PERSON'
      ? Prisma.sql`(c."memberPersonId" = ${actor.personId} OR c."initiatorPersonId" = ${actor.personId})`
      : Prisma.sql`c."initiatorUserId" = ${actor.userId}`;

  // Newest ACTIVITY first (the time of the last message, or of the start of the chat when nothing was said yet) —
  // not newest-started first: a chat begun long ago but talked in today must be on the first page, and every
  // older chat is one "Show older chats" tap away. There is no limit on how many chats or messages are kept.
  const [total, ordered] = await Promise.all([
    prisma.privateConversation.count({ where }),
    prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT c."id" FROM "PrivateConversation" c
      WHERE ${mine}
      ORDER BY COALESCE((SELECT MAX(m."createdAt") FROM "PrivateMessage" m WHERE m."conversationId" = c."id"), c."createdAt") DESC, c."id" DESC
      OFFSET ${skip} LIMIT ${take}`),
  ]);
  const byId = new Map((await prisma.privateConversation.findMany({ where: { id: { in: ordered.map((r) => r.id) } } })).map((c) => [c.id, c]));
  const conversations = ordered.map((r) => byId.get(r.id)).filter((c): c is NonNullable<typeof c> => !!c);

  // Everything the rows need is asked once for the whole page, never once per chat.
  const ids = conversations.map((c) => c.id);
  const roleOf = new Map(conversations.map((c) => [c.id, resolvePrivateConversationRole(actor, c)!]));
  const otherPersonOf = (c: (typeof conversations)[number]) => (roleOf.get(c.id) === 'MEMBER' ? c.initiatorPersonId : c.memberPersonId);
  const otherPersonIds = [...new Set(conversations.map(otherPersonOf).filter((x): x is string => Boolean(x)))];
  const starterIds = [...new Set(conversations.filter((c) => roleOf.get(c.id) === 'MEMBER').map((c) => c.initiatorPersonId).filter((x): x is string => Boolean(x)))];
  const actorKeyNow = actorKeyOf(actor);
  const [people, starterRoles, coordinators, unread, lastIds, reads] = await Promise.all([
    prisma.person.findMany({ where: { id: { in: otherPersonIds } }, select: { ...photoSelect, preferredLanguage: true, lastSeenAt: true } }),
    prisma.roleAssignment.findMany({ where: { personId: { in: starterIds }, status: 'ACTIVE' }, select: { personId: true }, distinct: ['personId'] }),
    centralAdminAmong(starterIds),
    getPrivateConversationUnreadCounts(actor, ids),
    ids.length === 0
      ? []
      : prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
          SELECT l."id" FROM unnest(ARRAY[${Prisma.join(ids)}]::text[]) AS chat("id")
          CROSS JOIN LATERAL (
            SELECT m."id" FROM "PrivateMessage" m
            WHERE m."conversationId" = chat."id"
              AND NOT EXISTS (SELECT 1 FROM "PrivateMessageHidden" h WHERE h."messageId" = m."id" AND h."actorKey" = ${actorKeyNow})
            ORDER BY m."createdAt" DESC, m."id" DESC LIMIT 1) l`),
    prisma.privateConversationRead.findMany({ where: { conversationId: { in: ids } }, select: { conversationId: true, personId: true, userId: true, lastReadAt: true } }),
  ]);
  const lastMessages = await prisma.privateMessage.findMany({
    where: { id: { in: lastIds.map((r) => r.id) } },
    include: { attachments: { select: { mimeType: true }, take: 1 } },
  });
  const personById = new Map(people.map((x) => [x.id, x]));
  const withRole = new Set(starterRoles.map((r) => r.personId));
  const lastOf = new Map(lastMessages.map((m) => [m.conversationId, m]));

  const items = conversations.map((c) => {
    const role = roleOf.get(c.id)!;
    const otherId = otherPersonOf(c);
    const person = otherId ? personById.get(otherId) : undefined;
    let otherParty: OtherParty;
    if (role === 'MEMBER' && c.initiatorUserId) otherParty = { otherPartyType: 'CENTRAL_AUTHORITY' };
    else {
      const shared = { otherPartyName: person?.name ?? null, otherPartyPersonId: otherId!, otherPartyPhotoUrl: person ? profilePhotoPath(person) : null };
      otherParty =
        role === 'MEMBER'
          ? // Started by another member (friends, same group): shown as a member; started by a leader: as a leader.
            { otherPartyType: withRole.has(otherId!) ? 'LEADER' : 'MEMBER', ...shared, otherPartyBadge: badgeOf(coordinators, otherId) }
          : { otherPartyType: 'MEMBER', ...shared, otherPartyLanguage: person?.preferredLanguage === 'fr' ? 'fr' : 'en' };
    }
    // The newest message, for the WhatsApp-style chat list preview.
    const last = lastOf.get(c.id);
    const own = last ? isOwnMessage(actor, last) : false;
    const readAt = reads.find((r) => r.conversationId === c.id && (otherId ? r.personId === otherId : r.userId === c.initiatorUserId))?.lastReadAt ?? null;
    const lastMessage = last
      ? {
          body: last.deletedAt ? null : last.body,
          deleted: Boolean(last.deletedAt),
          attachmentMimeType: last.deletedAt ? null : last.attachments[0]?.mimeType ?? null,
          isOwn: own,
          createdAt: last.createdAt,
          status: own ? tickOf(last.createdAt, readAt, person?.lastSeenAt ?? null) : undefined,
        }
      : null;
    return { id: c.id, createdAt: c.createdAt, ...otherParty, unreadCount: unread.get(c.id) ?? 0, lastMessage };
  });

  res.json(paginatedResult(items, total, page, pageSize));
}));

const DEFAULT_MESSAGE_PAGE_SIZE = 30;
const MAX_MESSAGE_PAGE_SIZE = 50;

const listMessagesQuerySchema = z.object({
  before: z.string().optional(),
  // Light polling: only messages newer than this one, plus `recent` changes.
  after: z.string().optional(),
  limit: z.coerce.number().int().min(1).optional(),
});

async function loadAuthorizedConversation(req: Request, res: Response) {
  const { id } = req.params;
  const actor = req.privateMessagingActor!;
  const conversation = await prisma.privateConversation.findUnique({ where: { id } });
  if (!conversation) {
    res.status(404).json({ error: 'Conversation not found.' });
    return null;
  }
  const role = resolvePrivateConversationRole(actor, conversation);
  if (!role) {
    // 404, never 403 — a non-participant can never distinguish a real
    // conversation they don't belong to from one that doesn't exist.
    res.status(404).json({ error: 'Conversation not found.' });
    return null;
  }
  return { conversation, role };
}

// GET /api/private-messages/conversations/:id/messages — cursor-paginated,
// newest-first internally, returned oldest-first for direct rendering —
// identical convention to communityConversations.ts / headquartersPosts.ts.
// `before` must be a message id that actually belongs to THIS conversation.
router.get('/conversations/:id/messages', asyncHandler(async (req, res) => {
  const loaded = await loadAuthorizedConversation(req, res);
  if (!loaded) return;
  const { conversation, role } = loaded;
  const actor = req.privateMessagingActor!;

  const parsed = listMessagesQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid pagination parameters.' });
  }
  const limit = Math.min(parsed.data.limit ?? DEFAULT_MESSAGE_PAGE_SIZE, MAX_MESSAGE_PAGE_SIZE);

  let cursor: { createdAt: Date; id: string } | null = null;
  if (parsed.data.before) {
    const cursorMessage = await prisma.privateMessage.findUnique({ where: { id: parsed.data.before } });
    if (!cursorMessage || cursorMessage.conversationId !== conversation.id) {
      return res.status(400).json({ error: 'Invalid pagination cursor.' });
    }
    cursor = { createdAt: cursorMessage.createdAt, id: cursorMessage.id };
  }
  let afterCursor: { createdAt: Date; id: string } | null = null;
  if (parsed.data.after && !parsed.data.before) {
    const afterMessage = await prisma.privateMessage.findUnique({ where: { id: parsed.data.after } });
    if (!afterMessage || afterMessage.conversationId !== conversation.id) {
      return res.status(400).json({ error: 'Invalid pagination cursor.' });
    }
    afterCursor = { createdAt: afterMessage.createdAt, id: afterMessage.id };
  }

  const rows = await prisma.privateMessage.findMany({
    where: {
      conversationId: conversation.id,
      NOT: { hiddenFor: { some: { actorKey: actorKeyOf(actor) } } },
      ...(cursor
        ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] }
        : {}),
      ...(afterCursor
        ? { OR: [{ createdAt: { gt: afterCursor.createdAt } }, { createdAt: afterCursor.createdAt, id: { gt: afterCursor.id } }] }
        : {}),
    },
    orderBy: afterCursor ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: {
      attachments: { select: { id: true, originalFilename: true, mimeType: true, byteSize: true, thumbDataUrl: true, pageCount: true, durationMs: true } },
      replyTo: {
        select: { id: true, body: true, deletedAt: true, senderPersonId: true, senderUserId: true, attachments: { select: { mimeType: true }, take: 1 } },
      },
      reactions: { select: { emoji: true, personId: true, userId: true } },
    },
  });

  const hasMore = afterCursor ? false : rows.length > limit;
  const newerOverflow = afterCursor ? rows.length > limit : undefined;
  const page = afterCursor ? rows.slice(0, limit) : rows.slice(0, limit).reverse();
  const [otherParty, unreadCount, side] = await Promise.all([
    resolveOtherParty(role, conversation),
    getPrivateConversationUnreadCount(actor, conversation),
    otherSide(actor, conversation),
  ]);

  res.json({
    items: page.map((m) => ({
      id: m.id,
      // Deliberately no per-message sender name/label: a private
      // conversation only ever has 2 sides, and the client already knows
      // the "other party" label from this same response — isOwn alone is
      // sufficient (unlike Community/Headquarters messages, which can have
      // many distinct senders and so need a per-message name).
      isOwn: isOwnMessage(actor, m),
      // "This message was deleted": the text, files and reactions of a
      // message deleted for everyone are never sent again.
      body: m.deletedAt ? null : m.body,
      createdAt: m.createdAt,
      deleted: Boolean(m.deletedAt),
      deletedBySender: Boolean(m.deletedAt),
      edited: !m.deletedAt && Boolean(m.editedAt),
      forwarded: !m.deletedAt && m.forwarded,
      attachments: m.deletedAt
        ? []
        : m.attachments.map((a) => ({
            id: a.id,
            originalFilename: a.originalFilename,
            mimeType: a.mimeType,
            byteSize: a.byteSize,
            thumb: a.thumbDataUrl ?? undefined,
            pageCount: a.pageCount ?? undefined,
            durationMs: a.durationMs ?? undefined,
          })),
      replyTo:
        m.replyTo && !m.deletedAt
          ? {
              id: m.replyTo.id,
              isOwn: isOwnMessage(actor, m.replyTo),
              body: m.replyTo.deletedAt ? null : m.replyTo.body,
              deleted: Boolean(m.replyTo.deletedAt),
              attachmentMimeType: m.replyTo.deletedAt ? null : m.replyTo.attachments[0]?.mimeType ?? null,
            }
          : null,
      reactions: m.deletedAt ? [] : summarizeReactions(m.reactions, actor),
      status: isOwnMessage(actor, m) ? side.statusOf(m.createdAt) : undefined,
    })),
    hasMore,
    newerOverflow,
    // Light polling: ticks and reactions on the 30 most recent messages.
    recent: afterCursor
      ? (
          await prisma.privateMessage.findMany({
            where: { conversationId: conversation.id },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 30,
            select: {
              id: true,
              createdAt: true,
              senderPersonId: true,
              senderUserId: true,
              deletedAt: true,
              editedAt: true,
              body: true,
              reactions: { select: { emoji: true, personId: true, userId: true } },
            },
          })
        ).map((m) => ({
          id: m.id,
          ...(m.deletedAt ? { deleted: true, deletedBySender: true } : {}),
          ...(m.editedAt && !m.deletedAt ? { edited: true, body: m.body } : {}),
          reactions: m.deletedAt ? [] : summarizeReactions(m.reactions, actor),
          status: isOwnMessage(actor, m) ? side.statusOf(m.createdAt) : undefined,
        }))
      : undefined,
    unreadCount,
    ...otherParty,
    // "online" / "last seen today at 10:45" under the name (people only).
    otherPartyPresence: side.otherPersonId ? { online: isOnline(side.lastSeenAt), lastSeenAt: side.lastSeenAt } : null,
    typing: whoIsTyping(typingKey(conversation.id), actorKey(actor)).length > 0,
    recording: whoIsRecording(typingKey(conversation.id), actorKey(actor)).length > 0,
  });
}));

const attachmentDescriptorSchema = z.object({
  storageKey: z.string().min(1),
  originalFilename: z.string().trim().min(1).max(MAX_ORIGINAL_FILENAME_LENGTH),
  mimeType: z.string().min(1),
  byteSize: z.number().int().positive(),
  thumb: z.string().max(MAX_THUMB_DATA_URL_LENGTH).regex(THUMB_DATA_URL_PATTERN).optional(),
  pageCount: z.number().int().min(1).max(MAX_PDF_PAGE_COUNT).optional(),
  // A voice note's length in milliseconds (at most an hour), so it can be shown before the audio downloads.
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
});

// Text, attachments (photos, voice notes, videos, PDFs), or both — never
// completely empty. A reply points at a message in the same conversation.
const sendMessageSchema = z
  .object({
    // WhatsApp's own per-message character limit — the client enforces the same.
    body: z.string().trim().max(MAX_MESSAGE_CHARS).optional(),
    attachments: z.array(attachmentDescriptorSchema).max(MAX_ATTACHMENTS_PER_MESSAGE).optional(),
    replyToMessageId: z.string().min(1).optional(),
    // Made by the sender's phone: sending the same one twice gives the same message, never a copy.
    clientId: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
  })
  .refine((d) => Boolean(d.body && d.body.length > 0) || Boolean(d.attachments && d.attachments.length > 0), {
    message: 'Write a message or add a file.',
  });

// POST /api/private-messages/conversations/:id/messages — sender identity
// is always the authenticated actor's own resolved identity, never accepted
// from the request body. Never permits arbitrary users to add themselves or
// anyone else as a participant — this route only ever creates a
// PrivateMessage row on an ALREADY-authorized conversation.
router.post(
  '/conversations/:id/messages',
  messageSendLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const loaded = await loadAuthorizedConversation(req, res);
    if (!loaded) return;
    const { conversation } = loaded;
    const actor = req.privateMessagingActor!;

    const parsed = sendMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message.' });
    }

    // The same message sent again (the answer to the first try was lost on a bad network): give back the one already saved.
    // Kept with the sender's own id in front, so another person's ID can never collide with it.
    const senderKey = actor.type === 'PERSON' ? actor.personId : actor.userId;
    const clientId = parsed.data.clientId ? `${senderKey}.${parsed.data.clientId}` : null;
    const mineOnly = actor.type === 'PERSON' ? { senderPersonId: actor.personId } : { senderUserId: actor.userId };
    const sameAnswer = (m: { id: string; body: string; createdAt: Date; attachments: unknown; replyToMessageId: string | null }) => ({
      id: m.id,
      isOwn: true,
      body: m.body,
      createdAt: m.createdAt,
      attachments: m.attachments,
      replyToMessageId: m.replyToMessageId,
    });
    if (clientId) {
      const already = await prisma.privateMessage.findFirst({
        where: { conversationId: conversation.id, clientId, ...mineOnly },
        include: { attachments: { select: { id: true, originalFilename: true, mimeType: true, byteSize: true } } },
      });
      if (already) return res.status(201).json(sameAnswer(already));
    }

    // The other side no longer has an account: the chat stays, but can't be
    // answered (it shows only "This message was deleted" bubbles).
    const counterpartId = actor.type === 'PERSON' && conversation.memberPersonId === actor.personId ? conversation.initiatorPersonId : conversation.memberPersonId;
    if (counterpartId) {
      const counterpart = await prisma.person.findUnique({ where: { id: counterpartId }, select: { erasedAt: true } });
      if (counterpart?.erasedAt) return res.status(403).json({ error: 'You can’t reply to this conversation.', code: 'UNAVAILABLE' });
    }

    // Between two people, a block (either way) stops replies too.
    if (actor.type === 'PERSON') {
      const otherPersonId =
        conversation.memberPersonId === actor.personId ? conversation.initiatorPersonId : conversation.memberPersonId;
      if (otherPersonId && (await isBlockedEitherWay(actor.personId, otherPersonId))) {
        return res.status(403).json({ error: 'You cannot message this person.', code: 'BLOCKED' });
      }
    }

    const attachments = parsed.data.attachments ?? [];
    for (const a of attachments) {
      if (!isStorageKeyForPrivateConversation(a.storageKey, conversation.id)) {
        return res.status(400).json({ error: 'Invalid attachment reference.' });
      }
      if (!isAllowedAttachmentMime(a.mimeType)) return res.status(400).json({ error: 'Unsupported attachment type.' });
      if (a.byteSize > maxBytesForMime(a.mimeType)!) return res.status(400).json({ error: 'Attachment is too large.' });
      if (!isValidOriginalFilename(a.originalFilename)) return res.status(400).json({ error: 'Invalid attachment filename.' });
    }
    if (new Set(attachments.map((a) => a.storageKey)).size !== attachments.length) {
      return res.status(400).json({ error: 'Duplicate attachment reference.' });
    }
    if (attachments.length > 0) {
      if (!isStorageConfigured()) return res.status(503).json({ error: 'Attachments are not available right now.' });
      // The upload must really have landed, with the declared type and size.
      for (const a of attachments) {
        const head = await headObject({ storageKey: a.storageKey });
        if (!head || head.contentLength !== a.byteSize || (head.contentType && head.contentType !== a.mimeType)) {
          return res.status(400).json({ error: 'Attachment upload could not be verified.' });
        }
      }
    }

    const replyToMessageId = parsed.data.replyToMessageId ?? null;
    if (replyToMessageId) {
      const original = await prisma.privateMessage.findUnique({ where: { id: replyToMessageId }, select: { conversationId: true } });
      if (!original || original.conversationId !== conversation.id) {
        return res.status(400).json({ error: 'Invalid reply reference.' });
      }
    }

    const make = () =>
      prisma.privateMessage.create({
      data: {
        conversationId: conversation.id,
        body: parsed.data.body ?? '',
        replyToMessageId,
        clientId,
        byHand: true,
        ...(actor.type === 'PERSON' ? { senderPersonId: actor.personId } : { senderUserId: actor.userId }),
        attachments: attachments.length
          ? {
              create: attachments.map((a) => ({
                storageKey: a.storageKey,
                originalFilename: a.originalFilename,
                mimeType: a.mimeType,
                byteSize: a.byteSize,
                thumbDataUrl: a.thumb ?? null,
                pageCount: a.pageCount ?? null,
                durationMs: a.mimeType.startsWith('audio/') ? (a.durationMs ?? null) : null,
              })),
            }
          : undefined,
      },
      include: { attachments: { select: { id: true, originalFilename: true, mimeType: true, byteSize: true } } },
    });
    let created: Awaited<ReturnType<typeof make>>;
    try {
      created = await make();
    } catch (err) {
      // Two sends of the same message at the very same moment: the second gets the message the first saved.
      if (clientId && (err as { code?: string })?.code === 'P2002') {
        const dup = await prisma.privateMessage.findFirst({
          where: { conversationId: conversation.id, clientId, ...mineOnly },
          include: { attachments: { select: { id: true, originalFilename: true, mimeType: true, byteSize: true } } },
        });
        if (dup) return res.status(201).json(sameAnswer(dup));
      }
      throw err;
    }

    await notifyPrivateMessageReceived(conversation, actor);

    res.status(201).json({
      id: created.id,
      isOwn: true,
      body: created.body,
      createdAt: created.createdAt,
      attachments: created.attachments,
      replyToMessageId: created.replyToMessageId,
    });
  }),
);

const markReadSchema = z.object({ messageId: z.string().min(1) });

// POST /api/private-messages/conversations/:id/read — advances the
// caller's own read cursor only. `messageId` is validated to belong to THIS
// conversation, never a raw client-supplied timestamp. One participant can
// never alter another's read state — markPrivateConversationRead always
// operates on the server-resolved actor identity.
router.post(
  '/conversations/:id/read',
  communityConversationReadLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const loaded = await loadAuthorizedConversation(req, res);
    if (!loaded) return;
    const { conversation } = loaded;
    const actor = req.privateMessagingActor!;

    const parsed = markReadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'A messageId is required.' });
    }

    const message = await prisma.privateMessage.findUnique({ where: { id: parsed.data.messageId } });
    if (!message || message.conversationId !== conversation.id) {
      return res.status(400).json({ error: 'Invalid message reference.' });
    }

    await markPrivateConversationRead(actor, conversation.id, message.createdAt);
    const unreadCount = await getPrivateConversationUnreadCount(actor, conversation);

    res.json({ unreadCount });
  }),
);

// POST /api/private-messages/conversations/:id/attachments/authorize — a
// short-lived upload link for a photo / voice note / video / PDF, with a
// server-made storage key tied to THIS conversation. Nothing is saved until
// the message itself is sent (and the upload checked).
const authorizeAttachmentSchema = z.object({
  originalFilename: z.string().trim().min(1).max(MAX_ORIGINAL_FILENAME_LENGTH),
  mimeType: z.string().min(1),
  byteSize: z.number().int().positive(),
});

router.post(
  '/conversations/:id/attachments/authorize',
  attachmentUploadAuthorizeLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const loaded = await loadAuthorizedConversation(req, res);
    if (!loaded) return;
    const parsed = authorizeAttachmentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid attachment request.' });
    const { originalFilename, mimeType, byteSize } = parsed.data;
    if (!isAllowedAttachmentMime(mimeType)) return res.status(400).json({ error: 'Unsupported attachment type.' });
    const maxBytes = maxBytesForMime(mimeType)!;
    if (byteSize > maxBytes) return res.status(400).json({ error: 'Attachment is too large.' });
    if (!isValidOriginalFilename(originalFilename)) return res.status(400).json({ error: 'Invalid attachment filename.' });
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Attachments are not available right now.' });

    const storageKey = generatePrivateAttachmentStorageKey(loaded.conversation.id);
    const { url, expiresAt } = await createUploadUrl({ storageKey, mimeType });
    res.json({ storageKey, uploadUrl: url, expiresAt, maxBytes });
  }),
);

// GET .../conversations/:id/messages/:messageId/attachments/:attachmentId/download-url
router.get(
  '/conversations/:id/messages/:messageId/attachments/:attachmentId/download-url',
  attachmentDownloadLimiter,
  asyncHandler(async (req, res) => {
    const loaded = await loadAuthorizedConversation(req, res);
    if (!loaded) return;
    const attachment = await prisma.privateMessageAttachment.findUnique({
      where: { id: await currentAttachmentId(req.params.attachmentId) },
      include: { message: { select: { id: true, conversationId: true, deletedAt: true } } },
    });
    if (
      !attachment ||
      attachment.message.id !== req.params.messageId ||
      attachment.message.conversationId !== loaded.conversation.id ||
      attachment.message.deletedAt
    ) {
      return res.status(404).json({ error: 'Attachment not found.' });
    }
    if (!isStorageConfigured()) return res.status(503).json({ error: 'Attachments are not available right now.' });
    const { url, expiresAt } = await createDownloadUrl({ storageKey: attachment.storageKey });
    res.json({ url, expiresAt });
  }),
);

// PUT / DELETE .../conversations/:id/messages/:messageId/reaction — the
// caller's own reaction (one per person; choosing again changes it).
const reactionSchema = z.object({ emoji: z.enum(ALLOWED_REACTIONS) });

async function loadMessageInConversation(req: Request, res: Response) {
  const loaded = await loadAuthorizedConversation(req, res);
  if (!loaded) return null;
  const message = await prisma.privateMessage.findUnique({ where: { id: req.params.messageId }, select: { id: true, conversationId: true, deletedAt: true } });
  if (!message || message.conversationId !== loaded.conversation.id || message.deletedAt) {
    res.status(404).json({ error: 'Message not found.' });
    return null;
  }
  return message;
}

// GET .../conversations/:id/messages/:messageId/reactions — who reacted, and with what.
router.get('/conversations/:id/messages/:messageId/reactions', asyncHandler(async (req, res) => {
  const message = await loadMessageInConversation(req, res);
  if (!message) return;
  const actor = req.privateMessagingActor!;
  const rows = await prisma.privateMessageReaction.findMany({ where: { messageId: message.id }, select: { personId: true, userId: true, emoji: true, createdAt: true } });
  const list = await reactorList(
    rows.map((r) => ({ personId: r.personId, userId: r.userId, reaction: r.emoji, createdAt: r.createdAt })),
    actor.type === 'PERSON' ? { personId: actor.personId } : { userId: actor.userId },
  );
  res.json({ ...list, reactions: summarizeReactions(rows, actor) });
}));

async function reactionsFor(messageId: string, actor: PrivateMessagingActor) {
  const rows = await prisma.privateMessageReaction.findMany({ where: { messageId }, select: { emoji: true, personId: true, userId: true } });
  return summarizeReactions(rows, actor);
}

router.put(
  '/conversations/:id/messages/:messageId/reaction',
  messageReactionLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const message = await loadMessageInConversation(req, res);
    if (!message) return;
    const parsed = reactionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Unsupported reaction.' });
    const actor = req.privateMessagingActor!;
    const who = actor.type === 'PERSON' ? { personId: actor.personId } : { userId: actor.userId };
    const existing = await prisma.privateMessageReaction.findFirst({ where: { messageId: message.id, ...who } });
    if (existing) {
      await prisma.privateMessageReaction.update({ where: { id: existing.id }, data: { emoji: parsed.data.emoji } });
    } else {
      await prisma.privateMessageReaction.create({ data: { messageId: message.id, emoji: parsed.data.emoji, ...who } });
      // A new reaction on someone's message rings them (changing it later does not ring again), like a reaction in an assembly.
      void (async () => {
        const [row, reactor] = await Promise.all([
          prisma.privateMessage.findUnique({ where: { id: message.id }, select: { senderPersonId: true } }),
          actor.type === 'PERSON'
            ? prisma.person.findUnique({ where: { id: actor.personId }, select: { id: true, name: true } })
            : prisma.user.findUnique({ where: { id: actor.userId }, select: { id: true, name: true } }),
        ]);
        if (row?.senderPersonId && reactor) {
          await notifyPostLiked({
            recipientPersonId: row.senderPersonId,
            actor: { id: reactor.id, name: reactor.name ?? 'Someone' },
            kind: 'MESSAGE',
            targetType: 'PrivateMessage',
            targetId: message.id,
            url: `/member/chats/private/${req.params.id}`,
            emoji: parsed.data.emoji,
          });
        }
      })().catch(() => {});
    }
    res.json({ reactions: await reactionsFor(message.id, actor) });
  }),
);

router.delete(
  '/conversations/:id/messages/:messageId/reaction',
  messageReactionLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const message = await loadMessageInConversation(req, res);
    if (!message) return;
    const actor = req.privateMessagingActor!;
    const who = actor.type === 'PERSON' ? { personId: actor.personId } : { userId: actor.userId };
    await prisma.privateMessageReaction.deleteMany({ where: { messageId: message.id, ...who } });
    res.json({ reactions: await reactionsFor(message.id, actor) });
  }),
);

// POST .../conversations/:id/typing { typing: true|false } — shows
// "typing…" to the other person for a few seconds.
router.post(
  '/conversations/:id/typing',
  typingLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const loaded = await loadAuthorizedConversation(req, res);
    if (!loaded) return;
    const actor = req.privateMessagingActor!;
    const key = typingKey(loaded.conversation.id);
    let changed = false;
    if (req.body?.typing === false) changed = clearTyping(key, actorKey(actor));
    else if (req.body?.recording === true) changed = setTyping(key, actorKey(actor), '', { recording: true });
    else changed = setTyping(key, actorKey(actor), '');
    // The other person sees "typing…" / "recording…" (or its end) at once.
    if (changed) void pokePrivateConversation(loaded.conversation.id).catch(() => {});
    res.json({ ok: true });
  }),
);

// ── WhatsApp actions: delete for everyone, edit, search ────────────────

/** Who is looking, as one string, for "delete for me" ("p:<personId>" or "u:<userId>"). */
const actorKeyOf = (actor: { type: string; personId?: string; userId?: string }): string => (actor.type === 'PERSON' ? `p:${actor.personId}` : `u:${actor.userId}`);

async function loadOwnPrivateMessage(req: Request, res: Response) {
  const loaded = await loadAuthorizedConversation(req, res);
  if (!loaded) return null;
  const actor = req.privateMessagingActor!;
  const message = await prisma.privateMessage.findUnique({ where: { id: req.params.messageId } });
  if (!message || message.conversationId !== loaded.conversation.id) {
    res.status(404).json({ error: 'Message not found.' });
    return null;
  }
  if (!isOwnMessage(actor, message)) {
    res.status(403).json({ error: 'You can only change your own messages.' });
    return null;
  }
  return { message, conversation: loaded.conversation, actor };
}

// POST .../conversations/:id/messages/:messageId/unsend — "Delete for
// everyone" on your own message, within 2 days. Both sides then see "This
// message was deleted". The row is kept (soft delete), never shown again.
router.post(
  '/conversations/:id/messages/:messageId/unsend',
  messageHideLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const target = await loadOwnPrivateMessage(req, res);
    if (!target) return;
    const { message } = target;
    if (!message.deletedAt) {
      if (Date.now() - message.createdAt.getTime() > UNSEND_WINDOW_MS) {
        return res.status(400).json({ error: 'This message is too old to delete for everyone.' });
      }
      await prisma.privateMessage.update({ where: { id: message.id }, data: { deletedAt: new Date() } });
      await prisma.privateMessageReaction.deleteMany({ where: { messageId: message.id } });
    }
    res.json({ id: message.id, deleted: true, deletedBySender: true });
  }),
);

// POST .../conversations/:id/messages/:messageId/hide — "Delete for me" on your own message: you stop seeing it, the other side still
// does. Like the groups, only your own messages; nothing is deleted. Safe to repeat.
router.post(
  '/conversations/:id/messages/:messageId/hide',
  messageHideLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const target = await loadOwnPrivateMessage(req, res);
    if (!target) return;
    const actorKey = actorKeyOf(target.actor);
    await prisma.privateMessageHidden.upsert({
      where: { messageId_actorKey: { messageId: target.message.id, actorKey } },
      create: { messageId: target.message.id, actorKey },
      update: {},
    });
    res.json({ id: target.message.id, hidden: true });
  }),
);

// PATCH .../conversations/:id/messages/:messageId { body } — edit your own
// text within 15 minutes; shows "edited".
router.patch(
  '/conversations/:id/messages/:messageId',
  messageSendLimiter,
  requireCsrf,
  asyncHandler(async (req, res) => {
    const target = await loadOwnPrivateMessage(req, res);
    if (!target) return;
    const { message, conversation, actor } = target;
    if (message.deletedAt) return res.status(404).json({ error: 'Message not found.' });
    if (!message.body) return res.status(400).json({ error: 'Only text can be edited.' });
    if (Date.now() - message.createdAt.getTime() > EDIT_WINDOW_MS) {
      return res.status(400).json({ error: 'This message is too old to edit.' });
    }
    if (actor.type === 'PERSON') {
      const otherPersonId =
        conversation.memberPersonId === actor.personId ? conversation.initiatorPersonId : conversation.memberPersonId;
      if (otherPersonId && (await isBlockedEitherWay(actor.personId, otherPersonId))) {
        return res.status(403).json({ error: 'You cannot message this person.', code: 'BLOCKED' });
      }
    }
    const parsed = editMessageSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid message.' });
    const updated = await prisma.privateMessage.update({
      where: { id: message.id },
      // A corrected text needs a fresh translation (if anyone asks for one).
      data: { body: parsed.data.body, editedAt: new Date(), detectedLanguage: null, translatedBody: null, translatedAt: null },
    });
    res.json({ id: updated.id, body: updated.body, edited: true, editedAt: updated.editedAt });
  }),
);

// GET .../conversations/:id/search?q=word — newest first, up to 30.
router.get('/conversations/:id/search', chatSearchLimiter, asyncHandler(async (req, res) => {
  const loaded = await loadAuthorizedConversation(req, res);
  if (!loaded) return;
  const actor = req.privateMessagingActor!;
  const parsed = searchQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: 'Type at least 2 letters.' });
  const rows = await prisma.privateMessage.findMany({
    where: { conversationId: loaded.conversation.id, deletedAt: null, body: { contains: parsed.data.q, mode: 'insensitive' }, NOT: { hiddenFor: { some: { actorKey: actorKeyOf(actor) } } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 30,
    select: { id: true, body: true, createdAt: true, senderPersonId: true, senderUserId: true },
  });
  res.json({ items: rows.map((m) => ({ id: m.id, isOwn: isOwnMessage(actor, m), body: m.body, createdAt: m.createdAt })) });
}));

export default router;
