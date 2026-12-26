import { KEY_PATTERN, paths } from './chatKey';
import { isLang, type Lang } from './texts';

// The two-way message line between the website (inside the web view) and the app. The website only ever talks to the app through
// these few messages, each checked strictly; anything else is ignored.

export type FromWeb =
  | { type: 'gn-session'; accessToken: string; refreshToken: string; expiresIn: number }
  | { type: 'gn-signed-out' }
  | { type: 'gn-badge'; count: number }
  | { type: 'gn-request-push' }
  | { type: 'gn-register' }
  | { type: 'gn-open-chat'; communityId: string; lang?: Lang };

const TOKEN = /^[A-Za-z0-9_-]{20,200}$/;

/** Reads a message the web view sent; null when it is not one of ours. */
export function parseFromWeb(raw: unknown): FromWeb | null {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > 2000) return null;
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object') return null;
  const m = data as Record<string, unknown>;
  switch (m.type) {
    case 'gn-session': {
      const { accessToken, refreshToken, expiresIn } = m;
      if (typeof accessToken !== 'string' || typeof refreshToken !== 'string' || !TOKEN.test(accessToken) || !TOKEN.test(refreshToken)) return null;
      if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0 || expiresIn > 24 * 3600) return null;
      return { type: 'gn-session', accessToken, refreshToken, expiresIn };
    }
    case 'gn-signed-out':
      return { type: 'gn-signed-out' };
    case 'gn-badge': {
      const c = m.count;
      if (typeof c !== 'number' || !Number.isFinite(c)) return null;
      return { type: 'gn-badge', count: Math.max(0, Math.min(9999, Math.floor(c))) };
    }
    case 'gn-request-push':
      return { type: 'gn-request-push' };
    case 'gn-register':
      return { type: 'gn-register' };
    case 'gn-open-chat': {
      const id = m.communityId;
      if (typeof id !== 'string' || !KEY_PATTERN.test(id)) return null;
      return { type: 'gn-open-chat', communityId: id, ...(isLang(m.lang) ? { lang: m.lang } : {}) };
    }
    default:
      return null;
  }
}

export type PushPermission = 'granted' | 'denied' | 'undetermined';

/** What the website knows about the app: set before the page loads, and again whenever it changes. */
export interface NativeState {
  push: PushPermission;
  /** The app already holds its own sign-in tokens (the website then does not hand over new ones). */
  hasSession: boolean;
  version: string;
  platform: 'android' | 'ios';
  /** Why the phone is (not) registered for notifications, in a few plain words, for the test-alert message. */
  diag?: string;
  /** The app can show the assembly chat on its own screen (it has a sign-in and its own store). */
  chat?: boolean;
  /** The app can also show private chats on its own screen (an older app that can only show assembly chats does not say this). */
  chatPrivate?: boolean;
}

/** The script that gives the website the app's state (it also tells the page to look again). */
export function stateScript(state: NativeState): string {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `(function(){try{window.__GN_NATIVE=${json};window.dispatchEvent(new Event('gn-native-state'));}catch(e){}})();true;`;
}

/** Script that tells the website the app's own chat screen was closed (the page then goes back). */
export const chatClosedScript = "(function(){try{window.dispatchEvent(new Event('gn-native-chat-closed'));}catch(e){}})();true;";

/** Script that opens a page of the website from the app's own chat screen (the live event); the path is checked before (urlGuard). */
export function openPageScript(path: string): string {
  return `(function(){try{window.location.assign(${JSON.stringify(path)});}catch(e){}})();true;`;
}

/** Script that opens the same chat in the website instead (the app's own screen was left for a voice message, photo or card). */
export function openChatInWebScript(chatKey: string): string {
  return `(function(){try{window.location.replace(${JSON.stringify(paths(chatKey).web + '?web=1')});}catch(e){}})();true;`;
}
