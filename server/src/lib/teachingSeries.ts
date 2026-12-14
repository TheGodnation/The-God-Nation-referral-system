import type { Language, Prisma, TeachingSeries } from '@prisma/client';
import { prisma } from './prisma';
import { canSchedule, ScheduleError, postPlain, transcribeClip, translateScheduled, withClips, type Teaching } from './scheduledTeachings';
import { canTeachIn } from './groupTeachers';
import { isCentralAdminPerson } from './centralAdmin';
import { getHeadquartersCommunityId } from './tree';
import { generateStorageKey, isAllowedAttachmentMime, isStorageKeyForCommunity, maxBytesForMime } from './attachmentPolicy';
import { joinAudio } from './audioJoin';
import { copyObject, createDownloadUrl, deleteObject, headObject, isStorageConfigured } from './storage';

// A teaching in parts (asked by the central admin on 14 December 2026): English and French recordings of each part, made ahead,
// released one part after another. AUTOMATIC: from the start time, one part every few minutes (a part waits for both languages only if the author asked). MANUAL: the author sends each part with "Send next part". Posted in one group, chosen groups, or all groups: the
// recordings are copied into each group's storage. Nothing the members see says "scheduled" or "recorded".

const MIN = 60 * 1000;
const MAX_PARTS = 30;
const MAX_AHEAD_MS = 120 * 24 * 60 * MIN;
const EXT: Record<string, string> = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/aac': 'aac', 'audio/wav': 'wav' };
void EXT;

type SeriesWithParts = TeachingSeries & { parts: Teaching[] };
const withParts = { parts: { include: withClips, orderBy: { partNumber: 'asc' as const } } };

export interface SeriesPartView {
  id: string;
  partNumber: number;
  /** The languages recorded for this part. */
  languages: Language[];
  /** Something is recorded: the part can go out (with the one language, unless the author asked to wait for both). */
  ready: boolean;
  /** Recorded in English and in French. */
  complete: boolean;
  /** The author asked that it waits for both languages before it goes out by itself. */
  waitForBoth: boolean;
  released: boolean;
  clips: { language: Language; audioUrl: string | null }[];
}
export interface SeriesView {
  id: string;
  title: string;
  mode: 'AUTOMATIC' | 'MANUAL';
  startsAt: string | null;
  gapMinutes: number;
  allGroups: boolean;
  communityIds: string[];
  homeCommunityId: string;
  homeCommunityName: string;
  status: TeachingSeries['status'];
  releasedCount: number;
  parts: SeriesPartView[];
  /** The next part exists (so "Send next part" works). */
  hasNext: boolean;
  canChange: boolean;
}

async function viewOf(s: SeriesWithParts): Promise<SeriesView> {
  const home = await prisma.community.findUnique({ where: { id: s.homeCommunityId }, select: { name: true } });
  const link = async (storageKey: string, released: boolean) => (!released && isStorageConfigured() ? (await createDownloadUrl({ storageKey }).catch(() => null))?.url ?? null : null);
  const parts = await Promise.all(
    s.parts.map(async (p) => {
      const released = p.status === 'POSTED';
      return {
        id: p.id,
        partNumber: p.partNumber ?? 0,
        languages: p.clips.map((c) => c.language),
        ready: p.clips.length > 0,
        complete: new Set(p.clips.map((c) => c.language)).size === 2,
        waitForBoth: p.waitForBoth,
        released,
        clips: await Promise.all(p.clips.map(async (c) => ({ language: c.language, audioUrl: await link(c.storageKey, released) }))),
      };
    }),
  );
  return {
    id: s.id,
    title: s.title,
    mode: s.mode,
    startsAt: s.startsAt ? s.startsAt.toISOString() : null,
    gapMinutes: s.gapMinutes,
    allGroups: s.allGroups,
    communityIds: s.communityIds,
    homeCommunityId: s.homeCommunityId,
    homeCommunityName: home?.name ?? '',
    status: s.status,
    releasedCount: s.releasedCount,
    parts,
    hasNext: s.releasedCount < s.parts.length,
    canChange: s.status !== 'DONE',
  };
}

