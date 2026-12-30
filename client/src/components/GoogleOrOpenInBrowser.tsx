import type { ComponentProps } from 'react';
import { GoogleAccess } from './GoogleAccess';
import { isInAppBrowser } from '../lib/installPrompt';
import { useTranslation } from 'react-i18next';
import { askNativeGoogle, isNativeShell, nativeGoogleSupported } from '../lib/nativeShell';

// "Continue with Google" works only in a real browser: Google refuses it inside the browser built into Facebook, WhatsApp,
// Instagram and the like. There, the button is not shown (it would only fail) and the page shows just the email form.

/** The same page, opened in Chrome on Android (an intent address: Android hands it to Chrome). */
export function chromeIntentUrl(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;end`;
}

export function GoogleOrOpenInBrowser(props: ComponentProps<typeof GoogleAccess>) {
  // Inside Facebook, WhatsApp and the like Google refuses to work: only the form is shown there (no broken button, no note).
  // The phone app shows the site in a web view, which Google refuses just the same: a newer app opens the phone's browser for it
  // (and brings the sign-in back); an older one shows only the form.
  const { t } = useTranslation();
  if (isNativeShell() && nativeGoogleSupported()) {
    return (
      <>
        <button type="button" onClick={askNativeGoogle} className="mb-2.5 flex w-full items-center justify-center gap-2 rounded-full border border-slate-300 bg-white py-2.5 text-sm font-semibold text-slate-800" data-testid="app-google-button">
          <span aria-hidden="true" className="text-base font-extrabold text-[#4285F4]">G</span> {t('appSignIn.google')}
        </button>
        <div className="mb-2.5 flex w-full items-center gap-3 text-[11px] uppercase tracking-wide text-slate-400" role="separator">
          <span className="h-px flex-1 bg-slate-200" />
          {t('memberLogin.or_email')}
          <span className="h-px flex-1 bg-slate-200" />
        </div>
        {props.children}
      </>
    );
  }
  if (isInAppBrowser() || isNativeShell()) return <>{props.children}</>;
  return <GoogleAccess {...props} />;
}
