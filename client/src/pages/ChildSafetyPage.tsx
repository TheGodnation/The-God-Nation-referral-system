import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { useDocumentMeta } from '../lib/useDocumentMeta';

interface Section {
  h: string;
  p: string[];
}

// Public page: https://thegodnationacademy.org/child-safety — the published standards against child sexual abuse and exploitation (CSAE)
// that Google Play asks every app in the Social category to give (the central admin, 17 December 2026). It only states what the app really
// does: adults 18 and over, report and block, review and removal by the central team and leaders, reporting to the authorities.
export function ChildSafetyPage() {
  const { t } = useTranslation();
  useDocumentMeta(t('childSafety.title'), t('childSafety.intro'));
  const sections = t('childSafety.sections', { returnObjects: true }) as Section[];

  return (
    <PageShell whatsapp>
      <article className="mx-auto max-w-2xl space-y-5 px-4 py-8" data-testid="child-safety">
        <header>
          <h1 className="text-2xl font-bold text-brand-900">{t('childSafety.title')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('childSafety.updated')}</p>
        </header>
        <p className="text-slate-700">{t('childSafety.intro')}</p>
        {sections.map((s) => (
          <section key={s.h} className="space-y-2">
            <h2 className="text-lg font-semibold text-brand-900">{s.h}</h2>
            {s.p.map((line) => (
              <p key={line} className="text-slate-700">{line}</p>
            ))}
          </section>
        ))}
        <div className="flex flex-wrap gap-3 pt-2">
          <Link to="/contact" className="btn-primary">{t('privacy.contact_link')}</Link>
        </div>
      </article>
    </PageShell>
  );
}
