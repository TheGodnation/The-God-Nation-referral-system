import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import '@fontsource/playfair-display/latin-700.css';
import '@fontsource/lora/latin-400-italic.css';
import './index.css';
import { reloadOnceForNewVersion, reportClientError } from './lib/reportError';
import { isStoreApp } from './lib/storeApp';
import { captureInstallPrompt } from './lib/installPrompt';
import { startBlankWatchdog } from './lib/blankWatchdog';
import { installDomGuard, syncPageLanguage } from './lib/domGuard';
import { installOneSoundAtATime } from './lib/oneAtATime';
import i18n, { i18nReady, loadOtherLanguageLater } from './i18n';

// Notice the Play Store version at the very start (see lib/storeApp.ts).
isStoreApp();
captureInstallPrompt();
startBlankWatchdog();
// Before anything is shown: never let a page translator or extension knock the screen over, and keep the page's language right.
installDomGuard();
installOneSoundAtATime();

// The screen is drawn as soon as the reader's own language has arrived (see i18n/index.ts).
function start() {
  syncPageLanguage(i18n.language);
  i18n.on('languageChanged', syncPageLanguage);
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </ErrorBoundary>
    </React.StrictMode>,
  );
  loadOtherLanguageLater();
}
void i18nReady.then(start, start);

// The app was updated while this page was open, so one of its files is gone:
// load the page again (once) instead of leaving a broken screen.
window.addEventListener('vite:preloadError', (event) => {
  // Only when the page is really being reloaded is the error swallowed. Otherwise it must
  // reach the error screen as it is: swallowing it makes the page fail with a confusing
  // "undefined is not an object" instead of the real reason.
  if (reloadOnceForNewVersion()) event.preventDefault();
});
// A script error outside any screen (the screen's own errors are reported by the ErrorBoundary).
window.addEventListener('error', (event) => {
  if (event.error) reportClientError('script', event.error);
});

// Registers the PWA service worker (app-shell caching only — never /api/*,
// see public/sw.js) so the site can be installed to a phone's home screen.
// Guarded so a browser without support, or a failed registration, never
// breaks the app itself.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('[pwa] service worker registration failed', err);
    });
  });
}
