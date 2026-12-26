import { describe, expect, it } from 'vitest';
import { openLocked, type LockedDbHandle } from '../core/lockedDb';

// A stand-in for the phone: one file that remembers the key it was made with, and the secure storage.
function phone(opts: { cipher?: boolean; key?: string | null; fileKey?: string | null; storageFails?: boolean } = {}) {
  const s = { key: opts.key ?? null, fileKey: opts.fileKey ?? null, removed: 0, oldRemoved: 0, closed: 0, sql: [] as string[] };
  const deps = {
    readKey: () => { if (opts.storageFails) throw new Error('keystore'); return s.key; },
    writeKey: (k: string) => { if (opts.storageFails) throw new Error('keystore'); s.key = k; },
    randomBytes: () => new Uint8Array(32).fill(0xab),
    remove: () => { s.removed += 1; s.fileKey = null; },
    removeOld: () => { s.oldRemoved += 1; throw new Error('no such file'); },
    open: (): LockedDbHandle => {
      let given = '';
      return {
        execSync: (sql) => { s.sql.push(sql); const m = /PRAGMA key = "x'([0-9a-f]{64})'"/.exec(sql); if (m) given = m[1]; },
        getAllSync: <T,>(sql: string) => {
          if (sql === 'PRAGMA cipher_version') return (opts.cipher === false ? [] : [{ cipher_version: '4.6' }]) as T[];
          if (s.fileKey !== null && s.fileKey !== given) throw new Error('file is not a database');
          s.fileKey = given;
          return [{ n: 0 }] as T[];
        },
        closeSync: () => { s.closed += 1; },
      };
    },
  };
  return { s, deps };
}

describe('the locked file of saved chats', () => {
  it('makes a key at the first start, keeps it in the secure storage, and removes the old unlocked file', () => {
    const { s, deps } = phone();
    openLocked(deps);
    expect(s.key).toBe('ab'.repeat(32));
    expect(s.fileKey).toBe(s.key);
    expect(s.oldRemoved).toBe(1);
    expect(s.sql).toContain('PRAGMA secure_delete = ON');
    openLocked(deps);
    expect(s.fileKey).toBe('ab'.repeat(32));
  });

  it('starts again when the file cannot be read with the key', () => {
    const { s, deps } = phone({ key: 'cd'.repeat(32), fileKey: 'ef'.repeat(32) });
    openLocked(deps);
    expect(s.removed).toBe(1);
    expect(s.closed).toBe(1);
    expect(s.fileKey).toBe('cd'.repeat(32));
  });

  it('never opens an unlocked file: no lock in the build, or no secure storage, means no saved chats', () => {
    expect(() => openLocked(phone({ cipher: false }).deps)).toThrow(/cannot lock/);
    expect(() => openLocked(phone({ storageFails: true }).deps)).toThrow();
  });
});
