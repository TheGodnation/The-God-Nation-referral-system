// What the app tells the server when it stops with an error, and what it reads there about its own version. Pure logic.

export interface CrashReport { kind: 'app'; message: string; stack?: string; fatal: boolean; version: string; userAgent: string }

/** Nothing personal goes in a report: no e-mail addresses, numbers, addresses with their details, file paths or long codes. */
export function clean(text: string, max: number): string {
  return text
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/(?:https?|file|content):\/\/[^\s)]+/g, (u) => (/index\.android\.bundle|main\.jsbundle/.test(u) ? 'bundle' + (u.match(/:\d+:\d+$/)?.[0] ?? '') : '[link]'))
    .replace(/\+?\d[\d ().-]{7,}\d/g, '[number]')
    .replace(/[A-Za-z0-9_-]{30,}/g, '[code]')
    .slice(0, max);
}

export function crashReport(error: unknown, fatal: boolean, version: string, phone: string): CrashReport {
  const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unknown error');
  return { kind: 'app', message: clean(`${e.name}: ${e.message}`, 300), ...(e.stack ? { stack: clean(e.stack, 1500) } : {}), fatal, version: version.slice(0, 40), userAgent: phone.slice(0, 200) };
}

export type UpdateNeed = 'none' | 'offer' | 'must';

/** What to say to a phone with this version code, from the server's two numbers (0: nothing is asked). */
export function updateNeed(installed: number, answer: unknown): UpdateNeed {
  const a = (answer ?? {}) as { min?: unknown; latest?: unknown };
  if (!Number.isFinite(installed) || installed <= 0) return 'none';
  if (typeof a.min === 'number' && installed < a.min) return 'must';
  return typeof a.latest === 'number' && installed < a.latest ? 'offer' : 'none';
}
