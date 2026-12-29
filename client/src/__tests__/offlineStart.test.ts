// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// Opening the app with no internet at all. Two things used to break it for many phones (22 December 2026):
//  1. The server answers every file with "Vary: Origin". A copy of an app file saved ahead of time (fetched without an Origin) did not match
//     the app's own script requests (which carry one), so offline the files looked "missing" and the app could not start.
//  2. When a script could not load, the page's rescue wiped every saved copy, the saved start page included, even with no internet,
//     leaving only "No internet" until the phone was online again.

const SW_SOURCE = fs.readFileSync(path.join(__dirname, '../../public/sw.js'), 'utf8');
const INDEX_HTML = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const ORIGIN = 'https://thegodnationacademy.org';

function worker() {
  const handlers: Record<string, (e: any) => void> = {};
  // A cache that, like a real one, refuses a copy whose "Vary: Origin" does not match the new request - unless told to ignore it.
  const entries = new Map<string, { origin: string | null; body: string }>();
  const cache = {
    put: async (req: any, res: any) => void entries.set(new URL(req.url).pathname, { origin: req.headers.get('origin'), body: await res.clone().text() }),
    match: async (req: any, opts?: { ignoreVary?: boolean }) => {
      const hit = entries.get(typeof req === 'string' ? req : new URL(req.url).pathname);
      if (!hit) return undefined;
      if (!opts?.ignoreVary && hit.origin !== req.headers.get('origin')) return undefined;
      return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'text/javascript' } });
    },
    keys: async () => [...entries.keys()],
    delete: async () => true,
  };
  const state = { online: true };
  const sandbox: any = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: any) => { handlers[type] = fn; },
      skipWaiting: () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
      registration: { showNotification: async () => {} },
    },
    caches: { open: async () => cache, keys: async () => ['god-nation-v7'], delete: async () => true },
    fetch: async () => {
      if (!state.online) throw new TypeError('offline');
      return new Response('network copy', { status: 200, headers: { 'Content-Type': 'text/javascript' } });
    },
    Response, Request, Headers, URL, Promise, console, Symbol, setTimeout, clearTimeout, AbortController,
  };
  vm.runInNewContext(SW_SOURCE, sandbox);
  const get = async (pathname: string, headers: Record<string, string> = {}) => {
    const request = new Request(ORIGIN + pathname, { headers });
    let slot: Promise<Response> | null = null;
    handlers.fetch({ request, respondWith: (p: Promise<Response>) => { slot = p; } });
    return slot ? await (slot as Promise<Response>).then((r) => r.text()).catch((e) => `ERROR ${e.message}`) : 'NOT HANDLED';
  };
  return { cache, get, state };
}

describe('the service worker serves the app files without internet', () => {
  it('a file saved ahead of time (no Origin) is used when the app asks for it with an Origin, offline', async () => {
    const w = worker();
    await w.cache.put(new Request(`${ORIGIN}/assets/MemberChatsPage-abc123.js`), new Response('saved copy'));
    w.state.online = false;
    // Module scripts and fonts carry an Origin; the saved copy had none.
    expect(await w.get('/assets/MemberChatsPage-abc123.js', { Origin: ORIGIN })).toBe('saved copy');
  });

  it('online, a file that is not saved yet still comes from the network and is kept', async () => {
    const w = worker();
    expect(await w.get('/assets/index-new.js', { Origin: ORIGIN })).toBe('network copy');
    w.state.online = false;
    expect(await w.get('/assets/index-new.js', { Origin: ORIGIN })).toBe('network copy');
  });

  it('a file never saved, with no internet, is simply unavailable (the page shows its own message)', async () => {
    const w = worker();
    w.state.online = false;
    expect(await w.get('/assets/never-seen.js')).toMatch(/ERROR/);
  });
});

describe("the page's rescue never wipes the saved copies without internet", () => {
  function runPage(online: boolean) {
    const deleted: string[] = [];
    Object.defineProperty(window.navigator, 'onLine', { value: online, configurable: true });
    (window as any).caches = { keys: async () => ['god-nation-v7', 'god-nation-shell-v1'], delete: async (k: string) => void deleted.push(k) };
    Object.defineProperty(window.navigator, 'serviceWorker', { value: { getRegistrations: async () => [] }, configurable: true });
    sessionStorage.clear();
    document.body.innerHTML = '<div id="root"></div>';
    const code = [...INDEX_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((c) => c.includes('rescue'))!;
    vm.runInContext(code, vm.createContext(window as any));
    return deleted;
  }
  const failScript = () => {
    const s = document.createElement('script');
    s.src = '/assets/index-x.js';
    document.body.appendChild(s);
    s.dispatchEvent(new Event('error'));
  };
  afterEach(() => {
    delete (window as any).caches;
  });

  it('offline: a script that cannot load clears nothing and offers a Reload button', async () => {
    const deleted = runPage(false);
    failScript();
    await new Promise((r) => setTimeout(r, 50));
    expect(deleted).toEqual([]);
    expect(document.getElementById('white-page-help')).not.toBeNull();
  });

  it('online: an old saved copy pointing at files that no longer exist is still cleared (the original purpose)', async () => {
    const reload = vi.fn();
    const deleted = runPage(true);
    void reload;
    failScript();
    await new Promise((r) => setTimeout(r, 50));
    expect(deleted).toEqual(['god-nation-v7', 'god-nation-shell-v1']);
  });
});
