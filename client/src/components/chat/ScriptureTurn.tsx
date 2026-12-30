import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import { extensionFor, formatDuration, uploadChatFile } from '../../lib/chatMedia';

// A member's own next scripture teaching in this group (server: lib/scriptureTurns.ts). The strip at the top of the chat is on their own screen
// only; they record with the chat's ordinary microphone, and then choose: keep it for their time, or (at their time) send it at once.

export interface MyTurn { id: string; startsAt: string; scripture: string; scriptureFr?: string | null; guidance: string | null; kept: boolean; keptMs: number | null; guide?: boolean; live: boolean; maxMs: number }
export interface RecordedVoice { blob: Blob; mime: string; ms: number }

/** A voice shorter than this is a word to the group, not the teaching: nothing is asked. */
export const TEACHING_FROM_MS = 30_000;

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

export function MyTurnStrip({ turn, onChanged }: { turn: MyTurn; onChanged: () => void }) {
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
  return (
    <div className="border-b-2 border-gold-400 bg-amber-50 px-4 py-2.5 text-sm text-slate-900" data-testid="my-turn">
      <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-700">{t('scripture.only_you_see')}</p>
      <p className="text-[15px] font-extrabold text-brand-900">📖 {scripture || t('scripture.to_be_given')}</p>
      <p>{t('scripture.you_teach', { day: when.day(turn.startsAt), time: when.time(turn.startsAt) })}</p>
      {turn.guidance && <p className="mt-1 whitespace-pre-line text-slate-700">{turn.guidance}</p>}
      {turn.guide && <Link to={`/member/scripture-guide/${turn.id}`} className="mt-1.5 inline-block rounded-full bg-brand-900 px-4 py-2 text-sm font-bold text-white no-underline" data-testid="my-turn-guide">📖 {t('scripture.read_guide')}</Link>}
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
        <p className="mt-0.5 font-semibold text-brand-800">🎙 {t(turn.live ? 'scripture.record_now' : 'scripture.record_below')}</p>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}

/** What to do with the voice just recorded, while a teaching of one's own is waiting. */
export function TurnVoiceSheet({ turn, voice, uploadPath, onDone, onOrdinary, onClose }: { turn: MyTurn; voice: RecordedVoice; uploadPath: string; onDone: (posted: boolean) => void; onOrdinary?: () => void; onClose: () => void }) {
  const { t } = useTranslation();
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
  return (
    <div className="mb-2 rounded-3xl border-2 border-gold-400 bg-white p-3.5 shadow-lg" role="dialog" aria-label={t('scripture.recorded', { length: formatDuration(voice.ms) })} data-testid="turn-voice">
      <p className="text-[16px] font-extrabold text-brand-900">{t('scripture.recorded', { length: formatDuration(voice.ms) })}</p>
      <p className="text-[13px] text-slate-600">📖 {turn.scripture || t('scripture.to_be_given')}</p>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      {url && <audio controls src={url} className="mt-2 w-full" />}
      {error && <p role="alert" className="mt-2 text-[13px] text-red-700">{error}</p>}
      <button type="button" disabled={busy} onClick={() => void give()} className="mt-2.5 w-full rounded-2xl bg-gold-400 py-3 text-[16px] font-black text-brand-900 disabled:opacity-60" data-testid="turn-give">
        {busy ? t('groupChat.sending') : turn.live ? t('scripture.send_teaching') : t('scripture.keep_for', { time: when.time(turn.startsAt) })}
      </button>
      <button type="button" disabled={busy} onClick={onClose} className="mt-2 w-full rounded-2xl border-2 border-slate-200 py-2.5 text-[14px] font-bold text-slate-700" data-testid="turn-again">↺ {t('scripture.delete_again')}</button>
      {onOrdinary && <button type="button" disabled={busy} onClick={onOrdinary} className="mt-2 w-full py-1.5 text-[13px] font-semibold text-slate-500 underline" data-testid="turn-ordinary">{t('scripture.ordinary')}</button>}
    </div>
  );
}
