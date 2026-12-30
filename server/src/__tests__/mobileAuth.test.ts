import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';
import { refreshMobileSession, REFRESH_RETRY_GRACE_MS, safeLandingPath } from '../lib/mobileAuth';
import { sendNativePush, resetNativePushForTests } from '../lib/nativePush';

// The phone app's own sign-in (Phase 2, Part A): tokens that are separate from the website's cookie, a one-time code that opens
// the web view signed in, and the phone app's notification address. Nothing here changes the website.
const app = createApp();
let n = 0;
function client() {
  n += 1;
  const ip = `10.91.${Math.floor(n / 256) % 256}.${n % 256}`;
  const raw = request.agent(app);
  const w = {} as Record<'get' | 'post' | 'delete', (p: string) => request.Test>;
  for (const m of ['get', 'post', 'delete'] as const) w[m] = (p: string) => raw[m](p).set('X-Forwarded-For', ip);
  return w;
}

async function makeMember(tag: string) {
  const person = await prisma.person.create({ data: { name: `Mobile ${tag}`, whatsappNumber: `+23767${String(Date.now()).slice(-7)}${tag.length}`, termsVersion: '2026-11-10' } });
  const email = `mobile-${tag}-${Date.now()}@example.com`;
  const account = await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash('GoodPass123!', 4) } });
  return { person, account, email };
}

async function webLogin(email: string) {
  const c = client();
  const { csrf } = await bootstrap(c as any);
  const res = await c.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' });
  expect(res.status).toBe(200);
  return { c, csrf };
}

async function startPhone(email: string) {
  const { c, csrf } = await webLogin(email);
  const res = await c.post('/api/mobile/auth/from-session').set('X-CSRF-Token', csrf).send({ deviceName: 'Test phone', platform: 'android' });
  expect(res.status).toBe(200);
  return { c, csrf, ...(res.body as { accessToken: string; refreshToken: string; expiresIn: number }) };
}
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

beforeEach(async () => {
  await prisma.mobileDevice.deleteMany();
  await prisma.mobileSession.deleteMany();
  await prisma.mobileWebCode.deleteMany();
});
afterEach(() => vi.unstubAllGlobals());

describe('getting the phone app tokens', () => {
  it('needs a signed-in website session (and its CSRF token)', async () => {
    const anon = client();
    const { csrf } = await bootstrap(anon as any);
    expect((await anon.post('/api/mobile/auth/from-session').set('X-CSRF-Token', csrf).send({})).status).toBe(401);
    const { email } = await makeMember('a');
    const { c } = await webLogin(email);
    expect((await c.post('/api/mobile/auth/from-session').send({})).status).toBe(403);
  });

  it('gives an access token that works only as a Bearer header, and keeps only hashes', async () => {
    const { email } = await makeMember('b');
    const t = await startPhone(email);
    expect(t.expiresIn).toBe(900);
    const me = await request(app).get('/api/mobile/me').set(bearer(t.accessToken));
    expect(me.status).toBe(200);
    expect(me.body.email).toBe(email);
    const row = await prisma.mobileSession.findFirstOrThrow();
    expect(JSON.stringify(row)).not.toContain(t.accessToken);
    expect(JSON.stringify(row)).not.toContain(t.refreshToken);
    // The refresh token is not an access token.
    expect((await request(app).get('/api/mobile/me').set(bearer(t.refreshToken))).status).toBe(401);
    expect((await request(app).get('/api/mobile/me')).status).toBe(401);
  });

  it('the website cookie is not accepted by the phone routes, and the phone token is not accepted by the website', async () => {
    const { email } = await makeMember('c');
    const t = await startPhone(email);
    // Cookie only (no Bearer) on a phone route.
    expect((await t.c.get('/api/mobile/me')).status).toBe(401);
    // Bearer only on a website route.
    const viaBearer = await request(app).get('/api/member/auth/me').set(bearer(t.accessToken));
    expect(viaBearer.body.member ?? null).toBeNull();
  });
});

