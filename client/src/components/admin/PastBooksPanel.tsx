import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

// For the central admin: the Leadership Academy books paid for and finished before 6 December 2026. He ticks the ones in his own
// record, and each gets its 500 King's Tokens (once). Books given already show a tick.

interface PastBook {
  personId: string;
  name: string;
  bookNumber: number;
  finishedAt: string;
  given: boolean;
}

export function PastBooksPanel({ base }: { base: string }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<PastBook[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const key = (b: { personId: string; bookNumber: number }) => `${b.personId}:${b.bookNumber}`;

  useEffect(() => {
    api
      .get<{ items: PastBook[] }>(`${base}/past-books`)
      .then((r) => setItems(r.items))
      .catch(() => setItems([]));
  }, [base]);

  if (!items || items.length === 0) return null;
  const waiting = items.filter((b) => !b.given);

  async function give() {
    setBusy(true);
    setMessage(null);
    try {
      const chosen = items!.filter((b) => picked.has(key(b))).map((b) => ({ personId: b.personId, bookNumber: b.bookNumber }));
      const r = await api.post<{ results: { reason: string }[]; items: PastBook[] }>(`${base}/past-books`, { items: chosen });
      setItems(r.items);
      setPicked(new Set());
      setMessage({ kind: 'ok', text: t('tokensAdmin.past_given', { count: r.results.filter((x) => x.reason === 'GIVEN').length }) });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof ApiError ? err.message : t('tokensAdmin.failed') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 border-t border-slate-200 pt-3" data-testid="past-books">
      <h3 className="text-sm font-semibold text-brand-900">{t('tokensAdmin.past_title')}</h3>
      <p className="text-xs text-slate-600">{t('tokensAdmin.past_help')}</p>
      <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
        {items.map((b) => (
          <li key={key(b)}>
            <label className="flex items-center gap-2 px-3 py-2 text-sm">
              {b.given ? (
                <span className="w-4 text-emerald-600">✓</span>
              ) : (
                <input
                  type="checkbox"
                  checked={picked.has(key(b))}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(key(b));
                    else next.delete(key(b));
                    setPicked(next);
                  }}
                />
              )}
              <span className="flex-1 truncate">{b.name}</span>
              <span className="font-semibold text-slate-700">{t('tokensAdmin.past_book', { number: b.bookNumber })}</span>
            </label>
          </li>
        ))}
      </ul>
      {waiting.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary px-3 py-1.5 text-sm" onClick={() => setPicked(new Set(waiting.map(key)))}>
            {t('tokensAdmin.past_all')}
          </button>
          <button type="button" className="btn-primary px-3 py-1.5 text-sm" disabled={busy || picked.size === 0} onClick={() => void give()} data-testid="past-books-give">
            {t('tokensAdmin.past_give', { count: picked.size })}
          </button>
        </div>
      )}
      {message && <p className={`text-sm ${message.kind === 'error' ? 'text-red-700' : 'text-green-700'}`}>{message.text}</p>}
    </div>
  );
}
