import { api, ApiError } from './api';

// A Home post (words, photos, a recording) is kept on the phone from the moment "Post" is tapped until the server has it: it goes at
// once when there is a network, and by itself later when there is none, even if the app was closed meanwhile. Each post carries an id
// made on the phone; the server saves a known id only once, so a lost answer can never make a post appear twice. The same store keeps
// the photos and the recording of a post that is still being written. Kept in the browser's own database, per member; erased at sign-out.

const DB_NAME = 'godnation-post-outbox';
const STORE = 'posts';
const CHANGED = 'post-outbox';
const MAX = 10;
const CALL_MS = 60_000;
const UPLOAD_MS = 5 * 60_000;

interface Ref {
  storageKey: string;
  mimeType: string;
  byteSize: number;
}
export interface PostPhoto {
  name: string;
  type: string;
  blob: Blob;
  /** Where it is, once it is up: a new try does not send it again. */
  ref?: Ref;
}
export interface PostVoice {
  blob: Blob;
  mime: string;
  durationMs: number;
  ref?: Ref;
}
export interface WaitingPost {
  id: string;
  ownerId: string;
  at: number;
  body: string;
  audience: 'EVERYONE' | 'FRIENDS';
  photos: PostPhoto[];
  voice?: PostVoice;
  /** Set when the server refused it: shown until the member tries again or deletes it. */
  refused?: string;
}

let opening: Promise<IDBDatabase | null> | null = null;
function openDb(): Promise<IDBDatabase | null> {
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => void req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((db) => {
    if (!db) opening = null;
    return db;
  });
  return opening;
}

/** Runs one change or reading; false/undefined when this phone cannot keep things. */
async function withStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<{ ok: boolean; value?: T }> {
  try {
    const db = await openDb();
    if (!db) return { ok: false };
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve({ ok: true, value: req.result });
      tx.onerror = tx.onabort = () => resolve({ ok: false });
    });
  } catch {
    return { ok: false };
  }
}
const changed = () => window.dispatchEvent(new Event(CHANGED));

const isDraft = (p: { id: string }) => p.id.startsWith('draft:');
const allPosts = async (): Promise<WaitingPost[]> => ((await withStore('readonly', (s) => s.getAll())).value as WaitingPost[] | undefined) ?? [];

/** This member's posts that the server does not have yet, newest first. */
export async function waitingPosts(ownerId: string): Promise<WaitingPost[]> {
  return (await allPosts()).filter((p) => p.ownerId === ownerId && !isDraft(p)).sort((a, b) => b.at - a.at);
}

/** Keeps a post to be sent. False when this phone cannot keep it (the caller then sends it itself). */
export async function keepPost(p: Omit<WaitingPost, 'at'>): Promise<boolean> {
  if ((await waitingPosts(p.ownerId)).length >= MAX) return false;
  const { ok } = await withStore('readwrite', (s) => s.put({ ...p, at: Date.now() }));
  if (ok) changed();
  return ok;
}
export async function dropPost(id: string): Promise<void> {
  await withStore('readwrite', (s) => s.delete(id));
  changed();
}
/** "Try again" on a refused post: everything is sent anew. */
export async function retryPost(id: string): Promise<void> {
  await patch(id, (p) => ({ ...p, refused: undefined, photos: p.photos.map((x) => ({ ...x, ref: undefined })), voice: p.voice && { ...p.voice, ref: undefined } }));
  changed();
}
/** Signing out: nothing may ever be sent from the next person's account. */
export async function clearPostOutbox(): Promise<void> {
  await withStore('readwrite', (s) => s.clear());
}
/** Changes a kept post, unless it was deleted meanwhile (then false: a deleted post never comes back). */
async function patch(id: string, change: (p: WaitingPost) => WaitingPost): Promise<boolean> {
  const p = (await withStore('readonly', (s) => s.get(id))).value as WaitingPost | undefined;
  return p ? (await withStore('readwrite', (s) => s.put(change(p)))).ok : false;
}

