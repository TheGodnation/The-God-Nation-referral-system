import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { GraceBox, PayManyPanel } from './TrainingPayments';
import { AskToContinue, PayNowNote, waitingBook } from './NextBookChoice';
import { useBeginTraining } from './useBeginTraining';
import { useStoreApp } from '../../lib/storeApp';

// Shared by the Leadership Academy page, each book's page and the Learn page.

export interface SchoolLevel {
  id: string;
  position: number;
  titleEn: string;
  titleFr: string | null;
  summaryEn: string | null;
  summaryFr: string | null;
}

export interface SchoolBook {
  id: string;
  trainingOrder: number;
  /** The level this book is in (null = not placed in a level). */
  levelId?: string | null;
  titleEn: string;
  titleFr: string | null;
  descriptionEn: string | null;
  descriptionFr: string | null;
  coverUrl?: string | null;
  coverUrlFr?: string | null;
  pageCount?: number | null;
  chapterCount?: number;
  /** Where they stopped reading (null = not started). */
  lastPage?: number | null;
  unlocked: boolean;
  canRead: boolean;
  payment?: 'PAID' | 'CLAIMED' | 'PENDING' | null;
  /** Completed on WhatsApp before the app. */
  credited?: boolean;
  lockedBecause?: 'NOT_STARTED' | 'PREVIOUS_EXAM' | 'PAYMENT' | null;
  exam: {
    id: string;
    passMark: number;
    bestPercentage: number | null;
    passed: boolean;
    tries?: number;
    canStart?: boolean;
    block?: 'PASSED' | 'NO_QUESTIONS' | 'NEEDS_RETAKE' | 'RETAKE_REQUESTED' | 'RETAKE_DECLINED' | 'NO_NEW_QUESTIONS' | null;
  } | null;
}

export interface SchoolSummary {
  enrollment: 'NONE' | 'REQUESTED' | 'ACTIVE' | 'REVOKED';
  books: SchoolBook[];
  levels?: SchoolLevel[];
  /** How many books the whole programme has (16), told to students even while the last ones are not on the site yet. */
  totalBooks?: number;
  /** The Academy introduction (the founder's text, or the standard one), English and French. */
  intro?: { en: string; fr: string };
  price?: number;
  owed?: { books: number; amount: number };
  payableCount?: number;
  graceBooks?: number;
  maxGraceBooks?: number;
  graceRequest?: { status: 'REQUESTED' | 'GRANTED' | 'DECLINED'; books: number } | null;
  paymentInstructionsEn?: string | null;
  paymentInstructionsFr?: string | null;
  automaticPayments?: boolean;
}

