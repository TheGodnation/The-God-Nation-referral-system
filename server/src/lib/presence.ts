import { prisma } from './prisma';
import { profilePhotoPath } from './profilePhoto';

// Online / last seen / typing — WhatsApp-style presence.
//
// "Online" means the person's app has talked to the server recently: the
// member app checks in every 30 seconds while it is open on screen (and
// every chat refreshes more often), and loadMemberSession records
// Person.lastSeenAt. When the app is closed or hidden, the check-ins stop
// and after ONLINE_WINDOW_MS the person shows as "last seen …".

export const ONLINE_WINDOW_MS = 75 * 1000;
/** Don't write lastSeenAt more often than this per person. */
export const LAST_SEEN_WRITE_EVERY_MS = 20 * 1000;

export function isOnline(lastSeenAt: Date | null | undefined, now = Date.now()): boolean {
  return Boolean(lastSeenAt) && now - lastSeenAt!.getTime() < ONLINE_WINDOW_MS;
}

/** Records that personId is using the app right now (throttled). */
export function touchLastSeen(personId: string, previous: Date | null | undefined): void {
  const now = Date.now();
  if (previous && now - previous.getTime() < LAST_SEEN_WRITE_EVERY_MS) return;
  prisma.person.update({ where: { id: personId }, data: { lastSeenAt: new Date(now) } }).catch(() => {});
}

// ---------------------------------------------------------------- typing
// Kept in memory: "typing…" only matters for a few seconds, so it is never
// stored in the database. (One server instance; if there were several, a
// person might briefly not see "typing…" — harmless.)
const TYPING_FOR_MS = 6 * 1000;
type Activity = { name: string; until: number; kind: 'typing' | 'recording'; live: boolean };
const typing = new Map<string, Map<string, Activity>>();

/** Marks someone as typing (or recording a voice message) in this chat for the next few seconds.
 * Returns true when this is news to the others (they were not already shown as doing the same), so the live line can tell them now. */
export function setTyping(chatKey: string, personId: string, name: string, opts: { recording?: boolean; live?: boolean } = {}): boolean {
  let chat = typing.get(chatKey);
  if (!chat) {
    chat = new Map();
    typing.set(chatKey, chat);
  }
  const kind = opts.recording ? 'recording' : 'typing';
  const before = chat.get(personId);
  const changed = !before || before.until < Date.now() || before.kind !== kind;
  chat.set(personId, { name, until: Date.now() + TYPING_FOR_MS, kind, live: Boolean(opts.recording && opts.live) });
  return changed;
}

/** Stops showing someone as typing or recording. Returns true when they were being shown. */
export function clearTyping(chatKey: string, personId: string): boolean {
  const chat = typing.get(chatKey);
  const was = Boolean(chat?.get(personId) && (chat.get(personId) as Activity).until >= Date.now());
  chat?.delete(personId);
  return was;
}

function activeIn(chatKey: string, viewerPersonId: string | null, kind: Activity['kind']): Activity[] {
  const chat = typing.get(chatKey);
  if (!chat) return [];
  const now = Date.now();
  const found: Activity[] = [];
  for (const [personId, entry] of chat) {
    if (entry.until < now) chat.delete(personId);
    else if (personId !== viewerPersonId && entry.kind === kind) found.push(entry);
  }
  if (chat.size === 0) typing.delete(chatKey);
  return found;
}

/** Names of people typing in this chat now (never the viewer). */
export function whoIsTyping(chatKey: string, viewerPersonId: string | null): string[] {
  return activeIn(chatKey, viewerPersonId, 'typing').map((e) => e.name);
}

/** People recording a voice message in this chat now (never the viewer), and whether it is a live teaching. */
export function whoIsRecording(chatKey: string, viewerPersonId: string | null): { name: string; live: boolean }[] {
  return activeIn(chatKey, viewerPersonId, 'recording').map((e) => ({ name: e.name, live: e.live }));
}

// ---------------------------------------------------------------- groups

export interface AudienceMember {
  personId: string;
  name: string;
  photoUrl: string | null;
  lastSeenAt: Date | null;
}

/** Everyone who belongs to a group's chat: active members plus the
 * group's active leaders (each person once). */
