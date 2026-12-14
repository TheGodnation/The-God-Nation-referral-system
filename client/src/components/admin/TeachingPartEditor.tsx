import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { uploadChatFile } from '../../lib/chatMedia';
import { useVoiceRecorder, type Recorded } from '../chat/useVoiceRecorder';

// One part of a teaching in parts: a box for English and a box for French. Each recording is saved the moment it is made (so you can
// leave and come back another day to add the other language), can be listened to at three speeds, added to at the end, or deleted.
// "Pause" saves what was recorded so far; "Continue" adds the next piece at the end.

const BASE = '/api/member/teaching-series';
const MAX_MS = 20 * 60 * 1000;
export type Lang = 'en' | 'fr';

export interface PartData {
  id: string;
  partNumber: number;
  languages: Lang[];
  ready: boolean;
  complete: boolean;
  waitForBoth: boolean;
  released: boolean;
  clips: { language: Lang; audioUrl: string | null }[];
}
export interface SeriesData {
  id: string;
  homeCommunityId: string;
  mode: 'AUTOMATIC' | 'MANUAL';
  parts: PartData[];
}

const problem = (e: unknown, fallback: string) => (e instanceof ApiError && e.message ? e.message : fallback);
const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const flagOf = (l: Lang) => (l === 'en' ? '🇬🇧' : '🇫🇷');

