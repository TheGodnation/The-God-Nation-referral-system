// The phone's own copy of the assembly chats: the last messages of each chat (so a chat opens at once, with no internet) and the
// outbox of messages written but not yet accepted by the server. Pure logic over a tiny SQL interface, so it is tested here on a
// computer and uses expo-sqlite on the phone. A message from the server is kept exactly as the server sent it (one JSON text), so
// the phone never drifts from the server's rules; only its id, time and sender are columns, to sort and to find it.

export interface SqlDb {
  exec(sql: string): void;
  run(sql: string, params?: (string | number | null)[]): void;
  all<T = Record<string, unknown>>(sql: string, params?: (string | number | null)[]): T[];
}

/** One message as the server sends it in the chat list (only the fields the store itself needs are named). */
export interface ServerMessage { id: string; createdAt: string; senderPersonId?: string | null; [key: string]: unknown }

/** A voice message, photo, video or document waiting to be sent: the file on the phone, and (once it was uploaded) the storage key the server gave. */
export interface OutboxMedia {
  kind: 'voice' | 'photo' | 'video' | 'file';
  uri: string;
  mimeType: string;
  name: string;
  size: number;
  durationMs: number | null;
  storageKey: string | null;
}

export interface OutboxItem {
  clientId: string;
  communityId: string;
  body: string;
  replyToMessageId: string | null;
  createdAt: number;
  attempts: number;
  state: 'waiting' | 'failed';
  lastError: string | null;
  media: OutboxMedia | null;
}

/** How many messages of one chat the phone keeps (the newest). */
export const KEEP_PER_CHAT = 200;
/** After this many refused/failed tries a message stays in the outbox as "failed" until the member taps to retry or deletes it. */
export const MAX_ATTEMPTS = 6;

const SCHEMA_VERSION = 2;

