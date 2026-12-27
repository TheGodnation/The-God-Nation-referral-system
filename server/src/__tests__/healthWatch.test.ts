import { describe, it, expect, vi, beforeEach } from 'vitest';

const sent: { count: number; title: string; body: string; tag?: string }[] = [];
vi.mock('../lib/push', async (importActual) => {
  const actual = await importActual<typeof import('../lib/push')>();
  return {
    ...actual,
    pushToSubscriptions: vi.fn(async (subs: unknown[], payload: { title: string; body: string; tag?: string }) => {
      sent.push({ count: subs.length, title: payload.title, body: payload.body, tag: payload.tag });
      return { devices: subs.length, sent: subs.length, expired: 0, failed: 0 };
    }),
  };
});

import { prisma } from '../lib/prisma';
import { createAdmin } from './helpers';
import { scrub, recordServerError, recordBoot, healthWatchTick, buildDailyNote, cameroonParts, resetHealthWatchForTests, SPIKE_ERRORS, DB_DOWN_TICKS } from '../lib/healthWatch';
import { noteAppCrash, noteArrival, noteLiveConnections, notePush, takeCounts } from '../lib/healthCounters';

// The server watching itself: phone alerts and the morning note go to the National Coordinator only.
const HOUR = 60 * 60 * 1000;
const ok = async () => {};
const down = async () => {
  throw new Error('db down');
};
// 20 Dec 2026, 09:00 Cameroon (08:00 UTC): after the 7:00 note time.
const MORNING = Date.UTC(2026, 11, 20, 8, 0, 0);

async function addAdminPhone() {
  const admin = await createAdmin('health-admin@test.local');
  await prisma.pushSubscription.create({ data: { userId: admin.id, endpoint: `https://push.example/${admin.id}`, p256dh: 'p', auth: 'a' } });
  return admin;
}
async function addErrors(n: number, at: number, key = 'POST /:id/messages') {
  await prisma.healthEvent.createMany({ data: Array.from({ length: n }, () => ({ kind: 'error', key, detail: 'Error boom', createdAt: new Date(at - 60_000) })) });
}
const tick = (now: number, checkDb = ok) => healthWatchTick({ checkDb, now: () => now });

beforeEach(async () => {
  sent.length = 0;
  resetHealthWatchForTests();
  takeCounts();
  delete process.env.RENDER_GIT_COMMIT;
  await prisma.healthEvent.deleteMany();
  await prisma.pushSubscription.deleteMany();
  await prisma.user.deleteMany({ where: { email: 'health-admin@test.local' } });
});

describe('what is kept about an error', () => {
  it('removes e-mail addresses, phone numbers, links and long codes', () => {
    const text = scrub('Failed for jane.doe@example.com +237 677 12 34 56 at https://x.org/a?token=abc with token aaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(text).not.toMatch(/jane|example\.com|677|https|aaaaaaaa/);
    expect(text).toContain('[email]');
    expect(text).toContain('[number]');
    expect(text).toContain('[link]');
    expect(text).toContain('[code]');
  });

  it('a server error is noted with its kind only', async () => {
    recordServerError('POST /:id/messages', new Error('Unique failed for a@b.com'));
    await new Promise((r) => setTimeout(r, 100));
    const rows = await prisma.healthEvent.findMany({ where: { kind: 'error' } });
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe('POST /:id/messages');
    expect(rows[0].detail).toContain('[email]');
    expect(rows[0].detail).not.toContain('a@b.com');
  });
});

describe('instant alerts (only to the National Coordinator)', () => {
  it('a pile of server errors sends one alert, and not another within the hour', async () => {
    await addAdminPhone();
    await addErrors(SPIKE_ERRORS, MORNING);
    await tick(MORNING);
    const alerts = sent.filter((s) => s.tag === 'health-errors');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].count).toBe(1);
    expect(alerts[0].body).toContain(`${SPIKE_ERRORS} errors`);
    expect(alerts[0].body).toContain('POST /:id/messages');
    await tick(MORNING + 5 * 60_000);
    expect(sent.filter((s) => s.tag === 'health-errors')).toHaveLength(1);
    // After the hour, still a problem: told again.
    await addErrors(SPIKE_ERRORS, MORNING + HOUR + 10 * 60_000);
    await tick(MORNING + HOUR + 10 * 60_000);
    expect(sent.filter((s) => s.tag === 'health-errors')).toHaveLength(2);
  });

  it('a few errors do not send an alert', async () => {
    await addAdminPhone();
    await addErrors(SPIKE_ERRORS - 1, MORNING);
    await tick(MORNING);
    expect(sent.filter((s) => s.tag === 'health-errors')).toHaveLength(0);
  });

  it('old errors are not counted', async () => {
    await addAdminPhone();
    await addErrors(SPIKE_ERRORS + 5, MORNING - 30 * 60_000);
    await tick(MORNING);
    expect(sent.filter((s) => s.tag === 'health-errors')).toHaveLength(0);
  });

  it('the database being down for 3 minutes sends one alert, using the phones read earlier', async () => {
    await addAdminPhone();
    await tick(MORNING); // reads the phones while the database still works (and sends the morning note)
    sent.length = 0;
    for (let i = 1; i < DB_DOWN_TICKS; i++) await tick(MORNING + i * 60_000, down);
    expect(sent).toHaveLength(0);
    await tick(MORNING + DB_DOWN_TICKS * 60_000, down);
    expect(sent).toHaveLength(1);
    expect(sent[0].tag).toBe('health-db');
    expect(sent[0].count).toBe(1);
    await tick(MORNING + (DB_DOWN_TICKS + 1) * 60_000, down);
    expect(sent).toHaveLength(1);
  });

  it('one failed minute is forgotten when the database answers again', async () => {
    await addAdminPhone();
    await tick(MORNING);
    sent.length = 0;
    await tick(MORNING + 60_000, down);
    await tick(MORNING + 2 * 60_000);
    await tick(MORNING + 3 * 60_000, down);
    await tick(MORNING + 4 * 60_000, down);
    expect(sent.filter((s) => s.tag === 'health-db')).toHaveLength(0);
  });

  it('a start on the same version is a restart by itself and is reported; a new version is a deploy and is not', async () => {
    await addAdminPhone();
    process.env.RENDER_GIT_COMMIT = 'abc123';
    await prisma.healthEvent.create({ data: { kind: 'boot', detail: 'abc123', createdAt: new Date(MORNING - 3 * HOUR) } });
    await recordBoot();
    await tick(MORNING);
    expect(sent.filter((s) => s.tag === 'health-restart')).toHaveLength(1);

    sent.length = 0;
    resetHealthWatchForTests();
    process.env.RENDER_GIT_COMMIT = 'def456';
    await recordBoot();
    await tick(MORNING + 2 * HOUR);
    expect(sent.filter((s) => s.tag === 'health-restart')).toHaveLength(0);
  });
});