export async function communityAudience(communityId: string): Promise<AudienceMember[]> {
  const select = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true, lastSeenAt: true } as const;
  const [memberships, leaders] = await Promise.all([
    prisma.communityMembership.findMany({ where: { communityId, status: 'ACTIVE' }, select: { person: { select } } }),
    prisma.roleAssignment.findMany({
      where: { communityId, roleType: 'SCOPED_LEADER', status: 'ACTIVE' },
      select: { person: { select } },
    }),
  ]);
  const byId = new Map<string, AudienceMember>();
  for (const row of [...memberships, ...leaders]) {
    const p = row.person;
    if (!p || byId.has(p.id)) continue;
    byId.set(p.id, { personId: p.id, name: p.name, photoUrl: profilePhotoPath(p), lastSeenAt: p.lastSeenAt });
  }
  return [...byId.values()];
}

/**
 * What the Chats list shows on a group card: how many people are in it (members plus leaders, each once) and a few faces of
 * people who have a profile photo (leaders first, then whoever was here most recently). Light on purpose: one count and
 * two small lookups, never the whole member list (Headquarters is large and the list polls every minute).
 */
export async function groupFaces(communityId: string, max = 5): Promise<{ memberCount: number; onlineCount: number; faces: { personId: string; name: string; photoUrl: string }[] }> {
  const select = { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true } as const;
  const onlineSince = new Date(Date.now() - ONLINE_WINDOW_MS);
  const [memberCount, onlineCount, leaders, recent] = await Promise.all([
    prisma.communityMembership.count({ where: { communityId, status: 'ACTIVE' } }),
    prisma.communityMembership.count({ where: { communityId, status: 'ACTIVE', person: { lastSeenAt: { gte: onlineSince } } } }),
    prisma.roleAssignment.findMany({
      where: { communityId, roleType: 'SCOPED_LEADER', status: 'ACTIVE' },
      select: { person: { select } },
    }),
    prisma.communityMembership.findMany({
      where: { communityId, status: 'ACTIVE', person: { photoStorageKey: { not: null } } },
      orderBy: { person: { lastSeenAt: { sort: 'desc', nulls: 'last' } } },
      take: max,
      select: { person: { select } },
    }),
  ]);
  // A leader who is not also a member still counts as someone in the group.
  const leaderIds = leaders.map((l) => l.person.id);
  const leaderMembers = leaderIds.length ? await prisma.communityMembership.count({ where: { communityId, status: 'ACTIVE', personId: { in: leaderIds } } }) : 0;
  const faces: { personId: string; name: string; photoUrl: string }[] = [];
  const seen = new Set<string>();
  for (const row of [...leaders, ...recent]) {
    const p = row.person;
    const photoUrl = profilePhotoPath(p);
    if (!photoUrl || seen.has(p.id)) continue;
    seen.add(p.id);
    faces.push({ personId: p.id, name: p.name, photoUrl });
    if (faces.length >= max) break;
  }
  return { memberCount: memberCount + (leaderIds.length - leaderMembers), onlineCount, faces };
}

export type TickStatus = 'sent' | 'delivered' | 'read';

/**
 * WhatsApp rule for one message in a group:
 *  ✓   sent       — saved on the server
 *  ✓✓  delivered  — every other person has opened the app since it was sent
 *  ✓✓  read(blue) — every other person has opened the chat since it was sent
 */
export function groupMessageReceipt(
  message: { createdAt: Date; senderPersonId: string },
  audience: AudienceMember[],
  readAtByPerson: Map<string, Date>,
) {
  const others = audience.filter((a) => a.personId !== message.senderPersonId);
  const t = message.createdAt.getTime();
  const readBy = others.filter((a) => (readAtByPerson.get(a.personId)?.getTime() ?? 0) >= t);
  const deliveredTo = others.filter(
    (a) => (readAtByPerson.get(a.personId)?.getTime() ?? 0) >= t || (a.lastSeenAt?.getTime() ?? 0) >= t,
  );
  const total = others.length;
  const status: TickStatus =
    total > 0 && readBy.length === total ? 'read' : total > 0 && deliveredTo.length === total ? 'delivered' : 'sent';
  return { status, total, readBy, deliveredTo };
}
