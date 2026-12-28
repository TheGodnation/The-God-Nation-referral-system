import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';
import { EmailService } from '../lib/email';
import { providerChoices, setLiveDriverForTests, type LiveDriver } from '../lib/liveKit';
import {
  LiveError,
  callNext,
  callPerson,
  canStartIn,
  endEvent,
  enforceLiveEvents,
  eventState,
  heartbeat,
  joinPass,
  letSpeak,
  liveAllowedIn,
  lowerHand,
  mutePerson,
  raiseHand,
  removeHand,
  setDoor,
  setLiveClockForTests,
  setOpenMics,
  startEvent,
  startTurn,
  stopTurn,
} from '../lib/liveEvents';

const app = createApp();
let n = 0;

// LiveKit is replaced by a note-taker: the tests check who is allowed to speak, never the network.
const calls: string[] = [];
const present: { identity: string; name: string }[] = [];
const fakeDriver: LiveDriver = {
  configured: () => true,
  async setCanSpeak(room, identity, canSpeak) { calls.push(`${canSpeak ? 'speak' : 'mute'}:${identity}`); },
  async listParticipants() { return present; },
  async closeRoom(room) { calls.push(`close:${room.slice(0, 3)}`); },
  async pass(room, identity, name, canSpeak) { return { url: 'wss://example.livekit.cloud', token: `${canSpeak ? 'S' : 'L'}.${identity}` }; },
};

let t = new Date('2026-12-26T20:00:00Z').getTime();
const advance = (s: number) => { t += s * 1000; };

async function person(name: string, opts: { admin?: boolean; groupId?: string } = {}) {
  n += 1;
  const p = await prisma.person.create({ data: { name: `${name} ${n}`, whatsappNumber: `+2377300${String(n).padStart(5, '0')}`, profileCompletedAt: new Date() } });
  if (opts.admin) await prisma.user.create({ data: { name: 'Central Admin', email: `le-admin-${n}-${Date.now()}@test.local`, passwordHash: 'x', role: 'ADMIN', personId: p.id } });
  if (opts.groupId) await prisma.communityMembership.create({ data: { personId: p.id, communityId: opts.groupId } });
  return p;
}

let groupId: string;
let host: { id: string };
beforeEach(async () => {
  calls.length = 0;
  present.length = 0;
  setLiveDriverForTests(fakeDriver);
  setLiveClockForTests(() => new Date(t));
  groupId = (await prisma.community.create({ data: { name: `Live Test Group ${Date.now()}${n}`, autoPlacementEligible: false } })).id;
  host = await person('Host', { admin: true });
});
afterEach(() => {
  setLiveDriverForTests(null);
  setLiveClockForTests(null);
});

/** A live with everyone muted (turns by raised hand). A live starts with every microphone open: see its own test below. */
const start = async () => {
  const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Evening prayer', notify: false });
  await setOpenMics(ev.id, host.id, false);
  return ev;
};
const expectError = async (p: Promise<unknown>, status: number, code?: string) => {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(LiveError);
  expect(err.status).toBe(status);
  if (code) expect(err.code).toBe(code);
};

describe('starting and joining', () => {
  it('only the National Coordinator starts an event, one at a time in a group', async () => {
    const plain = await person('Plain', { groupId });
    await expectError(startEvent({ hostPersonId: plain.id, communityId: groupId, title: 'x', notify: false }), 403, 'NOT_HOST');
    const ev = await start();
    expect(ev).toMatchObject({ status: 'LIVE', doorOpen: false, turnSeconds: 180 });
    // One at a time: the Coordinator starting again ends the earlier one, so a live left behind never blocks the next.
    const again = await start();
    expect(again.id).not.toBe(ev.id);
    expect(await prisma.liveEvent.findMany({ where: { communityId: groupId, status: 'LIVE' }, select: { id: true } })).toEqual([{ id: again.id }]);
  });

  it('while it is being tried out, only in a test group; the server can open it everywhere', async () => {
    const hq = await prisma.community.create({ data: { name: '|| HQ ASSEMBLY ||', autoPlacementEligible: false } });
    await expectError(startEvent({ hostPersonId: host.id, communityId: hq.id, title: 'x', notify: false }), 403, 'TEST_GROUP_ONLY');
    expect(await canStartIn(hq.id, host.id)).toBe(false);
    expect(await canStartIn(groupId, host.id)).toBe(true);
    expect(await canStartIn(groupId, (await person('Plain', { groupId })).id)).toBe(false);
    expect([liveAllowedIn('Test Group', ''), liveAllowedIn('Contest winners', ''), liveAllowedIn('|| HQ ASSEMBLY ||', 'all')]).toEqual([true, false, true]);
  });

  it('members of the group get a listening pass; the host a speaking pass; outsiders nothing', async () => {
    const ev = await start();
    const m = await person('Member', { groupId });
    const outsider = await person('Outsider');
    expect(await joinPass(ev.id, host.id)).toMatchObject({ role: 'host', token: `S.${host.id}` });
    expect(await joinPass(ev.id, m.id)).toMatchObject({ role: 'listener', token: `L.${m.id}` });
    await expectError(joinPass(ev.id, outsider.id), 403, 'NO_ACCESS');
  });
});

