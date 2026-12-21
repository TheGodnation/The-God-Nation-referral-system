import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';

// The website inside the phone app: it notices the app, treats it as installed, lets the app handle notifications, hands over the
// app's own sign-in once, and says when the member signs out or the red number changes. On the web all of this does nothing.
const posted: object[] = [];
const apiPost = vi.hoisted(() => vi.fn());
vi.mock('../lib/api', () => ({ api: { post: apiPost, get: vi.fn(async () => ({ configured: true, publicKey: 'k' })) } }));

type W = Window & { ReactNativeWebView?: unknown; __GN_NATIVE?: unknown };
const win = window as W;

function enterApp(state: object = { push: 'undetermined', hasSession: false, version: '2.0.0', platform: 'android' }) {
  win.ReactNativeWebView = { postMessage: (m: string) => posted.push(JSON.parse(m)) };
  win.__GN_NATIVE = state;
}
function appSays(state: object) {
  win.__GN_NATIVE = state;
  window.dispatchEvent(new Event('gn-native-state'));
}

beforeEach(() => {
  posted.length = 0;
  apiPost.mockReset();
});
afterEach(() => {
  delete win.ReactNativeWebView;
  delete win.__GN_NATIVE;
  vi.resetModules();
});

describe('noticing the phone app', () => {
  it('is the app only when its bridge (or its name in the browser identity) is there', async () => {
    const { isNativeShell } = await import('../lib/nativeShell');
    expect(isNativeShell()).toBe(false);
    enterApp();
    expect(isNativeShell()).toBe(true);
  });

  it('counts as installed, so no "Install the app" anywhere inside the app', async () => {
    const { isStandalone } = await import('../lib/push');
    expect(isStandalone()).toBe(false);
    enterApp();
    expect(isStandalone()).toBe(true);
  });
});

describe('notifications inside the phone app', () => {
  it('the website follows what the app says about this phone', async () => {
    enterApp();
    const { checkPushOnThisDevice } = await import('../lib/push');
    expect(await checkPushOnThisDevice()).toBe('not_subscribed');
    appSays({ push: 'granted', hasSession: true });
    expect(await checkPushOnThisDevice()).toBe('subscribed');
    appSays({ push: 'denied', hasSession: true });
    expect(await checkPushOnThisDevice()).toBe('denied');
  });

  it('"Turn on" asks the app, and finishes when the app answers', async () => {
    enterApp();
    const { enablePushNotifications } = await import('../lib/push');
    const granted = vi.fn();
    const pending = enablePushNotifications({ onGranted: granted });
    expect(posted).toEqual([{ type: 'gn-request-push' }]);
    appSays({ push: 'granted', hasSession: true });
    expect(await pending).toEqual({ ok: true });
    expect(granted).toHaveBeenCalledTimes(1);
  });

  it('a refusal in the app is reported as denied', async () => {
    enterApp();
    const { enablePushNotifications } = await import('../lib/push');
    const pending = enablePushNotifications();
    appSays({ push: 'denied', hasSession: false });
    expect(await pending).toEqual({ ok: false, reason: 'denied' });
  });

  it('no browser key is fetched inside the app', async () => {
    enterApp();
    const { prefetchPushKey } = await import('../lib/push');
    expect(await prefetchPushKey()).toEqual({ configured: true, publicKey: null });
  });
});

describe('the red number inside the phone app', () => {
  it('is handed to the app, not shown by the website', async () => {
    enterApp();
    const { setAppBadgeCount } = await import('../lib/appBadge');
    setAppBadgeCount(4);
    setAppBadgeCount(0);
    expect(posted).toEqual([{ type: 'gn-badge', count: 4 }, { type: 'gn-badge', count: 0 }]);
  });
});

describe('handing the app its own sign-in', () => {
  it('on the web nothing is asked', async () => {
    const { NativeSessionHandOver } = await import('../components/member/NativeSessionHandOver');
    render(<NativeSessionHandOver />);
    await new Promise((r) => setTimeout(r, 30));
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('inside the app, without its own sign-in yet: the tokens are asked for once and handed over', async () => {
    enterApp({ push: 'undetermined', hasSession: false, version: '2.0.0', platform: 'ios' });
    apiPost.mockResolvedValue({ accessToken: 'a'.repeat(43), refreshToken: 'r'.repeat(43), expiresIn: 900 });
    const { NativeSessionHandOver } = await import('../components/member/NativeSessionHandOver');
    render(<NativeSessionHandOver />);
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(apiPost).toHaveBeenCalledWith('/api/mobile/auth/from-session', { platform: 'ios' });
    expect(posted[0]).toEqual({ type: 'gn-session', accessToken: 'a'.repeat(43), refreshToken: 'r'.repeat(43), expiresIn: 900 });
  });

  it('inside the app that already holds its sign-in: nothing is asked (no new sign-in at every start)', async () => {
    enterApp({ push: 'granted', hasSession: true, version: '2.0.0', platform: 'android' });
    const { NativeSessionHandOver } = await import('../components/member/NativeSessionHandOver');
    render(<NativeSessionHandOver />);
    await new Promise((r) => setTimeout(r, 30));
    expect(apiPost).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it('if the server refuses, nothing is handed over and nothing breaks', async () => {
    enterApp();
    apiPost.mockRejectedValue(new Error('no'));
    const { NativeSessionHandOver } = await import('../components/member/NativeSessionHandOver');
    render(<NativeSessionHandOver />);
    await new Promise((r) => setTimeout(r, 30));
    expect(posted).toEqual([]);
  });
});
