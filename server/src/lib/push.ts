import https from 'node:https';
import webpush from 'web-push';
import { prisma } from './prisma';
import { notePush } from './healthCounters';
import { nativeDevicesOf, sendNativePush } from './nativePush';

// Web Push — background/closed-app delivery. This is an enhancement layer
// on top of the existing in-app Notification table, never a replacement
// for it: every call here is best-effort and must never throw into (or
// slow down) the request that triggered it, and the app must behave
// identically whether or not VAPID keys are configured.
//
// Configuration (Render env vars, generated once with `npx web-push
// generate-vapid-keys` or the `webpush.generateVAPIDKeys()` helper):
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT ("mailto:someone@…")
// With no keys set, push sending silently no-ops — subscribing still
// "succeeds" from the client's point of view (the browser subscription is
// real), but no message is ever delivered. isPushConfigured() lets routes
// report this honestly instead of pretending push works.

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'mailto:support@thegodnationacademy.org';

const configured = Boolean(VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY);
if (configured) {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  console.log('[push] VAPID keys configured — push notifications enabled');
} else {
  console.warn('[push] VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY not configured — push notifications disabled');
}

export function isPushConfigured(): boolean {
  return configured;
}

export function vapidPublicKey(): string | null {
  return configured ? VAPID_PUBLIC_KEY : null;
}

export interface PushPayload {
  title: string;
  body: string;
  /** App-relative path the client opens on notificationclick, e.g. "/member/chats". */
  url?: string;
  /** Same tag = a newer alert replaces (and re-alerts over) the older one from the same conversation. */
  tag?: string;
  /** Stays on screen until tapped (instructions, private messages). */
  urgent?: boolean;
  /** A message still waiting for a phone that is off is replaced by a newer one with the same topic (at most 32 URL-safe characters). */
  topic?: string;
}

type SubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string };

// How a push is sent. HIGH urgency is what makes Android deliver at once, even when the phone is dozing or saving
// battery (normal-urgency messages can be held back for minutes or hours). It is kept for 3 days if the phone is off.
// One shared connection pool avoids a fresh secure handshake for every single phone, and no send may hang for long.
const SEND_OPTIONS = { urgency: 'high' as const, TTL: 3 * 24 * 60 * 60, timeout: 15000, agent: new https.Agent({ keepAlive: true, maxSockets: 40 }) };
// This server is small: sending to thousands at the same instant only makes everyone slower, so it goes in controlled batches.
const SEND_AT_ONCE = 25;

type SendResult = 'sent' | 'gone' | 'failed';

// A send that fails for a passing reason (no answer, a timeout, the push service busy or briefly down) is tried once more
// after a short wait. Anything the push service refuses on purpose (404/410 gone, bad request, bad credentials) is not.
const RETRY_DELAY_MS = Number(process.env.PUSH_RETRY_DELAY_MS ?? 1500);
const isTransient = (status: number | undefined): boolean => status === undefined || status === 408 || status === 429 || status >= 500;

async function sendToSubscription(sub: SubscriptionRow, payload: PushPayload): Promise<{ result: SendResult; status?: number; retried?: boolean }> {
  const first = await trySend(sub, payload);
  if (first.result !== 'failed' || !isTransient(first.status)) return first;
  await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  const second = await trySend(sub, payload);
  return { ...second, retried: true };
}

async function trySend(sub: SubscriptionRow, payload: PushPayload): Promise<{ result: SendResult; status?: number }> {
  try {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), payload.topic ? { ...SEND_OPTIONS, topic: payload.topic } : SEND_OPTIONS);
    return { result: 'sent' };
  } catch (err: any) {
    // 404/410: the push service has permanently invalidated this
    // subscription (browser uninstalled, permission revoked, endpoint
    // expired) — clean it up. Any other status is transient (network,
    // quota, a momentary service outage) and left alone for the next try.
    if (err?.statusCode === 404 || err?.statusCode === 410) {
      await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
      return { result: 'gone', status: err.statusCode };
    }
    return { result: 'failed', status: err?.statusCode };
  }
}

/** What happened to one send: how many phones had notifications on, how many the push service took, how many were no longer valid. */
export interface PushResult {
  devices: number;
  sent: number;
  expired: number;
  failed: number;
}
const NOTHING: PushResult = { devices: 0, sent: 0, expired: 0, failed: 0 };