describe('the door, the line and the turns', () => {
  it('starts with every microphone open; "Mute everyone" takes them all, and opening gives them back', async () => {
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Evening', notify: false });
    const m = await person('Member', { groupId });
    expect((await eventState(ev.id, m.id)).event.openMics).toBe(true);
    expect(await joinPass(ev.id, m.id)).toMatchObject({ role: 'listener', openMics: true, token: `S.${m.id}` });
    present.push({ identity: host.id, name: 'Host' }, { identity: m.id, name: 'Member' });
    calls.length = 0;
    await setOpenMics(ev.id, host.id, false);
    expect(calls).toEqual([`mute:${m.id}`]); // never the host
    expect(await joinPass(ev.id, m.id)).toMatchObject({ openMics: false, token: `L.${m.id}` });
    calls.length = 0;
    await setOpenMics(ev.id, host.id, true);
    expect(calls).toEqual([`speak:${m.id}`]);
    await expectError(setOpenMics(ev.id, m.id, false), 403, 'NOT_HOST');
    const res = await eventState(ev.id, m.id);
    expect(res.event.doorOpen).toBe(false);
  });

  it('muting everyone ends the turn under way and keeps those waiting; opening every microphone empties the line', async () => {
    const ev = await start();
    const m = await person('Member', { groupId });
    const w = await person('Waiting', { groupId });
    await raiseHand(ev.id, m.id); advance(1); await raiseHand(ev.id, w.id);
    await callNext(ev.id, host.id);
    await startTurn(ev.id, m.id);
    calls.length = 0;
    await setOpenMics(ev.id, host.id, false);
    expect(calls).toContain(`mute:${m.id}`);
    let s = await eventState(ev.id, host.id);
    expect([s.speaking, s.called, s.line.map((l) => l.personId)]).toEqual([null, null, [w.id]]);
    await setOpenMics(ev.id, host.id, true);
    s = await eventState(ev.id, host.id);
    expect(s.line).toEqual([]);
  });

  it('a turn is asked for only while people are muted, once per person, and the line keeps the order', async () => {
    const open = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'x', notify: false });
    const [a, b, c] = [await person('A', { groupId }), await person('B', { groupId }), await person('C', { groupId })];
    await expectError(raiseHand(open.id, a.id), 409, 'ALL_OPEN');
    await setOpenMics(open.id, host.id, false);
    const h1 = await raiseHand(open.id, a.id);
    advance(1); await raiseHand(open.id, b.id);
    advance(1); await raiseHand(open.id, c.id);
    expect((await raiseHand(open.id, a.id)).id).toBe(h1.id); // again: the same hand
    await expectError(raiseHand(open.id, host.id), 400);
    const st = await eventState(open.id, c.id);
    expect(st.line.map((l) => l.personId)).toEqual([a.id, b.id, c.id]);
    expect(st.me).toMatchObject({ status: 'WAITING', position: 3, isHost: false });
  });

  it('a turn has no clock: it ends when the host lets the next one speak', async () => {
    const ev = await start();
    const a = await person('A', { groupId });
    const b = await person('B', { groupId });
    await raiseHand(ev.id, a.id); advance(1); await raiseHand(ev.id, b.id);
    const called = await callNext(ev.id, host.id);
    expect(called).toMatchObject({ personId: a.id, status: 'CALLED' });
    expect((await eventState(ev.id, b.id)).called?.personId).toBe(a.id);
    expect((await eventState(ev.id, b.id)).me.position).toBe(1); // B is now first in the line
    await expectError(startTurn(ev.id, b.id), 409, 'NOT_CALLED');
    // However long it takes to tap, the turn is still theirs.
    advance(600);
    await enforceLiveEvents();
    await startTurn(ev.id, a.id);
    expect(calls).toEqual([`speak:${a.id}`]);
    advance(3600);
    await enforceLiveEvents();
    const st = await eventState(ev.id, b.id);
    expect(st.speaking).toMatchObject({ personId: a.id, endsAt: null, secondsLeft: null });
    // While it is their turn their pass may send sound.
    expect(await joinPass(ev.id, a.id)).toMatchObject({ role: 'speaker', token: `S.${a.id}` });
    await callNext(ev.id, host.id);
    expect(calls).toEqual([`speak:${a.id}`, `mute:${a.id}`]);
    expect((await prisma.liveHand.findFirst({ where: { personId: a.id } }))!.status).toBe('DONE');
  });

  it('a person who was called and does not come is passed over when the host moves on; someone who did not ask can be invited; the line can be empty', async () => {
    const ev = await start();
    const a = await person('A', { groupId });
    const b = await person('B', { groupId });
    const guest = await person('Guest', { groupId });
    await raiseHand(ev.id, a.id); advance(1); await raiseHand(ev.id, b.id);
    await callNext(ev.id, host.id);
    await callNext(ev.id, host.id);
    expect((await prisma.liveHand.findFirst({ where: { personId: a.id } }))!.status).toBe('SKIPPED');
    await expectError(startTurn(ev.id, a.id), 409, 'NOT_CALLED');
    await startTurn(ev.id, b.id);
    await expectError(callNext(ev.id, host.id), 409, 'EMPTY_LINE');
    const invited = await callPerson(ev.id, host.id, guest.id);
    expect(invited).toMatchObject({ personId: guest.id, status: 'CALLED', invited: true });
    expect(calls[calls.length - 1]).toBe(`mute:${b.id}`);
    const outsider = await person('Outsider');
    await expectError(callPerson(ev.id, host.id, outsider.id), 403, 'NO_ACCESS');
  });

  it('the host ends a turn or takes a name off; a speaker can finish; only the host does these', async () => {
    const ev = await start();
    const a = await person('A', { groupId });
    const b = await person('B', { groupId });
    const hb = await (async () => { await raiseHand(ev.id, a.id); advance(1); return raiseHand(ev.id, b.id); })();
    await callNext(ev.id, host.id);
    await startTurn(ev.id, a.id);
    await expectError(stopTurn(ev.id, b.id), 403, 'NOT_HOST');
    await lowerHand(ev.id, a.id); // "I have finished"
    expect(calls).toEqual([`speak:${a.id}`, `mute:${a.id}`]);
    expect((await eventState(ev.id, a.id)).speaking).toBeNull();
    await removeHand(ev.id, host.id, hb.id);
    expect((await eventState(ev.id, a.id)).line).toEqual([]);
    await expectError(removeHand(ev.id, host.id, hb.id), 404);
  });

  it('a person can take their name off and ask again, at the end of the line', async () => {
    const ev = await start();
    const a = await person('A', { groupId });
    const b = await person('B', { groupId });
    await raiseHand(ev.id, a.id); advance(1); await raiseHand(ev.id, b.id);
    await lowerHand(ev.id, a.id);
    advance(1); await raiseHand(ev.id, a.id);
    expect((await eventState(ev.id, a.id)).line.map((l) => l.personId)).toEqual([b.id, a.id]);
  });
});