/** Play / pause, a slider, the time, and three speeds. */
function SpeedPlayer({ url, name }: { url: string; name: string }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  const [rate, setRate] = useState(1);
  useEffect(() => {
    if (ref.current) ref.current.playbackRate = rate;
  }, [rate, url]);
  // A recording straight from the phone has no length written in it; asking for the far end makes the phone work it out.
  const learnLength = () => {
    const a = ref.current;
    if (!a) return;
    if (Number.isFinite(a.duration)) return setDur(a.duration);
    const back = () => {
      a.removeEventListener('timeupdate', back);
      a.currentTime = 0;
      setDur(Number.isFinite(a.duration) ? a.duration : 0);
    };
    a.addEventListener('timeupdate', back);
    a.currentTime = 1e6;
  };
  const speeds: [number, string][] = [[0.75, t('teachingSeries.slow')], [1, t('teachingSeries.normal')], [1.5, t('teachingSeries.fast')]];
  return (
    <div data-testid="part-player">
      <audio
        key={url}
        ref={ref}
        src={url}
        preload="metadata"
        aria-label={name}
        onLoadedMetadata={learnLength}
        onDurationChange={() => Number.isFinite(ref.current?.duration) && setDur(ref.current!.duration)}
        onTimeUpdate={() => ref.current && setPos(ref.current.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => (playing ? ref.current?.pause() : void ref.current?.play())} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-blue-700 text-2xl text-white" aria-label={playing ? t('teachingSeries.pause_play') ?? '' : t('teachingSeries.play') ?? ''} data-testid="part-play">
          {playing ? '❚❚' : '▶'}
        </button>
        <input type="range" min={0} max={dur || 1} step={0.1} value={Math.min(pos, dur || 1)} onChange={(e) => ref.current && (ref.current.currentTime = Number(e.target.value))} className="min-w-0 flex-1" aria-label={name} />
        <span className="shrink-0 text-sm font-extrabold text-slate-700">{dur ? clock(dur * 1000) : '–:––'}</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {speeds.map(([r, label]) => (
          <button key={r} type="button" aria-pressed={rate === r} onClick={() => setRate(r)} className={`rounded-xl py-2 text-sm font-extrabold ${rate === r ? 'bg-brand-900 text-white' : 'bg-brand-50 text-slate-700'}`} data-testid={`part-speed-${r}`}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

type Mode = 'idle' | 'recording' | 'paused' | 'saving';

/** The box of one language of a part. */
function LangBox<S extends SeriesData>({ series, part, lang, locked, onChange }: { series: S; part: PartData; lang: Lang; locked: boolean; onChange: (s: S) => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('idle');
  const [before, setBefore] = useState(0); // what earlier pieces of this go lasted, for the timer
  const [pending, setPending] = useState<Recorded | null>(null); // a recording that could not be saved yet (kept, so nothing is lost)
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const rec = useVoiceRecorder(MAX_MS);
  const clip = part.clips.find((c) => c.language === lang) ?? null;
  const name = t(`teachingSeries.name_${lang}`);
  const upload = `/api/communities/${series.homeCommunityId}/attachments/authorize`;

  /** Saves a piece at the end of what is there (or as the recording, when there is nothing yet). Returns whether it worked. */
  async function save(r: Recorded): Promise<boolean> {
    setMode('saving');
    setError(null);
    try {
      const ext = r.mime.includes('mp4') ? 'm4a' : r.mime.includes('ogg') ? 'ogg' : 'webm';
      const f = await uploadChatFile(upload, r.blob, `series-${lang}-${Date.now()}.${ext}`);
      const next = await api.post<S>(`${BASE}/${series.id}/parts/${part.id}/append`, { language: lang, storageKey: f.storageKey, mimeType: f.mimeType, byteSize: f.byteSize });
      setPending(null);
      onChange(next);
      return true;
    } catch (e) {
      setPending(r);
      setError(problem(e, t('teachingSeries.save_failed')));
      return false;
    }
  }
  async function begin() {
    if (await rec.start()) {
      setBefore(0);
      setMode('recording');
    }
  }
  /** Stops and saves the piece; `then` is where to go when it is saved. */
  async function endPiece(then: Mode) {
    const r = await rec.stop();
    if (!r || r.durationMs < 800) return setMode(clip ? then : 'idle');
    if (await save(r)) {
      setBefore((b) => b + r.durationMs);
      setMode(then);
    } else setMode('idle');
  }
  async function resume() {
    if (await rec.start()) setMode('recording');
  }
  async function remove() {
    setConfirming(false);
    setError(null);
    try {
      onChange(await api.delete<S>(`${BASE}/${series.id}/parts/${part.id}/clip/${lang}`));
      setMode('idle');
    } catch (e) {
      setError(problem(e, t('teachingSeries.failed')));
    }
  }

  const head = (
    <div className="mb-2 flex items-center justify-between">
      <span className="text-[17px] font-black text-brand-900">{flagOf(lang)} {name}</span>
      {clip && mode === 'idle' && <span className="text-sm font-extrabold text-emerald-700">{t('teachingSeries.saved')}</span>}
    </div>
  );
  const problemLine = error && (
    <div role="alert" className="mt-2 text-sm text-red-700">
      {error}
      {pending && (
        <button type="button" onClick={() => void save(pending).then((ok) => ok && setMode('idle'))} className="mt-1 block w-full rounded-xl bg-red-600 py-2 font-bold text-white" data-testid={`part-retry-${lang}`}>
          {t('teachingSeries.try_again')}
        </button>
      )}
    </div>
  );

  if (mode === 'recording' || mode === 'paused' || mode === 'saving') {
    return (
      <div className="card text-center" data-testid={`part-box-${lang}`}>
        {head}
        {mode === 'recording' && (
          <>
            <p className="font-extrabold text-red-600"><span className="mr-1.5 inline-block h-3.5 w-3.5 rounded-full bg-red-600 align-middle ring-4 ring-red-600/25" aria-hidden="true" />{t('teachingSeries.recording')}</p>
            <p className="my-1 text-5xl font-black tracking-wide text-brand-900" data-testid={`part-timer-${lang}`}>{clock(before + rec.elapsed)}</p>
            <p className="text-sm text-slate-600">{t('teachingSeries.recording_help')}</p>
            <button type="button" onClick={() => void endPiece('paused')} className="mt-3 block w-full rounded-2xl bg-gold-400 py-4 text-lg font-extrabold text-amber-950" data-testid={`part-pause-${lang}`}>⏸ {t('teachingSeries.pause')}</button>
            <button type="button" onClick={() => void endPiece('idle')} className="mt-2 block w-full rounded-2xl bg-red-600 py-4 text-lg font-extrabold text-white" data-testid={`part-finish-${lang}`}>■ {t('teachingSeries.finished')}</button>
          </>
        )}
        {mode === 'paused' && (
          <>
            <p className="font-extrabold text-amber-800">⏸ {t('teachingSeries.paused')}</p>
            <p className="my-1 text-4xl font-black text-brand-900">{clock(before)}</p>
            <p className="text-sm text-slate-600">{t('teachingSeries.paused_help')}</p>
            {clip?.audioUrl && (
              <div className="mt-3 rounded-2xl bg-slate-50 p-3 text-left">
                <p className="mb-2 text-sm font-extrabold text-brand-900">🎧 {t('teachingSeries.listen_first')}</p>
                <SpeedPlayer url={clip.audioUrl} name={name} />
              </div>
            )}
            <button type="button" onClick={() => void resume()} className="mt-3 block w-full rounded-2xl bg-blue-700 py-4 text-lg font-extrabold text-white" data-testid={`part-resume-${lang}`}>▶ {t('teachingSeries.resume')}</button>
            <button type="button" onClick={() => setMode('idle')} className="mt-2 block w-full rounded-2xl bg-red-600 py-4 text-lg font-extrabold text-white" data-testid={`part-finish-${lang}`}>■ {t('teachingSeries.finished')}</button>
            {!confirming ? (
              <button type="button" onClick={() => setConfirming(true)} className="mt-2 block w-full rounded-2xl bg-red-100 py-3 text-base font-extrabold text-red-800" data-testid={`part-delete-${lang}`}>🗑️ {t('teachingSeries.delete_start_again')}</button>
            ) : (
              <div className="mt-2 rounded-2xl bg-red-50 p-3 text-left" role="alertdialog">
                <p className="text-sm font-bold text-red-900">{t('teachingSeries.delete_ask', { lang: name })}</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => void remove()} className="rounded-xl bg-red-600 py-2.5 text-sm font-extrabold text-white" data-testid={`part-delete-yes-${lang}`}>{t('teachingSeries.yes_delete')}</button>
                  <button type="button" onClick={() => setConfirming(false)} className="rounded-xl bg-white py-2.5 text-sm font-extrabold text-slate-800">{t('teachingSeries.keep')}</button>
                </div>
              </div>
            )}
          </>
        )}
        {mode === 'saving' && <p className="py-6 text-lg font-bold text-slate-700">{t('teachingSeries.saving')}</p>}
        {problemLine}
      </div>
    );
  }

  if (clip) {
    return (
      <div className="card" data-testid={`part-box-${lang}`}>
        {head}
        {clip.audioUrl ? <SpeedPlayer url={clip.audioUrl} name={name} /> : <p className="text-sm text-slate-600">{t('teachingSeries.saved')}</p>}
        {!locked && !confirming && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => void begin()} className="rounded-2xl bg-slate-100 px-2 py-3 text-sm font-extrabold text-slate-800" data-testid={`part-more-${lang}`}>＋ {t('teachingSeries.add_more')}</button>
            <button type="button" onClick={() => setConfirming(true)} className="rounded-2xl bg-red-100 px-2 py-3 text-sm font-extrabold text-red-800" data-testid={`part-delete-${lang}`}>🗑️ {t('teachingSeries.delete_rec')}</button>
          </div>
        )}
        {confirming && (
          <div className="mt-3 rounded-2xl bg-red-50 p-3" role="alertdialog">
            <p className="text-sm font-bold text-red-900">{t('teachingSeries.delete_ask', { lang: name })}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => void remove()} className="rounded-xl bg-red-600 py-2.5 text-sm font-extrabold text-white" data-testid={`part-delete-yes-${lang}`}>{t('teachingSeries.yes_delete')}</button>
              <button type="button" onClick={() => setConfirming(false)} className="rounded-xl bg-white py-2.5 text-sm font-extrabold text-slate-800">{t('teachingSeries.keep')}</button>
            </div>
          </div>
        )}
        {problemLine}
      </div>
    );
  }

  return (
    <div className="rounded-[20px] border-[2.5px] border-dashed border-brand-300 bg-brand-50/60 p-4 text-center" data-testid={`part-box-${lang}`}>
      {head}
      {!locked && (
        <>
          <button type="button" onClick={() => void begin()} className="mx-auto my-1 flex h-20 w-20 items-center justify-center rounded-full bg-red-600 text-4xl text-white shadow-[0_0_0_8px_rgba(220,38,38,.15)]" aria-label={`${t('teachingSeries.tap_record')} ${name}`} data-testid={`part-record-${lang}`}>🎙️</button>
          <p className="text-lg font-black text-brand-900">{t('teachingSeries.tap_record')}</p>
          <p className="text-sm text-slate-600">{t('teachingSeries.no_hurry')}</p>
        </>
      )}
      {locked && <p className="text-sm text-slate-500">–</p>}
      {rec.error && <p className="mt-2 text-sm text-red-700">{rec.error}</p>}
      {problemLine}
    </div>
  );
}

/** One part: the two language boxes, in plain words whether it can go out, and the "wait for both" tick. */
export function PartEditor<S extends SeriesData>({ series, partId, onChange, onBack }: { series: S; partId: string; onChange: (s: S) => void; onBack: () => void }) {
  const { t } = useTranslation();
  const part = series.parts.find((p) => p.id === partId);
  const [error, setError] = useState<string | null>(null);
  if (!part) return null;
  const missing: Lang | null = part.complete || part.languages.length === 0 ? null : part.languages[0] === 'en' ? 'fr' : 'en';
  const nameOf = (l: Lang) => t(`teachingSeries.name_${l}`);
  async function wait(v: boolean) {
    setError(null);
    try {
      onChange(await api.patch<S>(`${BASE}/${series.id}/parts/${partId}`, { waitForBoth: v }));
    } catch (e) {
      setError(problem(e, t('teachingSeries.failed')));
    }
  }
  let banner: { cls: string; text: string };
  if (part.released) banner = { cls: 'bg-slate-100 text-slate-700', text: t('teachingSeries.part_sent') };
  else if (part.complete) banner = { cls: 'bg-emerald-100 text-emerald-800', text: `✓ ${t('teachingSeries.part_ready_both')}` };
  else if (part.ready && part.waitForBoth && series.mode === 'AUTOMATIC') banner = { cls: 'bg-amber-100 text-amber-900', text: t('teachingSeries.part_waiting', { lang: nameOf(missing!) }) };
  else if (part.ready) banner = { cls: 'bg-emerald-100 text-emerald-800', text: `✓ ${t('teachingSeries.part_ready_one', { lang: nameOf(part.languages[0]) })}` };
  else banner = { cls: 'bg-slate-100 text-slate-700', text: t('teachingSeries.part_empty') };
  return (
    <div className="space-y-3" data-testid="part-editor">
      <button type="button" onClick={onBack} className="rounded-full bg-slate-100 px-3 py-1 text-sm font-semibold text-slate-700" data-testid="part-back">← {t('teachingSeries.back')} · <b>{t('teachingSeries.part_n', { n: part.partNumber })}</b></button>
      <p className={`rounded-2xl px-3 py-3 text-center text-[15px] font-extrabold ${banner.cls}`} data-testid="part-banner">{banner.text}</p>
      {(['en', 'fr'] as const).map((l) => <LangBox key={l} series={series} part={part} lang={l} locked={part.released} onChange={onChange} />)}
      {!part.released && missing && series.mode === 'AUTOMATIC' && (
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl border-[1.5px] border-gold-400 bg-amber-50 p-3 text-[15px] font-bold text-amber-950">
          <input type="checkbox" checked={part.waitForBoth} onChange={(e) => void wait(e.target.checked)} className="mt-0.5 h-6 w-6 shrink-0" data-testid="part-wait" />
          <span>{t('teachingSeries.wait_label', { lang: nameOf(missing) })}</span>
        </label>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