describe('refreshing', () => {
  it('replaces both tokens; the old refresh token stops working after the retry minute and ends the sign-in', async () => {
    const { email } = await makeMember('d');
    const t = await startPhone(email);
    const r1 = await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(t.refreshToken);
    expect((await request(app).get('/api/mobile/me').set(bearer(t.accessToken))).status).toBe(401); // old access token is gone
    expect((await request(app).get('/api/mobile/me').set(bearer(r1.body.accessToken))).status).toBe(200);

    // A copied old token shown after the retry minute: the whole sign-in ends, including the new tokens.
    await prisma.mobileSession.updateMany({ data: { rotatedAt: new Date(Date.now() - REFRESH_RETRY_GRACE_MS - 5000) } });
    const reuse = await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.reason).toBe('revoked');
    expect((await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: r1.body.refreshToken })).status).toBe(401);
    expect((await request(app).get('/api/mobile/me').set(bearer(r1.body.accessToken))).status).toBe(401);
  });

  it('a retry within a minute (the first answer was lost) gets a working pair', async () => {
    const { email } = await makeMember('e');
    const t = await startPhone(email);
    const first = await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(first.status).toBe(200);
    const retry = await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken });
    expect(retry.status).toBe(200);
    expect((await request(app).get('/api/mobile/me').set(bearer(retry.body.accessToken))).status).toBe(200);
    expect((await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: retry.body.refreshToken })).status).toBe(200);
  });

  it('an unknown token is simply refused', async () => {
    const r = await refreshMobileSession('x'.repeat(43));
    expect(r).toEqual({ ok: false, reason: 'invalid' });
  });

  it('an expired sign-in is refused', async () => {
    const { email } = await makeMember('f');
    const t = await startPhone(email);
    await prisma.mobileSession.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken })).status).toBe(401);
  });
});

describe('signing out and ending sign-ins', () => {
  it('logout ends this phone and forgets its notification address', async () => {
    const { email } = await makeMember('g');
    const t = await startPhone(email);
    await request(app).post('/api/mobile/devices').set(bearer(t.accessToken)).send({ platform: 'android', pushToken: 'p'.repeat(40) });
    expect(await prisma.mobileDevice.count()).toBe(1);
    expect((await request(app).post('/api/mobile/auth/logout').set(bearer(t.accessToken)).send({})).status).toBe(200);
    expect((await request(app).get('/api/mobile/me').set(bearer(t.accessToken))).status).toBe(401);
    expect((await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken })).status).toBe(401);
    expect(await prisma.mobileDevice.count()).toBe(0);
  });

  it('logout also works with only the refresh token', async () => {
    const { email } = await makeMember('h');
    const t = await startPhone(email);
    expect((await request(app).post('/api/mobile/auth/logout').send({ refreshToken: t.refreshToken })).status).toBe(200);
    expect((await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken })).status).toBe(401);
  });

  it('a person who asked to delete their account is signed out of the phone app too', async () => {
    const { email, person } = await makeMember('i');
    const t = await startPhone(email);
    await prisma.person.update({ where: { id: person.id }, data: { deletionRequestedAt: new Date() } });
    expect((await request(app).get('/api/mobile/me').set(bearer(t.accessToken))).status).toBe(401);
    expect((await request(app).post('/api/mobile/auth/refresh').send({ refreshToken: t.refreshToken })).status).toBe(401);
  });

  it('keeps at most 10 phone sign-ins per account', async () => {
    const { email, account } = await makeMember('j');
    const { c, csrf } = await webLogin(email);
    for (let i = 0; i < 12; i++) {
      expect((await c.post('/api/mobile/auth/from-session').set('X-CSRF-Token', csrf).send({})).status).toBe(200);
    }
    expect(await prisma.mobileSession.count({ where: { memberAccountId: account.id } })).toBe(10);
  });
});

