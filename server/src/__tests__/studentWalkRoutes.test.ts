import { describe, it, expect } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';

// The founder's page of the day: only the central admin reaches it; he can switch the automatic messages off and on.
const app = createApp();
let n = 0;
function agentWithIp() {
  n += 1;
  const raw = request.agent(app);
  const ip = `10.197.${Math.floor(n / 256) % 256}.${n % 256}`;
  const methods = ['get', 'post'] as const;
  const w = {} as Record<(typeof methods)[number], (p: string) => request.Test>;
  for (const m of methods) w[m] = (p: string) => raw[m](p).set('X-Forwarded-For', ip);
  return w;
}
async function admin() {
  n += 1;
  const person = await prisma.person.create({ data: { name: `Walk Founder ${n}`, whatsappNumber: `+2378900${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  const email = `wkr-admin-${n}@test.local`;
  await prisma.user.create({ data: { name: 'Founder', email, passwordHash: await bcrypt.hash('GoodPass123!', 4), role: 'ADMIN', personId: person.id } });
  const agent = agentWithIp();
  const { csrf } = await bootstrap(agent as any);
  expect((await agent.post('/api/auth/login').set('X-CSRF-Token', csrf).send({ email, password: 'GoodPass123!' })).status).toBe(200);
  return { agent, csrf };
}

describe('/api/admin/library/walk', () => {
  it('is closed to anyone who is not signed in as admin', async () => {
    const anon = agentWithIp();
    expect((await anon.get('/api/admin/library/walk/today')).status).toBe(401);
  });

  it('shows the page of the day, switches the messages off and on, and refuses an empty encouragement', async () => {
    const a = await admin();
    const today = await a.agent.get('/api/admin/library/walk/today');
    expect(today.status).toBe(200);
    expect(today.body).toMatchObject({ messagesOn: true, passedToday: expect.any(Array), quiet: expect.any(Array) });

    const off = await a.agent.post('/api/admin/library/walk/settings').set('X-CSRF-Token', a.csrf).send({ on: false });
    expect(off.body).toEqual({ messagesOn: false });
    expect((await a.agent.get('/api/admin/library/walk/today')).body.messagesOn).toBe(false);
    const on = await a.agent.post('/api/admin/library/walk/settings').set('X-CSRF-Token', a.csrf).send({ on: true });
    expect(on.body).toEqual({ messagesOn: true });

    expect((await a.agent.post('/api/admin/library/walk/encourage').set('X-CSRF-Token', a.csrf).send({ personIds: [] })).status).toBe(400);
    const none = await a.agent.post('/api/admin/library/walk/encourage').set('X-CSRF-Token', a.csrf).send({ personIds: ['00000000-0000-4000-8000-000000000000'] });
    expect(none.body).toEqual({ sent: 0 });
  });
});
