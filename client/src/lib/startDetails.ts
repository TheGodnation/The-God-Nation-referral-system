// What a newcomer already typed on the "Start here" page (/start), so the next pages do not ask again. Kept for this visit only, on
// this phone.
const KEY = 'godnation:start';
export interface StartDetails { name: string; whatsapp: string }

export function keepStartDetails(d: StartDetails): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* no storage: the next page simply asks */
  }
}
export function startDetails(): StartDetails {
  try {
    const d = JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Partial<StartDetails>;
    return { name: typeof d.name === 'string' ? d.name.slice(0, 100) : '', whatsapp: typeof d.whatsapp === 'string' && /^\+\d{8,15}$/.test(d.whatsapp) ? d.whatsapp : '' };
  } catch {
    return { name: '', whatsapp: '' };
  }
}
