import { describe, it, expect, vi } from 'vitest';
import { decide, isOwnPage, isOpenableOutside, memberPath } from '../core/urlGuard';
import { parseFromWeb, stateScript } from '../core/bridge';
import { TokenStore, type SecureStorage } from '../core/tokens';
import { MobileApi, enterUrl } from '../core/api';

const cfg = { allowedHosts: ['thegodnationacademy.org', 'www.thegodnationacademy.org'] };
const ORIGIN = 'https://thegodnationacademy.org';
const A = 'a'.repeat(43);
const R = 'r'.repeat(43);

function memoryStorage(): SecureStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async (k) => void data.delete(k) };
}
const ok = (json: object) => ({ ok: true, status: 200, json: async () => json });
const status = (s: number) => ({ ok: s >= 200 && s < 300, status: s, json: async () => ({}) });

describe('which addresses open inside the app', () => {
  it('only secure pages of our own website load in the app', () => {
    expect(decide(`${ORIGIN}/member/chats`, cfg)).toBe('load-in-app');
    expect(decide('https://www.thegodnationacademy.org/join', cfg)).toBe('load-in-app');
    expect(decide('about:blank', cfg)).toBe('load-in-app');
  });
  it('everything else goes outside, or nowhere', () => {
    expect(decide('http://thegodnationacademy.org/', cfg)).toBe('open-outside'); // not secure: never inside
    expect(decide('https://evil.example/thegodnationacademy.org', cfg)).toBe('open-outside');
    expect(decide('https://thegodnationacademy.org.evil.example/', cfg)).toBe('open-outside');
    expect(decide('https://user:pw@thegodnationacademy.org/', cfg)).toBe('block'); // an address with a hidden login is never loaded
    expect(decide('https://youtube.com/watch?v=1', cfg)).toBe('open-outside');
    expect(decide('tel:+237670000000', cfg)).toBe('open-outside');
    expect(decide('whatsapp://send?text=hi', cfg)).toBe('open-outside');
    expect(decide('javascript:alert(1)', cfg)).toBe('block');
    expect(decide('file:///etc/passwd', cfg)).toBe('block');
    expect(decide('intent://scan/#Intent;scheme=zxing;end', cfg)).toBe('block');
    expect(decide('not a url', cfg)).toBe('block');
    expect(isOwnPage('data:text/html,hi', cfg)).toBe(false);
    expect(isOpenableOutside('ftp://x.example')).toBe(false);
  });
  it('a landing page is always a member page', () => {
    expect(memberPath('/member/chats/group/abc?x=1', cfg)).toBe('/member/chats/group/abc?x=1');
    expect(memberPath(`${ORIGIN}/member/me?section=notifications`, cfg)).toBe('/member/me?section=notifications');
    for (const bad of ['https://evil.example/member/me', 'https://thegodnationacademy.org.evil.example/member/me', 'javascript:alert(1)', '//evil.example', '/admin', '/member/../admin', '/member//x', undefined, 7]) {
      expect(memberPath(bad, cfg)).toBe('/member/chats');
    }
  });
});

