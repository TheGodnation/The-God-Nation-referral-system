import { Prisma, type ScriptureTurn } from '@prisma/client';
import { prisma } from './prisma';
import { profilePhotoPath } from './profilePhoto';
import { getOrCreateConversation, hasConversationAccess } from './communityConversation';
import { isCentralAdminPerson } from './centralAdmin';
import { cameroonParts } from './groupTeachers';
import { isFrench, languagesOf, sendPrivateNotice } from './privateNotice';
import { getOrCreatePrivateConversation } from './privateMessaging';
import { pushToPersonsLocalized } from './pushLocalized';
import { liveAllowedIn } from './liveEvents';
import { getHeadquartersCommunityId } from './tree';
import { CLIENT_URL } from './env';
import { isStorageKeyForCommunity } from './attachmentPolicy';
import { deleteObject, getObjectStream, headObject } from './storage';
import { isTranslationConfigured, transcribeAudioOnly, transcribeAndStoreMessageAudio, translateText } from './translation';
import { draftQuizQuestions, type DraftQuestion } from './teachingQuiz';
import { findMember, greetingFor, readProgram, shareOut, type Member, type ProgramSettings } from './scriptureProgram';
import { LEVELS, emptyCounts, type Level } from './teachingRota';
import { SCRIPTURE_ALL_RIGHT_REWARD, SCRIPTURE_ANSWER_REWARD, SCRIPTURE_TEACHER_REWARD, blockAt, capToBlock, fixedRewardAt, round6 } from './tokenProtocol';
import { createShares } from './tokenShares';
import { tokensStartAt } from './tokens';

// The daily scripture teaching (the founder, 27 December 2026; the drawings are in docs/scripture-teachers): a pasted program shared out
// among the members, a message and reminders to each one, a recording of up to 10 minutes made in the group with the ordinary
// microphone and kept for its time (or sent at the time), and under it the card of the leaders' teaching: four remarks and three questions made from
// what was really said. The remarks give nothing; the answers do (20 each, 100 when all three are right), and whoever teaches gets 400.
// Amounts, the 10 minutes and the reminders as decided by the founder on 30 December 2026.

const MIN = 60_000;
const HOUR = 60 * MIN;
export const QUESTIONS = 3;
export const MAX_VOICE_MS = 10 * MIN;
/** The recorder stops at 10 minutes; a few seconds more are accepted. */
const VOICE_LIMIT_MS = MAX_VOICE_MS + 15_000;
/** A shorter voice is a greeting, not the teaching. */
export const MIN_VOICE_MS = 1_000;
/** For this long after their time, a voice simply sent in the group is still their teaching. */
export const AT_THE_TIME_MS = 2 * 60 * 60_000;
/** From this try on, with no written words, the questions are made from the teacher's guide. */
const GUIDE_AFTER_TRIES = 3;
/** At their time: from this long before, a teaching recorded is sent at once. */
export const LIVE_BEFORE_MS = 15 * MIN;
/** Whoever missed their time may still teach for this long. */
export const LATE_MS = 24 * HOUR;
export const ANSWERS_OPEN_MS = 7 * 24 * HOUR;
/** The morning reminder (Cameroon time), and the one shortly before the teaching. */
const REMIND_MORNING = 6;
const REMIND_BEFORE_MS = 2 * 60 * 60_000;
const PREPARE_TRIES = 6;

export class ScriptureError extends Error {
  constructor(message: string, public status = 400, public code?: string) {
    super(message);
  }
}

/** Test groups only, until SCRIPTURE_GROUPS=headquarters (the Headquarters Assembly too) or SCRIPTURE_GROUPS=all (every group). */
export function scriptureAllowedIn(groupName: string, setting = process.env.SCRIPTURE_GROUPS, isHeadquarters = false): boolean {
  const where = String(setting ?? '').trim().toLowerCase();
  return where === 'all' || (where === 'headquarters' && isHeadquarters) || liveAllowedIn(groupName, '');
}

