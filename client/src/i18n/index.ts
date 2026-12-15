import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import en from './en.json';
import fr from './fr.json';
import { storeWordingProcessor } from './storeWording';

// Language priority: URL ?lang= param -> saved preference (localStorage) ->
// browser language -> English fallback. Language is independent of
// referral attribution — changing it never changes the attributed Leader.
i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .use(storeWordingProcessor)
  .init({
    resources: {
      en: { translation: en },
      fr: { translation: fr },
    },
    fallbackLng: 'en',
    supportedLngs: ['en', 'fr'],
    nonExplicitSupportedLngs: true,
    detection: {
      order: ['querystring', 'localStorage', 'navigator'],
      lookupQuerystring: 'lang',
      caches: ['localStorage'],
    },
    interpolation: { escapeValue: false },
    // The Play version says "study points" instead of "King's Tokens" (see storeWording.ts).
    postProcess: ['storeWording'],
  });

export default i18n;
