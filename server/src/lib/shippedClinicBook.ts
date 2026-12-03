import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { prisma } from './prisma';
import { isStorageConfigured, putObject } from './storage';
import { newCoverVersion } from './bookCovers';
import { refreshSentFrenchCopies } from './clinic';

// The month's Dominion Clinic book ships with the app (the reader's PDF, with no answers), so the central admin never has to
// upload it: at start-up it becomes the month's book in the library (a published monthly devotional with its PDF), ready to be
// sent. Nothing is done when the central admin already set up a book for the same month, or when there is no file storage.

export interface ShippedBook {
  pdf: string;
  /** The cover picture (small JPEG) shown for the book in the app. */
  cover?: string;
  /** The French cover (small JPEG), shown to French speakers. */
  coverFr?: string;
  titleEn: string;
  descriptionEn: string;
  /** Midnight at the start of the first day and the last moment of the last day, Cameroon time (UTC+1). */
  startDate: Date;
  endDate: Date;
  pageCount: number;
  /** The French edition of the same book (built with tools/clinic-book/build-phone-pdf.cjs --lang fr), its title and pages. */
  pdfFr?: string;
  titleFr?: string;
  pageCountFr?: number;
}

export const SHIPPED_BOOKS: ShippedBook[] = [
  {
    pdf: 'dominion-clinic-month-1/Dominion_Clinic_December_2026.pdf',
    cover: 'dominion-clinic-month-1/Dominion_Clinic_December_2026_cover_small.jpg',
    coverFr: 'dominion-clinic-month-1/Dominion_Clinic_December_2026_FR_cover_small.jpg',
    titleEn: 'Dominion Clinic, Month 1: You Were Made to Rule',
    descriptionEn: '31 daily teachings, 1 to 31 December 2026.',
    startDate: new Date('2026-11-30T23:00:00Z'),
    endDate: new Date('2026-12-31T22:59:59Z'),
    pageCount: 423,
    pdfFr: 'dominion-clinic-month-1/Dominion_Clinic_December_2026_FR.pdf',
    titleFr: 'Clinique de la Domination, Mois 1 : Vous avez été créé pour régner',
    pageCountFr: 479,
  },
];

/**
 * Gives the shipped book its cover in the app (the Library and the book's card), unless the central admin already chose another
 * picture for it.
 */
async function ensureShippedCover(bookId: string, relative: string | undefined): Promise<void> {
  if (!relative) return;
  const file = findFile(relative);
  if (!file) return;
  const data = fs.readFileSync(file);
  const existing = await prisma.libraryBookCover.findUnique({ where: { bookId }, select: { source: true, data: true } });
  if (existing && Buffer.from(existing.data).length === data.length) return; // already this cover
  if (existing?.source === 'MANUAL') {
    // A picture chosen by hand: replaced only when it is the cover of an earlier shipped edition, never the admin's own.
    const book = await prisma.libraryBook.findUnique({ where: { id: bookId }, select: { coverVersion: true } });
    if (!book?.coverVersion?.startsWith('shipped-')) return;
  }
  const row = { mimeType: 'image/jpeg', data, source: 'MANUAL' as const };
  await prisma.$transaction([
    prisma.libraryBookCover.upsert({ where: { bookId }, create: { bookId, ...row }, update: row }),
    prisma.libraryBook.update({ where: { id: bookId }, data: { coverVersion: `shipped-${newCoverVersion()}` } }),
  ]);
  console.log('[clinic-book] cover set', { bookId });
}

/** Gives the shipped book its French cover (shown to French speakers), unless the central admin chose another French picture. */
async function ensureShippedCoverFr(bookId: string, relative: string | undefined): Promise<void> {
  if (!relative) return;
  const file = findFile(relative);
  if (!file) return;
  const data = fs.readFileSync(file);
  const existing = await prisma.libraryBookCoverFr.findUnique({ where: { bookId }, select: { source: true, data: true } });
  if (existing && Buffer.from(existing.data).length === data.length) return; // already this cover
  if (existing?.source === 'MANUAL') {
    const book = await prisma.libraryBook.findUnique({ where: { id: bookId }, select: { coverFrVersion: true } });
    if (!book?.coverFrVersion?.startsWith('shipped-')) return;
  }
  const row = { mimeType: 'image/jpeg', data, source: 'MANUAL' as const };
  await prisma.$transaction([
    prisma.libraryBookCoverFr.upsert({ where: { bookId }, create: { bookId, ...row }, update: row }),
    prisma.libraryBook.update({ where: { id: bookId }, data: { coverFrVersion: `shipped-${newCoverVersion()}` } }),
  ]);
  console.log('[clinic-book] French cover set', { bookId });
}

/**
 * Puts in the French edition of a shipped book (its own PDF, title and page count) when it is new or has changed, so French
 * speakers read and receive the book in French. Returns whether it changed anything.
 */
