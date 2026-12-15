import crypto from 'crypto';

// The private "guided" sign-up link (decided by the founder on 15 December 2026). People he guides one by one on WhatsApp open the
// "Start here" guide through a link that carries a key; a NEW account made with that key is signed in at once, with no emailed
// code. The public sign-up keeps the code. Keys are set on the server (GUIDED_JOIN_KEYS, comma-separated, so one can be replaced
// when a link has travelled too far); with none set, nobody skips the code.

const digest = (s: string) => crypto.createHash('sha256').update(s).digest();

export function guidedKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.GUIDED_JOIN_KEYS ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length >= 12);
}

/** Whether `key` is one of the current keys (compared without giving away how much of it matched). */
export function isGuidedKey(key: string | undefined | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!key) return false;
  const given = digest(key);
  let ok = false;
  for (const k of guidedKeys(env)) if (crypto.timingSafeEqual(given, digest(k))) ok = true;
  return ok;
}
