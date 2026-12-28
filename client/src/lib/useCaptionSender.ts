import { useEffect, useRef } from 'react';
import { ClipCutter } from './captionChunker';

// Sends the voice of whoever speaks (the host, or the person whose turn it is) to the server in short clips, for the live captions.
// The clips are made from the same microphone the room uses. Silence is not sent. Everything here is best effort: a failure only means a
// missing caption, never a problem for the live event.

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];

export function useCaptionSender(opts: { active: boolean; getTrack: () => MediaStreamTrack | null; send: (clip: Blob) => Promise<unknown> }) {
  const sendRef = useRef(opts.send);
  sendRef.current = opts.send;
  const trackRef = useRef(opts.getTrack);
  trackRef.current = opts.getTrack;

  useEffect(() => {
    if (!opts.active) return undefined;
    const Recorder = typeof window !== 'undefined' ? window.MediaRecorder : undefined;
    const track = trackRef.current();
    if (!Recorder || !track || typeof AudioContext === 'undefined') return undefined;
    const type = TYPES.find((t) => Recorder.isTypeSupported?.(t));
    if (!type) return undefined;

    const stream = new MediaStream([track]);
    const audio = new AudioContext();
    const source = audio.createMediaStreamSource(stream);
    const analyser = audio.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const cutter = new ClipCutter();
    let recorder: MediaRecorder | null = null;
    let chunks: Blob[] = [];
    let alive = true;

    let again: number | null = null;
    const begin = () => {
      if (!alive) return;
      chunks = [];
      cutter.reset();
      try {
        recorder = new Recorder(stream, { mimeType: type });
        recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
        const mine = recorder;
        recorder.onstop = () => {
          const worth = cutter.worthSending;
          const clip = new Blob(chunks, { type: mine.mimeType || type });
          if (alive && worth && clip.size > 0) void Promise.resolve(sendRef.current(clip)).catch(() => {});
          if (alive) begin();
        };
        recorder.start();
      } catch {
        // An older phone can refuse to start again for a moment (seen on Android 8): tried again shortly, never an error.
        recorder = null;
        again = window.setTimeout(begin, 2000);
      }
    };
    begin();

    const level = () => {
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (let i = 0; i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i] - 128) / 128);
      return peak;
    };
    const tick = window.setInterval(() => {
      if (recorder && recorder.state === 'recording' && cutter.feed(100, level())) recorder.stop();
    }, 100);

    return () => {
      alive = false;
      if (again) window.clearTimeout(again);
      window.clearInterval(tick);
      try {
        if (recorder && recorder.state !== 'inactive') recorder.stop();
      } catch {
        /* already stopped */
      }
      source.disconnect();
      void audio.close().catch(() => {});
    };
  }, [opts.active]);
}
