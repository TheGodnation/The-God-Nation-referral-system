import { api, ApiError, NetworkError } from './api';

// Comments written without internet: they wait on the phone and go by themselves when the network is back. Each carries an id made on the
// phone; the server keeps a comment with a known id only once, so a lost answer can never make it appear twice. Text only (a voice
// comment is uploaded at once). Erased at sign-out, like the unsent messages of the chats.

const KEY = 'comment-outbox:v1';
const MAX = 50;
const CHANGED = 'comment-outbox';

export interface WaitingComment {
  id: string;
  ownerId: string;
  /** Where it is posted (the address names the post). */
  url: string;
  body: string;
  parentCommentId?: string;
  at: number;
  /** Set when the server refused it (the post was removed, for example): shown until the member deletes it. */
  refused?: string;
}

function readAll(): WaitingComment[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((c) => c && typeof c.id === 'string' && typeof c.url === 'string' && typeof c.body === 'string') : [];
  } catch {
    return [];
  }
}
function writeAll(list: WaitingComment[]): boolean {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list));
    else localStorage.removeItem(KEY);
    window.dispatchEvent(new Event(CHANGED));
    return true;
  } catch {
    return false;
  }
}

export function newCommentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Keeps a comment for later. False when this phone cannot keep it (the caller then says it was not sent). */
export function keepComment(c: Omit<WaitingComment, 'at'>): boolean {
  const all = readAll().filter((x) => x.id !== c.id);
  return all.length < MAX && writeAll([...all, { ...c, at: Date.now() }]);
}
export const waitingFor = (ownerId: string | undefined, url: string): WaitingComment[] => readAll().filter((c) => c.ownerId === ownerId && c.url === url);
export const dropComment = (id: string): void => void writeAll(readAll().filter((c) => c.id !== id));
export const clearCommentOutbox = (): void => void writeAll([]);

/** Calls back whenever something is added, sent or dropped. Returns how to stop. */
export function onCommentOutbox(cb: () => void): () => void {
  window.addEventListener(CHANGED, cb);
  return () => window.removeEventListener(CHANGED, cb);
}

let sending = false;
/** Sends what waits, in order. Stops at the first network failure; what the server refuses stays, marked. */
export async function sendWaitingComments(ownerId: string): Promise<number> {
  if (sending) return 0;
  sending = true;
  let sent = 0;
  try {
    for (const c of readAll().filter((x) => x.ownerId === ownerId && !x.refused)) {
      try {
        await api.post(c.url, { id: c.id, body: c.body, ...(c.parentCommentId ? { parentCommentId: c.parentCommentId } : {}) });
        dropComment(c.id);
        sent += 1;
      } catch (err) {
        // The network, or a server that is resting or asks to slow down: tried again later.
        if (err instanceof NetworkError || !(err instanceof ApiError) || err.status >= 500 || err.status === 429 || err.status === 401) break;
        writeAll(readAll().map((x) => (x.id === c.id ? { ...x, refused: err.message } : x)));
      }
    }
  } finally {
    sending = false;
  }
  return sent;
}
