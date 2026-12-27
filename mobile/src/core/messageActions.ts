import type { ServerMessage } from './chatStore';
import { kindOf, paths } from './chatKey';
import { describe } from './chatView';

// What can be done with one message of a chat (holding a finger on it): the same choices and rules as on the website.

/** The six quick reactions (the server accepts only these). */
export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

/** Why a message is reported. The person who looks at the report reads it in English, as for a post on the website. */
export const REPORT_KINDS = {
  IMMORAL: 'Immoral or indecent',
  HATEFUL: 'Hateful, abusive or cruel',
  FALSE_TEACHING: 'False or ungodly teaching',
  SCAM: 'Scam, lies or deception',
  OTHER: 'Something else that does not follow Christian standards',
} as const;
export type ReportKind = keyof typeof REPORT_KINDS;

export function reportReason(kind: ReportKind, note: string): string {
  const more = note.trim().slice(0, 900);
  return more ? `${REPORT_KINDS[kind]}: ${more}` : REPORT_KINDS[kind];
}

export interface ShownReaction { emoji: string; count: number; mine: boolean }

export function reactionsOf(m: ServerMessage): ShownReaction[] {
  const list = (m as Record<string, unknown>).reactions;
  if (!Array.isArray(list)) return [];
  return list.filter((r) => r && typeof r.emoji === 'string' && Number(r.count) > 0).map((r) => ({ emoji: r.emoji, count: Number(r.count), mine: r.mine === true }));
}

export interface MessageActions {
  react: boolean;
  reply: boolean;
  /** A copy can be sent to other chats (not for the special cards: a teaching, a gathering...). */
  forward: boolean;
  /** The text to copy; null when there is none. */
  copy: string | null;
  /** Who can be reported or blocked for it; null for my own messages, removed ones, and when the writer is not a member. */
  person: { id: string; name: string } | null;
  /** My own words, for 15 minutes after sending. */
  edit: boolean;
  /** My own message leaves my view only. */
  hide: boolean;
  /** My own message, for two days: removed for everybody. */
  unsend: boolean;
  /** Any message, by those who look after the assembly. */
  remove: boolean;
  /** Pin to (true) or take off (false) the top of the assembly's chat; null when this person may not. */
  pin: boolean | null;
}

/** As the server allows it (server/src/lib/chatActions.ts). */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const UNSEND_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

export interface Powers {
  administrator: boolean;
  canPin: boolean;
}
const NOTHING: MessageActions = { react: false, reply: false, forward: false, copy: null, person: null, edit: false, hide: false, unsend: false, remove: false, pin: null };

/** `other`: the other side of a private chat (its messages carry no writer, because there are only two people). */
export function actionsFor(m: ServerMessage, chatKey: string, other: { id: string | null; name: string }, canWrite: boolean, powers: Powers = { administrator: false, canPin: false }, now = Date.now()): MessageActions {
  const x = m as Record<string, any>;
  if (x.deleted || x.kind === 'JOINED') return NOTHING;
  const shown = describe(m);
  const age = now - Date.parse(m.createdAt);
  const isPrivate = kindOf(chatKey) === 'private';
  const id = isPrivate ? other.id : typeof x.senderPersonId === 'string' ? x.senderPersonId : null;
  const name = isPrivate ? other.name : String(x.senderName ?? '');
  return {
    react: true,
    reply: canWrite,
    forward: shown.kind !== 'open',
    copy: typeof x.body === 'string' && x.body.trim() ? x.body : null,
    person: !x.isOwn && id ? { id, name } : null,
    edit: canWrite && Boolean(x.isOwn) && !x.kind && typeof x.body === 'string' && Boolean(x.body) && age <= EDIT_WINDOW_MS,
    hide: Boolean(x.isOwn),
    unsend: Boolean(x.isOwn) && age <= UNSEND_WINDOW_MS,
    remove: !isPrivate && powers.administrator && !(x.isOwn && age <= UNSEND_WINDOW_MS),
    pin: !isPrivate && powers.canPin ? !x.pinned : null,
  };
}

/** What the server is told when a message is reported. */
export function reportBody(m: ServerMessage, chatKey: string, personId: string, kind: ReportKind, note: string) {
  return { personId, targetType: kindOf(chatKey) === 'private' ? 'PRIVATE_MESSAGE' : 'GROUP_MESSAGE', targetId: m.id, reason: reportReason(kind, note) };
}

/** The server's address of one message; `what`: the act on it (reaction, hide, unsend, pin), or the message itself. */
export const messagePath = (chatKey: string, messageId: string, what?: 'reaction' | 'hide' | 'unsend' | 'pin'): string =>
  `${paths(chatKey).messages}/${encodeURIComponent(messageId)}${what ? `/${what}` : ''}`;
