import { prisma } from './prisma';
import { startAdaptiveLoop } from './activity';
import { isCentralAdminPerson } from './centralAdmin';
import { getOrCreatePrivateConversation } from './privateMessaging';
import { notifyPrivateMessageReceived } from './notifications';
import { CLIENT_URL } from './env';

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

/** Sends the book to these people (skipping those who already have it), each as a private message. */
export async function deliverBook(book: ClinicBook, personIds: string[], sender: Sender): Promise<{ sent: number; alreadyHad: number }> {
  const have = await deliveredPersonIds(book.bookId);
  const people = await prisma.person.findMany({ where: { id: { in: personIds } }, select: { id: true, preferredLanguage: true } });
  let sent = 0;
  let alreadyHad = 0;
  for (const p of people) {
    if (have.has(p.id)) {
      alreadyHad += 1;
      continue;
    }
    try {
      await prisma.bookDelivery.create({
        data: { personId: p.id, bookId: book.bookId, via: sender.kind === 'LEADER' ? 'LEADER' : sender.via, sentByPersonId: sender.kind === 'LEADER' ? sender.personId : null },
      });
    } catch {
      alreadyHad += 1; // someone sent it at the same moment
      continue;
    }
    const body = sentMessage({ en: book.titleEn, fr: book.titleFr ?? book.titleEn }, p.preferredLanguage === 'fr' ? 'fr' : 'en', book.bookId);
    if (sender.kind === 'LEADER') {
      const conversation = await getOrCreatePrivateConversation(p.id, { type: 'PERSON', personId: sender.personId });
      await prisma.privateMessage.create({ data: { conversationId: conversation.id, senderPersonId: sender.personId, body } });
      await notifyPrivateMessageReceived(conversation, { type: 'PERSON', personId: sender.personId }).catch(() => {});
    } else {
      const conversation = await getOrCreatePrivateConversation(p.id, { type: 'USER', userId: sender.userId });
      await prisma.privateMessage.create({ data: { conversationId: conversation.id, senderUserId: sender.userId, body } });
      await notifyPrivateMessageReceived(conversation, { type: 'USER', userId: sender.userId }).catch(() => {});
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

/** One tap: send this month's book to every one of the leader's people who does not have it yet. */
export async function leaderSendsBook(leaderPersonId: string, now = new Date()) {
  const book = await currentClinicBook(now);
  if (!book) return null;
  const assignments = await prisma.followUpAssignment.findMany({ where: { followerId: leaderPersonId, status: 'ACTIVE' }, select: { followedPersonId: true } });
  const eligible = new Set((await eligibleMembers(book)).map((m) => m.personId));
  const ids = [...new Set(assignments.map((a) => a.followedPersonId))].filter((id) => eligible.has(id));
  return deliverBook(book, ids, { kind: 'LEADER', personId: leaderPersonId });
}

export interface AdminClinicStatus {
  book: { id: string; titleEn: string; titleFr: string | null } | null;
  members: number;
  sent: number;
  waiting: number;
}

export async function adminClinicStatus(now = new Date()): Promise<AdminClinicStatus> {
  const book = await currentClinicBook(now);
  if (!book) return { book: null, members: 0, sent: 0, waiting: 0 };
  const members = await eligibleMembers(book);
  const have = await deliveredPersonIds(book.bookId);
  const sent = members.filter((m) => have.has(m.personId)).length;
  return { book: { id: book.bookId, titleEn: book.titleEn, titleFr: book.titleFr }, members: members.length, sent, waiting: members.length - sent };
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
