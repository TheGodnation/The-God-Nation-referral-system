import { attachmentLabel, dayLabel, timeLabel } from './chatView';
import { plainText } from './richText';
import { getLang, plural, t } from './texts';

// The Chats page on the app's own screen: which assemblies and private chats, in which order, with which words. The same order and rules
// as the website's page (client/src/pages/MemberChatsPage.tsx and components/chat/PrivateChatList.tsx). Pure logic.

export interface Membership { communityId: string; communityName: string; status: string; generation?: number | null; isLeadershipTeam?: boolean; asCoordinator?: boolean }
export interface LastMessage { senderName?: string; isOwn: boolean; body: string | null; deleted?: boolean; deletedBySender?: boolean; attachmentMimeType: string | null; createdAt: string; status?: string }
export interface Face { personId: string; name: string; photoUrl: string }
export interface GroupMeta { name?: string | null; photoUrl?: string | null; unreadCount: number; memberCount?: number; onlineCount?: number; faces?: Face[]; agreementRequired?: boolean; lastMessage?: LastMessage | null }
export interface PrivateChat {
  id: string;
  createdAt: string;
  otherPartyType: string;
  otherPartyName?: string | null;
  otherPartyPersonId?: string;
  otherPartyPhotoUrl?: string | null;
  otherPartyBadge?: string | null;
  otherPartyLanguage?: string | null;
  unreadCount: number;
  lastMessage?: LastMessage | null;
}
/** Who is signed in, as the website told the app (kept for the next opening). */
export interface Me { firstName: string; photoUrl: string | null; sex: 'MALE' | 'FEMALE' | null; isNew: boolean; leaderId: string | null }

export type Metas = Record<string, GroupMeta | undefined>;

const rank = (m: Membership) => (m.generation === 0 ? 0 : m.isLeadershipTeam ? 1 : 2 + (m.generation ?? 999));
const byPlace = (x: Membership, y: Membership) => rank(x) - rank(y) || x.communityName.localeCompare(y.communityName);

/** The three important groups come first: the General Assembly or Headquarters, the Coordination team, Leadership development. */
export function priorityOf(m: Membership): number {
  const n = m.communityName.toLowerCase();
  if (n.includes('coordination')) return 1;
  if (n.includes('leadership development')) return 2;
  return n.includes('headquarter') || n.includes('general assembly') || /\bhq\b/.test(n) ? 0 : 3;
}

const FIRST = 2;
export interface Arranged { first: Membership[]; folded: Membership[]; coordinator: Membership[] }

/** The groups always in view, those folded behind a button (newest message first), and those the National Coordinator only looks after. */
export function arrange(all: Membership[], metas: Metas): Arranged {
  const active = all.filter((m) => m.status === 'ACTIVE');
  const at = (m: Membership) => metas[m.communityId]?.lastMessage?.createdAt ?? '';
  const mine = active.filter((m) => !m.asCoordinator).sort(byPlace).sort((x, y) => priorityOf(x) - priorityOf(y) || (priorityOf(x) === 3 ? at(y).localeCompare(at(x)) : 0));
  const shown = Math.max(FIRST, mine.filter((m) => priorityOf(m) < 3).length);
  return { first: mine.slice(0, shown), folded: mine.slice(shown), coordinator: active.filter((m) => m.asCoordinator).sort(byPlace) };
}

/** Private chats, the one with the newest message on top. */
export const newestFirst = (chats: PrivateChat[]): PrivateChat[] => {
  const at = (c: PrivateChat) => Date.parse(c.lastMessage?.createdAt ?? c.createdAt) || 0;
  return [...chats].sort((a, b) => at(b) - at(a));
};

export const isHeadquarters = (c: PrivateChat) => c.otherPartyType === 'CENTRAL_AUTHORITY';
export const nameOf = (c: PrivateChat) => (isHeadquarters(c) ? t('headquarters') : c.otherPartyName || t('someone'));

/** The latest message in one line. */
export function lastLine(m: LastMessage): string {
  if (m.deleted) return `🚫 ${t(m.isOwn && m.deletedBySender !== false ? 'you_deleted' : m.deletedBySender === false ? 'removed' : 'deleted')}`;
  const words = m.body ? plainText(m.body).replace(/\s+/g, ' ').trim() : '';
  if (words) return words;
  const mime = m.attachmentMimeType ?? '';
  return mime ? attachmentLabel(mime.startsWith('audio/') ? 'voice' : mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : 'file') : '';
}

