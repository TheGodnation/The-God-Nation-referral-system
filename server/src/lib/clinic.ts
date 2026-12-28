import { prisma } from './prisma';
import { startAdaptiveLoop } from './activity';
import { isCentralAdminPerson } from './centralAdmin';
import { getOrCreatePrivateConversation } from './privateMessaging';
import { notifyPrivateMessageReceived } from './notifications';
import { CLIENT_URL } from './env';
import { readyMessageFor, type BookMessage } from './clinicBookMessage';
import sharp from 'sharp';
import { copyObject, isStorageConfigured } from './storage';
import { generatePrivateAttachmentStorageKey } from './attachmentPolicy';

// ---------------------------------------------------------------------------
// Dominion Clinic delivery. The monthly book is SENT to each member: by their
// leader in one tap (a private message from the leader), by the central admin
// to everyone, or automatically two days after it opened if nobody sent it
// (leaders themselves get it at once). Only a member it was sent to can open
// it; the central admin always can. The book also sits in the library.
// ---------------------------------------------------------------------------

export const AUTO_SEND_AFTER_MS = 48 * 60 * 60 * 1000;

export interface ClinicBook {
  bookId: string;
  devotionalId: string;
  titleEn: string;
  titleFr: string | null;
  communityId: string | null;
  startDate: Date;
}

/** This month's Dominion Clinic book: the newest published monthly book that has a file and is running now. */
export async function currentClinicBook(now = new Date()): Promise<ClinicBook | null> {
  const d = await prisma.monthlyDevotional.findFirst({
    where: { status: 'PUBLISHED', startDate: { lte: now }, endDate: { gte: now }, book: { is: { OR: [{ storageKey: { not: null } }, { storageKeyFr: { not: null } }] } } },
    orderBy: { startDate: 'desc' },
    include: { book: { select: { id: true } } },
  });
  if (!d?.book) return null;
  return { bookId: d.book.id, devotionalId: d.id, titleEn: d.titleEn, titleFr: d.titleFr, communityId: d.communityId, startDate: d.startDate };
}

/**
 * Members who may be sent the book: everyone active (or the members of the one
 * assembly it is made for) except those who chose to unsubscribe.
 */
async function eligibleMembers(book: ClinicBook): Promise<{ personId: string; joinedAt: Date }[]> {
  const rows = await prisma.communityMembership.findMany({
    where: { status: 'ACTIVE', person: { clinicBookUnsubscribedAt: null }, ...(book.communityId ? { communityId: book.communityId } : {}) },
    select: { personId: true, joinedAt: true },
  });
  const first = new Map<string, Date>();
  for (const r of rows) {
    const prev = first.get(r.personId);
    if (!prev || r.joinedAt < prev) first.set(r.personId, r.joinedAt);
  }
  return [...first].map(([personId, joinedAt]) => ({ personId, joinedAt }));
}

export async function deliveredPersonIds(bookId: string): Promise<Set<string>> {
  const rows = await prisma.bookDelivery.findMany({ where: { bookId }, select: { personId: true } });
  return new Set(rows.map((r) => r.personId));
}

/** Whether this person can open this monthly book (it was sent to them; the central admin always can). */
export async function bookWasSentTo(personId: string, bookId: string): Promise<boolean> {
  if (await prisma.bookDelivery.findUnique({ where: { personId_bookId: { personId, bookId } }, select: { id: true } })) return true;
  return isCentralAdminPerson(personId);
}

/** Where the book opens in the app (the private message carries it, so one tap opens the book). */
export const bookLink = (bookId: string) => `${CLIENT_URL.replace(/\/+$/, '')}/member/read/${bookId}`;

export const sentMessage = (title: { en: string; fr: string }, language: 'en' | 'fr', bookId?: string) =>
  (language === 'fr'
    ? `Votre livre Clinique de la Domination est arrivé : « ${title.fr} ». Ouvrez-le dans votre bibliothèque, ou depuis l'enseignement du jour dans votre assemblée.`
    : `Your Dominion Clinic book has arrived: "${title.en}". Open it from your library, or from today's teaching in your assembly.`) +
  (bookId ? `\n\n📖 ${bookLink(bookId)}` : '');

