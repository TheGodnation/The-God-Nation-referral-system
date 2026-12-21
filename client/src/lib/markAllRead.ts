import { api } from './api';
import { refreshEverythingNow } from './liveLine';
import { setAppBadgeCount } from './appBadge';

/** Asks everything that shows an unread number to ask again (the Chats tab, the lists). */
export const UNREAD_REFRESH_EVENT = 'godnation:unread-refresh';

/** "Mark all as read": every assembly chat and every private chat of the member is read up to now. */
export async function markAllChatsRead(): Promise<void> {
  await api.post('/api/private-messages/read-all', {});
  setAppBadgeCount(0);
  try {
    window.dispatchEvent(new Event(UNREAD_REFRESH_EVENT));
  } catch {
    /* ignore */
  }
  refreshEverythingNow();
}
