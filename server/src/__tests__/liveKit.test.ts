import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';
import { EmailService } from '../lib/email';
import { liveKitProblems, liveKitSettings, httpUrlOf, makeToken } from '../lib/liveKit';

const app = createApp();
const GOOD = { url: 'wss://god-nation-abc123.livekit.cloud', apiKey: 'APIJDrYjMNESLEo', apiSecret: 'x'.repeat(44) };

describe('the LiveKit settings are checked in plain words, without ever showing a value', () => {
  it('accepts settings that look right', () => {
    expect(liveKitProblems(GOOD)).toEqual([]);
    expect(liveKitSettings({ LIVEKIT_URL: GOOD.url, LIVEKIT_API_KEY: GOOD.apiKey, LIVEKIT_API_SECRET: GOOD.apiSecret } as never)).toEqual(GOOD);
    expect(httpUrlOf(GOOD.url)).toBe('https://god-nation-abc123.livekit.cloud');
  });
  it('says what is missing', () => {
    expect(liveKitProblems({ url: '', apiKey: '', apiSecret: '' })).toEqual(['LIVEKIT_URL is missing.', 'LIVEKIT_API_KEY is missing.', 'LIVEKIT_API_SECRET is missing.']);
    expect(liveKitSettings({} as never)).toBeNull();
  });
  it('notices the secret and the address pasted into each other\'s places', () => {
    const swapped = liveKitProblems({ url: GOOD.apiSecret, apiKey: GOOD.apiKey, apiSecret: GOOD.url });
    expect(swapped.some((p) => p.startsWith('LIVEKIT_URL'))).toBe(true);
    expect(swapped.some((p) => p.includes('LIVEKIT_API_SECRET looks like the address'))).toBe(true);
    expect(liveKitProblems({ ...GOOD, apiKey: GOOD.apiSecret }).some((p) => p.startsWith('LIVEKIT_API_KEY'))).toBe(true);
    expect(liveKitProblems({ ...GOOD, apiSecret: GOOD.apiKey }).some((p) => p.includes('looks like the address or the key'))).toBe(true);
    expect(liveKitProblems({ ...GOOD, apiSecret: 'short' }).some((p) => p.includes('too short'))).toBe(true);
    for (const p of swapped) expect(p).not.toContain(GOOD.apiSecret);
  });
  it('makes a listen-only pass for a member and a speaking pass for the host', async () => {
    const decode = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());
    const member = decode(await makeToken(GOOD, { room: 'r1', identity: 'p1', name: 'Grace', canPublish: false }));
    const host = decode(await makeToken(GOOD, { room: 'r1', identity: 'p2', name: 'Host', canPublish: true }));
    expect(member.video).toMatchObject({ room: 'r1', roomJoin: true, canSubscribe: true, canPublish: false });
    expect(host.video).toMatchObject({ room: 'r1', roomJoin: true, canPublish: true });
    expect(member.sub).toBe('p1');
    expect(member.iss).toBe(GOOD.apiKey);
  });
});

describe('the central admin\'s LiveKit check page', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  async function signedIn(kind: 'member' | 'admin') {
    const email = `lk-${kind}-${Date.now()}@example.com`;
    const person = await prisma.person.create({ data: { name: `LK ${kind}`, whatsappNumber: `+23771${String(Date.now()).slice(-7)}`, profileCompletedAt: new Date() } });
    await prisma.memberAccount.create({ data: { personId: person.id, email, passwordHash: await bcrypt.hash('GoodPass123!', 4) } });
    if (kind === 'admin') await prisma.user.create({ data: { name: 'Central Admin', email: `lk-admin-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
    const raw = request.agent(app);
    const { csrf } = await bootstrap(raw as any);
    const login = await raw.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' });
    if (login.body.codeRequired) {
      const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
      await raw.post('/api/member/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' });
      const code = spy.mock.calls[spy.mock.calls.length - 1][0].code as string;
      await raw.post('/api/member/auth/verify-code').set('X-CSRF-Token', csrf).send({ email, code });
      spy.mockRestore();
    }
    return raw;
  }

  it('is for the central admin only', async () => {
    expect((await request(app).get('/api/member/central-live-check')).status).toBe(401);
    const plain = await signedIn('member');
    expect((await plain.get('/api/member/central-live-check')).status).toBe(403);
  });

  it('names a mix-up and never shows a value', async () => {
    vi.stubEnv('LIVEKIT_URL', GOOD.apiSecret);
    vi.stubEnv('LIVEKIT_API_KEY', GOOD.apiKey);
    vi.stubEnv('LIVEKIT_API_SECRET', GOOD.url);
    const admin = await signedIn('admin');
    const res = await admin.get('/api/member/central-live-check');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.present).toEqual({ LIVEKIT_URL: true, LIVEKIT_API_KEY: true, LIVEKIT_API_SECRET: true });
    expect(res.body.problems.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toContain(GOOD.apiSecret);
    expect(JSON.stringify(res.body)).not.toContain('livekit.cloud');
  });

  it('says what is missing when nothing is set', async () => {
    vi.stubEnv('LIVEKIT_URL', '');
    vi.stubEnv('LIVEKIT_API_KEY', '');
    vi.stubEnv('LIVEKIT_API_SECRET', '');
    const admin = await signedIn('admin');
    const res = await admin.get('/api/member/central-live-check');
    expect(res.body).toMatchObject({ ok: false, reachable: null, present: { LIVEKIT_URL: false, LIVEKIT_API_KEY: false, LIVEKIT_API_SECRET: false } });
  });
});