export type Sender = { kind: 'LEADER'; personId: string } | { kind: 'ADMIN'; userId: string; via: 'ADMIN' | 'AUTO' };

/**
 * The central admin's message for this book (English and French): the one saved in the app for it, or else the one ready for its
 * month. Null when there is none: the book then goes with the short line.
 */
export async function bookMessage(book: ClinicBook): Promise<(BookMessage & { saved: boolean }) | null> {
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { clinicBookMessageEn: true, clinicBookMessageFr: true, clinicBookMessageBookId: true } });
  if (s?.clinicBookMessageBookId === book.bookId && (s.clinicBookMessageEn?.trim() || s.clinicBookMessageFr?.trim())) {
    const en = s.clinicBookMessageEn?.trim() || s.clinicBookMessageFr!.trim();
    const fr = s.clinicBookMessageFr?.trim() || en;
    return { en, fr, saved: true };
  }
  const ready = readyMessageFor(book.startDate);
  return ready ? { ...ready, saved: false } : null;
}

/** The text of the private message that carries the book: the central admin's message, then the link when the file is not attached. */
function announcement(message: BookMessage, language: 'en' | 'fr', bookId: string, withLink = true): string {
  if (!withLink) return message[language];
  const open = language === 'fr' ? '*Ouvrir le livre :*' : '*Open the book:*';
  return `${message[language]}\n\n📖 ${open} ${bookLink(bookId)}`;
}

interface BookFile {
  storageKey: string;
  byteSize: number;
  pageCount: number | null;
  filename: string;
}
export interface BookFiles {
  en: BookFile | null;
  fr: BookFile | null;
  /** A small picture of the cover for the document in the chat (a few KB), or null. */
  thumb: string | null;
  /** The same from the French cover (the English one when the book has no French cover). */
  thumbFr?: string | null;
}

/** The file name a book's PDF carries in the chats. */
export const bookFilename = (title: string) => `${title.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Dominion_Clinic'}.pdf`;

/** A cover made small enough to travel with the message (a few KB), or null. */
async function smallThumb(data: Uint8Array | null | undefined): Promise<string | null> {
  if (!data) return null;
  try {
    const small = await sharp(Buffer.from(data)).resize({ width: 160 }).jpeg({ quality: 55 }).toBuffer();
    return small.length <= 16 * 1024 ? `data:image/jpeg;base64,${small.toString('base64')}` : null;
  } catch {
    return null;
  }
}

/** The book's PDF in each language (French falls back to the English copy), ready to be attached to a private message. */
export async function bookFiles(book: ClinicBook): Promise<BookFiles> {
  const lb = await prisma.libraryBook.findUnique({
    where: { id: book.bookId },
    select: { titleEn: true, titleFr: true, storageKey: true, byteSize: true, pageCount: true, storageKeyFr: true, byteSizeFr: true, pageCountFr: true },
  });
  const en = lb?.storageKey ? { storageKey: lb.storageKey, byteSize: lb.byteSize ?? 0, pageCount: lb.pageCount ?? null, filename: bookFilename(lb.titleEn) } : null;
  const frOwn = lb?.storageKeyFr ? { storageKey: lb.storageKeyFr, byteSize: lb.byteSizeFr ?? 0, pageCount: lb.pageCountFr ?? null, filename: bookFilename(lb.titleFr || lb.titleEn) } : null;
  const cover = await prisma.libraryBookCover.findUnique({ where: { bookId: book.bookId }, select: { data: true } }).catch(() => null);
  const coverFr = await prisma.libraryBookCoverFr.findUnique({ where: { bookId: book.bookId }, select: { data: true } }).catch(() => null);
  const thumb = await smallThumb(cover?.data);
  const thumbFr = coverFr ? await smallThumb(coverFr.data) : thumb;
  return { en: en ?? frOwn, fr: frOwn ?? en, thumb, thumbFr };
}

