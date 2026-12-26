import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';
import { ChatStore, type SqlDb } from './chatStore';
import { openLocked } from './lockedDb';

// The phone's real database file (expo-sqlite, locked with a key: see lockedDb.ts) behind the small SqlDb interface the chat store is
// tested with. The synchronous calls are fast for this size (a few hundred small rows) and keep the store simple and in order.

const FILE = 'godnation-chats.db';
const OLD_FILE = 'godnation-chat.db';
const KEY_NAME = 'gn.mobile.chatkey.v1';

export function openChatStore(onFilesGone: (uris: string[]) => void): ChatStore {
  const db = openLocked({
    readKey: () => SecureStore.getItem(KEY_NAME),
    writeKey: (key) => SecureStore.setItem(KEY_NAME, key, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
    randomBytes: () => getRandomBytes(32),
    open: () => SQLite.openDatabaseSync(FILE),
    remove: () => SQLite.deleteDatabaseSync(FILE),
    removeOld: () => SQLite.deleteDatabaseSync(OLD_FILE),
  });
  const adapter: SqlDb = {
    exec: (sql) => db.execSync(sql),
    run: (sql, params = []) => void db.runSync(sql, params),
    all: <T,>(sql: string, params: (string | number | null)[] = []) => db.getAllSync(sql, params) as T[],
  };
  return new ChatStore(adapter, onFilesGone);
}
