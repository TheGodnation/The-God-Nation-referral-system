import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { useDocumentMeta } from '../lib/useDocumentMeta';

interface Section {
  h: string;
  p: string[];
}

// Public page: https://thegodnationacademy.org/privacy-app — the privacy policy of the Google Play app (the central admin, 16 December
// 2026): only what the app does (no payments, giving, earnings or ad measurement), with one line pointing to the website's full policy.
// It is the address given to Google Play, and the Privacy links inside the Play app open it. Update the date and the text whenever
// what the app collects changes.
export function PrivacyAppPage() {
  const { t } = useTranslation();
  useDocumentMeta(t('privacyApp.title'), t('privacyApp.intro'));
  const sections = t('privacyApp.sections', { returnObjects: true }) as Section[];

  return (
    <PageShell whatsapp>
      <article className="mx-auto max-w-2xl space-y-5 px-4 py-8" data-testid="privacy-app">
        <header>
          <h1 className="text-2xl font-bold text-brand-900">{t('privacyApp.title')}</h1>
          <p className="mt-1 text-sm text-slate-500">{t('privacyApp.updated')}</p>
        </header>
        <p className="text-slate-700">{t('privacyApp.intro')}</p>
        <p>
          <Link to="/privacy" className="font-medium text-brand-700 underline" data-testid="privacy-app-full">{t('privacyApp.full_link')}</Link>
        </p>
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
          <Link to="/delete-account" className="btn-secondary">{t('privacy.delete_link')}</Link>
        </div>
      </article>
    </PageShell>
  );
}
