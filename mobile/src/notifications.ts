import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { ANDROID_CHANNEL_ID } from './config';
import type { PushPermission } from './core/bridge';
import { memberPath, type GuardConfig } from './core/urlGuard';

// Real notifications (Firebase on Android, Apple on iPhone). The app asks the phone for permission only when the website asks
// (its own "Turn on notifications" screens), registers the phone's notification address with the website's server, and opens the
// right page when a notification is tapped.

/** While the app is open a notification still shows as a banner (the page's own live updates are separate). */
export function configureForeground(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

/** Android needs a channel before anything can show: high importance, vibration, like the website's notifications. */
export async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: 'The God Nation',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 300, 150, 300],
      showBadge: true,
    });
  } catch {
    /* the phone may refuse: notifications then use the system default */
  }
}

export async function pushPermission(): Promise<PushPermission> {
  try {
    const p = await Notifications.getPermissionsAsync();
    if (p.granted) return 'granted';
    return p.canAskAgain === false ? 'denied' : p.status === 'denied' ? 'denied' : 'undetermined';
  } catch {
    return 'undetermined';
  }
}

/** Asks the phone (the member sees the system question). */
export async function requestPushPermission(): Promise<PushPermission> {
  try {
    const p = await Notifications.requestPermissionsAsync();
    return p.granted ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

export interface DeviceAddress {
  platform: 'android' | 'ios';
  token: string;
}

/** This phone's notification address, or null (no permission, no Firebase settings in this build, or no network). Never throws. */
let lastAddressError = '';
/** Why the last attempt to get this phone's notification address failed (short, no address inside). */
export const deviceAddressError = (): string => lastAddressError;

export async function deviceAddress(): Promise<DeviceAddress | null> {
  lastAddressError = '';
  try {
    const t = await Notifications.getDevicePushTokenAsync();
    if ((t.type === 'android' || t.type === 'ios') && typeof t.data === 'string' && t.data.length >= 20) return { platform: t.type, token: t.data };
    lastAddressError = 'empty address';
  } catch (e) {
    lastAddressError = String((e as { message?: unknown })?.message ?? e).replace(/\s+/g, ' ').slice(0, 90);
  }
  return null;
}

/** Called when the phone replaces its notification address. Returns how to stop listening. */
export function onAddressChanged(cb: (a: DeviceAddress) => void): () => void {
  const sub = Notifications.addPushTokenListener((t) => {
    if ((t.type === 'android' || t.type === 'ios') && typeof t.data === 'string') cb({ platform: t.type, token: t.data });
  });
  return () => sub.remove();
}

export async function setBadge(count: number): Promise<void> {
  try {
    await Notifications.setBadgeCountAsync(Math.max(0, Math.floor(count)));
  } catch {
    /* not supported on this phone */
  }
}

/** The page of the member app a tapped notification points to (from its data), or null. */
function pathFromResponse(r: Notifications.NotificationResponse | null, cfg: GuardConfig): string | null {
  const url = r?.notification.request.content.data?.url;
  if (typeof url !== 'string') return null;
  return memberPath(url, cfg);
}

/** Notification tapped while the app is running or in the background. Returns how to stop listening. */
export function onNotificationTap(cfg: GuardConfig, cb: (path: string) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((r) => {
    const p = pathFromResponse(r, cfg);
    if (p) cb(p);
  });
  return () => sub.remove();
}

/** The notification that opened the app from closed, if any. */
export function tapThatOpenedTheApp(cfg: GuardConfig): string | null {
  try {
    return pathFromResponse(Notifications.getLastNotificationResponse(), cfg);
  } catch {
    return null;
  }
}
