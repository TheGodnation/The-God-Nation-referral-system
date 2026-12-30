import { KEY_PATTERN, paths } from './chatKey';
import { isLang, type Lang } from './texts';
import type { Me } from './chatList';

// The two-way message line between the website (inside the web view) and the app. The website only ever talks to the app through
// these few messages, each checked strictly; anything else is ignored.

export type FromWeb =
  | { type: 'gn-session'; accessToken: string; refreshToken: string; expiresIn: number }
  | { type: 'gn-signed-out' }
  | { type: 'gn-badge'; count: number }
  | { type: 'gn-request-push' }
  | { type: 'gn-register' }
  | { type: 'gn-open-chat'; communityId: string; lang?: Lang }
  /** The website's Chats page is in front (`show`), or was left. `off`: the server wants the website's own page (the app's list stays away). */
  | { type: 'gn-chats'; show: boolean; off: boolean; lang?: Lang; me?: Me }
  | { type: 'gn-bell'; count: number }
  /** "Continue with Google": the app opens the phone's browser for it (core/signIn.ts). */
  | { type: 'gn-google' }
  /** A live is on (or over): keep the screen awake. */
  | { type: 'gn-awake'; on: boolean }
  /** The page's "share to other apps". */
  | { type: 'gn-share'; title: string; text: string; url: string }
  /** A picture or file the page made, to be kept on the phone or sent on; `data` is base64. */
  | { type: 'gn-file'; name: string; mime: string; data: string };

const TOKEN = /^[A-Za-z0-9_-]{20,200}$/;
/** The kinds of file a page may hand over. */
const FILE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf', 'text/csv': 'csv', 'text/plain': 'txt' };

/** Reads a message the web view sent; null when it is not one of ours. */
export function parseFromWeb(raw: unknown): FromWeb | null {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    // Only the two messages that carry words to share, or a file, may be long.
    const most = raw.startsWith('{"type":"gn-file"') ? 14_000_000 : raw.startsWith('{"type":"gn-share"') ? 12_000 : 2000;
    if (raw.length > most) return null;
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
    case 'gn-google':
      return { type: 'gn-google' };
    case 'gn-awake':
      return { type: 'gn-awake', on: m.on === true };
    case 'gn-share': {
      const words = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
      const share = { type: 'gn-share' as const, title: words(m.title, 200), text: words(m.text, 4000), url: words(m.url, 1000) };
      return share.text || share.url ? share : null;
    }
    case 'gn-file': {
      const { name, mime, data } = m;
      const ext = typeof mime === 'string' ? FILE_TYPES[mime] : undefined;
      if (!ext || typeof data !== 'string' || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) return null;
      // Nothing that could point to another folder; the ending always matches what the file is.
      const base = (typeof name === 'string' ? name : '').replace(/[^\p{L}\p{N} ._-]/gu, '_').replace(/^\.+/, '').replace(/\.[A-Za-z0-9]{1,5}$/, '').slice(0, 80);
      return { type: 'gn-file', name: `${base || 'the-god-nation'}.${ext}`, mime: mime as string, data };
    }
    case 'gn-register':
      return { type: 'gn-register' };
    case 'gn-open-chat': {
      const id = m.communityId;
      if (typeof id !== 'string' || !KEY_PATTERN.test(id)) return null;
      return { type: 'gn-open-chat', communityId: id, ...(isLang(m.lang) ? { lang: m.lang } : {}) };
    }
    case 'gn-chats': {
      const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
      const photo = text(m.photoUrl, 300);
      return {
        type: 'gn-chats',
        show: m.show === true && m.off !== true,
        off: m.off === true,
        ...(isLang(m.lang) ? { lang: m.lang } : {}),
        ...(typeof m.firstName === 'string' ? { me: { firstName: text(m.firstName, 60), photoUrl: /^\/api\/[A-Za-z0-9/?=&_.%-]+$/.test(photo) ? photo : null, sex: m.sex === 'MALE' || m.sex === 'FEMALE' ? m.sex : null, isNew: m.isNew === true, leaderId: /^[A-Za-z0-9-]{1,64}$/.test(text(m.leaderId, 65)) ? text(m.leaderId, 64) : null } } : {}),
      };
    }
    case 'gn-bell': {
      const c = m.count;
      return typeof c === 'number' && Number.isFinite(c) ? { type: 'gn-bell', count: Math.max(0, Math.min(999, Math.floor(c))) } : null;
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
  /** The app has its own Chats page. */
  chatList?: boolean;
  /** The app can sign in with Google through the phone's browser. */
  google?: boolean;
}

/** The script that gives the website the app's state (it also tells the page to look again). */
export function stateScript(state: NativeState): string {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `(function(){try{window.__GN_NATIVE=${json};window.dispatchEvent(new Event('gn-native-state'));}catch(e){}})();true;`;
}

/** Script that tells the website the app's own chat screen was closed (the page then goes back). */
export const chatClosedScript = "(function(){try{window.dispatchEvent(new Event('gn-native-chat-closed'));}catch(e){}})();true;";

/** Script that opens a page of the website from the app's own screens (the live event, a tab of the bottom bar); the path is checked before (urlGuard). */
export function openPageScript(path: string): string {
  // The website changes page by itself when it can (at once, nothing is loaded again); otherwise the address is opened.
  const p = JSON.stringify(path);
  return `(function(){try{if(window.__GN_GO&&${p}.indexOf('/member/')===0){window.__GN_GO(${p});}else{window.location.assign(${p});}}catch(e){}})();true;`;
}

/** Script that opens the same chat in the website instead (the app's own screen was left for a voice message, photo or card). */
export function openChatInWebScript(chatKey: string): string {
  return `(function(){try{window.location.replace(${JSON.stringify(paths(chatKey).web + '?web=1')});}catch(e){}})();true;`;
}