describe('messages from the website', () => {
  it('accepts the four messages, strictly', () => {
    expect(parseFromWeb(JSON.stringify({ type: 'gn-session', accessToken: A, refreshToken: R, expiresIn: 900 }))).toEqual({ type: 'gn-session', accessToken: A, refreshToken: R, expiresIn: 900 });
    expect(parseFromWeb({ type: 'gn-signed-out' })).toEqual({ type: 'gn-signed-out' });
    expect(parseFromWeb({ type: 'gn-badge', count: 3.9 })).toEqual({ type: 'gn-badge', count: 3 });
    expect(parseFromWeb({ type: 'gn-badge', count: -4 })).toEqual({ type: 'gn-badge', count: 0 });
    expect(parseFromWeb({ type: 'gn-request-push' })).toEqual({ type: 'gn-request-push' });
    expect(parseFromWeb({ type: 'gn-register' })).toEqual({ type: 'gn-register' });
  });
  it('ignores anything else', () => {
    for (const bad of ['', 'hello', '{', null, 5, [], { type: 'other' }, { type: 'gn-badge', count: 'x' }, { type: 'gn-session', accessToken: 'short', refreshToken: R, expiresIn: 900 }, { type: 'gn-session', accessToken: A, refreshToken: R, expiresIn: -1 }, { type: 'gn-session', accessToken: A, refreshToken: R, expiresIn: 9999999 }, 'x'.repeat(5000)]) {
      expect(parseFromWeb(bad as never)).toBeNull();
    }
  });
  it('gives the website the app state as a safe script', () => {
    const s = stateScript({ push: 'granted', hasSession: true, version: '2.0.0', platform: 'android' });
    expect(s).toContain('window.__GN_NATIVE=');
    expect(s).toContain('"push":"granted"');
    expect(s).toContain('"hasSession":true');
    expect(s).toContain("dispatchEvent(new Event('gn-native-state'))");
    expect(stateScript({ push: 'granted', hasSession: false, version: '</script>', platform: 'ios' })).not.toContain('</script>');
  });
});

describe('the phone app tokens', () => {
  const make = (fetchFn: any, now = { t: 1_000_000 }) => {
    const storage = memoryStorage();
    return { storage, now, store: new TokenStore(storage, ORIGIN, fetchFn, () => now.t) };
  };

  it('uses the stored access token while it still has time', async () => {
    const fetchFn = vi.fn();
    const { store } = make(fetchFn);
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    expect(await store.accessToken()).toBe(A);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('renews shortly before the end, keeping the new pair', async () => {
    const fetchFn = vi.fn(async () => ok({ accessToken: 'n'.repeat(43), refreshToken: 'm'.repeat(43), expiresIn: 900 }));
    const { store, now } = make(fetchFn);
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    now.t += 850_000; // 50 s left: renew
    expect(await store.accessToken()).toBe('n'.repeat(43));
    expect(JSON.parse((fetchFn.mock.calls[0] as unknown as [string, { body: string }])[1].body)).toEqual({ refreshToken: R });
    expect((await store.load())?.refreshToken).toBe('m'.repeat(43));
  });

  it('tells the app when the server ended the sign-in, but not for a normal sign-out or a lost network', async () => {
    const { store, now } = make(vi.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) }));
    const ended = vi.fn();
    store.onEnded = ended;
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    now.t += 950_000;
    await store.accessToken();
    expect(ended).not.toHaveBeenCalled();
    expect(await store.accessToken()).toBeNull();
    expect(ended).toHaveBeenCalledTimes(1);
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    await store.ended('z'.repeat(43)); // a late answer about an older sign-in
    expect(await store.load()).not.toBeNull();
    await store.clear();
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('a renewal that was still running at sign-out never brings the sign-in back', async () => {
    let answer: (v: unknown) => void = () => {};
    const { store, now } = make(vi.fn(() => new Promise((r) => { answer = r; })));
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    now.t += 950_000;
    const waiting = store.accessToken();
    await new Promise((r) => setTimeout(r, 0));
    await store.clear();
    answer(ok({ accessToken: 'n'.repeat(43), refreshToken: 'm'.repeat(43), expiresIn: 900 }));
    expect(await waiting).toBeNull();
    expect(await store.load()).toBeNull();
  });

  it('two requests at the same moment renew once', async () => {
    let calls = 0;
    const fetchFn = vi.fn(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 20));
      return ok({ accessToken: 'n'.repeat(43), refreshToken: 'm'.repeat(43), expiresIn: 900 });
    });
    const { store, now } = make(fetchFn);
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    now.t += 899_000;
    const [x, y] = await Promise.all([store.accessToken(), store.accessToken()]);
    expect(x).toBe(y);
    expect(calls).toBe(1);
  });

  it('forgets the tokens when the server says the sign-in ended', async () => {
    const { store, storage, now } = make(vi.fn(async () => status(401)));
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    now.t += 899_000;
    expect(await store.accessToken()).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it('keeps the tokens when there is no network, and uses the old access token only while it has not ended', async () => {
    const { store, storage, now } = make(vi.fn(async () => { throw new TypeError('offline'); }));
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    now.t += 870_000; // 30 s left
    expect(await store.accessToken()).toBe(A);
    now.t += 60_000; // ended
    expect(await store.accessToken()).toBeNull();
    expect(storage.data.size).toBe(1);
  });

  it('a server hiccup (500) does not sign the member out', async () => {
    const { store, storage, now } = make(vi.fn(async () => status(500)));
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    now.t += 899_000;
    await store.accessToken();
    expect(storage.data.size).toBe(1);
  });

  it('unreadable storage means signed out', async () => {
    const { store, storage } = make(vi.fn());
    storage.data.set('gn.mobile.tokens.v1', 'not json');
    expect(await store.load()).toBeNull();
    expect(await store.accessToken()).toBeNull();
  });
});

