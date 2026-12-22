import type { ComponentProps } from 'react';
import { GoogleAccess } from './GoogleAccess';
import { isInAppBrowser } from '../lib/installPrompt';
import { isNativeShell } from '../lib/nativeShell';

// "Continue with Google" works only in a real browser: Google refuses it inside the browser built into Facebook, WhatsApp,
// Instagram and the like. There, the button is not shown (it would only fail) and the page shows just the email form.

/** The same page, opened in Chrome on Android (an intent address: Android hands it to Chrome). */
export function chromeIntentUrl(href: string): string {
  const u = new URL(href);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;end`;
}

export function GoogleOrOpenInBrowser(props: ComponentProps<typeof GoogleAccess>) {
  // Inside Facebook, WhatsApp and the like Google refuses to work: only the form is shown there (no broken button, no note).
  // The phone app shows the site in a web view, which Google refuses just the same: there too, only the form.
  if (isInAppBrowser() || isNativeShell()) return <>{props.children}</>;
  return <GoogleAccess {...props} />;
}
