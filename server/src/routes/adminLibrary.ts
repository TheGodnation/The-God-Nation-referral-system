import { Router } from 'express';
import { Prisma } from '@prisma/client';
import crypto from 'crypto';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { requireAuth, requireRole } from '../lib/auth';
import { requireCsrf } from '../lib/csrf';
import { asyncHandler } from '../lib/asyncHandler';
import { recordAudit } from '../lib/audit';
import { attachmentUploadAuthorizeLimiter, communityMutationLimiter } from '../lib/rateLimit';
import { createUploadUrl, headObject, isStorageConfigured } from '../lib/storage';
import { MAX_GRACE_BOOKS, TRAINING_PASS_MARK, getTrainingBooksFor } from '../lib/examWorld';
import { examSetNumbers } from '../lib/trainingExam';
import { notifyBookPaymentDecision, notifyExamRetakeDecision, notifyReadApproved, notifyTrainingGraceDecision } from '../lib/notifications';
import { activePaymentProvider } from '../lib/payments';
import { coverFrUrl, coverUrl, newCoverVersion, readCoverDataUrl, sendCover } from '../lib/bookCovers';
import { creditReferralEarning } from '../lib/referralEarnings';
import { closeOrdersForBook, decideBookPayment } from '../lib/bookPayments';
import { centralAdminPerson, sendContinueEmail, sendTrainingWelcome, sendWebsiteInvites, websiteInvitesWaiting } from '../lib/trainingWelcome';
import { sendPrivateNotice } from '../lib/privateNotice';
import { awardCreditedBooks, creditedTokensPending } from '../lib/tokenRewards';
import { MAX_MESSAGE_CHARS } from '../lib/textLimits';
import { DEFAULT_INTRO_EN, DEFAULT_INTRO_FR, getCurriculumIntro } from '../lib/curriculumIntro';
import { DEFAULT_BOOKS_TOTAL, MAX_BOOKS_TOTAL, configuredBooksTotal, programmeBookTotal } from '../lib/trainingTotal';
import { PROGRAMME_LEVEL_IDS, programmeDescription } from '../lib/programmeDescriptions';
import { progressFor } from '../lib/studentProgress';
import { sendEncouragement, setWalkMessages, walkToday } from '../lib/studentWalk';
import { insertBook, loadStructure, moveBook, moveBookToLevel, moveLevel, removeBook, saveStructure } from '../lib/trainingStructure';

// ---------------------------------------------------------------------------
// /api/admin/library — central admin side of Exam World:
//  - books: leadership-training eBooks (1, 2, 3...) and the monthly
//    devotional's book; upload each PDF (read in the app only), its cover,
//    and its chapters with a short summary each (Leadership Academy)
//  - weekly exams for a devotional (Week 1, 2, 3...)
//  - trainees: requests, and marking someone as paid (opens Book 1)
//  - free-will offerings: the giving instructions and who gave
// Questions and answers of every exam are still written on the
// Assessments tab (each exam created here is an ordinary assessment).
// ---------------------------------------------------------------------------

const router = Router();
router.use(requireAuth, requireRole('ADMIN'));

const MAX_BOOK_BYTES = 50 * 1024 * 1024;
const BOOK_KEY_PATTERN = /^library\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.pdf$/;

function audit(req: any, action: string, targetType: string, targetId: string, metadata?: Record<string, unknown>) {
  return recordAudit({ actorId: req.user!.id, actorEmail: req.user!.email, action, targetType, targetId, metadata });
}

// ----------------------------- Books ---------------------------------------

router.get('/books', asyncHandler(async (_req, res) => {
  const books = await prisma.libraryBook.findMany({
    orderBy: [{ kind: 'asc' }, { trainingOrder: 'asc' }, { createdAt: 'desc' }],
    include: {
      devotional: { select: { id: true, titleEn: true, startDate: true } },
      exam: { select: { id: true, titleEn: true, status: true, passMark: true, _count: { select: { questions: true } } } },
      cover: { select: { source: true } },
      coverFr: { select: { source: true } },
      _count: { select: { chapters: true } },
    },
  });
  // Leadership book exams: how many questions each set has (20 per set).
  const examIds = books.map((b) => b.exam?.id).filter((id): id is string => Boolean(id));
  const setCounts = examIds.length
    ? await prisma.question.groupBy({ by: ['assessmentId', 'setNumber'], where: { assessmentId: { in: examIds } }, _count: { _all: true } })
    : [];
  res.json({
    items: books.map((b) => ({
      id: b.id,
      kind: b.kind,
      titleEn: b.titleEn,
      titleFr: b.titleFr,
      descriptionEn: b.descriptionEn,
      descriptionFr: b.descriptionFr,
      closingEn: b.closingEn,
      closingFr: b.closingFr,
      chaptersHeadingEn: b.chaptersHeadingEn,
      chaptersHeadingFr: b.chaptersHeadingFr,
      trainingOrder: b.trainingOrder,
      devotional: b.devotional,
      hasFile: Boolean(b.storageKey),
      byteSize: b.byteSize,
      pageCount: b.pageCount,
      hasFileFr: Boolean(b.storageKeyFr),
      byteSizeFr: b.byteSizeFr,
      pageCountFr: b.pageCountFr,
      coverUrl: coverUrl(b, '/api/admin/library/books'),
      coverSource: b.cover?.source ?? null,
      coverUrlFr: coverFrUrl(b, '/api/admin/library/books'),
      coverSourceFr: b.coverFr?.source ?? null,
      chapterCount: b._count.chapters,
      exam: b.exam
        ? {
            id: b.exam.id,
            titleEn: b.exam.titleEn,
            status: b.exam.status,
            passMark: b.exam.passMark,
            questionCount: b.exam._count.questions,
            sets: setCounts
              .filter((c) => c.assessmentId === b.exam!.id)
              .map((c) => ({ setNumber: c.setNumber, questions: c._count._all }))
              .sort((x, y) => x.setNumber - y.setNumber),
          }
        : null,
    })),
  });
}));

const createBookSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('TRAINING'),
    titleEn: z.string().trim().min(1).max(200),
    titleFr: z.string().trim().max(200).optional(),
    descriptionEn: z.string().trim().max(8000).optional(),
    descriptionFr: z.string().trim().max(8000).optional(),
    // The number the new book should take: the book now there, and all after it, move down one. Left out = last in the level.
    trainingOrder: z.number().int().min(1).max(200).optional(),
    levelId: z.string().min(1).optional(),
  }),
  z.object({
    kind: z.literal('DEVOTIONAL'),
    titleEn: z.string().trim().min(1).max(200),
    titleFr: z.string().trim().max(200).optional(),
    descriptionEn: z.string().trim().max(8000).optional(),
    descriptionFr: z.string().trim().max(8000).optional(),
    devotionalId: z.string().min(1),
  }),
]);

// POST /api/admin/library/books — a training book also gets its exam
// created (draft, 70% pass mark); add the questions on the Assessments tab.
// A training book is placed in the list wherever the admin says (a number, or the end of a level); the books after it
// move down one and every number and exam title follows (lib/trainingStructure.ts).
router.post('/books', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = createBookSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid book.' });
  const d = parsed.data;
  try {
    const book = await prisma.$transaction(async (tx) => {
      if (d.kind === 'DEVOTIONAL') {
        const devotional = await tx.monthlyDevotional.findUnique({ where: { id: d.devotionalId } });
        if (!devotional) throw new Error('DEVOTIONAL_NOT_FOUND');
      }
      if (d.kind === 'TRAINING' && d.levelId && !(await tx.trainingLevel.findUnique({ where: { id: d.levelId }, select: { id: true } }))) throw new Error('LEVEL_NOT_FOUND');
      const created = await tx.libraryBook.create({
        data: {
          kind: d.kind,
          titleEn: d.titleEn,
          titleFr: d.titleFr || null,
          descriptionEn: d.descriptionEn || null,
          descriptionFr: d.descriptionFr || null,
          devotionalId: d.kind === 'DEVOTIONAL' ? d.devotionalId : null,
        },
      });
      if (d.kind === 'TRAINING') {
        const { groups } = await loadStructure(tx);
        const placed = insertBook(removeBook(groups, created.id), { id: created.id, titleEn: created.titleEn, titleFr: created.titleFr, trainingOrder: null }, { number: d.trainingOrder, levelId: d.levelId });
        await saveStructure(tx, placed);
        const placedAt = await tx.libraryBook.findUniqueOrThrow({ where: { id: created.id }, select: { trainingOrder: true, trainingLevelId: true } });
        const number = placedAt.trainingOrder!;
        // A book that is one of the programme's 16 and was added without a description (Kingdom Keys, Volume 9, at number 11)
        // gets the programme's description for that place straight away (English and French).
        if (!d.descriptionEn && !d.descriptionFr && placedAt.trainingLevelId) {
          const planned = programmeDescription(number);
          const rank = await tx.libraryBook.count({ where: { kind: 'TRAINING', trainingLevelId: placedAt.trainingLevelId, trainingOrder: { lte: number } } });
          if (planned && PROGRAMME_LEVEL_IDS[planned.level] === placedAt.trainingLevelId && planned.rank === rank) {
            await tx.libraryBook.update({ where: { id: created.id }, data: { descriptionEn: planned.en, descriptionFr: planned.fr } });
          }
        }
        await tx.assessment.create({
          data: {
            titleEn: `Book ${number} exam: ${d.titleEn}`,
            titleFr: d.titleFr ? `Examen du livre ${number} : ${d.titleFr}` : null,
            passMark: TRAINING_PASS_MARK,
            maxAttempts: null,
            trainingBookId: created.id,
          },
        });
        return { ...created, trainingOrder: number };
      }
      return created;
    });
    await audit(req, 'LIBRARY_BOOK_CREATED', 'LibraryBook', book.id, { kind: book.kind, trainingOrder: book.trainingOrder });
    res.status(201).json({ id: book.id, trainingOrder: book.trainingOrder });
  } catch (err) {
    if (err instanceof Error && err.message === 'DEVOTIONAL_NOT_FOUND') return res.status(400).json({ error: 'Devotional not found.' });
    if (err instanceof Error && err.message === 'LEVEL_NOT_FOUND') return res.status(400).json({ error: 'Level not found.' });
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return res.status(409).json({ error: 'This devotional already has a book.', code: 'DUPLICATE' });
    }
    throw err;
  }
}));

