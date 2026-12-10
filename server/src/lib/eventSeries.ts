import { prisma } from './prisma';

// Repeating events ("every day" / "every week"). Each date is an ordinary AssemblyEvent tied to its series, made ahead of
// time: 7 days ahead for every day, 4 weeks ahead for every week. A leader can change all the coming dates at once, or stop
// the series (the dates that have not started are cancelled).

const DAY = 24 * 60 * 60 * 1000;
export const SERIES_STEP_MS = { DAILY: DAY, WEEKLY: 7 * DAY } as const;
export const SERIES_AHEAD_MS = { DAILY: 7 * DAY, WEEKLY: 28 * DAY } as const;

/** Makes the coming dates of every running series (or of one), up to its horizon. Safe to repeat. Returns how many were made. */
export async function extendSeries(seriesId?: string, now = Date.now()): Promise<number> {
  const list = await prisma.eventSeries.findMany({ where: { stoppedAt: null, ...(seriesId ? { id: seriesId } : {}) } });
  let made = 0;
  for (const s of list) {
    const step = SERIES_STEP_MS[s.repeat];
    const until = now + SERIES_AHEAD_MS[s.repeat];
    let next = s.lastStartsAt.getTime() + step;
    // Dates missed while the server was asleep are not made afterwards.
    while (next + s.durationMs < now) next += step;
    const rows: { startsAt: Date; endsAt: Date }[] = [];
    let last = s.lastStartsAt.getTime();
    while (next <= until) {
      rows.push({ startsAt: new Date(next), endsAt: new Date(next + s.durationMs) });
      last = next;
      next += step;
    }
    if (rows.length === 0) continue;
    const res = await prisma.assemblyEvent.createMany({
      data: rows.map((r) => ({
        communityId: s.communityId,
        title: s.title,
        description: s.description,
        titleFr: s.titleFr,
        descriptionFr: s.descriptionFr,
        location: s.location,
        onlineUrl: s.onlineUrl,
        startsAt: r.startsAt,
        endsAt: r.endsAt,
        seriesId: s.id,
        createdByPersonId: s.createdByPersonId,
        gatheringKind: s.gatheringKind,
        openingMinutes: s.openingMinutes,
        closingMinutes: s.closingMinutes,
        sharingsOn: s.sharingsOn,
        topicsOn: s.topicsOn,
      })),
      skipDuplicates: true,
    });
    made += res.count;
    await prisma.eventSeries.update({ where: { id: s.id }, data: { lastStartsAt: new Date(last) } });
  }
  return made;
}

/** Stops a series: no new dates, and the dates that have not started yet are cancelled. */
export async function stopSeries(seriesId: string, now = new Date()): Promise<number> {
  await prisma.eventSeries.updateMany({ where: { id: seriesId, stoppedAt: null }, data: { stoppedAt: now } });
  const res = await prisma.assemblyEvent.updateMany({ where: { seriesId, cancelledAt: null, startsAt: { gt: now } }, data: { cancelledAt: now } });
  return res.count;
}

export interface SeriesChange {
  title?: string;
  description?: string | null;
  titleFr?: string | null;
  descriptionFr?: string | null;
  location?: string | null;
  onlineUrl?: string | null;
  /** The gathering card (meditation / prayer) on this date and the later ones, or none. */
  gatheringKind?: 'MEDITATION' | 'PRAYER' | null;
  openingMinutes?: number | null;
  closingMinutes?: number | null;
  sharingsOn?: boolean;
  topicsOn?: boolean;
  /** How far the start moves (ms); 0 when the time stays. */
  shiftMs: number;
  /** The new length of each date, when it changes. */
  durationMs?: number;
}

/** Changes this date and every later date of its series (and the dates still to be made). */
export async function changeSeriesFrom(seriesId: string, fromStartsAt: Date, change: SeriesChange): Promise<void> {
  const text = {
    ...(change.title !== undefined ? { title: change.title } : {}),
    ...(change.description !== undefined ? { description: change.description } : {}),
    ...(change.titleFr !== undefined ? { titleFr: change.titleFr } : {}),
    ...(change.descriptionFr !== undefined ? { descriptionFr: change.descriptionFr } : {}),
    ...(change.location !== undefined ? { location: change.location } : {}),
    ...(change.onlineUrl !== undefined ? { onlineUrl: change.onlineUrl } : {}),
    ...(change.gatheringKind !== undefined ? { gatheringKind: change.gatheringKind } : {}),
    ...(change.openingMinutes !== undefined ? { openingMinutes: change.openingMinutes } : {}),
    ...(change.closingMinutes !== undefined ? { closingMinutes: change.closingMinutes } : {}),
    ...(change.sharingsOn !== undefined ? { sharingsOn: change.sharingsOn } : {}),
    ...(change.topicsOn !== undefined ? { topicsOn: change.topicsOn } : {}),
  };
  const series = await prisma.eventSeries.findUnique({ where: { id: seriesId } });
  if (!series) return;
  await prisma.eventSeries.update({
    where: { id: seriesId },
    data: { ...text, ...(change.durationMs ? { durationMs: change.durationMs } : {}), lastStartsAt: new Date(series.lastStartsAt.getTime() + change.shiftMs) },
  });
  const rows = await prisma.assemblyEvent.findMany({
    where: { seriesId, startsAt: { gte: fromStartsAt } },
    // Moving later: the last date first, so no two dates of the series ever share a start on the way.
    orderBy: { startsAt: change.shiftMs > 0 ? 'desc' : 'asc' },
    select: { id: true, startsAt: true, endsAt: true },
  });
  for (const r of rows) {
    const startsAt = new Date(r.startsAt.getTime() + change.shiftMs);
    const length = change.durationMs ?? r.endsAt.getTime() - r.startsAt.getTime();
    const moved = change.shiftMs !== 0;
    await prisma.assemblyEvent.update({
      where: { id: r.id },
      data: {
        ...text,
        startsAt,
        endsAt: new Date(startsAt.getTime() + length),
        ...(moved ? { reminderSentAt: null, dayBeforeSentAt: null, morningSentAt: null, startedSentAt: null } : {}),
      },
    });
  }
}
