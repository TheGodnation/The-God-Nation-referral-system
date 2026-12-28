import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';
import { EmailService } from '../lib/email';
import { setLiveDriverForTests, type LiveDriver } from '../lib/liveKit';
import { callNext, setOpenMics, startEvent, startTurn, raiseHand } from '../lib/liveEvents';

// Live captions: clips from the speaker are written down and translated (here the translation service is replaced), kept, and read by the
// members of the group in either language. Only the host and the person whose turn it is can send; silence adds nothing.
const clip = vi.hoisted(() => vi.fn());
vi.mock('../lib/translation', async (orig) => ({ ...(await orig<typeof import('../lib/translation')>()), transcribeAndTranslateClip: clip }));

const app = createApp();
let n = 0;
const fake: LiveDriver = { configured: () => true, async setCanSpeak() {}, async listParticipants() { return []; }, async closeRoom() {}, async pass() { return { url: 'wss://x', token: 't' }; } };

async function person(name: string, opts: { admin?: boolean; groupId?: string } = {}) {
  n += 1;
  const p = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377400${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  if (opts.admin) await prisma.user.create({ data: { name: 'Central Admin', email: `lc-admin-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: p.id } });
  if (opts.groupId) await prisma.communityMembership.create({ data: { personId: p.id, communityId: opts.groupId } });
  return p;
}
async function signIn(p: { id: string }) {
  const email = `lc-${p.id}@example.com`;
  await prisma.memberAccount.create({ data: { personId: p.id, email, passwordHash: await bcrypt.hash('GoodPass123!', 4) } });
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
  return { raw, csrf };
}

let groupId: string;
let host: { id: string };
beforeEach(async () => {
  setLiveDriverForTests(fake);
  clip.mockReset();
  groupId = (await prisma.community.create({ data: { name: `Caption Test Group ${Date.now()}${n}`, autoPlacementEligible: false } })).id;
  host = await person('Host', { admin: true });
});
afterEach(() => setLiveDriverForTests(null));

const audio = Buffer.from('fake-audio-bytes');
const send = (web: Awaited<ReturnType<typeof signIn>>, id: string, body: Buffer = audio, type = 'audio/webm;codecs=opus') =>
  web.raw.post(`/api/live-events/${id}/captions`).set('X-CSRF-Token', web.csrf).set('Content-Type', type).send(body);

describe('live captions', () => {
  it('writes down and translates the host\'s clip, keeps it, and members read it in either language', async () => {
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer', notify: false });
    const member = await person('Member', { groupId });
    clip.mockResolvedValue({ detectedLanguage: 'fr', transcript: 'Dieu est fidèle.', translatedTranscript: 'God is faithful.' });
    const hostWeb = await signIn(host);
    const memberWeb = await signIn(member);
    const res = await send(hostWeb, ev.id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ added: true });
    expect(clip).toHaveBeenCalledWith(audio.toString('base64'), 'audio/webm');
    const list = await memberWeb.raw.get(`/api/live-events/${ev.id}/captions`);
    expect(list.body.captions).toHaveLength(1);
    expect(list.body.captions[0]).toMatchObject({ lang: 'fr', original: 'Dieu est fidèle.', en: 'God is faithful.', fr: 'Dieu est fidèle.', speakerName: expect.stringContaining('Host') });
    const lastId = list.body.captions[0].id;
    expect((await memberWeb.raw.get(`/api/live-events/${ev.id}/captions?after=${lastId}`)).body.captions).toEqual([]);
  });

  it('adds nothing for silence, junk, or when the translation service gives nothing', async () => {
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer', notify: false });
    const hostWeb = await signIn(host);
    clip.mockResolvedValueOnce({ detectedLanguage: 'en', transcript: '', translatedTranscript: '' });
    expect((await send(hostWeb, ev.id)).body).toMatchObject({ added: false, reason: 'silent' });
    await new Promise((r) => setTimeout(r, 1300));
    clip.mockResolvedValueOnce({ detectedLanguage: 'en', transcript: 'Thank you.', translatedTranscript: 'Merci.' });
    expect((await send(hostWeb, ev.id)).body).toMatchObject({ added: false, reason: 'silent' });
    await new Promise((r) => setTimeout(r, 1300));
    clip.mockResolvedValueOnce(null);
    expect((await send(hostWeb, ev.id)).body).toMatchObject({ added: false, reason: 'unavailable' });
    expect(await prisma.liveCaption.count({ where: { eventId: ev.id } })).toBe(0);
  });

  it('only the host and the person whose turn it is can send; not a listener; not a bad sound; not too fast', async () => {
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer', notify: false });
    const a = await person('A', { groupId });
    const b = await person('B', { groupId });
    clip.mockResolvedValue({ detectedLanguage: 'en', transcript: 'Amen to that.', translatedTranscript: 'Amen à cela.' });
    const aWeb = await signIn(a);
    const hostWeb = await signIn(host);
    expect((await send(aWeb, ev.id)).status).toBe(403);
    await setOpenMics(ev.id, host.id, false);
    await raiseHand(ev.id, a.id);
    await raiseHand(ev.id, b.id);
    await callNext(ev.id, host.id);
    await startTurn(ev.id, a.id);
    expect((await send(aWeb, ev.id)).status).toBe(201);
    expect((await send(aWeb, ev.id)).body).toMatchObject({ added: false, reason: 'too-fast' });
    const bWeb = await signIn(b);
    expect((await send(bWeb, ev.id)).status).toBe(403);
    expect((await send(hostWeb, ev.id, audio, 'text/plain')).status).toBe(415);
    expect((await send(hostWeb, ev.id, Buffer.alloc(0))).status).toBe(413);
  });

  it('outsiders cannot read the captions', async () => {
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Prayer', notify: false });
    const outsider = await person('Outsider');
    const web = await signIn(outsider);
    expect((await web.raw.get(`/api/live-events/${ev.id}/captions`)).status).toBe(403);
    expect((await request(app).get(`/api/live-events/${ev.id}/captions`)).status).toBe(401);
  });
});
