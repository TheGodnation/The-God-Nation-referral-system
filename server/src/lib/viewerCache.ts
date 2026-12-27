import { prisma } from './prisma';

// When a message is written in a full chat, every open phone asks for it, says it has read it, and the server asked the database the same
// questions about the same person each time: who are they, are they in this assembly, are they stopped from writing... The answers change
// rarely, so they are kept in memory for a moment and forgotten at once when anything they come from is written (every writer is covered:
// see the hook below). Only for READING: an act (writing, reacting, removing) always asks the database again.
//
// ROOM_SHARE=off (server setting) asks each time, as before. One server process: a change made by another one is seen within KEEP_MS.

const KEEP_MS = 30_000;
/** Who a phone or browser is signed in as: shorter, because a sign-in can be ended from elsewhere. */
const KEEP_SIGN_IN_MS = 10_000;
const MOST = 20_000;

type Kept = { until: number; value: Promise<unknown> };
const people = new Map<string, Kept>();
const signIns = new Map<string, Kept>();

function kept<T>(map: Map<string, Kept>, key: string, ms: number, read: () => Promise<T>): Promise<T> {
  if (process.env.ROOM_SHARE === 'off') return read();
  const now = Date.now();
  const known = map.get(key);
  if (known && known.until > now) return known.value as Promise<T>;
  if (map.size >= MOST) map.clear();
  const entry: Kept = { until: now + ms, value: read() };
  map.set(key, entry);
  // A failed reading is not kept.
  entry.value.catch(() => map.get(key) === entry && map.delete(key));
  return entry.value as Promise<T>;
}

/** Something about one person (the key says who, where and what). */
export const aboutPerson = <T>(key: string, read: () => Promise<T>) => kept(people, key, KEEP_MS, read);
/** The sign-in behind a token (its hash). */
export const aboutSignIn = <T>(tokenHash: string, read: () => Promise<T>) => kept(signIns, tokenHash, KEEP_SIGN_IN_MS, read);

export function forgetViewers(): void {
  people.clear();
  signIns.clear();
}

/** What the answers come from. A new kind of answer must have its models here. */
const PEOPLE = new Set(['User', 'RoleAssignment', 'CommunityMembership', 'MemberSanction', 'AssemblyAgreement', 'MemberAccount', 'Person', 'Community', 'Settings', 'MessageHiddenForPerson']);
const SIGN_INS = new Set(['MemberSession', 'MobileSession', 'MemberAccount', 'Person']);
const WRITES = new Set(['create', 'createMany', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany', 'executeRaw', 'queryRaw']);
/** Marks written all the time that change no answer. */
const IDLE = new Set(['lastSeenAt', 'lastActivityAt', 'lastUsedAt']);

prisma.$use(async (params, next) => {
  const model = params.model ?? '';
  const data = params.args?.data;
  const idle = params.action === 'update' && data && Object.keys(data).every((k) => IDLE.has(k));
  // A new sign-in, or a new person, changes nothing that is kept about the others.
  const fresh = params.action === 'create' && (model === 'MemberSession' || model === 'MobileSession');
  const matters = WRITES.has(params.action) && !idle && !fresh && (PEOPLE.has(model) || SIGN_INS.has(model));
  if (!matters) return next(params);
  const forget = () => {
    if (PEOPLE.has(model)) people.clear();
    if (SIGN_INS.has(model)) signIns.clear();
  };
  forget();
  try {
    return await next(params);
  } finally {
    // Again once it is written, and once more when a transaction around it will have ended: what was read meanwhile was the old state.
    forget();
    if (params.runInTransaction) setTimeout(forget, 1000).unref();
  }
});
