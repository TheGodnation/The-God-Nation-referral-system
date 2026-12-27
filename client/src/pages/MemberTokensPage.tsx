import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { api } from '../lib/api';
import { useStoreApp } from '../lib/storeApp';
import { BlockExplorer, type Allocations, type ChainView, type EraRow, type Protocol } from '../components/tokens/BlockExplorer';
import { FaithfulnessMining } from '../components/tokens/FaithfulnessMining';

interface TokensData {
  started: boolean;
  startsAt: string | null;
  usable: boolean;
  spend?: { enabled: boolean; valueFcfa: number; maxPercent: number };
  balance: { earned: number; bought: number; total: number };
  /** Why the balance is what it is (absent from an older server). */
  breakdown?: { studied: number; usedOnBooks: number; waiting: number };
  foundation: { total: number };
  clinicRate: number | null;
  nextHalving: { at: string; rate: number } | null;
  /** The King's Token protocol (blocks, halving, ceiling, mined); absent from an older server. */
  protocol?: Protocol;
  schedule: EraRow[];
  /** The digital seals of the closed blocks; absent from an older server. */
  chain?: ChainView;
  /** Where every 100 tokens created go (members, treasury, keeper pool, project), with what each holds. */
  allocations?: Allocations;
  history: {
    id: string;
    at: string;
    reason: 'CLINIC_EXAM' | 'DAILY_READING' | 'TEACHER_REWARD' | 'GATHERING_PRESENCE' | 'INVITE_REWARD' | 'LEADERSHIP_BOOK' | 'SCRIPTURE_QUIZ' | 'FOUNDATION_SHARE' | 'SPEND_HOLD' | 'SPEND_RELEASE' | 'TREASURY_SHARE' | 'SPEND_BURN';
    kind: 'EARNED' | 'BOUGHT';
    amount: number;
    correctAnswers: number | null;
    ratePerAnswer: number | null;
    examNumber: number | null;
    monthTitleEn: string | null;
    monthTitleFr: string | null;
    bookNumber: number | null;
    /** In a day past its limit and not yet closed: about what it will finally be. */
    estimate?: number | null;
    finalOn?: string | null;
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
  const shownHistory = (data?.history ?? []).filter((h) => !store || h.reason === 'SCRIPTURE_QUIZ' || h.reason === 'CLINIC_EXAM' || h.reason === 'DAILY_READING' || h.reason === 'TEACHER_REWARD' || h.reason === 'GATHERING_PRESENCE' || h.reason === 'INVITE_REWARD' || h.reason === 'LEADERSHIP_BOOK');
  const day = (iso: string) => new Date(iso).toLocaleDateString(isFr ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl space-y-4 px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-brand-900">{store ? '⭐' : '👑'} {t(store ? 'storePoints.title' : 'tokens.title')}</h1>
          <NotificationBell />
        </div>
        <p className="text-slate-700">{t(store ? 'storePoints.intro' : 'tokens.intro')}</p>
        {!store && (
          <Link to="/kings-tokens" className="inline-block font-semibold text-brand-700 underline" data-testid="kings-info-link">
            👑 {t('kingsInfo.how_link')}
          </Link>
        )}
        {failed && <p className="text-sm text-red-700">{t('tokens.load_failed')}</p>}
        {!data && !failed && <p className="text-sm text-slate-400">{t('common.loading')}</p>}

        {data && (
          <>
            <section className="card space-y-2" data-testid="tokens-balance">
              <h2 className="font-semibold text-brand-900">{t(store ? 'storePoints.balance' : 'tokens.balance')}</h2>
              <p className="text-3xl font-bold text-slate-900">{fmt(store ? data.balance.earned : data.balance.total, i18n.language)}</p>
              {!store && (
                <>
                  {data.breakdown ? (
                    <div className="rounded-xl bg-slate-50 p-3 text-sm" data-testid="tokens-breakdown">
                      <p className="flex justify-between gap-3 text-slate-700">
                        <span>{t('tokens.bd_earned')}</span>
                        <b>{fmt(data.breakdown.studied, i18n.language)}</b>
                      </p>
                      {data.breakdown.usedOnBooks > 0 && (
                        <p className="flex justify-between gap-3 text-slate-700">
                          <span>{t('tokens.bd_used')}</span>
                          <b className="text-red-700">−{fmt(data.breakdown.usedOnBooks, i18n.language)}</b>
                        </p>
                      )}
                      {data.balance.bought > 0 && (
                        <p className="flex justify-between gap-3 text-slate-700">
                          <span>{t('tokens.bought')}</span>
                          <b>{fmt(data.balance.bought, i18n.language)}</b>
                        </p>
                      )}
                      <p className="mt-1 flex justify-between gap-3 border-t border-slate-200 pt-1 text-brand-900">
                        <span className="font-semibold">{t('tokens.bd_left')}</span>
                        <b>{fmt(data.balance.total, i18n.language)}</b>
                      </p>
                      {data.breakdown.waiting > 0 && (
                        <p className="mt-1.5 text-xs text-slate-500" data-testid="tokens-waiting">
                          {t('tokens.bd_waiting', { n: fmt(data.breakdown.waiting, i18n.language) })}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-600">
                      {t('tokens.earned')}: {fmt(data.balance.earned, i18n.language)}
                      {data.balance.bought > 0 && <> · {t('tokens.bought')}: {fmt(data.balance.bought, i18n.language)}</>}
                    </p>
                  )}
                  <p className="text-sm text-slate-500">{data.usable && data.spend ? t('tokens.can_use', { percent: data.spend.maxPercent }) : t('tokens.cannot_use_yet')}</p>
                </>
              )}
            </section>

            {!store && <FaithfulnessMining />}
            {!store && data.protocol && <BlockExplorer protocol={data.protocol} schedule={data.schedule} chain={data.chain} allocations={data.allocations} />}

            <section className="card space-y-2" data-testid="tokens-rate">
              {!store && data.protocol && data.started ? null : data.started && data.clinicRate !== null ? (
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
            </section>

            {!store && (
              <section className="card space-y-2" data-testid="tokens-uses">
                <h2 className="font-semibold text-brand-900">{t('tokens.uses_title')}</h2>
                <ul className="list-disc space-y-2 pl-5 text-sm text-slate-700">
                  {(['uses_access', 'uses_projects', 'uses_help'] as const).map((k) => (
                    <li key={k}><Trans i18nKey={`tokens.${k}`} components={{ b: <strong className="text-brand-900" /> }} /></li>
                  ))}
                </ul>
                <p className="text-sm italic text-slate-600">{t('tokens.uses_note')}</p>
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
                        : h.reason === 'TEACHER_REWARD'
                        ? t('tokens.reason_teacher')
                        : h.reason === 'GATHERING_PRESENCE'
                        ? t('tokens.reason_gathering')
                        : h.reason === 'INVITE_REWARD'
                        ? t('tokens.reason_invite')
                        : h.reason === 'LEADERSHIP_BOOK'
                        ? t('tokens.reason_book', { number: h.bookNumber ?? '' })
                        : h.reason === 'SCRIPTURE_QUIZ'
                        ? t('tokens.reason_scripture', { correct: h.correctAnswers ?? 0 })
                        : h.reason === 'DAILY_READING'
                        ? t('tokens.reason_daily', { correct: h.correctAnswers ?? 0, rate: fmt(h.ratePerAnswer ?? 0, i18n.language) })
                        : h.reason === 'CLINIC_EXAM'
                        ? h.examNumber !== null
                          ? t(store ? 'storePoints.reason_clinic' : 'tokens.reason_clinic', { number: h.examNumber, month: (isFr ? h.monthTitleFr || h.monthTitleEn : h.monthTitleEn) ?? '', correct: h.correctAnswers ?? 0, rate: fmt(h.ratePerAnswer ?? 0, i18n.language) })
                          : t(store ? 'storePoints.reason_clinic_plain' : 'tokens.reason_clinic_plain', { correct: h.correctAnswers ?? 0, rate: fmt(h.ratePerAnswer ?? 0, i18n.language) })
                        : t('tokens.reason_foundation')}
                      <span className="block text-xs text-slate-500">{day(h.at)}</span>
                    </span>
                    {h.estimate != null ? (
                      // A day past its limit: about its fair share, final when the day closes (8 days after it).
                      <span className="text-right font-semibold text-green-700" data-testid="token-estimate">
                        {t('tokens.estimate', { n: `+${fmt(h.estimate, i18n.language)}` })}
                        {h.finalOn && <span className="block text-[11px] font-normal text-slate-500">{t('tokens.final_on', { date: day(h.finalOn) })}</span>}
                      </span>
                    ) : (
                      <span className={h.amount >= 0 ? 'font-semibold text-green-700' : 'font-semibold text-red-700'}>
                        {h.amount >= 0 ? '+' : ''}
                        {fmt(h.amount, i18n.language)}
                      </span>
                    )}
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
