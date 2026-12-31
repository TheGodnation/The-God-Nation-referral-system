import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { LineIcon } from './icons';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { extensionFor, formatDuration, uploadChatFile } from '../../lib/chatMedia';

// A member's own next scripture teaching in this group (server: lib/scriptureTurns.ts). The group chat shows nothing of it but one yellow
// microphone beside the ordinary one, on the teacher's own screen (teachers' complaint, 31 December 2026: a box at the top blocked the
// reading). Yellow opens the yellow card below, which explains the steps and starts the recording ahead (nothing is sent until their
// time); the ordinary microphone teaches live at their time. Once a teaching is kept, yellow opens the box of the kept recording.

export interface MyTurn { id: string; startsAt: string; scripture: string; scriptureFr?: string | null; guidance: string | null; kept: boolean; keptMs: number | null; guide?: boolean; live: boolean; maxMs: number; words?: 'writing' | 'ready' | 'checked' | 'failed' | null }
export interface RecordedVoice { blob: Blob; mime: string; ms: number }

const EARLY_MS = 15 * 60_000;
const AT_THE_TIME_MS = 2 * 60 * 60_000;

/** keep: from the yellow button. now: taught live with the ordinary microphone, sent at once. */
export type VoiceKind = 'keep' | 'now';

/** From 15 minutes before their time until 2 hours after: the ordinary microphone is their teaching, however long. */
export function atTheTime(turn: MyTurn, now = Date.now()): boolean {
  const start = Date.parse(turn.startsAt);
  return now >= start - EARLY_MS && now <= start + AT_THE_TIME_MS;
}

export function useMyTurn(communityId: string, on: boolean) {
  const [turn, setTurn] = useState<MyTurn | null>(null);
  const load = useCallback(async () => {
    if (!on || !communityId) return;
    try {
      const r = await api.get<{ turn: MyTurn | null }>(`/api/scripture-turns/mine?communityId=${encodeURIComponent(communityId)}`);
      setTurn(r?.turn ?? null);
    } catch {
      /* looked at again in a minute */
    }
  }, [communityId, on]);
  useEffect(() => {
    void load();
    const id = window.setInterval(() => { if (document.visibilityState !== 'hidden') void load(); }, 60_000);
    return () => window.clearInterval(id);
  }, [load]);
  return { turn, reload: load };
}

