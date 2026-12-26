import type { ServerMessage } from './chatStore';
import { idOf, kindOf } from './chatKey';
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
}

/** `other`: the other side of a private chat (its messages carry no writer, because there are only two people). */
export function actionsFor(m: ServerMessage, chatKey: string, other: { id: string | null; name: string }, canWrite: boolean): MessageActions {
  const x = m as Record<string, any>;
  if (x.deleted || x.kind === 'JOINED') return { react: false, reply: false, forward: false, copy: null, person: null };
  const shown = describe(m);
  const isPrivate = kindOf(chatKey) === 'private';
  const id = isPrivate ? other.id : typeof x.senderPersonId === 'string' ? x.senderPersonId : null;
  const name = isPrivate ? other.name : String(x.senderName ?? '');
  return {
    react: true,
    reply: canWrite,
    forward: !(shown.kind === 'open' && shown.why === 'card'),
    copy: typeof x.body === 'string' && x.body.trim() ? x.body : null,
    person: !x.isOwn && id ? { id, name } : null,
  };
}

/** What the server is told when a message is reported. */
export function reportBody(m: ServerMessage, chatKey: string, personId: string, kind: ReportKind, note: string) {
  return { personId, targetType: kindOf(chatKey) === 'private' ? 'PRIVATE_MESSAGE' : 'GROUP_MESSAGE', targetId: m.id, reason: reportReason(kind, note) };
}

export const reactionPath = (chatKey: string, messageId: string): string => {
  const id = encodeURIComponent(idOf(chatKey));
  const base = kindOf(chatKey) === 'private' ? `/api/private-messages/conversations/${id}` : `/api/communities/${id}/conversation`;
  return `${base}/messages/${encodeURIComponent(messageId)}/reaction`;
};
