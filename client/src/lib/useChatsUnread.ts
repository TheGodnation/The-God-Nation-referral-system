import { useEffect, useState } from 'react';
import { setAppBadgeCount } from './appBadge';
import { UNREAD_REFRESH_EVENT } from './markAllRead';
import { api } from './api';

// How many messages are waiting for the member across ALL their assemblies and private chats, for the red number on the
// Assembly chat tab. Asked again every minute (only while the page is showing), whenever the member moves to another page,
// and when they come back to the app. Any failure (offline, signed out) simply shows no number.
export function useChatsUnread(refreshKey?: string): number {
  const [total, setTotal] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{ total?: number; chats?: number }>('/api/private-messages/unread-summary')
        .then((r) => {
          // The icon's red number follows the real count whenever the app learns it (even if this screen is gone).
          setAppBadgeCount(r?.chats ?? r?.total ?? 0);
          if (alive) setTotal(Math.max(0, Number(r?.total) || 0));
        })
        .catch(() => {});
    void load();
    const timer = window.setInterval(() => document.visibilityState !== 'hidden' && void load(), 60000);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(UNREAD_REFRESH_EVENT, load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(UNREAD_REFRESH_EVENT, load);
    };
  }, [refreshKey]);
  return total;
}