const useWhen = () => {
  const { i18n } = useTranslation();
  const locale = i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB';
  return {
    time: (iso: string) => new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' }).format(new Date(iso)),
    day: (iso: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Douala' }).format(new Date(iso)),
  };
};

// The buttons as they look, for the steps.
export const MicDot = () => <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-800 text-white"><LineIcon name="mic" className="h-4 w-4" /></span>;
export const YellowMicDot = () => <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gold-400 text-brand-900"><LineIcon name="mic" className="h-4 w-4" /></span>;
export const ArrowDot = () => <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-800 text-lg font-black text-white">↑</span>;
export const YellowPill = ({ children }: { children: ReactNode }) => <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gold-400 px-2.5 py-1.5 text-xs font-black text-brand-900">{children}</span>;

/** The yellow card, opened from the yellow microphone: the day, the guide, the steps with the pictures of the buttons, and the start. */
export function TeachingCardSheet({ turn, onStart, onClose }: { turn: MyTurn; onStart: () => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const scripture = (i18n.language.startsWith('fr') && turn.scriptureFr) || turn.scripture;
  const when = useWhen();
  const time = when.time(turn.startsAt);
  const now = atTheTime(turn);
  // Their time is over and nothing was given: what they record now goes at once.
  const late = turn.live && !now;
  const row = 'mt-2 flex items-center gap-2.5 text-[14px] font-semibold';
  return (
    <div className="fixed inset-0 z-[55] flex flex-col justify-end bg-black/40" role="dialog" aria-label={t('scripture.my_teaching')} data-testid="teaching-card">
      <div className="max-h-full overflow-y-auto rounded-t-3xl border-t-4 border-gold-400 bg-amber-50 px-4 pb-2 pt-3 text-slate-900">
        <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-700">{t('scripture.only_you_see')}</p>
        <p className="text-[15px] font-extrabold text-brand-900">📖 {scripture || t('scripture.to_be_given')}</p>
        <p className="text-[14px]">{t('scripture.you_teach', { day: when.day(turn.startsAt), time })}</p>
        {turn.guidance && <p className="mt-1 whitespace-pre-line text-[14px] text-slate-700">{turn.guidance}</p>}
        {turn.guide && <Link to={`/member/scripture-guide/${turn.id}`} className="mt-2 block rounded-2xl border-2 border-brand-900 py-2 text-center text-[15px] font-extrabold text-brand-900 no-underline" data-testid="card-guide">📖 {t('scripture.read_guide')}</Link>}
        <ol data-testid="card-steps">
          <li className={row}><YellowMicDot /><span>1. {t('scripture.card_step_record')}</span></li>
          <li className={row}><ArrowDot /><span>2. {t('scripture.card_step_arrow')}</span></li>
          <li className={row}>{late ? <><YellowPill>{t('scripture.send_teaching')}</YellowPill><span>3. {t('scripture.card_step_send')}</span></> : <><YellowPill>{t('scripture.keep_short')}</YellowPill><span>3. {t('scripture.card_step_keep', { time })}</span></>}</li>
        </ol>
        {!late && <p className={`${row} border-t border-amber-200 pt-2`} data-testid="card-live"><MicDot /><span>{now ? t('scripture.card_now') : t('scripture.card_live', { time })}</span></p>}
        <button type="button" onClick={onStart} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-gold-400 py-3.5 text-[17px] font-black text-brand-900" data-testid="card-start">
          <LineIcon name="mic" className="h-5 w-5" /> {t('scripture.card_start')}
        </button>
        <button type="button" onClick={onClose} className="mt-1 w-full py-2.5 text-[15px] font-bold text-slate-600" data-testid="card-close">{t('common.close')}</button>
      </div>
    </div>
  );
}

/** A kept teaching, opened from the yellow microphone: listen, record again, check the written words. */
export function KeptTeachingSheet({ turn, onChanged, onClose }: { turn: MyTurn; onChanged: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  const when = useWhen();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : t('live.network'));
    }
  };
  return (
    <div className="fixed inset-0 z-[55] flex flex-col justify-end bg-black/40" role="dialog" aria-label={t('scripture.my_kept')} data-testid="kept-teaching">
      <div className="max-h-full overflow-y-auto rounded-t-3xl bg-white px-4 py-4 text-sm text-slate-900">
        <p className="text-[17px] font-black text-emerald-700" data-testid="my-turn-kept">✓ {t('scripture.recorded', { length: formatDuration(turn.keptMs ?? 0) })}</p>
        <p className="text-[14px] text-slate-700">{t('scripture.goes_at', { day: when.day(turn.startsAt), time: when.time(turn.startsAt) })}</p>
          {turn.words === 'writing' && <p className="mt-1 text-[13px] text-slate-700" data-testid="words-writing">⏳ {t('scripture.words_writing')}</p>}
          {turn.words === 'failed' && <p className="mt-1 text-[13px] text-slate-700" data-testid="words-failed">{t('scripture.words_failed')}</p>}
          {turn.words === 'checked' && <p className="mt-1 font-bold text-emerald-700" data-testid="words-checked">✓ {t('scripture.words_checked')}</p>}
          {(turn.words === 'ready' || turn.words === 'checked') && (
            <button type="button" onClick={() => setChecking(true)} className={turn.words === 'ready' ? 'mt-2 w-full rounded-2xl bg-gold-400 py-3 text-[16px] font-black text-brand-900' : 'mt-1 text-[13px] font-semibold text-brand-800 underline'} data-testid="words-open">
              ✏️ {t(turn.words === 'ready' ? 'scripture.words_check' : 'scripture.words_again')}
            </button>
          )}
          {checking && <TurnWords turnId={turn.id} onClose={() => setChecking(false)} onSaved={() => { setChecking(false); onChanged(); }} />}
          {url ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <audio controls autoPlay src={url} className="mt-1 w-full" />
          ) : (
            <span className="mt-1 flex gap-2">
              <button type="button" className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-brand-800 ring-1 ring-brand-200" onClick={() => void run(async () => setUrl((await api.get<{ url: string }>(`/api/scripture-turns/${turn.id}/voice-url`)).url))}>▶ {t('gathering.listen')}</button>
              <button type="button" className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-red-700 ring-1 ring-red-200" onClick={() => window.confirm(t('scripture.delete_confirm')) && void run(async () => { await api.delete(`/api/scripture-turns/${turn.id}/voice`); onChanged(); })} data-testid="my-turn-delete">↺ {t('scripture.again')}</button>
            </span>
          )}
        {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-2xl border-2 border-slate-200 py-3 text-[15px] font-bold text-slate-700" data-testid="kept-close">{t('common.close')}</button>
      </div>
    </div>
  );
}

