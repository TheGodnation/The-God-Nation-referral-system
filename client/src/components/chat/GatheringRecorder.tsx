import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuietWhile } from '../../lib/liveQuiet';
import { api, ApiError } from '../../lib/api';
import { baseMime, extensionFor, formatDuration, pickRecorderMime, uploadChatFile } from '../../lib/chatMedia';
import { chatBitrate, enhanceMic, explainMicProblem, micProblemKey, openMic, reportMicProblem, startRecorder, type EnhancedMic } from '../../lib/voiceCapture';
import type { GatheringInfo } from './GatheringCard';

// The sheet for one's sharing on a gathering's card: record in one's own language (2 to 3 minutes), the other language if one
// can, listen, record again, then send. Nothing is translated: each listener taps the language they understand.

type Lang = 'en' | 'fr';

interface Clip {
  blob: Blob;
  mime: string;
  durationMs: number;
  url: string;
}

const MIN_MS = 3000;

/**
 * mode 'light' / 'correction': a leader answers one sharing (target): it plays right after it (or now, if chosen); like a word,
 * in English and/or French. A leader's items are never joined with anything.
 *
 * mode 'sharing': a member's sharing: the language is chosen first (two big buttons: some people follow the link of one language
 * and speak the other), then the recording, the other language being optional. mode 'word' / 'closing': a leader's word or closing
 * word, in English and/or French, with written words if wished.
 */
