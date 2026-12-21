// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// The red number on the app's icon: how many chats have news. Set by the app when it knows the real number, by the notification
// worker while the app is closed, and cleared at sign-out. Phones without the feature must simply do nothing.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('setAppBadgeCount (the app)', () => {
  it('shows the number, and clears it at zero', async () => {
    const setAppBadge = vi.fn(async () => {});
    const clearAppBadge = vi.fn(async () => {});
    vi.stubGlobal('navigator', { setAppBadge, clearAppBadge });
    const { setAppBadgeCount } = await import('../lib/appBadge');
    setAppBadgeCount(4);
    expect(setAppBadge).toHaveBeenCalledWith(4);
    setAppBadgeCount(0);
    expect(clearAppBadge).toHaveBeenCalledTimes(1);
    setAppBadgeCount(-3);
    expect(clearAppBadge).toHaveBeenCalledTimes(2);
    setAppBadgeCount(2.9);
    expect(setAppBadge).toHaveBeenLastCalledWith(2);
  });

  it('does nothing, and never throws, on a phone without the feature', async () => {
    vi.stubGlobal('navigator', {});
    const { setAppBadgeCount } = await import('../lib/appBadge');
    expect(() => setAppBadgeCount(5)).not.toThrow();
    expect(() => setAppBadgeCount(0)).not.toThrow();
    vi.stubGlobal('navigator', { setAppBadge: () => Promise.reject(new Error('no')) });
    expect(() => setAppBadgeCount(1)).not.toThrow();
  });
});

describe('the notification worker sets the number while the app is closed', () => {
  const SW_SOURCE = fs.readFileSync(path.join(__dirname, '../../public/sw.js'), 'utf8');

  function worker(opts: { visible: boolean; showing: number; supported?: boolean }) {
    const handlers: Record<string, (e: any) => void> = {};
    const setAppBadge = vi.fn(async () => {});
    const clearAppBadge = vi.fn(async () => {});
    const shown: string[] = [];
    const sandbox: any = {
      self: {
        location: { origin: 'https://thegodnationacademy.org' },
        addEventListener: (type: string, fn: any) => { handlers[type] = fn; },
        skipWaiting: () => {},
        navigator: opts.supported === false ? {} : { setAppBadge, clearAppBadge },
        clients: { claim: async () => {}, matchAll: async () => (opts.visible ? [{ visibilityState: 'visible', postMessage: () => {} }] : []) },
        registration: {
          showNotification: async (t: string) => { shown.push(t); },
          getNotifications: async () => Array.from({ length: opts.showing }, () => ({})),
        },
      },
      caches: { open: async () => ({ match: async () => undefined, put: async () => {}, keys: async () => [], delete: async () => true }), keys: async () => [], delete: async () => true },
      fetch: async () => new Response(''),
      Response, URL, Promise, console, Symbol, setTimeout, clearTimeout,
    };
    vm.runInNewContext(SW_SOURCE, sandbox);
    const run = async (type: string, data?: object) => {
      let work: Promise<unknown> = Promise.resolve();
      handlers[type]({ data: { json: () => data ?? {} }, waitUntil: (p: Promise<unknown>) => { work = p; } });
      await work;
    };
    return { run, setAppBadge, clearAppBadge, shown };
  }

  it('a notification arrives while the app is closed: the number is how many chats have one waiting', async () => {
    const w = worker({ visible: false, showing: 3 });
    await w.run('push', { title: 'Hi', body: 'x', tag: 'chat-1' });
    expect(w.shown).toEqual(['Hi']);
    expect(w.setAppBadge).toHaveBeenCalledWith(3);
  });

  it('dismissing notifications lowers the number, and clears it at zero', async () => {
    const w = worker({ visible: false, showing: 0 });
    await w.run('notificationclose');
    expect(w.clearAppBadge).toHaveBeenCalledTimes(1);
    const w2 = worker({ visible: false, showing: 2 });
    await w2.run('notificationclose');
    expect(w2.setAppBadge).toHaveBeenCalledWith(2);
  });

  it('stays out of the way while the app is open on screen (the app knows the exact number)', async () => {
    const w = worker({ visible: true, showing: 5 });
    await w.run('push', { title: 'Hi', body: 'x' });
    expect(w.shown).toEqual(['Hi']);
    expect(w.setAppBadge).not.toHaveBeenCalled();
    expect(w.clearAppBadge).not.toHaveBeenCalled();
  });

  it('still shows the notification on a phone without the feature', async () => {
    const w = worker({ visible: false, showing: 1, supported: false });
    await w.run('push', { title: 'Hi', body: 'x' });
    expect(w.shown).toEqual(['Hi']);
  });
});
