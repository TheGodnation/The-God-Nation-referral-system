// Minimal PWA service worker for The God Nation Referral System.
//
// v4: opening the app WITHOUT INTERNET, so downloaded leadership books and
// chat documents can be read offline. Page loads still go to the network
// first, exactly as before, and the network's answer is what the phone
// gets whenever there is one. Only when the network fetch itself fails (no
// internet at all) does the app's own start page come from this phone's
// copy — a copy saved from an earlier normal visit, rebuilt as a plain
// 200 text/html response (never a redirected or opaque one, the kind
// that crashed the installed app in v2). No copy yet → the browser's usual
// offline page, same as before. PDF.js (the book reader's PDF engine,
// loaded from cdnjs at a fixed version) is also kept, so books can be drawn
// offline.
//
// v3: deliberately does as little as possible. An earlier version tried to
// intercept and handle navigation (page-load) requests itself — offline
// fallback, cached-shell fallback, etc. On at least one real Android/Chrome
// device that caused the installed app to flash open and immediately close
// instead of loading — almost certainly a rejected/invalid response from
// that custom navigation-handling path crashing the standalone launch.
//
// So now: navigations are never intercepted at all. They go straight to the
// network exactly like a normal browser tab (the one thing we know already
// works reliably), and this service worker's only job is to cache-first the
// build's hashed static assets (JS/CSS/icons) — content-addressed by Vite,
// so a cached copy can never be stale for a given URL. Every branch below is
// wrapped so this can never throw or resolve to something invalid; the
// worst case on any failure is simply falling through to a normal network
// fetch, i.e. behaving as if there were no service worker at all.
//
// /api/* is still never touched — auth, session, CSRF, and dashboard data
// must always go straight to the network.
//
// /leader-guide/* is also excluded from cache-first. Unlike the app's own
// build assets, the guide's images and page keep the same filename across
// edits (they're not content-hashed by Vite) — so cache-first here would
// mean a leader's phone could get stuck showing an old screenshot or an old
// version of the text forever, even after we publish an update. Letting
// these go straight to the network (with normal browser HTTP caching, which
// still revalidates) keeps the guide showing what's actually live.

// Static guide pages (not part of the app): always straight from the network.
const GUIDE_PREFIXES = ['/leader-guide/', '/notifications-guide/', '/phone-settings-guide/', '/no-app-guide/'];
const isGuidePath = (p) => GUIDE_PREFIXES.some((g) => p.startsWith(g));

// The public website and Knowledge Centre (/en/… and /fr/…): complete pages written
// by the server, each different from the next. They must stay entirely out of this
// worker. Otherwise every page opened there would be saved as the app's offline start
// page (see networkFirstPage), and opening the installed app without internet would show
// that page instead of the app. Same technique as the guide folders above.
const PUBLIC_SITE_ROOTS = ['/en', '/fr'];
const isPublicSitePath = (p) => PUBLIC_SITE_ROOTS.some((r) => p === r || p.startsWith(r + '/'));

const CACHE_VERSION = 'god-nation-v7';
// The app's start page for offline launches, kept apart from the asset
// cache (and never deleted by a cache-version bump of the assets).
const SHELL_CACHE = 'god-nation-shell-v1';
const SHELL_KEY = '/__offline-shell';
const PDFJS_PREFIX = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';

// The page the app opens on (the manifest's start_url). Saved by this worker itself as soon as it is installed (and again on
// every update, and when the app asks): an offline launch then never depends on an earlier page load having been saved.
const SHELL_URL = '/member/chats';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(ensureShell(true).catch(() => {}));
});

self.addEventListener('message', (event) => {
  try {
    if (event.data && event.data.type === 'keep-shell') event.waitUntil(ensureShell(true).catch(() => {}));
  } catch {
    // Not ours.
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((key) => key !== CACHE_VERSION && key !== SHELL_CACHE && key !== SHARE_CACHE && key !== 'god-nation-asr-v1').map((key) => caches.delete(key)),
        );
      } catch {
        // Non-fatal — worst case an old cache lingers until it's cleaned up
        // on a future activate.
      }
      await self.clients.claim();
      await ensureShell(false).catch(() => {});
    })(),
  );
});

// Share-into-app (v5): when something is shared to this app from the
// phone's Share menu (WhatsApp, TikTok, Facebook, Instagram…), the phone
// POSTs it to /share-target. We keep the shared text and files on this
// phone for a moment, then open the Share screen (/share), which reads them
// and lets an allowed leader post them. Nothing is uploaded until they tap
// Post. If anything here fails, the Share screen still opens.
const SHARE_CACHE = 'god-nation-share-v1';
const SHARE_META_KEY = '/__share/meta';
const SHARE_FILE_PREFIX = '/__share/file/';

