import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { InfoTip } from '../InfoTip';
import { api, ApiError } from '../../lib/api';
import { AgentPicker } from './PayWithAgent';
import { UseTokensBox, useSpendQuote } from './UseTokens';

// Paying for leadership books (1,200 FCFA each, before the next book opens)
// and "study now, pay later" grace. Manual Mobile Money is the normal way:
// pay to the ministry's number, then send the transaction ID for the
// central admin to confirm. "Pay now" appears only once a payment company
// is connected on the server.

const fcfa = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;

export function PayBookPanel({
  bookId,
  bookNumber,
  price,
  instructions,
  automatic,
  onDone,
}: {
  bookId: string;
  bookNumber: number;
  price: number;
  instructions: string | null;
  automatic: boolean;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startedAutomatic, setStartedAutomatic] = useState(false);
  const [useTokens, setUseTokens] = useState(false);
  const quote = useSpendQuote(1);

  async function send(path: string, body: Record<string, unknown>) {
    setError(null);
    setBusy(true);
    try {
      await api.post(path, body);
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('payments.failed'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    if (reference.trim().length < 3) return setError(t('payments.need_reference'));
    if (await send(`/api/member/training/books/${bookId}/payments`, { reference: reference.trim(), payerPhone: phone.trim() || undefined, ...(useTokens && quote ? { useTokens: true } : {}) })) onDone();
  }

  async function payNow() {
    if (!phone.trim()) return setError(t('payments.need_phone'));
    if (await send(`/api/member/training/books/${bookId}/pay-now`, { phone: phone.trim() })) {
      setStartedAutomatic(true);
      onDone();
    }
  }

  if (!open) {
    return (
      <button type="button" className="btn-primary px-3 py-1.5 text-sm" onClick={() => setOpen(true)}>
        {t('payments.pay_book', { price: fcfa(price) })}
      </button>
    );
  }

  return (
    <div className="mt-2 w-full space-y-3 rounded-lg border border-brand-100 bg-brand-50 p-3 text-sm" data-testid={`pay-book-${bookNumber}`}>
      <p className="font-semibold text-brand-900">{t('payments.title', { number: bookNumber, price: fcfa(price) })}</p>
      <UseTokensBox quote={quote} checked={useTokens} onChange={setUseTokens} />
      <AgentPicker bookId={bookId} useTokens={useTokens && Boolean(quote)} />
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('payAgents.or_yourself')}</p>
      {instructions ? <p className="whitespace-pre-wrap text-slate-700">{instructions}</p> : <p className="text-slate-600">{t('payments.no_instructions')}</p>}
      {startedAutomatic && <p className="font-medium text-green-700">{t('payments.approve_on_phone')}</p>}
      <form onSubmit={claim} className="space-y-2" noValidate>
        <label className="label" htmlFor={`ref-${bookId}`}>
          {t('payments.reference_label')}
        </label>
        <input id={`ref-${bookId}`} className="input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="MP241021.1234.A56789" />
        <label className="label" htmlFor={`phone-${bookId}`}>
          {t('payments.phone_label')}
        </label>
        <input id={`phone-${bookId}`} className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+237 6XX XXX XXX" />
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary" disabled={busy}>
            {t('payments.i_have_paid')}
          </button>
          {automatic && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={payNow}>
              {t('payments.pay_now')}
            </button>
          )}
          <button type="button" className="text-slate-500 underline" onClick={() => setOpen(false)}>
            {t('payments.cancel')}
          </button>
        </div>
      </form>
    </div>
  );
}

