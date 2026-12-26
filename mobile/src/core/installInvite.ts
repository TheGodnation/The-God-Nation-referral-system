import type { SecureStorage } from './tokens';

// Who invited this person, carried through the Play Store. The website's "Get the app on Google Play" button puts the invitation in
// the store address ("ref=CODE&utm_source=..."); the Play Store hands those words to the app after the install. Until someone has
// signed in on this phone, the app opens its Welcome page with them, and the website counts the visit exactly as it does for an
// invitation link: whoever joins is counted for the member who invited them.

const KEY = 'gn.mobile.install.v1';
const DONE = 'done';
const ALLOWED = ['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const SAFE = /^[A-Za-z0-9_.-]{1,64}$/;

/** The parts of the store's words we know and trust, as an address query ("ref=CODE&utm_source=invite"); '' when there are none. */
export function cleanReferrer(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 1000) return '';
  let text = raw;
  // Some phones hand it over still encoded.
  if (!text.includes('=')) {
    try {
      text = decodeURIComponent(text);
    } catch {
      return '';
    }
  }
  const found = new Map<string, string>();
  for (const part of text.split('&')) {
    const [k, v = ''] = part.split('=');
    if (ALLOWED.includes(k) && SAFE.test(v) && !found.has(k)) found.set(k, v);
  }
  return [...found].map(([k, v]) => `${k}=${v}`).join('&');
}

export class InstallInvite {
  constructor(
    private readonly storage: SecureStorage,
    /** Asks the Play Store (Android only); fails where there is no Play Store. */
    private readonly read: () => Promise<string>,
    private readonly timeoutMs = 2500,
  ) {}

  /** The page a signed-out newcomer starts on, with their invitation; null when there is none. Never throws, never waits long. */
  async startPath(): Promise<string | null> {
    try {
      let query = await this.storage.get(KEY);
      if (query === DONE) return null;
      if (query === null) {
        const raw = await this.ask();
        if (raw === null) return null; // no answer now: asked again at the next start
        query = cleanReferrer(raw);
        await this.storage.set(KEY, query);
      }
      return query ? `/member/hello?${query}&via=play` : null;
    } catch {
      return null;
    }
  }

  /** Someone signed in on this phone: the invitation has done its work. */
  async finished(): Promise<void> {
    await this.storage.set(KEY, DONE).catch(() => {});
  }

  private ask(): Promise<string | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), this.timeoutMs);
      this.read().then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        () => {
          clearTimeout(timer);
          resolve(null);
        },
      );
    });
  }
}