async function load(personId: string, id: string): Promise<SeriesWithParts> {
  if (!(await canSchedule(personId))) throw new ScheduleError('You cannot do this.', 403, 'FORBIDDEN');
  const s = await prisma.teachingSeries.findUnique({ where: { id }, include: withParts });
  if (!s || s.authorPersonId !== personId) throw new ScheduleError('Not found.', 404, 'NOT_FOUND');
  return s;
}
const fresh = (id: string) => prisma.teachingSeries.findUniqueOrThrow({ where: { id }, include: withParts });

export async function listSeries(personId: string): Promise<SeriesView[]> {
  if (!(await canSchedule(personId))) throw new ScheduleError('You cannot do this.', 403, 'FORBIDDEN');
  const rows = await prisma.teachingSeries.findMany({ where: { authorPersonId: personId }, include: withParts, orderBy: { createdAt: 'desc' }, take: 50 });
  return Promise.all(rows.map(viewOf));
}

export async function getSeries(personId: string, id: string): Promise<SeriesView> {
  return viewOf(await load(personId, id));
}

export interface SeriesInput {
  title?: string;
  mode?: 'AUTOMATIC' | 'MANUAL';
  startsAt?: Date | null;
  gapMinutes?: number;
  allGroups?: boolean;
  communityIds?: string[];
}

function checkSettings(input: SeriesInput): void {
  if (input.title !== undefined && input.title.trim().length > 120) throw new ScheduleError('The topic can have up to 120 letters.', 400, 'BAD_TITLE');
  if (input.gapMinutes !== undefined && !(Number.isInteger(input.gapMinutes) && input.gapMinutes >= 1 && input.gapMinutes <= 180)) throw new ScheduleError('The gap is from 1 to 180 minutes.', 400, 'BAD_GAP');
}

async function cleanGroups(personId: string, ids: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const id of [...new Set(ids)]) if (await canTeachIn(personId, id)) out.push(id);
  return out;
}

/** The place the recordings are made for (and kept in): the Headquarters, else a group the author may teach in. */
async function pickHome(personId: string, chosen: string[]): Promise<string> {
  const hq = await getHeadquartersCommunityId();
  if (hq && (await canTeachIn(personId, hq))) return hq;
  const first = chosen[0];
  if (first) return first;
  const any = (await prisma.groupTeacher.findFirst({ where: { personId }, select: { communityId: true } }))?.communityId;
  if (any) return any;
  throw new ScheduleError('Choose a group first.', 400, 'NO_GROUP');
}

export async function createSeries(personId: string, input: SeriesInput): Promise<SeriesView> {
  if (!(await canSchedule(personId))) throw new ScheduleError('You cannot do this.', 403, 'FORBIDDEN');
  checkSettings(input);
  const allGroups = input.allGroups ?? true;
  const chosen = await cleanGroups(personId, input.communityIds ?? []);
  if (!allGroups && chosen.length === 0) throw new ScheduleError('Choose at least one group.', 400, 'NO_GROUP');
  const home = await pickHome(personId, chosen);
  const created = await prisma.teachingSeries.create({
    data: {
      authorPersonId: personId,
      title: (input.title ?? '').trim(),
      homeCommunityId: home,
      mode: input.mode ?? 'AUTOMATIC',
      startsAt: input.startsAt ?? null,
      gapMinutes: input.gapMinutes ?? 5,
      allGroups,
      communityIds: allGroups ? [] : chosen,
    },
    include: withParts,
  });
  return viewOf(created);
}

export async function updateSeries(personId: string, id: string, input: SeriesInput, now = new Date()): Promise<SeriesView> {
  const s = await load(personId, id);
  if (s.status === 'DONE') throw new ScheduleError('This teaching is finished.', 409, 'DONE');
  checkSettings(input);
  const data: Prisma.TeachingSeriesUpdateInput = {};
  if (input.title !== undefined) data.title = input.title.trim();
  if (input.mode !== undefined) data.mode = input.mode;
  if (input.gapMinutes !== undefined) data.gapMinutes = input.gapMinutes;
  if (input.startsAt !== undefined) {
    if (input.startsAt && s.releasedCount === 0 && input.startsAt.getTime() - now.getTime() > MAX_AHEAD_MS) throw new ScheduleError('Choose a time within the next four months.', 400, 'TOO_FAR');
    data.startsAt = input.startsAt;
  }
  if (input.allGroups !== undefined) data.allGroups = input.allGroups;
  if (input.communityIds !== undefined) data.communityIds = await cleanGroups(personId, input.communityIds);
  const allGroups = input.allGroups ?? s.allGroups;
  const ids = (data.communityIds as string[] | undefined) ?? s.communityIds;
  if (!allGroups && ids.length === 0) throw new ScheduleError('Choose at least one group.', 400, 'NO_GROUP');
  await prisma.teachingSeries.update({ where: { id }, data });
  return viewOf(await fresh(id));
}

