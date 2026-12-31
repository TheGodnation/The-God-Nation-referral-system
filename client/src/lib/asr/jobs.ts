import { AsrError, transcribeOnPhone, type AsrLang, type AsrProgress } from './transcribeOnPhone';

// The messages being written down. They are kept outside the screen: leaving the chat and coming back shows the same work going
// on, instead of starting it a second time, and one message is done at a time.
export type AsrJob = { progress: AsrProgress | 'start' | null; error: AsrError['reason'] | null; text: string | null };
const IDLE: AsrJob = { progress: null, error: null, text: null };
const jobs = new Map<string, AsrJob>();
const watchers = new Set<() => void>();
let line: Promise<unknown> = Promise.resolve();

export const jobOf = (key: string): AsrJob => jobs.get(key) ?? IDLE;
export const watchJobs = (f: () => void) => {
  watchers.add(f);
  return () => void watchers.delete(f);
};
const set = (key: string, job: AsrJob) => {
  jobs.set(key, job);
  for (const f of watchers) f();
};

/** For the tests. */
export const forgetJobs = () => {
  jobs.clear();
  line = Promise.resolve();
};

export function startJob(key: string, lang: AsrLang, sound: () => Promise<Blob>): Promise<void> {
  if (jobOf(key).progress !== null) return Promise.resolve();
  set(key, { progress: 'start', error: null, text: null });
  const run = line.then(async () => {
    // The screen is kept on while it works, where the phone allows it.
    const lock = await (navigator as { wakeLock?: { request: (k: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').catch(() => null);
    void navigator.storage?.persist?.().catch(() => {});
    try {
      const text = await transcribeOnPhone(await sound(), lang, (progress) => set(key, { progress, error: null, text: null }));
      try {
        localStorage.setItem(key, text);
        localStorage.setItem(`${key}:lang`, lang);
      } catch {
        /* shown anyway */
      }
      set(key, { progress: null, error: null, text });
    } catch (e) {
      set(key, { progress: null, error: e instanceof AsrError ? e.reason : 'network', text: null });
    } finally {
      void lock?.release().catch(() => {});
    }
  });
  line = run;
  return run;
}
