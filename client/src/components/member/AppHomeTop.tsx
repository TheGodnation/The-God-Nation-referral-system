import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { NotificationBell } from '../NotificationBell';

// The top of the Home page inside the phone app: one line with the logo, Home, About us, the language and the bell (on the website these
// take two lines), so the posts come into view sooner. Design: docs/native-home/design.html.
export function AppHomeTop() {
  const { t, i18n } = useTranslation();
  const french = i18n.language.startsWith('fr');
  const pill = 'shrink-0 whitespace-nowrap rounded-full border border-brand-100 bg-brand-50 px-3 py-1.5 text-[12.5px] font-bold text-brand-700 no-underline';
  return (
    <header className="sticky top-0 z-30 border-b-[3px] border-gold-400 bg-white" data-testid="app-home-top">
      <div className="mx-auto flex max-w-2xl items-center gap-2 px-3.5 py-2">
        <img src="/icons/icon-192.png" alt="" className="h-8 w-8" />
        <span className="min-w-0 flex-1 truncate text-lg font-extrabold text-brand-900">{t('memberNav.home')}</span>
        <Link to="/member/about" className={pill}>
          {t('memberHome.about_short')}
        </Link>
        <button type="button" className={pill} onClick={() => void i18n.changeLanguage(french ? 'en' : 'fr')} aria-label={t(french ? 'common.language_en' : 'common.language_fr') ?? ''}>
          {french ? 'FR' : 'EN'}
        </button>
        <NotificationBell />
      </div>
    </header>
  );
}
