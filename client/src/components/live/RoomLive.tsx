import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api';
import { liveApi, useLiveEvent, type SoundService } from '../../lib/liveEvent';
import { useLiveQuiet } from '../../lib/liveQuiet';
import { startLiveRecorder } from '../../lib/liveRecorder';
import { useLiveRoom } from '../../lib/useLiveRoom';
import { useMicFollowsHost } from '../../lib/useMicFollowsHost';
import { useCaptionSender } from '../../lib/useCaptionSender';
import { useCaptionChoice, useLiveCaptions } from '../../lib/useLiveCaptions';
import type { RoomInfo } from '../chat/GatheringCard';
import { CaptionPanel } from './CaptionPanel';
import { Face, HearButton, HostPanel, MyTurn } from './LiveViews';
import { formatDuration } from '../../lib/chatMedia';

// The live inside the Meditation and Prayer Room (server: lib/roomLive.ts). The National Coordinator turns it on to teach, off while people
// record what they understood, and on again: in our app (people raise a hand and speak too) or by YouTube (only the teacher speaks).

type Live = NonNullable<RoomInfo['live']>;
type TurnOn = (body: { by: 'app'; provider?: string } | { by: 'youtube'; link: string }) => Promise<void>;

/** A voice somebody recorded and sent while the live is on; the host chooses when everyone hears it. */
export interface SentVoice { id: string; name: string; durationMs: number; createdAt: string }
export interface RoomVoices {
  /** Opens the recorder, for someone whose network is too weak to speak in the live; null when they may not send one. */
  record: (() => void) | null;
  sent: SentVoice[];
  play: (id: string) => Promise<void>;
  /** The id of the voice everyone is hearing now. */
  playing: string | null;
}

export function RoomLive({ live, communityId, turnOn, turnOff, voices }: { live: Live; communityId: string; turnOn: TurnOn; turnOff: () => Promise<void>; voices?: RoomVoices }) {
  // Once someone has tapped to hear the live, the next "live on" of the evening starts by itself on their phone.
  const wanted = useRef(false);
  return (
    <>
      {live.canSwitch && (
        <LiveSwitch
          live={live}
          turnOff={turnOff}
          turnOn={(body) => {
            if (body.by === 'app') wanted.current = true;
            return turnOn(body);
          }}
        />
      )}
      {/* The teacher's own phone does not play the YouTube live: its sound would go back into the microphone. */}
      {live.youtube && !live.canSwitch && <YoutubeLive videoId={live.youtube} />}
      {live.youtube && !live.app && !live.canSwitch && voices?.record && <RecordButton record={voices.record} />}
      {live.app && <AppLive key={live.app.id} liveId={live.app.id} recorded={Boolean(live.app.recorded)} communityId={communityId} wanted={wanted} voices={voices} />}
    </>
  );
}

/** For anyone in the live who would rather record what they have to say, or whose network is too weak to speak. */
function RecordButton({ record }: { record: () => void }) {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={record} className="mt-3 w-full rounded-2xl border-2 border-white/35 px-4 py-3 text-[14px] font-extrabold" data-testid="live-record">
      🎤 {t('roomlive.record_send')}
      <small className="block text-[12.5px] font-bold opacity-75">{t('roomlive.record_send_sub')}</small>
    </button>
  );
}

