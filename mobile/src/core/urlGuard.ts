// Which addresses may open inside the app's web view. Only secure pages of our own website; anything else goes out to the
// phone's browser or the matching app (WhatsApp, phone, e-mail...) and never loads inside the app.

export interface GuardConfig {
  allowedHosts: string[];
}

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** A page of our own website, over https. */
export function isOwnPage(url: string, cfg: GuardConfig): boolean {
  const u = parse(url);
  if (!u) return false;
  if (url === 'about:blank') return true;
  return u.protocol === 'https:' && cfg.allowedHosts.includes(u.hostname.toLowerCase()) && !u.username && !u.password;
}

const EXTERNAL_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'tel:', 'sms:', 'whatsapp:', 'geo:']);

/** An address the phone may open outside the app (its browser, dialler, mail, WhatsApp...). Anything else is dropped. */
export function isOpenableOutside(url: string): boolean {
  const u = parse(url);
  return Boolean(u && EXTERNAL_SCHEMES.has(u.protocol) && !u.username && !u.password);
}

export type Decision = 'load-in-app' | 'open-outside' | 'block';

/** What to do when the web view is about to load an address. */
export function decide(url: string, cfg: GuardConfig): Decision {
  if (isOwnPage(url, cfg)) return 'load-in-app';
  if (isOpenableOutside(url)) return 'open-outside';
  return 'block';
}

/** A page of the member app, as a path: used for where a tapped notification or the one-time sign-in lands. */
export function memberPath(to: unknown, cfg: GuardConfig, fallback = '/member/chats'): string {
  if (typeof to !== 'string' || to.length > 300) return fallback;
  let path = to;
  // A full address is accepted only when it is a page of our own website, and is reduced to its path.
  if (/^[a-z][a-z0-9+.-]*:/i.test(to)) {
    if (!isOwnPage(to, cfg)) return fallback;
    const u = parse(to)!;
    path = `${u.pathname}${u.search}`;
  }
  if (!/^\/member\/[A-Za-z0-9/_\-?=&.%]*$/.test(path) || path.includes('//') || path.includes('..')) return fallback;
  return path;
}

/**
 * A link of our own website tapped somewhere else (WhatsApp, an e-mail...) that the phone gave to the app: the page to show, as a path.
 * Any page a visitor may open is fine (a shared post, an invitation, a member page); the server's own addresses (/api/...) never are,
 * so that nobody can make the app sign in or act through a link.
 */
export function linkedPage(url: unknown, cfg: GuardConfig): string | null {
  if (typeof url !== 'string' || url.length > 2000 || !/^https:/i.test(url) || !isOwnPage(url, cfg)) return null;
  const u = parse(url)!;
  let plain: string;
  try {
    plain = decodeURIComponent(u.pathname).toLowerCase();
  } catch {
    return null;
  }
  if (plain.includes('//') || plain.includes('..') || plain.includes('\\') || /^\/api(\/|$)/.test(plain)) return null;
  return `${u.pathname}${u.search}${u.hash}`;
}
