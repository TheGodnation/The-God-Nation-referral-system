// Records a live held in the prayer room on the teacher's own page: everything heard (the teacher, and those who speak) is mixed and sent
// to the server a few seconds at a time, so a phone that switches off loses only the last seconds. It goes on by itself until everything is
// sent, also after the live is off. Whatever goes wrong here never touches the live itself.

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
export const PIECE_MS = 15_000;
const BITRATE = 32_000;
const LOOK_EVERY_MS = 500;

export interface RecorderOptions {
  /** Everything heard now (looked at again and again: people start and stop speaking). */
  tracks: () => MediaStreamTrack[];
  send: (take: string, seq: number, piece: Blob) => Promise<void>;
  /** Everything has been sent. */
  done: () => Promise<void>;
  onFailed?: () => void;
  /** Tests only. */
  wait?: (ms: number) => Promise<void>;
}

/** An answer that will not change however often it is sent. */
const final = (e: unknown) => {
  const status = (e as { status?: number })?.status ?? 0;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
};

/** Starts recording; gives back what stops it. Null when this phone cannot record. */
export function startLiveRecorder(opts: RecorderOptions): (() => void) | null {
  const Recorder = typeof window !== 'undefined' ? window.MediaRecorder : undefined;
  if (!Recorder || typeof AudioContext === 'undefined') return null;
  const type = TYPES.find((t) => Recorder.isTypeSupported?.(t));
  if (!type) return null;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  let audio: AudioContext;
  let recorder: MediaRecorder;
  let mix: MediaStreamAudioDestinationNode;
  try {
    audio = new AudioContext();
    mix = audio.createMediaStreamDestination();
    recorder = new Recorder(mix.stream, { mimeType: type, audioBitsPerSecond: BITRATE });
  } catch {
    return null;
  }
  const take = String(Date.now());
  const sources = new Map<MediaStreamTrack, MediaStreamAudioSourceNode>();
  const pieces: { seq: number; blob: Blob }[] = [];
  let seq = 0;
  let stopped = false;
  let broken = false;
  let sending = false;

  const look = () => {
    if (audio.state === 'suspended') void audio.resume().catch(() => {});
    const now = opts.tracks().filter((t) => t.readyState === 'live');
    for (const t of now) {
      if (sources.has(t)) continue;
      try {
        const s = audio.createMediaStreamSource(new MediaStream([t]));
        s.connect(mix);
        sources.set(t, s);
      } catch {
        /* looked at again in a moment */
      }
    }
    for (const [t, s] of sources) {
      if (now.includes(t)) continue;
      s.disconnect();
      sources.delete(t);
    }
  };

  const pump = async () => {
    if (sending || broken) return;
    sending = true;
    let pause = 2000;
    const keepTrying = async (fn: () => Promise<void>) => {
      for (;;) {
        try {
          await fn();
          pause = 2000;
          return true;
        } catch (e) {
          if (final(e)) return false;
          await wait(pause);
          pause = Math.min(pause * 2, 30_000);
        }
      }
    };
    while (pieces.length && !broken) {
      const p = pieces[0];
      if (await keepTrying(() => opts.send(take, p.seq, p.blob))) pieces.shift();
      else {
        broken = true;
        pieces.length = 0;
        opts.onFailed?.();
      }
    }
    if (stopped && !broken && pieces.length === 0) {
      broken = true;
      await keepTrying(opts.done);
    }
    sending = false;
  };

  recorder.ondataavailable = (e) => {
    if (broken || e.data.size === 0) return;
    pieces.push({ seq, blob: e.data });
    seq += 1;
    void pump();
  };
  recorder.onerror = () => opts.onFailed?.();
  recorder.onstop = () => {
    stopped = true;
    void audio.close().catch(() => {});
    void pump();
  };
  look();
  const timer = setInterval(look, LOOK_EVERY_MS);
  recorder.start(PIECE_MS);

  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    clearInterval(timer);
    if (recorder.state !== 'inactive') recorder.stop();
  };
}
