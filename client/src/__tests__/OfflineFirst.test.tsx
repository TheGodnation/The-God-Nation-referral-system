import 'fake-indexeddb/auto';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { api, SAVED_WAIT_DOWN_MS, SAVED_WAIT_MS } from '../lib/api';
import { keepRead, setReadCacheOwner } from '../lib/readCache';
import { MemberAuthProvider, useMemberAuth } from '../lib/MemberAuthContext';

// Offline first (WhatsApp style): a screen read before opens from the phone's copy at once when the phone has no network, and
// after a short wait on a weak network; the app opens at once with the member signed in last on this phone.
let n = 0;
let owner = '';
const setOnline = (v: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => v });

beforeEach(() => {
  n += 1;
  owner = `owner-${n}`;
  setReadCacheOwner(owner);
  setOnline(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  setOnline(true);
  setReadCacheOwner(null);
  localStorage.clear();
});

describe('saved copies first', () => {
  it('without network on the phone: the saved copy at once, and no waiting for the server', async () => {
    await keepRead('/api/member/friends', 'en', { items: ['kept'] });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    setOnline(false);
    expect(await api.get('/api/member/friends')).toEqual({ items: ['kept'] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('on a weak network: the saved copy after a short wait, and the late answer refreshes it for next time', async () => {
    await keepRead('/api/member/friends', 'en', { items: ['old'] });
    let answer: (v: unknown) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => (answer = resolve))));
    const started = Date.now();
    const shown = await api.get<{ items: string[] }>('/api/member/friends');
    expect(shown).toEqual({ items: ['old'] });
    // 6 s, or 2.5 s when the server could not be reached a moment ago (as in the test before this one).
    expect(Date.now() - started).toBeGreaterThanOrEqual(SAVED_WAIT_DOWN_MS - 50);
    expect(Date.now() - started).toBeLessThan(SAVED_WAIT_MS + 2000);
    answer({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ items: ['new'] }) });
    await new Promise((r) => setTimeout(r, 50));
    setOnline(false);
    expect(await api.get('/api/member/friends')).toEqual({ items: ['new'] });
  }, 15000);

  it('with a good network: the server answer, as always', async () => {
    await keepRead('/api/member/friends', 'en', { items: ['old'] });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ items: ['fresh'] }) })));
    expect(await api.get('/api/member/friends')).toEqual({ items: ['fresh'] });
  });

  it('no saved copy and no network: says so at once', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    setOnline(false);
    await expect(api.get('/api/member/never-read')).rejects.toThrow('Network unavailable');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

function Who() {
  const { member, loading, verified } = useMemberAuth();
  return <p>{loading ? 'loading' : `${member?.name ?? 'nobody'} ${verified ? 'checked' : 'from phone'}`}</p>;
}

describe('opening the app', () => {
  it('uses the member signed in last on this phone at once, then the server confirms in the background', async () => {
    localStorage.setItem('member:last', JSON.stringify({ name: 'Mary', email: 'm@x.com', preferredLanguage: 'en', personId: 'p-mary', profileComplete: true }));
    let answer: (v: unknown) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => (answer = resolve))));
    render(
      <MemberAuthProvider>
        <Who />
      </MemberAuthProvider>,
    );
    expect(screen.getByText('Mary from phone')).toBeInTheDocument();
    answer({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ member: { name: 'Mary N.', email: 'm@x.com', preferredLanguage: 'en', personId: 'p-mary', locationCountry: null, locationCity: null, locationArea: null } }) });
    await waitFor(() => expect(screen.getByText('Mary N. checked')).toBeInTheDocument());
  });

  it('goes back to "nobody" when the server says the member is no longer signed in', async () => {
    localStorage.setItem('member:last', JSON.stringify({ name: 'Mary', email: 'm@x.com', preferredLanguage: 'en', personId: 'p-mary', profileComplete: true }));
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ member: null }) })));
    render(
      <MemberAuthProvider>
        <Who />
      </MemberAuthProvider>,
    );
    await waitFor(() => expect(screen.getByText('nobody from phone')).toBeInTheDocument());
  });
});

function SignOut() {
  const { member, logout } = useMemberAuth();
  return (
    <div>
      <p>{member ? `in: ${member.name}` : 'out'}</p>
      <button type="button" onClick={() => void logout()}>Sign out</button>
    </div>
  );
}