export function GatheringRecorder({ info, onClose, onSent, mode = 'sharing', target }: { info: GatheringInfo; onClose: () => void; onSent: (next: GatheringInfo) => void; mode?: 'sharing' | 'word' | 'closing' | 'light' | 'correction' | 'welcome' | 'guide' | 'direction' | 'teaching' | 'prayercall'; target?: { id: string; name: string } }) {
  useQuietWhile(true);
  const { t, i18n } = useTranslation();
  const appLang: Lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  // A sharing: the speaker says which language they speak (nothing is guessed); a word: both blocks, the app's language first.
  const [chosen, setChosen] = useState<Lang | null>(mode === 'sharing' ? null : appLang);
  const own: Lang = chosen ?? appLang;
  const order: Lang[] = own === 'fr' ? ['fr', 'en'] : ['en', 'fr'];
  const leaderMode = mode !== 'sharing';
  const [clips, setClips] = useState<Partial<Record<Lang, Clip>>>({});
  const [active, setActive] = useState<Lang | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [listening, setListening] = useState<Lang | null>(null);
  const [note, setNote] = useState(leaderMode ? '' : info.isFounder ? info.founderWord?.note ?? '' : '');
  const [sending, setSending] = useState(false);
  // When a leader's word plays: now for everyone, or after what is playing (a light or a correction: right after its sharing).
  const [when, setWhen] = useState<'now' | 'next' | 'after'>(mode === 'light' || mode === 'correction' ? 'after' : 'now');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const enhancedRef = useRef<EnhancedMic | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipsRef = useRef(clips);
  clipsRef.current = clips;

  // Everything is let go when the sheet closes: the microphone, the timer, the playback and the recordings kept in memory.
  useEffect(
    () => () => {
      if (timerRef.current) clearInterval(timerRef.current);
      const rec = recRef.current;
      if (rec) {
        rec.onstop = null;
        if (rec.state !== 'inactive') rec.stop();
      }
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      enhancedRef.current?.close();
      audioRef.current?.pause();
      Object.values(clipsRef.current).forEach((c) => c && URL.revokeObjectURL(c.url));
    },
    [],
  );

  const langName = (l: Lang) => (l === 'en' ? t('gathering.english') : t('gathering.french'));

  async function start(lang: Lang) {
    setError(null);
    setNotice(null);
    stopListening();
    const mime = pickRecorderMime('audio');
    if (!navigator.mediaDevices?.getUserMedia || !mime) {
      setError(t('gathering.no_recording'));
      return;
    }
    let stream: MediaStream;
    try {
      stream = await openMic();
    } catch (err) {
      const { problem, permission } = await explainMicProblem(err);
      setError(t(micProblemKey(problem)));
      reportMicProblem(err, 'chat', permission);
      return;
    }
    const enhanced = enhanceMic(stream);
    enhancedRef.current = enhanced;
    streamRef.current = stream;
    chunksRef.current = [];
    let rec: MediaRecorder;
    try {
      rec = startRecorder(enhanced.stream, { mimeType: mime, audioBitsPerSecond: chatBitrate() }, (e) => e.data.size > 0 && chunksRef.current.push(e.data));
    } catch (err) {
      stream.getTracks().forEach((tr) => tr.stop());
      enhanced.close();
      setError(t('groupChat.mic_busy'));
      reportMicProblem(err, 'chat');
      return;
    }
    recRef.current = rec;
    startedRef.current = Date.now();
    setElapsed(0);
    setActive(lang);
    timerRef.current = setInterval(() => {
      const ms = Date.now() - startedRef.current;
      setElapsed(ms);
      // The limit stops the recording by itself (with a word), and keeps what was said.
      if (ms >= info.maxMs - 10_000) stop(lang, true);
    }, 250);
  }

  function stop(lang: Lang, limit = false) {
    const rec = recRef.current;
    if (!rec) return;
    recRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    const durationMs = Date.now() - startedRef.current;
    const mime = baseMime(rec.mimeType || 'audio/webm');
    rec.onstop = () => {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
      enhancedRef.current?.close();
      enhancedRef.current = null;
      setActive(null);
      if (durationMs < MIN_MS) {
        setError(t('gathering.too_short'));
        return;
      }
      const blob = new Blob(chunksRef.current, { type: mime });
      setClips((prev) => {
        const old = prev[lang];
        if (old) URL.revokeObjectURL(old.url);
        return { ...prev, [lang]: { blob, mime, durationMs, url: URL.createObjectURL(blob) } };
      });
      if (limit) setNotice(t('gathering.limit_reached', { time: formatDuration(durationMs) }));
    };
    if (rec.state !== 'inactive') rec.stop();
    else rec.onstop?.(new Event('stop'));
  }

  function stopListening() {
    audioRef.current?.pause();
    audioRef.current = null;
    setListening(null);
  }

  function listen(lang: Lang) {
    const clip = clips[lang];
    if (!clip) return;
    if (listening === lang) return stopListening();
    stopListening();
    const audio = new Audio(clip.url);
    audioRef.current = audio;
    audio.onended = () => setListening(null);
    setListening(lang);
    void audio.play().catch(() => setListening(null));
  }

  function again(lang: Lang) {
    stopListening();
    setClips((prev) => {
      const old = prev[lang];
      if (old) URL.revokeObjectURL(old.url);
      const next = { ...prev };
      delete next[lang];
      return next;
    });
    void start(lang);
  }

  async function send() {
    if (!clips.en && !clips.fr) {
      setError(t('gathering.need_one'));
      return;
    }
    stopListening();
    setSending(true);
    setError(null);
    try {
      const authorize = `/api/communities/${info.communityId}/attachments/authorize`;
      const up = async (lang: Lang) => {
        const c = clips[lang];
        if (!c) return null;
        const r = await uploadChatFile(authorize, c.blob, `sharing-${lang}.${extensionFor(c.mime)}`);
        return { storageKey: r.storageKey, mimeType: r.mimeType, byteSize: r.byteSize, durationMs: Math.round(c.durationMs) };
      };
      const [en, fr] = await Promise.all([up('en'), up('fr')]);
      const next = leaderMode
        ? await api.post<GatheringInfo>(`/api/gatherings/${info.eventId}/words`, {
            kind: mode === 'closing' ? 'CLOSING' : mode === 'light' ? 'LIGHT' : mode === 'correction' ? 'CORRECTION' : mode === 'welcome' ? 'WELCOME' : mode === 'guide' ? 'GUIDE' : mode === 'direction' ? 'DIRECTION' : mode === 'teaching' ? 'TEACHING' : mode === 'prayercall' ? 'PRAYER_CALL' : 'WORD',
            en,
            fr,
            note,
            ...(mode === 'light' || mode === 'correction' ? { targetSharingId: target?.id, play: when } : mode === 'word' ? { play: when } : {}),
          })
        : await api.post<GatheringInfo>(`/api/gatherings/${info.eventId}/sharings`, { en, fr, ...(info.isFounder ? { note } : {}) });
      onSent(next);
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      setSending(false);
    }
  }

  const prayer = info.kind === 'PRAYER';
  const title = mode === 'prayercall' ? t('room.call_title') : mode === 'direction' ? t('room.direction_title') : mode === 'teaching' ? t('room.teaching_title') : mode === 'welcome' ? t('room.welcome_title') : mode === 'guide' ? t('room.guide_title') : mode === 'closing' ? t('room.closing_title') : mode === 'word' ? t('room.word_title') : mode === 'light' ? t('room.light_title') : mode === 'correction' ? t('room.correct_title') : t(prayer ? 'gathering.sheet_title_prayer' : 'gathering.sheet_title_meditation');
  const sub = mode === 'prayercall' ? t('room.call_sub') : mode === 'direction' ? t('room.direction_sub') : mode === 'teaching' ? t('room.teaching_sub') : mode === 'welcome' ? t('room.welcome_sub') : mode === 'guide' ? t('room.guide_sub') : mode === 'closing' ? t('room.closing_sub') : mode === 'word' ? t('room.word_sub') : mode === 'light' ? t('room.light_sub', { name: target?.name ?? '' }) : mode === 'correction' ? t('room.correct_sub', { name: target?.name ?? '' }) : t('gathering.sheet_sub');
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label={t('gathering.close')} className="absolute inset-0 bg-slate-900/45" onClick={() => !active && !sending && onClose()} />
      <div className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-[22px] bg-white px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3" data-testid="gathering-recorder">
        <div className="mx-auto mb-2.5 h-[5px] w-[42px] rounded-full bg-slate-300" />
        <h4 className="text-center text-[16px] font-bold text-slate-900">{title}</h4>
        <p className="mt-0.5 text-center text-[12.5px] text-slate-500">{sub}</p>

        {chosen === null && (
          <div className="mt-4 space-y-3" data-testid="choose-language">
            <p className="text-center text-[13.5px] font-bold text-slate-800">{t('room.which_language')}</p>
            {(appLang === 'fr' ? (['fr', 'en'] as const) : (['en', 'fr'] as const)).map((l) => (
              <button key={l} type="button" className="flex w-full items-center justify-center gap-3 rounded-2xl bg-brand-700 py-4 text-[17px] font-extrabold text-white active:scale-[0.99]" onClick={() => setChosen(l)} data-testid={`speak-${l}`}>
                {l === 'en' ? '🇬🇧 I speak in English' : '🇫🇷 Je parle en français'}
              </button>
            ))}
          </div>
        )}
        {chosen !== null && (<>

        {order.map((lang, i) => {
          const clip = clips[lang];
          const recordingHere = active === lang;
          return (
            <div key={lang} className={`mt-3.5 rounded-2xl border p-3 ${i === 1 && !clip ? 'border-dashed' : ''} border-slate-200`} data-testid={`recorder-${lang}`}>
              <div className="flex items-center justify-between text-[13.5px] font-extrabold text-slate-900">
                <span>
                  {lang === 'en' ? '🇬🇧' : '🇫🇷'} {langName(lang)} {i === 1 && <small className="font-semibold text-slate-500">{t('gathering.optional')}</small>}
                </span>
                {clip && !recordingHere && <span className="text-emerald-600">✓ {t('gathering.recorded', { time: formatDuration(clip.durationMs) })}</span>}
              </div>
              {recordingHere ? (
                <div className="mt-2.5">
                  <p className="flex items-center gap-2 text-[13px] font-bold text-red-700" aria-live="polite">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
                    {t('gathering.recording', { time: `${formatDuration(elapsed)} / ${formatDuration(info.maxMs - 10_000)}` })}
                  </p>
                  <button type="button" className="mt-2 w-full rounded-xl bg-red-600 py-2.5 text-[13.5px] font-extrabold text-white" onClick={() => stop(lang)} data-testid={`stop-${lang}`}>
                    ■ {t('gathering.stop')}
                  </button>
                </div>
              ) : clip ? (
                <div className="mt-2.5 flex gap-2">
                  <button type="button" className="flex-1 rounded-xl bg-slate-100 py-2.5 text-[13.5px] font-extrabold text-slate-700" onClick={() => listen(lang)} disabled={sending}>
                    {listening === lang ? `■ ${t('gathering.stop_listening')}` : `▶ ${t('gathering.listen')}`}
                  </button>
                  <button type="button" className="flex-1 rounded-xl bg-slate-100 py-2.5 text-[13.5px] font-extrabold text-slate-700" onClick={() => again(lang)} disabled={sending || active !== null}>
                    ↺ {t('gathering.record_again')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="mt-2.5 w-full rounded-xl bg-red-600 py-2.5 text-[13.5px] font-extrabold text-white disabled:opacity-50"
                  onClick={() => void start(lang)}
                  disabled={sending || active !== null}
                  data-testid={`record-${lang}`}
                >
                  ● {t('gathering.record_in', { lang: langName(lang) })}
                </button>
              )}
            </div>
          );
        })}

        {(mode === 'word' || mode === 'light' || mode === 'correction') && (
          <div className="mt-3.5" data-testid="when-play">
            <p className="text-[12.5px] font-bold text-slate-700">{t('room.when_title')}</p>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5" role="radiogroup">
              {(mode === 'word' ? (['now', 'next'] as const) : (['after', 'now'] as const)).map((w) => (
                <button key={w} type="button" role="radio" aria-checked={when === w} className={`rounded-xl px-2 py-2.5 text-[12.5px] font-extrabold ${when === w ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700'}`} onClick={() => setWhen(w)} data-testid={`when-${w}`}>
                  {t(w === 'now' ? 'room.when_now' : w === 'next' ? 'room.when_next' : 'room.when_after')}
                </button>
              ))}
            </div>
          </div>
        )}

        {(info.isFounder || leaderMode) && (
          <label className="mt-3.5 block text-[13px] font-semibold text-slate-700">
            {t('gathering.note_label')}
            <textarea className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-[14px]" rows={4} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        )}

        {notice && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">{notice}</p>}
        {error && (
          <p role="alert" className="mt-3 text-[12.5px] text-red-700">
            {error}
          </p>
        )}
        <button
          type="button"
          className="mt-3.5 w-full rounded-full bg-blue-700 py-3 text-[15px] font-extrabold text-white disabled:opacity-50"
          onClick={() => void send()}
          disabled={sending || active !== null || (!clips.en && !clips.fr)}
          data-testid="gathering-send"
        >
          {sending ? t('gathering.sending') : mode === 'welcome' || mode === 'guide' || mode === 'direction' || mode === 'teaching' || mode === 'prayercall' ? t('room.send_everyone') : mode === 'closing' ? t('room.send_closing') : mode === 'word' ? t('room.send_word') : mode === 'light' ? t('room.send_light') : mode === 'correction' ? t('room.send_correct') : t('gathering.send')}
        </button>
        </>)}
        <button type="button" className="mt-2 w-full py-2 text-[13.5px] font-semibold text-slate-500" onClick={onClose} disabled={sending || active !== null}>
          {t('gathering.close')}
        </button>
      </div>
    </div>
  );
}