// ----------------------- The curriculum: levels and the order of the books -----------------------

async function structureJson() {
  const { levels, groups } = await loadStructure(prisma);
  const books = await prisma.libraryBook.findMany({
    where: { kind: 'TRAINING' },
    select: { id: true, storageKey: true, exam: { select: { id: true, status: true } } },
  });
  const info = new Map(books.map((b) => [b.id, { hasFile: Boolean(b.storageKey), examStatus: b.exam?.status ?? null }]));
  const shape = (b: { id: string; titleEn: string; titleFr: string | null; trainingOrder: number | null }) => ({ ...b, hasFile: info.get(b.id)?.hasFile ?? false, examStatus: info.get(b.id)?.examStatus ?? null });
  return {
    levels: levels.map((l) => ({ ...l, books: (groups.find((g) => g.levelId === l.id)?.books ?? []).map(shape) })),
    unplaced: (groups.find((g) => g.levelId === null)?.books ?? []).map(shape),
    // The number of books told to students (16), even while the last ones are not on the site yet.
    programTotal: await configuredBooksTotal(),
  };
}

router.get('/training/structure', asyncHandler(async (_req, res) => {
  res.json(await structureJson());
}));

// The number of books the whole programme has (16): students are told this number, and the certificate needs all of them,
// even while the last books are not on the site yet.
router.put('/training/total', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ total: z.number().int().min(1).max(MAX_BOOKS_TOTAL) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: `Write a number between 1 and ${MAX_BOOKS_TOTAL}.` });
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', trainingBooksTotal: parsed.data.total }, update: { trainingBooksTotal: parsed.data.total } });
  await audit(req, 'TRAINING_TOTAL_UPDATED', 'Settings', 'singleton', { total: parsed.data.total });
  res.json({ programTotal: parsed.data.total, default: DEFAULT_BOOKS_TOTAL });
}));

// The introduction text at the top of the Leadership Academy page: the admin's own, or the standard one.
router.get('/training/intro', asyncHandler(async (_req, res) => {
  const intro = await getCurriculumIntro();
  res.json({ ...intro, defaultEn: DEFAULT_INTRO_EN, defaultFr: DEFAULT_INTRO_FR });
}));

const introSchema = z.object({ en: z.string().max(40000).optional(), fr: z.string().max(40000).optional() });

// Empty text puts the standard introduction back.
router.put('/training/intro', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = introSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'The introduction is too long.' });
  const data = {
    ...(parsed.data.en !== undefined ? { curriculumIntroEn: parsed.data.en.trim() || null } : {}),
    ...(parsed.data.fr !== undefined ? { curriculumIntroFr: parsed.data.fr.trim() || null } : {}),
  };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  await audit(req, 'CURRICULUM_INTRO_UPDATED', 'Settings', 'singleton');
  res.json(await getCurriculumIntro());
}));

const levelSchema = z.object({
  titleEn: z.string().trim().min(1).max(200),
  titleFr: z.string().trim().max(200).optional(),
  summaryEn: z.string().trim().max(2000).optional(),
  summaryFr: z.string().trim().max(2000).optional(),
});

router.post('/training/levels', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = levelSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A level needs a title.' });
  const d = parsed.data;
  const count = await prisma.trainingLevel.count();
  const level = await prisma.trainingLevel.create({
    data: { position: count + 1, titleEn: d.titleEn, titleFr: d.titleFr || null, summaryEn: d.summaryEn || null, summaryFr: d.summaryFr || null },
  });
  await audit(req, 'TRAINING_LEVEL_CREATED', 'TrainingLevel', level.id, { titleEn: level.titleEn });
  res.status(201).json({ id: level.id });
}));

router.patch('/training/levels/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = levelSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid level.' });
  const d = parsed.data;
  const exists = await prisma.trainingLevel.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!exists) return res.status(404).json({ error: 'Level not found.' });
  await prisma.trainingLevel.update({
    where: { id: req.params.id },
    data: {
      ...(d.titleEn !== undefined ? { titleEn: d.titleEn } : {}),
      ...(d.titleFr !== undefined ? { titleFr: d.titleFr || null } : {}),
      ...(d.summaryEn !== undefined ? { summaryEn: d.summaryEn || null } : {}),
      ...(d.summaryFr !== undefined ? { summaryFr: d.summaryFr || null } : {}),
    },
  });
  await audit(req, 'TRAINING_LEVEL_UPDATED', 'TrainingLevel', req.params.id);
  res.json({ ok: true });
}));

// A level can only be removed when it holds no books (move them first).
router.delete('/training/levels/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const level = await prisma.trainingLevel.findUnique({ where: { id: req.params.id }, select: { id: true, _count: { select: { books: true } } } });
  if (!level) return res.status(404).json({ error: 'Level not found.' });
  if (level._count.books > 0) return res.status(409).json({ error: 'This level still has books. Move them to another level first.', code: 'LEVEL_NOT_EMPTY' });
  await prisma.$transaction(async (tx) => {
    await tx.trainingLevel.delete({ where: { id: level.id } });
    const { groups } = await loadStructure(tx);
    await saveStructure(tx, groups);
  });
  await audit(req, 'TRAINING_LEVEL_DELETED', 'TrainingLevel', level.id);
  res.json({ ok: true });
}));

const directionSchema = z.object({ direction: z.enum(['up', 'down']) });

router.post('/training/levels/:id/move', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = directionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid move.' });
  const moved = await prisma.$transaction(async (tx) => {
    const { groups } = await loadStructure(tx);
    if (!groups.some((g) => g.levelId === req.params.id)) return false;
    await saveStructure(tx, moveLevel(groups, req.params.id, parsed.data.direction));
    return true;
  });
  if (!moved) return res.status(404).json({ error: 'Level not found.' });
  await audit(req, 'TRAINING_LEVEL_MOVED', 'TrainingLevel', req.params.id, { direction: parsed.data.direction });
  res.json(await structureJson());
}));

router.post('/training/books/:id/move', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = directionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid move.' });
  const moved = await prisma.$transaction(async (tx) => {
    const { groups } = await loadStructure(tx);
    if (!groups.some((g) => g.books.some((b) => b.id === req.params.id))) return false;
    await saveStructure(tx, moveBook(groups, req.params.id, parsed.data.direction));
    return true;
  });
  if (!moved) return res.status(404).json({ error: 'Book not found.' });
  await audit(req, 'TRAINING_BOOK_MOVED', 'LibraryBook', req.params.id, { direction: parsed.data.direction });
  res.json(await structureJson());
}));

const toLevelSchema = z.object({ levelId: z.string().min(1), position: z.number().int().min(1).max(200).optional() });

router.post('/training/books/:id/level', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = toLevelSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid move.' });
  const moved = await prisma.$transaction(async (tx) => {
    const { groups } = await loadStructure(tx);
    if (!groups.some((g) => g.books.some((b) => b.id === req.params.id)) || !groups.some((g) => g.levelId === parsed.data.levelId)) return false;
    await saveStructure(tx, moveBookToLevel(groups, req.params.id, parsed.data.levelId, parsed.data.position));
    return true;
  });
  if (!moved) return res.status(404).json({ error: 'Book or level not found.' });
  await audit(req, 'TRAINING_BOOK_MOVED', 'LibraryBook', req.params.id, { levelId: parsed.data.levelId, position: parsed.data.position ?? null });
  res.json(await structureJson());
}));

// A book's page text can be long (the pitch, "what this book will do for you"...).
const PAGE_TEXT_MAX = 8000;

const patchBookSchema = z.object({
  titleEn: z.string().trim().min(1).max(200).optional(),
  titleFr: z.string().trim().max(200).optional(),
  descriptionEn: z.string().trim().max(PAGE_TEXT_MAX).optional(),
  descriptionFr: z.string().trim().max(PAGE_TEXT_MAX).optional(),
  closingEn: z.string().trim().max(PAGE_TEXT_MAX).optional(),
  closingFr: z.string().trim().max(PAGE_TEXT_MAX).optional(),
  chaptersHeadingEn: z.string().trim().max(600).optional(),
  chaptersHeadingFr: z.string().trim().max(600).optional(),
});

