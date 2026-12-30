import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { getHeadquartersCommunityId } from './tree';
import { getOrCreateConversation } from './communityConversation';
import { isCentralAdminPerson } from './centralAdmin';
import { isCommunityAdministrator } from './leadership';
import { centralAdminPerson } from './trainingWelcome';
import { profilePhotoPath } from './profilePhoto';
import { communityAudience } from './presence';
import { pushToPersonsLocalized } from './pushLocalized';
import { ensureShippedClinicBooks } from './shippedClinicBook';
import { tokensStartAt } from './tokens';
import { createShares } from './tokenShares';
import { visitorStats } from './dailyShareStats';
import { cardJpeg } from './photoCard';
import { blockOfDay, capToBlock, rewardPerAnswer, round6, teacherRewardAt } from './tokenProtocol';
import { backfillShares } from './tokenShares';

// ---------------------------------------------------------------------------
// Dominion Clinic daily teaching. The month's book has one teaching a day (hook title, teaching, steps, Today, Remember, Say,
// Share, Source) and five questions with A, B or C. Every morning the day's card goes into the Headquarters assembly:
//  - after the oral teaching (from 7:00 am Cameroon time): the teacher taps "Teaching finished: post today's reading";
//  - at 7:20 am when nobody taught (no voice note in Headquarters since 6:45);
//  - 20 minutes after the last voice note when the teacher forgot to tap (the safety net).
// Members read it and answer the five questions ONCE, within 7 days of the card. There is no pass mark: the score becomes King's
// Tokens, by the King's Token protocol (lib/tokenProtocol.ts): in the block of the teaching's day, 2 per correct answer in the
// first 72 hours after the card, then 1, both halving every 1,461 blocks. The answers and their reasons are never sent before
// the person has answered. Wording is kept exactly as written in the book.
// ---------------------------------------------------------------------------

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** Cameroon is UTC+1 all year (no summer time). */
const CAMEROON_OFFSET_MS = 1 * HOUR;
export const TEACHING_FROM_MINUTE = 6 * 60 + 45; // voice notes from 6:45 count as the morning teaching
export const AUTO_POST_MINUTE = 7 * 60 + 20; // 7:20 am
export const SAFETY_NET_MIN = 20;
export const DOUBLE_FOR_MS = 72 * HOUR;
export const OPEN_FOR_MS = 7 * DAY;
export const QUESTIONS_PER_DAY = 5;

export type Choice = 'A' | 'B' | 'C';
export interface ReadingQuestion { text: string; options: Record<Choice, string> }
export interface ReadingAnswer { correct: Choice; why: string }
export interface ParsedDay {
  dayNumber: number;
  date: Date;
  dateLine: string;
  hookTitle: string;
  body: string;
  questions: ReadingQuestion[];
  answers: ReadingAnswer[];
}

const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

/** The rating shown next to a score of the five questions. */
export function scoreLabel(correct: number): 'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'KEEP_GOING' | 'POOR' {
  if (correct >= 5) return 'EXCELLENT';
  if (correct === 4) return 'VERY_GOOD';
  if (correct === 3) return 'GOOD';
  if (correct >= 1) return 'KEEP_GOING';
  return 'POOR';
}

/**
 * Reads the plain-text source of a month's book (the format of dominion_clinic_month1_days_source.md) into its days. Throws when a
 * day is not complete (a title, five questions with A, B and C, five answers and five reasons), so a broken file is never loaded.
 */
export function parseBook(source: string): ParsedDay[] {
  const text = source.replace(/\r\n/g, '\n');
  const header = /^\*\*DAY (\d+) \| ([A-Z]+), (\d{1,2}) ([A-Z]+) (\d{4})\*\*\s*$/gm;
  const starts: { index: number; match: RegExpExecArray }[] = [];
  for (let m = header.exec(text); m; m = header.exec(text)) starts.push({ index: m.index, match: m });
  return starts.map(({ index, match }, i) => {
    const chunk = text.slice(index + match[0].length, i + 1 < starts.length ? starts[i + 1].index : text.length);
    const lines = chunk.split('\n');
    const dayNumber = Number(match[1]);
    const month = MONTHS.indexOf(match[4]);
    if (month < 0) throw new Error(`Day ${dayNumber}: unknown month ${match[4]}`);
    const date = new Date(Date.UTC(Number(match[5]), month, Number(match[3])));
    const titleAt = lines.findIndex((l) => /^# /.test(l));
    if (titleAt < 0) throw new Error(`Day ${dayNumber}: no title`);
    const hookTitle = lines[titleAt].replace(/^# /, '').trim();
    const questionsAt = lines.findIndex((l) => l.trim() === '**Five questions**');
    if (questionsAt < 0) throw new Error(`Day ${dayNumber}: no questions`);
    const body = lines.slice(titleAt + 1, questionsAt).join('\n').trim();

    const questions: ReadingQuestion[] = [];
    let current: { text: string; options: Partial<Record<Choice, string>> } | null = null;
    let answersLine = '';
    let whyLine = '';
    for (const raw of lines.slice(questionsAt + 1)) {
      const line = raw.trimEnd();
      const q = /^(\d)\.\s+(.+)$/.exec(line);
      const o = /^\s+([ABC])\.\s+(.+)$/.exec(line);
      if (/^\*Answers:/.test(line.trim())) answersLine = line.trim();
      else if (/^\*Why:/.test(line.trim())) whyLine = line.trim();
      else if (q) {
        if (current) questions.push(current as ReadingQuestion);
        current = { text: q[2].trim(), options: {} };
      } else if (o && current) current.options[o[1] as Choice] = o[2].trim();
    }
    if (current) questions.push(current as ReadingQuestion);
    if (questions.length !== QUESTIONS_PER_DAY || questions.some((x) => !x.options.A || !x.options.B || !x.options.C)) {
      throw new Error(`Day ${dayNumber}: expected 5 questions with A, B and C`);
    }

    const correct = [...answersLine.matchAll(/(\d)\s+([ABC])/g)].map((m) => m[2] as Choice);
    const whyText = whyLine.replace(/^\*Why:\s*/, '').replace(/\*$/, '');
    const whys: string[] = [];
    for (let n = 1; n <= QUESTIONS_PER_DAY; n++) {
      const from = whyText.search(new RegExp(`(^|\\s)${n}\\.\\s`));
      const next = n < QUESTIONS_PER_DAY ? whyText.search(new RegExp(`\\s${n + 1}\\.\\s`)) : whyText.length;
      if (from < 0 || next < 0 || next < from) throw new Error(`Day ${dayNumber}: reason ${n} not found`);
      whys.push(whyText.slice(from, next).replace(new RegExp(`^\\s*${n}\\.\\s`), '').trim());
    }
    if (correct.length !== QUESTIONS_PER_DAY) throw new Error(`Day ${dayNumber}: expected 5 answers`);
    return {
      dayNumber,
      date,
      dateLine: `Day ${dayNumber} | ${cap(match[2])}, ${Number(match[3])} ${cap(match[4])} ${match[5]}`,
      hookTitle,
      body,
      questions,
      answers: correct.map((c, k) => ({ correct: c, why: whys[k] })),
    };
  });
}
const cap = (w: string) => w.charAt(0) + w.slice(1).toLowerCase();

// ---------------------------------------------------------------- loading the book

interface Book {
  file: string;
  bookTitle: string;
  frFile?: string;
  bookTitleFr: string;
  /** The answers and reasons kept apart, sealed (this repository is public and a month is posted day by day): see withSealedAnswers. */
  answersFile?: string;
  frAnswersFile?: string;
}

/** The months' books shipped with the app: the file, and the name of the book. */
export const BOOKS: Book[] = [
  {
    file: 'dominion-clinic-month-1/dominion_clinic_month1_days_source.md',
    bookTitle: 'Dominion Clinic, December 2026',
    // The French edition: the same days, in the same layout (the day headers and the "Five questions", "Answers" and "Why"
    // markers stay as in the English file), with the same correct letters.
    frFile: 'dominion-clinic-month-1/dominion_clinic_month1_days_source_fr.md',
    bookTitleFr: 'Clinique de la Domination, décembre 2026',
  },
  {
    file: 'dominion-clinic-month-2/dominion_clinic_month2_days_source.md',
    bookTitle: 'Dominion Clinic, January 2027',
    bookTitleFr: 'Clinique de la Domination, janvier 2027',
    answersFile: 'dominion-clinic-month-2/answers.enc',
    frFile: 'dominion-clinic-month-2/dominion_clinic_month2_days_source_fr.md',
    frAnswersFile: 'dominion-clinic-month-2/answers_fr.enc',
  },
];

/**
 * Puts each day's "*Answers: ...*" and "*Why: ...*" lines back into a book whose answers are sealed (AES-256-GCM; the key is the
 * server's CLINIC_ANSWERS_KEY setting, never in the repository). The sealed text is {"1": the lines of day 1, ...}. Null when there is
 * no key or it does not open the file: that month is then not loaded at all, rather than loaded without its answers.
 */
export function withSealedAnswers(source: string, sealed: string, key = process.env.CLINIC_ANSWERS_KEY): string | null {
  if (!key) return null;
  let answers: Record<string, string>;
  try {
    const data = Buffer.from(sealed.trim(), 'base64');
    const open = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key.trim(), 'base64'), data.subarray(0, 12));
    open.setAuthTag(data.subarray(12, 28));
    answers = JSON.parse(Buffer.concat([open.update(data.subarray(28)), open.final()]).toString('utf8'));
  } catch {
    return null;
  }
  // The file may begin straight at Day 1 or with a heading before it; only the parts that are days get answers.
  const parts = source.replace(/\r\n/g, '\n').split(/(?=^\*\*DAY \d+ \|)/m);
  return parts
    .map((part) => {
      const day = /^\*\*DAY (\d+) \|/.exec(part);
      return day ? `${part}\n${answers[day[1]] ?? ''}\n\n` : part;
    })
    .join('');
}

