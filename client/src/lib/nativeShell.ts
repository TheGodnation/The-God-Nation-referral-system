// The phone app (the "shell") shows this website inside a web view. These helpers let the website notice that, tell the app a few
// things (signed in, signed out, the red number, "ask for notifications") and read what the app knows. On the web they do nothing.
// The messages are the ones the app accepts (mobile/src/core/bridge.ts); anything else it ignores.

type NativeWindow = Window & {
  ReactNativeWebView?: { postMessage: (message: string) => void };
  __GN_NATIVE?: { push?: 'granted' | 'denied' | 'undetermined'; hasSession?: boolean; version?: string; platform?: string; diag?: string; chat?: boolean; chatPrivate?: boolean; chatList?: boolean; google?: boolean };
  __GN_GO?: (path: string) => void;
};
const w = (): NativeWindow | null => (typeof window === 'undefined' ? null : (window as NativeWindow));

/** True inside the phone app. */
export function isNativeShell(): boolean {
  const win = w();
  if (!win) return false;
  if (typeof win.ReactNativeWebView?.postMessage === 'function') return true;
  return typeof navigator !== 'undefined' && /GodNationApp\//.test(navigator.userAgent);
}

export function postToNative(message: object): void {
  try {
    w()?.ReactNativeWebView?.postMessage(JSON.stringify(message));
  } catch {
    /* not in the app */
  }
}

export type NativePush = 'granted' | 'denied' | 'undetermined';

/** What the app says about notifications on this phone (the app sets it before the page loads, and again when it changes). */
export function nativePushState(): NativePush {
  const p = w()?.__GN_NATIVE?.push;
  return p === 'granted' || p === 'denied' ? p : 'undetermined';
}

export function nativePlatform(): 'android' | 'ios' | undefined {
  const p = w()?.__GN_NATIVE?.platform;
  return p === 'android' || p === 'ios' ? p : undefined;
}

/** Why the phone app is (not) registered for notifications, as the app says it (for the test-alert message). */
export function nativeDiag(): string {
  const d = w()?.__GN_NATIVE?.diag;
  return typeof d === 'string' ? d.slice(0, 160) : '';
}

/** Asks the app to try registering this phone for notifications again; resolves when the app has answered (or after a few seconds). */
export function requestNativeRegister(timeoutMs = 6000): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      stop();
      clearTimeout(timer);
      resolve();
    };
    const stop = onNativeState(done);
    const timer = setTimeout(done, timeoutMs);
    postToNative({ type: 'gn-register' });
  });
}

/** True when the app can sign in with Google through the phone's browser (Google refuses to work inside the app itself). */
export function nativeGoogleSupported(): boolean {
  return w()?.__GN_NATIVE?.google === true;
}

/** Asks the app to open the browser on the sign-in page that hands the sign-in back to it (pages/MemberAppSignInPage). */
export function askNativeGoogle(): void {
  postToNative({ type: 'gn-google' });
}

/** True when the phone app can show the assembly chat on its own screen (it has a sign-in on this phone and its own saved store). */
export function nativeChatSupported(): boolean {
  return w()?.__GN_NATIVE?.chat === true;
}

/** True when the app can also show private chats on its own screen (an older app that only shows assembly chats does not say so). */
export function nativePrivateChatSupported(): boolean {
  return w()?.__GN_NATIVE?.chatPrivate === true;
}

/** True when the app has its own Chats page. */
export function nativeChatListSupported(): boolean {
  return w()?.__GN_NATIVE?.chatList === true;
}

export interface NativeMe { firstName: string; photoUrl: string | null; sex: string | null; isNew: boolean; leaderId: string | null }

/** Tells the app that the Chats page is in front, so that it shows its own (with who is signed in). */
export function showNativeChats(language: string, me: NativeMe): void {
  postToNative({ type: 'gn-chats', show: true, lang: language.startsWith('fr') ? 'fr' : 'en', ...me });
}

/** The Chats page was left; `off`: the website's own page is to be used from now on. */
export function hideNativeChats(off = false): void {
  postToNative({ type: 'gn-chats', show: false, ...(off ? { off: true } : {}) });
}

/** The number on the bell of the app's own Chats page. */
export function nativeBell(count: number): void {
  postToNative({ type: 'gn-bell', count });
}

/** Lets the app change the page of the website without loading it again (a tab of its bottom bar, a link in a chat). */
export function letAppNavigate(go: (path: string) => void): () => void {
  const win = w();
  if (!win || !isNativeShell()) return () => {};
  win.__GN_GO = go;
  return () => {
    if (win.__GN_GO === go) delete win.__GN_GO;
  };
}

/** Asks the app to show this assembly chat on its own screen, in the language this member reads. */
export function openNativeChat(communityId: string, language?: string): void {
  postToNative({ type: 'gn-open-chat', communityId, lang: language?.startsWith('fr') ? 'fr' : 'en' });
}

/** Asks the app to show this private chat on its own screen (a private chat is named "p:" and its id). */
export function openNativePrivateChat(conversationId: string, language?: string): void {
  postToNative({ type: 'gn-open-chat', communityId: `p:${conversationId}`, lang: language?.startsWith('fr') ? 'fr' : 'en' });
}

/** Calls back when the app's own chat screen was closed (the page then goes back). Returns how to stop. */
export function onNativeChatClosed(cb: () => void): () => void {
  const win = w();
  if (!win) return () => {};
  win.addEventListener('gn-native-chat-closed', cb);
  return () => win.removeEventListener('gn-native-chat-closed', cb);
}

export function nativeHasSession(): boolean {
  return w()?.__GN_NATIVE?.hasSession === true;
}

const APP_USED = 'godnation:app-signed-in';

/** Remembers that somebody has already been inside the community in this phone app. */
export function noteAppSignedIn(): void {
  try {
    localStorage.setItem(APP_USED, '1');
  } catch {
    /* no storage */
  }
}

/** Where someone who is not signed in goes: a newcomer in the phone app gets the Welcome screen, everybody else the sign-in page. */
export function signedOutPath(): '/member/hello' | '/member/login' {
  if (!isNativeShell()) return '/member/login';
  try {
    return localStorage.getItem(APP_USED) ? '/member/login' : '/member/hello';
  } catch {
    return '/member/hello';
  }
}

/** Calls back whenever the app changes what it knows. Returns how to stop. */
export function onNativeState(cb: () => void): () => void {
  const win = w();
  if (!win) return () => {};
  win.addEventListener('gn-native-state', cb);
  return () => win.removeEventListener('gn-native-state', cb);
}

/** Asks the app to show the phone's notification question; resolves with the answer (or "undetermined" if it never came). */
export function requestNativePush(timeoutMs = 60000): Promise<NativePush> {
  return new Promise((resolve) => {
    const before = nativePushState();
    if (before === 'granted') return resolve('granted');
    const finish = (v: NativePush) => {
      stop();
      clearTimeout(timer);
      resolve(v);
    };
    const stop = onNativeState(() => {
      const now = nativePushState();
      if (now !== 'undetermined') finish(now);
    });
    const timer = setTimeout(() => finish(nativePushState()), timeoutMs);
    postToNative({ type: 'gn-request-push' });
  });
}