router.patch('/books/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = patchBookSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid book.' });
  const exists = await prisma.libraryBook.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!exists) return res.status(404).json({ error: 'Book not found.' });
  const d = parsed.data;
  await prisma.libraryBook.update({
    where: { id: req.params.id },
    data: {
      ...(d.titleEn !== undefined ? { titleEn: d.titleEn } : {}),
      ...(d.titleFr !== undefined ? { titleFr: d.titleFr || null } : {}),
      ...(d.descriptionEn !== undefined ? { descriptionEn: d.descriptionEn || null } : {}),
      ...(d.descriptionFr !== undefined ? { descriptionFr: d.descriptionFr || null } : {}),
      ...(d.closingEn !== undefined ? { closingEn: d.closingEn || null } : {}),
      ...(d.closingFr !== undefined ? { closingFr: d.closingFr || null } : {}),
      ...(d.chaptersHeadingEn !== undefined ? { chaptersHeadingEn: d.chaptersHeadingEn || null } : {}),
      ...(d.chaptersHeadingFr !== undefined ? { chaptersHeadingFr: d.chaptersHeadingFr || null } : {}),
    },
  });
  await audit(req, 'LIBRARY_BOOK_UPDATED', 'LibraryBook', req.params.id);
  res.json({ ok: true });
}));

const fileAuthorizeSchema = z.object({ mimeType: z.literal('application/pdf'), byteSize: z.number().int().positive() });

// Upload step 1: a short-lived upload link for this book's PDF.
router.post('/books/:id/file/authorize', attachmentUploadAuthorizeLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = fileAuthorizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please choose a PDF file.', code: 'NOT_PDF' });
  if (parsed.data.byteSize > MAX_BOOK_BYTES) return res.status(400).json({ error: 'This PDF is too large (50 MB maximum).', code: 'TOO_LARGE' });
  const book = await prisma.libraryBook.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  if (!isStorageConfigured()) return res.status(503).json({ error: 'File uploads are not available right now.', code: 'STORAGE_UNAVAILABLE' });
  const storageKey = `library/${book.id}/${crypto.randomUUID()}.pdf`;
  const { url, expiresAt } = await createUploadUrl({ storageKey, mimeType: 'application/pdf' });
  res.json({ storageKey, uploadUrl: url, expiresAt, maxBytes: MAX_BOOK_BYTES });
}));

const fileFinalizeSchema = z.object({
  storageKey: z.string().min(1),
  byteSize: z.number().int().positive(),
  // Which copy of the book this is (English by default).
  language: z.enum(['en', 'fr']).default('en'),
  // Read from the PDF in the admin's browser; left out when it couldn't be.
  pageCount: z.number().int().min(1).max(10000).optional(),
});

// Upload step 2: check the PDF really landed, then attach it to the book.
router.post('/books/:id/file', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = fileFinalizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid file.' });
  const match = BOOK_KEY_PATTERN.exec(parsed.data.storageKey);
  if (!match || match[1] !== req.params.id) return res.status(400).json({ error: 'Invalid file reference.' });
  if (parsed.data.byteSize > MAX_BOOK_BYTES) return res.status(400).json({ error: 'Invalid file.' });
  if (!isStorageConfigured()) return res.status(503).json({ error: 'File uploads are not available right now.', code: 'STORAGE_UNAVAILABLE' });
  const head = await headObject({ storageKey: parsed.data.storageKey });
  if (!head || head.contentLength !== parsed.data.byteSize || (head.contentType && head.contentType !== 'application/pdf')) {
    return res.status(400).json({ error: 'The upload could not be verified. Please try again.' });
  }
  const fr = parsed.data.language === 'fr';
  await prisma.libraryBook.update({
    where: { id: req.params.id },
    data: fr
      ? { storageKeyFr: parsed.data.storageKey, byteSizeFr: parsed.data.byteSize, pageCountFr: parsed.data.pageCount ?? null }
      : { storageKey: parsed.data.storageKey, byteSize: parsed.data.byteSize, pageCount: parsed.data.pageCount ?? null },
  });
  await audit(req, 'LIBRARY_BOOK_FILE_UPLOADED', 'LibraryBook', req.params.id, { byteSize: parsed.data.byteSize, language: parsed.data.language });
  res.json({ ok: true });
}));

// ----------------------------- Covers ---------------------------------------

const coverSchema = z.object({
  image: z.string().max(450_000),
  // AUTO: drawn from page 1 of the PDF just uploaded. MANUAL: chosen by the admin.
  source: z.enum(['AUTO', 'MANUAL']),
  // Which cover: the English one (default) or the French one.
  language: z.enum(['en', 'fr']).default('en'),
});

// PUT /api/admin/library/books/:id/cover — an automatic cover never
// replaces one the admin chose.
router.put('/books/:id/cover', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = coverSchema.safeParse(req.body);
  const picture = parsed.success ? readCoverDataUrl(parsed.data.image) : null;
  if (!parsed.success || !picture) return res.status(400).json({ error: 'Please choose a JPEG, PNG or WebP picture.', code: 'INVALID_COVER' });
  const book = await prisma.libraryBook.findUnique({ where: { id: req.params.id }, select: { id: true, cover: { select: { source: true } }, coverFr: { select: { source: true } } } });
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  const french = parsed.data.language === 'fr';
  if (parsed.data.source === 'AUTO' && (french ? book.coverFr : book.cover)?.source === 'MANUAL') return res.json({ kept: true });
  const coverVersion = newCoverVersion();
  const row = { mimeType: picture.mimeType, data: picture.data, source: parsed.data.source };
  await prisma.$transaction([
    french
      ? prisma.libraryBookCoverFr.upsert({ where: { bookId: book.id }, create: { bookId: book.id, ...row }, update: row })
      : prisma.libraryBookCover.upsert({ where: { bookId: book.id }, create: { bookId: book.id, ...row }, update: row }),
    prisma.libraryBook.update({ where: { id: book.id }, data: french ? { coverFrVersion: coverVersion } : { coverVersion } }),
  ]);
  await audit(req, 'LIBRARY_BOOK_COVER_SET', 'LibraryBook', book.id, { source: parsed.data.source, language: parsed.data.language, bytes: picture.data.length });
  res.json(french ? { coverUrlFr: coverFrUrl({ id: book.id, coverFrVersion: coverVersion }, '/api/admin/library/books') } : { coverUrl: coverUrl({ id: book.id, coverVersion }, '/api/admin/library/books') });
}));

// DELETE /api/admin/library/books/:id/cover — back to the drawn cover
// (?language=fr: remove only the French cover, French readers then see the English one).
router.delete('/books/:id/cover', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const book = await prisma.libraryBook.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  const french = req.query.language === 'fr';
  await prisma.$transaction([
    french ? prisma.libraryBookCoverFr.deleteMany({ where: { bookId: book.id } }) : prisma.libraryBookCover.deleteMany({ where: { bookId: book.id } }),
    prisma.libraryBook.update({ where: { id: book.id }, data: french ? { coverFrVersion: null } : { coverVersion: null } }),
  ]);
  await audit(req, 'LIBRARY_BOOK_COVER_REMOVED', 'LibraryBook', book.id, french ? { language: 'fr' } : undefined);
  res.json({ ok: true });
}));

router.get('/books/:id/cover', asyncHandler(async (req, res) => {
  await sendCover(res, req.params.id, typeof req.query.v === 'string', req.query.lang);
}));

// ----------------------------- Chapters -------------------------------------

const chapterSchema = z.object({
  labelEn: z.string().trim().max(60).optional(),
  labelFr: z.string().trim().max(60).optional(),
  titleEn: z.string().trim().min(1).max(200),
  titleFr: z.string().trim().max(200).optional(),
  summaryEn: z.string().trim().max(3000).optional(),
  summaryFr: z.string().trim().max(3000).optional(),
});

const chapterView = { id: true, order: true, labelEn: true, labelFr: true, titleEn: true, titleFr: true, summaryEn: true, summaryFr: true } as const;

router.get('/books/:id/chapters', asyncHandler(async (req, res) => {
  const items = await prisma.bookChapter.findMany({ where: { bookId: req.params.id }, orderBy: { order: 'asc' }, select: chapterView });
  res.json({ items });
}));

// POST /api/admin/library/books/:id/chapters — adds the next chapter.
router.post('/books/:id/chapters', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = chapterSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please give the chapter a title.', code: 'INVALID' });
  const book = await prisma.libraryBook.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  const last = await prisma.bookChapter.aggregate({ where: { bookId: book.id }, _max: { order: true } });
  const d = parsed.data;
  const chapter = await prisma.bookChapter.create({
    data: {
      bookId: book.id,
      order: (last._max.order ?? 0) + 1,
      labelEn: d.labelEn || null,
      labelFr: d.labelFr || null,
      titleEn: d.titleEn,
      titleFr: d.titleFr || null,
      summaryEn: d.summaryEn || null,
      summaryFr: d.summaryFr || null,
    },
    select: chapterView,
  });
  await audit(req, 'BOOK_CHAPTER_CREATED', 'BookChapter', chapter.id, { bookId: book.id });
  res.status(201).json(chapter);
}));

router.patch('/chapters/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = chapterSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid chapter.', code: 'INVALID' });
  const exists = await prisma.bookChapter.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!exists) return res.status(404).json({ error: 'Chapter not found.' });
  const d = parsed.data;
  const chapter = await prisma.bookChapter.update({
    where: { id: req.params.id },
    data: {
      ...(d.labelEn !== undefined ? { labelEn: d.labelEn || null } : {}),
      ...(d.labelFr !== undefined ? { labelFr: d.labelFr || null } : {}),
      ...(d.titleEn !== undefined ? { titleEn: d.titleEn } : {}),
      ...(d.titleFr !== undefined ? { titleFr: d.titleFr || null } : {}),
      ...(d.summaryEn !== undefined ? { summaryEn: d.summaryEn || null } : {}),
      ...(d.summaryFr !== undefined ? { summaryFr: d.summaryFr || null } : {}),
    },
    select: chapterView,
  });
  await audit(req, 'BOOK_CHAPTER_UPDATED', 'BookChapter', chapter.id);
  res.json(chapter);
}));

