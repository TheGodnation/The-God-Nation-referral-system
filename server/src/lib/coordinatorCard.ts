import { prisma } from './prisma';
import { profilePhotoPath } from './profilePhoto';

// The National Coordinator's drop-down card: what they wrote themselves to one person and that person has not read yet.

/** Something older than this stays in the envelope on the Chats page; it no longer drops down. */
const CARD_FOR_MS = 30 * 24 * 60 * 60 * 1000;

export interface CoordinatorCard {
  conversationId: string;
  messageId: string;
  body: string;
  attachmentMimeType: string | null;
  /** Null when it was sent as "Headquarters" (from the admin website). */
  name: string | null;
  photoUrl: string | null;
}

export async function coordinatorCard(personId: string, now = new Date()): Promise<CoordinatorCard | null> {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', active: true, personId: { not: null } }, select: { personId: true } });
  const adminIds = admins.map((a) => a.personId!);
  // The Coordinator never gets a card about their own chats.
  if (adminIds.includes(personId)) return null;

  const messages = await prisma.privateMessage.findMany({
    where: {
      byHand: true,
      deletedAt: null,
      createdAt: { gt: new Date(now.getTime() - CARD_FOR_MS) },
      hiddenFor: { none: { actorKey: `p:${personId}` } },
      OR: [
        { senderUserId: { not: null }, conversation: { memberPersonId: personId } },
        { senderPersonId: { in: adminIds }, conversation: { OR: [{ memberPersonId: personId }, { initiatorPersonId: personId }] } },
      ],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 10,
    select: { id: true, conversationId: true, body: true, createdAt: true, senderPersonId: true, attachments: { select: { mimeType: true }, take: 1 } },
  });
  if (messages.length === 0) return null;

  const reads = await prisma.privateConversationRead.findMany({
    where: { personId, conversationId: { in: [...new Set(messages.map((m) => m.conversationId))] } },
    select: { conversationId: true, lastReadAt: true },
  });
  const readAt = new Map(reads.map((r) => [r.conversationId, r.lastReadAt.getTime()]));
  const unread = messages.find((m) => m.createdAt.getTime() > (readAt.get(m.conversationId) ?? 0));
  if (!unread) return null;

  const sender = unread.senderPersonId
    ? await prisma.person.findUnique({ where: { id: unread.senderPersonId }, select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } })
    : null;
  return {
    conversationId: unread.conversationId,
    messageId: unread.id,
    body: unread.body,
    attachmentMimeType: unread.attachments[0]?.mimeType ?? null,
    name: sender?.name ?? null,
    photoUrl: sender ? profilePhotoPath(sender) : null,
  };
}
