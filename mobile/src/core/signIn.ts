import type { SecureStorage } from './tokens';

// "Continue with Google" for the app. Google refuses it inside an app's web view, so the phone's browser is opened on a page of the
// website with the SHA-256 of a secret made here. Once signed in there, the browser hands back a short code, which only this secret
// can turn into the app's own sign-in (server routes/mobileAuth.ts, /auth/handover).

const KEY = 'gn.mobile.browser-signin.v1';
const WAIT_MS = 10 * 60 * 1000;

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

export interface SignInTokens { accessToken: string; refreshToken: string; expiresIn: number }

export interface BrowserSignInDeps {
  storage: SecureStorage;
  origin: string;
  /** The app's own kind of address: "godnation" (the test app: "godnationtest"). */
  scheme: string;
  platform: 'android' | 'ios';
  /** A fresh secret: at least 32 letters and digits. */
  secret: () => string;
  sha256: (text: string) => Promise<string>;
  fetchFn: FetchLike;
  now?: () => number;
}

/** The code in "godnation://signin?code=…", or null for any other address. */
export function signInCodeOf(url: unknown, scheme: string): string | null {
  if (typeof url !== 'string' || url.length > 500 || !url.startsWith(`${scheme}://signin?`)) return null;
  const m = /[?&]code=([A-Za-z0-9_-]{20,200})(?:[&#]|$)/.exec(url);
  return m ? m[1]! : null;
}

export class BrowserSignIn {
  /** The code already taken: on Android the same address can arrive twice (from the browser's answer and as a link). */
  private taken = '';

  constructor(private readonly d: BrowserSignInDeps) {}

  private now = () => (this.d.now ?? Date.now)();

  /** Makes the secret and gives the address to open in the browser. */
  async start(): Promise<string> {
    const secret = this.d.secret();
    await this.d.storage.set(KEY, JSON.stringify({ secret, at: this.now() }));
    const challenge = await this.d.sha256(secret);
    return `${this.d.origin}/member/app-sign-in?c=${challenge}&s=${this.d.scheme}`;
  }

  /** The address the browser came back with. Null: not ours, nothing was asked (or already used). "failed": the server refused. */
  async finish(url: unknown): Promise<SignInTokens | 'failed' | null> {
    const code = signInCodeOf(url, this.d.scheme);
    if (!code || code === this.taken) return null;
    this.taken = code; // before anything is awaited: the second arrival must not count as a failure
    const kept = await this.d.storage.get(KEY);
    if (!kept) return null;
    await this.d.storage.remove(KEY); // one try for each secret
    let secret = '';
    try {
      const k = JSON.parse(kept) as { secret?: unknown; at?: unknown };
      if (typeof k.secret === 'string' && typeof k.at === 'number' && this.now() - k.at <= WAIT_MS) secret = k.secret;
    } catch {
      /* unreadable: start again */
    }
    if (!secret) return 'failed';
    try {
      const res = await this.d.fetchFn(`${this.d.origin}/api/mobile/auth/handover/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, verifier: secret, platform: this.d.platform }) });
      const j = res.ok ? await res.json() : null;
      return typeof j?.accessToken === 'string' && typeof j?.refreshToken === 'string' && typeof j?.expiresIn === 'number' ? j : 'failed';
    } catch {
      return 'failed';
    }
  }
}
