import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { api } from '../lib/api';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { GiveWithRepresentative, type Representative } from '../components/give/GiveWithRepresentative';
import { ContactLeadershipLink } from '../components/contact/ContactLeadership';

// thegodnationacademy.org/give: support The God Nation, for anyone, with or without an account. How to give (the ministry's
// numbers), then "After giving, write to one of our online representatives. They will confirm once they have received it."
export function GivePage() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const { member } = useMemberAuth();
  const [data, setData] = useState<{ instructions: string; representatives: Representative[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useDocumentMeta(t('give.page_title'), t('give.lead'));

  useEffect(() => {
    api
      .get<{ instructions: string; representatives: Representative[] }>(member ? '/api/member/gift-orders/representatives' : `/api/give/representatives?lang=${lang}`)
      .then(setData)
      .catch(() => setFailed(true));
  }, [member, lang]);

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
          {failed && <p className="card text-sm text-red-700">{t('give.load_failed')}</p>}
          {!data && !failed && <p className="py-6 text-center text-sm text-slate-400">{t('common.loading')}</p>}
          {data && <GiveWithRepresentative mode={member ? 'member' : 'visitor'} instructions={data.instructions} representatives={data.representatives} />}

          <p className="text-center text-xs text-slate-500">{t('give.privacy')}</p>
          <ContactLeadershipLink topic="SUPPORT" />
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