/** The written words of a kept recording: the teacher reads them, corrects the wrong ones and saves. The questions are made from them. */
export function TurnWords({ turnId, onClose, onSaved }: { turnId: string; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [words, setWords] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api.get<{ words: string }>(`/api/scripture-turns/${turnId}/words`).then((r) => alive && setWords(r.words)).catch((e) => alive && setError(e instanceof ApiError && e.message ? e.message : t('live.network')));
    return () => { alive = false; };
  }, [turnId, t]);
  const listen = async () => {
    try {
      setUrl((await api.get<{ url: string }>(`/api/scripture-turns/${turnId}/voice-url`)).url);
    } catch {
      setError(t('live.network'));
    }
  };
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.put(`/api/scripture-turns/${turnId}/words`, { words });
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : t('live.network'));
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-white px-4 py-4" role="dialog" aria-label={t('scripture.words_check')} data-testid="turn-words">
      <p className="text-[20px] font-black text-brand-900">✏️ {t('scripture.words_check')}</p>
      <p className="text-[14px] text-slate-700">{t('scripture.words_help')}</p>
      {url
        // eslint-disable-next-line jsx-a11y/media-has-caption
        ? <audio controls autoPlay src={url} className="mt-2 w-full shrink-0" />
        : <button type="button" onClick={() => void listen()} className="mt-2 rounded-2xl border-2 border-brand-900 py-2 text-[15px] font-extrabold text-brand-900">▶ {t('gathering.listen')}</button>}
      {words === null ? (
        <p className="mt-3 flex-1 text-slate-500">{t('common.loading')}</p>
      ) : (
        <textarea value={words} onChange={(e) => setWords(e.target.value)} className="mt-2 min-h-0 w-full flex-1 resize-none rounded-xl border-2 border-slate-200 p-3 text-[17px] leading-relaxed text-slate-900" aria-label={t('scripture.words_check')} data-testid="words-text" />
      )}
      {error && <p role="alert" className="mt-2 text-[14px] text-red-700">{error}</p>}
      <button type="button" disabled={busy || !words?.trim()} onClick={() => void save()} className="mt-2 shrink-0 rounded-2xl bg-gold-400 py-3.5 text-[18px] font-black text-brand-900 disabled:opacity-60" data-testid="words-save">{busy ? t('groupChat.sending') : t('scripture.words_save')}</button>
      <button type="button" disabled={busy} onClick={onClose} className="mt-1.5 shrink-0 py-2 text-[14px] font-bold text-slate-600">{t('common.close')}</button>
    </div>
  );
}

/** What happens to a voice just recorded for a teaching. It covers the screen, so the button cannot be missed or hidden. */
export function TurnVoiceSheet({ turn, voice, kind = 'keep', uploadPath, onDone, onClose }: { turn: MyTurn; voice: RecordedVoice; kind?: VoiceKind; uploadPath: string; onDone: (posted: boolean) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const scripture = (i18n.language.startsWith('fr') && turn.scriptureFr) || turn.scripture;
  const when = useWhen();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [url] = useState(() => (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(voice.blob) : ''));
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  // Sent again after a cut: the file already up is not sent a second time.
  const uploaded = useRef<{ storageKey: string; mimeType: string; byteSize: number } | null>(null);
  const give = async () => {
    setBusy(true);
    setError('');
    try {
      uploaded.current ??= await uploadChatFile(uploadPath, voice.blob, `teaching-${Date.now()}.${extensionFor(voice.mime)}`);
      const u = uploaded.current;
      const r = await api.post<{ posted: boolean }>(`/api/scripture-turns/${turn.id}/voice`, { storageKey: u.storageKey, mimeType: u.mimeType, byteSize: u.byteSize, durationMs: Math.round(voice.ms) });
      onDone(r.posted);
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : t('scripture.send_failed'));
      setBusy(false);
    }
  };
  // Taught live: it goes at once, without a question.
  const sentAtOnce = useRef(false);
  useEffect(() => {
    if (kind !== 'now' || sentAtOnce.current) return;
    sentAtOnce.current = true;
    void give();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const atOnce = kind === 'now' || turn.live;
  const waiting = kind === 'now' && !error;
  return (
    <div className="fixed inset-0 z-[60] flex flex-col overflow-y-auto bg-white px-4 py-5 text-center" role="dialog" aria-label={t('scripture.recorded', { length: formatDuration(voice.ms) })} data-testid="turn-voice">
      <p className="text-[22px] font-black text-brand-900">✓ {t('scripture.recorded', { length: formatDuration(voice.ms) })}</p>
      <p className="text-[14px] text-slate-600">📖 {scripture || t('scripture.to_be_given')}</p>
      {waiting ? (
        <p className="mt-6 text-[18px] font-bold text-brand-900" data-testid="turn-sending">⏳ {t('scripture.sending_teaching')}</p>
      ) : (
        <>
          <p className="mt-1 text-[15px] font-bold text-amber-700">{t('scripture.not_sent_yet')}</p>
          {error && <p role="alert" className="mt-2 text-[14px] text-red-700">{error}</p>}
          <button type="button" disabled={busy} onClick={() => void give()} className="mt-4 w-full shrink-0 rounded-3xl bg-gold-400 py-5 text-[21px] font-black text-brand-900 disabled:opacity-60" data-testid="turn-give">
            {busy ? t('groupChat.sending') : atOnce ? t('scripture.send_teaching') : t('scripture.keep_for', { time: when.time(turn.startsAt) })}
          </button>
          {!atOnce && <p className="mt-1.5 text-[13px] text-slate-700">{t('scripture.goes_at', { day: when.day(turn.startsAt), time: when.time(turn.startsAt) })}</p>}
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          {url && <audio controls src={url} className="mt-4 w-full shrink-0" />}
          <button type="button" disabled={busy} onClick={onClose} className="mt-3 w-full shrink-0 rounded-2xl border-2 border-slate-200 py-3 text-[15px] font-bold text-slate-700" data-testid="turn-again">↺ {t('scripture.delete_again')}</button>
        </>
      )}
    </div>
  );
}