// POST /api/admin/library/chapters/:id/move — { direction: 'UP' | 'DOWN' }
// swaps it with the chapter before / after it.
router.post('/chapters/:id/move', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ direction: z.enum(['UP', 'DOWN']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid move.', code: 'INVALID' });
  const chapter = await prisma.bookChapter.findUnique({ where: { id: req.params.id } });
  if (!chapter) return res.status(404).json({ error: 'Chapter not found.' });
  const up = parsed.data.direction === 'UP';
  const neighbour = await prisma.bookChapter.findFirst({
    where: { bookId: chapter.bookId, order: up ? { lt: chapter.order } : { gt: chapter.order } },
    orderBy: { order: up ? 'desc' : 'asc' },
  });
  if (neighbour) {
    await prisma.$transaction([
      prisma.bookChapter.update({ where: { id: chapter.id }, data: { order: neighbour.order } }),
      prisma.bookChapter.update({ where: { id: neighbour.id }, data: { order: chapter.order } }),
    ]);
  }
  res.json({ ok: true });
}));

// POST /api/admin/library/books/:id/page-import — the whole book page at once
// (what the admin pastes and checks in the preview): the pitch, the chapters
// with their labels and summaries, the closing words and the chapter-list
// title, in ONE language.
//   EN: replaces the book's chapters with these (the admin confirms first).
//   FR: adds the French words to the chapters that are already there, so it
//       needs the same number of chapters (matched in order).
const pageImportSchema = z.object({
  language: z.enum(['EN', 'FR']),
  description: z.string().trim().max(PAGE_TEXT_MAX).optional(),
  closing: z.string().trim().max(PAGE_TEXT_MAX).optional(),
  chaptersHeading: z.string().trim().max(600).optional(),
  chapters: z
    .array(
      z.object({
        label: z.string().trim().max(60).optional(),
        title: z.string().trim().min(1).max(200),
        summary: z.string().trim().max(3000).optional(),
      }),
    )
    .max(60),
});

router.post('/books/:id/page-import', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = pageImportSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'This page could not be read. Check that every chapter has a title.', code: 'INVALID' });
  const book = await prisma.libraryBook.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!book) return res.status(404).json({ error: 'Book not found.' });
  const d = parsed.data;
  const fr = d.language === 'FR';

  if (fr) {
    const existing = await prisma.bookChapter.findMany({ where: { bookId: book.id }, orderBy: { order: 'asc' }, select: { id: true } });
    if (existing.length !== d.chapters.length) {
      return res.status(409).json({
        error: `The English page has ${existing.length} chapters but this French page has ${d.chapters.length}. Load the English page first, with the same chapters.`,
        code: 'CHAPTER_COUNT_DIFFERS',
        existing: existing.length,
      });
    }
    await prisma.$transaction([
      prisma.libraryBook.update({
        where: { id: book.id },
        data: {
          descriptionFr: d.description || null,
          closingFr: d.closing || null,
          chaptersHeadingFr: d.chaptersHeading || null,
        },
      }),
      ...existing.map((c, i) =>
        prisma.bookChapter.update({
          where: { id: c.id },
          data: { labelFr: d.chapters[i].label || null, titleFr: d.chapters[i].title, summaryFr: d.chapters[i].summary || null },
        }),
      ),
    ]);
  } else {
    await prisma.$transaction([
      prisma.libraryBook.update({
        where: { id: book.id },
        data: {
          descriptionEn: d.description || null,
          closingEn: d.closing || null,
          chaptersHeadingEn: d.chaptersHeading || null,
        },
      }),
      prisma.bookChapter.deleteMany({ where: { bookId: book.id } }),
      prisma.bookChapter.createMany({
        data: d.chapters.map((c, i) => ({
          bookId: book.id,
          order: i + 1,
          labelEn: c.label || null,
          titleEn: c.title,
          summaryEn: c.summary || null,
        })),
      }),
    ]);
  }
  await audit(req, 'LIBRARY_BOOK_PAGE_IMPORTED', 'LibraryBook', book.id, { language: d.language, chapters: d.chapters.length });
  res.json({ ok: true, chapters: d.chapters.length });
}));

// POST /api/admin/library/books/:id/exam-import — a leadership book's exam
// question sets, as the admin pasted and checked them in the preview.
//   EN: each set replaces the set of the same number, unless someone has already
//       taken it (a set already given never changes); new numbers are added.
//   FR: adds the French words to sets that are already there; each set must have
//       the same questions, choices and personal questions as the English one.
// The exam is never published or unpublished here.
const examImportSchema = z.object({
  language: z.enum(['EN', 'FR']),
  // The personal questions are the same in every set: a set added later takes the ones the exam's other sets already have.
  samePersonal: z.boolean().optional(),
  sets: z
    .array(
      z.object({
        setNumber: z.number().int().min(1).max(20),
        questions: z
          .array(
            z.object({
              text: z.string().trim().min(1).max(1000),
              options: z.array(z.object({ text: z.string().trim().min(1).max(600), isCorrect: z.boolean() })).min(2).max(6),
            }),
          )
          .max(60),
        personal: z
          .array(
            z.object({
              kind: z.enum(['CHOICE', 'TEXT']),
              text: z.string().trim().min(1).max(1000),
              body: z.string().trim().max(4000).nullable().optional(),
              guide: z.string().trim().max(4000).nullable().optional(),
              required: z.boolean().default(true),
              flagUnlessNone: z.boolean().default(false),
              affectsStatus: z.boolean().default(true),
              options: z.array(z.object({ text: z.string().trim().min(1).max(600), signal: z.enum(['POSITIVE', 'NEEDS_TALK']) })).max(8),
            }),
          )
          .max(20),
      }),
    )
    .min(1)
    .max(20),
});

async function loadPersonalReference(assessmentId: string, setNumber: number) {
  return prisma.personalQuestion.findMany({ where: { assessmentId, setNumber }, orderBy: { order: 'asc' }, include: { options: { orderBy: { order: 'asc' } } } });
}

