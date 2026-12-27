import { prisma } from './prisma';
import { pushToSubscriptions, type SubscriptionRow } from './push';
import { liveLineStats } from './liveLine';
import { ARRIVAL_STEPS_MS, peekCounts, noteLiveConnections, takeCounts, type HealthCounts } from './healthCounters';
import { unfinishedJoinCounts } from './coordinatorDesk';

// The server watching itself, for the National Coordinator only (nobody else ever receives these):
//  - an instant phone alert when something is wrong: server errors suddenly pile up, the database cannot be reached,
//    or the server restarted by itself (a restart on the same version, which is a crash and not a deploy);
//  - a short health note on the phone every morning at 7:00 (Cameroon time).
// An alert is sent at most once an hour for the same problem. It uses the phones read a moment earlier, so it still goes
// out when the database is the thing that is down. Everything here is best-effort and never throws into the server.

export const SPIKE_ERRORS = 15; // this many server errors within SPIKE_WINDOW_MIN minutes is a spike
export const SPIKE_WINDOW_MIN = 10;
export const ALERT_COOLDOWN_MIN = 60;
export const DB_DOWN_TICKS = 3; // minutes in a row the database could not be reached
export const NOTE_HOUR_CAMEROON = 7;
const ERRORS_PER_HOUR_CAP = 200; // a storm of errors is counted and written, but never fills the database
const CAMEROON_OFFSET_MS = 60 * 60 * 1000; // UTC+1, no daylight saving
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/** Text that is safe to keep: no e-mail addresses, phone numbers, long codes or web addresses with details. */
export function scrub(text: string, max = 160): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/https?:\/\/\S+/g, '[link]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, '[number]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[code]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

let errorsThisHour = 0;
let errorHourStart = Date.now();

/** Notes one server error (where it happened and what kind). Fire-and-forget; never throws. */
export function recordServerError(where: string, err?: unknown): void {
  try {
    const now = Date.now();
    if (now - errorHourStart >= HOUR) {
      errorHourStart = now;
      errorsThisHour = 0;
    }
    if (errorsThisHour >= ERRORS_PER_HOUR_CAP) return;
    errorsThisHour += 1;
    const name = err instanceof Error ? err.name : typeof err === 'string' ? 'Error' : '';
    const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
    void prisma.healthEvent
      .create({ data: { kind: 'error', key: scrub(where, 80), detail: scrub(`${name} ${message}`) || null } })
      .catch(() => {});
  } catch {
    /* never throws */
  }
}

/** The version running now (Render sets this on every deploy). */
const currentVersion = () => process.env.RENDER_GIT_COMMIT || 'unknown';

let unexpectedRestart = false;

/** Called once when the server starts. A start on the same version as the last start was not a deploy: it was a crash or the host restarting it. */
export async function recordBoot(): Promise<void> {
  try {
    const last = await prisma.healthEvent.findFirst({ where: { kind: 'boot' }, orderBy: { createdAt: 'desc' } });
    const version = currentVersion();
    unexpectedRestart = Boolean(last && version !== 'unknown' && last.detail === version);
    await prisma.healthEvent.create({ data: { kind: 'boot', detail: version } });
  } catch {
    /* ignore */
  }
}

/** Writes this hour's counters (and keeps old rows from piling up). Also called when the server is told to stop. */
export async function flushHour(): Promise<void> {
  try {
    const c = takeCounts();
    await prisma.healthEvent.create({ data: { kind: 'hour', detail: JSON.stringify(c) } });
    await prisma.healthEvent.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 14 * 24 * HOUR) } } });
  } catch {
    /* ignore */
  }
}

// --- who gets the alerts ----------------------------------------------------------------------------------------

let adminSubs: SubscriptionRow[] = [];
let adminSubsAt = 0;

