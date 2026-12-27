import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { formatDuration } from '../../lib/chatMedia';
import { useListeningWhile, useLiveQuiet } from '../../lib/liveQuiet';
import type { LiveTeaching } from '../chat/GatheringCard';

// The live teachings of the evening, first to last, for whoever did not take part: the sound kept by the app, or the YouTube video.
// They are long, so they play as they come (never waiting for the whole of it) with the phone's own player: start, pause, move.

export function LiveTeachings({ eventId, items, onRemove }: { eventId: string; items: LiveTeaching[]; onRemove?: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const time = (iso: string) => new Date(iso).toLocaleTimeString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
  return (
    <section className="rounded-2xl bg-white/[0.08] p-3" data-testid="live-teachings">
      <p className="text-[15px] font-extrabold">🎧 {t('roomlive.teachings')}</p>
      <p className="mb-2 text-[12px] text-indigo-200">{t('roomlive.teachings_help')}</p>
      <ul className="space-y-2">
        {items.map((r) => (
          <li key={r.id} className="rounded-xl bg-white/[0.08] p-2.5" data-testid={`live-teaching-${r.part}`}>
            <div className="flex items-center gap-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-extrabold">{t('roomlive.teaching_part', { n: r.part })}</span>
                <span className="block text-[12px] text-indigo-200">
                  {time(r.createdAt)}
                  {r.videoId ? ' · YouTube' : r.durationMs ? ` · ${formatDuration(r.durationMs)}` : ''}
                </span>
              </span>
              {r.ready ? (
                open !== r.id && (
                  <button type="button" onClick={() => setOpen(r.id)} className="rounded-full bg-gold-400 px-4 py-2 text-[13.5px] font-black text-brand-900">
                    ▶ {t(r.videoId ? 'roomlive.watch' : 'roomlive.listen')}
                  </button>
                )
              ) : (
                <span className="text-[12px] font-bold text-indigo-200">{t('roomlive.preparing')}</span>
              )}
              {onRemove && (
                <button type="button" aria-label={t('gathering.remove')} className="px-1 text-[13px] text-indigo-300" onClick={() => window.confirm(t('roomlive.remove_confirm')) && onRemove(r.id)}>
                  ✕
                </button>
              )}
            </div>
            {open === r.id && (r.videoId ? <Video videoId={r.videoId} title={t('roomlive.teaching_part', { n: r.part })} /> : <Sound link={`/api/gatherings/${eventId}/recordings/${r.id}/url`} title={t('roomlive.teaching_part', { n: r.part })} />)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Video({ videoId, title }: { videoId: string; title: string }) {
  useListeningWhile(true);
  const quiet = useLiveQuiet();
  return (
    <div className="mt-2 aspect-video w-full overflow-hidden rounded-xl bg-black">
      {!quiet && <iframe src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`} title={title} className="h-full w-full border-0" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />}
    </div>
  );
}

function Sound({ link, title }: { link: string; title: string }) {
  const { t } = useTranslation();
  const el = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastTry = useRef(0);
  const quiet = useLiveQuiet();
  useListeningWhile(playing);
  /** Gets a link (it is good for a while only) and plays from `at`. */
  const play = async (at: number) => {
    lastTry.current = Date.now();
    setFailed(false);
    try {
      const { url } = await api.get<{ url: string }>(link);
      const a = el.current;
      if (!a) return;
      a.src = url;
      if (at > 0) a.currentTime = at;
      await a.play().catch(() => {});
    } catch {
      setFailed(true);
    }
  };
  useEffect(() => {
    void play(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link]);
  // The person starts recording something of their own: this would be in it.
  useEffect(() => {
    if (quiet) el.current?.pause();
  }, [quiet]);
  return (
    <div className="mt-2">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio
        ref={el}
        controls
        preload="none"
        aria-label={title}
        className="w-full"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => {
          setPlaying(false);
          // The link had grown old in the middle of a long teaching: a new one, from the same place. Not again and again.
          if (Date.now() - lastTry.current > 20_000) void play(el.current?.currentTime ?? 0);
          else setFailed(true);
        }}
      />
      {failed && (
        <button type="button" className="mt-1 w-full rounded-lg bg-white/10 py-2 text-[13px] font-bold" onClick={() => void play(el.current?.currentTime ?? 0)}>
          {t('room.try_again')}
        </button>
      )}
    </div>
  );
}
