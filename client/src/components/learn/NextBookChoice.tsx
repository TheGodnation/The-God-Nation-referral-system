import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { InfoTip } from '../InfoTip';
import { useStoreApp } from '../../lib/storeApp';
import type { SchoolBook, SchoolSummary } from './schoolBits';

// "You read first, then you pay." When the next book waits for payment, the student chooses: pay for what they have read
// (and the next book opens), or continue studying and pay later, which asks the leadership for permission (up to 5 books
// may be owed at once; after that, they pay to continue).

/** The book that is closed until the books already read are paid for (or the leadership lets them continue). */
export function waitingBook(summary: SchoolSummary): SchoolBook | null {
  return summary.books.find((b) => !b.unlocked && b.lockedBecause === 'PAYMENT') ?? null;
}

/** The books already opened and not paid for (nor waiting for a payment to be confirmed). */
function unpaidNumbers(summary: SchoolSummary): number[] {
  return summary.books.filter((b) => b.unlocked && !b.payment).map((b) => b.trainingOrder);
}

/** "Book 1" or "Books 1, 2 and 3". */
export function useBooksLabel() {
  const { t } = useTranslation();
  return (numbers: number[]) => {
    if (numbers.length === 1) return t('next.book_one', { number: numbers[0] });
    const list = `${numbers.slice(0, -1).join(', ')} ${t('next.and')} ${numbers[numbers.length - 1]}`;
    return t('next.book_other', { list });
  };
}

/** What paying now covers: "Pay for Book 1, which you have read (1 200 FCFA), and Book 2 opens." */
export function PayNowNote({ summary, next }: { summary: SchoolSummary; next: SchoolBook }) {
  const { t } = useTranslation();
  const label = useBooksLabel();
  const unpaid = unpaidNumbers(summary);
  if (unpaid.length === 0) return null;
  const amount = (unpaid.length * (summary.price ?? 1200)).toLocaleString('fr-FR');
  return <p className="text-sm text-slate-600" data-testid="pay-now-note">{t('next.pay_note', { books: label(unpaid), amount, number: next.trainingOrder })}</p>;
}

/** The second choice: "Continue studying, pay later" — a request to the leadership for the next book. */
export function AskToContinue({ summary, next, onDone }: { summary: SchoolSummary; next: SchoolBook; onDone: () => void }) {
  const { t } = useTranslation();
  const label = useBooksLabel();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const max = summary.maxGraceBooks ?? 5;
  const owed = summary.owed?.books ?? 0;
  const unpaid = unpaidNumbers(summary);

  if (summary.graceRequest?.status === 'REQUESTED') {
    return <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900" data-testid="later-requested">⏳ {t('next.later_requested', { number: next.trainingOrder })}</p>;
  }
  if (owed >= max) {
    return <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700" data-testid="later-limit">{t('next.later_limit', { max })}</p>;
  }

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/member/training/grace', { books: Math.min(max, owed + 1) });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('payments.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1">
      {summary.graceRequest?.status === 'DECLINED' && <p className="text-sm text-slate-600">{t('payments.grace_declined')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary flex-1 px-4 py-3 text-lg font-bold" disabled={busy} onClick={() => void ask()} data-testid="continue-pay-later">
          <span aria-hidden="true">📖</span> {t('next.later_button')}
        </button>
        <InfoTip>{t('next.later_info', { max })}</InfoTip>
      </div>
      <p className="text-sm text-slate-600">
        {unpaid.length > 0 ? t('next.later_note', { number: next.trainingOrder, books: label(unpaid) }) : t('next.later_note_plain', { number: next.trainingOrder })}
      </p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}

/**
 * The two choices together, for the exam result screen and the closed book's own page. "Pay now" leads to the Academy page,
 * where the payment form opens at once.
 */
export function NextBookChoice({ summary, onDone, heading }: { summary: SchoolSummary; onDone: () => void; heading?: ReactNode }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  const next = waitingBook(summary);
  if (store || !next) return null;
  return (
    <div className="card space-y-3 border-2 border-brand-200 text-left" data-testid="next-book-choice">
      {heading}
      <p className="font-semibold text-brand-900">{t('next.title', { number: next.trainingOrder })}</p>
      <p className="text-sm text-slate-700">{t('next.rule', { number: next.trainingOrder })}</p>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/member/school?pay=1" className="btn-primary flex-1 px-4 py-3 text-center text-lg font-bold no-underline" data-testid="pay-now-continue">
            <span aria-hidden="true">💳</span> {t('next.pay_button', { number: next.trainingOrder })}
          </Link>
          <InfoTip>{t('payMany.hint')}</InfoTip>
        </div>
        <PayNowNote summary={summary} next={next} />
      </div>
      <AskToContinue summary={summary} next={next} onDone={onDone} />
    </div>
  );
}