export interface PartClipInput {
  language: Language;
  storageKey: string;
  mimeType: string;
  byteSize: number;
}

/** Adds a part (one recording, or English and French) to the end. The recordings are uploaded the usual way for the home group. */
export async function addPart(personId: string, id: string, clips: PartClipInput[], now = new Date()): Promise<SeriesView> {
  const s = await load(personId, id);
  if (s.parts.length >= MAX_PARTS) throw new ScheduleError(`A teaching has up to ${MAX_PARTS} parts.`, 409, 'TOO_MANY');
  const languages = new Set(clips.map((c) => c.language));
  if (clips.length > 2 || languages.size !== clips.length) throw new ScheduleError('Add one recording, or one in English and one in French.', 400, 'BAD_CLIPS');
  if (clips.length > 0 && !isStorageConfigured()) throw new ScheduleError('Recordings are not available right now.', 503, 'STORAGE_UNAVAILABLE');
  for (const c of clips) {
    if (!isStorageKeyForCommunity(c.storageKey, s.homeCommunityId)) throw new ScheduleError('Invalid recording reference.', 400, 'BAD_KEY');
    if (!c.mimeType.startsWith('audio/') || !isAllowedAttachmentMime(c.mimeType) || c.byteSize > (maxBytesForMime(c.mimeType) ?? 0)) throw new ScheduleError('That kind of recording is not supported.', 400, 'BAD_TYPE');
    const head = await headObject({ storageKey: c.storageKey });
    if (!head || head.contentLength !== c.byteSize) throw new ScheduleError('The recording upload could not be verified.', 400, 'NOT_UPLOADED');
  }
  const partNumber = (s.parts[s.parts.length - 1]?.partNumber ?? 0) + 1;
  const created = await prisma.scheduledTeaching.create({
    data: {
      communityId: s.homeCommunityId,
      authorPersonId: personId,
      postAt: now,
      seriesId: s.id,
      partNumber,
      clips: { create: clips.map((c, i) => ({ position: i, language: c.language, storageKey: c.storageKey, mimeType: c.mimeType, byteSize: c.byteSize })) },
    },
    include: withClips,
  });
  // Adding to a finished teaching opens it again (a continuation).
  if (s.status === 'DONE') await prisma.teachingSeries.update({ where: { id }, data: { status: 'RUNNING' } });
  for (const c of created.clips) void transcribeClip(c.id).catch(() => {});
  return viewOf(await fresh(id));
}

async function checkClip(homeId: string, clip: PartClipInput): Promise<void> {
  if (!isStorageKeyForCommunity(clip.storageKey, homeId)) throw new ScheduleError('Invalid recording reference.', 400, 'BAD_KEY');
  if (!clip.mimeType.startsWith('audio/') || !isAllowedAttachmentMime(clip.mimeType) || clip.byteSize > (maxBytesForMime(clip.mimeType) ?? 0)) throw new ScheduleError('That kind of recording is not supported.', 400, 'BAD_TYPE');
  const head = await headObject({ storageKey: clip.storageKey });
  if (!head || head.contentLength !== clip.byteSize) throw new ScheduleError('The recording upload could not be verified.', 400, 'NOT_UPLOADED');
}

async function openPart(personId: string, id: string, partId: string) {
  const s = await load(personId, id);
  const part = s.parts.find((p) => p.id === partId);
  if (!part) throw new ScheduleError('Not found.', 404, 'NOT_FOUND');
  if (part.status === 'POSTED') throw new ScheduleError('This part has already gone out.', 409, 'POSTED');
  return { s, part };
}

/** The words of that language are written again from the new recording. */
async function clipChanged(partId: string, language: Language, clipId: string | null) {
  await prisma.scheduledTeaching.update({ where: { id: partId }, data: { [language === 'fr' ? 'textFr' : 'textEn']: null, status: 'RECORDED' } });
  if (clipId) void transcribeClip(clipId).catch(() => {});
}

