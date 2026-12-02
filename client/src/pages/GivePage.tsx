import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { api } from '../lib/api';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { GiveWithRepresentative, rememberedGiftTokens, type CampaignLite, type Representative } from '../components/give/GiveWithRepresentative';

interface MyGift { code: string; status: 'OPEN' | 'RECEIVED' | 'CANCELLED'; agentName: string; amountReceived: number | null; whatsappUrl: string | null }

// thegodnationacademy.org/give: free-will giving for anyone, with or without an account. "Choose one of our online
// representatives. They will tell you how to give, and confirm when your gift has reached the ministry." A visitor gives a name
// and a WhatsApp number; a signed-in member gives from the app (with a chat). The visitor's own gifts are shown back to them.
export function GivePage() {
  const { t } = useTranslation();
  const { member } = useMemberAuth();
  const [data, setData] = useState<{ representatives: Representative[]; campaigns: CampaignLite[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [mine, setMine] = useState<MyGift[]>([]);
  useDocumentMeta(t('give.page_title'), t('give.lead'));

  useEffect(() => {
    api
      .get<{ representatives: Representative[]; campaigns: CampaignLite[] }>(member ? '/api/member/gift-orders/representatives' : '/api/give/representatives')
      .then(setData)
      .catch(() => setFailed(true));
  }, [member]);

  useEffect(() => {
    if (member) return;
    const tokens = rememberedGiftTokens();
    Promise.all(tokens.map((tk) => api.get<MyGift>(`/api/give/orders/${encodeURIComponent(tk)}`).catch(() => null))).then((r) => setMine(r.filter((x): x is MyGift => Boolean(x))));
  }, [member]);

  return (
    <PageShell whatsapp>
      <div className="bg-slate-50">
        <section className="mx-auto max-w-2xl space-y-4 px-4 py-8">
          <header className="space-y-2 text-center">
            <p className="text-4xl" aria-hidden>🎁</p>
            <h1 className="text-3xl font-extrabold text-brand-900">{t('give.page_title')}</h1>
            <p className="text-slate-700">{t('giving.intro')}</p>
            <p className="font-medium text-brand-900">{t('giving.intro2')}</p>
          </header>
          <p className="card bg-brand-50 text-center font-semibold text-brand-900" data-testid="give-lead">{t('give.lead')}</p>

          {mine.length > 0 && (
            <section className="card space-y-2" data-testid="give-mine">
              <h2 className="font-semibold text-brand-900">{t('give.my_gifts')}</h2>
              <ul className="space-y-2 text-sm">
                {mine.map((g) => (
                  <li key={g.code} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{g.code}</strong> · {g.agentName}
                    </span>
                    {g.status === 'RECEIVED' ? (
                      <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">{t('give.status_received', { amount: (g.amountReceived ?? 0).toLocaleString('fr-FR') })}</span>
                    ) : g.status === 'CANCELLED' ? (
                      <span className="text-xs text-slate-500">{t('give.status_cancelled')}</span>
                    ) : g.whatsappUrl ? (
                      <a href={g.whatsappUrl} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-green-700 underline">{t('give.status_open_whatsapp')}</a>
                    ) : (
                      <span className="text-xs text-slate-500">{t('give.status_open')}</span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {failed && <p className="card text-sm text-red-700">{t('give.load_failed')}</p>}
          {!data && !failed && <p className="py-6 text-center text-sm text-slate-400">{t('common.loading')}</p>}
          {data && <GiveWithRepresentative mode={member ? 'member' : 'visitor'} representatives={data.representatives} campaigns={data.campaigns} />}

          <p className="text-center text-xs text-slate-500">{t('give.privacy')}</p>
          {!member && (
            <p className="text-center text-sm text-slate-600">
              {t('give.join_text')}{' '}
              <Link to="/member/join" className="font-semibold text-brand-700 underline">{t('give.join_link')}</Link>
            </p>
          )}
        </section>
      </div>
    </PageShell>
  );
}
