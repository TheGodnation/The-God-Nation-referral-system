import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { storeWordingProcessor } from './storeWording';

// Language priority: URL ?lang= param -> saved preference (localStorage) ->
// browser language -> English fallback. Language is independent of
// referral attribution — changing it never changes the attributed Leader.
//
// Speed: the two languages are two big files (about 130 KB each, compressed). Only the reader's own language is downloaded
// before the app is shown; the other one is fetched quietly a few seconds later (see loadOtherLanguageLater), so it is ready
// for the places that write in someone else's language (a leader's message to a French reader) and for the language switch.
// Both files have exactly the same keys (checked by a test), so no English fallback is needed for French readers.

const files: Record<string, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('./en.json'),
  fr: () => import('./fr.json'),
};

const lazyLanguages = {
  type: 'backend' as const,
  init() {},
  read(language: string, _namespace: string, callback: (err: unknown, data?: Record<string, unknown>) => void) {
    const load = files[language.startsWith('fr') ? 'fr' : 'en'];
    load().then((m) => callback(null, m.default), (err) => callback(err));
  },
};

export const i18nReady: Promise<unknown> = i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .use(storeWordingProcessor)
  .use(lazyLanguages)
  .init({
    // English stays the fallback for any other language; a French reader has every key already, so nothing else is loaded for them.
    fallbackLng: (code?: string) => (code && code.startsWith('fr') ? [] : ['en']),
    supportedLngs: ['en', 'fr'],
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',
    detection: {
      order: ['querystring', 'localStorage', 'navigator'],
      lookupQuerystring: 'lang',
      caches: ['localStorage'],
    },
    interpolation: { escapeValue: false },
    // A language that arrives later makes the screen draw again.
    react: { bindI18nStore: 'added' },
    // The Play version says "study points" instead of "King's Tokens" (see storeWording.ts).
    postProcess: ['storeWording'],
  });

/** Fetches the language the reader is not using, once the app is on screen and the phone is idle. */
export function loadOtherLanguageLater(): void {
  const other = i18n.language?.startsWith('fr') ? 'en' : 'fr';
  const go = () => void i18n.loadLanguages(other).catch(() => {});
  const idle = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (idle) idle(go, { timeout: 8000 });
  else window.setTimeout(go, 4000);
}

export default i18n;
