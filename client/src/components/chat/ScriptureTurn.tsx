import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { LineIcon } from './icons';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { extensionFor, formatDuration, uploadChatFile } from '../../lib/chatMedia';

// A member's own next scripture teaching in this group (server: lib/scriptureTurns.ts). The strip at the top of the chat is on their own screen
// only. Two buttons, kept apart: the yellow "Record and keep" records ahead (nothing is sent until their time), and the chat's ordinary
// microphone is for teaching live at their time (it goes to the group as soon as they tap the arrow).

export interface MyTurn { id: string; startsAt: string; scripture: string; scriptureFr?: string | null; guidance: string | null; kept: boolean; keptMs: number | null; guide?: boolean; live: boolean; maxMs: number }
export interface RecordedVoice { blob: Blob; mime: string; ms: number }

/** The shortest teaching the server takes. */
export const TEACHING_FROM_MS = 30_000;
/** With the ordinary microphone, from this long a voice is surely the teaching. */
export const TEACHING_SURE_MS = 2 * 60_000;
const EARLY_MS = 15 * 60_000;
const AT_THE_TIME_MS = 2 * 60 * 60_000;

/** keep: from the yellow button. now: taught live, sent at once. ask: it could be an ordinary message, so they say which. */
export type VoiceKind = 'keep' | 'now' | 'ask';

/** From 15 minutes before their time until 2 hours after: the ordinary microphone is their teaching. */
export function atTheTime(turn: MyTurn, now = Date.now()): boolean {
  const start = Date.parse(turn.startsAt);
  return now >= start - EARLY_MS && now <= start + AT_THE_TIME_MS;
}

/** What a voice recorded with the ordinary microphone is, while a teaching is waiting; null: an ordinary message. */
export function ordinaryMicKind(turn: MyTurn, ms: number, now = Date.now()): VoiceKind | null {
  if (ms < TEACHING_FROM_MS) return null;
  if (atTheTime(turn, now)) return ms >= TEACHING_SURE_MS ? 'now' : 'ask';
  // Later than their time they may still teach (a day); ahead of it, only a long voice is asked about.
  if (turn.live) return 'ask';
  return ms >= TEACHING_SURE_MS ? 'ask' : null;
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
export const ArrowDot = () => <span aria-hidden="true" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-800 text-lg font-black text-white">↑</span>;
export const YellowPill = ({ children }: { children: ReactNode }) => <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gold-400 px-2.5 py-1.5 text-xs font-black text-brand-900">{children}</span>;

export function MyTurnStrip({ turn, onChanged, onRecord }: { turn: MyTurn; onChanged: () => void; onRecord?: () => void }) {
  const { t, i18n } = useTranslation();
  const scripture = (i18n.language.startsWith('fr') && turn.scriptureFr) || turn.scripture;
  const when = useWhen();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError && e.message ? e.message : t('live.network'));
    }
  };
  const ahead = !turn.kept && !turn.live;
  const guide = turn.guide && <Link to={`/member/scripture-guide/${turn.id}`} className="mt-2 block rounded-2xl border-2 border-brand-900 py-2 text-center text-sm font-extrabold text-brand-900 no-underline" data-testid="my-turn-guide">📖 {t('scripture.read_guide')}</Link>;
  return (
    <div className="max-h-[60vh] overflow-y-auto border-b-2 border-gold-400 bg-amber-50 px-4 py-2.5 text-sm text-slate-900" data-testid="my-turn">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-700">{t('scripture.only_you_see')}</p>
      <p className="text-[15px] font-extrabold text-brand-900">📖 {scripture || t('scripture.to_be_given')}</p>
      <p>{t('scripture.you_teach', { day: when.day(turn.startsAt), time: when.time(turn.startsAt) })}</p>
      {turn.guidance && <p className="mt-1 whitespace-pre-line text-slate-700">{turn.guidance}</p>}
      {ahead && onRecord && (
        <button type="button" onClick={onRecord} className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-gold-400 px-3 py-3 text-[16px] font-black text-brand-900" data-testid="my-turn-record">
          <LineIcon name="mic" className="h-5 w-5" /> {t('scripture.record_keep', { time: when.time(turn.startsAt) })}
        </button>
      )}
      {guide}
      {ahead && onRecord && (
        <>
          <ol className="mt-2 space-y-1.5" data-testid="my-turn-steps">
            <li className="flex items-center gap-2"><YellowPill><LineIcon name="mic" className="h-4 w-4" /></YellowPill><span className="font-semibold">1. {t('scripture.step_record')}</span></li>
            <li className="flex items-center gap-2"><ArrowDot /><span className="font-semibold">2. {t('scripture.step_arrow')}</span></li>
            <li className="flex items-center gap-2"><YellowPill>{t('scripture.keep_short')}</YellowPill><span className="font-semibold">3. {t('scripture.step_keep')}</span></li>
          </ol>
          <p className="mt-2 flex items-center gap-2 border-t border-amber-200 pt-2 text-[13px]"><MicDot /><span>{t('scripture.live_below', { time: when.time(turn.startsAt) })}</span></p>
        </>
      )}
      {turn.kept ? (
        <div className="mt-1.5">
          <p className="font-bold text-emerald-700" data-testid="my-turn-kept">✓ {t('scripture.kept', { length: formatDuration(turn.keptMs ?? 0), time: when.time(turn.startsAt) })}</p>
          {url ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption
            <audio controls autoPlay src={url} className="mt-1 w-full" />
          ) : (
            <span className="mt-1 flex gap-2">
              <button type="button" className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-brand-800 ring-1 ring-brand-200" onClick={() => void run(async () => setUrl((await api.get<{ url: string }>(`/api/scripture-turns/${turn.id}/voice-url`)).url))}>▶ {t('gathering.listen')}</button>
              <button type="button" className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-red-700 ring-1 ring-red-200" onClick={() => window.confirm(t('scripture.delete_confirm')) && void run(async () => { await api.delete(`/api/scripture-turns/${turn.id}/voice`); onChanged(); })} data-testid="my-turn-delete">↺ {t('scripture.again')}</button>
            </span>
          )}
        </div>
      ) : (
        turn.live && <p className="mt-2 flex items-center gap-2 font-semibold text-brand-800" data-testid="my-turn-now"><MicDot /><span>{t('scripture.record_now')}</span></p>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

/** What happens to a voice just recorded for a teaching. It covers the screen, so the button cannot be missed or hidden. */
export function TurnVoiceSheet({ turn, voice, kind = 'ask', uploadPath, onDone, onOrdinary, onClose }: { turn: MyTurn; voice: RecordedVoice; kind?: VoiceKind; uploadPath: string; onDone: (posted: boolean) => void; onOrdinary?: () => void; onClose: () => void }) {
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
          {kind === 'ask' && onOrdinary && <button type="button" disabled={busy} onClick={onOrdinary} className="mt-auto shrink-0 pt-5 text-[13px] font-semibold text-slate-500 underline" data-testid="turn-ordinary">{t('scripture.ordinary')}</button>}
        </>
      )}
    </div>
  );
}
