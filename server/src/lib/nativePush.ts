import crypto from 'crypto';
import { prisma } from './prisma';

// Real push notifications for the phone app (Android and iPhone), through Firebase Cloud Messaging (HTTP v1). Nothing is sent
// until the Firebase service account is set in the host's settings (FCM_SERVICE_ACCOUNT_JSON, a secret: never in the code or in chat);
// until then every call here does nothing and the website's own notifications work exactly as before.

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

let account: ServiceAccount | null | undefined;

function readAccount(): ServiceAccount | null {
  if (account !== undefined) return account;
  try {
    const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
    const parsed = raw ? (JSON.parse(raw) as Partial<ServiceAccount>) : null;
    account = parsed?.client_email && parsed.private_key && parsed.project_id ? (parsed as ServiceAccount) : null;
  } catch {
    account = null;
  }
  return account;
}

export const isNativePushConfigured = (): boolean => readAccount() !== null;

/** For tests: read the settings again. */
export function resetNativePushForTests(): void {
  account = undefined;
  cached = null;
}

const b64 = (x: object | Buffer) => Buffer.from(Buffer.isBuffer(x) ? x : JSON.stringify(x)).toString('base64url');

let cached: { token: string; until: number } | null = null;

async function accessToken(sa: ServiceAccount): Promise<string | null> {
  const now = Date.now();
  if (cached && cached.until > now + 60_000) return cached.token;
  const iat = Math.floor(now / 1000);
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 })}`;
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64(signature)}` }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) return null;
  cached = { token: json.access_token, until: now + (json.expires_in ?? 3600) * 1000 };
  return json.access_token;
}

export interface NativePayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  urgent?: boolean;
}
export interface NativeDevice {
  id: string;
  personId?: string;
  pushToken: string;
  platform: string;
}
export interface NativeResult {
  devices: number;
  sent: number;
  expired: number;
  failed: number;
}
const NOTHING: NativeResult = { devices: 0, sent: 0, expired: 0, failed: 0 };

async function sendOne(sa: ServiceAccount, token: string, device: NativeDevice, p: NativePayload): Promise<'sent' | 'gone' | 'failed'> {
  const message = {
    token: device.pushToken,
    notification: { title: p.title, body: p.body },
    data: { url: p.url ?? '/member/chats', tag: p.tag ?? '' },
    android: { priority: 'HIGH', notification: { tag: p.tag, channel_id: 'default' } },
    apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default', 'thread-id': p.tag ?? undefined } } },
  };
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ message }),
    });
    if (res.ok) return 'sent';
    // The address is no longer valid (app removed, token replaced): forget it. Anything else is passing and left for the next send.
    // The reason Firebase gave is logged (never the address or any key), so a phone that gets nothing can be explained.
    const text = await res.text().catch(() => '');
    console.warn('[native-push] refused', { platform: device.platform, status: res.status, reason: text.replace(/\s+/g, ' ').slice(0, 200) });
    if (res.status === 404) return 'gone';
    if (res.status === 400) return /UNREGISTERED|INVALID_ARGUMENT/.test(text) && /token/i.test(text) ? 'gone' : 'failed';
    return 'failed';
  } catch {
    return 'failed';
  }
}

const AT_ONCE = 25;

/** Sends one notification to phone apps. Never throws. */
export async function sendNativePush(devices: NativeDevice[], payload: NativePayload): Promise<NativeResult> {
  const sa = readAccount();
  if (!sa || devices.length === 0) return NOTHING;
  try {
    const token = await accessToken(sa);
    if (!token) return { ...NOTHING, devices: devices.length, failed: devices.length };
    let sent = 0;
    const gone: string[] = [];
    let failed = 0;
    for (let i = 0; i < devices.length; i += AT_ONCE) {
      const chunk = devices.slice(i, i + AT_ONCE);
      const results = await Promise.all(chunk.map((d) => sendOne(sa, token, d, payload)));
      results.forEach((r, k) => {
        if (r === 'sent') sent++;
        else if (r === 'gone') gone.push(chunk[k].id);
        else failed++;
      });
    }
    if (gone.length) await prisma.mobileDevice.deleteMany({ where: { id: { in: gone } } }).catch(() => {});
    return { devices: devices.length, sent, expired: gone.length, failed };
  } catch {
    return { ...NOTHING, devices: devices.length, failed: devices.length };
  }
}

/** The phone apps of these people. */
export async function nativeDevicesOf(personIds: string[]): Promise<NativeDevice[]> {
  if (personIds.length === 0 || !isNativePushConfigured()) return [];
  return prisma.mobileDevice.findMany({ where: { personId: { in: personIds } }, select: { id: true, personId: true, pushToken: true, platform: true } });
}
