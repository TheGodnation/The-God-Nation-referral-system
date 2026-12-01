import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { GoogleAccess } from './GoogleAccess';
import { isAndroid, isInAppBrowser } from '../lib/installPrompt';

// "Continue with Google" works only in a real browser: Google refuses it inside the browser built into Facebook, WhatsApp,
// Instagram and the like. There, the button is not shown (it would only fail); the page says the form above works, and offers
// to open the same page in Chrome (Android) or says how to open it in the phone's browser (iPhone) for anyone who wants Google.

/** The same page, opened in Chrome on Android (an intent address: Android hands it to Chrome). */
export function chromeIntentUrl(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;end`;
}

export function GoogleOrOpenInBrowser(props: ComponentProps<typeof GoogleAccess>) {
  const { t } = useTranslation();
  if (!isInAppBrowser()) return <GoogleAccess {...props} />;
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-700" data-testid="google-in-app">
      <p>{t('memberSignup.in_app_google')}</p>
      {isAndroid() ? (
        <a href={chromeIntentUrl(window.location.href)} className="btn-secondary inline-flex w-full justify-center" data-testid="open-in-chrome">
          {t('memberSignup.open_in_chrome')}
        </a>
      ) : (
        <p className="text-xs text-slate-600">{t('memberSignup.open_in_browser_ios')}</p>
      )}
    </div>
  );
}