describe('calls to the website', () => {
  function setup(responses: Record<string, any>) {
    const calls: { url: string; method?: string; auth?: string; body?: string }[] = [];
    const fetchFn = vi.fn(async (url: string, init: any = {}) => {
      calls.push({ url, method: init.method, auth: init.headers?.authorization, body: init.body });
      const path = url.replace(ORIGIN, '');
      return responses[path] ?? ok({});
    });
    const storage = memoryStorage();
    const store = new TokenStore(storage, ORIGIN, fetchFn as any, () => 1_000_000);
    return { calls, fetchFn, storage, store, api: new MobileApi(store, ORIGIN, fetchFn as any) };
  }

  it('asks for a one-time code with the access token, and builds the address that opens the web view', async () => {
    const { api, store, calls } = setup({ '/api/mobile/auth/web-code': ok({ code: 'c'.repeat(43), expiresIn: 60 }) });
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    expect(await api.webCode()).toBe('c'.repeat(43));
    expect(calls[0].auth).toBe(`Bearer ${A}`);
    expect(enterUrl(ORIGIN, 'c'.repeat(43), '/member/me?x=1')).toBe(`${ORIGIN}/api/mobile/enter?code=${'c'.repeat(43)}&to=%2Fmember%2Fme%3Fx%3D1`);
  });

  it('with no sign-in there is no code and nothing is sent', async () => {
    const { api, fetchFn } = setup({});
    expect(await api.webCode()).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('a refused access token (401) signs the app out', async () => {
    const { api, store, storage } = setup({ '/api/mobile/auth/web-code': status(401) });
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    expect(await api.webCode()).toBeNull();
    expect(storage.data.size).toBe(0);
  });

  it('registers and removes the notification address', async () => {
    const { api, store, calls } = setup({});
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    expect(await api.registerDevice('android', 't'.repeat(40), '2.0.0')).toBe(true);
    expect(JSON.parse(calls[0].body!)).toEqual({ platform: 'android', pushToken: 't'.repeat(40), appVersion: '2.0.0' });
    expect(await api.unregisterDevice('t'.repeat(40))).toBe(true);
    expect(calls[1].method).toBe('DELETE');
  });

  it('signing out tells the server and forgets the tokens, even offline', async () => {
    const { api, store, storage, calls } = setup({});
    await store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    await api.signOut();
    expect(calls[0].url).toBe(`${ORIGIN}/api/mobile/auth/logout`);
    expect(storage.data.size).toBe(0);
    const off = setup({});
    await off.store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    off.fetchFn.mockImplementation(async () => { throw new TypeError('offline'); });
    await off.api.signOut();
    expect(off.storage.data.size).toBe(0);
    // A network that never answers does not keep the phone signed in.
    const slow = setup({});
    await slow.store.save({ accessToken: A, refreshToken: R, expiresIn: 900 });
    slow.fetchFn.mockImplementation(() => new Promise(() => {}));
    void slow.api.signOut();
    await new Promise((r) => setTimeout(r, 5));
    expect(slow.storage.data.size).toBe(0);
  });
});
