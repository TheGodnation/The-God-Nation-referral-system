import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { baseMime, pickRecorderMime } from '../../lib/chatMedia';
import { chatBitrate, enhanceMic, explainMicProblem, micProblemKey, openMic, reportMicProblem, type EnhancedMic } from '../../lib/voiceCapture';

export interface Recorded {
  blob: Blob;
  mime: string;
  durationMs: number;
}

/**
 * A simple voice recorder for the gathering cards (a prayer topic, a leader's instruction, one's praying): start, stop (gives the
 * recording), and how long it has been going. It stops by itself at `maxMs`, and lets go of the microphone when the screen closes.
 */
export function useVoiceRecorder(maxMs: number, onAutoStop?: (r: Recorded | null) => void) {
  const { t } = useTranslation();
  const [active, setActive] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const enhancedRef = useRef<EnhancedMic | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoRef = useRef(onAutoStop);
  autoRef.current = onAutoStop;

  const release = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    enhancedRef.current?.close();
    enhancedRef.current = null;
  }, []);

  const stop = useCallback((): Promise<Recorded | null> => {
    const rec = recRef.current;
    recRef.current = null;
    if (!rec) return Promise.resolve(null);
    const durationMs = Date.now() - startedRef.current;
    const mime = baseMime(rec.mimeType || 'audio/webm');
    return new Promise((resolve) => {
      rec.onstop = () => {
        release();
        setActive(false);
        resolve(chunksRef.current.length ? { blob: new Blob(chunksRef.current, { type: mime }), mime, durationMs } : null);
      };
      if (rec.state !== 'inactive') rec.stop();
      else rec.onstop?.(new Event('stop'));
    });
  }, [release]);

  const start = useCallback(async (): Promise<boolean> => {
    setError(null);
    const mime = pickRecorderMime('audio');
    if (!navigator.mediaDevices?.getUserMedia || !mime) {
      setError(t('gathering.no_recording'));
      return false;
    }
    let stream: MediaStream;
    try {
      stream = await openMic();
    } catch (err) {
      const { problem, permission } = await explainMicProblem(err);
      setError(t(micProblemKey(problem)));
      reportMicProblem(err, 'chat', permission);
      return false;
    }
    const enhanced = enhanceMic(stream);
    enhancedRef.current = enhanced;
    streamRef.current = stream;
    const rec = new MediaRecorder(enhanced.stream, { mimeType: mime, audioBitsPerSecond: chatBitrate() });
    chunksRef.current = [];
    rec.ondataavailable = (e) => e.data.size > 0 && chunksRef.current.push(e.data);
    rec.start(500);
    recRef.current = rec;
    startedRef.current = Date.now();
    setElapsed(0);
    setActive(true);
    timerRef.current = setInterval(() => {
      const ms = Date.now() - startedRef.current;
      setElapsed(ms);
      if (ms >= maxMs) void stop().then((r) => autoRef.current?.(r));
    }, 250);
    return true;
  }, [maxMs, stop, t]);

  useEffect(
    () => () => {
      const rec = recRef.current;
      if (rec) {
        rec.onstop = null;
        if (rec.state !== 'inactive') rec.stop();
      }
      release();
    },
    [release],
  );

  return { active, elapsed, error, setError, start, stop };
}
