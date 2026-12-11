// Joins the voices of a time of praying together into one recording, on the leader's phone (nothing to install on the server).
// Each voice is placed at the moment its person joined, the voices are added together gently (so many voices never become too loud),
// and the result is a plain sound file (mono, 16 kHz: clear for voices, about 2 MB a minute). Right after, the leader's phone also
// makes a compact version (about 12 times smaller) that a phone on a slow line plays at once (compactSound).
import { pickRecorderMime } from './chatMedia';

const RATE = 16_000;

export interface VoiceToMix {
  url: string;
  offsetMs: number;
}

type Ctx = typeof OfflineAudioContext;

function offlineCtx(): Ctx | null {
  const w = window as unknown as { OfflineAudioContext?: Ctx; webkitOfflineAudioContext?: Ctx };
  return w.OfflineAudioContext ?? w.webkitOfflineAudioContext ?? null;
}

export function canMix(): boolean {
  return typeof window !== 'undefined' && offlineCtx() !== null;
}

/** The voices joined into one recording; null when none could be read. */
export async function mixVoices(voices: VoiceToMix[], maxMs: number): Promise<{ blob: Blob; durationMs: number; voices: number; buffer: AudioBuffer } | null> {
  const Offline = offlineCtx();
  if (!Offline || voices.length === 0) return null;
  // Each voice is read first (a voice that cannot be read is left out, the others still go).
  const decoder = new Offline(1, RATE, RATE);
  const decoded: { buffer: AudioBuffer; offsetMs: number }[] = [];
  for (const v of voices) {
    try {
      const res = await fetch(v.url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) continue;
      const data = await res.arrayBuffer();
      const buffer = await decoder.decodeAudioData(data);
      decoded.push({ buffer, offsetMs: v.offsetMs });
    } catch {
      /* left out */
    }
  }
  if (decoded.length === 0) return null;
  // Placed from the first voice, not from the moment the prayer was started: nobody waits for the people who were only joining.
  const firstMs = Math.min(...decoded.map((d) => d.offsetMs));
  for (const d of decoded) d.offsetMs -= firstMs;
  const lengthMs = Math.min(maxMs, Math.max(...decoded.map((d) => d.offsetMs + d.buffer.duration * 1000)));
  const ctx = new Offline(1, Math.max(1, Math.ceil((lengthMs / 1000) * RATE)), RATE);
  // Many voices together: each a little softer, then a compressor so the whole stays even and never crackles.
  const level = Math.min(1, 1.6 / Math.sqrt(decoded.length));
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.ratio.value = 6;
  compressor.connect(ctx.destination);
  for (const d of decoded) {
    const src = ctx.createBufferSource();
    src.buffer = d.buffer;
    const gain = ctx.createGain();
    gain.gain.value = level;
    src.connect(gain).connect(compressor);
    src.start(d.offsetMs / 1000);
  }
  const out = await ctx.startRendering();
  return { blob: toWav(out), durationMs: Math.round(out.duration * 1000), voices: decoded.length, buffer: out };
}

/** A plain 16-bit mono sound file. */
export function toWav(buffer: AudioBuffer): Blob {
  const samples = buffer.getChannelData(0);
  const bytes = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(bytes);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([bytes], { type: 'audio/wav' });
}

/**
 * The joined prayer as a compact sound (about 24 kbit/s: a 2-minute prayer is about 350 KB instead of 3.8 MB). It is made by
 * playing the joined sound into a recorder on this phone, so it takes as long as the prayer lasts; null when this phone cannot
 * (the plain sound file is then all there is).
 */
export async function compactSound(buffer: AudioBuffer, onDone?: () => void): Promise<{ blob: Blob; mime: string; durationMs: number } | null> {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctx = w.AudioContext ?? w.webkitAudioContext;
  const mime = pickRecorderMime('audio');
  if (!Ctx || !mime || typeof MediaRecorder === 'undefined') return null;
  let ctx: AudioContext | null = null;
  try {
    ctx = new Ctx();
    await ctx.resume();
    const dest = ctx.createMediaStreamDestination();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(dest);
    const rec = new MediaRecorder(dest.stream, { mimeType: mime, audioBitsPerSecond: 24_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    const stopped = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
    });
    const ended = new Promise<void>((resolve) => {
      src.onended = () => resolve();
      // Never wait for ever: the prayer's length and a few seconds.
      setTimeout(resolve, buffer.duration * 1000 + 8000);
    });
    rec.start(1000);
    src.start();
    await ended;
    rec.stop();
    await stopped;
    const baseType = mime.split(';')[0];
    const blob = new Blob(chunks, { type: baseType });
    onDone?.();
    return blob.size > 0 ? { blob, mime: baseType, durationMs: Math.round(buffer.duration * 1000) } : null;
  } catch {
    return null;
  } finally {
    void ctx?.close().catch(() => {});
  }
}