/** The National Coordinator's phones. Read again every 10 minutes; kept so an alert can still go out when the database is down. */
async function refreshAdminSubs(now: number): Promise<void> {
  if (now - adminSubsAt < 10 * MIN && adminSubs.length > 0) return;
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', active: true }, select: { id: true, personId: true } });
  const personIds = admins.map((a) => a.personId).filter((id): id is string => Boolean(id));
  const userIds = admins.map((a) => a.id);
  const rows = await prisma.pushSubscription.findMany({
    where: { OR: [{ personId: { in: personIds } }, { userId: { in: userIds } }] },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  adminSubs = rows;
  adminSubsAt = now;
}

async function sendToAdmins(title: string, body: string, tag: string): Promise<number> {
  const r = await pushToSubscriptions(adminSubs, { title, body, url: '/member/me', tag, urgent: true });
  return r.sent;
}

// --- alerts -----------------------------------------------------------------------------------------------------

const lastAlertAt = new Map<string, number>(); // also kept in memory, for when the database is the problem

async function alertDue(key: string, now: number): Promise<boolean> {
  if (now - (lastAlertAt.get(key) ?? 0) < ALERT_COOLDOWN_MIN * MIN) return false;
  try {
    const recent = await prisma.healthEvent.findFirst({ where: { kind: 'alert', key, createdAt: { gt: new Date(now - ALERT_COOLDOWN_MIN * MIN) } } });
    if (recent) {
      lastAlertAt.set(key, recent.createdAt.getTime());
      return false;
    }
  } catch {
    /* the database may be the problem: the in-memory check above is enough */
  }
  return true;
}

async function sendAlert(key: string, title: string, body: string, now: number): Promise<boolean> {
  if (!(await alertDue(key, now))) return false;
  lastAlertAt.set(key, now);
  const sent = await sendToAdmins(title, body, `health-${key}`);
  await prisma.healthEvent.create({ data: { kind: 'alert', key, detail: `sent to ${sent}`, createdAt: new Date(now) } }).catch(() => {});
  return true;
}

let dbFailures = 0;

export interface WatchDeps {
  checkDb: () => Promise<void>;
  now: () => number;
}
const realDeps: WatchDeps = { checkDb: async () => void (await prisma.$queryRaw`SELECT 1`), now: () => Date.now() };

/** Cameroon calendar date (YYYY-MM-DD) and hour for a moment. */
export function cameroonParts(ms: number): { date: string; hour: number } {
  const d = new Date(ms + CAMEROON_OFFSET_MS);
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}

let lastFlushedHour = Math.floor(Date.now() / HOUR);

/** Runs every minute. Never throws. */
export async function healthWatchTick(deps: WatchDeps = realDeps): Promise<void> {
  const now = deps.now();
  try {
    noteLiveConnections(liveLineStats().connections);
    try {
      await deps.checkDb();
      dbFailures = 0;
    } catch {
      dbFailures += 1;
      if (dbFailures >= DB_DOWN_TICKS) {
        await sendAlert('db', 'Database not reachable', `The server could not reach the database for ${dbFailures} minutes. Members may not be able to load or send anything.`, now);
      }
      return; // nothing else can be read while the database is down
    }
    await refreshAdminSubs(now);

    if (unexpectedRestart) {
      unexpectedRestart = false;
      await sendAlert('restart', 'Server restarted by itself', 'The server started again on the same version (not a new update). That happens after a crash or running out of memory, and also after a settings change on the host.', now);
    }

    const errors = await prisma.healthEvent.count({ where: { kind: 'error', createdAt: { gt: new Date(now - SPIKE_WINDOW_MIN * MIN) } } });
    if (errors >= SPIKE_ERRORS) {
      const top = await topError(new Date(now - SPIKE_WINDOW_MIN * MIN));
      await sendAlert('errors', 'Many server errors', `${errors} errors in the last ${SPIKE_WINDOW_MIN} minutes${top ? `, mostly ${top}` : ''}.`, now);
    }

    const hourNow = Math.floor(now / HOUR);
    if (hourNow !== lastFlushedHour) {
      lastFlushedHour = hourNow;
      await flushHour();
    }

    const { date, hour } = cameroonParts(now);
    if (hour >= NOTE_HOUR_CAMEROON) {
      const done = await prisma.healthEvent.findFirst({ where: { kind: 'note', key: date } });
      if (!done) {
        // Written first, so a slow send is never repeated by the next minute.
        await prisma.healthEvent.create({ data: { kind: 'note', key: date, createdAt: new Date(now) } });
        await sendDailyNote(now);
      }
    }
  } catch (err) {
    console.error('[health] watch tick failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

async function topError(since: Date): Promise<string | null> {
  const rows = await prisma.healthEvent.groupBy({ by: ['key'], where: { kind: 'error', createdAt: { gt: since } }, _count: { _all: true }, orderBy: { _count: { key: 'desc' } }, take: 1 });
  return rows[0]?.key ?? null;
}

// --- the morning note -------------------------------------------------------------------------------------------

const n = (x: number) => x.toLocaleString('en-US');

/** "Messages reached open phones within 1 second: 94 %, within 5 seconds: 99 % (1,240 measured)."; empty when nothing was measured. */
export function arrivalLine(arrivals: number[]): string {
  const total = arrivals.reduce((a, b) => a + b, 0);
  if (total === 0) return '';
  const within = (ms: number) => Math.floor((100 * arrivals.reduce((a, b, i) => a + ((ARRIVAL_STEPS_MS[i] ?? Infinity) <= ms ? b : 0), 0)) / total);
  return `Messages reached open phones within 1 second: ${within(1000)} %, within 5 seconds: ${within(5000)} % (${n(total)} measured).`;
}

export async function buildDailyNote(now: number): Promise<{ title: string; body: string }> {
  const since = new Date(now - 24 * HOUR);
  const started = Date.now();
  await prisma.$queryRaw`SELECT 1`;
  const dbMs = Date.now() - started;
  const [errors, top, boots, active, joined, groupMessages, privateMessages, hours] = await Promise.all([
    prisma.healthEvent.count({ where: { kind: 'error', createdAt: { gt: since } } }),
    topError(since),
    prisma.healthEvent.findMany({ where: { kind: 'boot', createdAt: { gt: since } }, select: { detail: true } }),
    prisma.person.count({ where: { erasedAt: null, lastSeenAt: { gt: since } } }),
    prisma.person.count({ where: { erasedAt: null, createdAt: { gt: since } } }),
    prisma.message.count({ where: { createdAt: { gt: since } } }),
    prisma.privateMessage.count({ where: { createdAt: { gt: since } } }),
    prisma.healthEvent.findMany({ where: { kind: 'hour', createdAt: { gt: since } }, select: { detail: true } }),
  ]);
  let pushSent = 0;
  let pushFailed = 0;
  let livePeak = 0;
  let appCrashes = 0;
  const arrivals = new Array<number>(ARRIVAL_STEPS_MS.length + 1).fill(0);
  const add = (c: Partial<HealthCounts>) => {
    appCrashes += c.appCrashes ?? 0;
    (c.arrivals ?? []).forEach((k, i) => {
      if (i < arrivals.length) arrivals[i] += k;
    });
    pushSent += c.pushSent ?? 0;
    pushFailed += c.pushFailed ?? 0;
    livePeak = Math.max(livePeak, c.livePeak ?? 0);
  };
  for (const h of hours) {
    try {
      add(JSON.parse(h.detail ?? '{}'));
    } catch {
      /* skip */
    }
  }
  add(peekCounts());
  const versions = new Set(boots.map((b) => b.detail));
  const restarts = boots.length;
  const status = errors === 0 ? 'Server healthy' : errors < SPIKE_ERRORS ? 'Server fine, a few errors' : 'Server had many errors';
  const unfinished = await unfinishedJoinCounts(now).catch(() => ({ total: 0, overDay: 0 }));
  const lines = [
    `${status}. Restarts: ${restarts} (${versions.size} version${versions.size === 1 ? '' : 's'}). Errors: ${n(errors)}${top ? ` (most: ${top})` : ''}.`,
    `Members active: ${n(active)}. New members: ${n(joined)}. Messages: ${n(groupMessages + privateMessages)}.`,
    `Notifications sent: ${n(pushSent)}${active > 0 ? ` (about ${(pushSent / active).toFixed(1)} per active member)` : ''}, failed: ${n(pushFailed)}. Most phones on the live line at once: ${n(livePeak)}. Database reply: ${dbMs} ms.`,
    ...(arrivalLine(arrivals) ? [arrivalLine(arrivals)] : []),
    ...(appCrashes > 0 ? [`The phone app stopped with an error: ${n(appCrashes)} time${appCrashes === 1 ? '' : 's'}.`] : []),
    ...(unfinished.total > 0 ? [`Started joining but not finished: ${n(unfinished.total)} (${n(unfinished.overDay)} for over a day). See Admin, People, Unfinished joining.`] : []),
  ];
  const { date } = cameroonParts(now);
  return { title: `Health note, ${date}`, body: lines.join('\n') };
}

async function sendDailyNote(now: number): Promise<void> {
  await refreshAdminSubs(now);
  const note = await buildDailyNote(now);
  await sendToAdmins(note.title, note.body, 'health-note');
}

/** Starts the minute watch and the hourly counters. Never throws. */
export function startHealthWatch(): void {
  void recordBoot();
  setTimeout(() => void healthWatchTick(), 45_000).unref();
  setInterval(() => void healthWatchTick(), MIN).unref();
  // When the host tells the server to stop (a new version is being put live), the counters of the hour so far are kept.
  // Then it stops as it always did (adding a listener for this signal means the server must end itself).
  process.once('SIGTERM', () => {
    const stop = setTimeout(() => process.exit(0), 4000);
    void flushHour().finally(() => {
      clearTimeout(stop);
      process.exit(0);
    });
  });
}

/** For tests: forget what was remembered in memory. */
export function resetHealthWatchForTests(): void {
  errorsThisHour = 0;
  errorHourStart = Date.now();
  unexpectedRestart = false;
  adminSubs = [];
  adminSubsAt = 0;
  lastAlertAt.clear();
  dbFailures = 0;
  lastFlushedHour = Math.floor(Date.now() / HOUR);
}