// Pay for several books at once — all that are owed ("study now, pay later"),
// or ahead: the next unpaid books in order, open or not yet.
export function PayManyPanel({
  price,
  owedBooks,
  payable,
  instructions,
  onDone,
  label,
  note,
  startOpen = false,
  small = false,
}: {
  price: number;
  owedBooks: number;
  payable: number;
  instructions: string | null;
  onDone: () => void;
  /** The big button's words (default "Pay now"). */
  label?: string;
  /** A line under the button saying what paying now covers. */
  note?: ReactNode;
  /** Opened straight away (arriving from "Pay now" elsewhere). */
  startOpen?: boolean;
  /** The quiet look, on a book's own page beside "Pay for this book". */
  small?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(startOpen);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (startOpen) box.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [startOpen]);
  const [count, setCount] = useState(Math.min(Math.max(owedBooks, 1), payable));
  const [reference, setReference] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [useTokens, setUseTokens] = useState(false);
  const quote = useSpendQuote(count);

  if (payable < 1) return null;
  if (!open) {
    if (small) {
      return (
        <div className="space-y-1" data-testid="pay-many-hint">
          <p className="text-sm text-slate-700">{t('payMany.hint')}</p>
          <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => setOpen(true)}>
            {t('payMany.open_several')}
          </button>
        </div>
      );
    }
    return (
      <div className="space-y-1" data-testid="pay-many-hint">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-primary flex-1 px-4 py-3 text-lg font-bold" onClick={() => setOpen(true)} data-testid="pay-now">
            <span aria-hidden="true">💳</span> {label ?? t('payMany.open')}
          </button>
          <InfoTip>{t('payMany.hint')}</InfoTip>
        </div>
        {note}
      </div>
    );
  }

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    if (reference.trim().length < 3) return setError(t('payments.need_reference'));
    setError(null);
    setBusy(true);
    try {
      await api.post('/api/member/training/payments', { count, reference: reference.trim(), payerPhone: phone.trim() || undefined, ...(useTokens && quote ? { useTokens: true } : {}) });
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('payments.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={box} className="space-y-3 rounded-lg border border-brand-100 bg-brand-50 p-3" data-testid="pay-many">
      <p className="font-semibold text-brand-900">{t('payMany.title')}</p>
      <label className="label" htmlFor="pay-many-count">
        {t('payMany.how_many')}
      </label>
      <select id="pay-many-count" className="input" value={count} onChange={(e) => setCount(parseInt(e.target.value, 10))}>
        {Array.from({ length: payable }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            {t('payMany.books', { count: n })}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-2 text-xs">
        {owedBooks > 0 && owedBooks <= payable && (
          <button type="button" className="rounded-full bg-white px-3 py-1 font-semibold text-brand-700 shadow-sm" onClick={() => setCount(owedBooks)}>
            {t('payMany.what_i_owe', { count: owedBooks })}
          </button>
        )}
        <button type="button" className="rounded-full bg-white px-3 py-1 font-semibold text-brand-700 shadow-sm" onClick={() => setCount(payable)}>
          {t('payMany.all_remaining', { count: payable })}
        </button>
      </div>
      <p className="text-base font-bold text-brand-900" data-testid="pay-many-total">
        {t('payMany.total', { count, amount: fcfa(count * price) })}
      </p>
      <p className="text-xs text-slate-500">{t('payMany.ahead_note')}</p>
      <UseTokensBox quote={quote} checked={useTokens} onChange={setUseTokens} />
      <AgentPicker count={count} useTokens={useTokens && Boolean(quote)} />
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('payAgents.or_yourself')}</p>
      {instructions ? <p className="whitespace-pre-wrap text-slate-700">{instructions}</p> : <p className="text-slate-600">{t('payments.no_instructions')}</p>}
      <form onSubmit={claim} className="space-y-2" noValidate>
        <label className="label" htmlFor="pay-many-ref">
          {t('payments.reference_label')}
        </label>
        <input id="pay-many-ref" className="input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="MP241021.1234.A56789" />
        <label className="label" htmlFor="pay-many-phone">
          {t('payments.phone_label')}
        </label>
        <input id="pay-many-phone" className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+237 6XX XXX XXX" />
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <button type="submit" className="btn-primary" disabled={busy}>
            {t('payments.i_have_paid')}
          </button>
          <button type="button" className="text-slate-500 underline" onClick={() => setOpen(false)}>
            {t('payments.cancel')}
          </button>
        </div>
      </form>
    </div>
  );
}

export function GraceBox({
  graceBooks,
  maxGraceBooks,
  request,
  onDone,
}: {
  graceBooks: number;
  maxGraceBooks: number;
  request: { status: 'REQUESTED' | 'GRANTED' | 'DECLINED'; books: number } | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [books, setBooks] = useState(Math.min(2, maxGraceBooks));
  const [error, setError] = useState<string | null>(null);

  async function ask() {
    setError(null);
    try {
      await api.post('/api/member/training/grace', { books });
      setOpen(false);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('payments.failed'));
    }
  }

  return (
    <div className="space-y-2 text-sm">
      {graceBooks > 0 && <p className="font-medium text-green-700">{t('payments.grace_active', { count: graceBooks })}</p>}
      {request?.status === 'REQUESTED' ? (
        <p className="text-amber-800">{t('payments.grace_requested', { count: request.books })}</p>
      ) : open ? (
        <div className="space-y-2 rounded-lg bg-slate-50 p-3">
          <p className="text-slate-700">{t('payments.grace_explain', { max: maxGraceBooks })}</p>
          <label className="label" htmlFor="grace-books">
            {t('payments.grace_how_many')}
          </label>
          <select id="grace-books" className="input" value={books} onChange={(e) => setBooks(parseInt(e.target.value, 10))}>
            {Array.from({ length: maxGraceBooks }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {t('payments.grace_books', { count: n })}
              </option>
            ))}
          </select>
          {error && (
            <p role="alert" className="text-red-700">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-primary" onClick={ask}>
              {t('payments.grace_send')}
            </button>
            <button type="button" className="text-slate-500 underline" onClick={() => setOpen(false)}>
              {t('payments.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {request?.status === 'DECLINED' && <p className="text-slate-600">{t('payments.grace_declined')}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-primary flex-1 px-4 py-3 text-lg font-bold" onClick={() => setOpen(true)} data-testid="study-now-pay-later">
              <span aria-hidden="true">📖</span> {graceBooks > 0 ? t('payments.grace_change') : t('payments.grace_ask')}
            </button>
            <InfoTip>{t('payments.grace_info')}</InfoTip>
          </div>
        </>
      )}
    </div>
  );
}