router.post('/books/:id/exam-import', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = examImportSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'This exam could not be read. Check every question and its choices.', code: 'INVALID' });
  const exam = await prisma.assessment.findUnique({ where: { trainingBookId: req.params.id }, select: { id: true } });
  if (!exam) return res.status(404).json({ error: 'This book has no exam.' });
  const d = parsed.data;
  for (const set of d.sets) {
    for (const q of set.questions) {
      if (q.options.filter((o) => o.isCorrect).length !== 1) return res.status(400).json({ error: `Set ${set.setNumber}: every question needs exactly one right answer.`, code: 'ONE_CORRECT' });
    }
    for (const p of set.personal) {
      if (p.kind === 'CHOICE' && p.options.length < 2) return res.status(400).json({ error: `Set ${set.setNumber}: a personal question with choices needs at least two.`, code: 'INVALID' });
    }
  }

  // The reference: the personal questions of the lowest set that is not being replaced by this import.
  const pasted = new Set(d.sets.map((x) => x.setNumber));
  let reference: Awaited<ReturnType<typeof loadPersonalReference>> = [];
  if (d.samePersonal) {
    const others = await prisma.personalQuestion.findMany({ where: { assessmentId: exam.id, setNumber: { notIn: [...pasted] } }, distinct: ['setNumber'], orderBy: { setNumber: 'asc' }, select: { setNumber: true }, take: 1 });
    if (others[0]) reference = await loadPersonalReference(exam.id, others[0].setNumber);
  }

  if (d.language === 'EN') {
    const skipped: number[] = [];
    const saved: number[] = [];
    for (const set of d.sets) {
      const used = (await prisma.attempt.count({ where: { assessmentId: exam.id, setNumber: set.setNumber } })) > 0;
      if (used) {
        skipped.push(set.setNumber);
        continue;
      }
      await prisma.$transaction(async (tx) => {
        await tx.question.deleteMany({ where: { assessmentId: exam.id, setNumber: set.setNumber } });
        await tx.personalQuestion.deleteMany({ where: { assessmentId: exam.id, setNumber: set.setNumber } });
        for (const [qi, q] of set.questions.entries()) {
          await tx.question.create({
            data: {
              assessmentId: exam.id,
              textEn: q.text,
              order: qi,
              points: 1,
              setNumber: set.setNumber,
              options: { create: q.options.map((o, oi) => ({ textEn: o.text, isCorrect: o.isCorrect, order: oi })) },
            },
          });
        }
        if (reference.length > 0) {
          // Same words, choices and guide as the exam's other sets (English and French).
          for (const r of reference) {
            await tx.personalQuestion.create({
              data: {
                assessmentId: exam.id,
                setNumber: set.setNumber,
                order: r.order,
                kind: r.kind,
                textEn: r.textEn,
                textFr: r.textFr,
                bodyEn: r.bodyEn,
                bodyFr: r.bodyFr,
                guideEn: r.guideEn,
                guideFr: r.guideFr,
                required: r.required,
                flagUnlessNone: r.flagUnlessNone,
                affectsStatus: r.affectsStatus,
                options: { create: r.options.map((o) => ({ textEn: o.textEn, textFr: o.textFr, signal: o.signal, order: o.order })) },
              },
            });
          }
        } else {
          for (const [pi, p] of set.personal.entries()) {
            await tx.personalQuestion.create({
              data: {
                assessmentId: exam.id,
                setNumber: set.setNumber,
                order: pi,
                kind: p.kind,
                textEn: p.text,
                bodyEn: p.body || null,
                guideEn: p.guide || null,
                required: p.required,
                flagUnlessNone: p.flagUnlessNone,
                affectsStatus: p.affectsStatus,
                options: { create: p.options.map((o, oi) => ({ textEn: o.text, signal: o.signal, order: oi })) },
              },
            });
          }
        }
      });
      saved.push(set.setNumber);
    }
    await audit(req, 'LIBRARY_EXAM_IMPORTED', 'Assessment', exam.id, { language: 'EN', saved, skipped });
    return res.json({ ok: true, saved, skipped });
  }

  // French: line it up with what is already there, set by set.
  const plans: { setNumber: number; questions: { id: string; optionIds: string[] }[]; personal: { id: string; optionIds: string[] }[] }[] = [];
  for (const set of d.sets) {
    const questions = await prisma.question.findMany({ where: { assessmentId: exam.id, setNumber: set.setNumber }, orderBy: { order: 'asc' }, include: { options: { orderBy: { order: 'asc' } } } });
    const personal = await prisma.personalQuestion.findMany({ where: { assessmentId: exam.id, setNumber: set.setNumber }, orderBy: { order: 'asc' }, include: { options: { orderBy: { order: 'asc' } } } });
    // With "same personal questions" the personal part of a set already carries the exam's shared words: only the marked questions are lined up.
    const skipPersonal = Boolean(d.samePersonal) && personal.length > 0;
    const same =
      questions.length === set.questions.length &&
      (skipPersonal || (personal.length === set.personal.length && personal.every((p, i) => p.kind === set.personal[i].kind && p.options.length === set.personal[i].options.length))) &&
      questions.every((q, i) => q.options.length === set.questions[i].options.length && q.options.findIndex((o) => o.isCorrect) === set.questions[i].options.findIndex((o) => o.isCorrect));
    if (!same) {
      return res.status(409).json({
        error: `Set ${set.setNumber}: the French exam must have the same questions, choices and right answers as the English one. Load the English set first.`,
        code: 'SET_DIFFERS',
        setNumber: set.setNumber,
      });
    }
    plans.push({ setNumber: set.setNumber, questions: questions.map((q) => ({ id: q.id, optionIds: q.options.map((o) => o.id) })), personal: personal.map((p) => ({ id: p.id, optionIds: p.options.map((o) => o.id) })) });
  }
  await prisma.$transaction(async (tx) => {
    for (const [si, set] of d.sets.entries()) {
      const plan = plans[si];
      for (const [qi, q] of set.questions.entries()) {
        await tx.question.update({ where: { id: plan.questions[qi].id }, data: { textFr: q.text } });
        for (const [oi, o] of q.options.entries()) await tx.option.update({ where: { id: plan.questions[qi].optionIds[oi] }, data: { textFr: o.text } });
      }
      if (d.samePersonal && plan.personal.length > 0) continue;
      for (const [pi, p] of set.personal.entries()) {
        await tx.personalQuestion.update({ where: { id: plan.personal[pi].id }, data: { textFr: p.text, bodyFr: p.body || null, guideFr: p.guide || null } });
        for (const [oi, o] of p.options.entries()) await tx.personalOption.update({ where: { id: plan.personal[pi].optionIds[oi] }, data: { textFr: o.text } });
      }
    }
  });
  await audit(req, 'LIBRARY_EXAM_IMPORTED', 'Assessment', exam.id, { language: 'FR', saved: d.sets.map((x) => x.setNumber) });
  res.json({ ok: true, saved: d.sets.map((x) => x.setNumber), skipped: [] });
}));

router.delete('/chapters/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const deleted = await prisma.bookChapter.deleteMany({ where: { id: req.params.id } });
  if (deleted.count === 0) return res.status(404).json({ error: 'Chapter not found.' });
  await audit(req, 'BOOK_CHAPTER_DELETED', 'BookChapter', req.params.id);
  res.json({ ok: true });
}));

// ----------------------------- Weekly exams ---------------------------------

const weeklyExamSchema = z.object({ weekNumber: z.number().int().min(1).max(6) });

// POST /api/admin/library/devotionals/:id/weekly-exams — creates "Week N
// exam" (draft). Write its questions on the Assessments tab, then publish
// it there to open it for members.
router.post('/devotionals/:id/weekly-exams', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = weeklyExamSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose a week from 1 to 6.' });
  const devotional = await prisma.monthlyDevotional.findUnique({ where: { id: req.params.id } });
  if (!devotional) return res.status(404).json({ error: 'Devotional not found.' });
  const duplicate = await prisma.assessment.findFirst({ where: { devotionalId: devotional.id, weekNumber: parsed.data.weekNumber } });
  if (duplicate) return res.status(409).json({ error: `Week ${parsed.data.weekNumber} already has an exam.`, code: 'DUPLICATE' });
  const exam = await prisma.assessment.create({
    data: {
      devotionalId: devotional.id,
      weekNumber: parsed.data.weekNumber,
      titleEn: `Week ${parsed.data.weekNumber} exam: ${devotional.titleEn}`,
      titleFr: devotional.titleFr ? `Examen de la semaine ${parsed.data.weekNumber} : ${devotional.titleFr}` : null,
      passMark: 50,
      maxAttempts: null,
    },
  });
  await audit(req, 'WEEKLY_EXAM_CREATED', 'Assessment', exam.id, { devotionalId: devotional.id, weekNumber: parsed.data.weekNumber });
  res.status(201).json({ id: exam.id });
}));

router.get('/devotionals', asyncHandler(async (_req, res) => {
  const devotionals = await prisma.monthlyDevotional.findMany({
    orderBy: { startDate: 'desc' },
    take: 24,
    include: {
      book: { select: { id: true, storageKey: true, storageKeyFr: true } },
      assessments: { where: { weekNumber: { not: null } }, orderBy: { weekNumber: 'asc' }, select: { id: true, weekNumber: true, status: true, _count: { select: { questions: true } } } },
      _count: { select: { offerings: true } },
    },
  });
  res.json({
    items: devotionals.map((d) => ({
      id: d.id,
      titleEn: d.titleEn,
      status: d.status,
      startDate: d.startDate,
      endDate: d.endDate,
      book: d.book ? { id: d.book.id, hasFile: Boolean(d.book.storageKey), hasFileFr: Boolean(d.book.storageKeyFr) } : null,
      weeklyExams: d.assessments.map((a) => ({ id: a.id, weekNumber: a.weekNumber, status: a.status, questionCount: a._count.questions })),
      offeringCount: d._count.offerings,
    })),
  });
}));

// ----------------------------- Trainees -------------------------------------

// ----------------------------- Exam retakes --------------------------------
// A member who failed a leadership book's exam asks for another try; only
// the central admin grants it. The list shows how many unused question
// sets are left for that person, so the admin knows when a new set must
// be written first.

router.get('/retakes', asyncHandler(async (req, res) => {
  const status = req.query.status === 'GRANTED' || req.query.status === 'DECLINED' ? req.query.status : 'REQUESTED';
  const rows = await prisma.examRetakeRequest.findMany({
    where: { status },
    orderBy: { requestedAt: status === 'REQUESTED' ? 'asc' : 'desc' },
    take: 200,
    include: {
      person: { select: { id: true, name: true, whatsappNumber: true } },
      assessment: { select: { id: true, trainingBook: { select: { trainingOrder: true, titleEn: true } } } },
    },
  });
  const items = await Promise.all(
    rows.map(async (r) => {
      const [sets, attempts] = await Promise.all([
        examSetNumbers(r.assessmentId),
        prisma.attempt.findMany({
          where: { personId: r.personId, assessmentId: r.assessmentId },
          select: { setNumber: true, status: true, percentage: true },
          orderBy: { attemptNumber: 'asc' },
        }),
      ]);
      const used = new Set(attempts.map((a) => a.setNumber));
      const submitted = attempts.filter((a) => a.status === 'SUBMITTED');
      return {
        id: r.id,
        status: r.status,
        requestedAt: r.requestedAt,
        decidedAt: r.decidedAt,
        used: Boolean(r.usedByAttemptId),
        person: r.person,
        assessmentId: r.assessmentId,
        bookNumber: r.assessment.trainingBook?.trainingOrder ?? null,
        bookTitleEn: r.assessment.trainingBook?.titleEn ?? '',
        tries: submitted.length,
        lastPercentage: submitted[submitted.length - 1]?.percentage ?? null,
        unusedSets: sets.filter((s) => !used.has(s)).length,
      };
    }),
  );
  res.json({ items });
}));

const retakeDecisionSchema = z.object({ decision: z.enum(['GRANT', 'DECLINE']) });