describe('a check that answers after its screen has closed', () => {
  it('does not save the member on the phone again', async () => {
    let answerMe: (v: unknown) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => (answerMe = resolve))));
    const shown = render(
      <MemberAuthProvider>
        <Who />
      </MemberAuthProvider>,
    );
    shown.unmount();
    answerMe({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ member: { name: 'Mary', email: 'm@x.com', preferredLanguage: 'en', personId: 'p-mary', locationCountry: null, locationCity: null, locationArea: null } }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(localStorage.getItem('member:last')).toBeNull();
  });
});

describe('signing out while the app is still checking with the server', () => {
  it('stays signed out when the slow check answers afterwards', async () => {
    localStorage.setItem('member:last', JSON.stringify({ name: 'Mary', email: 'm@x.com', preferredLanguage: 'en', personId: 'p-mary', profileComplete: true }));
    let answerMe: (v: unknown) => void = () => {};
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (String(url).includes('/api/member/auth/me')) return new Promise((resolve) => (answerMe = resolve));
      return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) });
    }));
    render(
      <MemberAuthProvider>
        <SignOut />
      </MemberAuthProvider>,
    );
    expect(screen.getByText('in: Mary')).toBeInTheDocument();
    screen.getByRole('button', { name: 'Sign out' }).click();
    await waitFor(() => expect(screen.getByText('out')).toBeInTheDocument());
    answerMe({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ member: { name: 'Mary', email: 'm@x.com', preferredLanguage: 'en', personId: 'p-mary', locationCountry: null, locationCity: null, locationArea: null } }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText('out')).toBeInTheDocument();
    expect(localStorage.getItem('member:last')).toBeNull();
  });
});

describe('the whole app kept on the phone', () => {
  it('fetches every file of this build once per update (not the admin and leader dashboards), then not again', async () => {
    const { keepWholeApp, APP_KEPT_KEY } = await import('../components/member/OfflinePrefetch');
    const got: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      got.push(String(url));
      if (url === '/asset-list.json') return { ok: true, json: async () => ({ version: 'v1', files: ['/assets/A-1.js', '/assets/AdminDashboardPage-2.js', '/assets/LeaderDashboardPage-3.js', '/assets/B-4.css'] }) };
      return { ok: true };
    }));
    expect(await keepWholeApp()).toBe(2);
    expect(got).toEqual(['/asset-list.json', '/assets/A-1.js', '/assets/B-4.css']);
    expect(localStorage.getItem(APP_KEPT_KEY)).toBe('v1');
    got.length = 0;
    expect(await keepWholeApp()).toBe(0);
    expect(got).toEqual(['/asset-list.json']);
  });

  it('on mobile data only the main screens are kept now, once per update; the whole app waits for Wi-Fi', async () => {
    const pages = ['MemberChatsPage', 'MemberGroupChatPage', 'MemberPrivateChatPage', 'MemberMePage', 'MemberUpdatesPage', 'MemberLearnPage', 'MemberPeoplePage', 'MemberDownloadsPage'];
    const loaded: string[] = [];
    for (const name of pages) vi.doMock(`../pages/${name}`, () => { loaded.push(name); return {}; });
    Object.defineProperty(navigator, 'connection', { value: { type: 'cellular' }, configurable: true });
    const { keepWholeApp, APP_KEPT_KEY, CORE_KEPT_KEY } = await import('../components/member/OfflinePrefetch');
    const got: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      got.push(String(url));
      return { ok: true, json: async () => ({ version: 'v2', files: ['/assets/A-1.js', '/assets/B-2.js'] }) };
    }));
    expect(await keepWholeApp()).toBe(8);
    expect(got).toEqual(['/asset-list.json']); // no file of the list was fetched
    expect(loaded.sort()).toEqual([...pages].sort());
    expect(localStorage.getItem(CORE_KEPT_KEY)).toBe('v2');
    expect(localStorage.getItem(APP_KEPT_KEY)).toBeNull(); // the whole app is still to come
    expect(await keepWholeApp()).toBe(0); // not again on the next visit
    // Then on Wi-Fi the whole app is kept.
    Object.defineProperty(navigator, 'connection', { value: { type: 'wifi' }, configurable: true });
    got.length = 0;
    expect(await keepWholeApp()).toBe(2);
    expect(got).toEqual(['/asset-list.json', '/assets/A-1.js', '/assets/B-2.js']);
    expect(localStorage.getItem(APP_KEPT_KEY)).toBe('v2');
    delete (navigator as unknown as { connection?: unknown }).connection;
  });
});