/**
 * The French copies of a book already sent in private chats are given the book's current French edition (a corrected one, or
 * one with its new cover): the same message and the same place in the chat, with the new pages. Safe to run again: a copy that
 * already has the current edition is left alone.
 */
export async function refreshSentFrenchCopies(bookId: string): Promise<{ refreshed: number }> {
  const lb = await prisma.libraryBook.findUnique({ where: { id: bookId }, select: { titleEn: true, titleFr: true, storageKeyFr: true, byteSizeFr: true, pageCountFr: true } });
  if (!lb?.storageKeyFr || !lb.titleFr || !lb.byteSizeFr || !isStorageConfigured()) return { refreshed: 0 };
  const filename = bookFilename(lb.titleFr);
  if (filename === bookFilename(lb.titleEn)) return { refreshed: 0 };
  const stale = await prisma.privateMessageAttachment.findMany({
    where: { originalFilename: filename, mimeType: 'application/pdf', byteSize: { not: lb.byteSizeFr } },
    select: { id: true, storageKey: true },
  });
  if (stale.length === 0) return { refreshed: 0 };
  const coverFr = await prisma.libraryBookCoverFr.findUnique({ where: { bookId }, select: { data: true } }).catch(() => null);
  const thumbFr = coverFr ? await smallThumb(coverFr.data) : undefined;
  let refreshed = 0;
  for (const a of stale) {
    try {
      await copyObject({ sourceKey: lb.storageKeyFr, destKey: a.storageKey });
      await prisma.privateMessageAttachment.update({ where: { id: a.id }, data: { byteSize: lb.byteSizeFr, pageCount: lb.pageCountFr ?? null, ...(thumbFr !== undefined ? { thumbDataUrl: thumbFr } : {}) } });
      refreshed += 1;
    } catch (err) {
      console.error('[clinic-book] could not refresh a sent French copy', { attachment: a.id.slice(0, 8), error: err instanceof Error ? err.message : String(err) });
    }
  }
  console.log('[clinic-book] French copies already sent now have the current French edition', { refreshed });
  return { refreshed };
}

/**
 * Sends the book itself (a copy of the PDF in the member's private chat, to open there or download to the phone), then the central
 * admin's message just below it. When the file cannot be attached (no storage, or the copy fails), the message carries the link instead.
 */
async function sendBookWithMessage(personId: string, adminUserId: string, message: BookMessage, language: 'en' | 'fr', book: ClinicBook, files: BookFiles): Promise<void> {
  const from = await bookSender(adminUserId, personId);
  const conversation = await getOrCreatePrivateConversation(personId, from);
  const senderField = from.type === 'PERSON' ? { senderPersonId: from.personId } : { senderUserId: from.userId };
  const file = files[language];
  let attachment: { storageKey: string; originalFilename: string; mimeType: string; byteSize: number; pageCount: number | null; thumbDataUrl: string | null } | null = null;
  if (file && isStorageConfigured()) {
    try {
      const destKey = generatePrivateAttachmentStorageKey(conversation.id);
      await copyObject({ sourceKey: file.storageKey, destKey });
      attachment = { storageKey: destKey, originalFilename: file.filename, mimeType: 'application/pdf', byteSize: file.byteSize, pageCount: file.pageCount, thumbDataUrl: language === 'fr' ? (files.thumbFr ?? files.thumb) : files.thumb };
    } catch (err) {
      console.error('[clinic] could not attach the book, sending the link instead', { error: err instanceof Error ? err.message : String(err) });
    }
  }
  // The book comes first, on its own (so it stands out as something to open and download), then the message that explains it.
  const at = new Date();
  if (attachment) {
    await prisma.privateMessage.create({ data: { conversationId: conversation.id, ...senderField, body: '', createdAt: at, attachments: { create: [attachment] } } });
  }
  await prisma.privateMessage.create({
    data: { conversationId: conversation.id, ...senderField, body: announcement(message, language, book.bookId, !attachment), byHand: true, createdAt: new Date(at.getTime() + 1) },
  });
  await notifyPrivateMessageReceived(conversation, from).catch(() => {});
}