const FR_DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const FR_MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

/** "Jour 2 | Mercredi 2 décembre 2026" for a French reader; the English line otherwise. */
export function dateLineFor(r: { dayNumber: number; date: Date; dateLine: string }, lang: 'en' | 'fr'): string {
  if (lang !== 'fr') return r.dateLine;
  const d = r.date;
  const day = d.getUTCDate();
  const weekday = FR_DAYS[d.getUTCDay()];
  return `Jour ${r.dayNumber} | ${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${day === 1 ? '1er' : day} ${FR_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** The book's name in the reader's language. */
export function bookTitleFor(bookTitle: string, lang: 'en' | 'fr'): string {
  if (lang !== 'fr') return bookTitle;
  return BOOKS.find((b) => b.bookTitle === bookTitle)?.bookTitleFr ?? bookTitle;
}

function findFile(relative: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), relative),
    path.resolve(process.cwd(), '..', relative),
    path.resolve(__dirname, '../../..', relative),
    path.resolve(__dirname, '../../../..', relative),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/** The book with its sealed answers put back, or null when they cannot be opened. */
function openAnswers(source: string, sealedFile: string): string | null {
  const file = findFile(sealedFile);
  return file ? withSealedAnswers(source, fs.readFileSync(file, 'utf8')) : null;
}

/**
 * Puts every day of the shipped books in the database. A day that already exists keeps its posting record; its text is refreshed
 * from the book only while it has not been posted yet (so a correction before the day reaches everyone, never after).
 */
export async function loadShippedBooks(): Promise<number> {
  let loaded = 0;
  for (const book of BOOKS) {
    const file = findFile(book.file);
    if (!file) {
      console.warn('[daily-readings] book file not found', { file: book.file });
      continue;
    }
    let source = fs.readFileSync(file, 'utf8');
    if (book.answersFile) {
      const opened = openAnswers(source, book.answersFile);
      if (!opened) {
        console.warn('[daily-readings] the answers of this book could not be opened; it is not loaded', { book: book.bookTitle });
        continue;
      }
      source = opened;
    }
    const english = parseBook(source);
    for (const day of english) {
      const data = {
        dayNumber: day.dayNumber,
        bookTitle: book.bookTitle,
        dateLine: day.dateLine,
        hookTitle: day.hookTitle,
        body: day.body,
        questions: day.questions as unknown as Prisma.InputJsonValue,
        answers: day.answers as unknown as Prisma.InputJsonValue,
      };
      const existing = await prisma.dailyReading.findUnique({ where: { date: day.date }, select: { id: true, postedAt: true } });
      if (!existing) {
        await prisma.dailyReading.create({ data: { ...data, date: day.date } }).catch((err) => {
          if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
        });
        loaded++;
      } else if (!existing.postedAt) {
        await prisma.dailyReading.update({ where: { id: existing.id }, data });
      }
    }
    if (book.frFile) await loadFrench(book.frFile, english, book.frAnswersFile);
  }
  return loaded;
}

/**
 * Puts the French edition next to the English one (also on days already posted: the English stays as it is). A French day is
 * used only when its correct letters are the same as the English day's, since the score is counted on the English answers.
 */
async function loadFrench(relative: string, english: ParsedDay[], sealedAnswers?: string): Promise<number> {
  const file = findFile(relative);
  if (!file) return 0;
  let days: ParsedDay[];
  try {
    const source = fs.readFileSync(file, 'utf8');
    const whole = sealedAnswers ? openAnswers(source, sealedAnswers) : source;
    if (!whole) {
      console.warn('[daily-readings] the answers of the French edition could not be opened; it is not loaded', { file: relative });
      return 0;
    }
    days = parseBook(whole);
  } catch (err) {
    console.error('[daily-readings] the French edition could not be read', { error: err instanceof Error ? err.message : String(err) });
    return 0;
  }
  let done = 0;
  for (const fr of days) {
    const en = english.find((d) => d.dayNumber === fr.dayNumber && d.date.getTime() === fr.date.getTime());
    if (!en || en.answers.some((a, i) => a.correct !== fr.answers[i].correct)) {
      console.warn('[daily-readings] French day left out: its date or correct answers differ from the English', { day: fr.dayNumber });
      continue;
    }
    const updated = await prisma.dailyReading.updateMany({
      where: { date: fr.date },
      data: {
        hookTitleFr: fr.hookTitle,
        bodyFr: fr.body,
        questionsFr: fr.questions as unknown as Prisma.InputJsonValue,
        answersFr: fr.answers as unknown as Prisma.InputJsonValue,
      },
    });
    done += updated.count;
  }
  if (done > 0) console.info('[daily-readings] French days ready', { count: done });
  return done;
}

// ---------------------------------------------------------------- posting the card

/** The calendar day in Cameroon at this moment, as midnight UTC of that date (how DailyReading.date is stored). */
export function cameroonDay(now: Date): Date {
  const local = new Date(now.getTime() + CAMEROON_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
}
/** That day at hh:mm Cameroon time, as a real moment. */
export function cameroonTime(day: Date, minuteOfDay: number): Date {
  return new Date(day.getTime() + minuteOfDay * MIN - CAMEROON_OFFSET_MS);
}

async function headquartersConversation() {
  const hq = await getHeadquartersCommunityId();
  if (!hq) return null;
  const conversation = await getOrCreateConversation(hq);
  return { communityId: hq, conversationId: conversation.id };
}

/** The last voice note sent in Headquarters this morning (from 6:45 Cameroon time), if any. */
async function lastMorningVoiceNote(conversationId: string, day: Date, now: Date): Promise<Date | null> {
  const last = await prisma.message.findFirst({
    where: {
      conversationId,
      kind: 'USER',
      deletedAt: null,
      createdAt: { gte: cameroonTime(day, TEACHING_FROM_MINUTE), lte: now },
      attachments: { some: { mimeType: { startsWith: 'audio/' } } },
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return last?.createdAt ?? null;
}

export type PostVia = 'TEACHER' | 'AUTO' | 'SAFETY';

/** Posts one day's card in Headquarters (once: a second call does nothing) and tells the members. */
export async function postReading(readingId: string, via: PostVia, byPersonId: string | null, now = new Date()): Promise<boolean> {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId } });
  if (!reading || reading.postedAt) return false;
  const hq = await headquartersConversation();
  if (!hq) return false;
  const sender = (await centralAdminPerson())?.id ?? byPersonId;
  if (!sender) return false;
  // Claim the day first, so two servers or two taps can never post it twice.
  const claimed = await prisma.dailyReading.updateMany({ where: { id: readingId, postedAt: null }, data: { postedAt: now, postedVia: via, postedByPersonId: byPersonId } });
  if (claimed.count === 0) return false;
  try {
    const message = await prisma.message.create({ data: { conversationId: hq.conversationId, senderPersonId: sender, kind: 'DAILY_READING', createdAt: now } });
    await prisma.dailyReading.update({ where: { id: readingId }, data: { messageId: message.id } });
  } catch (err) {
    await prisma.dailyReading.update({ where: { id: readingId }, data: { postedAt: null, postedVia: null, postedByPersonId: null } });
    throw err;
  }
  await awardTeacherReward(readingId, now).catch((err) => console.error('[daily] could not give the teacher\'s reward', err));
  const audience = await communityAudience(hq.communityId);
  // Each member's phone alert in their own language (the French title once the French edition is in): the day's title and the
  // short opening of the teaching. King's Tokens are not mentioned in the alert.
  void pushToPersonsLocalized(audience.map((a) => a.personId).filter((id) => id !== byPersonId), (french) =>
    french
      ? {
          title: `📖 Jour ${reading.dayNumber} : ${reading.hookTitleFr ?? reading.hookTitle}`,
          body: excerptOf(reading.bodyFr && reading.hookTitleFr ? reading.bodyFr : reading.body, 180),
          url: `/member/daily/${reading.id}`,
          tag: `daily-${reading.id}`,
        }
      : {
          title: `📖 Day ${reading.dayNumber}: ${reading.hookTitle}`,
          body: excerptOf(reading.body, 180),
          url: `/member/daily/${reading.id}`,
          tag: `daily-${reading.id}`,
        },
  );
  return true;
}

/**
 * The morning rule, run every minute or so: today's card is posted at 7:20 when nobody taught, or 20 minutes after the last
 * voice note when there was a teaching and nobody tapped "Teaching finished". An earlier day that was never posted (the server
 * was down) is posted at once, so no day is lost.
 */
export async function postDueReadings(now = new Date()): Promise<number> {
  const today = cameroonDay(now);
  const due = await prisma.dailyReading.findMany({ where: { postedAt: null, date: { lte: today } }, orderBy: { date: 'asc' }, select: { id: true, date: true } });
  if (due.length === 0) return 0;
  const hq = await headquartersConversation();
  if (!hq) return 0;
  let posted = 0;
  for (const r of due) {
    if (r.date.getTime() < today.getTime()) {
      if (await postReading(r.id, 'AUTO', null, now)) posted++;
      continue;
    }
    if (now.getTime() < cameroonTime(today, AUTO_POST_MINUTE).getTime()) continue;
    const lastVoice = await lastMorningVoiceNote(hq.conversationId, today, now);
    if (!lastVoice) {
      if (await postReading(r.id, 'AUTO', null, now)) posted++;
    } else if (now.getTime() >= lastVoice.getTime() + SAFETY_NET_MIN * MIN) {
      if (await postReading(r.id, 'SAFETY', null, now)) posted++;
    }
  }
  return posted;
}

/** Who may tap "Teaching finished: post today's reading" (from 6:45 only): the central admin, a Headquarters administrator, or whoever taught this morning. */
export async function canPostToday(personId: string, now = new Date()): Promise<boolean> {
  // Nobody can post the day before the morning teaching has started (6:45), so it is never posted early by mistake.
  if (now.getTime() < cameroonTime(cameroonDay(now), TEACHING_FROM_MINUTE).getTime()) return false;
  const hq = await headquartersConversation();
  if (!hq) return false;
  if (await isCentralAdminPerson(personId)) return true;
  if (await isCommunityAdministrator(personId, hq.communityId)) return true;
  const today = cameroonDay(now);
  const taught = await prisma.message.findFirst({
    where: { conversationId: hq.conversationId, senderPersonId: personId, kind: 'USER', deletedAt: null, createdAt: { gte: cameroonTime(today, TEACHING_FROM_MINUTE) }, attachments: { some: { mimeType: { startsWith: 'audio/' } } } },
    select: { id: true },
  });
  return Boolean(taught);
}

/** What the Headquarters chat shows the viewer about today's reading: whether it is waiting, and whether they may post it. */
export async function todayState(personId: string, now = new Date()) {
  const reading = await prisma.dailyReading.findUnique({ where: { date: cameroonDay(now) }, select: { id: true, dayNumber: true, hookTitle: true, postedAt: true } });
  const headquartersCommunityId = await getHeadquartersCommunityId();
  if (!reading) return { reading: null, canPost: false, headquartersCommunityId };
  return {
    reading: { id: reading.id, dayNumber: reading.dayNumber, hookTitle: reading.hookTitle, posted: Boolean(reading.postedAt) },
    canPost: !reading.postedAt && (await canPostToday(personId, now)),
    // The button shows only in this chat.
    headquartersCommunityId,
  };
}

export class DailyReadingError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

/** The teacher's tap: posts today's card now. */
export async function postTodayByTeacher(personId: string, now = new Date()) {
  const reading = await prisma.dailyReading.findUnique({ where: { date: cameroonDay(now) }, select: { id: true, postedAt: true } });
  if (!reading) throw new DailyReadingError('There is no reading for today.', 404, 'NO_READING');
  if (reading.postedAt) throw new DailyReadingError('Today\'s reading is already posted.', 409, 'ALREADY_POSTED');
  if (!(await canPostToday(personId, now))) throw new DailyReadingError('Only the person who taught, or an administrator, can post it.', 403, 'NOT_ALLOWED');
  await postReading(reading.id, 'TEACHER', personId, now);
  return { id: reading.id };
}

// ---------------------------------------------------------------- reading and answering

const asQuestions = (v: Prisma.JsonValue) => v as unknown as ReadingQuestion[];
const asAnswers = (v: Prisma.JsonValue) => v as unknown as ReadingAnswer[];
const num = (d: Prisma.Decimal | null | undefined) => (d ? d.toNumber() : 0);

/** What one correct answer to this day earns: early (first 72 hours) and normal, in the block of the teaching's day. */
export function dayRates(date: Date) {
  const block = blockOfDay(date);
  return { block, early: rewardPerAnswer('DAILY_EARLY', block), normal: rewardPerAnswer('DAILY_NORMAL', block) };
}

function windows(postedAt: Date) {
  return { doubleUntil: new Date(postedAt.getTime() + DOUBLE_FOR_MS), openUntil: new Date(postedAt.getTime() + OPEN_FOR_MS) };
}

const LETTERS: Choice[] = ['A', 'B', 'C'];

/**
 * The order in which this member sees one question's options (decided by the central admin on 3 December 2026): each member
 * gets their own order, always the same for them, so "the answer is B" cannot be passed around. Position i shows the original
 * option order[i]; answers are stored with the original letters, so scores and records do not change.
 */
export function optionOrder(personId: string, readingId: string, question: number): Choice[] {
  const bytes = crypto.createHash('sha256').update(`${personId}:${readingId}:${question}`).digest();
  const order = [...LETTERS];
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = bytes[i] % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** The questions as this member sees them. */
function questionsFor(personId: string, readingId: string, questions: ReadingQuestion[]): ReadingQuestion[] {
  return questions.map((q, qi) => {
    const order = optionOrder(personId, readingId, qi);
    return { text: q.text, options: { A: q.options[order[0]], B: q.options[order[1]], C: q.options[order[2]] } };
  });
}

/** A letter this member saw, as the original letter. */
const toOriginal = (personId: string, readingId: string, qi: number, shown: Choice): Choice => optionOrder(personId, readingId, qi)[LETTERS.indexOf(shown)] ?? shown;
/** An original letter, as this member sees it. */
const toShown = (personId: string, readingId: string, qi: number, original: Choice): Choice => LETTERS[optionOrder(personId, readingId, qi).indexOf(original)] ?? original;

function pick(reading: { hookTitle: string; body: string; questions: Prisma.JsonValue; answers: Prisma.JsonValue; hookTitleFr: string | null; bodyFr: string | null; questionsFr: Prisma.JsonValue | null; answersFr: Prisma.JsonValue | null }, lang: 'en' | 'fr') {
  const fr = lang === 'fr' && reading.bodyFr && reading.hookTitleFr && reading.questionsFr && reading.answersFr;
  return fr
    ? { hookTitle: reading.hookTitleFr!, body: reading.bodyFr!, questions: asQuestions(reading.questionsFr!), answers: asAnswers(reading.answersFr!) }
    : { hookTitle: reading.hookTitle, body: reading.body, questions: asQuestions(reading.questions), answers: asAnswers(reading.answers) };
}

/** One day for a member: the teaching and the questions; the answers and reasons only once they have answered. Records that they read it. */
export async function readingForMember(personId: string, readingId: string, lang: 'en' | 'fr', now = new Date()) {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId }, include: { image: { select: { updatedAt: true, hasFull: true } } } });
  if (!reading || !reading.postedAt) throw new DailyReadingError('This reading is not open yet.', 404, 'NOT_OPEN');
  await prisma.dailyReadingRead.upsert({ where: { readingId_personId: { readingId, personId } }, create: { readingId, personId }, update: {} });
  const attempt = await prisma.dailyReadingAttempt.findUnique({ where: { readingId_personId: { readingId, personId } } });
  const text = pick(reading, lang);
  const { doubleUntil, openUntil } = windows(reading.postedAt);
  // Only the day's teacher sees this: what they were given for teaching it.
  const teacherEntry = await prisma.tokenEntry.findFirst({ where: { teacherReadingId: readingId, personId }, select: { amount: true } });
  return {
    id: reading.id,
    teacherReward: teacherEntry ? num(teacherEntry.amount) : null,
    taughtBy: (await taughtByNames([reading.id])).get(reading.id) ?? null,
    bookTitle: bookTitleFor(reading.bookTitle, lang),
    dayNumber: reading.dayNumber,
    dateLine: dateLineFor(reading, lang),
    hookTitle: text.hookTitle,
    body: text.body,
    questions: questionsFor(personId, reading.id, text.questions),
    postedAt: reading.postedAt.toISOString(),
    doubleUntil: doubleUntil.toISOString(),
    openUntil: openUntil.toISOString(),
    canAnswer: !attempt && now.getTime() < openUntil.getTime(),
    doubleNow: now.getTime() < doubleUntil.getTime(),
    rates: dayRates(reading.date),
    result: attempt ? resultOf(attempt, text, (qi, c) => toShown(personId, reading.id, qi, c)) : null,
    excerpt: excerptOf(text.body),
    images: shareImagePaths(reading, lang),
  };
}

function resultOf(attempt: { choices: Prisma.JsonValue; correct: number; tokens: Prisma.Decimal; doubled: boolean; createdAt: Date }, text: { answers: ReadingAnswer[] }, shown: (qi: number, c: Choice) => Choice = (_qi, c) => c) {
  const choices = attempt.choices as unknown as Choice[];
  return {
    correct: attempt.correct,
    total: QUESTIONS_PER_DAY,
    label: scoreLabel(attempt.correct),
    tokens: num(attempt.tokens),
    doubled: attempt.doubled,
    answeredAt: attempt.createdAt.toISOString(),
    // In the order this member saw the options.
    review: text.answers.map((a, i) => ({ chosen: choices[i] ? shown(i, choices[i]) : null, correct: shown(i, a.correct), why: a.why })),
  };
}

// ---------------------------------------------------------------- the Teacher's reward

/**
 * The day's teacher (decided by the central admin on 3 December 2026; the amount set to 25 King's Tokens on 4 December 2026):
 * whoever teaches a day of the daily teaching receives 25 King's Tokens for that day, once, openly named "Teacher's reward", in
 * the day's block with its shares, within the members' ceiling (25 halves like every reward). The teacher is whoever taught that
 * morning (the first voice note in Headquarters from 6:45), even when the card posts itself 20 minutes after their last voice note
 * or another person taps the button; when nobody taught (the card posted itself at 7:20), the central admin, who wrote the book
 * and its questions. A teacher who also answered
 * that day's questions keeps 25 in all (the answers count inside it). A reward given earlier for less is raised to 25 while its
 * block is open (a sealed block is never touched). Returns the tokens given (or added).
 */
export async function awardTeacherReward(readingId: string, now = new Date()): Promise<number> {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId }, select: { id: true, date: true, dayNumber: true, postedAt: true, teacherPersonId: true, teacherDecision: true } });
  if (!reading?.postedAt) return 0;
  // The reward is the author's (the central admin's), unless he has named a reward teacher for the day and confirmed "Taught".
  // A voice note decides nothing.
  const author = (await centralAdminPerson())?.id ?? null;
  const confirmed = reading.teacherDecision === 'TAUGHT' ? reading.teacherPersonId : null;
  const teacher = confirmed ?? author;
  if (!teacher) return 0;
  const started = await tokensStartAt();
  if (!started || started.getTime() > now.getTime()) return 0;
  const block = blockOfDay(reading.date);
  const full = teacherRewardAt(block);
  const rate = rewardPerAnswer('DAILY_EARLY', block);
  let isNew = false;
  try {
    const given = await prisma.$transaction(async (tx) => {
      const existing = await tx.tokenEntry.findUnique({ where: { teacherReadingId: readingId }, select: { id: true, amount: true, personId: true } });
      // An entry that already exists keeps its owner: only its amount can be raised (a past day is never handed to someone else here).
      const owner = existing?.personId ?? teacher;
      const answered = await tx.dailyReadingAttempt.findFirst({ where: { readingId, personId: owner }, select: { tokens: true } });
      const wanted = round6(full - (answered ? answered.tokens.toNumber() : 0));
      if (existing) {
        // Given earlier for less (10 before 4 December 2026): raised to the full amount, if the block is still open.
        const more = await capToBlock(tx, block, round6(wanted - existing.amount.toNumber()));
        if (more <= 0) return 0;
        await tx.tokenEntry.update({ where: { id: existing.id }, data: { amount: new Prisma.Decimal(round6(existing.amount.toNumber() + more)) } });
        return more;
      }
      const tokens = await capToBlock(tx, block, wanted);
      if (tokens <= 0) return 0;
      const entry = await tx.tokenEntry.create({
        data: { personId: owner, kind: 'EARNED', reason: 'TEACHER_REWARD', amount: new Prisma.Decimal(tokens), teacherReadingId: readingId, ratePerAnswer: new Prisma.Decimal(rate), blockNumber: block, createdAt: now },
      });
      await createShares(tx, { id: entry.id, amount: tokens, createdAt: now, blockNumber: block });
      isNew = true;
      return tokens;
    });
    // The teacher is told once, privately (the alert everyone else gets does not mention King's Tokens).
    if (isNew && given > 0) {
      const day = reading.dayNumber;
      void pushToPersonsLocalized([teacher], (french) =>
        french
          ? { title: '👑 Récompense de l\'enseignant', body: `${given} points King's Token pour avoir enseigné le jour ${day}.`, url: `/member/daily/${readingId}`, tag: `teacher-reward-${readingId}` }
          : { title: '👑 Teacher\'s reward', body: `${given} King's Token points for teaching day ${day}.`, url: `/member/daily/${readingId}`, tag: `teacher-reward-${readingId}` },
      );
    }
    return given;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return 0;
    throw err;
  }
}

