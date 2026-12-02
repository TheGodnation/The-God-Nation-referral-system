import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { NotificationBell } from '../components/NotificationBell';
import { MemberNav } from '../components/member/MemberNav';
import { ContactLeadershipLink } from '../components/contact/ContactLeadership';
import { api } from '../lib/api';
import { GiveWithRepresentative, type Representative } from '../components/give/GiveWithRepresentative';

type Kind = 'OFFERING' | 'TITHE' | 'FREE_WILL' | 'CAMPAIGN' | 'SEED_FAITH' | 'THANKSGIVING' | 'FIRST_FRUITS' | 'OTHER';


interface Campaign {
  id: string;
  titleEn: string;
  titleFr: string | null;
  descriptionEn: string | null;
  descriptionFr: string | null;
  targetAmount: number | null;
  raised: number;
  giftCount: number;
}
interface Info {
  instructions: string;
  minimum: number;
  maximum: number;
  campaigns: Campaign[];
  mine: { id: string; kind: Kind; campaignTitleEn: string | null; campaignTitleFr: string | null; amount: number; status: 'CLAIMED' | 'CONFIRMED' | 'REJECTED'; anonymous: boolean; createdAt: string }[];
}
interface Report {
  campaign: Campaign;
  gifts: { id: string; name: string | null; amount: number; date: string }[];
}

const fcfa = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;

// "Give": choose one of the online representatives (they say how to give and confirm when the gift has reached the ministry),
// the help-one-another campaigns with their public reports, and the member's own gifts.
export function MemberGivePage() {
  const { t, i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState(false);
  const [reps, setReps] = useState<{ representatives: Representative[]; mine: { id: string; code: string; status: string; agentName: string }[] } | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  function load() {
    api
      .get<Info>('/api/member/giving/info')
      .then((r) => {
        setInfo(r);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }
  useEffect(load, []);
  useEffect(() => {
    api.get<NonNullable<typeof reps>>('/api/member/gift-orders/representatives').then(setReps).catch(() => setReps({ representatives: [], mine: [] }));
  }, []);

  const title = (c: { titleEn: string; titleFr: string | null }) => (isFr ? c.titleFr || c.titleEn : c.titleEn);
  const describe = (c: Campaign) => (isFr ? c.descriptionFr || c.descriptionEn : c.descriptionEn);

  async function openReport(id: string) {
    setReport(null);
    try {
      setReport(await api.get<Report>(`/api/member/giving/campaigns/${encodeURIComponent(id)}/report`));
    } catch {
      setMessage({ kind: 'error', text: t('giving.failed') });
    }
  }

  const kindLabel = (k: Kind) => t(`giving.kind_${k.toLowerCase()}`);

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl space-y-4 px-4 py-8">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-brand-900">{t('giving.title')}</h1>
          <NotificationBell />
        </div>
        <div className="space-y-2 text-sm text-slate-700">
          <p>{t('giving.intro')}</p>
          <p className="font-medium text-brand-900">{t('giving.intro2')}</p>
        </div>
        {failed && <p className="card text-sm text-red-700">{t('giving.load_failed')}</p>}
        {!info && !failed && <p className="py-6 text-center text-sm text-slate-400">{t('common.loading')}</p>}

        {info && (
          <>
            <section className="space-y-3" data-testid="give-with-reps">
              {reps ? <GiveWithRepresentative mode="member" instructions={info.instructions} representatives={reps.representatives} /> : <p className="py-4 text-center text-sm text-slate-400">{t('common.loading')}</p>}
              {reps && reps.mine.filter((o) => o.status === 'OPEN').length > 0 && (
                <div className="card space-y-1">
                  <p className="text-sm font-semibold text-slate-800">{t('give.in_progress')}</p>
                  <ul className="space-y-1 text-sm">
                    {reps.mine.filter((o) => o.status === 'OPEN').map((o) => (
                      <li key={o.id}>
                        <Link to={`/member/gift-orders/${o.id}`} className="text-brand-700 underline">{t('give.chat_with', { name: o.agentName })}</Link>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-xs text-slate-500">{t('giving.privacy_note')}</p>
            </section>

            {message && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{message.text}</p>}

            {info.campaigns.length > 0 && (
              <section className="card space-y-3">
                <h2 className="font-semibold text-brand-900">{t('giving.campaigns_title')}</h2>
                <ul className="space-y-3">
                  {info.campaigns.map((c) => (
                    <li key={c.id} className="space-y-1 rounded-xl border border-slate-200 p-3">
                      <p className="font-medium text-slate-900">{title(c)}</p>
                      {describe(c) && <p className="text-sm text-slate-600">{describe(c)}</p>}
                      <p className="text-sm text-slate-700">
                        {fcfa(c.raised)}
                        {c.targetAmount ? ` / ${fcfa(c.targetAmount)}` : ''}
                      </p>
                      {c.targetAmount ? (
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
                          <div className="h-full bg-brand-600" style={{ width: `${Math.min(100, Math.round((c.raised / c.targetAmount) * 100))}%` }} />
                        </div>
                      ) : null}
                      <button type="button" className="text-sm text-brand-700 underline" onClick={() => openReport(c.id)}>
                        {t('giving.see_report')}
                      </button>
                    </li>
                  ))}
                </ul>
                {report && (
                  <div className="space-y-2 rounded-xl bg-slate-50 p-3" data-testid="campaign-report">
                    <h3 className="font-medium text-slate-900">{t('giving.report_title', { title: title(report.campaign) })}</h3>
                    {report.gifts.length === 0 && <p className="text-sm text-slate-500">{t('giving.report_empty')}</p>}
                    <ul className="divide-y divide-slate-200 text-sm">
                      {report.gifts.map((g) => (
                        <li key={g.id} className="flex justify-between gap-2 py-1">
                          <span>{g.name ?? t('giving.anonymous_name')}</span>
                          <span className="text-slate-700">{fcfa(g.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}

            <section className="card space-y-2">
              <h2 className="font-semibold text-brand-900">{t('giving.mine_title')}</h2>
              {info.mine.length === 0 && <p className="text-sm text-slate-500">{t('giving.mine_empty')}</p>}
              <ul className="divide-y divide-slate-100 text-sm">
                {info.mine.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span>
                      {g.kind === 'CAMPAIGN' ? (isFr ? g.campaignTitleFr || g.campaignTitleEn : g.campaignTitleEn) : kindLabel(g.kind)}
                      <span className="block text-xs text-slate-500">{new Date(g.createdAt).toLocaleDateString()}</span>
                    </span>
                    <span className="text-right">
                      {fcfa(g.amount)}
                      <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${g.status === 'CONFIRMED' ? 'bg-green-100 text-green-800' : g.status === 'REJECTED' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'}`}>
                        {t(`giving.status_${g.status.toLowerCase()}`)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}

        <div className="my-4"><ContactLeadershipLink topic="SUPPORT" /></div>
        <p className="text-center text-sm">
          <Link to="/member/me" className="text-brand-700 underline">{t('giving.back')}</Link>
        </p>
        <MemberNav />
      </section>
    </PageShell>
  );
}