type PhoneKind = 'android' | 'ios';
/** Which kind of phone a browser subscription came from (from the browser's own description), or null for a computer or when unknown. */
export function phoneKindOfUserAgent(ua: string | null | undefined): PhoneKind | null {
  if (!ua) return null;
  if (/android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return null;
}

/**
 * Leaves out the browser subscriptions of a phone that also has the app, so one message makes one ring on that phone. Only the
 * same kind of phone is matched (an Android app against Android browser subscriptions); computers, other kinds of phone and
 * subscriptions whose kind is unknown are always kept. Without any registered app nothing is left out.
 */
export function withoutBrowserCopiesOfApp<T extends { personId: string | null; userAgent: string | null }>(subs: T[], devices: { personId?: string; platform: string }[]): T[] {
  if (devices.length === 0) return subs;
  const has = new Set(devices.filter((d) => d.personId && (d.platform === 'android' || d.platform === 'ios')).map((d) => `${d.personId}:${d.platform}`));
  if (has.size === 0) return subs;
  return subs.filter((s) => {
    const kind = phoneKindOfUserAgent(s.userAgent);
    return !(kind && s.personId && has.has(`${s.personId}:${kind}`));
  });
}

async function pushToWhere(where: { personId?: string; personId_in?: string[]; userId?: string }, payload: PushPayload): Promise<PushResult> {
  if (!configured) return NOTHING;
  const started = Date.now();
  const allSubs = await prisma.pushSubscription.findMany({
    where: where.personId_in ? { personId: { in: where.personId_in } } : where.personId ? { personId: where.personId } : { userId: where.userId },
  });
  // The same people's phone apps (real push through Firebase), when the app and its settings exist. Nothing happens otherwise.
  const personIds = where.personId_in ?? (where.personId ? [where.personId] : []);
  const nativeDevices = await nativeDevicesOf(personIds);
  // A phone that has the app must not ring twice (once from the app, once from the browser it was using before): the browser
  // subscriptions of the same kind of phone are left out for a person who has the app on that kind of phone.
  // Off until the app's own notifications are proven to arrive on real phones (NATIVE_PUSH_DEDUPE=on): a phone that registered the app but
  // does not show its notifications must not lose the browser ones.
  const subs = process.env.NATIVE_PUSH_DEDUPE === 'on' ? withoutBrowserCopiesOfApp(allSubs, nativeDevices) : allSubs;
  const failures = new Map<string, number>();
  let sent = 0;
  let gone = 0;
  let retried = 0;
  let recovered = 0;
  for (let i = 0; i < subs.length; i += SEND_AT_ONCE) {
    const results = await Promise.all(subs.slice(i, i + SEND_AT_ONCE).map((s) => sendToSubscription(s, payload)));
    for (const r of results) {
      if (r.retried) {
        retried++;
        if (r.result === 'sent') recovered++;
      }
      if (r.result === 'sent') sent++;
      else if (r.result === 'gone') gone++;
      else failures.set(String(r.status ?? 'network'), (failures.get(String(r.status ?? 'network')) ?? 0) + 1);
    }
  }
  let failed = [...failures.values()].reduce((a, b) => a + b, 0);
  // The same people's phone apps (real push through Firebase), when the app and its settings exist. Nothing happens otherwise.
  const native = await sendNativePush(nativeDevices, payload);
  sent += native.sent;
  gone += native.expired;
  failed += native.failed;
  notePush(sent, failed);
  const ms = Date.now() - started;
  // One plain line for every send, so it can always be seen afterwards who was reached: how many phones had notifications on
  // ("devices", 0 when nobody does), how many got it, how many were no longer valid. A problem gets the louder line.
  console.log(`[push] sent ${JSON.stringify({ tag: payload.tag ?? null, devices: subs.length + native.devices, sent, expired: gone, failed, ms })}`);
  if (failed > 0 || retried > 0 || ms > 5000) {
    console.warn('[push] delivery problem', { devices: subs.length + native.devices, sent, expired: gone, failed, retried, recovered, failedByStatus: Object.fromEntries(failures), ms });
  }
  return { devices: subs.length + native.devices, sent, expired: gone, failed };
}

/** Best-effort push to every device a Person has subscribed from. */
export async function pushToPerson(personId: string, payload: PushPayload): Promise<PushResult> {
  return pushToWhere({ personId }, payload);
}

/** Best-effort push to every device an admin User has subscribed from. */
export async function pushToUser(userId: string, payload: PushPayload): Promise<PushResult> {
  return pushToWhere({ userId }, payload);
}

/** Best-effort push to many Persons at once (fan-out), e.g. everyone in a
 * group chat or everyone matching a broadcast's audience. */
export async function pushToPersons(personIds: string[], payload: PushPayload): Promise<PushResult> {
  if (personIds.length === 0) return NOTHING;
  return pushToWhere({ personId_in: personIds }, payload);
}

/** Sends to subscriptions that were already read (used by the health alerts, which must still work when the database cannot be reached). */
export async function pushToSubscriptions(subs: SubscriptionRow[], payload: PushPayload): Promise<PushResult> {
  if (!configured || subs.length === 0) return NOTHING;
  let sent = 0;
  let gone = 0;
  let failed = 0;
  for (let i = 0; i < subs.length; i += SEND_AT_ONCE) {
    const results = await Promise.all(subs.slice(i, i + SEND_AT_ONCE).map((s) => sendToSubscription(s, payload)));
    for (const r of results) {
      if (r.result === 'sent') sent++;
      else if (r.result === 'gone') gone++;
      else failed++;
    }
  }
  notePush(sent, failed);
  return { devices: subs.length, sent, expired: gone, failed };
}
export type { SubscriptionRow };