describe('the one-time code that opens the web view signed in', () => {
  it('works once, gives the usual website cookie, and lands on a member page', async () => {
    const { email } = await makeMember('k');
    const t = await startPhone(email);
    const made = await request(app).post('/api/mobile/auth/web-code').set(bearer(t.accessToken)).send({});
    expect(made.status).toBe(200);
    expect(made.body.expiresIn).toBe(60);
    const web = request.agent(app);
    const enter = await web.get(`/api/mobile/enter?code=${made.body.code}&to=/member/me`);
    expect(enter.status).toBe(302);
    expect(enter.headers.location).toBe('/member/me');
    expect(enter.headers['cache-control']).toContain('no-store');
    expect(enter.headers['referrer-policy']).toBe('no-referrer');
    expect((enter.headers['set-cookie'] ?? []).join(';')).toContain('msid=');
    expect((await web.get('/api/member/auth/me')).status).toBe(200);
    // Second use of the same code: refused, and no sign-in.
    const again = request.agent(app);
    const second = await again.get(`/api/mobile/enter?code=${made.body.code}`);
    expect(second.headers.location).toBe('/member/login');
    expect((await again.get('/api/member/auth/me')).body.member ?? null).toBeNull();
  });

  it('an expired or unknown code is refused', async () => {
    const { email } = await makeMember('l');
    const t = await startPhone(email);
    const made = await request(app).post('/api/mobile/auth/web-code').set(bearer(t.accessToken)).send({});
    await prisma.mobileWebCode.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).get(`/api/mobile/enter?code=${made.body.code}`)).headers.location).toBe('/member/login');
    expect((await request(app).get('/api/mobile/enter?code=short')).headers.location).toBe('/member/login');
    expect((await request(app).get(`/api/mobile/enter?code=${crypto.randomBytes(32).toString('base64url')}`)).headers.location).toBe('/member/login');
  });

  it('only sends the person to a page of the member app', () => {
    expect(safeLandingPath('/member/chats/group/abc?x=1')).toBe('/member/chats/group/abc?x=1');
    for (const bad of ['https://evil.example', '//evil.example', '/admin', '/member/../admin', '/member//x', '/member/x\\y', undefined, 5, 'javascript:alert(1)']) {
      expect(safeLandingPath(bad)).toBe('/member/chats');
    }
  });
});

describe("the phone app's notification address", () => {
  it('is saved for the person signed in, replaced when the same address is sent again, and moves to a new owner', async () => {
    const a = await makeMember('m');
    const b = await makeMember('n');
    const ta = await startPhone(a.email);
    const tb = await startPhone(b.email);
    const token = 't'.repeat(40);
    await request(app).post('/api/mobile/devices').set(bearer(ta.accessToken)).send({ platform: 'android', pushToken: token, appVersion: '2.0.0' });
    expect((await prisma.mobileDevice.findUniqueOrThrow({ where: { pushToken: token } })).personId).toBe(a.person.id);
    await request(app).post('/api/mobile/devices').set(bearer(tb.accessToken)).send({ platform: 'android', pushToken: token });
    expect(await prisma.mobileDevice.count()).toBe(1);
    expect((await prisma.mobileDevice.findUniqueOrThrow({ where: { pushToken: token } })).personId).toBe(b.person.id);
    // Only its owner can remove it.
    await request(app).delete('/api/mobile/devices').set(bearer(ta.accessToken)).send({ pushToken: token });
    expect(await prisma.mobileDevice.count()).toBe(1);
    await request(app).delete('/api/mobile/devices').set(bearer(tb.accessToken)).send({ pushToken: token });
    expect(await prisma.mobileDevice.count()).toBe(0);
  });

  it('refuses a bad request and a missing sign-in', async () => {
    const { email } = await makeMember('o');
    const t = await startPhone(email);
    expect((await request(app).post('/api/mobile/devices').set(bearer(t.accessToken)).send({ platform: 'windows', pushToken: 'x'.repeat(40) })).status).toBe(400);
    expect((await request(app).post('/api/mobile/devices').send({ platform: 'android', pushToken: 'x'.repeat(40) })).status).toBe(401);
  });
});

