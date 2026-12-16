import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';
import { emailIsWellFormed, codeFreeJoinOn } from '../lib/signupEmail';

// Joining without the emailed code (the central admin, 16 December 2026): a brand-new person is signed in at once, a badly written
// email is refused, one phone or browser makes one account this way, and the code stays for everything else.
const app = createApp();
let n = 0;
const phone = () => `+2376${String(80000000 + (++n % 1000000)).padStart(8, '0')}`;
const ipOf = () => `10.181.${Math.floor(n / 256) % 256}.${n % 256}`;

beforeEach(() => {
  delete process.env.SIGNUP_CODE_REQUIRED; // the suite sets it; here the live behaviour is tested
});
afterEach(() => {
  process.env.SIGNUP_CODE_REQUIRED = '1';
  vi.restoreAllMocks();
});

function device() {
  n += 1;
  const ip = ipOf();
  const raw = request.agent(app);
  return { get: (p: string) => raw.get(p).set('X-Forwarded-For', ip), post: (p: string) => raw.post(p).set('X-Forwarded-For', ip), raw, csrf: '' };
}
async function joinOn(a: ReturnType<typeof device>, body: Record<string, unknown>) {
  const mail = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  // The browser asks for its security token once; a second sign-up from it reuses it.
  if (!a.csrf) a.csrf = (await bootstrap(a.raw as any)).csrf;
  const res = await a.post('/api/member/auth/signup').set('X-CSRF-Token', a.csrf).send({ password: 'Testpass123', language: 'en', acceptTerms: true, ...body });
  const sent = mail.mock.calls.length;
  mail.mockRestore();
  return { res, sent };
}

describe('the shape of an email address', () => {
  it('accepts ordinary addresses and refuses badly written ones', () => {
    for (const ok of ['grace@gmail.com', 'a.b+tag@mail.example.co.uk', "o'neil@yahoo.fr", 'x_y-z@sub.domain.org']) expect(emailIsWellFormed(ok), ok).toBe(true);
    for (const bad of ['', 'grace', 'grace@', '@gmail.com', 'grace@gmail', 'grace@gmail.', 'grace@.com', 'grace@gmail..com', 'gr..ace@gmail.com', '.grace@gmail.com', 'grace.@gmail.com', 'grace@@gmail.com', 'gr ace@gmail.com', 'grace@gmail.c', 'grace@gmail.c0m', 'grace@-gmail.com', ' grace@gmail.com']) {
      expect(emailIsWellFormed(bad), bad).toBe(false);
    }
  });
  it('the way back to the code is one setting', () => {
    expect(codeFreeJoinOn({} as any)).toBe(true);
    expect(codeFreeJoinOn({ SIGNUP_CODE_REQUIRED: '1' } as any)).toBe(false);
  });
});

describe('joining without the code', () => {
  it('signs a brand-new person in at once, with no email sent, and records how they joined', async () => {
    const a = device();
    const email = `open-${Date.now()}@test.local`;
    const { res, sent } = await joinOn(a, { email, whatsapp: phone() });
    expect(res.status).toBe(200);
    expect(res.body.member).toMatchObject({ email });
    expect(sent).toBe(0);
    expect((await a.get('/api/member/auth/me')).body.member.email).toBe(email);
    const account = await prisma.memberAccount.findUniqueOrThrow({ where: { email } });
    expect((await prisma.auditLog.findFirst({ where: { action: 'MEMBER_ACCOUNT_CREATED', targetId: account.id } }))?.metadata).toMatchObject({ via: 'open' });
    expect((await prisma.auditLog.findFirst({ where: { action: 'MEMBER_LOGIN_SUCCESS', targetId: account.id }, orderBy: { createdAt: 'desc' } }))?.metadata).toMatchObject({ via: 'open_join' });
  });

  it('refuses an email that is not written correctly, creating nothing', async () => {
    const a = device();
    const res = (await joinOn(a, { email: 'grace@gmail', whatsapp: phone() })).res;
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_INPUT');
    expect(await prisma.memberAccount.count({ where: { email: 'grace@gmail' } })).toBe(0);
  });

  it('one device makes one account without the code: the second one from the same browser gets the code', async () => {
    const a = device();
    const first = await joinOn(a, { email: `dev1-${Date.now()}@test.local`, whatsapp: phone() });
    expect(first.res.body.member).toBeDefined();
    const second = await joinOn(a, { email: `dev2-${Date.now()}@test.local`, whatsapp: phone() });
    expect(second.res.body.member).toBeUndefined();
    expect(second.sent).toBe(1);
  });

  it('an existing email is never signed in, and a phone already on someone\'s record keeps the code', async () => {
    const firstEmail = `exist-${Date.now()}@test.local`;
    const num = phone();
    await joinOn(device(), { email: firstEmail, whatsapp: num });
    const sameEmail = await joinOn(device(), { email: firstEmail, whatsapp: phone() });
    expect(sameEmail.res.body.member).toBeUndefined();
    // A phone known from the old WhatsApp form, with no account yet: the code (only the email's owner takes over that record).
    const known = phone();
    await prisma.person.create({ data: { name: 'Old Form Person', whatsappNumber: known } });
    const claim = await joinOn(device(), { email: `claim-${Date.now()}@test.local`, whatsapp: known });
    expect(claim.res.body.member).toBeUndefined();
    expect(claim.sent).toBe(1);
  });

  it('with SIGNUP_CODE_REQUIRED=1 on the server, everyone gets the code again', async () => {
    process.env.SIGNUP_CODE_REQUIRED = '1';
    const { res, sent } = await joinOn(device(), { email: `back-${Date.now()}@test.local`, whatsapp: phone() });
    expect(res.body.member).toBeUndefined();
    expect(sent).toBe(1);
  });
});
