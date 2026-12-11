import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { SearchPicker } from './SearchPicker';
import { TokenText } from '../TokenText';

// Leaders who studied on WhatsApp before the app: the central admin searches one person (name or WhatsApp number),
// then says how many books they completed there. Those books open for them, owe nothing and count as passed.
interface CreditView {
  personId: string;
  name: string;
  whatsappNumber: string;
  enrolled: boolean;
  booksCredited: number;
  booksPaid?: number;
  totalBooks: number;
  booksOnSite: number;
  passedByExam: number;
}

export function WhatsAppCredit({ onChanged }: { onChanged?: () => void }) {
  const { t } = useTranslation();
  const [view, setView] = useState<CreditView | null>(null);
  const [books, setBooks] = useState('0');
  const [paid, setPaid] = useState('0');
  const [paidTouched, setPaidTouched] = useState(false);
  const [notify, setNotify] = useState(true);
  // 200 King's Tokens for each book both finished and paid: on by default.
  const [tokens, setTokens] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function pick(person: { id: string }) {
    setNote(null);
    try {
      const v = await api.get<CreditView>(`/api/admin/library/trainees/${person.id}/credit`);
      setView(v);
      setBooks(String(v.booksCredited));
      setPaid(String(v.booksPaid ?? v.booksCredited));
      setPaidTouched(false);
      setNotify(true);
      setTokens(true);
    } catch {
      setView(null);
      setNote({ ok: false, text: t('whatsappCredit.load_failed') });
    }
  }

  async function save() {
    if (!view) return;
    const count = parseInt(books, 10);
    const paidCount = parseInt(paid, 10);
    if (!Number.isInteger(count) || count < 0 || count > view.totalBooks || !Number.isInteger(paidCount) || paidCount < 0 || paidCount > view.totalBooks) {
      setNote({ ok: false, text: t('whatsappCredit.bad_number', { total: view.totalBooks }) });
      return;
    }
    // Lowering the number takes books away from the person: ask first.
    if (count < view.booksCredited && !window.confirm(t('whatsappCredit.confirm_lower', { name: view.name, from: view.booksCredited, to: count }) ?? '')) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await api.post<{ booksCredited: number; booksPaid?: number; notified: boolean; tokens?: number; tokenBooks?: number }>(`/api/admin/library/trainees/${view.personId}/credit`, { books: count, paid: paidCount, notify, tokens });
      setView({ ...view, booksCredited: res.booksCredited, booksPaid: res.booksPaid ?? paidCount, enrolled: true });
      setNote({ ok: true, text: t('whatsappCredit.saved', { name: view.name, count: res.booksCredited }) + (res.notified ? ` ${t('whatsappCredit.told')}` : '') + (res.tokenBooks ? ` ${t('whatsappCredit.tokens_given', { books: res.tokenBooks, tokens: res.tokens })}` : '') });
      onChanged?.();
    } catch (err) {
      setNote({ ok: false, text: err instanceof ApiError ? err.message : t('whatsappCredit.save_failed') });
    } finally {
      setBusy(false);
    }
  }

  const studiedNow = parseInt(books, 10) || 0;
  const paidNow = parseInt(paid, 10) || 0;
  const owingNow = Math.max(0, studiedNow - paidNow);

  return (
    <section className="card space-y-3" data-testid="whatsapp-credit">
      <h3 className="font-semibold text-brand-900">{t('whatsappCredit.title')}</h3>
      <p className="text-sm text-slate-600">{t('whatsappCredit.help')}</p>
      <SearchPicker
        placeholder={t('library.search_person') ?? ''}
        searchPath="/api/admin/people?search="
        renderLabel={(p) => `${p.name} (${p.whatsappNumber})`}
        actionLabel={t('whatsappCredit.choose')}
        searchButtonLabel={t('library.search')}
        onPick={(p) => void pick(p)}
      />
      {view && (
        <div className="space-y-3 rounded-lg bg-slate-50 p-3">
          <p className="text-sm">
            <span className="font-semibold">{view.name}</span> <span className="text-slate-500">{view.whatsappNumber}</span>
          </p>
          <p className="text-xs text-slate-600" data-testid="credit-now">
            {view.booksCredited > 0 ? t('whatsappCredit.now', { count: view.booksCredited }) : t('whatsappCredit.none_yet')}
            {` · ${t('whatsappCredit.paid_now', { count: view.booksPaid ?? view.booksCredited })}`}
            {view.passedByExam > 0 && ` · ${t('whatsappCredit.by_exam', { count: view.passedByExam })}`}
            {!view.enrolled && ` · ${t('whatsappCredit.not_started')}`}
          </p>
          <label className="block text-sm font-medium text-slate-800">
            {t('whatsappCredit.label', { total: view.totalBooks })}
            <input
              type="number"
              min={0}
              max={view.totalBooks}
              inputMode="numeric"
              className="input mt-1 w-28"
              value={books}
              onChange={(e) => {
                setBooks(e.target.value);
                if (!paidTouched) setPaid(e.target.value);
              }}
              data-testid="credit-input"
            />
          </label>
          <label className="block text-sm font-medium text-slate-800">
            {t('whatsappCredit.paid_label', { total: view.totalBooks })}
            <input
              type="number"
              min={0}
              max={view.totalBooks}
              inputMode="numeric"
              className="input mt-1 w-28"
              value={paid}
              onChange={(e) => {
                setPaid(e.target.value);
                setPaidTouched(true);
              }}
              data-testid="paid-input"
            />
          </label>
          {owingNow > 0 && (
            <p className="rounded bg-amber-50 px-2 py-1 text-sm font-semibold text-amber-900" data-testid="owing-line">{t('whatsappCredit.owing', { count: owingNow })}</p>
          )}
          {paidNow > studiedNow && <p className="text-sm text-slate-600" data-testid="advance-line">{t('whatsappCredit.advance', { count: paidNow - studiedNow })}</p>}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            {t('whatsappCredit.tell_them')}
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700" data-testid="credit-tokens-box">
            <input type="checkbox" checked={tokens} onChange={(e) => setTokens(e.target.checked)} data-testid="credit-tokens" />
            <TokenText text={t('whatsappCredit.give_tokens')} />
          </label>
          <button type="button" className="btn-primary px-4 py-2 text-sm" disabled={busy} onClick={() => void save()} data-testid="credit-save">
            {t('whatsappCredit.save')}
          </button>
        </div>
      )}
      {note && (
        <p className={`text-sm ${note.ok ? 'text-green-700' : 'text-red-700'}`} role="status">
          {note.text}
        </p>
      )}
    </section>
  );
}