describe('real push for the phone app (Firebase)', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });

  it('does nothing until the Firebase settings exist', async () => {
    delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    resetNativePushForTests();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await sendNativePush([{ id: '1', pushToken: 'x'.repeat(40), platform: 'android' }], { title: 't', body: 'b' })).toEqual({ devices: 0, sent: 0, expired: 0, failed: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('signs in to Google, sends, and forgets addresses that are no longer valid', async () => {
    process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: 'svc@proj.iam.gserviceaccount.com', private_key: privateKey, project_id: 'proj-1' });
    resetNativePushForTests();
    const { person } = await makeMember('p');
    const good = await prisma.mobileDevice.create({ data: { personId: person.id, platform: 'android', pushToken: 'good'.repeat(10) } });
    const dead = await prisma.mobileDevice.create({ data: { personId: person.id, platform: 'ios', pushToken: 'dead'.repeat(10) } });
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: { body: unknown }) => {
        calls.push({ url, body: String(init.body) });
        if (url.includes('oauth2')) return { ok: true, status: 200, json: async () => ({ access_token: 'ya29.test', expires_in: 3600 }) };
        const sentTo = JSON.parse(String(init.body)).message.token as string;
        if (sentTo.startsWith('dead')) return { ok: false, status: 404, text: async () => 'UNREGISTERED' };
        return { ok: true, status: 200, text: async () => '{}' };
      }),
    );
    const result = await sendNativePush(
      [
        { id: good.id, pushToken: good.pushToken, platform: 'android' },
        { id: dead.id, pushToken: dead.pushToken, platform: 'ios' },
      ],
      { title: 'Hello', body: 'World', url: '/member/chats', tag: 'x' },
    );
    expect(result).toEqual({ devices: 2, sent: 1, expired: 1, failed: 0 });
    expect(calls[0].url).toContain('oauth2.googleapis.com/token');
    expect(calls[0].body).toContain('jwt-bearer');
    expect(calls.filter((c) => c.url.includes('fcm.googleapis.com/v1/projects/proj-1/messages:send'))).toHaveLength(2);
    expect(await prisma.mobileDevice.findUnique({ where: { id: dead.id } })).toBeNull();
    expect(await prisma.mobileDevice.findUnique({ where: { id: good.id } })).not.toBeNull();
    delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    resetNativePushForTests();
  });

  it('says which versions of the app are too old, only when the server was told', async () => {
    const ask = async () => (await request(app).get('/api/mobile/app-version')).body;
    expect(await ask()).toEqual({ min: 0, latest: 0 });
    process.env.APP_MIN_VERSION = '100';
    process.env.APP_LATEST_VERSION = ' 102 ';
    expect(await ask()).toEqual({ min: 100, latest: 102 });
    process.env.APP_MIN_VERSION = 'soon';
    expect((await ask()).min).toBe(0);
    delete process.env.APP_MIN_VERSION;
    delete process.env.APP_LATEST_VERSION;
  });
});

describe("signing in through the phone's browser (for Google)", () => {
  const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
  const verifier = 'v'.repeat(43);
  const make = (c: Awaited<ReturnType<typeof webLogin>>, challenge = sha(verifier)) => c.c.post('/api/mobile/auth/handover').set('X-CSRF-Token', c.csrf).send({ challenge });
  const claim = (body: object) => client().post('/api/mobile/auth/handover/claim').send(body);

  it('needs a signed-in website session and its CSRF token', async () => {
    const { email } = await makeMember('hand-a');
    const anon = client();
    const { csrf } = await bootstrap(anon as any);
    expect((await anon.post('/api/mobile/auth/handover').set('X-CSRF-Token', csrf).send({ challenge: sha(verifier) })).status).toBe(401);
    const web = await webLogin(email);
    expect((await web.c.post('/api/mobile/auth/handover').send({ challenge: sha(verifier) })).status).toBe(403);
    expect((await make(web, 'not-a-hash')).status).toBe(400);
  });

  it('gives the app its own tokens, once, only with the secret behind the code; the web view refuses such a code', async () => {
    const { email, account } = await makeMember('hand-b');
    const web = await webLogin(email);
    const made = await make(web);
    expect(made.status).toBe(200);
    const code = made.body.code as string;
    expect((await claim({ code, verifier: 'w'.repeat(43) })).status).toBe(401);
    const entered = await client().get(`/api/mobile/enter?code=${code}&to=/member/chats`);
    expect(entered.headers.location).toBe('/member/login');
    const got = await claim({ code, verifier, platform: 'android' });
    expect(got.status).toBe(200);
    const me = await request(app).get('/api/mobile/me').set(bearer(got.body.accessToken));
    expect(me.body.email).toBe(email);
    expect((await claim({ code, verifier })).status).toBe(401);
    expect(await prisma.mobileSession.count({ where: { memberAccountId: account.id } })).toBe(1);
  });

  it('refuses a code that is too old, and one for an account that asked to be deleted', async () => {
    const { email, person } = await makeMember('hand-c');
    const web = await webLogin(email);
    const old = (await make(web)).body.code as string;
    await prisma.mobileWebCode.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await claim({ code: old, verifier })).status).toBe(401);
    const code = (await make(web)).body.code as string;
    await prisma.person.update({ where: { id: person.id }, data: { deletionRequestedAt: new Date() } });
    expect((await claim({ code, verifier })).status).toBe(401);
  });
});
