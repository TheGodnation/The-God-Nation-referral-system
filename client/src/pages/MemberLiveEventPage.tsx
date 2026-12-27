import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';
import { liveApi, useLiveEvent, type LiveState } from '../lib/liveEvent';
import { useLiveRoom } from '../lib/useLiveRoom';
import { useCaptionSender } from '../lib/useCaptionSender';
import { useCaptionChoice, useLiveCaptions } from '../lib/useLiveCaptions';
import { CaptionPanel } from '../components/live/CaptionPanel';
import { CalledView, Face, HearButton, HostPanel, OwnMic, Ring, SpeakingView, clock, type Run } from '../components/live/LiveViews';

// The live event screen (design: docs/live-events/design.html). Listening while the host speaks; with the door open a member raises a hand,
// waits in a visible line and, when called, taps "Start speaking" for a limited turn. The host has the control panel. The server decides
// who may speak; this screen only shows it and switches this person's microphone on when the server has given them the turn.

export function MemberLiveEventPage() {
  const { t, i18n } = useTranslation();
  const { eventId = '' } = useParams();
  const navigate = useNavigate();
  const { state, error, refresh, secondsLeft, startLeft } = useLiveEvent(eventId);
  const room = useLiveRoom();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const warned = useRef<string | null>(null);
  const [captionChoice, setCaptionChoice] = useCaptionChoice(i18n.language?.startsWith('fr') ? 'fr' : 'en');

  const say = useCallback((e: unknown) => setNotice(e instanceof ApiError ? e.message : t('live.network', 'The network is slow. Please try again.')), [t]);
  const run = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true);
      setNotice('');
      try {
        await fn();
        await refresh();
      } catch (e) {
        say(e);
        void refresh();
      } finally {
        setBusy(false);
      }
    },
    [refresh, say],
  );

  const isHost = state?.me.isHost ?? false;
  const speakingMe = !!state && state.speaking?.personId === state.me.personId;
  const connected = room.status === 'connected';
  const captionLines = useLiveCaptions(eventId, state?.event.communityId, connected && captionChoice !== 'off');
  // The host's voice, or the voice of the person whose turn it is, is sent in short clips for the captions.
  useCaptionSender({ active: connected && room.micOn && (isHost || speakingMe), getTrack: room.localTrack, send: (clip) => liveApi.sendCaption(eventId, clip) });

  // The microphone follows the server: on for the host, and for whoever's turn it is; off for everyone else.
  useEffect(() => {
    if (!connected || !state) return;
    if (isHost) return; // the host's microphone is only changed by the host's own mute button
    if (state.event.openMics) return; // their own to switch while every microphone is open
    if (speakingMe && !room.micOn) void room.setMic(true);
    if (!speakingMe && room.micOn) void room.setMic(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, speakingMe, isHost, state?.speaking?.handId, state?.event.openMics]);

  // Tells the server this person is here, listening (it shows the host who is in the room, whichever sound service is used).
  useEffect(() => {
    if (!connected) return undefined;
    void liveApi.here(eventId).catch(() => {});
    const timer = window.setInterval(() => void liveApi.here(eventId).catch(() => {}), 20_000);
    return () => window.clearInterval(timer);
  }, [connected, eventId]);

  // A short buzz when the 30-second warning begins (phones that allow it).
  const mine = speakingMe ? state?.speaking ?? null : null;
  const left = mine ? secondsLeft(mine.endsAt) : null;
  useEffect(() => {
    if (!mine || left === null || !state) return;
    if (left <= state.event.warningSeconds && warned.current !== mine.handId) {
      warned.current = mine.handId;
      try {
        navigator.vibrate?.([200, 100, 200]);
      } catch {
        /* not available */
      }
    }
  }, [mine, left, state]);

  if (error) {
    return (
      <Shell>
        <div className="mx-auto max-w-md px-6 pt-24 text-center">
          <p className="text-lg font-semibold">{error.status === 403 ? t('live.noAccess', 'This live event is for the members of this group.') : t('live.notFound', 'This live event was not found.')}</p>
          <Link to="/member/chats" className="mt-6 inline-block rounded-2xl bg-white/15 px-5 py-3 font-bold">{t('live.backChats', 'Back to the chats')}</Link>
        </div>
      </Shell>
    );
  }
  if (!state) return <Shell><div className="grid min-h-[60vh] place-items-center text-white/70">{t('live.connecting', 'Connecting…')}</div></Shell>;

  const ev = state.event;
  if (ev.status === 'ENDED') {
    return (
      <Shell>
        <div className="mx-auto max-w-md px-6 pt-24 text-center">
          <div className="mb-4 text-5xl">🙏</div>
          <p className="text-xl font-extrabold">{t('live.ended', 'The live event has ended.')}</p>
          <p className="mt-2 text-white/70">{t('live.thanks', 'Thank you for being part of it.')}</p>
          <Link to={`/member/chats/group/${ev.communityId}`} className="mt-8 inline-block rounded-2xl bg-gold-400 px-6 py-3 font-extrabold text-brand-950">{t('live.backToChat', 'Back to the chat')}</Link>
        </div>
      </Shell>
    );
  }

  const join = () =>
    run(async () => {
      const pass = await liveApi.join(eventId);
      await room.join(pass, { speak: pass.role === 'host' || pass.openMics === true, freshPass: () => liveApi.join(eventId) });
    });
  const calledMe = state.called && state.called.personId === state.me.personId;

  return (
    <Shell>
      <header className="flex items-center gap-3 px-4 pt-3">
        <button type="button" onClick={() => navigate(-1)} className="grid h-9 w-9 place-items-center rounded-full text-xl" aria-label={t('live.back', 'Back')}>←</button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold">{isHost ? t('live.hosting', 'You are hosting') : ev.title}</p>
          <p className="truncate text-xs text-white/70">{isHost ? ev.title : t('live.listeningCount', '{{count}} listening', { count: state.listening })}</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-extrabold tracking-wider"><i className="h-2 w-2 rounded-full bg-white" />{t('live.liveTag', 'LIVE')}</span>
      </header>

      {notice && <p role="alert" className="mx-4 mt-3 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{notice}</p>}
      {room.error === 'connect' && <p role="alert" className="mx-4 mt-3 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-100">{t('live.connectError', 'Could not connect the sound. Check your network and try again.')}</p>}
      {room.error === 'provider' && <p role="alert" className="mx-4 mt-3 rounded-xl bg-amber-500/20 px-3 py-2 text-sm text-amber-100">{t('live.providerNotReady', 'This live event uses a sound service that this version of the app does not support yet. Please update the app, or try again later.')}</p>}
      {room.error === 'mic' && <p role="alert" className="mx-4 mt-3 rounded-xl bg-amber-500/20 px-3 py-2 text-sm text-amber-100">{t('live.micError', 'Could not use your microphone. Please allow the microphone and try again.')}</p>}

      {connected && room.soundBlocked && <div className="px-4"><HearButton room={room} /></div>}

      {!connected ? (
        <div className="px-4 pb-24 pt-8 text-center">
          <Face p={state.host} size={120} ring />
          <p className="mt-4 text-xl font-extrabold">{state.host.name}</p>
          <p className="mt-1 text-xs font-bold tracking-wider text-gold-400">★ {t('live.hostTag', 'HOST')}</p>
          <p className="mx-auto mt-4 max-w-xs text-white/75">{t(!isHost && ev.openMics ? 'live.joinHintOpen' : 'live.joinHint')}</p>
          <button type="button" onClick={() => void join()} disabled={busy || room.status === 'connecting'} className="mx-auto mt-6 block w-full max-w-xs rounded-2xl bg-gradient-to-b from-gold-400 to-gold-500 px-6 py-4 text-lg font-extrabold text-brand-950 shadow-lg disabled:opacity-60">
            🎧 {room.status === 'connecting' ? t('live.connecting', 'Connecting…') : isHost ? t('live.startSound', 'Turn on my microphone') : t('live.joinButton', 'Join the live')}
          </button>
        </div>
      ) : isHost ? (
        <HostPanel state={state} eventId={eventId} run={run} busy={busy} secondsLeft={secondsLeft} room={room} captions={<CaptionPanel lines={captionLines} choice={captionChoice} onChoice={setCaptionChoice} compact />} />
      ) : speakingMe && state.speaking ? (
        <SpeakingView turn={state.speaking} state={state} secondsLeft={secondsLeft} run={run} eventId={eventId} />
      ) : calledMe && state.called ? (
        <CalledView turn={state.called} state={state} startLeft={startLeft} run={run} eventId={eventId} room={room} />
      ) : (
        <ListenerView state={state} secondsLeft={secondsLeft} talking={room.talking} run={run} busy={busy} eventId={eventId} room={room} captions={<CaptionPanel lines={captionLines} choice={captionChoice} onChoice={setCaptionChoice} />} />
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-gradient-to-b from-brand-950 via-brand-800 to-brand-600 pb-8 text-white" data-testid="live-event-page">{children}</div>;
}

function ListenerView({ state, secondsLeft, talking, run, busy, eventId, captions, room }: { room: ReturnType<typeof useLiveRoom>; captions: React.ReactNode; state: LiveState; secondsLeft: (e: string | null) => number | null; talking: Set<string>; run: Run; busy: boolean; eventId: string }) {
  const { t } = useTranslation();
  const ev = state.event;
  const speaking = state.speaking;
  const left = speaking ? secondsLeft(speaking.endsAt) : null;
  const hostTalking = talking.has(state.host.personId);
  const next = state.line[0];
  return (
    <div className="pb-36">
      <div className="mt-2 text-center">
        <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${ev.openMics || ev.doorOpen ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200' : 'border-white/25 bg-white/10 text-white/70'}`}>
          {ev.openMics ? `🎙️ ${t('live.micsOpenChip')}` : <>🚪 {ev.doorOpen ? t('live.doorOpenChip', 'Door open — raise your hand to speak') : t('live.doorClosedChip', 'The door is closed — listening')}</>}
        </span>
      </div>

      {speaking ? (
        <div className="mx-4 mt-4 flex items-center gap-3 rounded-3xl border border-gold-400/50 bg-white/10 p-4">
          <Face p={speaking} size={64} ring talking={talking.has(speaking.personId)} />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-extrabold tracking-wider text-gold-400">{t('live.speakingNow', 'SPEAKING NOW')}</p>
            <p className="truncate text-lg font-extrabold">{speaking.name}</p>
          </div>
          <Ring fraction={(left ?? 0) / ev.turnSeconds} warn={(left ?? 99) <= ev.warningSeconds}>
            <span className="text-xl font-extrabold">{clock(left)}</span>
            <span className="text-[10px] text-white/60">{t('live.left', 'left')}</span>
          </Ring>
        </div>
      ) : (
        <div className="mt-6 text-center">
          <div className="inline-block"><Face p={state.host} size={128} ring talking={hostTalking} /></div>
          <p className="mt-3 text-xl font-extrabold">{state.host.name}</p>
          <p className="text-xs font-bold tracking-wider text-gold-400">★ {t('live.hostSpeaking', 'HOST · SPEAKING')}</p>
        </div>
      )}

      {captions}

      {state.called && (
        <div className="mx-4 mt-3 rounded-2xl bg-white/10 p-3">
          <p className="text-[11px] font-extrabold tracking-wider text-white/60">{t('live.upNext', 'UP NEXT')}</p>
          <div className="mt-1 flex items-center gap-3"><Face p={state.called} size={40} /><p className="font-bold">{state.called.name}</p><span className="ml-auto rounded-full bg-emerald-500/25 px-2 py-1 text-[11px] font-bold text-emerald-200">{t('live.getReady', 'GET READY')}</span></div>
        </div>
      )}
      {!state.called && next && speaking && (
        <div className="mx-4 mt-3 rounded-2xl bg-white/10 p-3">
          <p className="text-[11px] font-extrabold tracking-wider text-white/60">{t('live.upNext', 'UP NEXT')}</p>
          <div className="mt-1 flex items-center gap-3"><Face p={next} size={40} /><p className="font-bold">{next.name}</p></div>
        </div>
      )}

      {state.line.length > 0 && (
        <div className="mx-4 mt-3 rounded-2xl bg-white/10 p-3">
          <p className="mb-1 text-[11px] font-extrabold tracking-wider text-white/60">{t('live.theLine', 'THE LINE ({{count}})', { count: state.line.length })}</p>
          <ul>
            {state.line.map((l) => {
              const me = l.handId === state.me.handId;
              return (
                <li key={l.handId} className={`flex items-center gap-3 rounded-xl px-2 py-1.5 ${me ? 'border border-gold-400/60 bg-gold-400/15' : ''}`}>
                  <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-extrabold ${me ? 'bg-gold-400 text-brand-950' : 'bg-white/15'}`}>{l.position}</span>
                  <Face p={l} size={36} />
                  <p className="font-semibold">{me ? t('live.you', 'You') : l.name}</p>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!speaking && !state.called && ev.doorOpen && state.line.length === 0 && <p className="mt-4 text-center text-white/70">{t('live.noHands', 'Nobody has raised a hand yet.')}</p>}

      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-brand-950 via-brand-950/95 to-transparent px-4 pb-5 pt-6">
        {ev.openMics ? <OwnMic room={room} /> : state.me.status === 'WAITING' ? (
          <button type="button" disabled={busy} onClick={() => void run(() => liveApi.lower(eventId))} className="block w-full rounded-2xl border border-white/25 bg-white/15 px-4 py-4 text-base font-extrabold">
            ✋ {t('live.handRaised', 'Hand raised · you are number {{n}} · Lower my hand', { n: state.me.position })}
          </button>
        ) : (
          <button type="button" disabled={busy || !ev.doorOpen} onClick={() => void run(() => liveApi.raise(eventId))} className={`block w-full rounded-2xl px-4 py-4 text-base font-extrabold ${ev.doorOpen ? 'bg-gradient-to-b from-gold-400 to-gold-500 text-brand-950 shadow-lg' : 'bg-white/10 text-white/50'}`}>
            ✋ {t('live.raise', 'Raise my hand')}
          </button>
        )}
      </div>
    </div>
  );
}
