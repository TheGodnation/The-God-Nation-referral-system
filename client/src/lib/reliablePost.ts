import { api, ApiError, NetworkError } from './api';

// Posting a message whose files are already up. On a weak network the request or its answer gets lost: it is tried again by itself.
// Only for a message that carries its own id (clientId): the server then keeps one copy however often it arrives.

const WAIT_MS = 30_000;
const RETRY_WAITS_MS = [2000, 6000];

const worthAgain = (e: unknown) => e instanceof NetworkError || (e instanceof ApiError && (e.status === 408 || e.status === 429 || (e.status >= 500 && e.status !== 503)));

export async function postReliably(path: string, message: { clientId?: string }, waits: number[] = RETRY_WAITS_MS): Promise<void> {
  for (let i = 0; ; i += 1) {
    try {
      await api.post(path, message, { timeoutMs: WAIT_MS });
      return;
    } catch (e) {
      if (!message.clientId || !worthAgain(e) || i >= waits.length) throw e;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}