function LiveSwitch({ live, turnOn, turnOff }: { live: Live; turnOn: TurnOn; turnOff: () => Promise<void> }) {
  const { t } = useTranslation();
  const on = live.app ? 'app' : live.youtube ? 'youtube' : null;
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [link, setLink] = useState(live.lastYoutube ? `https://youtu.be/${live.lastYoutube}` : '');
  const [services, setServices] = useState<SoundService[]>([]);
  const [service, setService] = useState('');
  useEffect(() => {
    liveApi.providers().then((r) => {
      setServices(r.providers.filter((p) => p.configured));
      setService(r.providers.find((p) => p.isDefault)?.id ?? '');
    }).catch(() => {});
  }, []);
  const [failed, setFailed] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setFailed('');
    try {
      await fn();
      setAsking(false);
    } catch (e) {
      setFailed(e instanceof ApiError && e.message ? e.message : t('live.network'));
    } finally {
      setBusy(false);
    }
  };
  const choice = 'w-full rounded-2xl px-3 py-3 text-left text-[15px] font-black disabled:opacity-50';
  return (
    <section className={`rounded-3xl border-2 p-3 ${on ? 'border-red-500 bg-red-600/15' : 'border-white/25 bg-white/[0.06]'}`} data-testid="live-switch">
      <div className="flex items-center justify-between">
        <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[13px] font-black tracking-wide ${on ? 'bg-red-600' : 'bg-white/15'}`} data-testid="live-switch-state">
          <i className={`h-2 w-2 rounded-full bg-white ${on ? 'animate-pulse' : 'opacity-50'}`} /> {t(on ? 'roomlive.on' : 'roomlive.off')}
        </span>
        <span className="text-[11px] font-bold text-indigo-200">{t('roomlive.only_you')}</span>
      </div>
      <p className="mt-2 text-[13px] leading-snug text-indigo-50">{t(on === 'app' ? 'roomlive.hint_app' : on === 'youtube' ? 'roomlive.hint_youtube' : 'roomlive.hint_off')}</p>
      <div className="mt-3 space-y-2">
        {on && (
          <button type="button" disabled={busy} onClick={() => void run(turnOff)} className={`${choice} bg-white text-center text-red-700`} data-testid="live-off">
            ⏹ {t('roomlive.btn_off')}
          </button>
        )}
        {on !== 'app' && (
          <div>
            <button type="button" disabled={busy} onClick={() => void run(() => turnOn({ by: 'app', ...(service ? { provider: service } : {}) }))} className={`${choice} ${on ? 'bg-white/15' : 'bg-red-600'}`} data-testid="live-on-app">
              🎙 {t('roomlive.btn_app')}
              <small className="block text-[12px] font-bold opacity-80">{t('roomlive.btn_app_sub')}</small>
            </button>
            {services.length > 1 && (
              <span className="mt-1.5 flex gap-1.5" role="radiogroup" aria-label={t('live.soundService')}>
                {services.map((s) => (
                  <button key={s.id} type="button" role="radio" aria-checked={service === s.id} onClick={() => setService(s.id)} className={`flex-1 rounded-lg px-1 py-1.5 text-[12.5px] font-extrabold ${service === s.id ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`}>
                    {s.label}
                  </button>
                ))}
              </span>
            )}
          </div>
        )}
        {on !== 'youtube' && (
          <button type="button" disabled={busy} aria-expanded={asking} onClick={() => setAsking((v) => !v)} className={`${choice} bg-white/15`} data-testid="live-on-youtube">
            ▶ {t('roomlive.btn_youtube')}
            <small className="block text-[12px] font-bold opacity-80">{t('roomlive.btn_youtube_sub')}</small>
          </button>
        )}
        {asking && on !== 'youtube' && (
          <form
            className="rounded-2xl bg-white/10 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => turnOn({ by: 'youtube', link: link.trim() }));
            }}
          >
            <label className="block text-[12.5px] font-bold text-indigo-100">
              {t('roomlive.link_label')}
              <input value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" placeholder="https://youtube.com/live/…" className="mt-1.5 w-full rounded-xl bg-white px-3 py-2.5 text-[14px] text-slate-900" data-testid="live-link" />
            </label>
            <button type="submit" disabled={busy || !link.trim()} className="mt-2 w-full rounded-xl bg-red-600 px-3 py-2.5 text-[14px] font-black disabled:opacity-40" data-testid="live-link-go">
              {t('roomlive.link_go')}
            </button>
          </form>
        )}
      </div>
      {failed && <p role="alert" className="mt-2 rounded-xl bg-rose-500/25 px-3 py-2 text-[13px] text-rose-100">{failed}</p>}
    </section>
  );
}

function YoutubeLive({ videoId }: { videoId: string }) {
  const { t } = useTranslation();
  // While this person records, the player is taken away: silent for certain, and it comes back where the live is then.
  const quiet = useLiveQuiet();
  return (
    <section className="sticky top-0 z-20 overflow-hidden rounded-2xl border-2 border-red-500 bg-[#0b1640]" data-testid="youtube-live">
      <div className="aspect-video w-full bg-black">
        {!quiet && <iframe
          src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`}
          title={t('roomlive.video_title')}
          className="h-full w-full border-0"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />}
      </div>
      <p className="flex items-center justify-between px-3 py-1.5 text-[12px] font-bold">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-extrabold">● {t('live.liveTag')}</span>
        <a href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noopener noreferrer" className="underline">{t('roomlive.open_youtube')}</a>
      </p>
    </section>
  );
}