/** Replaces or adds the recording of one language of a part that has not gone out. */
export async function setPartClip(personId: string, id: string, partId: string, clip: PartClipInput): Promise<SeriesView> {
  const { s, part } = await openPart(personId, id, partId);
  await checkClip(s.homeCommunityId, clip);
  const old = part.clips.find((c) => c.language === clip.language);
  if (old) {
    await prisma.scheduledTeachingClip.delete({ where: { id: old.id } });
    await deleteObject({ storageKey: old.storageKey }).catch(() => {});
  }
  const position = await prisma.scheduledTeachingClip.count({ where: { teachingId: part.id } });
  const made = await prisma.scheduledTeachingClip.create({ data: { teachingId: part.id, position, language: clip.language, storageKey: clip.storageKey, mimeType: clip.mimeType, byteSize: clip.byteSize } });
  await clipChanged(part.id, clip.language, made.id);
  return viewOf(await fresh(id));
}

/** "Add more at the end": what was just recorded is joined to the end of the recording of that language (or becomes it, when there is none yet). */
export async function appendPartClip(personId: string, id: string, partId: string, clip: PartClipInput): Promise<SeriesView> {
  const { s, part } = await openPart(personId, id, partId);
  const old = part.clips.find((c) => c.language === clip.language);
  if (!old) return setPartClip(personId, id, partId, clip);
  await checkClip(s.homeCommunityId, clip);
  const destKey = generateStorageKey(s.homeCommunityId);
  let joined: { mimeType: string; byteSize: number };
  try {
    joined = await joinAudio(old.storageKey, clip.storageKey, destKey);
  } catch (err) {
    await deleteObject({ storageKey: destKey }).catch(() => {});
    console.error('[teaching-series] could not join recordings', { seriesId: id, error: err instanceof Error ? err.message : String(err) });
    throw new ScheduleError('The recording could not be joined. It is still saved as it was. Try again.', 502, 'JOIN_FAILED');
  }
  await prisma.scheduledTeachingClip.update({ where: { id: old.id }, data: { storageKey: destKey, mimeType: joined.mimeType, byteSize: joined.byteSize } });
  await deleteObject({ storageKey: old.storageKey }).catch(() => {});
  await deleteObject({ storageKey: clip.storageKey }).catch(() => {});
  await clipChanged(part.id, clip.language, old.id);
  return viewOf(await fresh(id));
}

/** Deletes the recording of one language of a part that has not gone out (the part stays, with that box empty). */
export async function deletePartClip(personId: string, id: string, partId: string, language: Language): Promise<SeriesView> {
  const { part } = await openPart(personId, id, partId);
  const old = part.clips.find((c) => c.language === language);
  if (!old) throw new ScheduleError('Not found.', 404, 'NOT_FOUND');
  await prisma.scheduledTeachingClip.delete({ where: { id: old.id } });
  await deleteObject({ storageKey: old.storageKey }).catch(() => {});
  await prisma.scheduledTeaching.update({ where: { id: part.id }, data: { [language === 'fr' ? 'textFr' : 'textEn']: null } });
  return viewOf(await fresh(id));
}

/** "Wait for the other language before this part goes out by itself." */
export async function setPartWait(personId: string, id: string, partId: string, waitForBoth: boolean): Promise<SeriesView> {
  const { part } = await openPart(personId, id, partId);
  await prisma.scheduledTeaching.update({ where: { id: part.id }, data: { waitForBoth } });
  return viewOf(await fresh(id));
}

/** Removes a part that has not gone out; the later parts move up by one. */
export async function removePart(personId: string, id: string, partId: string): Promise<SeriesView> {
  const s = await load(personId, id);
  const part = s.parts.find((p) => p.id === partId);
  if (!part) throw new ScheduleError('Not found.', 404, 'NOT_FOUND');
  if (part.status === 'POSTED') throw new ScheduleError('This part has already gone out.', 409, 'POSTED');
  await prisma.scheduledTeaching.delete({ where: { id: part.id } });
  for (const c of part.clips) await deleteObject({ storageKey: c.storageKey }).catch(() => {});
  for (const later of s.parts.filter((p) => (p.partNumber ?? 0) > (part.partNumber ?? 0))) {
    await prisma.scheduledTeaching.update({ where: { id: later.id }, data: { partNumber: (later.partNumber ?? 1) - 1 } });
  }
  return viewOf(await fresh(id));
}

