import { idOf, kindOf, privateKey } from './chatKey';
import { t } from './texts';

// Forwarding a message to other chats: which chats can be chosen, and what the server is asked. The server checks everything again
// (reading the message, writing in each chat) and puts the "Forwarded" label on the copies; only the central admin may leave it off.

export const MAX_TARGETS = 5;

export interface ForwardTarget {
  /** The chat's key on the phone (see chatKey.ts). */
  key: string;
  name: string;
  photoUrl: string | null;
  /** When the chat last had a message (0 = never): the chats used last come first. */
  activityAt: number;
}

const time = (v: unknown) => (typeof v === 'string' ? Date.parse(v) || 0 : 0);
const list = (json: any): any[] => (Array.isArray(json?.items) ? json.items : []);

/** The member's assemblies and private chats together, the ones used last first. */
export function targetsFrom(memberships: unknown, privates: unknown, activity: unknown): ForwardTarget[] {
  const last = ((activity as any)?.groups ?? {}) as Record<string, string>;
  const groups = list(memberships)
    .filter((g) => typeof g.communityId === 'string' && (!g.status || g.status === 'ACTIVE'))
    .map((g) => ({ key: g.communityId as string, name: String(g.communityName ?? ''), photoUrl: null, activityAt: time(last[g.communityId]) }));
  const people = list(privates)
    .filter((p) => typeof p.id === 'string')
    .map((p) => ({
      key: privateKey(p.id),
      name: p.otherPartyType === 'CENTRAL_AUTHORITY' ? t('headquarters') : String(p.otherPartyName || t('someone')),
      photoUrl: typeof p.otherPartyPhotoUrl === 'string' ? p.otherPartyPhotoUrl : null,
      activityAt: time(p.lastMessage?.createdAt ?? p.createdAt),
    }));
  return [...groups, ...people].sort((a, b) => b.activityAt - a.activityAt || a.name.localeCompare(b.name));
}

/** Chooses or un-chooses a chat; never more than five. */
export function toggleTarget(picked: string[], key: string): string[] {
  if (picked.includes(key)) return picked.filter((k) => k !== key);
  return picked.length >= MAX_TARGETS ? picked : [...picked, key];
}

const ref = (key: string) => ({ kind: kindOf(key), chatId: idOf(key) });

export function forwardBody(fromKey: string, messageIds: string | string[], picked: string[], markForwarded?: boolean) {
  const ids = typeof messageIds === 'string' ? [messageIds] : messageIds;
  return { source: { ...ref(fromKey), ...(ids.length === 1 ? { messageId: ids[0] } : { messageIds: ids }) }, targets: picked.map(ref), ...(markForwarded === undefined ? {} : { markForwarded }) };
}
