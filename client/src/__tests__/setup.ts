import { afterEach, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import i18n, { i18nReady } from '../i18n';
import en from '../i18n/en.json';
import fr from '../i18n/fr.json';
// Both languages are there from the start in the tests (the app itself loads one, then the other).
await i18nReady;
i18n.addResourceBundle('en', 'translation', en, true, true);
i18n.addResourceBundle('fr', 'translation', fr, true, true);
import { resetPublicSettingsCacheForTests } from '../lib/usePublicSettings';
import { resetLiveLineForTests } from '../lib/liveLine';

// usePublicSettings caches its one real network call at module scope for
// the lifetime of the page (see its own comment) — reset it after every
// test so one test's mocked /api/settings/public response can never leak
// into the next test in the same file.
// Screens open the live line while they are on; in the tests it never connects (the tests that need it bring their own).
class QuietWebSocket {
  static OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send() {}
  close() {}
}
vi.stubGlobal('WebSocket', QuietWebSocket);

afterEach(() => {
  resetLiveLineForTests();
  vi.stubGlobal('WebSocket', QuietWebSocket);
  resetPublicSettingsCacheForTests();
});
