// What stands at the top of a group chat, as on the website: a private message waiting from the National Coordinator, the faces of the
// people in the assembly, who is teaching now and who teaches today. The choosing and the wording live here (tested); ChatTop.tsx draws.

export interface TopFace { personId: string; name: string; photoUrl: string | null; online: boolean }
export interface PeopleSummary {
  /** The leaders' faces (gold rings), at most three. */
  leaders: TopFace[];
  /** Some members' faces: those online or with a photo first. */
  faces: TopFace[];
  /** How many more people there are than the faces shown. */
  more: number;
  total: number;
}
export interface TeachingNow { personId: string; name: string; photoUrl: string | null; topic: string | null; firstMessageId: string }
export interface TeachingToday { name: string; startsAt: string; passed: boolean }
export interface CoordinatorMessage { id: string; name: string; photoUrl: string | null; count: number }

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const url = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : []);
const face = (p: Record<string, unknown>): TopFace => ({ personId: text(p.personId), name: text(p.name), photoUrl: url(p.photoUrl), online: p.online === true });

/** The line of faces; null when there is nobody else to show. Only what is drawn is kept, however large the assembly. */
export function peopleSummary(members: unknown): PeopleSummary | null {
  const people = list(members).filter((p) => text(p.personId));
  if (people.length < 2) return null;
  const leaders = people.filter((p) => p.isLeader === true).slice(0, 3).map(face);
  const others = people.filter((p) => p.isLeader !== true && p.isYou !== true).map(face);
  const faces = others.sort((a, b) => Number(b.online) - Number(a.online) || Number(Boolean(b.photoUrl)) - Number(Boolean(a.photoUrl))).slice(0, 3);
  return { leaders, faces, more: people.length - leaders.length - faces.length, total: people.length };
}

export const moreLabel = (more: number): string => `+${more > 999 ? `${Math.round(more / 100) / 10}K` : more}`;

export function teachingNowOf(items: unknown, french: boolean): TeachingNow[] {
  return list(items)
    .filter((i) => text(i.firstMessageId))
    .map((i) => ({ personId: text(i.personId), name: text(i.name), photoUrl: url(i.photoUrl), topic: url(french ? i.topicFr : i.topicEn) ?? url(i.topicEn) ?? url(i.topicFr), firstMessageId: text(i.firstMessageId) }));
}

export function teachingTodayOf(items: unknown): TeachingToday[] {
  return list(items)
    .filter((i) => text(i.name) && !Number.isNaN(Date.parse(text(i.startsAt))))
    .map((i) => ({ name: text(i.name), startsAt: text(i.startsAt), passed: i.passed === true }));
}

/** "18:30" in Cameroon (UTC+1 all year), whatever the phone's own time zone. */
export function cameroonTime(iso: string): string {
  const d = new Date(Date.parse(iso) + 60 * 60 * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

/** The first unread private chat from the National Coordinator or Headquarters. */
export function coordinatorMessageOf(items: unknown): CoordinatorMessage | null {
  const row = list(items).find((r) => Number(r.unreadCount) > 0 && (r.otherPartyType === 'CENTRAL_AUTHORITY' || r.otherPartyBadge === 'NATIONAL_COORDINATOR'));
  if (!row || !text(row.id)) return null;
  return { id: text(row.id), name: text(row.otherPartyName) || 'Headquarters', photoUrl: url(row.otherPartyPhotoUrl), count: Number(row.unreadCount) };
}
