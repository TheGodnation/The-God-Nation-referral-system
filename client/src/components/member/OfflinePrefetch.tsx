import { useEffect } from 'react';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { listSaved } from '../../lib/offlineStore';
import { loadPdfJs, PDFJS_WORKER_URL } from '../../lib/loadPdfJs';
import { isDataSaverOn, onMobileData } from '../../lib/dataSaver';
import { api } from '../../lib/api';

// The main screens' data, read once per visit (a few small answers) so those screens open offline even when this phone
// has not opened them yet: the api keeps each answer (lib/readCache.ts). Anything else is kept when it is first opened.
const MAIN_READS = [
  '/api/member/me/profile',
  '/api/member/me/community-memberships',
  '/api/member/onboarding',
  '/api/member/friends',
  '/api/member/friends/requests',
  '/api/member/referrals/links',
  '/api/events/summary',
  '/api/prayer-requests',
  '/api/notifications?page=1&pageSize=20',
];
let readsDone = false;
let appDone = false;
let shellAsked = false;
let persistAsked = false;
/** Which build's files this phone already fetched (one fetch of everything per app update). */
export const APP_KEPT_KEY = 'offline:app-version';

/** The phone's copies of files from earlier app versions are let go, so the kept app never grows with each update. */
const ASSET_CACHE = 'god-nation-v7'; // the same name as in public/sw.js
async function dropOldAppFiles(current: string[]): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const keep = new Set(current);
    const cache = await caches.open(ASSET_CACHE);
    for (const req of await cache.keys()) {
      const path = new URL(req.url).pathname;
      if (path.startsWith('/assets/') && !keep.has(path)) await cache.delete(req);
    }
  } catch {
    // Nothing to do: old copies simply stay a little longer.
  }
}

/** After an update almost every file of the app has a new name (so each phone must fetch them again), about 650 KB. On mobile data only the
 * main screens are kept straight away; the rest are kept on the next visit on Wi-Fi (or when a screen is first opened). */
export const CORE_KEPT_KEY = 'offline:core-version';
const CORE_SCREENS: (() => Promise<unknown>)[] = [
  () => import('../../pages/MemberChatsPage'),
  () => import('../../pages/MemberGroupChatPage'),
  () => import('../../pages/MemberPrivateChatPage'),
  () => import('../../pages/MemberMePage'),
  () => import('../../pages/MemberUpdatesPage'),
  () => import('../../pages/MemberLearnPage'),
  () => import('../../pages/MemberPeoplePage'),
  () => import('../../pages/MemberDownloadsPage'),
];

async function keepCoreScreens(version: string): Promise<number> {
  try {
    if (localStorage.getItem(CORE_KEPT_KEY) === version) return 0;
  } catch {
    /* no storage: it simply asks again */
  }
  let kept = 0;
  // One after another, so mobile data and the network are never crowded while the member is using the app.
  for (const load of CORE_SCREENS) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return kept;
    try {
      await load();
      kept += 1;
    } catch {
      return kept;
    }
  }
  try {
    localStorage.setItem(CORE_KEPT_KEY, version);
  } catch {
    /* not remembered */
  }
  return kept;
}

/** Fetches every file of this build once (public/sw.js keeps each one), so every screen opens offline. Never throws. */
export async function keepWholeApp(): Promise<number> {
  try {
    const res = await fetch('/asset-list.json', { cache: 'no-store' });
    if (!res.ok) return 0;
    const list = (await res.json()) as { version?: string; files?: string[] };
    if (!list?.version || !Array.isArray(list.files)) return 0;
    try {
      if (localStorage.getItem(APP_KEPT_KEY) === list.version) return 0;
    } catch {
      // No storage: fetch anyway (the phone's own cache makes repeats cheap).
    }
    // On mobile data (it costs the member money) only the main screens are kept now; the whole app waits for Wi-Fi.
    if (onMobileData()) return keepCoreScreens(list.version);
    // The dashboards of the admin and the leaders are not needed in the members' app.
    const files = list.files.filter((f) => !/^\/assets\/(Admin|Leader)/.test(f));
    let fetched = 0;
    // One after another, so the network is never crowded while the member is using the app.
    for (const file of files) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return fetched;
      try {
        const r = await fetch(file);
        if (r.ok) fetched += 1;
      } catch {
        // This one will be kept the next time.
        return fetched;
      }
    }
    try {
      localStorage.setItem(APP_KEPT_KEY, list.version);
    } catch {
      // Not remembered: it will simply check again next visit.
    }
    void dropOldAppFiles(list.files);
    return fetched;
  } catch {
    return 0;
  }
}
let chatDone = false;
let filesDone = false;

// Quietly fetches (with internet, once per visit) the parts of the app needed to use what is kept on the phone when there
// is no internet — so the phone keeps them (public/sw.js):
//  - the private chat page, so a chat opens offline and shows its last messages (skipped when "Save data" is on);
//  - when books, PDFs or photos are kept: the reader, Downloads, Learn, the school pages and PDF.js;
//  - once per app update: every file of the app (asset-list.json), so every screen opens offline.
// It also runs right after a file is kept, so a PDF just viewed opens offline straight away (not only after the next visit).
export function OfflinePrefetch() {
  const { member } = useMemberAuth();
  const personId = member?.personId;
  useEffect(() => {
    if (!personId) return;
    let timer = 0;
    const run = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!chatDone && !isDataSaverOn()) {
        chatDone = true;
        void Promise.allSettled([import('../../pages/MemberPrivateChatPage'), import('../../pages/MemberDownloadsPage')]);
      }
      // Asks the browser to keep this app's saved data for good (not cleared when the phone runs short of space).
      if (!persistAsked) {
        persistAsked = true;
        try {
          void navigator.storage?.persist?.().catch(() => false);
        } catch {
          // Not supported: the browser decides by itself.
        }
      }
      // The start page for offline launches, saved by the service worker itself (once per visit, with internet).
      if (!shellAsked && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
        shellAsked = true;
        try {
          navigator.serviceWorker.controller.postMessage({ type: 'keep-shell' });
        } catch {
          // The worker will save it on its next update.
        }
      }
      // The whole app, once per update (skipped when "Save data" is on): every screen then opens without internet.
      if (!appDone && !isDataSaverOn() && 'serviceWorker' in navigator && navigator.serviceWorker.controller) {
        appDone = true;
        void keepWholeApp();
      }
      if (!readsDone && !isDataSaverOn()) {
        readsDone = true;
        void (async () => {
          for (const path of MAIN_READS) await api.get(path).catch(() => {});
        })();
      }
      if (filesDone) return;
      const saved = await listSaved(personId);
      if (saved.length === 0) return;
      filesDone = true;
      void Promise.allSettled([
        import('../../pages/MemberReaderPage'),
        import('../../pages/MemberDownloadsPage'),
        import('../../pages/MemberSchoolPage'),
        import('../../pages/MemberSchoolBookPage'),
        import('../../pages/MemberLearnPage'),
        loadPdfJs(),
        fetch(PDFJS_WORKER_URL),
      ]);
    };
    const later = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void run(), ms);
    };
    later(4000);
    // A file was just kept: get ready for opening it offline now.
    const onSaved = () => {
      if (!filesDone) later(800);
    };
    window.addEventListener('offline-files-changed', onSaved);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('offline-files-changed', onSaved);
    };
  }, [personId]);
  return null;
}
