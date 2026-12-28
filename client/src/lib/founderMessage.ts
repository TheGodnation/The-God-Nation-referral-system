import { useEffect, useState } from 'react';
import { api } from './api';
import { cachedGet } from './cachedGet';
import { chatListKey } from './chatCache';
import { useMemberAuth } from './MemberAuthContext';
import type { ConversationRow } from '../components/chat/PrivateChatList';

// The private message the member has not read yet from the National Coordinator (the central admin, or Headquarters): shown as a moving
// sign in the Chats banner and as a gold line inside the assembly chat (asked by the central admin on 13 December 2026).

export interface FounderMessage {
  id: string;
  unreadCount: number;
  /** Their name when known (Headquarters has none: the caller says "Headquarters"). */
  name: string | null;
  photoUrl: string | null;
  preview: string | null;
}

/** The first unread private chat from the National Coordinator or Headquarters, whatever way it was started. */
export function pickFounderMessage(rows: ConversationRow[]): FounderMessage | null {
  const row = rows.find((r) => r.unreadCount > 0 && (r.otherPartyType === 'CENTRAL_AUTHORITY' || r.otherPartyBadge === 'NATIONAL_COORDINATOR'));
  if (!row) return null;
  return { id: row.id, unreadCount: row.unreadCount, name: row.otherPartyName ?? null, photoUrl: row.otherPartyPhotoUrl ?? null, preview: row.lastMessage?.body ?? null };
}

/** For pages that do not already hold the list of private chats (the assembly chat): the same list, kept on the phone. */
export function useFounderMessage(): FounderMessage | null {
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const [found, setFound] = useState<FounderMessage | null>(null);
  useEffect(() => {
    let alive = true;
    const path = '/api/private-messages/conversations?pageSize=100';
    (ownerId ? cachedGet<{ items: ConversationRow[] }>(path, chatListKey(ownerId)).then((r) => r.data) : api.get<{ items: ConversationRow[] }>(path))
      .then((r) => alive && setFound(Array.isArray(r?.items) ? pickFounderMessage(r.items) : null))
      .catch(() => {});
    // A fresh look every minute, so the line goes away soon after the message is read.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api
        .get<{ items: ConversationRow[] }>(path)
        .then((r) => alive && setFound(Array.isArray(r?.items) ? pickFounderMessage(r.items) : null))
        .catch(() => {});
    }, 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [ownerId]);
  return found;
}