/** Gets it ready: automatic needs a start time that has not passed; manual waits for "Send next part". */
export async function scheduleSeries(personId: string, id: string, now = new Date()): Promise<SeriesView> {
  const s = await load(personId, id);
  if (s.status !== 'DRAFT') throw new ScheduleError('Already scheduled.', 409, 'ALREADY');
  if (!s.parts.some((p) => p.clips.length > 0)) throw new ScheduleError('Record at least one part.', 400, 'NO_PARTS');
  if (s.mode === 'AUTOMATIC') {
    if (!s.startsAt) throw new ScheduleError('Choose when it starts.', 400, 'NO_TIME');
    if (s.startsAt.getTime() - now.getTime() < MIN) throw new ScheduleError('Choose a time that has not passed yet.', 400, 'PAST');
    if (s.startsAt.getTime() - now.getTime() > MAX_AHEAD_MS) throw new ScheduleError('Choose a time within the next four months.', 400, 'TOO_FAR');
  }
  await prisma.teachingSeries.update({ where: { id }, data: { status: 'SCHEDULED' } });
  return viewOf(await fresh(id));
}

/** Stops a teaching (nothing more goes out). What already went out stays. */
export async function finishSeries(personId: string, id: string): Promise<SeriesView> {
  const s = await load(personId, id);
  await prisma.teachingSeries.update({ where: { id: s.id }, data: { status: 'DONE' } });
  return viewOf(await fresh(id));
}

/** Removes a teaching that has not started (its recordings too). One that has started is finished instead. */
export async function deleteSeries(personId: string, id: string): Promise<void> {
  const s = await load(personId, id);
  if (s.releasedCount > 0) throw new ScheduleError('It has already started. Finish it instead.', 409, 'STARTED');
  await prisma.teachingSeries.delete({ where: { id: s.id } });
  for (const p of s.parts) for (const c of p.clips) await deleteObject({ storageKey: c.storageKey }).catch(() => {});
}

// ---- Going out ---------------------------------------------------------------------------------------------------

/** The groups a teaching goes to: all the groups the author may teach in, or the chosen ones. */
export async function targetGroups(s: Pick<TeachingSeries, 'authorPersonId' | 'allGroups' | 'communityIds'>): Promise<string[]> {
  let ids: string[];
  if (s.allGroups) {
    if (await isCentralAdminPerson(s.authorPersonId)) ids = (await prisma.community.findMany({ select: { id: true } })).map((c) => c.id);
    else ids = (await prisma.groupTeacher.findMany({ where: { personId: s.authorPersonId }, select: { communityId: true } })).map((g) => g.communityId);
  } else ids = s.communityIds;
  return cleanGroups(s.authorPersonId, ids);
}

/** Copies the recordings into another group's storage (a message in that group needs its own files). */
async function copyClipsTo(part: Teaching, communityId: string) {
  const out: { language: Language; storageKey: string; mimeType: string; byteSize: number }[] = [];
  for (const c of part.clips) {
    const destKey = generateStorageKey(communityId);
    await copyObject({ sourceKey: c.storageKey, destKey });
    out.push({ language: c.language, storageKey: destKey, mimeType: c.mimeType, byteSize: c.byteSize });
  }
  return out;
}

/**
 * Sends the next part to every group of the teaching. Automatic sending waits for the other language only when the author asked so for
 * that part (`waitForBoth`); when the author taps "Send next part" (`manual`), it goes with what is recorded.
 * Returns true when a part went out.
 */
