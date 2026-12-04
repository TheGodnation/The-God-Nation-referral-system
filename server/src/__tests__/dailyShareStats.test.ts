import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app';
import { prisma } from '../lib/prisma';
import { bootstrap } from './testUtils';
import { getOrCreateConversation } from '../lib/communityConversation';
import { loadShippedBooks, dailyRecordsOverview, dailyRecordDay } from '../lib/dailyReadings';

// What visitors do on a shared day's page (4 December 2026): opened, read to the end, tapped Join, shared, joined — counted once
// per visitor per day, by where they came from.
const app = createApp();
let n = 0;

async function visitor(name: string, events: [string, Record<string, string>?][], readingId: string) {
  const agent = request.agent(app);
  const { csrf, visitorId } = await bootstrap(agent as never);
  n += 1;
  const ip = `10.190.${Math.floor(n / 256) % 256}.${n % 256}`;
  for (const [kind, extra] of events) {
    const res = await agent.post(`/api/daily-share/${readingId}/event`).set('X-CSRF-Token', csrf).set('X-Forwarded-For', ip).send({ kind, ...(extra ?? {}) });
    expect(res.status, name).toBe(201);
  }
  return { agent, csrf, visitorId, ip };
}

beforeEach(async () => {
  await prisma.dailyShareEvent.deleteMany();
  await prisma.dailyReadingImage.deleteMany();
  await prisma.dailyReadingAttempt.deleteMany();
  await prisma.dailyReadingRead.deleteMany();
  await prisma.dailyReading.deleteMany();
  const hq = await prisma.community.create({ data: { name: `HQ share ${Date.now()}-${++n}` } });
  await prisma.settings.upsert({ where: { id: 'singleton' }, update: { headquartersCommunityId: hq.id }, create: { id: 'singleton', headquartersCommunityId: hq.id } as never });
  await getOrCreateConversation(hq.id);
});

describe('visitors on a shared day', () => {
  it('counts each visitor once per action, by where they came from, and who joined afterwards', async () => {
    await loadShippedBooks();
    const day = await prisma.dailyReading.findFirstOrThrow({ orderBy: { date: 'asc' } });
    await prisma.dailyReading.update({ where: { id: day.id }, data: { postedAt: new Date('2026-12-01T06:20:00Z'), postedVia: 'AUTO' } });

    // Ada came from the WhatsApp button, read to the end, tapped Join and joined. Repeats count once.
    const ada = await visitor('ada', [['OPENED', { utmSource: 'whatsapp' }], ['READ_END', { utmSource: 'whatsapp' }], ['READ_END', { utmSource: 'whatsapp' }], ['QUESTION_TAP', { utmSource: 'whatsapp' }], ['QUESTION_TAP', { utmSource: 'whatsapp' }], ['WHATSAPP_TAP', { utmSource: 'whatsapp' }], ['JOIN_TAP', { utmSource: 'whatsapp' }]], day.id);
    // Ben came from Facebook (click code), opened and left.
    await visitor('ben', [['OPENED', { fbclid: 'abc' }]], day.id);
    // Cy opened with no source (a copied link) and shared.
    await visitor('cy', [['OPENED'], ['SHARED']], day.id);
    await prisma.registration.create({ data: { visitorId: ada.visitorId, normalizedWhatsApp: '+237600000123', name: 'Ada New' } });

    const overview = await dailyRecordsOverview();
    expect(overview.days[0].visitors).toEqual({ opened: 3, readToEnd: 1, tappedQuestion: 1, tappedWhatsapp: 1, tappedJoin: 1, shared: 1, joined: 1 });
    const detail = await dailyRecordDay(day.id);
    const by = Object.fromEntries(detail!.visitors!.bySource.map((s) => [s.source, s.counts]));
    expect(by.whatsapp).toEqual({ opened: 1, readToEnd: 1, tappedQuestion: 1, tappedWhatsapp: 1, tappedJoin: 1, shared: 0, joined: 1 });
    expect(by.facebook).toMatchObject({ opened: 1, readToEnd: 0 });
    expect(by.direct).toMatchObject({ opened: 1, shared: 1 });
  });

  it('finds the day by its date too, and says so for a day that does not exist', async () => {
    await loadShippedBooks();
    const day = await prisma.dailyReading.findFirstOrThrow({ orderBy: { date: 'asc' } });
    const date = day.date.toISOString().slice(0, 10);
    await visitor('dee', [['OPENED', { utmSource: 'telegram' }]], date);
    expect(await prisma.dailyShareEvent.count({ where: { readingId: day.id } })).toBe(1);
    const agent = request.agent(app);
    const { csrf } = await bootstrap(agent as never);
    const res = await agent.post('/api/daily-share/2099-01-01/event').set('X-CSRF-Token', csrf).send({ kind: 'OPENED' });
    expect(res.status).toBe(404);
    const bad = await agent.post(`/api/daily-share/${day.id}/event`).set('X-CSRF-Token', csrf).send({ kind: 'NOPE' });
    expect(bad.status).toBe(400);
  });
});
