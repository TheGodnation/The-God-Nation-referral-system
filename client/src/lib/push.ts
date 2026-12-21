import { api } from './api';
import { isNativeShell, nativePushState, requestNativePush } from './nativeShell';

// Web Push subscription — the client half of lib/push.ts on the server.
// Subscribing only ever happens after the member explicitly asks (the
// EnableNotificationsBanner's button): the browser's own permission
// prompt is a one-shot, irreversible-by-us dialog, so this app never
// triggers it silently on page load.

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
  return output;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export type EnablePushResult =
  | { ok: true }
  | { ok: false; reason: 'unsupported' | 'denied' | 'not_configured' | 'failed' };

let vapidKeyRequest: Promise<{ configured: boolean; publicKey: string | null }> | null = null;

/** Fetches the server's public key ahead of time (one request, kept), so tapping "Turn on" never waits for it. */
export function prefetchPushKey(): Promise<{ configured: boolean; publicKey: string | null }> {
  // In the phone app notifications are real phone notifications handled by the app: there is no browser key to fetch.
  if (isNativeShell()) return Promise.resolve({ configured: true, publicKey: null });
  if (!vapidKeyRequest) {
    vapidKeyRequest = api
      .get<{ configured: boolean; publicKey: string | null }>('/api/notifications/push/vapid-public-key')
      .catch((err) => {
        vapidKeyRequest = null;
        throw err;
      });
  }
  return vapidKeyRequest;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Requests Notification permission (the real browser dialog) and, once
 * granted, registers a Push subscription with the server. Safe to call
 * repeatedly — re-subscribing an already-subscribed device just confirms
 * the existing registration.
 *
 * It is quick to the eye: the server's key is fetched while the browser's
 * dialog is open, and `onGranted` fires the moment the member taps Allow, so
 * the screen can say "on" at once while the (slower, network-bound) subscription
 * finishes in the background. If that finishing fails, the result says so. */
/** Once "Allow" is given, connecting this device never takes longer than this: past it the member is told it did not work, so a
 * button never keeps turning for ever (a browser on a computer can stay silent instead of failing). */
export const CONNECT_LIMIT_MS = 30000;

export async function enablePushNotifications(opts: { onGranted?: () => void } = {}): Promise<EnablePushResult> {
  // In the phone app the app itself asks the phone (and registers it with the server).
  if (isNativeShell()) {
    const answer = await requestNativePush();
    if (answer === 'granted') {
      opts.onGranted?.();
      return { ok: true };
    }
    return { ok: false, reason: answer === 'denied' ? 'denied' : 'failed' };
  }
  if (!pushSupported()) return { ok: false, reason: 'unsupported' };

  // Started now, in parallel with the permission dialog.
  const keyRequest = prefetchPushKey();
  void keyRequest.catch(() => {});

  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, reason: 'denied' };
  opts.onGranted?.();

  try {
    return await withTimeout(connect(keyRequest), CONNECT_LIMIT_MS);
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

async function connect(keyRequest: Promise<{ configured: boolean; publicKey: string | null }>): Promise<EnablePushResult> {
  {
    const { configured, publicKey } = await keyRequest;
    if (!configured || !publicKey) return { ok: false, reason: 'not_configured' };

    const registration = await withTimeout(navigator.serviceWorker.ready, 15000);
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const options = { userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource };
      try {
        subscription = await withTimeout(registration.pushManager.subscribe(options), 15000);
      } catch {
        // One more try: a first attempt on a slow network often fails only because it was slow.
        subscription = await withTimeout(registration.pushManager.subscribe(options), 12000);
      }
    }
    const json = subscription.toJSON();
    await withTimeout(
      api.post('/api/notifications/push/subscribe', {
        endpoint: json.endpoint,
        keys: json.keys,
        userAgent: navigator.userAgent,
      }),
      15000,
    );
    return { ok: true };
  }
}

/** Unregisters the current device's subscription, both server-side and in
 * the browser itself. Used if a member turns notifications back off. */
export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  // iPadOS reports itself as a Mac; a touch screen gives it away.
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  // The phone app counts as installed.
  if (isNativeShell()) return true;
  return (
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true)
  );
}

export type PushDeviceStatus =
  | 'subscribed'
  | 'not_subscribed'
  | 'denied'
  // iPhone in a Safari tab: Apple only allows web notifications from the
  // Home Screen app, so the step is "add to Home Screen", not "allow".
  | 'ios_needs_home_screen'
  // iPhone Home Screen app on an iOS too old for web notifications (<16.4).
  | 'ios_too_old'
  // Any other browser without Push — usually an app's built-in browser
  // (e.g. opening a link from inside another app).
  | 'unsupported';

let confirmedWithServer = false;
let resubscribeTried = false;

/** Permission is already granted but there is no subscription: make one without asking anything. Tried once per visit. */
async function quietlyResubscribe(): Promise<boolean> {
  if (resubscribeTried) return false;
  resubscribeTried = true;
  try {
    const result = await enablePushNotifications();
    return result.ok;
  } catch {
    return false;
  }
}

/** For tests: forget that a quiet reconnect was tried. */
export function resetPushVisitForTests(): void {
  confirmedWithServer = false;
  resubscribeTried = false;
}

/** Whether this device will actually receive notifications. "Allowed" alone
 * isn't enough: permission can be granted while no push subscription exists
 * (the subscribe step failed, or the browser dropped it). When this device
 * is subscribed, it also re-sends the subscription to the server once per
 * visit — an idempotent upsert — so a subscription the server lost or never
 * got is repaired without the member doing anything. */
export async function checkPushOnThisDevice(): Promise<PushDeviceStatus> {
  if (isNativeShell()) {
    const p = nativePushState();
    return p === 'granted' ? 'subscribed' : p === 'denied' ? 'denied' : 'not_subscribed';
  }
  if (!pushSupported()) {
    if (isIos()) return isStandalone() ? 'ios_too_old' : 'ios_needs_home_screen';
    return 'unsupported';
  }
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'not_subscribed';
  try {
    // getRegistration, not .ready: .ready never settles if the service
    // worker failed to register, which would leave the caller waiting forever.
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    // Allowed, but this phone has lost its subscription (the app's saved copy was cleared by the white-page repair, or the browser
    // dropped it). No question is needed, the permission is already given: connect it again quietly, so alerts come back by themselves.
    if (!subscription) return (await quietlyResubscribe()) ? 'subscribed' : 'not_subscribed';
    if (!confirmedWithServer) {
      confirmedWithServer = true;
      const json = subscription.toJSON();
      void api
        .post('/api/notifications/push/subscribe', { endpoint: json.endpoint, keys: json.keys, userAgent: navigator.userAgent })
        .catch(() => {
          confirmedWithServer = false;
        });
    }
    return 'subscribed';
  } catch {
    return 'not_subscribed';
  }
}
