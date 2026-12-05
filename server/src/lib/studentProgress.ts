import { prisma } from './prisma';

// How far each student has gone in the Leadership Academy, worked out from what is already recorded (the page they stopped at in
// each book, the books opened, the exam tries). Used by the founder's Students list and by the 3-day reminder.

/** A book is "ready for the exam" once the student has read this share of it. */
export const READY_FOR_EXAM_FRACTION = 0.9;

export type ExamReadiness =
  | 'NOT_STARTED' // the book is open, nothing read yet
  | 'READING' // reading, not yet near the end
  | 'READY' // read (almost) to the end: can take the exam
  | 'FAILED' // tried the exam and did not pass: needs a retake
  | 'WAITING_NEXT'; // every open book is passed: the next one is not open yet

export interface StudentProgress {
  personId: string;
  booksPassed: number;
  totalBooks: number;
  currentBook: { id: string; order: number; titleEn: string; titleFr: string | null } | null;
  page: number | null;
  pageCount: number | null;
  /** 0-100, null when it cannot be told (no page count). */
  percentRead: number | null;
  lastReadAt: Date | null;
  readiness: ExamReadiness;
  lastScore: { percentage: number; passed: boolean; bookOrder: number; at: Date | null } | null;
  /** True once every book of the programme is passed. */
  finished: boolean;
}

export async function progressFor(personIds: string[]): Promise<Map<string, StudentProgress>> {
  const out = new Map<string, StudentProgress>();
  if (personIds.length === 0) return out;
  const [books, opens, reading, enrollments, settings] = await Promise.all([
    prisma.libraryBook.findMany({
      where: { kind: 'TRAINING', trainingOrder: { not: null } },
      orderBy: { trainingOrder: 'asc' },
      select: { id: true, trainingOrder: true, titleEn: true, titleFr: true, pageCount: true, exam: { select: { id: true } } },
    }),
    prisma.trainingBookOpen.findMany({ where: { personId: { in: personIds } }, select: { personId: true, bookId: true } }),
    prisma.readingProgress.findMany({ where: { personId: { in: personIds }, book: { kind: 'TRAINING' } }, select: { personId: true, bookId: true, page: true, pageCount: true, updatedAt: true } }),
    prisma.trainingEnrollment.findMany({ where: { personId: { in: personIds } }, select: { personId: true, booksCredited: true } }),
    prisma.settings.findUnique({ where: { id: 'singleton' }, select: { trainingBooksTotal: true } }),
  ]);
  const examIds = books.map((b) => b.exam?.id).filter((id): id is string => Boolean(id));
  const attempts = examIds.length
    ? await prisma.attempt.findMany({
        where: { personId: { in: personIds }, assessmentId: { in: examIds }, status: 'SUBMITTED' },
        orderBy: { submittedAt: 'asc' },
        select: { personId: true, assessmentId: true, percentage: true, passed: true, submittedAt: true },
      })
    : [];
  const bookOfExam = new Map(books.flatMap((b) => (b.exam ? [[b.exam.id, b] as const] : [])));
  const totalBooks = Math.max(books.length, settings?.trainingBooksTotal ?? 0);
  const credited = new Map(enrollments.map((e) => [e.personId, e.booksCredited]));

  for (const personId of personIds) {
    const myOpens = new Set(opens.filter((o) => o.personId === personId).map((o) => o.bookId));
    const myReading = reading.filter((r) => r.personId === personId);
    const myAttempts = attempts.filter((a) => a.personId === personId);
    const creditedN = credited.get(personId) ?? 0;
    const passedBook = (b: (typeof books)[number]) =>
      (b.trainingOrder ?? 0) <= creditedN || myAttempts.some((a) => a.passed && b.exam && a.assessmentId === b.exam.id);
    const booksPassed = books.filter(passedBook).length;
    // The book to carry on with: the first open book not yet passed.
    const current = books.find((b) => (myOpens.has(b.id) || (b.trainingOrder ?? 0) <= creditedN) && !passedBook(b)) ?? null;
    const mine = current ? myReading.find((r) => r.bookId === current.id) : undefined;
    const pageCount = current ? (mine?.pageCount ?? current.pageCount ?? null) : null;
    const percentRead = mine && pageCount ? Math.min(100, Math.round((mine.page / pageCount) * 100)) : mine ? null : 0;
    const failedHere = Boolean(current?.exam && myAttempts.some((a) => a.assessmentId === current.exam!.id && a.passed === false));
    let readiness: ExamReadiness;
    if (!current) readiness = 'WAITING_NEXT';
    else if (failedHere) readiness = 'FAILED';
    else if (percentRead !== null && percentRead >= READY_FOR_EXAM_FRACTION * 100) readiness = 'READY';
    else if (mine && mine.page > 1) readiness = 'READING';
    else readiness = 'NOT_STARTED';
    const last = myAttempts.length ? myAttempts[myAttempts.length - 1] : null;
    const lastBook = last ? bookOfExam.get(last.assessmentId) : undefined;
    out.set(personId, {
      personId,
      booksPassed,
      totalBooks,
      currentBook: current ? { id: current.id, order: current.trainingOrder ?? 0, titleEn: current.titleEn, titleFr: current.titleFr } : null,
      page: mine?.page ?? null,
      pageCount,
      percentRead,
      lastReadAt: myReading.reduce<Date | null>((m, r) => (!m || r.updatedAt > m ? r.updatedAt : m), null),
      readiness,
      lastScore: last && last.percentage !== null ? { percentage: Math.round(last.percentage), passed: Boolean(last.passed), bookOrder: lastBook?.trainingOrder ?? 0, at: last.submittedAt } : null,
      finished: totalBooks > 0 && booksPassed >= totalBooks,
    });
  }
  return out;
}
