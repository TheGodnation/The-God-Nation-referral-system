import { api, isServerReachable, SAVED_WAIT_DOWN_MS, SAVED_WAIT_MS } from './api';
import { isOfflineError } from './offlineStore';

// For pages that should still open without internet (the Leadership Academy
// and its books): the last answer from the server is kept on the phone and
// shown, marked as saved, when the server can't be reached.
// When a copy is kept, the network gets only a short wait (none when the phone has no network) before the copy is shown;
// the slow answer still refreshes the copy in the background.
export async function cachedGet<T>(path: string, cacheKey: string): Promise<{ data: T; fromCache: boolean }> {
  let kept: T | null = null;
  try {
    const raw = localStorage.getItem(cacheKey);
    kept = raw ? (JSON.parse(raw) as T) : null;
  } catch {
    kept = null;
  }
  const keep = (data: T) => {
    try {
      localStorage.setItem(cacheKey, JSON.stringify(data));
    } catch {
      // No room: it simply isn't kept.
    }
  };
  if (kept !== null) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { data: kept, fromCache: true };
    const network = api.getLive<T>(path).then((data) => {
      keep(data);
      return data;
    });
    network.catch(() => {});
    const wait = isServerReachable() ? SAVED_WAIT_MS : SAVED_WAIT_DOWN_MS;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const slow = new Promise<'slow'>((resolve) => {
      timer = setTimeout(() => resolve('slow'), wait);
    });
    try {
      const first = await Promise.race([network, slow]);
      if (first === 'slow') return { data: kept, fromCache: true };
      return { data: first as T, fromCache: false };
    } catch (err) {
      if (isOfflineError(err)) return { data: kept, fromCache: true };
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  try {
    const data = await api.getLive<T>(path);
    try {
      localStorage.setItem(cacheKey, JSON.stringify(data));
    } catch {
      // No room: it simply isn't kept.
    }
    return { data, fromCache: false };
  } catch (err) {
    if (isOfflineError(err)) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) return { data: JSON.parse(raw) as T, fromCache: true };
      } catch {
        // Fall through to the original error.
      }
    }
    throw err;
  }
}

/**
 * For the pages people open all the time (Chats, Learn): the phone's copy is handed over AT ONCE (`fresh` false), then the network's
 * answer when it comes (`fresh` true), so `show` may be called twice. Resolves true when the fresh answer came, false when there is
 * no internet and what is on the screen stays; throws when there is nothing to show or the server refused.
 * `again`: a later look while the page is already showing (the copy is not handed over a second time).
 */
export async function cachedFirst<T>(path: string, cacheKey: string, show: (data: T, fresh: boolean) => void, again = false): Promise<boolean> {
  let kept: T | null = null;
  if (!again) {
    try {
      const raw = localStorage.getItem(cacheKey);
      kept = raw ? (JSON.parse(raw) as T) : null;
    } catch {
      kept = null;
    }
    if (kept !== null) show(kept, false);
  }
  let data: T;
  try {
    data = await api.getLive<T>(path);
  } catch (err) {
    if ((kept !== null || again) && isOfflineError(err)) return false;
    throw err;
  }
  try {
    localStorage.setItem(cacheKey, JSON.stringify(data));
  } catch {
    // No room: it simply isn't kept.
  }
  show(data, true);
  return true;
}
