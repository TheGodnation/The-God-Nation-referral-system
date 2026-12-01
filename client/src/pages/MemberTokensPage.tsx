import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { api } from '../lib/api';
import { useStoreApp } from '../lib/storeApp';

interface TokensData {
  started: boolean;
  startsAt: string | null;
  usable: boolean;
  spend?: { enabled: boolean; valueFcfa: number; maxPercent: number };
  balance: { earned: number; bought: number; total: number };
  foundation: { total: number };
  clinicRate: number | null;
  nextHalving: { at: string; rate: number } | null;
  schedule: { fromYear: number; toYear: number | null; clinic: number; book: number }[];
  history: {
    id: string;
    at: string;
    reason: 'CLINIC_EXAM' | 'DAILY_READING' | 'FOUNDATION_SHARE' | 'SPEND_HOLD' | 'SPEND_RELEASE' | 'TREASURY_SHARE' | 'SPEND_BURN';
    kind: 'EARNED' | 'BOUGHT';
    amount: number;
    correctAnswers: number | null;
    ratePerAnswer: number | null;
    examNumber: number | null;
    monthTitleEn: string | null;
    monthTitleFr: string | null;
    bookNumber: number | null;
  }[];
}

const fmt = (n: number, lang: string) => n.toLocaleString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 2 });

