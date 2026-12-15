import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';
import { guidedKeys, isGuidedKey } from '../lib/guidedJoin';

// The private guided link: a NEW account made with the right key is signed in at once (no emailed code); the public sign-up and
// every other case keep the code; an existing email or phone is never signed in.
const app = createApp();
const KEY = 'guide-key-abcdef123456';
let n = 0;
function agent() {
  n += 1;
  const ip = `10.171.${Math.floor(n / 256) % 256}.${n % 256}`;
  const raw = request.agent(app);
  return { get: (p: string) => raw.get(p).set('X-Forwarded-For', ip), post: (p: string) => raw.post(p).set('X-Forwarded-For', ip) };
}
const phone = () => `+2376${String(70000000 + (++n % 1000000)).padStart(8, '0')}`;

beforeEach(() => {
  process.env.GUIDED_JOIN_KEYS = `${KEY}, another-key-9876543210`;
});
afterEach(() => {
  delete process.env.GUIDED_JOIN_KEYS;
  vi.restoreAllMocks();
});

async function join(body: Record<string, unknown>) {
  const mail = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  const a = agent();
  const { csrf } = await bootstrap(a as any);
  const res = await a.post('/api/member/auth/signup').set('X-CSRF-Token', csrf).send({ password: 'Testpass123', language: 'en', acceptTerms: true, ...body });
  const sent = mail.mock.calls.length;
  mail.mockRestore();
  return { res, a, sent };
}

describe('keys', () => {
  it('reads the keys from the server settings, ignoring blanks and too-short ones', () => {
    expect(guidedKeys({ GUIDED_JOIN_KEYS: ' abc , a-long-enough-key-1,, ' } as any)).toEqual(['a-long-enough-key-1']);
    expect(guidedKeys({} as any)).toEqual([]);
  });
  it('accepts only a current key', () => {
    expect(isGuidedKey(KEY)).toBe(true);
    expect(isGuidedKey('another-key-9876543210')).toBe(true);
    expect(isGuidedKey('guide-key-abcdef123457')).toBe(false);
    expect(isGuidedKey('')).toBe(false);
    expect(isGuidedKey(undefined)).toBe(false);
    delete process.env.GUIDED_JOIN_KEYS;
    expect(isGuidedKey(KEY)).toBe(false);
  });
});

describe('Guided sign-up', () => {
  it('a new person with the right key is signed in at once, and no code is emailed', async () => {
    const email = `guided-${Date.now()}@test.local`;
    const { res, a, sent } = await join({ email, whatsapp: phone(), guidedKey: KEY });
    expect(res.status).toBe(200);
    expect(res.body.member).toMatchObject({ email });
    expect(sent).toBe(0);
    // Signed in: the session works.
    const me = await a.get('/api/member/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.member.email).toBe(email);
    const account = await prisma.memberAccount.findUnique({ where: { email } });
    expect(account).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { action: 'MEMBER_LOGIN_SUCCESS', targetId: account!.id }, orderBy: { createdAt: 'desc' } });
    expect(audit?.metadata).toMatchObject({ via: 'guided_join' });
  });

  it('without the key (or with a wrong one) the code is still emailed and nobody is signed in', async () => {
    for (const extra of [{}, { guidedKey: 'not-the-right-key-000' }]) {
      const email = `public-${n}-${Date.now()}@test.local`;
      const { res, a, sent } = await join({ email, whatsapp: phone(), ...extra });
      expect(res.status).toBe(200);
      expect(res.body.member).toBeUndefined();
      expect(sent).toBe(1);
      expect((await a.get('/api/member/auth/me')).body.member).toBeNull();
    }
  });

  it('an email or phone that already has an account is never signed in, even with the key', async () => {
    const first = `first-${Date.now()}@test.local`;
    const num = phone();
    await join({ email: first, whatsapp: num, guidedKey: KEY });
    // Same email again.
    const again = await join({ email: first, whatsapp: phone(), guidedKey: KEY });
    expect(again.res.body.member).toBeUndefined();
    expect((await again.a.get('/api/member/auth/me')).body.member).toBeNull();
    // Same phone, another email.
    const samePhone = await join({ email: `other-${Date.now()}@test.local`, whatsapp: num, guidedKey: KEY });
    expect(samePhone.res.body.member).toBeUndefined();
    expect((await samePhone.a.get('/api/member/auth/me')).body.member).toBeNull();
  });

  it('with no keys set on the server nobody skips the code', async () => {
    delete process.env.GUIDED_JOIN_KEYS;
    const { res, sent } = await join({ email: `nokeys-${Date.now()}@test.local`, whatsapp: phone(), guidedKey: KEY });
    expect(res.body.member).toBeUndefined();
    expect(sent).toBe(1);
  });
});

describe('Short links for WhatsApp', () => {
  it('/f/KEY and /j/KEY lead to the private sign-up in French and in English, with the key kept', async () => {
    const fr = await request(app).get(`/f/${KEY}`);
    expect(fr.status).toBe(302);
    expect(fr.headers.location).toBe(`/member/join?g=${KEY}&lang=fr`);
    const en = await request(app).get(`/j/${KEY}`);
    expect(en.status).toBe(302);
    expect(en.headers.location).toBe(`/member/join?g=${KEY}&lang=en`);
  });
  it('a key that is not even shaped like one only leads to the public sign-up', async () => {
    const r = await request(app).get('/f/x');
    expect(r.headers.location).toBe('/member/join?lang=fr');
  });
  it('/inscription and /bienvenue lead to the French public sign-up and the French "put the app on your phone" page', async () => {
    expect((await request(app).get('/inscription')).headers.location).toBe('/member/join?lang=fr');
    expect((await request(app).get('/bienvenue')).headers.location).toBe('/member/welcome?lang=fr');
  });
});
