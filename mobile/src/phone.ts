import * as SecureStore from 'expo-secure-store';
import { ORIGIN } from './config';
import { ChatSync } from './core/chatSync';
import type { ChatStore } from './core/chatStore';
import { openChatStore } from './core/expoSqliteDb';
import { isLang, setLang } from './core/texts';
import { TokenStore, type SecureStorage } from './core/tokens';
import { removeCopies } from './chat/files';
import { uploadFile } from './chat/media';

// What the app has one of: the sign-in, the saved chats and the talk with the server. The screen and the work done while the app is closed
// share them (two of them at once could renew the sign-in twice with the same key, which the server takes for a stolen one).

export const secureStorage: SecureStorage = {
  get: (k) => SecureStore.getItemAsync(k),
  set: (k, v) => SecureStore.setItemAsync(k, v),
  remove: (k) => SecureStore.deleteItemAsync(k),
};

export const tokens = new TokenStore(secureStorage, ORIGIN, (u, i) => fetch(u, i) as never);

let chats: { store: ChatStore; sync: ChatSync } | null | undefined;

/** The saved chats and what talks to the server about them; null when this phone cannot keep them (the website's chat is used then). */
export function phoneChats(): { store: ChatStore; sync: ChatSync } | null {
  if (chats !== undefined) return chats;
  try {
    const store = openChatStore(removeCopies);
    const kept = store.getMeta('lang'); // the language the member read last time
    if (isLang(kept)) setLang(kept);
    chats = { store, sync: new ChatSync({ store, origin: ORIGIN, fetchFn: (u, i) => fetch(u, i) as never, accessToken: () => tokens.accessToken(), uploadFile }) };
  } catch {
    chats = null;
  }
  return chats;
}

export const somethingWaits = (): boolean => phoneChats()?.store.outbox().some((o) => o.state === 'waiting') ?? false;
