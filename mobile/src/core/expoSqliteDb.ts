import * as SQLite from 'expo-sqlite';
import { ChatStore, type SqlDb } from './chatStore';

// The phone's real database file (expo-sqlite) behind the small SqlDb interface the chat store is tested with.
// The synchronous calls are fast for this size (a few hundred small rows) and keep the store simple and in order.

export function openChatStore(): ChatStore {
  const db = SQLite.openDatabaseSync('godnation-chat.db');
  const adapter: SqlDb = {
    exec: (sql) => db.execSync(sql),
    run: (sql, params = []) => void db.runSync(sql, params),
    all: <T,>(sql: string, params: (string | number | null)[] = []) => db.getAllSync(sql, params) as T[],
  };
  return new ChatStore(adapter);
}