async function ensureShippedFrench(bookId: string, devotionalId: string, b: ShippedBook): Promise<boolean> {
  if (!b.pdfFr) return false;
  const file = findFile(b.pdfFr);
  if (!file) {
    console.warn('[clinic-book] French PDF not found', { file: b.pdfFr });
    return false;
  }
  const body = fs.readFileSync(file);
  const current = await prisma.libraryBook.findUnique({ where: { id: bookId }, select: { byteSizeFr: true, titleFr: true } });
  if (current?.byteSizeFr === body.length && (current.titleFr || !b.titleFr)) return false;
  const storageKeyFr = `library/${bookId}/fr-${crypto.randomUUID()}.pdf`;
  await putObject({ storageKey: storageKeyFr, body, mimeType: 'application/pdf' });
  await prisma.libraryBook.update({ where: { id: bookId }, data: { storageKeyFr, byteSizeFr: body.length, pageCountFr: b.pageCountFr ?? null, ...(b.titleFr ? { titleFr: b.titleFr } : {}) } });
  if (b.titleFr) await prisma.monthlyDevotional.updateMany({ where: { id: devotionalId, titleFr: null }, data: { titleFr: b.titleFr } });
  console.log('[clinic-book] French edition ready', { bookId, pages: b.pageCountFr });
  return true;
}

function findFile(relative: string): string | null {
  const candidates = [path.resolve(process.cwd(), relative), path.resolve(process.cwd(), '..', relative), path.resolve(__dirname, '../../..', relative), path.resolve(__dirname, '../../../..', relative)];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/** Creates the shipped month's book in the library once (with its PDF in storage), or puts in a corrected edition. Returns how many books were created or updated. */
export async function ensureShippedClinicBooks(): Promise<number> {
  if (!isStorageConfigured()) return 0;
  let created = 0;
  let updated = 0;
  for (const b of SHIPPED_BOOKS) {
    const already = await prisma.monthlyDevotional.findFirst({ where: { titleEn: b.titleEn }, select: { id: true, book: { select: { id: true, byteSize: true } } } });
    if (already) {
      // A corrected edition of the same book (a different file): its new pages replace the old ones, so everyone it was
      // already sent to opens the corrected book.
      const file = findFile(b.pdf);
      if (already.book) await ensureShippedCover(already.book.id, b.cover).catch((err) => console.warn('[clinic-book] cover not set', err));
      if (already.book) await ensureShippedCoverFr(already.book.id, b.coverFr).catch((err) => console.warn('[clinic-book] French cover not set', err));
      if (file && already.book) {
        const body = fs.readFileSync(file);
        if (body.length !== already.book.byteSize) {
          const storageKey = `library/${already.book.id}/${crypto.randomUUID()}.pdf`;
          await putObject({ storageKey, body, mimeType: 'application/pdf' });
          await prisma.libraryBook.update({ where: { id: already.book.id }, data: { storageKey, byteSize: body.length, pageCount: b.pageCount } });
          updated++;
        }
      }
      if (already.book && (await ensureShippedFrench(already.book.id, already.id, b))) updated++;
      // The French copies already sent in private chats get the corrected French edition too.
      if (already.book) await refreshSentFrenchCopies(already.book.id).catch((err) => console.warn('[clinic-book] sent French copies not refreshed', err));
      continue;
    }
    // The central admin already set up a book for this month: theirs is the one.
    const theirs = await prisma.monthlyDevotional.findFirst({
      where: { status: 'PUBLISHED', startDate: { lte: b.endDate }, endDate: { gte: b.startDate }, book: { is: { storageKey: { not: null } } } },
      select: { id: true },
    });
    if (theirs) continue;
    const file = findFile(b.pdf);
    if (!file) {
      console.warn('[clinic-book] PDF not found', { file: b.pdf });
      continue;
    }
    const body = fs.readFileSync(file);
    const devotional = await prisma.monthlyDevotional.create({
      data: { titleEn: b.titleEn, descriptionEn: b.descriptionEn, contentEn: b.descriptionEn, startDate: b.startDate, endDate: b.endDate, status: 'DRAFT' },
    });
    const book = await prisma.libraryBook.create({ data: { kind: 'DEVOTIONAL', titleEn: b.titleEn, descriptionEn: b.descriptionEn, devotionalId: devotional.id } });
    const storageKey = `library/${book.id}/${crypto.randomUUID()}.pdf`;
    await putObject({ storageKey, body, mimeType: 'application/pdf' });
    await prisma.libraryBook.update({ where: { id: book.id }, data: { storageKey, byteSize: body.length, pageCount: b.pageCount } });
    await ensureShippedCover(book.id, b.cover).catch((err) => console.warn('[clinic-book] cover not set', err));
    await ensureShippedCoverFr(book.id, b.coverFr).catch((err) => console.warn('[clinic-book] French cover not set', err));
    await ensureShippedFrench(book.id, devotional.id, b);
    // Published only once the file is in place, so nobody is ever sent a book without its pages.
    await prisma.monthlyDevotional.update({ where: { id: devotional.id }, data: { status: 'PUBLISHED' } });
    created++;
  }
  return created + updated;
}
