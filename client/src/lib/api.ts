import { readCookie } from './cookies';
import { isKeepable, keepRead, readCacheOwner, savedRead } from './readCache';
import i18n from '../i18n';

// In dev, Vite proxies /api to the server. In production, both are served
// from the same origin (or CLIENT set to talk to the API's own origin).
const API_BASE = '';

export class ApiError extends Error {
  status: number;
  // Machine-readable error identifier (when the server sends one) so the
  // client can render its own localized message instead of the server's
  // English-only `error` text — the server doesn't know the visitor's
  // chosen UI language.
  code?: string;
  // Present on some validation errors (e.g. the member sign-up/complete
  // -profile endpoints) to name which field was invalid.
  field?: string | null;
  constructor(status: number, message: string, code?: string, field?: string | null) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

/** The person stopped a request on purpose (for example, deleted a message that was still waiting to be sent). */
export class RequestCancelled extends Error {
  constructor() {
    super('Request cancelled');
    this.name = 'RequestCancelled';
  }
}

/** The request never reached the server (no network, or it dropped). */
export class NetworkError extends Error {
  constructor() {
    super('Network unavailable');
    this.name = 'NetworkError';
  }
}

// Tells the app whether the server can be reached, so it can show a small
// "Connecting…" bar on weak networks (see ConnectionBar).
let lastReachable = true;
function reportReachable(ok: boolean) {
  if (ok === lastReachable) return;
  lastReachable = ok;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('api-reachable', { detail: ok }));
}

export function isServerReachable() {
  return lastReachable;
}

let lastRequestAt = 0;
/** When the app last talked to the server (ms). */
export function lastServerContact() {
  return lastRequestAt;
}

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

// A phone can show "connected" while nothing really comes through (weak data, a Wi-Fi without
// internet). A read that gets no answer in this time counts as "no internet", so the pages that keep
// a saved copy (books, chats, the School) show it instead of waiting for ever.
export const GET_TIMEOUT_MS = 25000;

// Offline first (WhatsApp style): when this screen was read before, its saved copy is shown if the network does not answer
// quickly — at once when the phone says it has no network, after SAVED_WAIT_MS on a weak network (SAVED_WAIT_DOWN_MS when the
// server could not be reached a moment ago). The slow answer still comes in the background and refreshes the saved copy.
export const SAVED_WAIT_MS = 6000;
export const SAVED_WAIT_DOWN_MS = 2500;

const isEmptyObject = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0;

const phoneOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

type RequestOptions = {
  keepalive?: boolean;
  noSaved?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Set by request() itself: the second try after the security cookie was missing. */
  csrfRetried?: boolean;
  /** Shows the phone's saved copy after this short time instead of SAVED_WAIT_MS (with `onFresh`, for pages people open all the time). */
  savedWaitMs?: number;
  /** Called with the network's answer when the saved copy had to be shown first. */
  onFresh?: (data: unknown) => void;
};
/** For the pages people open all the time: what is on the phone shows at once, the fresh answer replaces it when it comes. */
export const SAVED_FIRST_MS = 300;

