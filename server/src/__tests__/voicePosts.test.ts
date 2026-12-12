import { describe, it, expect, vi, afterEach } from 'vitest';
import request from 'supertest';

vi.mock('../lib/storage', () => ({
  isStorageConfigured: vi.fn(() => true),
  createUploadUrl: vi.fn(async ({ storageKey }: { storageKey: string }) => ({
    url: `https://mock-r2.example/upload/${storageKey}`,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  })),
  createDownloadUrl: vi.fn(async ({ storageKey }: { storageKey: string }) => ({
    url: `https://mock-r2.example/download/${storageKey}`,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000),
  })),
  headObject: vi.fn(async () => null),
}));

// Route-wiring only — lib/translation.ts's own logic (Gemini calls,
// language detection, the DB writes it makes) is covered in its own
// translation.test.ts; here we only need to know the route calls it with
// the right arguments. GEMINI_API_KEY isn't set in this test environment,
// so the real function would no-op anyway (see lib/translation.ts's own
// "unconfigured" behavior) — mocking makes that explicit and lets the
// wiring test assert on the call itself, not on a live Gemini round-trip.
vi.mock('../lib/translation', () => ({
  translateAndStoreUpdatePost: vi.fn(async () => {}),
}));

import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import * as storage from '../lib/storage';
import * as translationLib from '../lib/translation';
import { parseYoutubeVideoId } from '../lib/updates';
import { createAdmin } from './helpers';
import { bootstrap } from './testUtils';

const app = createApp();

let ipCounter = 0;
function agentWithUniqueIp() {
  ipCounter += 1;
  const ip = `10.163.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
  const raw = request.agent(app);
  const methods = ['get', 'post', 'patch', 'put', 'delete'] as const;
  const wrapped = {} as Record<(typeof methods)[number], (path: string) => request.Test>;
  for (const m of methods) {
    wrapped[m] = (path: string) => raw[m](path).set('X-Forwarded-For', ip);
  }
  return wrapped;
}
type Agent = ReturnType<typeof agentWithUniqueIp>;

let phone = 0;
async function loginAsMember(name: string) {
  phone += 1;
  const whatsapp = `+2376713${String(phone).padStart(5, '0')}`;
  const email = `voice${phone}@example.com`;
  const person = await prisma.person.create({ data: { name, whatsappNumber: whatsapp } });
  const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  const requestAgent = agentWithUniqueIp();
  const { csrf: requestCsrf } = await bootstrap(requestAgent as any);
  await requestAgent.post('/api/member/auth/request-link').set('X-CSRF-Token', requestCsrf).send({ whatsapp, email });
  const link = spy.mock.calls[spy.mock.calls.length - 1][0].link as string;
  spy.mockRestore();
  const agent = agentWithUniqueIp();
  const { csrf } = await bootstrap(agent as any);
  await agent.post('/api/member/auth/consume').set('X-CSRF-Token', csrf).send({ token: new URL(link).searchParams.get('token') });
  return { agent, csrf, person };
}


const voice = { mimeType: 'audio/webm', byteSize: 30_000, durationMs: 12_000 };
async function upload(m: Awaited<ReturnType<typeof loginAsMember>>, path: string) {
  const auth = await m.agent.post(path).set('X-CSRF-Token', m.csrf).send({ mimeType: 'audio/webm;codecs=opus', byteSize: voice.byteSize });
  expect(auth.status).toBe(200);
  vi.mocked(storage.headObject).mockResolvedValueOnce({ contentLength: voice.byteSize, contentType: 'audio/webm' });
  return { storageKey: auth.body.storageKey as string, ...voice };
}

afterEach(() => vi.restoreAllMocks());

describe('Voice with Home posts, comments and prayer requests', () => {
  it('a post can be a voice alone; it shows a player link for those who can see the post', async () => {
    const a = await loginAsMember('Voice Poster');
    const b = await loginAsMember('Listener');
    const ref = await upload(a, '/api/updates/voice/authorize');
    const res = await a.agent.post('/api/updates').set('X-CSRF-Token', a.csrf).send({ body: '', voice: ref });
    expect(res.status).toBe(201);
    const feed = await b.agent.get('/api/updates');
    const item = feed.body.items.find((i: { id: string }) => i.id === res.body.id);
    expect(item.voice).toEqual({ url: `/api/updates/${res.body.id}/voice`, byteSize: voice.byteSize, durationMs: voice.durationMs });
    expect((await b.agent.get(item.voice.url)).status).toBe(302);
  });

  it('refuses a recording that is not the poster\'s own, or not audio', async () => {
    const a = await loginAsMember('Owner');
    const b = await loginAsMember('Thief');
    const ref = await upload(a, '/api/updates/voice/authorize');
    const stolen = await b.agent.post('/api/updates').set('X-CSRF-Token', b.csrf).send({ body: 'x', voice: ref });
    expect(stolen.status).toBe(400);
    const notAudio = await a.agent.post('/api/updates/voice/authorize').set('X-CSRF-Token', a.csrf).send({ mimeType: 'image/png', byteSize: 10 });
    expect(notAudio.status).toBe(400);
  });

  it('a comment can be a voice, and the latest-comment preview knows it', async () => {
    const a = await loginAsMember('Post Owner');
    const b = await loginAsMember('Commenter');
    const p = await a.agent.post('/api/updates').set('X-CSRF-Token', a.csrf).send({ body: 'Pray with me' });
    const ref = await upload(b, '/api/updates/voice/authorize');
    const c = await b.agent.post(`/api/updates/${p.body.id}/comments`).set('X-CSRF-Token', b.csrf).send({ voice: ref });
    expect(c.status).toBe(201);
    const list = await a.agent.get(`/api/updates/${p.body.id}/comments`);
    expect(list.body.items[0].voice.url).toBe(`/api/updates/comments/${c.body.id}/voice`);
    expect((await a.agent.get(list.body.items[0].voice.url)).status).toBe(302);
    const empty = await b.agent.post(`/api/updates/${p.body.id}/comments`).set('X-CSRF-Token', b.csrf).send({ body: '' });
    expect(empty.status).toBe(400);
  });

  it('a public prayer request can be said by voice', async () => {
    const a = await loginAsMember('Prayer Voice');
    const b = await loginAsMember('Intercessor');
    const ref = await upload(a, '/api/prayer-requests/voice/authorize');
    const res = await a.agent.post('/api/prayer-requests').set('X-CSRF-Token', a.csrf).send({ visibility: 'PUBLIC', voice: ref });
    expect(res.status).toBe(201);
    const list = await b.agent.get('/api/prayer-requests?scope=public');
    const item = list.body.items.find((i: { id: string }) => i.id === res.body.id);
    expect(item.voice.url).toBe(`/api/prayer-requests/${res.body.id}/voice`);
    expect((await b.agent.get(item.voice.url)).status).toBe(302);
    const empty = await a.agent.post('/api/prayer-requests').set('X-CSRF-Token', a.csrf).send({ visibility: 'PUBLIC', body: '' });
    expect(empty.status).toBe(400);
  });
});