const todayKey = (now: Date) => cameroonParts(now).dateKey;
const timeOf = (at: Date, french: boolean) => new Intl.DateTimeFormat(french ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Douala' }).format(at);
export const whenOf = (at: Date, french: boolean) => `${new Intl.DateTimeFormat(french ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Douala' }).format(at)}, ${timeOf(at, french)}`;

async function claim(key: string): Promise<boolean> {
  return (await prisma.teachingReminderLog.createMany({ data: [{ key }], skipDuplicates: true })).count === 1;
}

// ---------------------------------------------------------------- the program (the National Coordinator only)

export interface ProgramInput {
  communityId: string;
  text: string;
  settings: ProgramSettings;
  /** Choices made by hand for lines the system was not sure of: line number -> member, or null to leave the line out. */
  choices?: Record<string, string | null>;
}

async function membersOf(communityId: string): Promise<Member[]> {
  const rows = await prisma.communityMembership.findMany({ where: { communityId, status: 'ACTIVE', person: { erasedAt: null } }, select: { person: { select: { id: true, name: true, whatsappNumber: true } } } });
  return rows.map((r) => r.person);
}

export async function groupsForScripture() {
  const rows = await prisma.community.findMany({ where: { active: true }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  const hq = await getHeadquartersCommunityId();
  // The Headquarters first: it is the group the page starts on.
  return rows.filter((c) => scriptureAllowedIn(c.name, undefined, c.id === hq)).sort((a, b) => Number(b.id === hq) - Number(a.id === hq));
}

async function plan(input: ProgramInput, now: Date) {
  const community = await prisma.community.findUnique({ where: { id: input.communityId }, select: { id: true, name: true } });
  if (!community) throw new ScriptureError('Choose a group.', 404);
  if (!scriptureAllowedIn(community.name, undefined, input.communityId === (await getHeadquartersCommunityId()))) throw new ScriptureError('This is being tried out in the test group only for now.', 403, 'TEST_GROUP_ONLY');
  const today = todayKey(now);
  const lines = readProgram(input.text, today);
  if (lines.length === 0) throw new ScriptureError('Paste your list first: one person per line.', 400, 'EMPTY');
  const s = { ...input.settings, startDate: input.settings.startDate < today ? today : input.settings.startDate };
  if (s.times.length === 0 || s.perDay.every((n) => n === 0)) throw new ScriptureError('Choose at least one time and one day.', 400, 'NO_TIMES');
  const members = await membersOf(community.id);
  const nameOf = new Map(members.map((m) => [m.id, m.name]));
  const toCheck: { index: number; name: string; candidates: { id: string; name: string }[] }[] = [];
  const people = new Map<string, { personId: string; scriptures: string[]; guidance: string | null; weekday: number | null; date: string | null; minute: number | null }>();
  for (const line of lines) {
    const chosen = input.choices?.[String(line.index)];
    if (chosen === null) continue;
    const found = chosen && nameOf.has(chosen) ? { personId: chosen, candidates: [] } : findMember(line, members);
    if (!found.personId) {
      toCheck.push({ index: line.index, name: line.name || line.phone || '', candidates: found.candidates.map((c) => ({ id: c.id, name: c.name })) });
      continue;
    }
    // The same person on several lines: one person, with all their scriptures (and with a date on each line, a teaching on each date).
    const key = line.date ? `${found.personId}|${line.date}` : found.personId;
    const have = people.get(key);
    if (have) have.scriptures.push(...line.scriptures);
    else people.set(key, { personId: found.personId, scriptures: [...line.scriptures], guidance: line.guidance, weekday: line.weekday, date: line.date, minute: line.minute });
  }
  // shareOut counts by person: the lines of one person with different dates are told apart by a key.
  const keyed = [...people.entries()].map(([key, p]) => ({ ...p, personId: key }));
  const { turns, without } = shareOut(keyed, s, now);
  const plain = (key: string) => key.split('|')[0];
  return { community, toCheck, turns: turns.map((t) => ({ ...t, personId: plain(t.personId) })), without: [...new Set(without.map(plain))], nameOf, people: new Set(keyed.map((p) => plain(p.personId))).size };
}

/** What the program would be: looked at before anything is sent. */
export async function previewProgram(input: ProgramInput, now = new Date()) {
  const p = await plan(input, now);
  const count = new Map<string, number>();
  for (const t of p.turns) count.set(t.personId, (count.get(t.personId) ?? 0) + 1);
  const each = [...count.values()];
  return {
    group: p.community.name,
    people: p.people,
    teachings: p.turns.length,
    least: each.length ? Math.min(...each) : 0,
    most: each.length ? Math.max(...each) : 0,
    toCheck: p.toCheck,
    without: p.without.map((id) => p.nameOf.get(id) ?? ''),
    missingScripture: p.turns.filter((t) => !t.scripture).length,
    turns: p.turns.map((t) => ({ personId: t.personId, name: p.nameOf.get(t.personId) ?? '', date: t.date, startsAt: t.startsAt.toISOString(), scripture: t.scripture })),
  };
}

/** "Yes, send it to everybody": the program is kept, and each person gets one private message with all their days. */
export async function createProgram(input: ProgramInput, byPersonId: string, now = new Date()): Promise<{ programId: string; teachings: number; people: number }> {
  const p = await plan(input, now);
  if (p.toCheck.length) throw new ScriptureError('Some names still need to be checked.', 409, 'TO_CHECK');
  if (p.turns.length === 0) throw new ScriptureError('Nobody has a day in this program.', 409, 'NO_TURNS');
  const program = await prisma.scriptureProgram.create({
    data: {
      communityId: p.community.id,
      createdByPersonId: byPersonId,
      turns: { create: p.turns.map((t) => ({ communityId: p.community.id, personId: t.personId, startsAt: t.startsAt, scripture: t.scripture, guidance: t.guidance })) },
    },
  });
  const ids = [...new Set(p.turns.map((t) => t.personId))];
  void (async () => {
    for (const id of ids) await tellPerson(byPersonId, id, program.id).catch(() => false);
  })();
  return { programId: program.id, teachings: p.turns.length, people: ids.length };
}

export function programMessage(french: boolean, d: { greeting?: string; group: string; turns: { startsAt: Date; scripture: string }[]; guidance: string | null; link: string }): string {
  const colon = french ? ' : ' : ': ';
  const list = d.turns.map((t) => `📖 *${whenOf(t.startsAt, french)}*${colon}${t.scripture || (french ? 'le passage vous sera donné' : 'the scripture will be given to you')}`).join('\n');
  const hello = d.greeting ? `${d.greeting}\n\n` : '';
  return hello + (french
    ? `Vous allez enseigner la parole de Dieu dans « ${d.group} ».\n\n${list}\n(heure du Cameroun)${d.guidance ? `\n\n${d.guidance}` : ''}\n\nMéditez le passage, puis enregistrez votre enseignement *dans le groupe, avec le micro habituel* : 10 minutes au plus. Vous pouvez l’enregistrer à l’avance, il partira tout seul à votre heure, ou venir l’enregistrer à votre heure.\n\n${d.link}`
    : `You are going to teach the word of God in “${d.group}”.\n\n${list}\n(Cameroon time)${d.guidance ? `\n\n${d.guidance}` : ''}\n\nMeditate on the scripture, then record your teaching *in the group, with the ordinary microphone*: 10 minutes at most. You can record it ahead, and it goes by itself at your time, or come and record it at your time.\n\n${d.link}`);
}

async function tellPerson(fromPersonId: string, personId: string, programId: string): Promise<boolean> {
  const turns = await prisma.scriptureTurn.findMany({ where: { programId, personId, status: 'PLANNED' }, orderBy: { startsAt: 'asc' } });
  if (turns.length === 0) return false;
  const [group, language, teacher] = await Promise.all([prisma.community.findUnique({ where: { id: turns[0].communityId }, select: { name: true } }), languagesOf([personId]), prisma.person.findUnique({ where: { id: personId }, select: { name: true, sex: true } })]);
  const french = isFrench(language.get(personId));
  const body = programMessage(french, { greeting: teacher ? greetingFor(french, teacher.name, teacher.sex) : undefined, group: group?.name ?? '', turns, guidance: turns[0].guidance, link: `${CLIENT_URL}/member/chats/group/${turns[0].communityId}` });
  return sendPrivateNotice(fromPersonId, personId, body);
}

const statusOf = (t: Pick<ScriptureTurn, 'status' | 'startsAt' | 'held'>, now: Date) => (t.status === 'PLANNED' && now.getTime() > t.startsAt.getTime() + LATE_MS ? 'MISSED' : t.status === 'KEPT' && t.held ? 'HELD' : t.status);

/** The teachings of the last week and all the coming ones, for the National Coordinator. */
export async function listTurns(communityId?: string, now = new Date()) {
  const turns = await prisma.scriptureTurn.findMany({
    where: { ...(communityId ? { communityId } : {}), startsAt: { gte: new Date(now.getTime() - 8 * 24 * HOUR) } },
    orderBy: { startsAt: 'asc' },
    include: { person: { select: { name: true } }, _count: { select: { remarks: true, answers: true } } },
  });
  const groups = new Map((await prisma.community.findMany({ where: { id: { in: [...new Set(turns.map((t) => t.communityId))] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  return turns.map((t) => ({
    id: t.id,
    programId: t.programId,
    communityId: t.communityId,
    group: groups.get(t.communityId) ?? '',
    personId: t.personId,
    name: t.person.name,
    startsAt: t.startsAt.toISOString(),
    scripture: t.scripture,
    guidance: t.guidance,
    hasGuide: Boolean(t.guideId),
    status: statusOf(t, now),
    voiceMs: t.voiceMs,
    questions: asQuestions(t.questions),
    preparing: t.status !== 'PLANNED' && !t.questions && t.prepareTries < PREPARE_TRIES,
    remarks: t._count.remarks,
    answers: t._count.answers,
  }));
}

export interface TurnChange { personId?: string; startsAt?: string; scripture?: string; guidance?: string | null; held?: boolean }

/** A change made by hand (another person, another time, another scripture): whoever it concerns is told. */
export async function changeTurn(id: string, change: TurnChange, byPersonId: string, now = new Date()) {
  const t = await prisma.scriptureTurn.findUnique({ where: { id } });
  if (!t) throw new ScriptureError('This teaching is not in the program.', 404);
  if (t.status === 'POSTED') throw new ScriptureError('This teaching has already been given.', 409, 'POSTED');
  const personId = change.personId ?? t.personId;
  if (personId !== t.personId && !(await prisma.communityMembership.findFirst({ where: { communityId: t.communityId, personId, status: 'ACTIVE' }, select: { id: true } }))) throw new ScriptureError('This person is not a member of this group.', 400, 'NOT_MEMBER');
  const startsAt = change.startsAt ? new Date(change.startsAt) : t.startsAt;
  if (Number.isNaN(startsAt.getTime()) || (change.startsAt && startsAt.getTime() <= now.getTime())) throw new ScriptureError('Choose a time to come.', 400, 'PAST');
  const scripture = change.scripture !== undefined ? change.scripture.trim().slice(0, 200) : t.scripture;
  // Another person: the first one's recording is not theirs to use.
  const fresh = personId !== t.personId ? { status: 'PLANNED', voiceKey: null, voiceMime: null, voiceBytes: null, voiceMs: null, keptAt: null, transcript: null, translated: null, spokenLang: null, checkedAt: null, questions: Prisma.DbNull, prepareTries: 0, held: false } : {};
  const done = await prisma.scriptureTurn.updateMany({
    where: { id, status: { not: 'POSTED' } },
    data: { personId, startsAt, scripture, ...(change.guidance !== undefined ? { guidance: change.guidance?.trim().slice(0, 1000) || null } : {}), ...(change.held !== undefined ? { held: change.held } : {}), ...fresh },
  });
  if (!done.count) throw new ScriptureError('This teaching has already been given.', 409, 'POSTED');
  if (personId !== t.personId && t.voiceKey) await deleteObject({ storageKey: t.voiceKey }).catch(() => {});
  if (personId !== t.personId || startsAt.getTime() !== t.startsAt.getTime() || scripture !== t.scripture) {
    const french = isFrench((await languagesOf([personId])).get(personId));
    const what = `📖 *${whenOf(startsAt, french)}*${scripture ? `${french ? ' : ' : ': '}${scripture}` : ''}`;
    void sendPrivateNotice(byPersonId, personId, french ? `Votre enseignement dans le groupe :\n${what}\n(heure du Cameroun)\n\nMéditez, puis enregistrez dans le groupe avec le micro habituel.\n${CLIENT_URL}/member/chats/group/${t.communityId}` : `Your teaching in the group:\n${what}\n(Cameroon time)\n\nMeditate, then record in the group with the ordinary microphone.\n${CLIENT_URL}/member/chats/group/${t.communityId}`);
    if (personId !== t.personId) {
      const fr = isFrench((await languagesOf([t.personId])).get(t.personId));
      void sendPrivateNotice(byPersonId, t.personId, fr ? `Votre enseignement du ${whenOf(t.startsAt, true)} a été confié à une autre personne. Merci.` : `Your teaching of ${whenOf(t.startsAt, false)} has been given to another person. Thank you.`);
    }
  }
}

export async function removeTurn(id: string) {
  const t = await prisma.scriptureTurn.findUnique({ where: { id } });
  if (!t) return;
  if (t.status === 'POSTED') throw new ScriptureError('This teaching has already been given.', 409, 'POSTED');
  await prisma.scriptureTurn.deleteMany({ where: { id, status: { not: 'POSTED' } } });
  if (t.voiceKey) await deleteObject({ storageKey: t.voiceKey }).catch(() => {});
}

/** Stops the program: every teaching not yet given goes (those given stay in the group). */
export async function stopProgram(programId: string): Promise<number> {
  const rest = await prisma.scriptureTurn.findMany({ where: { programId, status: { not: 'POSTED' } }, select: { id: true } });
  for (const t of rest) await removeTurn(t.id).catch(() => {});
  return rest.length;
}

export async function voiceKeyOf(id: string, personId: string): Promise<string> {
  const t = await prisma.scriptureTurn.findUnique({ where: { id }, select: { personId: true, voiceKey: true } });
  if (!t?.voiceKey) throw new ScriptureError('Recording not found.', 404);
  if (t.personId !== personId && !(await isCentralAdminPerson(personId))) throw new ScriptureError('Recording not found.', 404);
  return t.voiceKey;
}

// ---------------------------------------------------------------- the person who teaches, in the group

/** Their next teaching in this group (the strip at the top of the chat, only on their own screen), or null. */
export async function myTurn(personId: string, communityId: string, now = new Date()) {
  const t = await prisma.scriptureTurn.findFirst({ where: { personId, communityId, status: { in: ['PLANNED', 'KEPT'] }, startsAt: { gt: new Date(now.getTime() - LATE_MS) } }, orderBy: { startsAt: 'asc' }, include: { guide: { select: { scriptureFr: true } } } });
  if (!t) return null;
  return { id: t.id, startsAt: t.startsAt.toISOString(), scripture: t.scripture, scriptureFr: t.guide?.scriptureFr ?? null, guidance: t.guidance, kept: t.status === 'KEPT', keptMs: t.voiceMs, words: t.status === 'KEPT' ? wordsState(t) : null, guide: Boolean(t.guideId), live: now.getTime() >= t.startsAt.getTime() - LIVE_BEFORE_MS, maxMs: MAX_VOICE_MS };
}

export interface VoiceIn { storageKey: string; mimeType: string; byteSize: number; durationMs: number }

/** The recording made in the group: kept for its time, or (at the time, or after it) posted at once. */
export async function giveVoice(turnId: string, personId: string, v: VoiceIn, now = new Date()): Promise<{ posted: boolean }> {
  const t = await prisma.scriptureTurn.findUnique({ where: { id: turnId } });
  if (!t || t.personId !== personId) throw new ScriptureError('This teaching is not yours.', 404);
  if (t.status === 'POSTED') throw new ScriptureError('Your teaching has already been given.', 409, 'POSTED');
  if (now.getTime() > t.startsAt.getTime() + LATE_MS) throw new ScriptureError('The time of this teaching is over.', 409, 'OVER');
  if (!isStorageKeyForCommunity(v.storageKey, t.communityId) || !v.mimeType.startsWith('audio/')) throw new ScriptureError('Invalid recording.', 400);
  if (v.durationMs > VOICE_LIMIT_MS) throw new ScriptureError('10 minutes at most.', 400, 'TOO_LONG');
  if (v.durationMs < MIN_VOICE_MS) throw new ScriptureError('This is too short for a teaching.', 400, 'TOO_SHORT');
  const head = await headObject({ storageKey: v.storageKey });
  if (!head || head.contentLength !== v.byteSize) throw new ScriptureError('The recording could not be checked. Please send it again.', 400, 'NOT_UPLOADED');
  const kept = await prisma.scriptureTurn.updateMany({
    where: { id: turnId, status: { not: 'POSTED' } },
    data: { status: 'KEPT', held: false, voiceKey: v.storageKey, voiceMime: v.mimeType, voiceBytes: v.byteSize, voiceMs: Math.round(v.durationMs), keptAt: now, transcript: null, translated: null, spokenLang: null, checkedAt: null, questions: Prisma.DbNull, prepareTries: 0, prepareAt: null },
  });
  if (!kept.count) throw new ScriptureError('Your teaching has already been given.', 409, 'POSTED');
  if (t.voiceKey && t.voiceKey !== v.storageKey) await deleteObject({ storageKey: t.voiceKey }).catch(() => {});
  const posted = now.getTime() >= t.startsAt.getTime() - LIVE_BEFORE_MS && (await postTurn(turnId, now));
  void prepareDue().catch(() => {});
  return { posted };
}

export async function dropVoice(turnId: string, personId: string): Promise<void> {
  const t = await prisma.scriptureTurn.findUnique({ where: { id: turnId } });
  if (!t || t.personId !== personId) throw new ScriptureError('This teaching is not yours.', 404);
  const done = await prisma.scriptureTurn.updateMany({ where: { id: turnId, status: 'KEPT' }, data: { status: 'PLANNED', held: false, voiceKey: null, voiceMime: null, voiceBytes: null, voiceMs: null, keptAt: null, transcript: null, translated: null, spokenLang: null, checkedAt: null, questions: Prisma.DbNull, prepareTries: 0 } });
  if (done.count && t.voiceKey) await deleteObject({ storageKey: t.voiceKey }).catch(() => {});
}

// ---------------------------------------------------------------- the written words, checked by the teacher before their time

const wordsState = (t: Pick<ScriptureTurn, 'transcript' | 'checkedAt' | 'prepareTries'>) => (t.checkedAt ? 'checked' : t.transcript ? 'ready' : t.prepareTries >= GUIDE_AFTER_TRIES ? 'failed' : 'writing');

async function ownKept(turnId: string, personId: string): Promise<ScriptureTurn> {
  const t = await prisma.scriptureTurn.findUnique({ where: { id: turnId } });
  if (!t || t.personId !== personId) throw new ScriptureError('This teaching is not yours.', 404);
  if (t.status !== 'KEPT') throw new ScriptureError('Your teaching has already been given.', 409, 'POSTED');
  return t;
}

/** The words of the recording, in the language spoken, as far as they are written. */
export async function readWords(turnId: string, personId: string) {
  const t = await ownKept(turnId, personId);
  return { state: wordsState(t), words: t.transcript ?? '' };
}

/** The teacher's corrected words: the other language and the three questions are made again from them. */
export async function saveWords(turnId: string, personId: string, words: string, now = new Date()): Promise<void> {
  const t = await ownKept(turnId, personId);
  const clean = words.replace(/\r\n/g, '\n').trim().slice(0, 60_000);
  if (!clean) throw new ScriptureError('There are no words to save.', 400, 'NO_TEXT');
  const person = await prisma.person.findUnique({ where: { id: personId }, select: { preferredLanguage: true } });
  const done = await prisma.scriptureTurn.updateMany({
    where: { id: t.id, status: 'KEPT' },
    data: { transcript: clean, checkedAt: now, translated: null, spokenLang: t.spokenLang ?? (isFrench(person?.preferredLanguage) ? 'fr' : 'en'), questions: Prisma.DbNull, prepareTries: 0, prepareAt: null },
  });
  if (!done.count) throw new ScriptureError('Your teaching has already been given.', 409, 'POSTED');
  void prepareDue().catch(() => {});
}

/** The voice goes into the group under the person's name, the card right under it, the group is told, and the teacher gets their reward. */
export async function postTurn(turnId: string, now = new Date()): Promise<boolean> {
  const claimed = await prisma.scriptureTurn.updateMany({ where: { id: turnId, status: 'KEPT', held: false }, data: { status: 'POSTED', postedAt: now } });
  if (!claimed.count) return false;
  const t = await prisma.scriptureTurn.findUniqueOrThrow({ where: { id: turnId } });
  try {
    const conversation = await getOrCreateConversation(t.communityId);
    const text = t.transcript?.trim();
    const voice = await prisma.message.create({
      data: {
        conversationId: conversation.id, senderPersonId: t.personId, body: null, createdAt: now,
        transcribedBody: text || null, transcribedLanguage: text ? t.spokenLang : null, translatedTranscript: text ? t.translated : null, transcribedAt: text ? now : null,
        attachments: { create: [{ storageKey: t.voiceKey!, originalFilename: `teaching.${t.voiceMime === 'audio/mp4' ? 'm4a' : 'webm'}`, mimeType: t.voiceMime!, byteSize: t.voiceBytes!, durationMs: t.voiceMs, uploadedByPersonId: t.personId }] },
      },
    });
    await prisma.scriptureTurn.update({ where: { id: t.id }, data: { voiceMessageId: voice.id } });
    if (!text) void transcribeAndStoreMessageAudio(voice.id, t.voiceKey!, t.voiceMime!).catch(() => {});
  } catch (err) {
    await prisma.scriptureTurn.updateMany({ where: { id: t.id, voiceMessageId: null }, data: { status: 'KEPT', postedAt: null } }).catch(() => {});
    throw err;
  }
  await afterPosting(t.id, now);
  return true;
}

/** At their time a person simply sent a voice message in the group (an older app does not ask): it is their teaching. */
export async function voiceSentInGroup(personId: string, communityId: string, message: { id: string; createdAt: Date }, durationMs: number | null, now = new Date()): Promise<boolean> {
  if ((durationMs ?? 0) < 60_000) return false;
  const t = await prisma.scriptureTurn.findFirst({ where: { personId, communityId, status: 'PLANNED', startsAt: { gt: new Date(now.getTime() - AT_THE_TIME_MS), lte: new Date(now.getTime() + LIVE_BEFORE_MS) } }, orderBy: { startsAt: 'asc' } });
  if (!t) return false;
  const claimed = await prisma.scriptureTurn.updateMany({ where: { id: t.id, status: 'PLANNED' }, data: { status: 'POSTED', postedAt: now, voiceMessageId: message.id, voiceMs: durationMs } });
  if (!claimed.count) return false;
  await afterPosting(t.id, new Date(Math.max(now.getTime(), message.createdAt.getTime())));
  return true;
}

async function afterPosting(turnId: string, now: Date): Promise<void> {
  const t = await prisma.scriptureTurn.findUniqueOrThrow({ where: { id: turnId }, include: { person: { select: { name: true } } } });
  const conversation = await getOrCreateConversation(t.communityId);
  const card = await prisma.message.create({ data: { conversationId: conversation.id, senderPersonId: t.personId, kind: 'TEACHING_RATING', createdAt: new Date(now.getTime() + 1) } });
  await prisma.scriptureTurn.update({ where: { id: t.id }, data: { cardMessageId: card.id } });
  await rewardTeacher(t, now).catch((err) => console.error('[scripture] the teacher could not be rewarded', { turn: t.id, error: String(err?.message ?? err) }));
  const [group, members] = await Promise.all([prisma.community.findUnique({ where: { id: t.communityId }, select: { name: true } }), prisma.communityMembership.findMany({ where: { communityId: t.communityId, status: 'ACTIVE', personId: { not: t.personId } }, select: { personId: true } })]);
  void pushToPersonsLocalized(members.map((m) => m.personId), (french) => ({ title: `📖 ${t.person.name} · ${group?.name ?? ''}`, body: `${french ? 'enseigne maintenant' : 'is teaching now'}${t.scripture ? ` : ${t.scripture}`.replace(' : ', french ? ' : ' : ': ') : ''}`, url: `/member/chats/group/${t.communityId}`, tag: `scripture-${t.id}` })).catch(() => {});
}

// ---------------------------------------------------------------- the three questions

export const asQuestions = (q: Prisma.JsonValue): DraftQuestion[] => (Array.isArray(q) ? (q as unknown as DraftQuestion[]) : []);

let preparing: Promise<unknown> = Promise.resolve();
/** What was said is written down (in both languages) and the questions are made from it: as soon as a recording is kept, so they are ready with the card. */
export function prepareDue(now = new Date()): Promise<void> {
  const job = preparing.catch(() => {}).then(async () => {
    if (!isTranslationConfigured()) return;
    const due = await prisma.scriptureTurn.findMany({
      where: { status: { in: ['KEPT', 'POSTED'] }, questions: { equals: Prisma.DbNull }, prepareTries: { lt: PREPARE_TRIES }, OR: [{ prepareAt: null }, { prepareAt: { lt: new Date(now.getTime() - 2 * MIN) } }] },
      orderBy: { startsAt: 'asc' },
      take: 5,
      select: { id: true },
    });
    for (const d of due) await prepare(d.id).catch((err) => console.error('[scripture] questions could not be made', { turn: d.id, error: String(err?.message ?? err).slice(0, 200) }));
  });
  preparing = job;
  return job;
}

async function prepare(id: string): Promise<void> {
  const t = await prisma.scriptureTurn.update({ where: { id }, data: { prepareTries: { increment: 1 }, prepareAt: new Date() }, include: { guide: { select: { body: true } } } });
  let text = t.transcript;
  const message = t.voiceMessageId ? await prisma.message.findUnique({ where: { id: t.voiceMessageId }, select: { transcribedBody: true, attachments: { select: { storageKey: true, mimeType: true }, take: 1 } } }) : null;
  text ||= message?.transcribedBody ?? null;
  const key = t.voiceKey ?? message?.attachments[0]?.storageKey;
  const mime = t.voiceMime ?? message?.attachments[0]?.mimeType;
  // Already in the group: its writer is at work, its text is waited for a moment before the sound is listened to a second time.
  if (!text && t.status === 'POSTED' && t.prepareTries <= 2) {
    await prisma.scriptureTurn.update({ where: { id }, data: { prepareAt: new Date(Date.now() - 90_000) } });
    return;
  }
  // The words are only written where the teacher has not already saved their own.
  const untouched = { id, voiceKey: t.voiceKey, checkedAt: t.checkedAt };
  if (!text && key && mime) {
    const object = await getObjectStream({ storageKey: key });
    const chunks: Buffer[] = [];
    if (object) for await (const chunk of object.body as AsyncIterable<Buffer>) chunks.push(Buffer.from(chunk));
    const heard = chunks.length ? await transcribeAudioOnly(Buffer.concat(chunks).toString('base64'), mime) : null;
    if (heard?.transcript.trim()) {
      text = heard.transcript;
      const other = await translateText(text).catch(() => null);
      const written = await prisma.scriptureTurn.updateMany({ where: untouched, data: { transcript: text, spokenLang: heard.detectedLanguage, translated: other?.translatedBody ?? null } });
      if (written.count && t.status === 'KEPT') void pushToPersonsLocalized([t.personId], (french) => ({ title: french ? '📖 Vos paroles sont écrites' : '📖 Your words are written', body: french ? 'Ouvrez le groupe, touchez le micro jaune et vérifiez-les avant votre heure.' : 'Open the group, tap the yellow microphone and check them before your time.', url: `/member/chats/group/${t.communityId}`, tag: `scripture-words-${t.id}` })).catch(() => {});
    }
  } else if (text && !t.translated) {
    const other = await translateText(text).catch(() => null);
    if (other) await prisma.scriptureTurn.updateMany({ where: untouched, data: { translated: other.translatedBody } });
  }
  // No written words after several tries: the questions come from the guide, so there are always questions.
  const source = text || (t.prepareTries >= GUIDE_AFTER_TRIES ? t.guide?.body : null);
  if (!source) return;
  const questions = await draftQuizQuestions({ text: `${t.scripture ? `Scripture: ${t.scripture}\n\n` : ''}${source}`, count: QUESTIONS });
  if (!questions || questions.length < QUESTIONS) return;
  await prisma.scriptureTurn.updateMany({ where: untouched, data: { questions: questions as unknown as Prisma.InputJsonValue } });
}

type QuizState = 'PREPARING' | 'OPEN' | 'CLOSED' | 'NONE';
function quizState(t: Pick<ScriptureTurn, 'questions' | 'prepareTries' | 'postedAt'>, now: Date): QuizState {
  if (now.getTime() > (t.postedAt?.getTime() ?? 0) + ANSWERS_OPEN_MS) return 'CLOSED';
  if (asQuestions(t.questions).length === QUESTIONS) return 'OPEN';
  return t.prepareTries >= PREPARE_TRIES ? 'NONE' : 'PREPARING';
}

/** Who may see and answer: whoever is in the group's chat. */
async function postedTurn(turnId: string, personId: string) {
  const t = await prisma.scriptureTurn.findUnique({ where: { id: turnId }, include: { person: { select: { name: true } } } });
  if (!t || t.status !== 'POSTED' || !(await hasConversationAccess(personId, t.communityId))) throw new ScriptureError('This teaching was not found.', 404);
  const card = t.cardMessageId ? await prisma.message.findUnique({ where: { id: t.cardMessageId }, select: { deletedAt: true } }) : null;
  if (!card || card.deletedAt) throw new ScriptureError('This teaching was not found.', 404);
  return t;
}

export async function quizFor(turnId: string, personId: string, now = new Date()) {
  const t = await postedTurn(turnId, personId);
  const questions = asQuestions(t.questions);
  const mine = await prisma.scriptureAnswer.findUnique({ where: { turnId_personId: { turnId, personId } } });
  const voice = t.voiceMessageId ? await prisma.messageAttachment.findFirst({ where: { messageId: t.voiceMessageId }, select: { id: true } }) : null;
  const given = mine ? await prisma.tokenEntry.findUnique({ where: { scriptureAnswerId: mine.id }, select: { amount: true } }) : null;
  const own = t.personId === personId;
  return {
    turnId: t.id,
    communityId: t.communityId,
    teacher: t.person.name,
    scripture: t.scripture,
    own,
    state: quizState(t, now),
    voice: voice ? { attachmentId: voice.id, messageId: t.voiceMessageId, durationMs: t.voiceMs } : null,
    questions: questions.map((q, i) => ({ textEn: q.textEn, textFr: q.textFr, options: q.options, ...(mine || own ? { correctIndex: q.correctIndex, ...(mine ? { chosen: (mine.choices as number[])[i] } : {}) } : {}) })),
    result: mine ? { correct: mine.correct, tokens: given ? given.amount.toNumber() : 0 } : null,
    rewards: { each: fixedRewardAt(SCRIPTURE_ANSWER_REWARD, blockAt(now)), allRight: fixedRewardAt(SCRIPTURE_ALL_RIGHT_REWARD, blockAt(now)) },
  };
}

export async function answerQuiz(turnId: string, personId: string, choices: number[], now = new Date()) {
  const t = await postedTurn(turnId, personId);
  if (t.personId === personId) throw new ScriptureError('This is your own teaching.', 403, 'OWN');
  const state = quizState(t, now);
  if (state !== 'OPEN') throw new ScriptureError(state === 'CLOSED' ? 'The 7 days to answer are over.' : 'The questions are not ready yet.', 409, state);
  const questions = asQuestions(t.questions);
  if (choices.length !== questions.length) throw new ScriptureError('Please answer all the questions.', 400, 'INCOMPLETE');
  const correct = questions.filter((q, i) => q.correctIndex === choices[i]).length;
  const block = blockAt(now);
  const started = await tokensStartAt();
  const wanted = started && started.getTime() <= now.getTime() ? round6(correct * fixedRewardAt(SCRIPTURE_ANSWER_REWARD, block) + (correct === questions.length ? fixedRewardAt(SCRIPTURE_ALL_RIGHT_REWARD, block) : 0)) : 0;
  try {
    await prisma.$transaction(async (tx) => {
      const answer = await tx.scriptureAnswer.create({ data: { turnId, personId, choices, correct, createdAt: now } });
      const tokens = wanted > 0 ? await capToBlock(tx, block, wanted) : 0;
      if (tokens <= 0) return;
      const entry = await tx.tokenEntry.create({ data: { personId, kind: 'EARNED', reason: 'SCRIPTURE_QUIZ', amount: new Prisma.Decimal(tokens), scriptureAnswerId: answer.id, correctAnswers: correct, blockNumber: block, createdAt: now } });
      await createShares(tx, { id: entry.id, amount: tokens, createdAt: now, blockNumber: block });
    });
  } catch (err) {
    // Tapped twice: the first answers count.
    if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
  }
  return quizFor(turnId, personId, now);
}

/** 200 for whoever teaches, once per teaching (decided by the founder on 27 December 2026). */
async function rewardTeacher(t: Pick<ScriptureTurn, 'id' | 'personId' | 'communityId'>, now: Date): Promise<void> {
  const started = await tokensStartAt();
  if (!started || started.getTime() > now.getTime()) return;
  const block = blockAt(now);
  const given = await prisma.$transaction(async (tx) => {
    if (await tx.tokenEntry.findUnique({ where: { scriptureTurnId: t.id }, select: { id: true } })) return 0;
    const tokens = await capToBlock(tx, block, fixedRewardAt(SCRIPTURE_TEACHER_REWARD, block));
    if (tokens <= 0) return 0;
    const entry = await tx.tokenEntry.create({ data: { personId: t.personId, kind: 'EARNED', reason: 'TEACHER_REWARD', amount: new Prisma.Decimal(tokens), scriptureTurnId: t.id, blockNumber: block, createdAt: now } });
    await createShares(tx, { id: entry.id, amount: tokens, createdAt: now, blockNumber: block });
    return tokens;
  });
  if (given > 0) {
    void pushToPersonsLocalized([t.personId], (french) => ({ title: french ? '👑 Merci d’avoir enseigné' : '👑 Thank you for teaching', body: french ? `Vous recevez ${given} points King's Token.` : `You receive ${given} King's Token points.`, url: `/member/chats/group/${t.communityId}`, tag: `scripture-reward-${t.id}` })).catch(() => {});
  }
}

// ---------------------------------------------------------------- the card: the leaders' card, with the questions

export interface ScriptureQuizInfo {
  turnId: string;
  /** The attachment of the teaching's voice message (a phone that played it to the end opens the questions at once). */
  voiceId: string | null;
  /** For their photo on the card. */
  teacher: { personId: string; photoUrl: string | null; sex: 'MALE' | 'FEMALE' | null };
  state: QuizState;
  answered: number;
  mine: { correct: number; tokens: number } | null;
  /** Everyone who answered, with their score and King's Tokens (the founder, 27 December 2026: everybody sees them). */
  people: { personId: string; name: string; photoUrl: string | null; correct: number; tokens: number }[];
}

export async function scriptureCards(viewerId: string, messageIds: string[], lang: 'en' | 'fr' = 'en', now = new Date()) {
  const out = new Map<string, { teacherName: string; topic: string; total: number; counts: Record<Level, number>; raters: { personId: string; name: string; photoUrl: string | null; level: Level; isCoordinator?: boolean }[]; myLevel: Level | null; coordinator: { name: string; level: Level } | null; isOwnTeaching: boolean; canRate: boolean; quiz: ScriptureQuizInfo }>();
  if (messageIds.length === 0) return out;
  const who = { select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true, sex: true } } as const;
  const turns = await prisma.scriptureTurn.findMany({ where: { cardMessageId: { in: messageIds } }, include: { person: who, remarks: { include: { person: who }, orderBy: { updatedAt: 'desc' } }, answers: { include: { person: who }, orderBy: [{ correct: 'desc' }, { createdAt: 'asc' }] } } });
  if (turns.length === 0) return out;
  const admins = new Set((await prisma.user.findMany({ where: { role: 'ADMIN', active: true, personId: { not: null } }, select: { personId: true } })).map((u) => u.personId!));
  const entries = new Map((await prisma.tokenEntry.findMany({ where: { scriptureAnswerId: { in: turns.flatMap((t) => t.answers.map((a) => a.id)) } }, select: { scriptureAnswerId: true, amount: true } })).map((e) => [e.scriptureAnswerId!, e.amount.toNumber()]));
  const voices = new Map((await prisma.messageAttachment.findMany({ where: { messageId: { in: turns.flatMap((t) => (t.voiceMessageId ? [t.voiceMessageId] : [])) } }, select: { id: true, messageId: true } })).map((a) => [a.messageId, a.id]));
  for (const t of turns) {
    const counts = emptyCounts();
    const raters = t.remarks.filter((r) => (LEVELS as readonly string[]).includes(r.level)).map((r) => {
      counts[r.level as Level] += 1;
      return { personId: r.personId, name: r.person.name, photoUrl: profilePhotoPath(r.person), level: r.level as Level, ...(admins.has(r.personId) ? { isCoordinator: true } : {}) };
    });
    raters.sort((a, b) => Number(Boolean(b.isCoordinator)) - Number(Boolean(a.isCoordinator)));
    const chief = raters.find((r) => r.isCoordinator);
    const own = t.personId === viewerId;
    const people = t.answers.map((a) => ({ personId: a.personId, name: a.person.name, photoUrl: profilePhotoPath(a.person), correct: a.correct, tokens: entries.get(a.id) ?? 0 }));
    const mine = people.find((p) => p.personId === viewerId);
    out.set(t.cardMessageId!, {
      teacherName: t.person.name,
      topic: t.scripture || (lang === 'fr' ? 'la parole de Dieu' : 'the word of God'),
      total: raters.length,
      counts,
      raters,
      myLevel: raters.find((r) => r.personId === viewerId)?.level ?? null,
      coordinator: chief ? { name: chief.name, level: chief.level } : null,
      isOwnTeaching: own,
      canRate: !own,
      quiz: { turnId: t.id, voiceId: voices.get(t.voiceMessageId ?? '') ?? null, teacher: { personId: t.personId, photoUrl: profilePhotoPath(t.person), sex: t.person.sex }, state: quizState(t, now), answered: people.length, mine: mine ? { correct: mine.correct, tokens: mine.tokens } : null, people },
    });
  }
  return out;
}

/** A remark on a scripture teaching's card; null when the card is not one of these (it is then a leader's teaching). */
export async function remark(personId: string, messageId: string, level: Level | null): Promise<boolean> {
  const t = await prisma.scriptureTurn.findUnique({ where: { cardMessageId: messageId }, select: { id: true } });
  if (!t) return false;
  const turn = await postedTurn(t.id, personId);
  if (turn.personId === personId) throw new ScriptureError('You cannot rate your own teaching.', 403, 'OWN_TEACHING');
  if (level === null) await prisma.scriptureRemark.deleteMany({ where: { turnId: t.id, personId } });
  else await prisma.scriptureRemark.upsert({ where: { turnId_personId: { turnId: t.id, personId } }, create: { turnId: t.id, personId, level }, update: { level } });
  // The teacher is told that remarks came, at most once in half an hour, never by whom.
  if (level !== null && (await claim(`scr:rated:${t.id}:${Math.floor(Date.now() / (30 * MIN))}`))) {
    void pushToPersonsLocalized([turn.personId], (french) => ({ title: french ? '📖 On a réagi à votre enseignement' : '📖 Your teaching received a remark', body: turn.scripture || (french ? 'Ouvrez le groupe pour voir.' : 'Open the group to see it.'), url: `/member/chats/group/${turn.communityId}`, tag: `scripture-rated-${t.id}` })).catch(() => {});
  }
  return true;
}

// ---------------------------------------------------------------- the clock: posting, reminding

/** Kept recordings whose time has come go into the group. */
export async function postDueTurns(now = new Date()): Promise<number> {
  const due = await prisma.scriptureTurn.findMany({ where: { status: 'KEPT', held: false, startsAt: { lte: now, gt: new Date(now.getTime() - 3 * 24 * HOUR) } }, orderBy: { startsAt: 'asc' }, select: { id: true } });
  let posted = 0;
  for (const d of due) if (await postTurn(d.id, now).catch((err) => { console.error('[scripture] could not post', { turn: d.id, error: String(err?.message ?? err).slice(0, 200) }); return false; })) posted += 1;
  return posted;
}

/**
 * The reminders of each person's next teaching, on their phone (never a message in their private chat): at 6 in the morning every
 * second day before it, the day before and on the day; two hours before; and at the very time, "it is your time".
 */
export async function remindTurns(now = new Date()): Promise<number> {
  let sent = 0;
  const { dateKey, minute } = cameroonParts(now);
  const morning = minute >= REMIND_MORNING * 60 && minute < REMIND_MORNING * 60 + 30;
  const waiting = await prisma.scriptureTurn.findMany({ where: { status: 'PLANNED', startsAt: { gt: new Date(now.getTime() - HOUR) } }, orderBy: { startsAt: 'asc' }, include: { guide: { select: { scriptureFr: true } } } });
  const next = new Map<string, (typeof waiting)[number]>();
  for (const t of waiting) if (!next.has(t.personId)) next.set(t.personId, t);
  for (const t of next.values()) {
    const url = `/member/chats/group/${t.communityId}`;
    const left = t.startsAt.getTime() - now.getTime();
    const push = async (title: (french: boolean) => string, body: (french: boolean) => string, urgent = false) => {
      await pushToPersonsLocalized([t.personId], (french) => ({ title: title(french), body: body(french), url, tag: `scripture-turn-${t.personId}`, ...(urgent ? { urgent: true } : {}) })).catch(() => {});
      sent += 1;
    };
    const named = (french: boolean) => (french && t.guide?.scriptureFr) || t.scripture;
    const what = (french: boolean) => (named(french) ? `${named(french)}. ` : '');
    if (left <= 0) {
      if (await claim(`scr:now:${t.id}:${t.startsAt.getTime()}`)) await push((fr) => (fr ? '📖 C’est votre heure !' : '📖 It is your time!'), (fr) => `${what(fr)}${fr ? 'Ouvrez le groupe et enregistrez votre enseignement.' : 'Open the group and record your teaching.'}`, true);
    } else if (left <= REMIND_BEFORE_MS) {
      if (await claim(`scr:soon:${t.id}:${t.startsAt.getTime()}`)) await push((fr) => (fr ? `📖 Vous enseignez à ${timeOf(t.startsAt, true)}` : `📖 You teach at ${timeOf(t.startsAt, false)}`), (fr) => `${what(fr)}${fr ? 'Préparez-vous : un endroit calme, le téléphone chargé, les données allumées.' : 'Get ready: a quiet place, your phone charged, your data on.'}`, true);
    } else if (morning) {
      // Days between today and the teaching, by the Cameroon calendar.
      const days = Math.round((Date.parse(`${cameroonParts(t.startsAt).dateKey}T00:00:00Z`) - Date.parse(`${dateKey}T00:00:00Z`)) / (24 * HOUR));
      if (days !== 0 && days % 2 === 0) continue;
      if (!(await claim(`scr:rem:${t.id}:${dateKey}`))) continue;
      const when = (fr: boolean) => (days === 0 ? (fr ? `aujourd’hui à ${timeOf(t.startsAt, true)}` : `today at ${timeOf(t.startsAt, false)}`) : days === 1 ? (fr ? `demain à ${timeOf(t.startsAt, true)}` : `tomorrow at ${timeOf(t.startsAt, false)}`) : `${fr ? 'le' : 'on'} ${whenOf(t.startsAt, fr)}`);
      await push((fr) => `📖 ${named(fr) || (fr ? 'Votre enseignement' : 'Your teaching')}`, (fr) => `${fr ? 'Vous enseignez' : 'You teach'} ${when(fr)}. ${fr ? 'Lisez votre guide et méditez.' : 'Read your guide and meditate.'}`);
    }
  }
  return sent;
}

/** Every new teacher also gets this second message about the yellow microphone, after their dates (the founder, 31 December 2026).
 *  This sends it to whoever has a day to come and has not had it: once per person, ever. */
export async function tellTeachersOfYellowButton(now = new Date()): Promise<number> {
  const turns = await prisma.scriptureTurn.findMany({
    where: { status: { in: ['PLANNED', 'KEPT'] }, startsAt: { gt: now }, guideId: { not: null } },
    orderBy: { startsAt: 'asc' },
    select: { personId: true, communityId: true, program: { select: { createdByPersonId: true } } },
  });
  const first = new Map<string, (typeof turns)[number]>();
  for (const t of turns) if (!first.has(t.personId)) first.set(t.personId, t);
  let told = 0;
  for (const t of first.values()) if (await tellYellowButton(t.program.createdByPersonId, t.personId, t.communityId)) told += 1;
  if (told) console.log(`[scripture] teachers told of the yellow microphone: ${told}`);
  return told;
}

/** The message about the yellow microphone to one teacher, unless they have it already. Says whether it was sent. */
export async function tellYellowButton(fromPersonId: string, personId: string, communityId: string): Promise<boolean> {
  if (fromPersonId === personId) return false;
  // The words only this message has, in either language (the plan's own message names the button differently).
  const had = await prisma.privateMessage.findFirst({
    where: {
      senderPersonId: fromPersonId,
      OR: [{ body: { contains: '*yellow microphone* at the bottom' } }, { body: { contains: '*micro jaune* en bas' } }],
      conversationId: (await getOrCreatePrivateConversation(personId, { type: 'PERSON', personId: fromPersonId })).id,
    },
    select: { id: true },
  });
  if (had || !(await claim(`scr:note:yellow:${personId}`))) return false;
  const person = await prisma.person.findUnique({ where: { id: personId }, select: { name: true, sex: true } });
  if (!person) return false;
  const french = isFrench((await languagesOf([personId])).get(personId));
  const group = await prisma.community.findUnique({ where: { id: communityId }, select: { name: true } });
  return sendPrivateNotice(fromPersonId, personId, yellowButtonNote(french, greetingFor(french, person.name, person.sex), group?.name ?? '')).catch(() => false);
}

export function yellowButtonNote(french: boolean, greeting: string, group: string): string {
  return french
    ? `${greeting}\n\nDans « ${group} », vous avez maintenant un *micro jaune* en bas, à côté du micro bleu. Il n’est visible que par vous.\n\n*Si votre heure tombe mal* (vous ne serez pas disponible) : enregistrez à l’avance. Touchez le micro *jaune*, puis « Commencer à enregistrer », enseignez, touchez la flèche ↑, puis « Le garder pour… ». Il part tout seul dans le groupe à votre heure.\n\n*Si vous êtes disponible à votre heure* : touchez le micro *bleu* normal, enseignez, puis touchez la flèche ↑. Il part tout de suite dans le groupe.\n\nSi vous ne voyez pas le micro jaune, fermez l’application et rouvrez-la.`
    : `${greeting}\n\nIn “${group}”, you now have a *yellow microphone* at the bottom, beside the blue one. Only you see it.\n\n*If your time will clash with something:* record before. Tap the *yellow* microphone, then “Start recording”, teach, tap the arrow ↑, then “Keep it for…”. It goes to the group by itself at your time.\n\n*If you are free at your time:* tap the normal *blue* microphone, teach, then tap the arrow ↑. It goes to the group at once.\n\nIf you do not see the yellow microphone, close the app and open it again.`;
}

export function startScriptureLoop(): void {
  setTimeout(() => void tellTeachersOfYellowButton().catch((err) => console.error('[scripture] could not tell the teachers', { error: String(err?.message ?? err).slice(0, 200) })), 45_000).unref();
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await postDueTurns();
      await remindTurns();
      void prepareDue().catch(() => {});
    } catch (err) {
      console.error('[scripture] tick failed', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), 20_000).unref();
  setInterval(() => void tick(), 30_000).unref();
}