async function request<T>(method: string, path: string, body?: unknown, options?: RequestOptions): Promise<T> {
  const headers: Record<string, string> = {};
  let payload: string | undefined;

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  // The language the app is shown in right now, so posts and messages come
  // back translated into it (see server lib/appLanguage.ts).
  headers['X-App-Language'] = i18n.language?.startsWith('fr') ? 'fr' : 'en';

  if (MUTATING.has(method)) {
    const csrf = readCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }

  // A reading kept from an earlier visit: the phone's copy, used when the network is absent or slow (see above).
  const useSaved = method === 'GET' && !options?.noSaved && readCacheOwner() !== null && isKeepable(path);
  let saved = useSaved ? await savedRead<T>(path, appLanguage()) : null;
  // An empty copy kept by an earlier version (an answer cut off on the way) is no copy: pages crashed reading it.
  if (isEmptyObject(saved)) saved = null;
  if (saved !== null && phoneOffline()) {
    reportReachable(false);
    announceSaved(path);
    return saved;
  }

  const network = (async (): Promise<T> => {
    // No network at all on this phone: nothing to wait for.
    if (phoneOffline()) {
      reportReachable(false);
      throw new NetworkError();
    }
    // Readings always have a time limit; a sending only when it asks for one (it must be safe to send twice).
    const controller = (method === 'GET' || options?.timeoutMs) && typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (controller) options?.signal?.addEventListener('abort', () => controller.abort(), { once: true });
    const timer = controller ? setTimeout(() => controller.abort(), options?.timeoutMs ?? GET_TIMEOUT_MS) : null;
    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method,
        headers,
        body: payload,
        credentials: 'include',
        // keepalive: still sent if the page is closing (e.g. the reader's bookmark).
        ...(options?.keepalive ? { keepalive: true } : {}),
        ...(controller ? { signal: controller.signal } : options?.signal ? { signal: options.signal } : {}),
      });
    } catch {
      if (timer) clearTimeout(timer);
      // Stopped by the person on purpose: not a network problem, and nothing to retry.
      if (options?.signal?.aborted) throw new RequestCancelled();
      reportReachable(false);
      throw new NetworkError();
    }
    reportReachable(true);
    lastRequestAt = Date.now();

    const contentType = res.headers.get('content-type') || '';
    let cutOff = false;
    const data = contentType.includes('application/json')
      ? await res.json().catch(() => {
          cutOff = true;
          return {};
        })
      : undefined;
    if (timer) clearTimeout(timer);
    // A reading whose answer was cut off on the way (weak network) is no answer at all: never handed on, or kept, as an empty one.
    if (cutOff && res.ok && method === 'GET') {
      if (options?.signal?.aborted) throw new RequestCancelled();
      throw new NetworkError();
    }

    // The security cookie had gone (the phone had closed the app): the refusal brought a new one, so the same request is sent once more.
    if (res.status === 403 && !options?.csrfRetried && /csrf/i.test(String((data as { error?: string } | undefined)?.error ?? ''))) {
      return request<T>(method, path, body, { ...options, csrfRetried: true });
    }

    if (!res.ok) {
      const message = (data && (data as any).error) || `Request failed (${res.status})`;
      const code = data && (data as any).code;
      const field = data && (data as any).field;
      throw new ApiError(res.status, message, code, field);
    }

    // Keep the answer (a reading only) so this screen can open without internet next time.
    if (method === 'GET' && data !== undefined && !options?.noSaved && readCacheOwner()) {
      void keepRead(path, appLanguage(), data);
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('api-fresh', { detail: path }));
    }
    return data as T;
  })();

  if (saved !== null) {
    // Whichever comes first: the network's answer, or (after a short wait) the saved copy.
    const wait = options?.savedWaitMs ?? (isServerReachable() ? SAVED_WAIT_MS : SAVED_WAIT_DOWN_MS);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const slow = new Promise<'slow'>((resolve) => {
      timer = setTimeout(() => resolve('slow'), wait);
    });
    try {
      const first = await Promise.race([network, slow]);
      if (first === 'slow') {
        network.then((fresh) => options?.onFresh?.(fresh)).catch(() => {});
        // With a fresh answer still on its way this is not "showing old data": nothing to announce yet.
        if (!options?.onFresh) announceSaved(path);
        return saved;
      }
      return first as T;
    } catch (err) {
      // No internet, or the server not answering properly (502-504): the saved copy rather than an error.
      if (err instanceof NetworkError || (err instanceof ApiError && err.status >= 502 && err.status <= 504)) {
        announceSaved(path);
        return saved;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return network;
}

function announceSaved(path: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('api-served-saved', { detail: path }));
}

/** Reads what the phone has first (after a blink), then hands over the fresh answer: `show` may be called twice. */
export async function getSavedFirst<T>(path: string, show: (data: T) => void): Promise<void> {
  show(await request<T>('GET', path, undefined, { savedWaitMs: SAVED_FIRST_MS, onFresh: (d) => show(d as T) }));
}

const appLanguage = () => (i18n.language?.startsWith('fr') ? 'fr' : 'en');

export const api = {
  get: <T>(path: string, options?: Pick<RequestOptions, 'timeoutMs' | 'savedWaitMs' | 'onFresh'>) => request<T>('GET', path, undefined, options),
  // A reading that must fail when there is no internet (the caller keeps and shows its own saved copy, with a note).
  getLive: <T>(path: string, options?: { timeoutMs?: number }) => request<T>('GET', path, undefined, { noSaved: true, ...options }),
  post: <T>(path: string, body?: unknown, options?: { signal?: AbortSignal; timeoutMs?: number }) => request<T>('POST', path, body ?? {}, options),
  put: <T>(path: string, body?: unknown, options?: { keepalive?: boolean }) => request<T>('PUT', path, body ?? {}, options),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
  delete: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
};

/** Ensures the CSRF cookie exists by pinging a cheap GET endpoint. */
export async function ensureCsrfReady() {
  if (!readCookie('csrf_token')) {
    await api.get('/api/auth/me').catch(() => {});
  }
}
