import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

// One simple list for the central admin: every request that is waiting for a "yes" (a student asking to start, a book
// payment to confirm, "let me continue before I pay", "let me try the exam again", a certificate). Each one is a card
// with a big green button. It only uses the answers the older sections below already use; nothing new on the server.

type Kind = 'START' | 'PAYMENT' | 'GRACE' | 'RETAKE' | 'CERTIFICATE';

interface Card {
  key: string;
  kind: Kind;
  name: string;
  at: string;
  /** Plain-words detail lines under the title. */
  lines: string[];
  warn?: string;
  yes: () => Promise<void>;
  no?: () => Promise<void>;
  noConfirm?: string;
}

const fcfa = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;

interface TraineeRow { personId: string; name: string; whatsappNumber: string; requestedAt: string | null }
interface PaymentRow {
  id: string;
  person: { name: string } | null;
  bookNumber: number | null;
  bookNumbers?: number[];
  bookCount?: number;
  amount: number;
  reference: string | null;
  createdAt: string;
}
interface GraceRow { id: string; person: { name: string }; books: number; requestedAt?: string }
interface RetakeRow { id: string; requestedAt: string; person: { name: string }; bookNumber: number | null; bookTitleEn: string; unusedSets: number }
interface CertRow {
  id: string;
  accountName: string;
  nameOnCertificate: string;
  delivery?: 'POST' | 'EMAIL' | 'COLLECT';
  address?: string | null;
  status: string;
  requestedAt: string;
  progress?: { eligible: boolean; passed: number; total: number } | null;
}

async function listOf<T>(path: string): Promise<T[]> {
  try {
    return (await api.get<{ items: T[] }>(path)).items ?? [];
  } catch {
    return [];
  }
}