/** "10:45" today, "Yesterday", or a short date. */
export function listTime(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return '';
  const day = dayLabel(at, now);
  if (day === t('today')) return timeLabel(at);
  if (day === t('yesterday')) return day;
  return new Date(at).toLocaleDateString(getLang() === 'fr' ? 'fr-FR' : 'en-GB', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** An unread private message from the National Coordinator or Headquarters. */
export const founderMessage = (chats: PrivateChat[]): PrivateChat | null =>
  chats.find((c) => c.unreadCount > 0 && (isHeadquarters(c) || c.otherPartyBadge === 'NATIONAL_COORDINATOR')) ?? null;

export function greeting(me: Me | null, hour = new Date().getHours()): string {
  const name = me?.firstName ?? '';
  const words = t(me?.isNew ? 'welcome' : hour < 12 ? 'greet_morning' : hour < 18 ? 'greet_afternoon' : 'greet_evening', { name });
  return name ? words : words.replace(/,\s*$/, '');
}

export const newLabel = (count: number) => plural('list_new_one', 'list_new_other', count);
/** "1,240" or "1 240". */
export const number = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, getLang() === 'fr' ? '\u202f' : ',');

export type ListRow =
  | { type: 'hero' } | { type: 'notify' } | { type: 'markall' }
  | { type: 'heading'; which: 'groups' | 'private'; count: number }
  | { type: 'group'; group: Membership; meta: GroupMeta | undefined }
  | { type: 'more'; count: number; unread: number }
  | { type: 'newin'; groups: { id: string; name: string; count: number }[] }
  | { type: 'coordinator' }
  | { type: 'private'; chat: PrivateChat }
  | { type: 'older' } | { type: 'none' } | { type: 'noassembly' } | { type: 'find'; empty: boolean } | { type: 'rest' } | { type: 'loading' };
export const rowKey = (r: ListRow): string => (r.type === 'group' ? `g:${r.group.communityId}` : r.type === 'private' ? `p:${r.chat.id}` : r.type === 'heading' ? `h:${r.which}` : r.type);

export interface ListState {
  groups: Membership[] | null;
  metas: Metas;
  chats: PrivateChat[] | null;
  /** How many private chats the server has in all. */
  total: number;
  /** The folded assemblies were opened. */
  open: boolean;
  askForNotifications: boolean;
}

export const unreadIn = (s: Pick<ListState, 'groups' | 'metas' | 'chats'>) => {
  const groups = (s.groups ?? []).filter((m) => m.status === 'ACTIVE').reduce((n, m) => n + (s.metas[m.communityId]?.unreadCount ?? 0), 0);
  const privates = (s.chats ?? []).reduce((n, c) => n + (c.unreadCount ?? 0), 0);
  return { groups, privates, all: groups + privates };
};

/** Everything on the page, from top to bottom. */
export function listRows(s: ListState): ListRow[] {
  const { first, folded, coordinator } = arrange(s.groups ?? [], s.metas);
  const unread = unreadIn(s);
  const card = (group: Membership): ListRow => ({ type: 'group', group, meta: s.metas[group.communityId] });
  const rows: ListRow[] = [{ type: 'hero' }];
  if (s.askForNotifications) rows.push({ type: 'notify' });
  if (unread.all > 0) rows.push({ type: 'markall' });
  rows.push({ type: 'heading', which: 'groups', count: unread.groups });
  if (s.groups === null) rows.push({ type: 'loading' });
  else if (!first.length && !coordinator.length) rows.push({ type: 'noassembly' });
  rows.push(...first.map(card));
  const hidden = [...folded, ...coordinator];
  if (hidden.length && !s.open) {
    const fresh = hidden.map((m) => ({ id: m.communityId, name: s.metas[m.communityId]?.name || m.communityName, count: s.metas[m.communityId]?.unreadCount ?? 0 })).filter((g) => g.count > 0);
    rows.push({ type: 'more', count: hidden.length, unread: fresh.reduce((n, g) => n + g.count, 0) });
    if (fresh.length) rows.push({ type: 'newin', groups: fresh });
  } else {
    rows.push(...folded.map(card));
    if (coordinator.length) rows.push({ type: 'coordinator' }, ...coordinator.map(card));
  }
  rows.push({ type: 'heading', which: 'private', count: unread.privates });
  const chats = newestFirst(s.chats ?? []);
  rows.push(...chats.map((chat): ListRow => ({ type: 'private', chat })));
  if (chats.length < s.total) rows.push({ type: 'older' });
  if (s.chats !== null) rows.push({ type: 'find', empty: chats.length === 0 });
  rows.push({ type: 'rest' });
  return rows;
}