describe('the host picks one person', () => {
  const mics = () => calls.filter((c) => c.startsWith('speak:') || c.startsWith('mute:'));

  it('everybody muted: lets one speak at once (one at a time), and mutes them again', async () => {
    const ev = await start();
    const a = await person('Ann', { groupId });
    const b = await person('Ben', { groupId });
    calls.length = 0;
    await letSpeak(ev.id, host.id, a.id);
    expect(mics()).toEqual([`speak:${a.id}`]);
    expect((await joinPass(ev.id, a.id)).role).toBe('speaker');
    calls.length = 0;
    await letSpeak(ev.id, host.id, b.id);
    expect(mics()).toEqual([`mute:${a.id}`, `speak:${b.id}`]);
    expect((await eventState(ev.id, b.id)).speaking?.personId).toBe(b.id);
    await mutePerson(ev.id, host.id, b.id);
    expect((await eventState(ev.id, b.id)).speaking).toBeNull();
    expect((await joinPass(ev.id, b.id)).role).toBe('listener');
  });

  it('every microphone open: mutes one person only, who may ask for the word; opening again clears it', async () => {
    const ev = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'Open', notify: false });
    const a = await person('Ann', { groupId });
    const b = await person('Ben', { groupId });
    present.push({ identity: host.id, name: '' }, { identity: a.id, name: '' }, { identity: b.id, name: '' });
    await mutePerson(ev.id, host.id, a.id);
    expect((await eventState(ev.id, a.id)).me.muted).toBe(true);
    expect((await eventState(ev.id, b.id)).me.muted).toBe(false);
    // Coming back in does not get round it.
    expect(await joinPass(ev.id, a.id)).toMatchObject({ openMics: false, token: `L.${a.id}` });
    expect((await joinPass(ev.id, b.id)).openMics).toBe(true);
    const seen = (await eventState(ev.id, host.id)).listeners!;
    expect(seen.find((p) => p.personId === a.id)?.canSpeak).toBe(false);
    expect(seen.find((p) => p.personId === b.id)?.canSpeak).toBe(true);
    await raiseHand(ev.id, a.id);
    await letSpeak(ev.id, host.id, a.id);
    expect((await eventState(ev.id, a.id)).me).toMatchObject({ muted: false, status: null });
    await mutePerson(ev.id, host.id, a.id);
    await setOpenMics(ev.id, host.id, true);
    expect((await eventState(ev.id, a.id)).me.muted).toBe(false);
  });

  it('is the host’s alone to do', async () => {
    const ev = await start();
    const a = await person('Ann', { groupId });
    const b = await person('Ben', { groupId });
    await expectError(letSpeak(ev.id, a.id, b.id), 403, 'NOT_HOST');
    await expectError(mutePerson(ev.id, a.id, b.id), 403, 'NOT_HOST');
  });
});