export function ApprovalsInbox({ onChanged, onCount }: { onChanged?: () => void; onCount?: (n: number) => void }) {
  const { t } = useTranslation();
  const [cards, setCards] = useState<Card[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [trainees, payments, grace, retakes, certs] = await Promise.all([
      listOf<TraineeRow>('/api/admin/library/trainees?status=REQUESTED'),
      listOf<PaymentRow>('/api/admin/library/payments'),
      listOf<GraceRow>('/api/admin/library/grace'),
      listOf<RetakeRow>('/api/admin/library/retakes'),
      listOf<CertRow>('/api/admin/certificates'),
    ]);
    const next: Card[] = [];
    for (const r of trainees) {
      next.push({
        key: `start-${r.personId}`,
        kind: 'START',
        name: r.name,
        at: r.requestedAt ?? '',
        lines: [t('approvals.start_line')],
        yes: async () => { await api.post('/api/admin/library/trainees', { personId: r.personId }); },
      });
    }
    for (const p of payments) {
      const books = (p.bookCount ?? 1) > 1 ? t('approvals.books_many', { numbers: (p.bookNumbers ?? []).join(', ') }) : t('approvals.book_one', { number: p.bookNumber ?? '' });
      next.push({
        key: `pay-${p.id}`,
        kind: 'PAYMENT',
        name: p.person?.name ?? '—',
        at: p.createdAt,
        lines: [t('approvals.payment_line', { books, amount: fcfa(p.amount) }), p.reference ? t('approvals.payment_ref', { ref: p.reference }) : ''].filter(Boolean),
        yes: async () => { await api.post(`/api/admin/library/payments/${p.id}`, { decision: 'CONFIRM' }); },
        no: async () => { await api.post(`/api/admin/library/payments/${p.id}`, { decision: 'REJECT' }); },
        noConfirm: t('approvals.payment_no_confirm') ?? undefined,
      });
    }
    for (const g of grace) {
      next.push({
        key: `grace-${g.id}`,
        kind: 'GRACE',
        name: g.person.name,
        at: g.requestedAt ?? '',
        lines: [t('approvals.grace_line', { count: g.books })],
        yes: async () => { await api.post(`/api/admin/library/grace/${g.id}`, { decision: 'GRANT', books: g.books }); },
        no: async () => { await api.post(`/api/admin/library/grace/${g.id}`, { decision: 'DECLINE' }); },
      });
    }
    for (const r of retakes) {
      next.push({
        key: `retake-${r.id}`,
        kind: 'RETAKE',
        name: r.person.name,
        at: r.requestedAt,
        lines: [t('approvals.retake_line', { number: r.bookNumber ?? '', title: r.bookTitleEn })],
        warn: r.unusedSets === 0 ? (t('approvals.retake_no_sets') ?? undefined) : undefined,
        yes: async () => { await api.post(`/api/admin/library/retakes/${r.id}`, { decision: 'GRANT' }); },
        no: async () => { await api.post(`/api/admin/library/retakes/${r.id}`, { decision: 'DECLINE' }); },
      });
    }
    for (const c of certs.filter((x) => x.status === 'REQUESTED' || x.status === 'PAID')) {
      next.push({
        key: `cert-${c.id}`,
        kind: 'CERTIFICATE',
        name: c.accountName,
        at: c.requestedAt,
        lines: [
          t('approvals.cert_line', { name: c.nameOnCertificate }),
          c.delivery === 'POST' ? t('approvals.cert_post', { address: c.address ?? '—' }) : c.delivery === 'COLLECT' ? t('approvals.cert_collect') : t('approvals.cert_email'),
        ],
        warn: c.progress && !c.progress.eligible ? (t('approvals.cert_not_ready', { passed: c.progress.passed, total: c.progress.total }) ?? undefined) : undefined,
        yes: async () => {
          if (!window.confirm(t('approvals.cert_confirm', { name: c.nameOnCertificate }) ?? '')) throw new Cancelled();
          try {
            await api.post(`/api/admin/certificates/${c.id}/issue`, {});
          } catch (err) {
            if (err instanceof ApiError && err.code === 'NOT_COMPLETE' && window.confirm(t('approvals.cert_incomplete', { passed: c.progress?.passed ?? '?', total: c.progress?.total ?? '?' }) ?? '')) {
              await api.post(`/api/admin/certificates/${c.id}/issue`, { override: true });
              return;
            }
            throw err;
          }
        },
        no: async () => { await api.post(`/api/admin/certificates/${c.id}/cancel`, {}); },
        noConfirm: t('approvals.cert_no_confirm') ?? undefined,
      });
    }
    next.sort((a, b) => (a.at || '9').localeCompare(b.at || '9'));
    setCards(next);
    onCount?.(next.length);
  }, [t, onCount]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, []);

  async function run(card: Card, which: 'yes' | 'no') {
    const fn = which === 'yes' ? card.yes : card.no;
    if (!fn) return;
    if (which === 'no' && card.noConfirm && !window.confirm(card.noConfirm)) return;
    setBusy(card.key);
    setError(null);
    setDone(null);
    try {
      await fn();
      setDone(which === 'yes' ? t('approvals.done_yes', { name: card.name }) : t('approvals.done_no', { name: card.name }));
      await load();
      onChanged?.();
    } catch (err) {
      if (!(err instanceof Cancelled)) setError(err instanceof ApiError ? err.message : t('approvals.failed'));
    } finally {
      setBusy(null);
    }
  }

  const label: Record<Kind, string> = {
    START: t('approvals.kind_start'),
    PAYMENT: t('approvals.kind_payment'),
    GRACE: t('approvals.kind_grace'),
    RETAKE: t('approvals.kind_retake'),
    CERTIFICATE: t('approvals.kind_certificate'),
  };
  const colour: Record<Kind, string> = {
    START: 'bg-sky-100 text-sky-900',
    PAYMENT: 'bg-emerald-100 text-emerald-900',
    GRACE: 'bg-violet-100 text-violet-900',
    RETAKE: 'bg-orange-100 text-orange-900',
    CERTIFICATE: 'bg-amber-100 text-amber-900',
  };
  const yesText: Record<Kind, string> = {
    START: t('approvals.yes_start'),
    PAYMENT: t('approvals.yes_payment'),
    GRACE: t('approvals.yes_grace'),
    RETAKE: t('approvals.yes_retake'),
    CERTIFICATE: t('approvals.yes_certificate'),
  };

  return (
    <section className="card space-y-4 border-2 border-emerald-300" data-testid="approvals-inbox">
      <div>
        <h3 className="text-lg font-bold text-brand-900">
          ✅ {t('approvals.title')}{' '}
          {cards && cards.length > 0 && <span className="ml-1 rounded-full bg-amber-400 px-2.5 py-0.5 text-sm text-amber-950" data-testid="approvals-count">{cards.length}</span>}
        </h3>
        <p className="text-sm text-slate-600">{t('approvals.help')}</p>
      </div>
      {done && <p role="status" className="rounded-lg bg-green-50 p-2 text-sm font-semibold text-green-800" data-testid="approvals-done">✓ {done}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {cards === null && <p className="text-sm text-slate-500">{t('library.loading')}</p>}
      {cards && cards.length === 0 && <p className="rounded-lg bg-slate-50 p-3 text-center text-base text-slate-600" data-testid="approvals-empty">🎉 {t('approvals.none')}</p>}
      <ul className="space-y-3">
        {(cards ?? []).map((c) => (
          <li key={c.key} className="space-y-2 rounded-xl border border-slate-200 bg-white p-4" data-testid={`approval-${c.key}`}>
            <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${colour[c.kind]}`}>{label[c.kind]}</span>
            <p className="text-lg font-bold text-slate-900">{c.name}</p>
            {c.lines.map((line) => (
              <p key={line} className="text-base text-slate-700">{line}</p>
            ))}
            {c.warn && <p className="rounded-lg bg-amber-50 p-2 text-sm font-medium text-amber-900">⚠️ {c.warn}</p>}
            <button type="button" className="w-full rounded-xl bg-green-600 px-4 py-3 text-base font-bold text-white hover:bg-green-700 disabled:opacity-60" disabled={busy === c.key} onClick={() => void run(c, 'yes')} data-testid={`approve-${c.key}`}>
              ✅ {yesText[c.kind]}
            </button>
            {c.no && (
              <button type="button" className="block w-full py-1 text-center text-sm text-slate-500 underline" disabled={busy === c.key} onClick={() => void run(c, 'no')} data-testid={`decline-${c.key}`}>
                {t('approvals.no')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

class Cancelled extends Error {}