router.post('/retakes/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = retakeDecisionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose grant or decline.' });
  const granted = parsed.data.decision === 'GRANT';
  const changed = await prisma.examRetakeRequest.updateMany({
    where: { id: req.params.id, status: 'REQUESTED' },
    data: { status: granted ? 'GRANTED' : 'DECLINED', decidedAt: new Date(), decidedByUserId: req.user!.id },
  });
  const request = await prisma.examRetakeRequest.findUnique({ where: { id: req.params.id } });
  if (!request) return res.status(404).json({ error: 'Request not found.' });
  if (changed.count === 0) return res.status(409).json({ error: 'This request was already answered.', status: request.status });
  await audit(req, granted ? 'EXAM_RETAKE_GRANTED' : 'EXAM_RETAKE_DECLINED', 'ExamRetakeRequest', request.id, { personId: request.personId });
  await notifyExamRetakeDecision(request, granted).catch(() => {});
  res.json({ id: request.id, status: request.status });
}));

router.get('/trainees', asyncHandler(async (req, res) => {
  const status = z.enum(['REQUESTED', 'ACTIVE', 'REVOKED']).safeParse(req.query.status);
  const rows = await prisma.trainingEnrollment.findMany({
    where: status.success ? { status: status.data } : {},
    orderBy: { updatedAt: 'desc' },
    take: 500,
    include: { person: { select: { id: true, name: true, whatsappNumber: true, preferredLanguage: true } } },
  });
  // Books opened and not yet paid, per trainee.
  const personIds = rows.map((r) => r.personId);
  const [opens, paid] = await Promise.all([
    prisma.trainingBookOpen.findMany({ where: { personId: { in: personIds } }, select: { personId: true, bookId: true } }),
    prisma.bookPayment.findMany({ where: { personId: { in: personIds }, status: 'CONFIRMED' }, select: { personId: true, bookId: true } }),
  ]);
  const paidKeys = new Set(paid.map((p) => `${p.personId}:${p.bookId}`));
  const progress = await progressFor(rows.filter((r) => r.status === 'ACTIVE').map((r) => r.personId));
  const owedOf = (personId: string) => opens.filter((o) => o.personId === personId && !paidKeys.has(`${o.personId}:${o.bookId}`)).length;
  res.json({
    items: rows.map((r) => ({
      personId: r.person.id,
      name: r.person.name,
      whatsappNumber: r.person.whatsappNumber,
      status: r.status,
      language: r.person.preferredLanguage === 'fr' ? 'fr' : 'en',
      websiteInvitedAt: r.websiteInvitedAt,
      approvedByAdmin: Boolean(r.activatedByUserId),
      requestedAt: r.requestedAt,
      activatedAt: r.activatedAt,
      note: r.note,
      graceBooks: r.graceBooks,
      booksCredited: r.booksCredited,
      owedBooks: owedOf(r.personId),
      agreedAt: r.agreedAt,
      lastProgressReminderAt: r.lastProgressReminderAt,
      progress: progress.get(r.personId) ?? null,
    })),
  });
}));

const activateSchema = z.object({ personId: z.string().min(1), note: z.string().trim().max(300).optional() });

// POST /api/admin/library/trainees — start (or restart) someone's training
// for them: opens Book 1. Members normally start it themselves.
router.post('/trainees', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = activateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const person = await prisma.person.findUnique({ where: { id: parsed.data.personId }, select: { id: true } });
  if (!person) return res.status(404).json({ error: 'Person not found.' });
  const data = { status: 'ACTIVE' as const, activatedAt: new Date(), activatedByUserId: req.user!.id, note: parsed.data.note || null };
  const before = await prisma.trainingEnrollment.findUnique({ where: { personId: person.id }, select: { status: true } });
  await prisma.trainingEnrollment.upsert({ where: { personId: person.id }, create: { personId: person.id, ...data }, update: data });
  await audit(req, 'TRAINING_ACTIVATED', 'Person', person.id);
  // Someone who asked to read (the Play Store app) is told they can start, and is emailed that they continue on the website.
  if (before?.status === 'REQUESTED') {
    await notifyReadApproved(person.id).catch(() => {});
    await sendContinueEmail(person.id).catch(() => {});
  }
  // The founder's welcome in their private chat (once: not when training is simply started again).
  if (!before || before.status === 'REQUESTED') await sendTrainingWelcome(person.id).catch(() => {});
  res.json({ status: 'ACTIVE' });
}));

// ---------------- Books already completed on WhatsApp ----------------
// Leaders who studied on WhatsApp before the app: the central admin records, one person at a time, how many books
// they completed. The first N books then count as done — open, nothing owed, passed for the certificate and for the
// "ready to lead" lists — and the next book opens so they carry on from there.

async function creditView(personId: string) {
  const [person, enrollment, booksOnSite] = await Promise.all([
    prisma.person.findUnique({ where: { id: personId }, select: { id: true, name: true, whatsappNumber: true, preferredLanguage: true, erasedAt: true } }),
    prisma.trainingEnrollment.findUnique({ where: { personId }, select: { status: true, booksCredited: true, booksCreditedAt: true, booksPaid: true } }),
    prisma.libraryBook.count({ where: { kind: 'TRAINING', trainingOrder: { not: null } } }),
  ]);
  if (!person || person.erasedAt) return null;
  return {
    personId: person.id,
    name: person.name,
    whatsappNumber: person.whatsappNumber,
    language: person.preferredLanguage === 'fr' ? ('fr' as const) : ('en' as const),
    enrolled: enrollment?.status === 'ACTIVE',
    booksCredited: enrollment?.booksCredited ?? 0,
    booksPaid: enrollment?.booksPaid ?? 0,
    creditedAt: enrollment?.booksCreditedAt ?? null,
    totalBooks: await programmeBookTotal(booksOnSite),
    booksOnSite,
  };
}

// GET /api/admin/library/trainees/:personId/credit — what is recorded for this person now.
router.get('/trainees/:personId/credit', asyncHandler(async (req, res) => {
  const view = await creditView(req.params.personId);
  if (!view) return res.status(404).json({ error: 'Person not found.' });
  const books = await getTrainingBooksFor(req.params.personId);
  res.json({ ...view, passedByExam: books.filter((b) => !b.credited && b.exam?.passed).length });
}));

const creditSchema = z.object({ books: z.number().int().min(0).max(MAX_BOOKS_TOTAL), paid: z.number().int().min(0).max(MAX_BOOKS_TOTAL).optional(), notify: z.boolean().optional(), tokens: z.boolean().optional() });

// POST /api/admin/library/trainees/:personId/credit — set how many books were completed on WhatsApp.
router.post('/trainees/:personId/credit', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = creditSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter the number of books (0 or more).' });
  const view = await creditView(req.params.personId);
  if (!view) return res.status(404).json({ error: 'Person not found.' });
  const books = parsed.data.books;
  if (books > view.totalBooks) return res.status(400).json({ error: `The programme has ${view.totalBooks} books.` });
  const before = view.booksCredited;
  // Books paid for: given, or (as before) the same as the books studied there.
  const paid = parsed.data.paid ?? books;
  if (paid > view.totalBooks) return res.status(400).json({ error: `The programme has ${view.totalBooks} books.` });
  const data = { booksCredited: books, booksCreditedAt: books > 0 ? new Date() : null, booksPaid: paid };
  if (view.enrolled) {
    await prisma.trainingEnrollment.update({ where: { personId: view.personId }, data });
  } else {
    // Someone not yet in the training: they start it now (their books are already behind them).
    const start = { status: 'ACTIVE' as const, activatedAt: new Date(), activatedByUserId: req.user!.id, note: 'Studied on WhatsApp before the app', ...data };
    await prisma.trainingEnrollment.upsert({ where: { personId: view.personId }, create: { personId: view.personId, ...start }, update: start });
  }
  // Books paid for are never "opened and owed": drop any open-records they already had. A book studied but not paid for
  // is recorded as opened by the usual rules just below, so it shows as owed until it is paid.
  if (paid > 0) {
    const prepaid = await prisma.libraryBook.findMany({ where: { kind: 'TRAINING', trainingOrder: { not: null } }, orderBy: { trainingOrder: 'asc' }, take: paid, select: { id: true } });
    await prisma.trainingBookOpen.deleteMany({ where: { personId: view.personId, bookId: { in: prepaid.map((b) => b.id) } } });
  }
  await getTrainingBooksFor(view.personId); // opens the next book if the rules allow
  await audit(req, 'TRAINING_BOOKS_CREDITED', 'Person', view.personId, { before, after: books, paid });
  const owing = Math.max(0, books - paid);

  let notified = false;
  if ((books > before || paid > view.booksPaid) && parsed.data.notify !== false) {
    const from = await centralAdminPerson();
    if (from) {
      const fr = view.language === 'fr';
      const parts: string[] = [];
      if (books > 0) {
        parts.push(fr
          ? `Bonjour ${view.name}, vos ${books} livres déjà étudiés sur WhatsApp ont été ajoutés à l’application. Ils sont ouverts pour vous (relecture et examens).`
          : `Hello ${view.name}, your ${books} books already studied on WhatsApp have been added to the app. They are open for you to read again, and the exams are there too.`);
      } else {
        parts.push(fr ? `Bonjour ${view.name}, votre paiement de ${paid} livres a été enregistré. Ces livres sont ouverts pour vous.` : `Hello ${view.name}, your payment for ${paid} books has been recorded. Those books are open for you.`);
      }
      if (books > 0 && paid > books) parts.push(fr ? `Votre paiement de ${paid} livres est enregistré : les livres jusqu’au numéro ${paid} sont ouverts pour vous.` : `Your payment for ${paid} books is recorded: the books up to number ${paid} are open for you.`);
      if (owing > 0) parts.push(fr ? `Il vous reste ${owing} livre${owing === 1 ? '' : 's'} à payer (ceux que vous avez étudiés en plus des ${paid} déjà payés). Merci de les régler dès que possible.` : `You still owe ${owing} book${owing === 1 ? '' : 's'} (the ones you studied beyond the ${paid} you paid for). Please pay for ${owing === 1 ? 'it' : 'them'} as soon as you can.`);
      else if (books > 0) parts.push(books < view.totalBooks ? (fr ? `Continuez avec le livre ${books + 1}.` : `Continue with Book ${books + 1}.`) : fr ? 'Vous avez terminé tous les livres.' : 'You have finished all the books.');
      notified = await sendPrivateNotice(from.id, view.personId, parts.join(' '));
    }
  }
  // The tokens for the books both finished and paid (200 each, once): on by default, the central admin can untick it.
  let tokens = 0;
  let tokenBooks = 0;
  if (parsed.data.tokens !== false) {
    const given = (await awardCreditedBooks([view.personId]))[0];
    tokens = given?.tokens ?? 0;
    tokenBooks = given?.books ?? 0;
    if (tokenBooks > 0) await audit(req, 'TRAINING_BOOKS_CREDIT_TOKENS', 'Person', view.personId, { books: tokenBooks, tokens });
  }
  res.json({ booksCredited: books, booksPaid: paid, owing, notified, tokens, tokenBooks });
}));