function AppLive({ liveId, recorded, communityId, wanted, voices }: { liveId: string; recorded: boolean; communityId: string; wanted: { current: boolean }; voices?: RoomVoices }) {
  const { t, i18n } = useTranslation();
  const { state, refresh } = useLiveEvent(liveId, communityId);
  const sound = useLiveRoom();
  const quiet = useLiveQuiet();
  const { setQuiet } = sound;
  useEffect(() => setQuiet(quiet), [quiet, setQuiet]);
  // While this person records, their live microphone is off, so that only their own words are in the recording. Afterwards it is
  // back as it was (unless the host has muted them meanwhile).
  const offForRecording = useRef(false);
  useEffect(() => {
    if (quiet && sound.micOn) {
      offForRecording.current = true;
      void sound.setMic(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiet, sound.micOn]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [captionChoice, setCaptionChoice] = useCaptionChoice(i18n.language?.startsWith('fr') ? 'fr' : 'en');
  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      setNotice('');
      try {
        await fn();
      } catch (e) {
        setNotice(e instanceof ApiError ? e.message : t('live.network'));
      } finally {
        await refresh();
        setBusy(false);
      }
    },
    [refresh, t],
  );

  const isHost = state?.me.isHost ?? false;
  const connected = sound.status === 'connected';
  const maySpeak = isHost || (state ? !state.me.muted && (state.event.openMics === true || state.me.status === 'SPEAKING') : false);
  useEffect(() => {
    if (quiet || !offForRecording.current) return;
    offForRecording.current = false;
    if (maySpeak) void sound.setMic(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiet]);
  // The teacher's page records the live from the moment its sound is on until the live is off (then it goes on sending what is left).
  const [notRecording, setNotRecording] = useState(false);
  const heard = useRef(sound.heard);
  heard.current = sound.heard;
  const [soundCame, setSoundCame] = useState(false);
  useEffect(() => {
    if (connected) setSoundCame(true);
  }, [connected]);
  const record = recorded && isHost && soundCame;
  useEffect(() => {
    if (!record) return undefined;
    const stop = startLiveRecorder({
      tracks: () => heard.current(),
      send: (take, seq, piece) => liveApi.sendRecording(liveId, take, seq, piece),
      done: () => liveApi.recordingDone(liveId),
      onFailed: () => setNotRecording(true),
    });
    setNotRecording(stop === null);
    return stop ?? undefined;
  }, [record, liveId]);
  const lines = useLiveCaptions(liveId, communityId, connected && captionChoice !== 'off');
  useCaptionSender({ active: connected && sound.micOn && isHost, getTrack: sound.localTrack, send: (clip) => liveApi.sendCaption(liveId, clip) });

  const join = () =>
    run(async () => {
      wanted.current = true;
      const pass = await liveApi.join(liveId);
      await sound.join(pass, { speak: pass.role === 'host' || pass.openMics === true, freshPass: () => liveApi.join(liveId) });
    });
  const started = useRef(false);
  useEffect(() => {
    if (!wanted.current || started.current) return;
    started.current = true;
    void join();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Muted and given the word by the host, as on the live event's own page.
  useMicFollowsHost({ state, room: sound, connected, hold: quiet });
  useEffect(() => {
    if (!connected) return undefined;
    const here = () => void liveApi.here(liveId).catch(() => {});
    here();
    const timer = window.setInterval(here, 20_000);
    return () => window.clearInterval(timer);
  }, [connected, liveId]);

  // While a recording is played to everyone, the host's microphone is off (their phone's speaker would go back into it), then on again.
  const playing = voices?.playing ?? null;
  const offForPlaying = useRef(false);
  useEffect(() => {
    if (!isHost) return;
    if (playing && sound.micOn) {
      offForPlaying.current = true;
      void sound.setMic(false);
    } else if (!playing && offForPlaying.current) {
      offForPlaying.current = false;
      void sound.setMic(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, playing]);

  if (!state || state.event.status === 'ENDED') return null;
  const ev = state.event;
  const problem = notice || (sound.error === 'connect' ? t('live.connectError') : sound.error === 'mic' ? t('live.micError') : sound.error === 'provider' ? t('live.providerNotReady') : '');
  const alert = problem ? <p role="alert" className="mt-2 rounded-xl bg-rose-500/25 px-3 py-2 text-[13px] text-rose-100">{problem}</p> : null;
  const joinButton = (
    <button type="button" onClick={() => void join()} disabled={busy || sound.status === 'connecting'} className="mt-3 w-full rounded-2xl bg-gold-400 px-4 py-3.5 text-[17px] font-black text-brand-900 disabled:opacity-60" data-testid="room-live-join">
      {isHost ? '🎙' : '🎧'} {sound.status === 'connecting' ? t('live.connecting') : isHost ? t('roomlive.mic_on') : t('live.joinButton')}
    </button>
  );
  const recordedLine = recorded ? (
    <p className="mt-2 text-center text-[12.5px] font-bold text-indigo-100" data-testid="room-live-recorded">
      <span className="text-red-400">⏺</span> {t(isHost && notRecording ? 'roomlive.not_recorded' : 'roomlive.recorded')}
    </p>
  ) : null;
  const captions = <CaptionPanel lines={lines} choice={captionChoice} onChoice={setCaptionChoice} compact />;

  if (isHost) {
    return (
      <section className="rounded-3xl border border-red-500/60 bg-white/[0.05] py-1" data-testid="room-live-host">
        {connected ? <HostPanel inRoom state={state} eventId={liveId} run={run} busy={busy} room={sound} captions={captions} /> : <div className="p-3">{joinButton}</div>}
        {connected && sound.soundBlocked && <div className="px-3 pb-3"><HearButton room={sound} /></div>}
        {voices && voices.sent.length > 0 && (
          <div className="mx-4 mb-3 rounded-2xl bg-white/10 p-3" data-testid="live-sent">
            <p className="mb-1 text-[11px] font-extrabold uppercase tracking-wider text-white/70">{t('roomlive.sent')}</p>
            {voices.sent.map((v) => (
              <div key={v.id} className="flex items-center gap-2 py-1">
                <span className="min-w-0 flex-1 truncate font-bold">📼 {v.name} · {formatDuration(v.durationMs)}</span>
                <button type="button" disabled={busy || playing === v.id} onClick={() => void run(async () => { await liveApi.openMics(liveId, false); await voices.play(v.id); })} className="rounded-full bg-gold-400 px-3 py-1.5 text-[13px] font-black text-brand-900 disabled:opacity-60" data-testid="live-play">
                  {playing === v.id ? t('roomlive.playing') : `▶ ${t('roomlive.play_all')}`}
                </button>
              </div>
            ))}
          </div>
        )}
        {recordedLine && <div className="px-3 pb-3">{recordedLine}</div>}
        {alert && <div className="px-3 pb-3">{alert}</div>}
      </section>
    );
  }

  return (
    <section className="rounded-3xl border-2 border-red-500 bg-red-600/10 p-3" data-testid="room-live">
      <div className="flex items-center gap-3">
        <Face p={state.host} size={56} ring talking={sound.talking.has(state.host.personId)} />
        <div className="min-w-0 flex-1">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-extrabold tracking-wide"><i className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />{t('live.liveTag')}</span>
          <p className="mt-0.5 truncate text-[16px] font-black">{t('roomlive.member_live', { name: state.host.name })}</p>
        </div>
      </div>
      {recordedLine}
      {!connected ? (
        <>
          {joinButton}
          <p className="mt-1.5 text-center text-[12px] text-indigo-200">{t(ev.openMics ? 'live.joinHintOpen' : 'live.joinHint')}</p>
        </>
      ) : (
        <>
          <HearButton room={sound} />
          <div className="-mx-4">{captions}</div>
          <div className="mt-3"><MyTurn state={state} eventId={liveId} run={run} busy={busy} room={sound} /></div>
        </>
      )}
      {voices?.record && <RecordButton record={voices.record} />}
      {connected && state.me.status === 'CALLED' && (
        <div className="fixed inset-0 z-[80] flex flex-col justify-center bg-gradient-to-b from-brand-950 via-brand-800 to-brand-600 px-5" role="dialog" aria-modal="true" data-testid="room-live-turn">
          <MyTurn state={state} eventId={liveId} run={run} busy={busy} room={sound} />
          {alert}
        </div>
      )}
      {alert}
    </section>
  );
}
