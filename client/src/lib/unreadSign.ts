import type { ConversationRow } from '../components/chat/PrivateChatList';

// The moving envelope on the Chats banner: every unread private message, whoever sent it (asked by the central admin on 28 December 2026).

export interface UnreadSign {
  /** How many messages wait. */
  count: number;
  /** From how many private chats. */
  chats: number;
  /** The first of those chats (the one opened when there is only one). */
  id: string;
  name: string | null;
}

export function pickUnreadSign(rows: ConversationRow[]): UnreadSign | null {
  const unread = rows.filter((r) => r.unreadCount > 0);
  if (unread.length === 0) return null;
  return { count: unread.reduce((n, r) => n + r.unreadCount, 0), chats: unread.length, id: unread[0].id, name: unread[0].otherPartyName ?? null };
}
