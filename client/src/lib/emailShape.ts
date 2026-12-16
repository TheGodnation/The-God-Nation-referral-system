// The same rule as the server (server/src/lib/signupEmail.ts): joining needs no emailed code, so an address that is not written the
// way addresses are written is refused before anything is sent.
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