async function handleShareTarget(request) {
  try {
    const form = await request.formData();
    const cache = await caches.open(SHARE_CACHE);
    // Clear anything left from an earlier share.
    const old = await cache.keys();
    await Promise.all(old.map((k) => cache.delete(k)));

    const files = form.getAll('files').filter((f) => f && typeof f === 'object' && 'size' in f);
    const fileInfo = [];
    for (let i = 0; i < files.length && i < 10; i += 1) {
      const f = files[i];
      const key = `${SHARE_FILE_PREFIX}${i}`;
      await cache.put(
        key,
        new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'Content-Length': String(f.size) } }),
      );
      fileInfo.push({ key, name: f.name || `file-${i + 1}`, type: f.type || '', size: f.size });
    }
    const meta = {
      title: String(form.get('title') || ''),
      text: String(form.get('text') || ''),
      url: String(form.get('url') || ''),
      files: fileInfo,
      at: Date.now(),
    };
    await cache.put(SHARE_META_KEY, new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
    return Response.redirect('/share', 303);
  } catch {
    return Response.redirect('/share?missed=1', 303);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method === 'POST') {
    try {
      const u = new URL(request.url);
      if (u.origin === self.location.origin && u.pathname === '/share-target') {
        event.respondWith(handleShareTarget(request));
      }
    } catch {
      // Not ours — let it go to the network as normal.
    }
    return;
  }

  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (request.mode === 'navigate') {
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/') || isGuidePath(url.pathname) || isPublicSitePath(url.pathname)) return;
    event.respondWith(networkFirstPage(request));
    return;
  }

  // PDF.js from cdnjs: a fixed version, so a kept copy never goes stale.
  if (request.url.startsWith(PDFJS_PREFIX)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (isGuidePath(url.pathname) || isPublicSitePath(url.pathname)) return;
  // The list of this build's files changes with every update: always from the network, never kept.
  if (url.pathname === '/asset-list.json') return;
  // Only files (a name with an extension: scripts, styles, fonts, pictures) are kept here; a page fetched by the app is not.
  if (!/\.[a-z0-9]+$/i.test(url.pathname)) return;

  event.respondWith(
    (async () => {
      try {
        const cache = await caches.open(CACHE_VERSION);
        // ignoreVary: the server answers every file with "Vary: Origin", and a copy fetched ahead of time (no Origin) would never match the
        // app's own script requests (which carry one): offline the app's files were then "missing" and the app could not start.
        // The files are named by their content, so a copy is always the right one.
        const cached = await cache.match(request, { ignoreVary: true });
        if (cached) return cached;
        const response = await fetchPatiently(request);
        // A file the page asks for no longer exists: the saved start page is an old one. It is dropped, so the next
        // opening waits for the new one instead of showing the old page again and again (stuck on "Loading").
        if (response.status === 404 && url.pathname.startsWith('/assets/')) {
          await caches.open(SHELL_CACHE).then((c) => c.delete(SHELL_KEY)).catch(() => {});
        }
        // A file of the app that answers with a web page (the app's start page, sent when the file no longer exists)
        // must never be kept as that file: it would break the page for good.
        const wasPage = (response.headers.get('content-type') || '').includes('text/html') && url.pathname.startsWith('/assets/');
        if (response.ok && !wasPage) {
          try {
            await cache.put(request, response.clone());
          } catch {
            // Some responses (opaque, partial, etc.) can't be cached —
            // that's fine, just skip caching this one.
          }
        }
        return response;
      } catch {
        // Cache API unavailable, or the network fetch itself failed — fall
        // back to a plain network fetch so this asset request behaves
        // exactly as if the service worker weren't here at all.
        return fetch(request);
      }
    })(),
  );
});

// A file of the app that a weak network leaves hanging with no answer at all is asked for again, twice.
const FILE_WAIT_MS = 15000;
async function fetchPatiently(request) {
  for (let tries = 0; tries < 2; tries += 1) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), FILE_WAIT_MS);
    try {
      const response = await fetch(request, { signal: stop.signal });
      clearTimeout(timer);
      return response;
    } catch (error) {
      clearTimeout(timer);
      if (!stop.signal.aborted) throw error;
    }
  }
  return fetch(request);
}

// Page loads: the network's answer whenever there is one (and a clean copy
// of a good start page is kept); this phone's copy when the network can't be
// reached at all, OR when it answers too slowly. A phone can show "connected"
// while nothing really comes through (weak data, a Wi-Fi without internet):
// the page request then just hangs and the app never opens. So when a saved
// start page exists and the network has not answered within NAV_WAIT_MS, the
// saved page is shown at once (the app then reads its saved books and chats),
// and the slow request carries on in the background to refresh the saved copy.
const NAV_WAIT_MS = 4000;
const SLOW = Symbol('slow');

async function savedShell() {
  try {
    const cache = await caches.open(SHELL_CACHE);
    return (await cache.match(SHELL_KEY)) || null;
  } catch {
    return null;
  }
}

async function keepShell(response) {
  try {
    const type = response.headers.get('content-type') || '';
    if (response.ok && response.status === 200 && !response.redirected && response.type === 'basic' && type.includes('text/html')) {
      const body = await response.clone().text();
      const copy = new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(SHELL_KEY, copy);
    }
  } catch {
    // Keeping the copy is optional; the page itself is unaffected.
  }
}

