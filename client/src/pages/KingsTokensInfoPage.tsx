import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { api } from '../lib/api';
import { isStoreApp } from '../lib/storeApp';

// Public page: /kings-tokens — what King's Tokens are and how they are earned. Every mention of King's Tokens in the app opens it
// (see components/TokenText.tsx). The amounts come from the server (today's block), so the page stays right after each halving.

interface Rules {
  rates: { dailyEarly: number; dailyNormal: number; exam: number; teacher: number; gathering: number; invite: number; book: number };
  memberCeiling: number;
  nextHalving: { block: number; on: string } | null;
  maxSupply: number;
  /** Whether tokens can pay toward Leadership Academy books right now. */
  spendEnabled?: boolean;
}

const FALLBACK: Rules = {
  rates: { dailyEarly: 10, dailyNormal: 5, exam: 5, teacher: 200, gathering: 200, invite: 400, book: 200 },
  memberCeiling: 167693,
  nextHalving: { block: 1462, on: '2030-12-01T00:00:00.000Z' },
  maxSupply: 1_000_000_000,
};

export function KingsTokensInfoPage() {
  const { t, i18n } = useTranslation();
  useDocumentMeta(t('kingsInfo.title'), t('kingsInfo.intro'));
  const [rules, setRules] = useState<Rules>(FALLBACK);
  useEffect(() => {
    let alive = true;
    api
      .get<Rules>('/api/token-rules')
      .then((r) => alive && r?.rates && setRules(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const lang = i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB';
  const num = (n: number) => n.toLocaleString(lang, { maximumFractionDigits: 6 });
  const r = rules.rates;
  const rows: [string, string][] = [
    [t('kingsInfo.earn_daily'), t('kingsInfo.per_answer', { early: num(r.dailyEarly), normal: num(r.dailyNormal) })],
    [t('kingsInfo.earn_exam'), t('kingsInfo.per_correct', { n: num(r.exam) })],
    [t('kingsInfo.earn_teacher'), num(r.teacher)],
    [t('kingsInfo.earn_gathering'), num(r.gathering)],
    [t('kingsInfo.earn_invite'), t('kingsInfo.per_invite', { half: num(r.invite / 2) })],
    [t('kingsInfo.earn_book'), t('kingsInfo.per_book', { n: num(r.book) })],
  ];
  const store = isStoreApp();

  return (
    <PageShell whatsapp>
      <article className="mx-auto max-w-2xl space-y-5 px-4 py-8" data-testid="kings-info">
        <header className="rounded-2xl bg-gradient-to-br from-brand-900 to-brand-700 p-5 text-white">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-gold-400">{t('kingsInfo.kicker')}</p>
          <h1 className="mt-1 font-display text-2xl font-bold">👑 {t('kingsInfo.title')}</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-indigo-100">{t('kingsInfo.intro')}</p>
        </header>

        <section className="card space-y-2">
          <h2 className="text-lg font-bold text-brand-900">{t('kingsInfo.how_title')}</h2>
          <table className="w-full text-sm" data-testid="kings-info-rates">
            <tbody className="divide-y divide-slate-100">
              {rows.map(([what, amount]) => (
                <tr key={what}>
                  <td className="py-2 pr-3 text-slate-700">{what}</td>
                  <td className="whitespace-nowrap py-2 text-right font-bold text-amber-800">👑 {amount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-slate-500">{t('kingsInfo.how_note')}</p>
        </section>

        <section className="card space-y-2">
          <h2 className="text-lg font-bold text-brand-900">{t('kingsInfo.limit_title')}</h2>
          <p className="text-slate-700">{t('kingsInfo.limit_text', { n: num(Math.floor(rules.memberCeiling)) })}</p>
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">{t('kingsInfo.first_generation')}</p>
        </section>

        <section className="card space-y-2">
          <h2 className="text-lg font-bold text-brand-900">{t('kingsInfo.halving_title')}</h2>
          <p className="text-slate-700">{t('kingsInfo.halving_text')}</p>
          {rules.nextHalving && <p className="text-sm font-semibold text-brand-700">{t('kingsInfo.next_halving', { date: new Date(rules.nextHalving.on).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }) })}</p>}
        </section>

        <section className="card space-y-2">
          <h2 className="text-lg font-bold text-brand-900">{t('kingsInfo.supply_title')}</h2>
          <p className="text-slate-700">{t('kingsInfo.supply_text', { n: num(rules.maxSupply) })}</p>
        </section>

        <section className="card space-y-2">
          <h2 className="text-lg font-bold text-brand-900">{t('kingsInfo.ranking_title')}</h2>
          <p className="text-slate-700">{t('kingsInfo.ranking_text')}</p>
        </section>

        {!store && rules.spendEnabled && (
          <section className="card space-y-2">
            <h2 className="text-lg font-bold text-brand-900">{t('kingsInfo.use_title')}</h2>
            <p className="text-slate-700">{t('kingsInfo.use_text')}</p>
          </section>
        )}

        <div className="flex flex-wrap gap-2">
          <Link to="/member/tokens" className="btn-primary no-underline">
            {t('kingsInfo.my_tokens')}
          </Link>
          <Link to="/member/tokens/ranking" className="btn-secondary no-underline">
            {t('kingsInfo.see_ranking')}
          </Link>
        </div>
      </article>
    </PageShell>
  );
}