// "King's Tokens": the member's own balance and history, what a correct answer
// earns now and when that halves, and the foundation's balance. Tokens only
// accumulate for now; they cannot be used until the announcement.
export function MemberTokensPage() {
  const { t, i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  // The Google Play version shows the same thing as plain "study points": a reward for studying, with no prices,
  // spending, halving, burning or foundation wording.
  const store = useStoreApp();
  const [data, setData] = useState<TokensData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api
      .get<TokensData>('/api/member/tokens')
      .then(setData)
      .catch(() => setFailed(true));
  }, []);

  // In the Play version only the points earned by studying are listed: nothing about using, holding or giving them.
  const shownHistory = (data?.history ?? []).filter((h) => !store || h.reason === 'CLINIC_EXAM' || h.reason === 'DAILY_READING');
  const day = (iso: string) => new Date(iso).toLocaleDateString(isFr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl space-y-4 px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-brand-900">{store ? '⭐' : '👑'} {t(store ? 'storePoints.title' : 'tokens.title')}</h1>
          <NotificationBell />
        </div>
        <p className="text-slate-700">{t(store ? 'storePoints.intro' : 'tokens.intro')}</p>
        {failed && <p className="text-sm text-red-700">{t('tokens.load_failed')}</p>}
        {!data && !failed && <p className="text-sm text-slate-400">{t('common.loading')}</p>}

        {data && (
          <>
            <section className="card space-y-2" data-testid="tokens-balance">
              <h2 className="font-semibold text-brand-900">{t(store ? 'storePoints.balance' : 'tokens.balance')}</h2>
              <p className="text-3xl font-bold text-slate-900">{fmt(store ? data.balance.earned : data.balance.total, i18n.language)}</p>
              {!store && (
                <>
                  <p className="text-sm text-slate-600">
                    {t('tokens.earned')}: {fmt(data.balance.earned, i18n.language)}
                    {data.balance.bought > 0 && <> · {t('tokens.bought')}: {fmt(data.balance.bought, i18n.language)}</>}
                  </p>
                  <p className="text-sm text-slate-500">{data.usable && data.spend ? t('tokens.can_use', { percent: data.spend.maxPercent }) : t('tokens.cannot_use_yet')}</p>
                </>
              )}
            </section>

            <section className="card space-y-2" data-testid="tokens-rate">
              {data.started && data.clinicRate !== null ? (
                <>
                  <p className="text-slate-800">{(store ? t('storePoints.rate_now', { count: data.clinicRate, rate: fmt(data.clinicRate, i18n.language) }) : t('tokens.rate_now', { count: data.clinicRate, rate: fmt(data.clinicRate, i18n.language) }))}</p>
                  {!store && (
                    <p className="text-sm text-slate-600">
                      {data.nextHalving ? t('tokens.next_halving', { date: day(data.nextHalving.at), rate: fmt(data.nextHalving.rate, i18n.language) }) : t('tokens.at_floor')}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <p className="text-slate-800">{t(store ? 'storePoints.not_started' : 'tokens.not_started')}</p>
                  {data.startsAt && <p className="text-sm text-slate-600">{t(store ? 'storePoints.starts_on' : 'tokens.starts_on', { date: day(data.startsAt) })}</p>}
                </>
              )}
              <p className="text-sm text-slate-600">{t(store ? 'storePoints.first_try' : 'tokens.first_try')}</p>
              <p><Link to="/member/tokens/ranking" className="text-sm font-semibold underline" data-testid="ranking-link">{store ? '⭐' : '🏆'} {t(store ? 'tokenRanking.link_store' : 'tokenRanking.link')}</Link></p>
              {!store && (
                <>
                  <h3 className="pt-2 text-sm font-semibold text-brand-900">{t('tokens.schedule')}</h3>
                  <ul className="text-sm text-slate-700">
                    {data.schedule.reduce<typeof data.schedule>((rows, r) => {
                      // Stretches of years with the same rate are shown as one line.
                      const last = rows[rows.length - 1];
                      if (last && last.clinic === r.clinic) return [...rows.slice(0, -1), { ...last, toYear: r.toYear }];
                      return [...rows, r];
                    }, []).map((r) => (
                      <li key={r.fromYear} className="flex justify-between gap-2 border-t border-slate-100 py-1">
                        <span>{r.toYear === null ? t('tokens.years_after', { from: r.fromYear }) : t('tokens.years_range', { from: r.fromYear, to: r.toYear })}</span>
                        <span>{t('tokens.per_answer', { rate: fmt(r.clinic, i18n.language) })}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            {!store && (
              <section className="card space-y-2" data-testid="tokens-uses">
                <h2 className="font-semibold text-brand-900">{t('tokens.uses_title')}</h2>
                <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
                  <li>{t('tokens.uses_tools')}</li>
                  <li>{t('tokens.uses_materials')}</li>
                  <li>{t('tokens.uses_help')}</li>
                </ul>
              </section>
            )}

            <section className="card space-y-2" data-testid="tokens-history">
              <h2 className="font-semibold text-brand-900">{t('tokens.history')}</h2>
              {shownHistory.length === 0 && <p className="text-sm text-slate-500">{t(store ? 'storePoints.no_history' : 'tokens.no_history')}</p>}
              <ul className="divide-y divide-slate-100 text-sm">
                {shownHistory.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {h.reason === 'SPEND_HOLD'
                        ? h.bookNumber !== null
                          ? t('tokens.reason_spend', { number: h.bookNumber })
                          : t('tokens.reason_spend_plain')
                        : h.reason === 'SPEND_RELEASE'
                        ? t('tokens.reason_release')
                        : h.reason === 'DAILY_READING'
                        ? t('tokens.reason_daily', { correct: h.correctAnswers ?? 0, rate: fmt(h.ratePerAnswer ?? 0, i18n.language) })
                        : h.reason === 'CLINIC_EXAM'
                        ? h.examNumber !== null
                          ? t(store ? 'storePoints.reason_clinic' : 'tokens.reason_clinic', { number: h.examNumber, month: (isFr ? h.monthTitleFr || h.monthTitleEn : h.monthTitleEn) ?? '', correct: h.correctAnswers ?? 0, rate: fmt(h.ratePerAnswer ?? 0, i18n.language) })
                          : t(store ? 'storePoints.reason_clinic_plain' : 'tokens.reason_clinic_plain', { correct: h.correctAnswers ?? 0, rate: fmt(h.ratePerAnswer ?? 0, i18n.language) })
                        : t('tokens.reason_foundation')}
                      <span className="block text-xs text-slate-500">{day(h.at)}</span>
                    </span>
                    <span className={h.amount >= 0 ? 'font-semibold text-green-700' : 'font-semibold text-red-700'}>
                      {h.amount >= 0 ? '+' : ''}
                      {fmt(h.amount, i18n.language)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            {!store && <p className="text-sm text-slate-600" data-testid="tokens-foundation">{t('tokens.foundation', { amount: fmt(data.foundation.total, i18n.language) })}</p>}
          </>
        )}

        <p className="flex flex-wrap justify-center gap-4 text-sm">
          <Link to="/member/clinic" className="text-brand-700 underline">{t('clinicPage.title')}</Link>
          <Link to="/member/me" className="text-brand-700 underline">{t('tokens.back')}</Link>
        </p>
        <MemberNav />
      </section>
    </PageShell>
  );
}