/** Saves the start page now (force), or only when none is saved yet. Never throws. */
async function ensureShell(force) {
  try {
    if (!force && (await savedShell())) return;
    const response = await fetch(SHELL_URL, { credentials: 'same-origin', cache: 'no-store' });
    await keepShell(response);
  } catch {
    // No internet right now: it is saved on the next visit.
  }
}

// When there is no internet and no start page could ever be saved on this phone: a short, plain page that says what to do,
// instead of the browser's "This site can't be reached".
const OFFLINE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The God Nation</title>
<style>body{font-family:system-ui,sans-serif;margin:0;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#f1f5f9;color:#0f2260;text-align:center}main{max-width:22rem;padding:1.5rem}h1{font-size:1.3rem}p{color:#334155;line-height:1.5}button{margin-top:1rem;background:#1d4ed8;color:#fff;border:0;border-radius:999px;padding:.7rem 1.4rem;font-weight:700;font-size:1rem}</style></head>
<body><main><img src="/icons/icon-192.png" alt="" width="72" height="72"><h1>No internet</h1><p>Open The God Nation once with internet, so it can be kept on this phone. After that it opens without internet.</p><p lang="fr">Pas d’internet. Ouvrez The God Nation une fois avec internet pour qu’elle soit gardée sur ce téléphone. Ensuite, elle s’ouvre sans internet.</p><button onclick="location.reload()">Try again / Réessayer</button></main></body></html>`;
const offlinePage = () => new Response(OFFLINE_PAGE, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

async function networkFirstPage(request) {
  const fetched = fetch(request);
  const shell = await savedShell();
  let response;
  try {
    if (shell) {
      const timer = new Promise((resolve) => setTimeout(() => resolve(SLOW), NAV_WAIT_MS));
      response = await Promise.race([fetched, timer]);
      if (response === SLOW) {
        // Slow network: the saved start page now; the real answer, if it ever comes, refreshes the copy.
        fetched.then(keepShell).catch(() => {});
        return shell;
      }
    } else {
      response = await fetched;
    }
  } catch (networkError) {
    if (shell) return shell;
    return offlinePage();
  }
  await keepShell(response);
  return response;
}

async function cacheFirst(request) {
  try {
    const cache = await caches.open(CACHE_VERSION);
    const cached = await cache.match(request, { ignoreVary: true });
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok || response.type === 'opaque') {
      try {
        await cache.put(request, response.clone());
      } catch {
        // Not cacheable — fine.
      }
    }
    return response;
  } catch {
    return fetch(request);
  }
}

// Phase 5 — Web Push: background/closed-app notification delivery. Kept to
// the same "never throw, degrade gracefully" discipline as the rest of this
// file — a malformed or missing payload shows nothing rather than crashing
// the worker, and notificationclick falls back to opening a fresh window if
// focusing an existing one isn't possible.
// The red number on the app's icon while the app is closed: how many chats have a notification waiting (a newer notification of the
// same chat replaces the older one, so this is "chats with news"). When the app is open it sets the exact number itself, so this
// stays out of its way. Never throws; phones without the Badging API simply do nothing.
async function updateAppBadge() {
  try {
    const nav = self.navigator;
    if (!nav || typeof nav.setAppBadge !== 'function') return;
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open.some((c) => c.visibilityState === 'visible')) return;
    const shown = await self.registration.getNotifications();
    if (shown.length > 0) await nav.setAppBadge(shown.length);
    else if (typeof nav.clearAppBadge === 'function') await nav.clearAppBadge();
  } catch {
    // ignore
  }
}

self.addEventListener('notificationclose', (event) => {
  // Dismissed from the notification shade: the number goes down.
  event.waitUntil(updateAppBadge());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Non-JSON or empty payload — nothing to show.
  }
  const title = data.title || 'The God Nation';
  const options = {
    body: data.body || '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { url: data.url || '/' },
    // Made to be noticed: a strong vibration, never silent, and a new alert (sound + vibration) even when an earlier one
    // from the same conversation is still showing. The sound itself is the phone's own notification sound.
    vibrate: [300, 150, 300, 150, 300],
    silent: false,
    tag: data.tag || data.url || 'god-nation',
    renotify: true,
    timestamp: Date.now(),
    // Important ones (instructions, private messages) stay on screen until they are tapped.
    requireInteraction: data.urgent === true,
  };
  event.waitUntil(
    (async () => {
      try {
        await self.registration.showNotification(title, options);
      } catch {
        // Nothing more we can do.
      }
      try {
        // If the app is open, refresh its bell at once.
        const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const c of open) c.postMessage({ type: 'push-received' });
      } catch {
        // ignore
      }
      await updateAppBadge();
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    (async () => {
      try {
        const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const existing of clientsList) {
          if ('focus' in existing) {
            if ('navigate' in existing) {
              try {
                await existing.navigate(url);
              } catch {
                // Navigation isn't always permitted (cross-origin, etc.) —
                // focusing the existing tab as-is is still better than nothing.
              }
            }
            return existing.focus();
          }
        }
        if (self.clients.openWindow) return self.clients.openWindow(url);
      } catch {
        // Nothing more we can do — the click is still consumed either way.
      }
    })(),
  );
});