export function useTr() {
  const { i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  return (en: string, fr: string | null | undefined) => (isFr ? fr || en : en);
}

/** The number of books of the programme to tell the student: never fewer than the books on the site. */
export function programmeTotal(summary: Pick<SchoolSummary, 'books' | 'totalBooks'>): number {
  return Math.max(summary.books.length, summary.totalBooks ?? 0);
}

/** The book to carry on with: the first open book not yet passed or not yet paid. */
export function currentBook(books: SchoolBook[]): SchoolBook | null {
  const open = books.filter((b) => b.unlocked);
  return open.find((b) => !b.exam?.passed || b.payment !== 'PAID') ?? open[open.length - 1] ?? null;
}

/** Short lines under a book: exam result, retake, payment, why it is closed. */
export function BookStatusLines({ book: b }: { book: SchoolBook }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  return (
    <>
      {b.credited && <span className="block text-green-700">✓ {t('learn.credited_whatsapp')}</span>}
      {b.exam?.passed && b.exam.bestPercentage !== null && <span className="block text-green-700">✓ {t('learn.passed_with', { score: Math.round(b.exam.bestPercentage) })}</span>}
      {b.exam && !b.exam.passed && b.exam.bestPercentage !== null && (
        <span className="block text-red-700">{t('learn.best_score', { score: Math.round(b.exam.bestPercentage), passMark: b.exam.passMark })}</span>
      )}
      {b.exam && (b.exam.block === 'NEEDS_RETAKE' || b.exam.block === 'RETAKE_DECLINED') && <span className="block text-amber-800">{t('learn.exam_retake_needed')}</span>}
      {b.exam?.block === 'RETAKE_REQUESTED' && <span className="block text-amber-800">{t('learn.exam_retake_requested')}</span>}
      {b.exam && !b.exam.passed && (b.exam.tries ?? 0) > 0 && b.exam.canStart && <span className="block text-green-700">{t('learn.exam_retake_granted')}</span>}
      {!store && b.unlocked && b.payment === 'PAID' && !b.credited && <span className="block text-green-700">✓ {t('learn.paid')}</span>}
      {!store && b.unlocked && (b.payment === 'CLAIMED' || b.payment === 'PENDING') && <span className="block text-amber-800">{t('learn.payment_waiting')}</span>}
      {!b.unlocked && b.lockedBecause === 'PREVIOUS_EXAM' && <span className="block text-slate-600">{t('learn.locked_exam', { number: b.trainingOrder - 1 })}</span>}
      {!b.unlocked && b.lockedBecause === 'PAYMENT' && <span className="block text-slate-600">{store ? t('storeRead.next_locked') : t('learn.locked_payment', { number: b.trainingOrder - 1 })}</span>}
      {!b.unlocked && b.lockedBecause === 'NOT_STARTED' && <span className="block text-slate-600">{t('school.locked_not_started')}</span>}
    </>
  );
}

/** Begin my training / what is owed and grace / training paused. */
export function TrainingStatusCard({ summary, onChanged }: { summary: SchoolSummary; onChanged: () => void }) {
  const store = useStoreApp();
  if (store) return <StoreReadCard summary={summary} onChanged={onChanged} />;
  return <TrainingStatusCardWithPrices summary={summary} onChanged={onChanged} />;
}

/**
 * The Play Store version: no prices and no payment. A member asks to read; the central admin
 * approves (and, away from the app, tells them how to pay). Later books are asked for the same way.
 */
function StoreReadCard({ summary, onChanged }: { summary: SchoolSummary; onChanged: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const beginning = useBeginTraining(onChanged);

  async function send(path: string, body?: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api.post(path, body);
      onChanged();
    } catch {
      setError(t('storeRead.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (summary.enrollment === 'REVOKED') {
    return (
      <div className="card text-sm" data-testid="store-read-card">
        <p className="font-medium text-amber-800">{t('learn.training_stopped')}</p>
      </div>
    );
  }
  if (summary.enrollment !== 'ACTIVE') {
    return (
      <div className="card space-y-2 text-sm" data-testid="store-read-card">
        {summary.enrollment === 'REQUESTED' ? (
          <>
            <p className="font-medium text-amber-800">{t('storeRead.requested')}</p>
            <button type="button" className="btn-secondary" disabled={beginning.busy} onClick={() => void beginning.begin()} data-testid="go-to-chat">
              {t('learn.go_to_chat')}
            </button>
          </>
        ) : (
          <>
            <p className="text-slate-700">{t('storeRead.explain')}</p>
            <button type="button" className="btn-primary" disabled={beginning.busy} onClick={() => void beginning.begin()} data-testid="begin-training">
              {t('learn.begin_cta')}
            </button>
          </>
        )}
        {(error || beginning.error) && <p className="text-red-700">{error || beginning.error}</p>}
      </div>
    );
  }
  const nextWaits = summary.books.some((b) => b.lockedBecause === 'PAYMENT');
  if (!nextWaits) return null;
  const max = summary.maxGraceBooks ?? 5;
  return (
    <div className="card space-y-2 text-sm" data-testid="store-read-card">
      {summary.graceRequest?.status === 'REQUESTED' ? (
        <p className="font-medium text-amber-800">{t('storeRead.next_requested')}</p>
      ) : (
        <>
          <p className="text-slate-700">{t('storeRead.next_explain')}</p>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => send('/api/member/training/grace', { books: Math.min(max, (summary.owed?.books ?? 0) + 1) })}>
            {t('storeRead.next_button')}
          </button>
        </>
      )}
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}

function TrainingStatusCardWithPrices({ summary, onChanged }: { summary: SchoolSummary; onChanged: () => void }) {
  const { t } = useTranslation();
  const tr = useTr();
  const beginning = useBeginTraining(onChanged);

  if (summary.enrollment !== 'ACTIVE') {
    return (
      <div className="card space-y-2 text-sm">
        <p className="text-slate-700">{t('learn.training_payment_rule', { price: (summary.price ?? 1200).toLocaleString('fr-FR') })}</p>
        {summary.enrollment === 'REVOKED' ? (
          <p className="font-medium text-amber-800">{t('learn.training_stopped')}</p>
        ) : (
          <button type="button" className="btn-primary" disabled={beginning.busy} onClick={() => void beginning.begin()} data-testid="begin-training">
            {summary.enrollment === 'REQUESTED' ? t('learn.go_to_chat') : t('learn.begin_cta')}
          </button>
        )}
        {beginning.error && <p className="text-red-700">{beginning.error}</p>}
      </div>
    );
  }
  // You read first, then you pay. When the next book waits, the two choices come first: pay for what has been read, or
  // continue studying and pay later (a request to the leadership). "Study now, pay later" for several books shows only once
  // Book 1 is passed — before that there is nothing to ask for.
  const next = waitingBook(summary);
  const passedOne = summary.books.some((b) => b.exam?.passed || b.credited);
  const arrivedToPay = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('pay') === '1';
  return (
    <div className="card space-y-3 text-sm" data-testid="school-payments">
      {(summary.owed?.books ?? 0) > 0 ? (
        <p className="font-medium text-slate-800">{t('learn.owed', { count: summary.owed!.books, amount: summary.owed!.amount.toLocaleString('fr-FR') })}</p>
      ) : (
        <p className="font-medium text-green-700">{t('learn.all_paid')}</p>
      )}
      {next && (
        <div className="space-y-1" data-testid="next-waits">
          <p className="text-base font-semibold text-brand-900">{t('next.title', { number: next.trainingOrder })}</p>
          <p className="text-slate-700">{t('next.rule', { number: next.trainingOrder })}</p>
        </div>
      )}
      {!next && !passedOne && <p className="text-slate-600">{t('next.read_first')}</p>}
      {(summary.payableCount ?? 0) > 0 && (
        <PayManyPanel
          price={summary.price ?? 1200}
          owedBooks={summary.owed?.books ?? 0}
          payable={summary.payableCount ?? 0}
          instructions={tr(summary.paymentInstructionsEn ?? '', summary.paymentInstructionsFr) || null}
          onDone={onChanged}
          label={next ? t('next.pay_button', { number: next.trainingOrder }) : undefined}
          note={next ? <PayNowNote summary={summary} next={next} /> : undefined}
          startOpen={arrivedToPay}
        />
      )}
      {next ? (
        <AskToContinue summary={summary} next={next} onDone={onChanged} />
      ) : (
        (passedOne || (summary.graceBooks ?? 0) > 0 || summary.graceRequest) && (
          <GraceBox graceBooks={summary.graceBooks ?? 0} maxGraceBooks={summary.maxGraceBooks ?? 5} request={summary.graceRequest ?? null} onDone={onChanged} />
        )
      )}
    </div>
  );
}

/** On the Learn page: when books are waiting to be paid for, a card that says so and points to paying (several at once if they like). */
export function PayPromptCard({ summary }: { summary: SchoolSummary }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  if (store) return null;
  if (summary.enrollment !== 'ACTIVE' || (summary.payableCount ?? 0) < 1) return null;
  const owed = summary.owed?.books ?? 0;
  const nextWaits = summary.books.some((b) => b.lockedBecause === 'PAYMENT');
  if (owed < 1 && !nextWaits) return null;
  return (
    <section className="card space-y-2 border-amber-300 bg-amber-50" data-testid="pay-prompt-card">
      <p className="font-semibold text-amber-900">
        {owed > 0 ? t('learn.owed', { count: owed, amount: (summary.owed?.amount ?? 0).toLocaleString('fr-FR') }) : t('payPrompt.next_waits')}
      </p>
      <p className="text-sm text-amber-900">{t('payMany.hint')}</p>
      <Link to="/member/school" className="btn-primary inline-block no-underline">
        {t('payPrompt.button')}
      </Link>
    </section>
  );
}
