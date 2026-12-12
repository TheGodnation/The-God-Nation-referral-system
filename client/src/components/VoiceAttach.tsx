import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { formatDuration } from '../lib/chatMedia';
import { useVoiceRecorder, type Recorded } from './chat/useVoiceRecorder';
import { LineIcon } from './chat/icons';
import { ChatIcon } from './chat/icons';

// Voice with a Home post, a comment or a prayer request (decided by the central admin on 12 December 2026): a "Voice" button; while
// recording, the same clean row as the chat bar (bin, red dot with the time and a moving wave, done); then a small player to listen
// before sending, with a cross to take it away.

export type { Recorded };
export const MAX_VOICE_MS = 5 * 60 * 1000;

export interface VoiceRef {
  storageKey: string;
  mimeType: string;
  byteSize: number;
  durationMs: number;
}

/** Puts the recording in storage and gives its reference for the post (`authorizePath` asks for the upload link). */
export async function uploadVoice(authorizePath: string, rec: Recorded): Promise<VoiceRef> {
  const auth = await api.post<{ storageKey: string; uploadUrl: string }>(authorizePath, { mimeType: rec.mime, byteSize: rec.blob.size });
  const put = await fetch(auth.uploadUrl, { method: 'PUT', headers: { 'Content-Type': rec.mime }, body: rec.blob });
  if (!put.ok) throw new Error('upload failed');
  return { storageKey: auth.storageKey, mimeType: rec.mime, byteSize: rec.blob.size, durationMs: Math.round(rec.durationMs) };
}

/** A recording being made or ready: shows the Voice button, the recording row, or the recorded clip. */
export function VoiceAttach({ value, onChange, compact = false, disabled = false, onBusy }: { value: Recorded | null; onChange: (r: Recorded | null) => void; compact?: boolean; disabled?: boolean; /** Recording (true) or not: lets the caller give the row the whole width. */ onBusy?: (busy: boolean) => void }) {
  const { t } = useTranslation();
  const rec = useVoiceRecorder(MAX_VOICE_MS, (r) => r && onChange(r));
  useEffect(() => onBusy?.(rec.active), [rec.active, onBusy]);
  const [tick, setTick] = useState(0);
  // A gentle moving wave while recording (the time drives it).
  useEffect(() => setTick((n) => n + 1), [rec.elapsed]);

  if (rec.active) {
    return (
      <div className="flex w-full items-center gap-2" data-testid="voice-attach-recording">
        <button
          type="button"
          onClick={() => void rec.stop()}
          aria-label={t('voiceAttach.cancel') ?? ''}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600"
        >
          <LineIcon name="trash" className="h-5 w-5" />
        </button>
        <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full bg-slate-100 px-3">
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500 shadow-[0_0_0_4px_rgba(239,68,68,0.2)]" aria-hidden />
          <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900" aria-live="polite">
            {formatDuration(rec.elapsed)}
          </span>
          <span className="flex h-6 min-w-0 flex-1 items-center justify-end gap-[2.5px] overflow-hidden" aria-hidden>
            {Array.from({ length: 28 }, (_, i) => (
              <span key={i} className="w-[3px] shrink-0 rounded-full bg-rose-500" style={{ height: `${20 + Math.abs(Math.sin((i + tick) * 0.9)) * 80}%` }} />
            ))}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void rec.stop().then((r) => r && onChange(r))}
          aria-label={t('voiceAttach.done') ?? ''}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white"
          data-testid="voice-attach-done"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </button>
      </div>
    );
  }

  if (value) return <RecordedClip rec={value} onRemove={() => onChange(null)} />;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => void rec.start()}
        aria-label={t('voiceAttach.record') ?? ''}
        className={compact ? 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-brand-700 hover:bg-slate-100' : 'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100'}
        data-testid="voice-attach"
      >
        <LineIcon name="mic" className={compact ? 'h-5 w-5' : 'h-5 w-5 text-rose-600'} />
        {!compact && t('voiceAttach.button')}
      </button>
      {rec.error && (
        <p role="alert" className="text-xs text-red-700">
          {rec.error}
        </p>
      )}
    </>
  );
}

function RecordedClip({ rec, onRemove }: { rec: Recorded; onRemove: () => void }) {
  const { t } = useTranslation();
  const [url] = useState(() => URL.createObjectURL(rec.blob));
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="flex w-full items-center gap-2" data-testid="voice-attach-ready">
      <VoiceClip url={url} durationMs={rec.durationMs} />
      <button type="button" onClick={onRemove} aria-label={t('voiceAttach.remove') ?? ''} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600">
        ✕
      </button>
    </div>
  );
}

const RATES = [1, 1.5, 2] as const;

/** A voice recording in a post, a comment or a prayer request: play, how far, the time, and the speed. */
export function VoiceClip({ url, durationMs }: { url: string; durationMs: number }) {
  const { t } = useTranslation();
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [rate, setRate] = useState<number>(1);
  const total = durationMs / 1000 || audio.current?.duration || 0;
  const pct = total > 0 ? Math.min(100, (at / total) * 100) : 0;
  function toggle() {
    const a = audio.current;
    if (!a) return;
    if (a.paused) void a.play().catch(() => setPlaying(false));
    else a.pause();
  }
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full bg-brand-50 py-1.5 pl-1.5 pr-3" data-testid="voice-clip">
      <audio
        ref={audio}
        src={url}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setAt(0);
        }}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={t(playing ? 'voiceAttach.pause' : 'voiceAttach.play') ?? ''}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-700 text-white"
      >
        {playing ? <ChatIcon name="pause" className="h-4 w-4" /> : <svg viewBox="0 0 24 24" className="ml-0.5 h-4 w-4" fill="currentColor" aria-hidden><path d="M7 4.8v14.4a1 1 0 0 0 1.5.9l11.3-7.2a1 1 0 0 0 0-1.8L8.5 3.9A1 1 0 0 0 7 4.8Z" /></svg>}
      </button>
      <span className="relative h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-brand-100" aria-hidden>
        <span className="absolute inset-y-0 left-0 rounded-full bg-brand-600" style={{ width: `${pct}%` }} />
      </span>
      <span className="shrink-0 text-xs tabular-nums text-slate-600">{formatDuration((at > 0 ? at : total) * 1000)}</span>
      <button
        type="button"
        onClick={() => {
          const next = RATES[(RATES.indexOf(rate as (typeof RATES)[number]) + 1) % RATES.length]!;
          setRate(next);
          if (audio.current) audio.current.playbackRate = next;
        }}
        className="shrink-0 rounded-full bg-white px-1.5 text-[11px] font-extrabold text-slate-700"
        aria-label={t('voiceAttach.speed') ?? ''}
      >
        {rate}×
      </button>
    </div>
  );
}
