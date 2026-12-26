import { describe, it, expect } from 'vitest';
import { prisma } from '../lib/prisma';
import { OLD_SERIES, stopDoubleSaturdayProgramme } from '../lib/doubleProgramme';
import { extendSeries } from '../lib/eventSeries';

const now = new Date('2026-12-26T20:30:00Z');
const WEEK = 7 * 24 * 3600_000;
const SAT = Date.UTC(2026, 11, 12, 19, 0);

async function hq() {
  const c = await prisma.community.create({ data: { name: 'HQ double' } });
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', headquartersCommunityId: c.id }, update: { headquartersCommunityId: c.id } });
  return c.id;
}
async function series(communityId: string, title: string, id?: string) {
  const s = await prisma.eventSeries.create({ data: { ...(id ? { id } : {}), communityId, repeat: 'WEEKLY', title, durationMs: 3600_000, lastStartsAt: new Date(SAT + 3 * WEEK) } });
  for (let i = 0; i < 4; i++) await prisma.assemblyEvent.create({ data: { communityId, seriesId: s.id, title, startsAt: new Date(SAT + i * WEEK), endsAt: new Date(SAT + i * WEEK + 3600_000) } });
  return s.id;
}
const on = (seriesId: string) => prisma.assemblyEvent.count({ where: { seriesId, cancelledAt: null, startsAt: { gt: now } } });

describe('the double Saturday programme of Headquarters', () => {
  it('stops the old one for good, keeps the other, and leaves the evenings already held', async () => {
    const c = await hq();
    const old = await series(c, OLD_SERIES.title, OLD_SERIES.id);
    const kept = await series(c, OLD_SERIES.keep);
    expect(await stopDoubleSaturdayProgramme(now)).toBe(1);
    expect(await stopDoubleSaturdayProgramme(now)).toBe(0);
    await extendSeries(undefined, now.getTime() + 3 * WEEK);
    expect(await on(old)).toBe(0);
    expect(await on(kept)).toBeGreaterThan(1);
    expect(await prisma.assemblyEvent.count({ where: { seriesId: old, cancelledAt: null, startsAt: { lt: now } } })).toBe(3);
  });

  it('never leaves Saturday empty: with no other programme running, nothing is stopped', async () => {
    const c = await hq();
    const old = await series(c, OLD_SERIES.title, OLD_SERIES.id);
    expect(await stopDoubleSaturdayProgramme(now)).toBe(0);
    expect(await on(old)).toBe(1);
  });
});