export async function releaseNext(seriesId: string, now: Date, opts: { manual: boolean }): Promise<boolean> {
  const s = await prisma.teachingSeries.findUnique({ where: { id: seriesId }, include: withParts });
  if (!s || s.status === 'DONE' || s.status === 'DRAFT') return false;
  const part = s.parts.find((p) => p.partNumber === s.releasedCount + 1);
  if (!part) {
    if (s.parts.length > 0 && s.releasedCount >= s.parts.length) await prisma.teachingSeries.updateMany({ where: { id: seriesId, status: { not: 'DONE' } }, data: { status: 'DONE' } });
    return false;
  }
  if (part.clips.length === 0 || (!opts.manual && part.waitForBoth && new Set(part.clips.map((c) => c.language)).size < 2)) return false;
  // Claim the part first, so two runs (or two taps) never send it twice.
  const claim = await prisma.teachingSeries.updateMany({ where: { id: seriesId, releasedCount: s.releasedCount, status: { in: ['SCHEDULED', 'RUNNING'] } }, data: { releasedCount: { increment: 1 }, lastReleasedAt: now, status: 'RUNNING' } });
  if (claim.count !== 1) return false;
  const rollback = async () => {
    await prisma.teachingSeries.updateMany({ where: { id: seriesId, releasedCount: s.releasedCount + 1 }, data: { releasedCount: s.releasedCount, lastReleasedAt: s.lastReleasedAt, status: s.status } }).catch(() => {});
  };
  try {
    await translateScheduled(part.id).catch(() => false);
    const t = await prisma.scheduledTeaching.findUniqueOrThrow({ where: { id: part.id }, include: withClips });
    const groups = await targetGroups(s);
    let homeMessageId: string | null = null;
    let sent = 0;
    for (const communityId of groups) {
      try {
        const clips = communityId === t.communityId ? undefined : await copyClipsTo(t, communityId);
        const messageId = await postPlain(t, communityId, now, { clips, series: { seriesId: s.id, title: s.title, partNumber: part.partNumber ?? s.releasedCount + 1 } });
        if (communityId === t.communityId) homeMessageId = messageId;
        sent++;
      } catch (err) {
        console.error('[teaching-series] could not post in a group', { seriesId, communityId, error: err instanceof Error ? err.message : String(err) });
      }
    }
    if (sent === 0) {
      await rollback();
      return false;
    }
    await prisma.scheduledTeaching.update({ where: { id: part.id }, data: { status: 'POSTED', postedAt: now, messageId: homeMessageId } });
    if (s.releasedCount + 1 >= s.parts.length) await prisma.teachingSeries.updateMany({ where: { id: seriesId }, data: { status: 'DONE' } });
    return true;
  } catch (err) {
    await rollback();
    console.error('[teaching-series] could not send a part', { seriesId, error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

/** The author taps "Send next part". */
export async function sendNextNow(personId: string, id: string, now = new Date()): Promise<SeriesView> {
  const s = await load(personId, id);
  // A teaching the author sends by hand needs no "Schedule" step: the first "Send" starts it.
  if (s.status === 'DRAFT' && s.mode === 'AUTOMATIC') throw new ScheduleError('Schedule it first.', 409, 'DRAFT');
  if (s.status === 'DONE') throw new ScheduleError('This teaching is finished.', 409, 'DONE');
  if (s.status === 'DRAFT') await prisma.teachingSeries.update({ where: { id }, data: { status: 'SCHEDULED' } });
  const part = s.parts.find((p) => p.partNumber === s.releasedCount + 1);
  if (!part) throw new ScheduleError('There is no next part. Add one first.', 409, 'NO_NEXT');
  if (part.clips.length === 0) throw new ScheduleError('Record this part first.', 409, 'EMPTY');
  const ok = await releaseNext(id, now, { manual: true });
  if (!ok) throw new ScheduleError('The part could not be sent. Try again.', 502, 'FAILED');
  return viewOf(await fresh(id));
}

/** Run every minute: starts automatic teachings at their time, then sends one part every gap. */
export async function releaseDueSeries(now = new Date()): Promise<number> {
  let sent = 0;
  const starting = await prisma.teachingSeries.findMany({ where: { mode: 'AUTOMATIC', status: 'SCHEDULED', startsAt: { lte: now } }, select: { id: true }, take: 20 });
  for (const s of starting) if (await releaseNext(s.id, now, { manual: false })) sent++;
  const running = await prisma.teachingSeries.findMany({ where: { mode: 'AUTOMATIC', status: 'RUNNING', lastReleasedAt: { not: null } }, select: { id: true, gapMinutes: true, lastReleasedAt: true }, take: 50 });
  for (const s of running) {
    if (s.lastReleasedAt && now.getTime() - s.lastReleasedAt.getTime() >= s.gapMinutes * MIN && (await releaseNext(s.id, now, { manual: false }))) sent++;
  }
  return sent;
}
