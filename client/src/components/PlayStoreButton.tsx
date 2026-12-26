import { useTranslation } from 'react-i18next';
import { usePublicSettings } from '../lib/usePublicSettings';
import { canUsePlayStore, playStoreUrl } from '../lib/playStore';

// "Get the app on Google Play" on the join page, for Android phones. The store address carries the invitation, so the member who
// invited this person still gets the credit. Shown only once the server says the app is public in the store (PLAY_STORE_PUBLIC=on);
// the form under it stays, for whoever prefers to join on the website.
export function PlayStoreButton() {
  const { t } = useTranslation();
  const { playStore } = usePublicSettings();
  if (!playStore || !canUsePlayStore()) return null;
  return (
    <div className="mb-3" data-testid="play-store">
      <a href={playStoreUrl()} className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-950 px-4 py-3.5 text-base font-bold text-white no-underline shadow-md">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
          <path d="M12 3v11m0 0 4.5-4.5M12 14 7.5 9.5M5 19h14" stroke="#f2c94c" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t('playStore.button')}
      </a>
      <p className="mt-2 text-center text-xs text-slate-500">{t('playStore.or_here')}</p>
    </div>
  );
}