describe('what everyone sees, and the end', () => {
  it('shows the host who is listening (faces), and everyone only the count', async () => {
    const ev = await start();
    const a = await person('A', { groupId });
    present.push({ identity: host.id, name: 'Host' }, { identity: a.id, name: 'A' });
    const forHost = await eventState(ev.id, host.id);
    expect(forHost.me.isHost).toBe(true);
    expect(forHost.listening).toBe(1);
    expect(forHost.listeners?.map((l) => l.personId)).toEqual([a.id]);
    const forMember = await eventState(ev.id, a.id);
    expect(forMember.listening).toBe(1);
    expect(forMember.listeners).toBeUndefined();
    const outsider = await person('Outsider');
    await expect(eventState(ev.id, outsider.id)).rejects.toMatchObject({ status: 403 });
  });

  it('ending closes the room, the line and the door; nothing more can be done', async () => {
    const ev = await start();
    const a = await person('A', { groupId });
    await setDoor(ev.id, host.id, true);
    await raiseHand(ev.id, a.id);
    await expectError(endEvent(ev.id, a.id), 403, 'NOT_HOST');
    await endEvent(ev.id, host.id);
    expect(calls.some((c) => c.startsWith('close:'))).toBe(true);
    const st = await eventState(ev.id, a.id);
    expect(st.event).toMatchObject({ status: 'ENDED', doorOpen: false });
    expect(st.line).toEqual([]);
    await expectError(raiseHand(ev.id, a.id), 409, 'ENDED');
    await expectError(joinPass(ev.id, a.id), 409, 'ENDED');
    // A new event can start in the same group.
    expect((await start()).status).toBe('LIVE');
  });
});