/** Gives the Teacher's reward for every day already posted that has none yet (days in a sealed block are never touched). */
export async function backfillTeacherRewards(now = new Date()): Promise<number> {
  const days = await prisma.dailyReading.findMany({ where: { postedAt: { not: null } }, select: { id: true }, orderBy: { date: 'asc' } });
  let given = 0;
  for (const d of days) if ((await awardTeacherReward(d.id, now)) > 0) given += 1;
  // A reward raised to 25 needs its shares (treasury, keepers, project) raised with it.
  if (given > 0) await backfillShares();
  if (given > 0) console.log('[daily] teacher\'s rewards given for days already taught', { days: given });
  return given;
}

/** The member's one try at a day's five questions: scored, credited in King's Tokens (double in the first 72 hours), and reviewed. */
export async function answerReading(personId: string, readingId: string, choices: Choice[], lang: 'en' | 'fr', now = new Date(), letters: 'shown' | 'original' = 'shown') {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId } });
  if (!reading || !reading.postedAt) throw new DailyReadingError('This reading is not open yet.', 404, 'NOT_OPEN');
  if (choices.length !== QUESTIONS_PER_DAY) throw new DailyReadingError('Please answer all five questions.', 400, 'INCOMPLETE');
  const { doubleUntil, openUntil } = windows(reading.postedAt);
  if (now.getTime() >= openUntil.getTime()) throw new DailyReadingError('The 7 days to answer this day are over.', 409, 'CLOSED');
  // The member answered in the order they saw the options; scored and kept with the original letters.
  // A visitor's picks made on the shared page (the book's own order, nothing shuffled) are already the original letters.
  if (letters === 'shown') choices = choices.map((c, qi) => toOriginal(personId, readingId, qi, c));
  const answers = asAnswers(reading.answers);
  const correct = answers.reduce((n, a, i) => n + (choices[i] === a.correct ? 1 : 0), 0);
  const doubled = now.getTime() < doubleUntil.getTime();
  const started = await tokensStartAt();
  // The reward follows the King's Token protocol: the block of the teaching's day, early (first 72 hours) or normal.
  const block = blockOfDay(reading.date);
  const rate = rewardPerAnswer(doubled ? 'DAILY_EARLY' : 'DAILY_NORMAL', block);
  // The day's teacher already received the full day's reward (the Teacher's reward): answering earns nothing more.
  const taught = Boolean(await prisma.tokenEntry.findFirst({ where: { teacherReadingId: readingId, personId }, select: { id: true } }));
  const counting = Boolean(started && started.getTime() <= now.getTime()) && !taught;

  try {
    await prisma.$transaction(async (tx) => {
      await tx.dailyReadingRead.upsert({ where: { readingId_personId: { readingId, personId } }, create: { readingId, personId }, update: {} });
      // Never more than the block can still give.
      const tokens = counting ? await capToBlock(tx, block, round6(correct * rate)) : 0;
      const attempt = await tx.dailyReadingAttempt.create({
        data: { readingId, personId, choices: choices as unknown as Prisma.InputJsonValue, correct, tokens: new Prisma.Decimal(tokens), doubled, createdAt: now },
      });
      if (tokens > 0) {
        const entry = await tx.tokenEntry.create({
          data: { personId, kind: 'EARNED', reason: 'DAILY_READING', amount: new Prisma.Decimal(tokens), dailyAttemptId: attempt.id, correctAnswers: correct, ratePerAnswer: new Prisma.Decimal(rate), blockNumber: block, createdAt: now },
        });
        // The treasury, keeper pool and project shares, created with the reward in the same block.
        await createShares(tx, { id: entry.id, amount: tokens, createdAt: now, blockNumber: block });
      }
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new DailyReadingError('You have already answered this day.', 409, 'ALREADY_ANSWERED');
    throw err;
  }
  return readingForMember(personId, readingId, lang, now);
}

/** The days posted so far, newest first, with where the member is with each. */
export async function readingsForMember(personId: string, lang: 'en' | 'fr', now = new Date()) {
  const rows = await prisma.dailyReading.findMany({
    where: { postedAt: { not: null } },
    orderBy: { date: 'desc' },
    select: { id: true, dayNumber: true, date: true, dateLine: true, hookTitle: true, hookTitleFr: true, postedAt: true, reads: { where: { personId }, select: { id: true } }, attempts: { where: { personId }, select: { correct: true, tokens: true } } },
  });
  return rows.map((r) => {
    const { doubleUntil, openUntil } = windows(r.postedAt!);
    const a = r.attempts[0];
    return {
      id: r.id,
      dayNumber: r.dayNumber,
      dateLine: dateLineFor(r, lang),
      hookTitle: lang === 'fr' && r.hookTitleFr ? r.hookTitleFr : r.hookTitle,
      read: r.reads.length > 0,
      answered: Boolean(a),
      correct: a?.correct ?? null,
      label: a ? scoreLabel(a.correct) : null,
      tokens: a ? num(a.tokens) : null,
      open: !a && now.getTime() < openUntil.getTime(),
      doubleNow: now.getTime() < doubleUntil.getTime(),
      doubleUntil: doubleUntil.toISOString(),
      openUntil: openUntil.toISOString(),
    };
  });
}

// ---------------------------------------------------------------- the card in Headquarters

export interface DailyCardInfo {
  readingId: string;
  dayNumber: number;
  /** The day's picture (a path under the site), shown first on the card. */
  image: string;
  dateLine: string;
  hookTitle: string;
  /** The opening lines of the teaching, to draw readers in. */
  excerpt: string;
  doubleUntil: string;
  openUntil: string;
  /** What one correct answer earns: early (first 72 hours) and normal, in the block of the day. */
  rates: { block: number | null; early: number; normal: number };
  readCount: number;
  answeredCount: number;
  /** Everyone who answered: name, photo, score, rating and tokens; best first. */
  answerers: { personId: string; name: string; photoUrl: string | null; correct: number; label: ReturnType<typeof scoreLabel>; tokens: number }[];
  mine: { read: boolean; answered: boolean; correct: number | null; tokens: number | null; canAnswer: boolean };
  /** Only for the day's teacher: the Teacher's reward given for this day. */
  teacherReward: number | null;
  /** The reward teacher the central admin confirmed for this day ("Taught by …"), for everyone to see. */
  taughtBy: string | null;
}

/** Who the central admin confirmed as the teacher of each day ("Taught by …"); days with no confirmed reward teacher are left out. */
export async function taughtByNames(readingIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (readingIds.length === 0) return out;
  const rows = await prisma.dailyReading.findMany({ where: { id: { in: readingIds }, teacherDecision: 'TAUGHT', teacherPersonId: { not: null } }, select: { id: true, teacherPersonId: true } });
  if (rows.length === 0) return out;
  const people = await prisma.person.findMany({ where: { id: { in: rows.map((r) => r.teacherPersonId as string) } }, select: { id: true, name: true } });
  const name = new Map(people.map((p) => [p.id, p.name]));
  for (const r of rows) {
    const n = name.get(r.teacherPersonId as string);
    if (n) out.set(r.id, n);
  }
  return out;
}

/** The teaching's first lines (plain text, about 260 characters, cut at a word), for the card. */
export function excerptOf(body: string, max = 260): string {
  const first = body.split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('#')) ?? '';
  const plain = first.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/\s+/g, ' ').trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : max).replace(/[,;:.\s]+$/, '')}…`;
}

/** The live content of the daily cards in a page of Headquarters messages, for this viewer. */
export async function dailyCardInfos(viewerPersonId: string, messageIds: string[], lang: 'en' | 'fr', now = new Date()): Promise<Map<string, DailyCardInfo>> {
  const out = new Map<string, DailyCardInfo>();
  if (messageIds.length === 0) return out;
  const readings = await prisma.dailyReading.findMany({
    where: { messageId: { in: messageIds } },
    select: {
      id: true, messageId: true, dayNumber: true, date: true, dateLine: true, hookTitle: true, hookTitleFr: true, body: true, bodyFr: true, postedAt: true,
      image: { select: { updatedAt: true, hasFull: true } },
      _count: { select: { reads: true } },
      reads: { where: { personId: viewerPersonId }, select: { id: true } },
      attempts: { orderBy: [{ correct: 'desc' }, { createdAt: 'asc' }], select: { personId: true, correct: true, tokens: true, person: { select: { id: true, name: true, photoStorageKey: true, photoUpdatedAt: true, erasedAt: true } } } },
    },
  });
  const rewards = await prisma.tokenEntry.findMany({ where: { personId: viewerPersonId, teacherReadingId: { in: readings.map((x) => x.id) } }, select: { teacherReadingId: true, amount: true } });
  const taught = await taughtByNames(readings.map((x) => x.id));
  for (const r of readings) {
    if (!r.messageId || !r.postedAt) continue;
    const { doubleUntil, openUntil } = windows(r.postedAt);
    const teacherEntry = rewards.find((x) => x.teacherReadingId === r.id);
    const mine = r.attempts.find((a) => a.personId === viewerPersonId);
    out.set(r.messageId, {
      readingId: r.id,
      dayNumber: r.dayNumber,
      // The day's picture, shown first on the card.
      image: shareImagePaths(r, lang).full,
      dateLine: dateLineFor(r, lang),
      hookTitle: lang === 'fr' && r.hookTitleFr ? r.hookTitleFr : r.hookTitle,
      excerpt: excerptOf(lang === 'fr' && r.bodyFr && r.hookTitleFr ? r.bodyFr : r.body),
      doubleUntil: doubleUntil.toISOString(),
      openUntil: openUntil.toISOString(),
      rates: dayRates(r.date),
      readCount: r._count.reads,
      answeredCount: r.attempts.length,
      answerers: r.attempts
        .filter((a) => !a.person.erasedAt)
        .map((a) => ({ personId: a.personId, name: a.person.name, photoUrl: profilePhotoPath(a.person), correct: a.correct, label: scoreLabel(a.correct), tokens: num(a.tokens) })),
      mine: {
        read: r.reads.length > 0,
        answered: Boolean(mine),
        correct: mine?.correct ?? null,
        tokens: mine ? num(mine.tokens) : null,
        canAnswer: !mine && now.getTime() < openUntil.getTime(),
      },
      teacherReward: teacherEntry ? num(teacherEntry.amount) : null,
      taughtBy: taught.get(r.id) ?? null,
    });
  }
  return out;
}

// ---------------------------------------------------------------- the loop

/** Loads the shipped books once at start-up, then checks every minute whether a card is due. */
export function startDailyReadingLoop(): void {
  ensureShippedClinicBooks()
    .then((n) => n > 0 && console.info('[clinic-book] month book ready', { count: n }))
    .catch((err) => console.error('[clinic-book] setting up the month book failed', { error: err instanceof Error ? err.message : String(err) }));
  loadShippedBooks()
    .then((n) => n > 0 && console.info('[daily-readings] days loaded', { count: n }))
    .catch((err) => console.error('[daily-readings] loading the book failed', { error: err instanceof Error ? err.message : String(err) }));
  const tick = () => postDueReadings().catch((err) => console.error('[daily-readings] posting failed', { error: err instanceof Error ? err.message : String(err) }));
  const timer = setInterval(tick, MIN);
  timer.unref();
  setTimeout(tick, 20 * 1000).unref();
}

// ---------------------------------------------------------------- records (the central admin)

const avg = (sum: number, n: number) => (n > 0 ? Math.round((sum / n) * 10) / 10 : null);

/** Every day posted so far: how many read and answered, the average score, the tokens given and the ratings. Newest first. */
export async function dailyRecordsOverview() {
  const hq = await getHeadquartersCommunityId();
  const audience = hq ? (await communityAudience(hq)).length : 0;
  const rows = await prisma.dailyReading.findMany({
    where: { postedAt: { not: null } },
    orderBy: { date: 'desc' },
    select: { id: true, dayNumber: true, dateLine: true, hookTitle: true, postedAt: true, postedVia: true, _count: { select: { reads: true } }, attempts: { select: { correct: true, tokens: true, doubled: true } } },
  });
  const visitors = await visitorStats(rows.map((r) => r.id));
  return {
    audience,
    days: rows.map((r) => {
      const ratings = { EXCELLENT: 0, VERY_GOOD: 0, GOOD: 0, KEEP_GOING: 0, POOR: 0 };
      for (const a of r.attempts) ratings[scoreLabel(a.correct)]++;
      return {
        id: r.id,
        dayNumber: r.dayNumber,
        dateLine: r.dateLine,
        hookTitle: r.hookTitle,
        postedAt: r.postedAt!.toISOString(),
        postedVia: r.postedVia,
        read: r._count.reads,
        answered: r.attempts.length,
        early: r.attempts.filter((a) => a.doubled).length,
        averageScore: avg(r.attempts.reduce((n, a) => n + a.correct, 0), r.attempts.length),
        tokens: Math.round(r.attempts.reduce((n, a) => n + num(a.tokens), 0) * 100) / 100,
        ratings,
        // Visitors who opened the shared link of this day (not members): opened, read to the end, tapped Join, shared, joined.
        visitors: visitors.get(r.id)?.total ?? { opened: 0, readToEnd: 0, tappedJoin: 0, shared: 0, joined: 0 },
      };
    }),
  };
}

/** One day: everyone who read it (and when), their answers' score, rating and tokens, and the Headquarters members who have not read it yet. */
export async function dailyRecordDay(readingId: string) {
  const reading = await prisma.dailyReading.findUnique({
    where: { id: readingId },
    select: {
      id: true, dayNumber: true, dateLine: true, hookTitle: true, postedAt: true, postedVia: true,
      reads: { select: { personId: true, readAt: true, person: { select: { name: true } } } },
      attempts: { select: { personId: true, correct: true, tokens: true, doubled: true, createdAt: true } },
    },
  });
  if (!reading) return null;
  const attemptOf = new Map(reading.attempts.map((a) => [a.personId, a]));
  const people = reading.reads
    .map((r) => {
      const a = attemptOf.get(r.personId);
      return {
        personId: r.personId,
        name: r.person.name,
        readAt: r.readAt.toISOString(),
        answered: Boolean(a),
        correct: a?.correct ?? null,
        label: a ? scoreLabel(a.correct) : null,
        tokens: a ? num(a.tokens) : null,
        doubled: a?.doubled ?? false,
        answeredAt: a ? a.createdAt.toISOString() : null,
      };
    })
    .sort((x, y) => (y.correct ?? -1) - (x.correct ?? -1) || x.name.localeCompare(y.name));
  const hq = await getHeadquartersCommunityId();
  const readers = new Set(reading.reads.map((r) => r.personId));
  const notRead = hq ? (await communityAudience(hq)).filter((a) => !readers.has(a.personId)).map((a) => ({ personId: a.personId, name: a.name })).sort((x, y) => x.name.localeCompare(y.name)) : [];
  return {
    id: reading.id,
    dayNumber: reading.dayNumber,
    dateLine: reading.dateLine,
    hookTitle: reading.hookTitle,
    postedAt: reading.postedAt?.toISOString() ?? null,
    postedVia: reading.postedVia,
    people,
    notRead,
    visitors: (await visitorStats([reading.id])).get(reading.id) ?? null,
  };
}

/** Each member's month so far: days read, days answered, correct answers, average score and King's Tokens. Most tokens first. */
export async function dailyRecordsByMember() {
  const [reads, attempts, posted] = await Promise.all([
    prisma.dailyReadingRead.findMany({ select: { personId: true } }),
    prisma.dailyReadingAttempt.findMany({ select: { personId: true, correct: true, tokens: true } }),
    prisma.dailyReading.count({ where: { postedAt: { not: null } } }),
  ]);
  const by = new Map<string, { read: number; answered: number; correct: number; tokens: number }>();
  const row = (id: string) => {
    let r = by.get(id);
    if (!r) by.set(id, (r = { read: 0, answered: 0, correct: 0, tokens: 0 }));
    return r;
  };
  for (const r of reads) row(r.personId).read++;
  for (const a of attempts) {
    const r = row(a.personId);
    r.answered++;
    r.correct += a.correct;
    r.tokens += num(a.tokens);
  }
  const people = await prisma.person.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, name: true, erasedAt: true } });
  return {
    daysPosted: posted,
    members: people
      .filter((p) => !p.erasedAt)
      .map((p) => {
        const r = by.get(p.id)!;
        return { personId: p.id, name: p.name, read: r.read, answered: r.answered, correct: r.correct, averageScore: avg(r.correct, r.answered), tokens: Math.round(r.tokens * 100) / 100 };
      })
      .sort((x, y) => y.tokens - x.tokens || y.answered - x.answered || x.name.localeCompare(y.name)),
  };
}

// ---------------------------------------------------------------- sharing

export type ShareKind = 'square' | 'wide' | 'card' | 'full';

/** Where a day's ready-made picture is: December 2026 (the first month) at the top of daily-images, every later month in its own
 *  folder, so that a day never shows another month's picture and title. */
export function shippedPicture(date: Date, dayNumber: number, kind: 'square' | 'wide', lang: 'en' | 'fr' = 'en'): string {
  const month = date.toISOString().slice(0, 7);
  // December 2026 has one picture per day, in English; from January 2027 there is a French one too.
  if (month === '2026-12') return `daily-images/day-${dayNumber}-${kind}.jpg`;
  return `daily-images/${month}/day-${dayNumber}-${kind}${lang === 'fr' ? '-fr' : ''}.jpg`;
}

/** The day's share pictures (paths under the site): the central admin's own upload when there is one, else the ready-made picture of that day. */
export function shareImagePaths(reading: { id: string; date: Date; dayNumber: number; image?: { updatedAt: Date; hasFull?: boolean } | null }, lang: 'en' | 'fr' = 'en'): { square: string; wide: string; full: string; custom: boolean } {
  if (reading.image) {
    const v = reading.image.updatedAt.getTime().toString(36);
    const wide = `api/daily-share/${reading.id}/wide.jpg?v=${v}`;
    // "full": the picture as uploaded, nothing cut (for the app); older uploads have only the wide strip.
    return { square: `api/daily-share/${reading.id}/square.jpg?v=${v}`, wide, full: reading.image.hasFull ? `api/daily-share/${reading.id}/full.jpg?v=${v}` : wide, custom: true };
  }
  const wide = shippedPicture(reading.date, reading.dayNumber, 'wide', lang);
  return { square: shippedPicture(reading.date, reading.dayNumber, 'square', lang), wide, full: wide, custom: false };
}

/**
 * A day is found by its id (links shared from the app) or by its date, e.g. "2026-12-01" (the share buttons printed in the
 * month's book). A date link opens the day even before it is posted in the HQ Assembly: its teaching is already in the book.
 */
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
function readingWhere(idOrDate: string): { id: string } | { date: Date } {
  const m = DATE_KEY.exec(idOrDate);
  return m ? { date: new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) } : { id: idOrDate };
}

/** One posted day for anyone (visitors included): the teaching as written and the five questions with A, B and C — never the correct answers or the reasons. */
export async function publicReading(readingId: string, lang: 'en' | 'fr') {
  const r = await prisma.dailyReading.findUnique({ where: readingWhere(readingId), include: { image: { select: { updatedAt: true, hasFull: true } } } });
  if (!r || (!r.postedAt && !DATE_KEY.test(readingId))) return null;
  const fr = lang === 'fr' && r.bodyFr && r.hookTitleFr;
  const body = fr ? r.bodyFr! : r.body;
  return {
    id: r.id,
    bookTitle: bookTitleFor(r.bookTitle, lang),
    dayNumber: r.dayNumber,
    dateLine: dateLineFor(r, lang),
    hookTitle: fr ? r.hookTitleFr! : r.hookTitle,
    body,
    excerpt: excerptOf(body),
    images: shareImagePaths(r, lang),
    // In the book's order (not shuffled): a visitor only reads them; the right answers stay hidden until a member answers.
    questions: (lang === 'fr' && r.questionsFr ? asQuestions(r.questionsFr) : asQuestions(r.questions)).map((q) => ({ text: q.text, options: { A: q.options.A, B: q.options.B, C: q.options.C } })),
    // Not yet posted in the HQ Assembly (opened from the book by its date): members read and share it here, not in the app's day.
    posted: Boolean(r.postedAt),
  };
}

/**
 * A visitor's score on the shared page (decided by the central admin on 16 December 2026): the five picks, in the book's own order, are
 * marked and the right answers with their reasons are shown, so the visitor sees the score before joining. Nothing is recorded and
 * nothing is earned: the score only counts, and King's Tokens only come, once the visitor is a member (answerReading).
 */
export async function checkPublicReading(readingId: string, choices: Choice[], lang: 'en' | 'fr') {
  const r = await prisma.dailyReading.findUnique({ where: readingWhere(readingId) });
  if (!r || (!r.postedAt && !DATE_KEY.test(readingId))) return null;
  if (choices.length !== QUESTIONS_PER_DAY) throw new DailyReadingError('Please answer all five questions.', 400, 'INCOMPLETE');
  const text = pick(r, lang);
  const correct = text.answers.reduce((n, a, i) => n + (choices[i] === a.correct ? 1 : 0), 0);
  return {
    id: r.id,
    correct,
    total: QUESTIONS_PER_DAY,
    label: scoreLabel(correct),
    review: text.answers.map((a, i) => ({ chosen: choices[i], correct: a.correct, why: a.why })),
  };
}

/** What a shared day's link shows in WhatsApp and Facebook: the hook title, the opening lines and the day's wide picture. */
export async function dailyPreview(readingId: string, lang: 'en' | 'fr') {
  const r = await publicReading(readingId, lang);
  if (!r) return null;
  // With the picture the central admin uploaded: the link card shows it whole (as the updates do), else the day's ready-made picture.
  const card = await prisma.dailyReadingImage.findFirst({ where: { reading: readingWhere(readingId), card: { not: null } }, select: { readingId: true, updatedAt: true } });
  const image = card ? `api/daily-share/${r.id}/card.jpg?v=${card.updatedAt.getTime().toString(36)}` : r.images.wide;
  return { title: r.hookTitle, text: r.excerpt, image, imageBytes: null };
}

/** The central admin's own picture for a day: one upload becomes the square post picture and the wide link-preview picture. */
export async function setDailyImage(readingId: string, input: Buffer) {
  const reading = await prisma.dailyReading.findUnique({ where: { id: readingId }, select: { id: true } });
  if (!reading) throw new DailyReadingError('Day not found.', 404, 'NOT_FOUND');
  let sharp: any;
  try {
    const mod: any = await import('sharp');
    sharp = mod.default ?? mod;
  } catch {
    throw new DailyReadingError('Pictures cannot be processed on this server.', 503, 'NO_IMAGE_TOOL');
  }
  try {
    const square = await sharp(input).rotate().flatten({ background: '#ffffff' }).resize({ width: 1080, height: 1080, fit: 'cover' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    const wide = await sharp(input).rotate().flatten({ background: '#ffffff' }).resize({ width: 1200, height: 630, fit: 'cover' }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    // The link card: the whole picture, shown big on a blurred copy of itself, small enough for WhatsApp (as the updates' cards).
    const card = await cardJpeg(input);
    // The whole picture, nothing cut, for the group card and the page.
    const full = await sharp(input).rotate().flatten({ background: '#ffffff' }).resize({ width: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    await prisma.dailyReadingImage.upsert({ where: { readingId }, create: { readingId, square, wide, card, full, hasFull: true }, update: { square, wide, card, full, hasFull: true } });
  } catch (err) {
    if (err instanceof DailyReadingError) throw err;
    throw new DailyReadingError('This file is not a picture the app can use.', 400, 'BAD_IMAGE');
  }
}

export async function clearDailyImage(readingId: string) {
  await prisma.dailyReadingImage.deleteMany({ where: { readingId } });
}

/** The bytes of a day's own uploaded picture, or the day number for the ready-made one. */
export async function shareImage(readingId: string, kind: ShareKind): Promise<{ bytes: Buffer } | { date: Date; dayNumber: number } | null> {
  const r = await prisma.dailyReading.findUnique({ where: readingWhere(readingId), select: { date: true, dayNumber: true, postedAt: true, image: true } });
  if (!r) return null;
  if (r.image) return { bytes: Buffer.from(kind === 'square' ? r.image.square : kind === 'card' && r.image.card ? r.image.card : kind === 'full' && r.image.full ? r.image.full : r.image.wide) };
  return { date: r.date, dayNumber: r.dayNumber };
}

/** Every day of the books (posted or still to come) with the picture it is shared with, for the central admin to change any of them in advance. */
export async function dailyImagesList() {
  const rows = await prisma.dailyReading.findMany({
    orderBy: { date: 'asc' },
    select: { id: true, date: true, dayNumber: true, dateLine: true, hookTitle: true, postedAt: true, image: { select: { updatedAt: true, hasFull: true } } },
  });
  return {
    days: rows.map((r) => ({ id: r.id, dayNumber: r.dayNumber, dateLine: r.dateLine, hookTitle: r.hookTitle, posted: Boolean(r.postedAt), images: shareImagePaths(r) })),
  };
}