/**
 * Who the book comes from in the member's chats: the central admin's own member profile (so replies arrive in their Chats, under
 * the book, where they can answer), decided on 3 December 2026. Only when the admin account has no member profile, or the book goes
 * to the admin themself (the test), it comes from the central administration.
 */
async function bookSender(adminUserId: string, recipientPersonId: string): Promise<{ type: 'PERSON'; personId: string } | { type: 'USER'; userId: string }> {
  const user = await prisma.user.findUnique({ where: { id: adminUserId }, select: { personId: true } });
  if (user?.personId && user.personId !== recipientPersonId) return { type: 'PERSON', personId: user.personId };
  return { type: 'USER', userId: adminUserId };
}

const BOOK_TEXT_STARTS = ['Shalom, Kingdom Citizen', 'Shalom, citoyen du Royaume'];

/**
 * One-time move (3 December 2026): the December book was sent from the central administration at 10:05 (Cameroon), so members'
 * replies went to the admin dashboard. Each of those chats' book messages (the PDF and the Shalom message), with everything written
 * after them, moves into the private chat between the member and the central admin's member profile. Safe to run again: once moved,
 * nothing is left to move.
 */
export async function moveBookChatsToAdminProfile(since = new Date('2026-12-03T00:00:00Z'), until = new Date('2026-12-04T00:00:00Z')): Promise<{ moved: number }> {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', personId: { not: null } }, select: { id: true, personId: true } });
  let moved = 0;
  for (const admin of admins) {
    const adminPersonId = admin.personId!;
    const bookMessages = await prisma.privateMessage.findMany({
      where: {
        senderUserId: admin.id,
        createdAt: { gte: since, lt: until },
        conversation: { initiatorUserId: admin.id, memberPersonId: { not: adminPersonId } },
        OR: [
          { body: '', attachments: { some: { mimeType: 'application/pdf', OR: [{ originalFilename: { startsWith: 'Dominion_Clinic' } }, { originalFilename: { startsWith: 'Clinique' } }] } } },
          ...BOOK_TEXT_STARTS.map((start) => ({ body: { startsWith: start } })),
        ],
      },
      select: { conversationId: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const firstByConversation = new Map<string, Date>();
    for (const m of bookMessages) if (!firstByConversation.has(m.conversationId)) firstByConversation.set(m.conversationId, m.createdAt);
    for (const [oldId, from] of firstByConversation) {
      try {
        const old = await prisma.privateConversation.findUnique({ where: { id: oldId }, select: { memberPersonId: true } });
        if (!old) continue;
        const target = await getOrCreatePrivateConversation(old.memberPersonId, { type: 'PERSON', personId: adminPersonId });
        await prisma.$transaction(async (tx) => {
          const toMove = await tx.privateMessage.findMany({ where: { conversationId: oldId, createdAt: { gte: from } }, select: { id: true } });
          const ids = toMove.map((m) => m.id);
          // A reply that points at a message staying behind loses only its quote.
          await tx.privateMessage.updateMany({ where: { id: { in: ids }, replyToMessageId: { notIn: ids } }, data: { replyToMessageId: null } });
          await tx.privateMessage.updateMany({ where: { id: { in: ids }, senderUserId: admin.id }, data: { senderUserId: null, senderPersonId: adminPersonId } });
          await tx.privateMessage.updateMany({ where: { id: { in: ids } }, data: { conversationId: target.id } });
          // The member keeps what they had already read.
          const memberRead = await tx.privateConversationRead.findUnique({ where: { personId_conversationId: { personId: old.memberPersonId, conversationId: oldId } } });
          if (memberRead) {
            const theirs = await tx.privateConversationRead.findUnique({ where: { personId_conversationId: { personId: old.memberPersonId, conversationId: target.id } } });
            if (!theirs) await tx.privateConversationRead.create({ data: { personId: old.memberPersonId, conversationId: target.id, lastReadAt: memberRead.lastReadAt } });
            else if (theirs.lastReadAt < memberRead.lastReadAt) await tx.privateConversationRead.update({ where: { id: theirs.id }, data: { lastReadAt: memberRead.lastReadAt } });
          }
          await tx.notification.updateMany({ where: { targetType: 'PrivateConversation', targetId: oldId, createdAt: { gte: from } }, data: { targetId: target.id } });
          // An admin chat left empty is removed, so the member does not see an empty chat.
          if ((await tx.privateMessage.count({ where: { conversationId: oldId } })) === 0) await tx.privateConversation.delete({ where: { id: oldId } });
        });
        moved += 1;
      } catch (err) {
        console.error('[clinic] could not move a book chat', { conversation: oldId.slice(0, 8), error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
  if (moved > 0) console.log('[clinic] book chats moved to the central admin\'s member profile', { moved });
  return { moved };
}

/** The central admin saves the message that goes with this month's book (English and French). */
export async function saveBookMessage(input: { en: string; fr: string }, now = new Date()): Promise<boolean> {
  const book = await currentClinicBook(now);
  if (!book) return false;
  const data = { clinicBookMessageEn: input.en.trim() || null, clinicBookMessageFr: input.fr.trim() || null, clinicBookMessageBookId: book.bookId };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  return true;
}

/** Sends the book to these people (skipping those who already have it), each as a private message. */
export async function deliverBook(book: ClinicBook, personIds: string[], sender: Sender): Promise<{ sent: number; alreadyHad: number }> {
  const have = await deliveredPersonIds(book.bookId);
  const people = await prisma.person.findMany({ where: { id: { in: personIds } }, select: { id: true, preferredLanguage: true } });
  // From the central admin, the book goes with their message; a leader sends it with the short line in their own name.
  const message = sender.kind === 'ADMIN' ? await bookMessage(book) : null;
  const files = message ? await bookFiles(book) : null;
  let sent = 0;
  let alreadyHad = 0;
  for (const p of people) {
    if (have.has(p.id)) {
      alreadyHad += 1;
      continue;
    }
    try {
      await prisma.bookDelivery.create({
        data: { personId: p.id, bookId: book.bookId, via: sender.kind === 'LEADER' ? 'LEADER' : sender.via, sentByPersonId: sender.kind === 'LEADER' ? sender.personId : null, announcedAt: message ? new Date() : null },
      });
    } catch {
      alreadyHad += 1; // someone sent it at the same moment
      continue;
    }
    const language = p.preferredLanguage === 'fr' ? 'fr' : 'en';
    if (sender.kind === 'ADMIN' && message && files) {
      await sendBookWithMessage(p.id, sender.userId, message, language, book, files);
      sent += 1;
      continue;
    }
    const body = sentMessage({ en: book.titleEn, fr: book.titleFr ?? book.titleEn }, language, book.bookId);
    if (sender.kind === 'LEADER') {
      const conversation = await getOrCreatePrivateConversation(p.id, { type: 'PERSON', personId: sender.personId });
      await prisma.privateMessage.create({ data: { conversationId: conversation.id, senderPersonId: sender.personId, body } });
      await notifyPrivateMessageReceived(conversation, { type: 'PERSON', personId: sender.personId }).catch(() => {});
    } else {
      const from = await bookSender(sender.userId, p.id);
      const conversation = await getOrCreatePrivateConversation(p.id, from);
      await prisma.privateMessage.create({ data: { conversationId: conversation.id, ...(from.type === 'PERSON' ? { senderPersonId: from.personId } : { senderUserId: from.userId }), body } });
      await notifyPrivateMessageReceived(conversation, from).catch(() => {});
    }
    sent += 1;
  }
  return { sent, alreadyHad };
}

export interface LeaderClinicStatus {
  book: { id: string; titleEn: string; titleFr: string | null } | null;
  people: number;
  sent: number;
  waiting: number;
}

/** What a leader sees: this month's book, how many of their people have it, how many are waiting. */
export async function leaderClinicStatus(leaderPersonId: string, now = new Date()): Promise<LeaderClinicStatus> {
  const book = await currentClinicBook(now);
  const assignments = await prisma.followUpAssignment.findMany({ where: { followerId: leaderPersonId, status: 'ACTIVE' }, select: { followedPersonId: true } });
  if (!book) return { book: null, people: assignments.length, sent: 0, waiting: 0 };
  // People who unsubscribed from the monthly book are not counted as waiting for it.
  const subscribed = new Set((await eligibleMembers(book)).map((m) => m.personId));
  const ids = [...new Set(assignments.map((a) => a.followedPersonId))].filter((id) => subscribed.has(id));
  const have = await deliveredPersonIds(book.bookId);
  const sent = ids.filter((id) => have.has(id)).length;
  return { book: { id: book.bookId, titleEn: book.titleEn, titleFr: book.titleFr }, people: ids.length, sent, waiting: ids.length - sent };
}

// Leaders do not send the monthly book: only the central admin does (decided on 3 December 2026).

export interface AdminClinicStatus {
  book: { id: string; titleEn: string; titleFr: string | null } | null;
  members: number;
  sent: number;
  waiting: number;
  /** The message that goes with the book (saved in the app, or ready for the month), if any. */
  message?: (BookMessage & { saved: boolean }) | null;
  /** Members who have the book but not yet the message (sent before it, or by their leader). */
  messageWaiting?: number;
}

export async function adminClinicStatus(now = new Date()): Promise<AdminClinicStatus> {
  const book = await currentClinicBook(now);
  if (!book) return { book: null, members: 0, sent: 0, waiting: 0 };
  const members = await eligibleMembers(book);
  const have = await deliveredPersonIds(book.bookId);
  const sent = members.filter((m) => have.has(m.personId)).length;
  const message = await bookMessage(book);
  const messageWaiting = message ? (await notYetAnnounced(book, members.map((m) => m.personId))).length : 0;
  return { book: { id: book.bookId, titleEn: book.titleEn, titleFr: book.titleFr }, members: members.length, sent, waiting: members.length - sent, message, messageWaiting };
}

/** Of these members, those who have the book but have not received the central admin's message with it. */
async function notYetAnnounced(book: ClinicBook, personIds: string[]): Promise<string[]> {
  const rows = await prisma.bookDelivery.findMany({ where: { bookId: book.bookId, announcedAt: null, personId: { in: personIds } }, select: { personId: true } });
  return rows.map((r) => r.personId);
}

/**
 * A test for the central admin only: the message as members will receive it (English, then French), with the link to the book, in
 * their own private chat from the central administration. Nobody else receives anything, and no delivery is recorded.
 */
export async function adminSendsTestMessage(actorUserId: string, now = new Date()): Promise<{ sent: number } | { error: string } | null> {
  const book = await currentClinicBook(now);
  if (!book) return null;
  const message = await bookMessage(book);
  if (!message) return { error: 'There is no message for this book yet.' };
  const user = await prisma.user.findUnique({ where: { id: actorUserId }, select: { personId: true } });
  if (!user?.personId) return { error: 'Your account is not linked to a member profile, so the test cannot reach your chats.' };
  const files = await bookFiles(book);
  for (const language of ['en', 'fr'] as const) await sendBookWithMessage(user.personId, actorUserId, message, language, book, files);
  return { sent: 2 };
}

/**
 * The central admin sends the message to everyone who already has the book without it (it reached them before the message, or
 * from their leader): one private message each, with the link to the book. Never twice.
 */
export async function adminSendsMessageToHolders(actorUserId: string, now = new Date()): Promise<{ sent: number } | null> {
  const book = await currentClinicBook(now);
  if (!book) return null;
  const message = await bookMessage(book);
  if (!message) return { sent: 0 };
  const members = await eligibleMembers(book);
  const ids = await notYetAnnounced(book, members.map((m) => m.personId));
  const people = await prisma.person.findMany({ where: { id: { in: ids } }, select: { id: true, preferredLanguage: true } });
  const files = await bookFiles(book);
  let sent = 0;
  for (const p of people) {
    // Claim it first, so two taps never send it twice.
    const claim = await prisma.bookDelivery.updateMany({ where: { personId: p.id, bookId: book.bookId, announcedAt: null }, data: { announcedAt: new Date() } });
    if (claim.count === 0) continue;
    await sendBookWithMessage(p.id, actorUserId, message, p.preferredLanguage === 'fr' ? 'fr' : 'en', book, files);
    sent += 1;
  }
  return { sent };
}

async function firstAdminUserId(): Promise<string | null> {
  const u = await prisma.user.findFirst({ where: { role: 'ADMIN', active: true }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  return u?.id ?? null;
}

/** The central admin sends this month's book to everyone who does not have it. */
export async function adminSendsBookToAll(actorUserId: string, now = new Date()) {
  const book = await currentClinicBook(now);
  if (!book) return null;
  const members = await eligibleMembers(book);
  return deliverBook(book, members.map((m) => m.personId), { kind: 'ADMIN', userId: actorUserId, via: 'ADMIN' });
}

/**
 * The fallback: two days after the book opened (or after someone joined),
 * everyone who still does not have it is sent it, as a private message from
 * the central administration. Leaders get it at once. Returns how many were sent.
 */
export async function processClinicAutoSend(now = new Date()): Promise<number> {
  // Off until the central admin switches it on: until then they choose who gets the book.
  const settings = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { clinicAutoSend: true } });
  if (!settings?.clinicAutoSend) return 0;
  const book = await currentClinicBook(now);
  if (!book) return 0;
  const userId = await firstAdminUserId();
  if (!userId) return 0;
  const [members, have, leaders] = await Promise.all([
    eligibleMembers(book),
    deliveredPersonIds(book.bookId),
    prisma.roleAssignment.findMany({ where: { status: 'ACTIVE' }, select: { personId: true } }),
  ]);
  const leaderIds = new Set(leaders.map((l) => l.personId));
  const due = members
    .filter((m) => !have.has(m.personId))
    .filter((m) => leaderIds.has(m.personId) || now.getTime() - Math.max(book.startDate.getTime(), m.joinedAt.getTime()) >= AUTO_SEND_AFTER_MS)
    .map((m) => m.personId);
  if (due.length === 0) return 0;
  const r = await deliverBook(book, due, { kind: 'ADMIN', userId, via: 'AUTO' });
  return r.sent;
}

export function startClinicAutoSendLoop(): void {
  startAdaptiveLoop(processClinicAutoSend, (err) => console.error('[clinic] auto-send failed', { error: err instanceof Error ? err.message : String(err) }));
}

/** Whether this member receives the monthly book (they can unsubscribe, and subscribe again). */
export async function clinicBookSubscribed(personId: string): Promise<boolean> {
  const p = await prisma.person.findUnique({ where: { id: personId }, select: { clinicBookUnsubscribedAt: true } });
  return !p?.clinicBookUnsubscribedAt;
}

export async function setClinicBookSubscription(personId: string, subscribed: boolean): Promise<void> {
  await prisma.person.update({ where: { id: personId }, data: { clinicBookUnsubscribedAt: subscribed ? null : new Date() } });
}

// ---------------------------------------------------------------- the central admin chooses who gets the book

/** The automatic sending switch (off: the central admin sends). */
export async function clinicAutoSendOn(): Promise<boolean> {
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { clinicAutoSend: true } });
  return Boolean(s?.clinicAutoSend);
}
export async function setClinicAutoSend(on: boolean): Promise<void> {
  await prisma.settings.upsert({ where: { id: 'singleton' }, update: { clinicAutoSend: on }, create: { id: 'singleton', clinicAutoSend: on } as never });
}

/** The assemblies and groups the book can be sent to, with how many of their members already have it. */
export async function clinicCommunities(now = new Date()) {
  const book = await currentClinicBook(now);
  if (!book) return [];
  const have = await deliveredPersonIds(book.bookId);
  const rows = await prisma.community.findMany({
    where: { active: true, memberships: { some: { status: 'ACTIVE' } } },
    select: { id: true, name: true, memberships: { where: { status: 'ACTIVE' }, select: { personId: true } } },
    orderBy: { name: 'asc' },
  });
  return rows.map((c) => ({ id: c.id, name: c.name, members: c.memberships.length, sent: c.memberships.filter((m) => have.has(m.personId)).length }));
}

/** Members found by name, for choosing who gets the book, each with whether they already have it. */
export async function clinicPeopleSearch(search: string, now = new Date()) {
  const book = await currentClinicBook(now);
  if (!book || search.trim().length < 2) return [];
  const people = await prisma.person.findMany({
    where: { name: { contains: search.trim(), mode: 'insensitive' }, erasedAt: null, communityMemberships: { some: { status: 'ACTIVE' } } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
    take: 30,
  });
  const have = await deliveredPersonIds(book.bookId);
  return people.map((p) => ({ id: p.id, name: p.name, hasBook: have.has(p.id) }));
}

/** The central admin sends the book to the members of one assembly, or to the people they picked (skipping those who have it). */
export async function adminSendsBookTo(actorUserId: string, target: { communityId?: string; personIds?: string[] }, now = new Date()) {
  const book = await currentClinicBook(now);
  if (!book) return null;
  let ids: string[] = [];
  if (target.communityId) {
    const rows = await prisma.communityMembership.findMany({ where: { communityId: target.communityId, status: 'ACTIVE' }, select: { personId: true } });
    ids = rows.map((r) => r.personId);
  } else if (target.personIds?.length) {
    ids = target.personIds;
  }
  return deliverBook(book, [...new Set(ids)], { kind: 'ADMIN', userId: actorUserId, via: 'ADMIN' });
}

/**
 * One-time report for the central admin (3 December 2026): who sent the December book before he did. The deliveries were taken
 * back, so the traces left are the audit log (automatic sending switched on or off, sends by the central admin) and the phone
 * alerts members received: a leader sending the book to their people made one alert per person in the same minute.
 */
export async function logEarlyBookSenders(): Promise<void> {
  const since = new Date('2026-11-30T23:00:00Z');
  const audits = await prisma.auditLog.findMany({ where: { action: { in: ['CLINIC_AUTO_SEND_SET', 'CLINIC_BOOK_SENT', 'CLINIC_BOOK_SENT_TO_ALL'] }, createdAt: { gte: new Date('2026-11-01T00:00:00Z') } }, orderBy: { createdAt: 'asc' } });
  for (const a of audits) console.log('[clinic-report] audit', { action: a.action, at: a.createdAt.toISOString(), by: a.actorEmail ? 'central admin' : null, metadata: a.metadata });
  const alerts = await prisma.notification.findMany({ where: { type: 'PRIVATE_MESSAGE_RECEIVED', createdAt: { gte: since, lt: new Date('2026-12-03T08:00:00Z') } }, select: { createdAt: true, metadata: true } });
  const bursts = new Map<string, number>();
  for (const n of alerts) {
    const name = (n.metadata as { senderName?: string | null } | null)?.senderName;
    if (!name) continue;
    const key = `${name}|${n.createdAt.toISOString().slice(0, 16)}`;
    bursts.set(key, (bursts.get(key) ?? 0) + 1);
  }
  const rows = [...bursts].filter(([, count]) => count >= 3).map(([key, count]) => ({ sender: key.split('|')[0], minute: key.split('|')[1], people: count }));
  console.log('[clinic-report] leaders who sent a private message to 3 or more people in the same minute since 1 December', { count: rows.length });
  for (const r of rows) console.log('[clinic-report] burst', r);
}
