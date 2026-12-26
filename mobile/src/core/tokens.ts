// The phone app's own sign-in tokens (see server/src/lib/mobileAuth.ts): a short access token and a long refresh token that is
// replaced at every use. They live only in the phone's secure storage. A refused refresh token means the sign-in was ended
// (password changed, account deleted, token copied): the tokens are then forgotten and the member signs in again.

export interface SecureStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
  /** When the access token stops working (ms since 1970). */
  accessExpiresAt: number;
}

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

const KEY = 'gn.mobile.tokens.v1';
/** Renew a little before the access token ends, so a request is never sent with one that is about to stop. */
const RENEW_BEFORE_MS = 60 * 1000;

export class TokenStore {
  private inFlight: Promise<string | null> | null = null;
  /** Goes up at every sign-out, so a renewal that was still running can never bring the sign-in back. */
  private signOuts = 0;
  /** Called when the server ended this sign-in (new password, account deleted...): what the phone kept for the member must go. */
  onEnded?: () => void;

  constructor(
    private readonly storage: SecureStorage,
    private readonly origin: string,
    private readonly fetchFn: FetchLike,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<StoredTokens | null> {
    try {
      const raw = await this.storage.get(KEY);
      if (!raw) return null;
      const t = JSON.parse(raw) as Partial<StoredTokens>;
      if (typeof t.accessToken === 'string' && typeof t.refreshToken === 'string' && typeof t.accessExpiresAt === 'number') return t as StoredTokens;
    } catch {
      /* unreadable: treated as signed out */
    }
    return null;
  }

  async save(t: { accessToken: string; refreshToken: string; expiresIn: number }): Promise<void> {
    const stored: StoredTokens = { accessToken: t.accessToken, refreshToken: t.refreshToken, accessExpiresAt: this.now() + t.expiresIn * 1000 };
    await this.storage.set(KEY, JSON.stringify(stored));
  }

  async clear(): Promise<void> {
    this.inFlight = null;
    this.signOuts += 1;
    await this.storage.remove(KEY).catch(() => {});
  }

  /**
   * The server says this sign-in is over: the tokens are forgotten and the app is told. `token`: the one that was refused; a late answer
   * about an older sign-in never ends the present one.
   */
  async ended(token?: string): Promise<void> {
    if (token !== undefined && (await this.load())?.accessToken !== token) return;
    await this.clear();
    this.onEnded?.();
  }

  /** A working access token, renewed when needed; null when signed out (or the sign-in was ended). Never throws. */
  async accessToken(): Promise<string | null> {
    const current = await this.load();
    if (!current) return null;
    if (current.accessExpiresAt - this.now() > RENEW_BEFORE_MS) return current.accessToken;
    // One renewal at a time: two at once would show the same refresh token twice.
    if (!this.inFlight) {
      this.inFlight = this.renew(current).finally(() => {
        this.inFlight = null;
      });
    }
    return this.inFlight;
  }

  private async renew(current: StoredTokens): Promise<string | null> {
    const before = this.signOuts;
    try {
      const res = await this.fetchFn(`${this.origin}/api/mobile/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
      });
      if (res.status === 401) {
        if (this.signOuts === before) await this.ended(); // the sign-in was ended
        return null;
      }
      if (!res.ok) return this.stillUsable(current);
      const next = await res.json();
      if (this.signOuts !== before) return null; // signed out meanwhile
      if (typeof next?.accessToken !== 'string' || typeof next?.refreshToken !== 'string' || typeof next?.expiresIn !== 'number') return this.stillUsable(current);
      await this.save(next);
      return next.accessToken;
    } catch {
      // No network (or a slow one): keep the tokens and use the old access token if it has not ended yet.
      return this.stillUsable(current);
    }
  }

  private stillUsable(current: StoredTokens): string | null {
    return current.accessExpiresAt > this.now() ? current.accessToken : null;
  }
}
