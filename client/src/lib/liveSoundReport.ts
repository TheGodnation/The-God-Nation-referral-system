// What a phone in a live can say about its sound, so that "nobody could hear" can be traced to one phone and one step: is my microphone
// sending, is the host's voice arriving here, and is it being played. Only numbers, never any sound.

export interface SoundReport {
  /** My microphone is on. */
  mic: boolean;
  /** The phone has taken the microphone away (a call, another app). */
  dead: boolean;
  /** Sent by my microphone since the last report, in KB, and how loud it heard (0..1). */
  sentKB: number;
  level: number;
  /** Voices received, how many of them are playing on this phone, and how many are making noise. */
  voices: number;
  playing: number;
  noisy: number;
  /** The host's voice: received since the last report, in KB, and how loud (-1 when it is not received at all). */
  hostKB: number;
  hostLevel: number;
  /** The phone holds all sound back until a tap. */
  blocked: boolean;
  /** How the sound service finds this phone's connection. */
  net: string;
}

export interface Totals { bytes: number; energy: number; seconds: number }

/** The running totals in a browser's statistics for one voice: what arrived (or left), and its sound energy. */
export function totalsOf(report: RTCStatsReport | undefined): Totals {
  const out: Totals = { bytes: 0, energy: 0, seconds: 0 };
  report?.forEach((s: Record<string, unknown>) => {
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    if (s.type === 'inbound-rtp') out.bytes += n(s.bytesReceived);
    if (s.type === 'outbound-rtp') out.bytes += n(s.bytesSent);
    // Received: the energy is on the incoming stream. Sent: on the source (the microphone).
    if (s.type === 'inbound-rtp' || s.type === 'media-source') {
      out.energy += n(s.totalAudioEnergy);
      out.seconds += n(s.totalSamplesDuration);
    }
  });
  return out;
}

/** What happened between two readings: KB carried and the average loudness. */
export function since(before: Totals | undefined, now: Totals): { kb: number; level: number } {
  const kb = Math.max(0, Math.round((now.bytes - (before?.bytes ?? 0)) / 1024));
  const seconds = now.seconds - (before?.seconds ?? 0);
  const energy = now.energy - (before?.energy ?? 0);
  const level = seconds > 0 && energy > 0 ? Math.min(1, Math.sqrt(energy / seconds)) : 0;
  return { kb, level: Math.round(level * 1000) / 1000 };
}
