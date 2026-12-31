import type { AsrReply } from './asr.worker';

/** Longer recordings need more memory than a small phone has. */
export const ASR_MAX_MS = 15 * 60 * 1000;
export type AsrProgress = { step: 'download'; mb: number; total: number } | { step: 'listen'; percent: number };
export class AsrError extends Error {
  constructor(public reason: 'phone' | 'network' | 'silent' | 'failed' | 'long') {
    super(reason);
  }
}

/** True once the model files are on this phone (the first time, they are downloaded). */
export async function asrIsOnPhone(): Promise<boolean> {
  try {
    // (Also true when a download was started and stopped: the person said yes already.)
    return (await (await caches.open('god-nation-asr-v1')).keys()).length > 0;
  } catch {
    return false;
  }
}

/** The sound of a recording as TinyASR wants it: one channel, 16,000 samples a second. */
async function samples(sound: ArrayBuffer): Promise<Float32Array> {
  const Offline = window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Offline) throw new AsrError('phone');
  const decoded = await new Promise<AudioBuffer>((done, failed) => {
    const p = new Offline(1, 1, 16000).decodeAudioData(sound, done, failed);
    p?.catch?.(failed);
  }).catch(() => {
    throw new AsrError('failed');
  });
  if (decoded.duration * 1000 > ASR_MAX_MS) throw new AsrError('long');
  return decoded.getChannelData(0).slice();
}

export async function transcribeOnPhone(sound: Blob, onProgress: (p: AsrProgress) => void): Promise<{ text: string; lang: 'en' | 'fr' }> {
  if (typeof Worker === 'undefined') throw new AsrError('phone');
  const pcm = await samples(await sound.arrayBuffer());
  const worker = new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise((done, failed) => {
      worker.onmessage = (e: MessageEvent<AsrReply>) => {
        const m = e.data;
        if (m.type === 'download') onProgress({ step: 'download', mb: m.mb, total: m.total });
        else if (m.type === 'listen') onProgress({ step: 'listen', percent: m.percent });
        else if (m.type === 'done') done({ text: m.text, lang: m.lang });
        else failed(new AsrError(m.reason));
      };
      worker.onerror = () => failed(new AsrError('failed'));
      worker.postMessage({ pcm }, [pcm.buffer]);
    });
  } finally {
    // The memory is given back after each message: small phones need it.
    worker.terminate();
  }
}
