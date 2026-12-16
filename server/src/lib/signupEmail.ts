// Joining without an emailed code (the central admin, 16 December 2026: the community is still small and closed, leaders follow every
// new person, and he can remove anyone who is not genuine). With no code to prove the address, a badly written address is refused
// outright: one @, a name before it, a real ending (.com, .fr…) after it, no spaces, no doubled or leading/trailing dots.
const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL = /^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$/;

export function emailIsWellFormed(email: string): boolean {
  if (email.length > 254 || email !== email.trim()) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || !LOCAL.test(local)) return false;
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => l.length > 0 && l.length <= 63 && LABEL.test(l))) return false;
  return /^[A-Za-z]{2,24}$/.test(labels[labels.length - 1]);
}

/** Joining without the emailed code is on unless SIGNUP_CODE_REQUIRED=1 is set on the server (the way back to the code). */
export function codeFreeJoinOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SIGNUP_CODE_REQUIRED !== '1';
}