describe('over the web', () => {
  async function signedIn(p: { id: string }) {
    const email = `le-${p.id}@example.com`;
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

  it('the host starts, a member joins, raises a hand and is called, and the rules show as plain answers', async () => {
    const m = await person('Member', { groupId });
    const hostWeb = await signedIn(host);
    const memberWeb = await signedIn(m);
    expect((await memberWeb.raw.post('/api/live-events').set('X-CSRF-Token', memberWeb.csrf).send({ communityId: groupId })).status).toBe(403);
    const started = await hostWeb.raw.post('/api/live-events').set('X-CSRF-Token', hostWeb.csrf).send({ communityId: groupId, title: 'Evening prayer' });
    expect(started.status).toBe(201);
    const id = started.body.id as string;
    const card = await memberWeb.raw.get(`/api/live-events/current?communityId=${groupId}`);
    expect(card.body.event).toMatchObject({ id, title: 'Evening prayer', doorOpen: false });
    const join = await memberWeb.raw.post(`/api/live-events/${id}/join`).set('X-CSRF-Token', memberWeb.csrf);
    expect(join.body).toMatchObject({ role: 'listener', url: 'wss://example.livekit.cloud' });
    const open = await memberWeb.raw.post(`/api/live-events/${id}/hand`).set('X-CSRF-Token', memberWeb.csrf);
    expect(open.status).toBe(409);
    expect(open.body.code).toBe('ALL_OPEN');
    expect((await memberWeb.raw.post(`/api/live-events/${id}/open-mics`).set('X-CSRF-Token', memberWeb.csrf).send({ open: false })).status).toBe(403);
    await hostWeb.raw.post(`/api/live-events/${id}/open-mics`).set('X-CSRF-Token', hostWeb.csrf).send({ open: false });
    expect((await memberWeb.raw.post(`/api/live-events/${id}/hand`).set('X-CSRF-Token', memberWeb.csrf)).status).toBe(201);
    expect((await memberWeb.raw.post(`/api/live-events/${id}/door`).set('X-CSRF-Token', memberWeb.csrf).send({ open: false })).status).toBe(403);
    expect((await hostWeb.raw.post(`/api/live-events/${id}/next`).set('X-CSRF-Token', hostWeb.csrf)).status).toBe(200);
    expect((await memberWeb.raw.post(`/api/live-events/${id}/start-turn`).set('X-CSRF-Token', memberWeb.csrf)).status).toBe(200);
    const state = await memberWeb.raw.get(`/api/live-events/${id}/state`);
    expect(state.body.speaking.personId).toBe(m.id);
    expect(state.body.me.isHost).toBe(false);
    expect((await memberWeb.raw.post(`/api/live-events/${id}/hand`)).status).toBe(403); // no CSRF token
    expect((await request(app).get(`/api/live-events/${id}/state`)).status).toBe(401);
  });
});


describe('the sound service of an event', () => {
  it('uses the set default, lets the host pick another one that is set up, and keeps it for the whole event', async () => {
    vi.stubEnv('LIVE_PROVIDER', 'agora');
    expect(providerChoices().find((c) => c.isDefault)!.id).toBe('agora');
    const ev = await start();
    expect(ev.provider).toBe('agora');
    expect((await eventState(ev.id, host.id)).event.provider).toBe('agora');
    expect(await joinPass(ev.id, host.id)).toMatchObject({ provider: 'agora' });
    await endEvent(ev.id, host.id);
    const other = await startEvent({ hostPersonId: host.id, communityId: groupId, title: 'x', provider: 'daily', notify: false });
    expect(other.provider).toBe('daily');
    vi.unstubAllEnvs();
  });

  it('refuses a service that is not set up, and a default that is not set up falls back to one that is', async () => {
    const ready: LiveDriver = { ...fakeDriver, configured: () => false };
    setLiveDriverForTests(ready);
    await expectError(startEvent({ hostPersonId: host.id, communityId: groupId, title: 'x', provider: 'agora', notify: false }), 400, 'PROVIDER_NOT_READY');
    expect(providerChoices().every((c) => !c.configured)).toBe(true);
    setLiveDriverForTests(fakeDriver);
    vi.stubEnv('LIVE_PROVIDER', 'nonsense');
    expect(providerChoices().find((c) => c.isDefault)!.id).toBe('livekit');
    vi.unstubAllEnvs();
  });

  it('the host asks which services are set up, over the web', async () => {
    const email = `le-prov-${Date.now()}@example.com`;
    await prisma.memberAccount.create({ data: { personId: host.id, email, passwordHash: await bcrypt.hash('GoodPass123!', 4) } });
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
    const res = await raw.get('/api/live-events/providers');
    expect(res.status).toBe(200);
    expect(res.body.providers.map((p: { id: string }) => p.id)).toEqual(['livekit', 'agora', 'daily']);
    const started = await raw.post('/api/live-events').set('X-CSRF-Token', csrf).send({ communityId: groupId, title: 'T', provider: 'daily' });
    expect(started.status).toBe(201);
    expect((await prisma.liveEvent.findUniqueOrThrow({ where: { id: started.body.id } })).provider).toBe('daily');
    expect((await raw.post('/api/live-events').set('X-CSRF-Token', csrf).send({ communityId: groupId, provider: 'zoom' })).status).toBe(400);
  });
});

describe('listeners of an event on a service that cannot name them (Agora, Daily)', () => {
  it('the host sees who sent the heartbeat; a person outside the group cannot', async () => {
    vi.stubEnv('LIVE_PROVIDER', 'agora');
    const ev = await start();
    const a = await person('A', { groupId });
    const outsider = await person('Outsider');
    await heartbeat(ev.id, a.id);
    await expect(heartbeat(ev.id, outsider.id)).rejects.toMatchObject({ status: 403 });
    const forHost = await eventState(ev.id, host.id);
    expect(forHost.listening).toBe(1);
    expect(forHost.listeners?.map((l) => l.personId)).toEqual([a.id]);
    expect((await eventState(ev.id, a.id)).listening).toBe(1);
    vi.unstubAllEnvs();
  });
});