// GET /api/admin/library/credit-tokens — people credited earlier whose books have tokens still to give (nothing is given by itself).
router.get('/credit-tokens', asyncHandler(async (_req, res) => {
  res.json({ items: await creditedTokensPending() });
}));

// POST /api/admin/library/credit-tokens — the central admin approves: give the tokens of the chosen people.
router.post('/credit-tokens', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ personIds: z.array(z.string().min(1)).min(1).max(500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose the people to give the tokens to.' });
  const results = await awardCreditedBooks(parsed.data.personIds);
  await audit(req, 'TRAINING_BOOKS_CREDIT_TOKENS', 'Person', 'BULK', { people: results.filter((r) => r.books > 0).length, books: results.reduce((a, r) => a + r.books, 0), tokens: results.reduce((a, r) => a + r.tokens, 0) });
  res.json({ results, items: await creditedTokensPending() });
}));

// POST /api/admin/library/trainees/:personId/message — a private message to a trainee from the central admin's own
// member profile (the founder, by name), not from "Headquarters".
router.post('/trainees/:personId/message', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(1, 'Write a message.').max(MAX_MESSAGE_CHARS) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Write a message.' });
  const person = await prisma.person.findUnique({ where: { id: req.params.personId }, select: { id: true, erasedAt: true } });
  if (!person || person.erasedAt) return res.status(404).json({ error: 'Person not found.' });
  const from = await centralAdminPerson();
  if (!from) return res.status(409).json({ error: 'Link your admin account to your member profile first, so the message can come from your name.', code: 'NO_PROFILE' });
  if (!(await sendPrivateNotice(from.id, person.id, parsed.data.body, { byHand: true }))) return res.status(502).json({ error: 'The message could not be sent. Please try again.' });
  await audit(req, 'TRAINEE_MESSAGED', 'Person', person.id);
  res.json({ sent: true });
}));

// GET /api/admin/library/walk/today — the founder's page of the day: who started, who passed a book, who waits for the next one, who has
// been quiet for 7 days, and whether his automatic messages (milestones and nudges) are on.
router.get('/walk/today', asyncHandler(async (_req, res) => {
  res.json(await walkToday());
}));

// POST /api/admin/library/walk/settings — switch the automatic "walking with you" messages on or off.
router.post('/walk/settings', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ on: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'on must be true or false.' });
  await setWalkMessages(parsed.data.on);
  await audit(req, 'TRAINING_WALK_MESSAGES', 'Settings', 'singleton', { on: parsed.data.on });
  res.json({ messagesOn: parsed.data.on });
}));

// POST /api/admin/library/walk/encourage — his word of encouragement to the people he chose among those who passed a book today. The
// page shows him the list and the message first; nothing goes out until he confirms.
router.post('/walk/encourage', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ personIds: z.array(z.string().uuid()).min(1).max(500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose who to encourage.' });
  const sent = await sendEncouragement(parsed.data.personIds);
  await audit(req, 'TRAINING_ENCOURAGED', 'Person', 'batch', { sent, asked: parsed.data.personIds.length });
  res.json({ sent });
}));

// GET /api/admin/library/website-invites — how many approved people have not yet been emailed the website link.
router.get('/website-invites', asyncHandler(async (_req, res) => {
  res.json({ waiting: await websiteInvitesWaiting() });
}));

// POST /api/admin/library/website-invites/send — emails the next batch (100 by default) of approved people the
// "continue on the website" message. The Play Store app shows no prices or payment, so this goes by email.
router.post('/website-invites/send', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const limit = z.coerce.number().int().min(1).max(200).catch(100).parse(req.body?.limit ?? 100);
  const result = await sendWebsiteInvites(limit);
  await audit(req, 'TRAINING_WEBSITE_INVITES_SENT', 'Person', 'batch', { sent: result.sent, failed: result.failed });
  res.json(result);
}));

router.post('/trainees/:personId/revoke', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const updated = await prisma.trainingEnrollment.updateMany({ where: { personId: req.params.personId }, data: { status: 'REVOKED' } });
  if (updated.count === 0) return res.status(404).json({ error: 'Not found.' });
  await audit(req, 'TRAINING_REVOKED', 'Person', req.params.personId);
  res.json({ status: 'REVOKED' });
}));

// ----------------------------- Book payments --------------------------------
// 1,200 FCFA a book (Settings.trainingBookPrice). Manual payments are
// "I have paid" claims with a Mobile Money transaction ID, confirmed or
// rejected here; the admin can also record a payment received another way.
// Confirming a payment can open the trainee's next book (lib/examWorld.ts).

const trainingSettingsSchema = z.object({
  price: z.number().int().min(0).max(1_000_000),
  instructionsEn: z.string().trim().max(2000).optional(),
  instructionsFr: z.string().trim().max(2000).optional(),
});

router.get('/training-settings', asyncHandler(async (_req, res) => {
  const s = await prisma.settings.findUnique({
    where: { id: 'singleton' },
    select: { trainingBookPrice: true, trainingPaymentInstructionsEn: true, trainingPaymentInstructionsFr: true },
  });
  res.json({
    price: s?.trainingBookPrice ?? 1200,
    instructionsEn: s?.trainingPaymentInstructionsEn ?? '',
    instructionsFr: s?.trainingPaymentInstructionsFr ?? '',
    maxGraceBooks: MAX_GRACE_BOOKS,
    automaticProvider: activePaymentProvider()?.name ?? null,
  });
}));

router.put('/training-settings', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = trainingSettingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please enter the price in FCFA (numbers only).' });
  const data = {
    trainingBookPrice: parsed.data.price,
    trainingPaymentInstructionsEn: parsed.data.instructionsEn || null,
    trainingPaymentInstructionsFr: parsed.data.instructionsFr || null,
  };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  await audit(req, 'TRAINING_SETTINGS_UPDATED', 'Settings', 'singleton', { price: parsed.data.price });
  res.json({ ok: true });
}));

const paymentStatusSchema = z.enum(['CLAIMED', 'PENDING', 'CONFIRMED', 'REJECTED', 'FAILED']);

router.get('/payments', asyncHandler(async (req, res) => {
  const status = paymentStatusSchema.safeParse(req.query.status);
  const rows = await prisma.bookPayment.findMany({
    where: { status: status.success ? status.data : 'CLAIMED' },
    orderBy: { createdAt: status.success && status.data !== 'CLAIMED' ? 'desc' : 'asc' },
    take: 300,
    include: { person: { select: { id: true, name: true, whatsappNumber: true } } },
  });
  // A payment for several books is one line: the lowest book's row stands for the batch.
  const batchSize = new Map<string, { count: number; amount: number; tokens: number; numbers: number[] }>();
  for (const p of rows) {
    if (!p.batchId) continue;
    const b = batchSize.get(p.batchId) ?? { count: 0, amount: 0, tokens: 0, numbers: [] };
    b.count += 1;
    // The cash to expect: the price minus what Earned tokens cover.
    b.amount += p.amount - p.tokenFrancs;
    b.tokens += p.tokensApplied;
    if (p.bookNumber !== null) b.numbers.push(p.bookNumber);
    batchSize.set(p.batchId, b);
  }
  const seen = new Set<string>();
  const lines = rows.filter((p) => {
    if (!p.batchId) return true;
    if (seen.has(p.batchId)) return false;
    seen.add(p.batchId);
    return true;
  });
  res.json({
    items: lines.map((p) => {
      const batch = p.batchId ? batchSize.get(p.batchId) : undefined;
      return {
        id: p.id,
        person: p.person,
        bookNumber: p.bookNumber,
        bookNumbers: batch ? batch.numbers.sort((x, y) => x - y) : p.bookNumber !== null ? [p.bookNumber] : [],
        bookCount: batch?.count ?? 1,
        amount: batch?.amount ?? p.amount - p.tokenFrancs,
        tokensApplied: batch?.tokens ?? p.tokensApplied,
        method: p.method,
        status: p.status,
        reference: p.reference,
        payerPhone: p.payerPhone,
        note: p.note,
        createdAt: p.createdAt,
        decidedAt: p.decidedAt,
      };
    }),
  });
}));