/** The photos and recording of the post being written (its words are in lib/drafts.ts). */
export async function keepPostDraft(ownerId: string, photos: PostPhoto[], voice?: PostVoice): Promise<void> {
  const id = `draft:${ownerId}`;
  if (photos.length === 0 && !voice) await withStore('readwrite', (s) => s.delete(id));
  else await withStore('readwrite', (s) => s.put({ id, ownerId, at: Date.now(), body: '', audience: 'EVERYONE', photos, voice } satisfies WaitingPost));
}
export async function postDraft(ownerId: string): Promise<{ photos: PostPhoto[]; voice?: PostVoice } | null> {
  return ((await withStore('readonly', (s) => s.get(`draft:${ownerId}`))).value as WaitingPost | undefined) ?? null;
}

/** Calls back whenever a post is added, starts going, is sent or dropped. Returns how to stop. */
export function onPostOutbox(cb: () => void): () => void {
  window.addEventListener(CHANGED, cb);
  return () => window.removeEventListener(CHANGED, cb);
}

let sendingId: string | null = null;
/** The post going up right now, if any. */
export const postBeingSent = () => sendingId;

const within = async <T>(ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    return await run(stop.signal);
  } finally {
    clearTimeout(timer);
  }
};

async function upload(path: string, blob: Blob, mimeType: string): Promise<Ref> {
  const auth = await within(CALL_MS, (signal) => api.post<{ storageKey: string; uploadUrl: string }>(path, { mimeType, byteSize: blob.size }, { signal }));
  const put = await within(UPLOAD_MS, (signal) => fetch(auth.uploadUrl, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: blob, signal }));
  if (!put.ok) throw new Error('upload failed');
  return { storageKey: auth.storageKey, mimeType, byteSize: blob.size };
}

async function sendOne(p: WaitingPost): Promise<void> {
  const photos: Ref[] = [];
  for (const [i, photo] of p.photos.entries()) {
    const ref = photo.ref ?? (await upload('/api/updates/photos/authorize', photo.blob, photo.type));
    if (!photo.ref) await patch(p.id, (x) => ({ ...x, photos: x.photos.map((y, n) => (n === i ? { ...y, ref } : y)) }));
    photos.push(ref);
  }
  let voice: (Ref & { durationMs: number }) | undefined;
  if (p.voice) {
    const ref = p.voice.ref ?? (await upload('/api/updates/voice/authorize', p.voice.blob, p.voice.mime));
    if (!p.voice.ref) await patch(p.id, (x) => ({ ...x, voice: x.voice && { ...x.voice, ref } }));
    voice = { ...ref, durationMs: Math.round(p.voice.durationMs) };
  }
  // Deleted by the member while its photos were going up: not posted.
  const still = await withStore('readonly', (s) => s.get(p.id));
  if (still.ok && !still.value) return;
  await within(CALL_MS, (signal) => api.post('/api/updates', { id: p.id, body: p.body, photos, audience: p.audience, ...(voice ? { voice } : {}) }, { signal }));
}

/** Sends what waits, oldest first. Stops when the network fails; what the server refuses stays, marked. */
export async function sendWaitingPosts(ownerId: string): Promise<number> {
  if (sendingId !== null) return 0;
  sendingId = '';
  let sent = 0;
  try {
    // Read again after each one: a post written while another was going up goes too.
    const tried = new Set<string>();
    for (;;) {
      const p = (await waitingPosts(ownerId)).reverse().find((x) => !x.refused && !tried.has(x.id));
      if (!p) break;
      tried.add(p.id);
      sendingId = p.id;
      changed();
      try {
        await sendOne(p);
        await withStore('readwrite', (s) => s.delete(p.id));
        sent += 1;
      } catch (err) {
        // The network, or a server that is resting or asks to slow down: tried again later.
        if (!(err instanceof ApiError) || err.status >= 500 || err.status === 429 || err.status === 401) break;
        await patch(p.id, (x) => ({ ...x, refused: err.message }));
      }
    }
  } finally {
    sendingId = null;
    changed();
  }
  return sent;
}
