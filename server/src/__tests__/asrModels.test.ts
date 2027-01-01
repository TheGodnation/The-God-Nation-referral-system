import { describe, it, expect, vi, afterEach } from 'vitest';
import crypto from 'crypto';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { EmailService } from '../lib/email';
import { bootstrap } from './testUtils';
import { ASR_FILES } from '../routes/asrModels';
import { CHILD } from '../lib/asrServer';

// The files that write a voice message down on the phone (on trial: the National Coordinator only).
const app = createApp();

let ipCounter = 12000;
function agentWithUniqueIp() {
  ipCounter += 1;
  const ip = `10.77.${Math.floor(ipCounter / 256) % 256}.${ipCounter % 256}`;
  const raw = request.agent(app);
  const methods = ['get', 'post', 'patch', 'put', 'delete'] as const;
  const wrapped = {} as Record<(typeof methods)[number], (path: string) => request.Test>;
  for (const m of methods) {
    wrapped[m] = (path: string) => raw[m](path).set('X-Forwarded-For', ip);
  }
  return wrapped;
}

function extractToken(link: string): string {
  return new URL(link).searchParams.get('token')!;
}

async function loginAsMember(whatsapp: string, email: string, name = 'Oversight Member') {
  const person = await prisma.person.create({ data: { name, whatsappNumber: whatsapp } });
  const spy = vi.spyOn(EmailService, 'sendMemberLoginLink').mockResolvedValue({ ok: true });
  const requestAgent = agentWithUniqueIp();
  const { csrf: requestCsrf } = await bootstrap(requestAgent as any);
  await requestAgent.post('/api/member/auth/request-link').set('X-CSRF-Token', requestCsrf).send({ whatsapp, email });
  const link = spy.mock.calls[spy.mock.calls.length - 1][0].link as string;
  spy.mockRestore();
  const agent = agentWithUniqueIp();
  const { csrf } = await bootstrap(agent as any);
  await agent.post('/api/member/auth/consume').set('X-CSRF-Token', csrf).send({ token: extractToken(link) });
  return { agent, csrf, person };
}

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the engine that runs beside the server', () => {
  it('is a program that reads without a mistake', () => {
    expect(() => new Function('require', 'process', CHILD)).not.toThrow();
  });
});

describe('the voice-to-text files', () => {
  it('go only to the National Coordinator, checked against their fingerprint and fetched once', async () => {
    const real = { ...ASR_FILES['vad.onnx.gz']! };
    const good = Buffer.from(`model ${Date.now()}`);
    ASR_FILES['vad.onnx.gz'] = { path: real.path, sha256: sha(good), bytes: good.length };
    const source = vi.fn(async () => new Response(good));
    try {
      expect((await request(app).get('/api/asr/vad.onnx.gz')).status).toBe(401);
      const { agent, person } = await loginAsMember('+237677000911', 'asr-member@test.local');
      expect((await agent.get('/api/asr/vad.onnx.gz')).status).toBe(403);
      await prisma.user.upsert({ where: { personId: person.id }, update: { role: 'ADMIN', active: true }, create: { name: 'Central', email: `asr-admin-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: person.id } });
      expect((await agent.get('/api/asr/other')).status).toBe(404);

      // A file that is not the expected one is refused and not kept.
      vi.stubGlobal('fetch', vi.fn(async () => new Response('something else')));
      expect((await agent.get('/api/asr/vad.onnx.gz')).status).toBe(502);
      vi.stubGlobal('fetch', source);
      for (let i = 0; i < 2; i += 1) {
        const res = await agent.get('/api/asr/vad.onnx.gz').buffer(true);
        expect(res.status).toBe(200);
        expect(res.headers['content-length']).toBe(String(good.length));
      }
      // In pieces, so that a dropped network carries on where it stopped.
      const part = await agent.get('/api/asr/vad.onnx.gz').set('Range', 'bytes=2-5').buffer(true);
      expect(part.status).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 2-5/${good.length}`);
      expect(source).toHaveBeenCalledTimes(1);
    } finally {
      ASR_FILES['vad.onnx.gz'] = real;
      await fs.rm(path.join(os.tmpdir(), 'asr-models', sha(good)), { force: true });
    }
  });
});