describe('the morning note', () => {
  it('is Cameroon time: 6:59 nothing, 7:00 the note, once a day', async () => {
    await addAdminPhone();
    const before = Date.UTC(2026, 11, 20, 5, 59, 0); // 06:59 Cameroon
    await tick(before);
    expect(sent.filter((s) => s.tag === 'health-note')).toHaveLength(0);
    const seven = Date.UTC(2026, 11, 20, 6, 0, 0); // 07:00 Cameroon
    await tick(seven);
    await tick(seven + 60_000);
    await tick(seven + 5 * HOUR);
    expect(sent.filter((s) => s.tag === 'health-note')).toHaveLength(1);
    // The next day it comes again.
    await tick(seven + 24 * HOUR);
    expect(sent.filter((s) => s.tag === 'health-note')).toHaveLength(2);
    expect(cameroonParts(seven)).toEqual({ date: '2026-12-20', hour: 7 });
  });

  it('says how the server and the community did in the last 24 hours', async () => {
    const person = await prisma.person.create({ data: { name: 'Health Test Member', whatsappNumber: '+23760000001', lastSeenAt: new Date(MORNING - HOUR) } });
    await prisma.healthEvent.createMany({
      data: [
        { kind: 'error', key: 'GET /:id', detail: 'x', createdAt: new Date(MORNING - 2 * HOUR) },
        { kind: 'boot', detail: 'v1', createdAt: new Date(MORNING - 5 * HOUR) },
        { kind: 'boot', detail: 'v2', createdAt: new Date(MORNING - 3 * HOUR) },
        { kind: 'hour', detail: JSON.stringify({ pushSent: 100, pushFailed: 4, livePeak: 50 }), createdAt: new Date(MORNING - 4 * HOUR) },
      ],
    });
    notePush(20, 1);
    noteLiveConnections(70);
    const note = await buildDailyNote(MORNING);
    expect(note.title).toBe('Health note, 2026-12-20');
    expect(note.body).toContain('Server fine, a few errors');
    expect(note.body).toContain('Restarts: 2 (2 versions)');
    expect(note.body).toContain('Errors: 1 (most: GET /:id)');
    expect(note.body).toMatch(/Members active: [1-9]/);
    expect(note.body).toContain('Notifications sent: 120 (about 120.0 per active member), failed: 5');
    expect(note.body).toContain('Most phones on the live line at once: 70');
    expect(note.body).toMatch(/Database reply: \d+ ms/);
    await prisma.person.delete({ where: { id: person.id } });
  });

  it('says how fast messages reached open phones, and how often the phone app stopped; nothing when nothing was measured', async () => {
    const quiet = await buildDailyNote(MORNING);
    expect(quiet.body).not.toMatch(/reached open phones|phone app stopped/);
    for (const ms of [200, 400, 900, 4000]) noteArrival(ms);
    await prisma.healthEvent.create({ data: { kind: 'hour', detail: JSON.stringify({ appCrashes: 1, arrivals: [15, 0, 0, 0, 0, 0, 1] }), createdAt: new Date(MORNING - HOUR) } });
    noteAppCrash();
    const note = await buildDailyNote(MORNING);
    expect(note.body).toContain('Messages reached open phones within 1 second: 90 %, within 5 seconds: 95 % (20 measured).');
    expect(note.body).toContain('The phone app stopped with an error: 2 times.');
  });

  it('adds a line about people who started joining and did not finish, only when there are some', async () => {
    const stuck = await prisma.person.create({ data: { name: 'Stuck Joiner', whatsappNumber: '+23760000077' } });
    const account = await prisma.memberAccount.create({ data: { personId: stuck.id, email: 'stuck-joiner@example.com' } });
    const note = await buildDailyNote(MORNING);
    expect(note.body).toMatch(/Started joining but not finished: [1-9]\d* \(\d+ for over a day\)\. See Admin, People, Unfinished joining\./);
    await prisma.memberAccount.delete({ where: { id: account.id } });
    await prisma.person.delete({ where: { id: stuck.id } });
  });
});