interface PendingRow {
  personId: string;
  name: string;
  books: number;
  missing: number;
  tokens: number;
}

/**
 * People credited before the tokens existed (or with the box unticked): their books' tokens are never given by themselves. The central
 * admin sees them here and approves, one by one or all at once.
 */
export function CreditTokensPanel() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<PendingRow[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<{ items: PendingRow[] }>('/api/admin/library/credit-tokens')
      .then((r) => alive && setRows(r.items))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);

  if (!rows || rows.length === 0) return null;
  const chosen = rows.filter((r) => picked.has(r.personId));
  const total = chosen.reduce((a, r) => a + r.tokens, 0);

  async function give() {
    if (chosen.length === 0) return;
    if (!window.confirm(t('whatsappCredit.pending_confirm', { people: chosen.length, tokens: total }) ?? '')) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await api.post<{ results: { books: number; tokens: number }[]; items: PendingRow[] }>('/api/admin/library/credit-tokens', { personIds: chosen.map((r) => r.personId) });
      setRows(res.items);
      setPicked(new Set());
      setNote(t('whatsappCredit.pending_done', { books: res.results.reduce((a, r) => a + r.books, 0), tokens: res.results.reduce((a, r) => a + r.tokens, 0) }));
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : t('whatsappCredit.save_failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3" data-testid="credit-tokens-pending">
      <h3 className="font-semibold text-brand-900">
        <TokenText text={t('whatsappCredit.pending_title')} />
      </h3>
      <p className="text-sm text-slate-600">{t('whatsappCredit.pending_help')}</p>
      <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">{t('whatsappCredit.pending_limit')}</p>
      <div className="flex gap-3 text-sm">
        <button type="button" className="font-semibold text-brand-700 underline" onClick={() => setPicked(new Set(rows.map((r) => r.personId)))} data-testid="pending-all">
          {t('whatsappCredit.pending_all')}
        </button>
        <button type="button" className="text-slate-600 underline" onClick={() => setPicked(new Set())}>
          {t('whatsappCredit.pending_none')}
        </button>
      </div>
      <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded border border-slate-200">
        {rows.map((r) => (
          <li key={r.personId} className="flex items-center gap-2 px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={picked.has(r.personId)}
              onChange={(e) =>
                setPicked((prev) => {
                  const next = new Set(prev);
                  if (e.target.checked) next.add(r.personId);
                  else next.delete(r.personId);
                  return next;
                })
              }
              aria-label={r.name}
              data-testid={`pending-${r.personId}`}
            />
            <span className="min-w-0 flex-1 truncate font-medium">{r.name}</span>
            <span className="text-slate-600">{t('whatsappCredit.pending_row', { books: r.missing, tokens: r.tokens })}</span>
          </li>
        ))}
      </ul>
      <button type="button" className="btn-primary px-4 py-2 text-sm" disabled={busy || chosen.length === 0} onClick={() => void give()} data-testid="pending-give">
        {t('whatsappCredit.pending_give', { people: chosen.length, tokens: total })}
      </button>
      {note && <p className="text-sm text-green-700" role="status">{note}</p>}
    </section>
  );
}
