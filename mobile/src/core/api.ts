import type { TokenStore } from './tokens';

// The phone app's calls to the website's /api/mobile routes. Every call uses the access token from the store; none throws:
// a failure is an answer ("no code", false), and the caller carries on (the member can still sign in on the page).

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

export class MobileApi {
  constructor(
    private readonly store: TokenStore,
    private readonly origin: string,
    private readonly fetchFn: FetchLike,
  ) {}

  private async call(method: string, path: string, body?: object): Promise<{ ok: boolean; status: number; json: any } | null> {
    const token = await this.store.accessToken();
    if (!token) return null;
    try {
      const res = await this.fetchFn(`${this.origin}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401) await this.store.ended(token);
      const json = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, json };
    } catch {
      return null;
    }
  }

  /** A one-time code (60 seconds) that opens the web view already signed in; null when signed out or offline. */
  async webCode(): Promise<string | null> {
    const r = await this.call('POST', '/api/mobile/auth/web-code', {});
    return r?.ok && typeof r.json?.code === 'string' ? r.json.code : null;
  }

  async registerDevice(platform: 'android' | 'ios', pushToken: string, appVersion: string): Promise<boolean> {
    const r = await this.call('POST', '/api/mobile/devices', { platform, pushToken, appVersion });
    return Boolean(r?.ok);
  }

  async unregisterDevice(pushToken: string): Promise<boolean> {
    const r = await this.call('DELETE', '/api/mobile/devices', { pushToken });
    return Boolean(r?.ok);
  }

  /** Forgets the tokens at once, then ends this phone's sign-in on the server (best effort; its notification address goes with it). */
  async signOut(): Promise<void> {
    const had = await this.store.load();
    await this.store.clear();
    if (!had) return;
    try {
      await this.fetchFn(`${this.origin}/api/mobile/auth/logout`, { method: 'POST', headers: { authorization: `Bearer ${had.accessToken}`, 'content-type': 'application/json' }, body: '{}' });
    } catch {
      /* offline: this phone is signed out all the same */
    }
  }
}

/** The address that opens the web view signed in: the one-time code, then the page to land on. */
export function enterUrl(origin: string, code: string, to: string): string {
  return `${origin}/api/mobile/enter?code=${encodeURIComponent(code)}&to=${encodeURIComponent(to)}`;
}
