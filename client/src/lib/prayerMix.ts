// Joins the voices of a time of praying together into one recording, on the leader's phone (nothing to install on the server).
// Each voice is placed at the moment its person joined, the voices are added together gently (so many voices never become too loud),
// and the result is a plain sound file (mono, 16 kHz: clear for voices, about 2 MB a minute).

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
export async function mixVoices(voices: VoiceToMix[], maxMs: number): Promise<{ blob: Blob; durationMs: number; voices: number } | null> {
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
  return { blob: toWav(out), durationMs: Math.round(out.duration * 1000), voices: decoded.length };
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
