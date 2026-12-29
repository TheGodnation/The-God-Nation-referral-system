// Files being sent in a chat are kept on the phone until the message is really posted (the central admin, 16 December 2026): when the
// phone freezes or closes the app while a document is going up on a weak network (for example the person goes to WhatsApp), the
// message is still there when they come back and is sent again by itself, instead of disappearing. Kept in the browser's own database
// (IndexedDB), per member, in a database of its own; best effort: with no IndexedDB (or a private window that refuses it) everything
// works as before, the file just is not kept.
import type { UploadedAttachment } from './chatMedia';

/** A file as kept in the database: some browsers drop a File's name when they copy it, so the name and type are kept beside the bytes. */
interface KeptFile {
  name: string;
  type: string;
  blob: Blob;
}
interface KeptUpload extends Omit<PendingUpload, 'files'> {
  files: KeptFile[];
}

export interface PendingUpload {
  id: string;
  owner: string;
  /** The chat's upload address (it names the group or the conversation). */
  scope: string;
  createdAt: number;
  files: File[];
  caption?: string;
  replyToMessageId?: string;
  /** The message's own id: the same for every try, so it is never posted twice. */
  clientId?: string;
  /** Set once every file is up, so a new try only posts the message and never uploads again. */
  uploaded?: UploadedAttachment[];
}

const DB_NAME = 'godnation-pending-uploads';
const STORE = 'jobs';
/** Kept at most a week, then dropped. */
export const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (opening) return opening;
  const p = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((db) => {
    if (!db) opening = null;
    return db;
  });
  opening = p;
  return p;
}

function finished(tx: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });
}

export async function savePending(item: PendingUpload): Promise<boolean> {
  try {
    const db = await openDb();
    if (!db) return false;
    const tx = db.transaction(STORE, 'readwrite');
    const kept: KeptUpload = { ...item, files: item.files.map((f) => ({ name: f.name, type: f.type, blob: f })) };
    tx.objectStore(STORE).put(kept);
    return await finished(tx);
  } catch {
    return false;
  }
}

/** Notes that every file of this message is up. */
export async function markUploaded(id: string, uploaded: UploadedAttachment[]): Promise<void> {
  try {
    const db = await openDb();
    if (!db) return;
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const get = store.get(id);
    get.onsuccess = () => {
      const row = get.result as KeptUpload | undefined;
      if (row) store.put({ ...row, uploaded });
    };
    await finished(tx);
  } catch {
    /* not kept: the upload still goes on */
  }
}

export async function forgetPending(id: string): Promise<void> {
  try {
    const db = await openDb();
    if (!db) return;
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    await finished(tx);
  } catch {
    /* nothing to forget */
  }
}

/** This member's unsent messages of one chat, oldest first; those older than a week are dropped. */
export async function pendingFor(owner: string, scope: string, now = Date.now()): Promise<PendingUpload[]> {
  try {
    const db = await openDb();
    if (!db) return [];
    const rows = await new Promise<KeptUpload[]>((resolve) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as KeptUpload[]) ?? []);
      req.onerror = () => resolve([]);
    });
    for (const r of rows) if (now - r.createdAt > KEEP_MS) void forgetPending(r.id);
    return rows
      .filter((r) => r.owner === owner && r.scope === scope && now - r.createdAt <= KEEP_MS)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((r) => ({ ...r, files: r.files.map((f) => new File([f.blob], f.name, { type: f.type })) }));
  } catch {
    return [];
  }
}

/** Signing out: nothing waiting may ever be sent from the next person's account. */
export async function clearAllPending(): Promise<void> {
  try {
    const db = await openDb();
    if (!db) return;
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    await finished(tx);
  } catch {
    /* nothing was kept */
  }
}