export class ChatStore {
  constructor(
    private readonly db: SqlDb,
    /** Told which files on the phone (recordings, photo copies) are no longer needed. */
    private readonly onFilesGone: (uris: string[]) => void = () => {},
  ) {
    this.migrate();
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const row = this.db.all<{ value: string }>("SELECT value FROM meta WHERE key = 'schema'")[0];
    const have = row ? Number(row.value) : 0;
    if (have < 1) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY,
          community_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS messages_by_chat ON messages (community_id, created_at, id);
        CREATE TABLE IF NOT EXISTS outbox (
          client_id TEXT PRIMARY KEY,
          community_id TEXT NOT NULL,
          body TEXT NOT NULL,
          reply_to TEXT,
          created_at INTEGER NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          state TEXT NOT NULL DEFAULT 'waiting',
          last_error TEXT
        );
      `);
    }
    if (have < 2) {
      // Voice messages and photos: the file waiting on the phone, and the storage key once it was uploaded.
      for (const col of ['media_kind TEXT', 'media_uri TEXT', 'media_mime TEXT', 'media_name TEXT', 'media_size INTEGER', 'media_duration INTEGER', 'media_key TEXT']) {
        try {
          this.db.exec(`ALTER TABLE outbox ADD COLUMN ${col}`);
        } catch {
          /* the column is already there */
        }
      }
    }
    this.db.run("INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(SCHEMA_VERSION)]);
  }

  // ----- messages -----

  /** Keeps (or refreshes) messages the server sent for one chat, then trims the chat to the newest KEEP_PER_CHAT. */
  saveMessages(communityId: string, items: ServerMessage[]): void {
    for (const m of items) {
      const at = Date.parse(m.createdAt);
      if (!m.id || Number.isNaN(at)) continue;
      this.db.run(
        'INSERT INTO messages (id, community_id, created_at, json) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, created_at = excluded.created_at',
        [m.id, communityId, at, JSON.stringify(m)],
      );
    }
    this.db.run(
      `DELETE FROM messages WHERE community_id = ? AND id NOT IN (
         SELECT id FROM messages WHERE community_id = ? ORDER BY created_at DESC, id DESC LIMIT ?)`,
      [communityId, communityId, KEEP_PER_CHAT],
    );
  }

  /** The latest page takes the place of what was kept (too much came in between): what is kept never has a hole in it. */
  replaceMessages(communityId: string, items: ServerMessage[]): void {
    this.db.run('DELETE FROM messages WHERE community_id = ?', [communityId]);
    this.saveMessages(communityId, items);
  }

  /** The kept messages of a chat, oldest first. */
  messages(communityId: string, limit = 60): ServerMessage[] {
    const rows = this.db.all<{ json: string }>(
      'SELECT json FROM (SELECT json, created_at, id FROM messages WHERE community_id = ? ORDER BY created_at DESC, id DESC LIMIT ?) ORDER BY created_at ASC, id ASC',
      [communityId, limit],
    );
    const out: ServerMessage[] = [];
    for (const r of rows) {
      try {
        out.push(JSON.parse(r.json));
      } catch {
        /* a damaged row is skipped; the next refresh from the server replaces it */
      }
    }
    return out;
  }

  /** The id of the newest kept message (what to ask the server "everything after"), or null. */
  newestId(communityId: string): string | null {
    return this.db.all<{ id: string }>('SELECT id FROM messages WHERE community_id = ? ORDER BY created_at DESC, id DESC LIMIT 1', [communityId])[0]?.id ?? null;
  }

  /** Changes one kept message (ticks, reactions, edit, removal) without touching the others; does nothing when it is not kept. */
  patchMessage(id: string, change: (m: ServerMessage) => ServerMessage): void {
    const row = this.db.all<{ json: string }>('SELECT json FROM messages WHERE id = ?', [id])[0];
    if (!row) return;
    try {
      this.db.run('UPDATE messages SET json = ? WHERE id = ?', [JSON.stringify(change(JSON.parse(row.json))), id]);
    } catch {
      /* a damaged row is replaced at the next refresh */
    }
  }

  /** Small things worth keeping between visits (for example a chat's name, to show before the network answers). */
  setMeta(key: string, value: string): void {
    this.db.run("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [`m:${key}`, value]);
  }

  getMeta(key: string): string | null {
    return this.db.all<{ value: string }>('SELECT value FROM meta WHERE key = ?', [`m:${key}`])[0]?.value ?? null;
  }

  removeMessage(id: string): void {
    this.db.run('DELETE FROM messages WHERE id = ?', [id]);
  }

  // ----- outbox -----

  /** Writes a message into the outbox (shown at once as "waiting"); the same clientId twice keeps one. */
  enqueue(communityId: string, body: string, replyToMessageId: string | null, clientId: string, now = Date.now()): void {
    this.db.run(
      'INSERT INTO outbox (client_id, community_id, body, reply_to, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(client_id) DO NOTHING',
      [clientId, communityId, body, replyToMessageId, now],
    );
  }

  /** Writes a voice message or photo (with an optional caption) into the outbox; the same clientId twice keeps one. */
  enqueueMedia(communityId: string, caption: string, media: Omit<OutboxMedia, 'storageKey'>, replyToMessageId: string | null, clientId: string, now = Date.now()): void {
    this.db.run(
      `INSERT INTO outbox (client_id, community_id, body, reply_to, created_at, media_kind, media_uri, media_mime, media_name, media_size, media_duration)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(client_id) DO NOTHING`,
      [clientId, communityId, caption, replyToMessageId, now, media.kind, media.uri, media.mimeType, media.name, media.size, media.durationMs],
    );
  }

  /** The file was uploaded: remember its storage key, so a failed send of the message does not upload it again. */
  setMediaKey(clientId: string, storageKey: string | null): void {
    this.db.run('UPDATE outbox SET media_key = ? WHERE client_id = ?', [storageKey, clientId]);
  }

  outbox(communityId?: string): OutboxItem[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT client_id, community_id, body, reply_to, created_at, attempts, state, last_error,
              media_kind, media_uri, media_mime, media_name, media_size, media_duration, media_key FROM outbox
       ${communityId ? 'WHERE community_id = ?' : ''} ORDER BY created_at ASC, client_id ASC`,
      communityId ? [communityId] : [],
    );
    return rows.map((r) => ({
      clientId: String(r.client_id),
      communityId: String(r.community_id),
      body: String(r.body),
      replyToMessageId: (r.reply_to as string | null) ?? null,
      createdAt: Number(r.created_at),
      attempts: Number(r.attempts),
      state: r.state === 'failed' ? 'failed' : 'waiting',
      lastError: (r.last_error as string | null) ?? null,
      media:
        r.media_kind === 'voice' || r.media_kind === 'photo' || r.media_kind === 'video' || r.media_kind === 'file'
          ? {
              kind: r.media_kind,
              uri: String(r.media_uri),
              mimeType: String(r.media_mime),
              name: String(r.media_name),
              size: Number(r.media_size ?? 0),
              durationMs: r.media_duration === null || r.media_duration === undefined ? null : Number(r.media_duration),
              storageKey: (r.media_key as string | null) ?? null,
            }
          : null,
    }));
  }

  /** The server accepted it: it leaves the outbox and the server's copy is kept. */
  markSent(clientId: string, communityId: string, serverMessage?: ServerMessage): void {
    this.drop(clientId);
    if (serverMessage) this.saveMessages(communityId, [serverMessage]);
  }

  /** A try did not go through. `permanent` (the server said no: not allowed, too long) stops at once; a network failure is retried. */
  markAttempt(clientId: string, error: string, permanent: boolean): void {
    this.db.run(
      `UPDATE outbox SET attempts = attempts + 1, last_error = ?,
         state = CASE WHEN ? = 1 OR attempts + 1 >= ? THEN 'failed' ELSE 'waiting' END
       WHERE client_id = ?`,
      [error, permanent ? 1 : 0, MAX_ATTEMPTS, clientId],
    );
  }

  /** The member tapped "Try again" on a failed message. */
  retry(clientId: string): void {
    this.db.run("UPDATE outbox SET state = 'waiting', attempts = 0, last_error = NULL WHERE client_id = ?", [clientId]);
  }

  /** The member deleted a message that never left the phone. */
  discard(clientId: string): void {
    this.drop(clientId);
  }

  private drop(clientId: string): void {
    const files = this.db.all<{ media_uri: string }>('SELECT media_uri FROM outbox WHERE client_id = ? AND media_uri IS NOT NULL', [clientId]).map((r) => r.media_uri);
    this.db.run('DELETE FROM outbox WHERE client_id = ?', [clientId]);
    if (files.length) this.onFilesGone(files);
  }

  /** Signing out wipes everything this phone kept (the next member must never see it). */
  wipe(): void {
    const files = this.db.all<{ media_uri: string }>('SELECT media_uri FROM outbox WHERE media_uri IS NOT NULL').map((r) => r.media_uri);
    // The names of chats and people are kept in meta ("m:..."): of those only the app's language stays.
    this.db.exec("DELETE FROM messages; DELETE FROM outbox; DELETE FROM meta WHERE key LIKE 'm:%' AND key <> 'm:lang';");
    if (files.length) this.onFilesGone(files);
  }
}

/** A fresh id for a message made on this phone: 8–64 letters, digits, "_" or "-" (what the server accepts), unique enough per phone. */
export function newClientId(now = Date.now(), rand: () => number = Math.random): string {
  const r = Array.from({ length: 10 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(rand() * 36)]).join('');
  return `p${now.toString(36)}${r}`;
}
