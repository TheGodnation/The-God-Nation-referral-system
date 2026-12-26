import { prisma } from './prisma';
import { getHeadquartersCommunityId } from './tree';
import { recordAudit } from './audit';
import { stopSeries } from './eventSeries';

// The Headquarters had two programmes every Saturday at 8 pm: the first one was renamed for the evening of 12 December 2026, and a
// start-up routine that looked for the old name added a second one (that routine is gone). The founder's decision of 26 December 2026:
// the one still carrying the 12 December topic stops repeating; "Group prayer and intercession" stays.
export const OLD_SERIES = { id: 'ca8d6394-3b84-45df-b235-3e1b65e41448', title: 'The Faith That Moves Mountains', keep: 'Group prayer and intercession' } as const;

/** Stops the old series, once, and only while the one to keep is running. Returns how many coming dates were cancelled. Never throws. */
export async function stopDoubleSaturdayProgramme(now = new Date()): Promise<number> {
  try {
    const hq = await getHeadquartersCommunityId();
    if (!hq) return 0;
    const running = await prisma.eventSeries.findMany({
      where: { communityId: hq, stoppedAt: null },
      select: { id: true, title: true, repeat: true, events: { where: { startsAt: { gt: now } }, orderBy: { startsAt: 'asc' }, take: 2, select: { title: true, startsAt: true, cancelledAt: true } } },
    });
    // Which repeating programmes Headquarters has (titles and dates only), to see in the logs that none is doubled.
    for (const s of running) console.log(`[events] Headquarters repeats: ${JSON.stringify(s)}`);
    const old = running.find((s) => s.id === OLD_SERIES.id && (s.title === OLD_SERIES.title || s.events.some((e) => e.title === OLD_SERIES.title)));
    const kept = running.some((s) => s.id !== OLD_SERIES.id && s.title === OLD_SERIES.keep);
    if (!old || !kept) return 0;
    const cancelled = await stopSeries(old.id, now);
    await recordAudit({ action: 'EVENT_SERIES_STOPPED', targetType: 'EventSeries', targetId: old.id, metadata: { cancelled, by: 'double-saturday-programme' } }).catch(() => {});
    console.log(`[events] double Saturday programme stopped: ${cancelled} coming dates cancelled`);
    return cancelled;
  } catch (err) {
    console.error('[events] could not stop the double Saturday programme', { error: err instanceof Error ? err.message : String(err) });
    return 0;
  }
}