router.get('/payments/summary', asyncHandler(async (_req, res) => {
  const startOfMonth = new Date();
  startOfMonth.setUTCDate(1);
  startOfMonth.setUTCHours(0, 0, 0, 0);
  const [all, month, waiting] = await Promise.all([
    prisma.bookPayment.aggregate({ where: { status: 'CONFIRMED' }, _sum: { amount: true, tokenFrancs: true }, _count: { _all: true } }),
    prisma.bookPayment.aggregate({ where: { status: 'CONFIRMED', decidedAt: { gte: startOfMonth } }, _sum: { amount: true, tokenFrancs: true }, _count: { _all: true } }),
    prisma.bookPayment.count({ where: { status: 'CLAIMED' } }),
  ]);
  res.json({
    // Cash received: the price minus what Earned tokens covered.
    confirmed: { count: all._count._all, amount: (all._sum.amount ?? 0) - (all._sum.tokenFrancs ?? 0) },
    thisMonth: { count: month._count._all, amount: (month._sum.amount ?? 0) - (month._sum.tokenFrancs ?? 0) },
    waiting,
  });
}));

const paymentDecisionSchema = z.object({ decision: z.enum(['CONFIRM', 'REJECT']), note: z.string().trim().max(300).optional() });

router.post('/payments/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = paymentDecisionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose confirm or reject.' });
  const result = await decideBookPayment({ paymentId: req.params.id, decision: parsed.data.decision, note: parsed.data.note, byUserId: req.user!.id });
  if (!result.ok) {
    if (result.error === 'NOT_FOUND') return res.status(404).json({ error: 'Payment not found.' });
    if (result.error === 'ALREADY_PAID') return res.status(409).json({ error: 'This book is already paid.', code: 'ALREADY_PAID' });
    return res.status(409).json({ error: 'This payment was already decided.', status: result.status });
  }
  await audit(req, result.status === 'CONFIRMED' ? 'BOOK_PAYMENT_CONFIRMED' : 'BOOK_PAYMENT_REJECTED', 'BookPayment', result.payment.id, { personId: result.payment.personId, bookNumber: result.payment.bookNumber });
  res.json({ id: result.payment.id, status: result.status });
}));

const recordPaymentSchema = z.object({
  personId: z.string().min(1),
  bookId: z.string().min(1),
  reference: z.string().trim().max(60).optional(),
  note: z.string().trim().max(300).optional(),
});

// POST /api/admin/library/payments — record a payment received another way
// (cash, a transfer seen on the ministry's phone...): confirmed at once.
router.post('/payments', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = recordPaymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Choose the person and the book.' });
  const { personId, bookId } = parsed.data;
  const [person, book, settings, already] = await Promise.all([
    prisma.person.findUnique({ where: { id: personId }, select: { id: true } }),
    prisma.libraryBook.findUnique({ where: { id: bookId }, select: { id: true, kind: true, trainingOrder: true } }),
    prisma.settings.findUnique({ where: { id: 'singleton' }, select: { trainingBookPrice: true } }),
    prisma.bookPayment.findFirst({ where: { personId, bookId, status: 'CONFIRMED' } }),
  ]);
  if (!person || !book || book.kind !== 'TRAINING') return res.status(404).json({ error: 'Person or book not found.' });
  if (already) return res.status(409).json({ error: 'This book is already paid.', code: 'ALREADY_PAID' });
  // A waiting claim for the same book is settled by this payment.
  await prisma.bookPayment.updateMany({
    where: { personId, bookId, status: 'CLAIMED' },
    data: { status: 'REJECTED', decidedAt: new Date(), decidedByUserId: req.user!.id, note: 'Replaced by a payment recorded by the admin.' },
  });
  const payment = await prisma.bookPayment.create({
    data: {
      personId,
      bookId,
      bookNumber: book.trainingOrder,
      amount: settings?.trainingBookPrice ?? 1200,
      method: 'MANUAL',
      status: 'CONFIRMED',
      reference: parsed.data.reference || null,
      note: parsed.data.note || null,
      decidedAt: new Date(),
      decidedByUserId: req.user!.id,
    },
  });
  await audit(req, 'BOOK_PAYMENT_RECORDED', 'BookPayment', payment.id, { personId, bookNumber: book.trainingOrder });
  await notifyBookPaymentDecision(payment, true).catch(() => {});
  await creditReferralEarning(payment);
  await getTrainingBooksFor(personId);
  await closeOrdersForBook(personId, bookId);
  res.status(201).json({ id: payment.id, status: payment.status });
}));

// ----------------------------- Grace ("study now, pay later") ----------------

router.get('/grace', asyncHandler(async (req, res) => {
  const status = z.enum(['REQUESTED', 'GRANTED', 'DECLINED']).safeParse(req.query.status);
  const rows = await prisma.trainingGraceRequest.findMany({
    where: { status: status.success ? status.data : 'REQUESTED' },
    orderBy: { requestedAt: 'asc' },
    take: 300,
    include: { person: { select: { id: true, name: true, whatsappNumber: true, trainingEnrollment: { select: { graceBooks: true } } } } },
  });
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      person: { id: r.person.id, name: r.person.name, whatsappNumber: r.person.whatsappNumber },
      books: r.books,
      currentGraceBooks: r.person.trainingEnrollment?.graceBooks ?? 0,
      status: r.status,
      requestedAt: r.requestedAt,
    })),
  });
}));

const graceDecisionSchema = z.object({ decision: z.enum(['GRANT', 'DECLINE']), books: z.number().int().min(1).max(MAX_GRACE_BOOKS).optional() });

router.post('/grace/:id', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = graceDecisionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: `Choose grant (1 to ${MAX_GRACE_BOOKS} books) or decline.` });
  const request = await prisma.trainingGraceRequest.findUnique({ where: { id: req.params.id } });
  if (!request) return res.status(404).json({ error: 'Request not found.' });
  const granted = parsed.data.decision === 'GRANT';
  const books = granted ? (parsed.data.books ?? request.books) : null;
  const changed = await prisma.trainingGraceRequest.updateMany({
    where: { id: request.id, status: 'REQUESTED' },
    data: { status: granted ? 'GRANTED' : 'DECLINED', grantedBooks: books, decidedAt: new Date(), decidedByUserId: req.user!.id },
  });
  if (changed.count === 0) return res.status(409).json({ error: 'This request was already answered.', status: request.status });
  if (granted) await prisma.trainingEnrollment.updateMany({ where: { personId: request.personId }, data: { graceBooks: books! } });
  await audit(req, granted ? 'TRAINING_GRACE_GRANTED' : 'TRAINING_GRACE_DECLINED', 'TrainingGraceRequest', request.id, { personId: request.personId, books });
  await notifyTrainingGraceDecision({ id: request.id, personId: request.personId, grantedBooks: books }, granted).catch(() => {});
  if (granted) await getTrainingBooksFor(request.personId);
  res.json({ id: request.id, status: granted ? 'GRANTED' : 'DECLINED', books });
}));

// POST /api/admin/library/trainees/:personId/grace — change (or end, with 0)
// how many books this trainee may owe at once. Books already open stay open.
router.post('/trainees/:personId/grace', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = z.object({ books: z.number().int().min(0).max(MAX_GRACE_BOOKS) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: `Choose 0 to ${MAX_GRACE_BOOKS} books.` });
  const updated = await prisma.trainingEnrollment.updateMany({ where: { personId: req.params.personId }, data: { graceBooks: parsed.data.books } });
  if (updated.count === 0) return res.status(404).json({ error: 'Not found.' });
  await audit(req, 'TRAINING_GRACE_SET', 'Person', req.params.personId, { books: parsed.data.books });
  if (parsed.data.books > 0) await getTrainingBooksFor(req.params.personId);
  res.json({ graceBooks: parsed.data.books });
}));

// ----------------------------- Offerings ------------------------------------

router.get('/offering-settings', asyncHandler(async (_req, res) => {
  const s = await prisma.settings.findUnique({ where: { id: 'singleton' }, select: { offeringInstructionsEn: true, offeringInstructionsFr: true } });
  res.json({ instructionsEn: s?.offeringInstructionsEn ?? '', instructionsFr: s?.offeringInstructionsFr ?? '' });
}));

const offeringSettingsSchema = z.object({
  instructionsEn: z.string().trim().max(1000),
  instructionsFr: z.string().trim().max(1000),
});

router.put('/offering-settings', communityMutationLimiter, requireCsrf, asyncHandler(async (req, res) => {
  const parsed = offeringSettingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid text.' });
  const data = { offeringInstructionsEn: parsed.data.instructionsEn || null, offeringInstructionsFr: parsed.data.instructionsFr || null };
  await prisma.settings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
  await audit(req, 'OFFERING_SETTINGS_UPDATED', 'Settings', 'singleton');
  res.json(parsed.data);
}));

router.get('/devotionals/:id/offerings', asyncHandler(async (req, res) => {
  const rows = await prisma.devotionalOffering.findMany({
    where: { devotionalId: req.params.id },
    orderBy: { createdAt: 'desc' },
    take: 1000,
    include: { person: { select: { id: true, name: true } } },
  });
  const total = rows.reduce((sum, r) => sum + (r.amount ?? 0), 0);
  res.json({
    total,
    count: rows.length,
    items: rows.map((r) => ({ id: r.id, name: r.person?.name ?? null, amount: r.amount, currency: r.currency, note: r.note, createdAt: r.createdAt })),
  });
}));

export default router;
