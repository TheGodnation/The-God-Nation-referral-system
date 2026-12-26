// Opens the phone's saved chats locked with a key (SQLCipher). The key is made on this phone, kept only in its secure storage, and never
// leaves it: the file alone is unreadable. The saved chats are a copy of what the server has, so when the key is lost or the file cannot
// be read, the file is thrown away and made again. If the phone cannot lock it, it is not opened at all (the website's chat is used).

export interface LockedDbHandle {
  execSync(sql: string): void;
  getAllSync<T>(sql: string): T[];
  closeSync(): void;
}

export interface LockedDbDeps<H extends LockedDbHandle> {
  readKey: () => string | null;
  writeKey: (key: string) => void;
  /** 32 fresh random bytes from the phone. */
  randomBytes: () => Uint8Array;
  open: () => H;
  /** Removes the locked file; quiet when there is none. */
  remove: () => void;
  /** Removes the file of earlier versions, which was not locked. */
  removeOld: () => void;
}

const KEY = /^[0-9a-f]{64}$/;
const quietly = (f: () => void) => {
  try {
    f();
  } catch {
    /* nothing to remove, or already closed */
  }
};

function unlock<H extends LockedDbHandle>(d: LockedDbDeps<H>, key: string): H {
  const db = d.open();
  try {
    db.execSync(`PRAGMA key = "x'${key}'"`);
    const version = db.getAllSync<{ cipher_version?: string }>('PRAGMA cipher_version')[0]?.cipher_version;
    if (!version) throw new Error('this build cannot lock the saved chats');
    db.getAllSync('SELECT count(*) AS n FROM sqlite_master'); // fails with the wrong key
    db.execSync('PRAGMA secure_delete = ON'); // what is deleted is overwritten, not only forgotten
    return db;
  } catch (e) {
    quietly(() => db.closeSync());
    throw e;
  }
}

export function openLocked<H extends LockedDbHandle>(d: LockedDbDeps<H>): H {
  quietly(d.removeOld);
  let key: string | null = null;
  quietly(() => {
    key = d.readKey();
  });
  if (key === null || !KEY.test(key)) {
    key = Array.from(d.randomBytes(), (b) => b.toString(16).padStart(2, '0')).join('');
    if (!KEY.test(key)) throw new Error('no key');
    quietly(d.remove);
    d.writeKey(key);
  }
  try {
    return unlock(d, key);
  } catch {
    quietly(d.remove);
    return unlock(d, key);
  }
}
