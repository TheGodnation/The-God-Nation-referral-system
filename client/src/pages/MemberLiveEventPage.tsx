import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../components/Avatar';
import { ApiError } from '../lib/api';
import { liveApi, useLiveEvent, type LivePerson, type LiveState, type LiveTurn } from '../lib/liveEvent';
import { useLiveRoom } from '../lib/useLiveRoom';
import { useCaptionSender } from '../lib/useCaptionSender';
import { useCaptionChoice, useLiveCaptions } from '../lib/useLiveCaptions';
import { CaptionPanel } from '../components/live/CaptionPanel';

// The live event screen (design: docs/live-events/design.html). Listening while the host speaks; with the door open a member raises a hand,
// waits in a visible line and, when called, taps "Start speaking" for a limited turn. The host has the control panel. The server decides
// who may speak; this screen only shows it and switches this person's microphone on when the server has given them the turn.

const clock = (s: number | null) => {
  const total = Math.max(0, s ?? 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

function Ring({ fraction, warn, children }: { fraction: number; warn?: boolean; children: React.ReactNode }) {
  const deg = Math.round(Math.max(0, Math.min(1, fraction)) * 360);
  return (
    <div className="grid h-24 w-24 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${warn ? '#f59e0b' : '#f2c94c'} ${deg}deg, rgba(255,255,255,.18) 0deg)` }}>
      <div className="grid h-[84px] w-[84px] place-items-center rounded-full bg-brand-900 text-center leading-tight">{children}</div>
    </div>
  );
}

function Face({ p, size = 44, ring = false, talking = false }: { p: LivePerson; size?: number; ring?: boolean; talking?: boolean }) {
  return (
    <span className={`inline-block rounded-full ${ring ? 'ring-[3px] ring-gold-400 ring-offset-2 ring-offset-brand-950' : ''} ${talking ? 'shadow-[0_0_0_4px_rgba(242,201,76,.45)]' : ''}`}>
      <Avatar name={p.name} photoUrl={p.photoUrl} size={size} personId={p.personId} noLink />
    </span>
  );
}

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
    if (speakingMe && !room.micOn) void room.setMic(true);
    if (!speakingMe && room.micOn) void room.setMic(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, speakingMe, isHost, state?.speaking?.handId]);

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
      await room.join(pass, { speak: pass.role === 'host', freshPass: () => liveApi.join(eventId) });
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

      {!connected ? (
        <div className="px-4 pb-24 pt-8 text-center">
          <Face p={state.host} size={120} ring />
          <p className="mt-4 text-xl font-extrabold">{state.host.name}</p>
          <p className="mt-1 text-xs font-bold tracking-wider text-gold-400">★ {t('live.hostTag', 'HOST')}</p>
          <p className="mx-auto mt-4 max-w-xs text-white/75">{t('live.joinHint', 'Tap the button to listen. Your microphone stays off.')}</p>
          <button type="button" onClick={() => void join()} disabled={busy || room.status === 'connecting'} className="mx-auto mt-6 block w-full max-w-xs rounded-2xl bg-gradient-to-b from-gold-400 to-gold-500 px-6 py-4 text-lg font-extrabold text-brand-950 shadow-lg disabled:opacity-60">
            🎧 {room.status === 'connecting' ? t('live.connecting', 'Connecting…') : isHost ? t('live.startSound', 'Start the sound') : t('live.joinButton', 'Join the live')}
          </button>
        </div>
      ) : isHost ? (
        <HostPanel state={state} eventId={eventId} run={run} busy={busy} secondsLeft={secondsLeft} room={room} captions={<CaptionPanel lines={captionLines} choice={captionChoice} onChoice={setCaptionChoice} compact />} />
      ) : speakingMe && state.speaking ? (
        <SpeakingView turn={state.speaking} state={state} secondsLeft={secondsLeft} run={run} eventId={eventId} />
      ) : calledMe && state.called ? (
        <CalledView turn={state.called} state={state} startLeft={startLeft} run={run} eventId={eventId} room={room} />
      ) : (
        <ListenerView state={state} secondsLeft={secondsLeft} talking={room.talking} run={run} busy={busy} eventId={eventId} captions={<CaptionPanel lines={captionLines} choice={captionChoice} onChoice={setCaptionChoice} />} />
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-gradient-to-b from-brand-950 via-brand-800 to-brand-600 pb-8 text-white" data-testid="live-event-page">{children}</div>;
}

type Run = (fn: () => Promise<unknown>) => Promise<void>;

function ListenerView({ state, secondsLeft, talking, run, busy, eventId, captions }: { captions: React.ReactNode; state: LiveState; secondsLeft: (e: string | null) => number | null; talking: Set<string>; run: Run; busy: boolean; eventId: string }) {
  const { t } = useTranslation();
  const ev = state.event;
  const speaking = state.speaking;
  const left = speaking ? secondsLeft(speaking.endsAt) : null;
  const hostTalking = talking.has(state.host.personId);
  const next = state.line[0];
  return (
    <div className="pb-28">
      <div className="mt-2 text-center">
        <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold ${ev.doorOpen ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200' : 'border-white/25 bg-white/10 text-white/70'}`}>
          🚪 {ev.doorOpen ? t('live.doorOpenChip', 'Door open — raise your hand to speak') : t('live.doorClosedChip', 'The door is closed — listening')}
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
        {state.me.status === 'WAITING' ? (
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

function CalledView({ turn, state, startLeft, run, eventId, room }: { turn: LiveTurn; state: LiveState; startLeft: (e: string | null) => number | null; run: Run; eventId: string; room: ReturnType<typeof useLiveRoom> }) {
  const { t } = useTranslation();
  const first = turn.name.split(' ')[0];
  const secs = startLeft(turn.startsBefore);
  const minutes = state.event.turnSeconds / 60;
  return (
    <div className="px-5 pt-14 text-center" data-testid="live-your-turn">
      <p className="text-xs font-extrabold tracking-[0.2em] text-gold-400">🔔 {t('live.yourTurnTag', 'YOUR TURN')}</p>
      <div className="mt-5 inline-block"><Face p={turn} size={140} ring /></div>
      <h2 className="mt-4 text-2xl font-extrabold">{t('live.yourTurnTitle', '{{name}}, it is your turn', { name: first })}</h2>
      <p className="mx-auto mt-2 max-w-xs text-white/75">{t('live.yourTurnBody', 'Everyone is listening. You have {{time}}. Tap the button when you are ready.', { time: minutes >= 1 && Number.isInteger(minutes) ? t('live.minutes', '{{count}} minutes', { count: minutes }) : t('live.seconds', '{{count}} seconds', { count: state.event.turnSeconds }) })}</p>
      <button
        type="button"
        onClick={() => void run(async () => {
          await liveApi.startTurn(eventId);
          await room.setMic(true);
        })}
        className="mx-auto mt-8 block w-full max-w-xs rounded-2xl bg-gradient-to-b from-gold-400 to-gold-500 px-6 py-5 text-xl font-extrabold text-brand-950 shadow-xl"
      >
        🎙️ {t('live.startSpeaking', 'Start speaking')}
      </button>
      <p className="mt-3 text-sm text-white/65">{t('live.startWithin', 'Please start within {{s}} seconds.', { s: secs ?? 0 })}</p>
      <button type="button" onClick={() => void run(() => liveApi.lower(eventId))} className="mx-auto mt-3 block rounded-2xl border border-white/25 bg-white/10 px-5 py-3 text-sm font-bold">{t('live.skipTurn', 'Skip my turn')}</button>
      <p className="mt-8 text-xs text-white/55">{t('live.micOffNote', 'Your microphone stays off until you tap “Start speaking”.')}</p>
    </div>
  );
}

function SpeakingView({ turn, state, secondsLeft, run, eventId }: { turn: LiveTurn; state: LiveState; secondsLeft: (e: string | null) => number | null; run: Run; eventId: string }) {
  const { t } = useTranslation();
  const left = secondsLeft(turn.endsAt) ?? 0;
  const warn = left <= state.event.warningSeconds;
  return (
    <div className="px-4 pt-4 text-center">
      {warn && <p role="status" className="mb-4 rounded-2xl border border-amber-400 bg-amber-500/20 px-4 py-2.5 text-sm font-bold text-amber-200">⏳ {t('live.warning', '{{s}} seconds left — please conclude', { s: left })}</p>}
      <div className="mx-auto grid h-48 w-48 place-items-center rounded-full" style={{ background: `conic-gradient(${warn ? '#f59e0b' : '#f2c94c'} ${Math.round(Math.min(1, left / state.event.turnSeconds) * 360)}deg, rgba(255,255,255,.18) 0deg)` }}>
        <div className="grid h-[168px] w-[168px] place-items-center rounded-full bg-brand-900">
          <div><Face p={turn} size={84} ring /><p className={`mt-1 text-3xl font-extrabold ${warn ? 'text-amber-300' : 'text-gold-400'}`}>{clock(left)}</p></div>
        </div>
      </div>
      <p className="mt-4 text-xl font-extrabold">{t('live.youSpeaking', 'You are speaking')}</p>
      <p className="text-sm text-white/65">{t('live.everyoneHears', 'Everyone can hear you')}</p>
      {state.line[0] && (
        <div className="mx-auto mt-6 flex max-w-sm items-center gap-3 rounded-2xl bg-white/10 p-3 text-left">
          <Face p={state.line[0]} size={38} />
          <div className="min-w-0 flex-1"><p className="text-[11px] font-bold tracking-wider text-white/60">{t('live.upNext', 'UP NEXT')}</p><p className="truncate font-bold">{state.line[0].name}</p></div>
          <span className="text-xs text-white/60">{t('live.inLine', '{{count}} in line', { count: state.line.length })}</span>
        </div>
      )}
      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-brand-950 via-brand-950/95 to-transparent px-4 pb-5 pt-6">
        <button type="button" onClick={() => void run(() => liveApi.lower(eventId))} className="block w-full rounded-2xl bg-gradient-to-b from-gold-400 to-gold-500 px-4 py-4 text-base font-extrabold text-brand-950 shadow-lg">✔ {t('live.finishTurn', 'Finish my turn')}</button>
      </div>
    </div>
  );
}

function HostPanel({ state, eventId, run, busy, secondsLeft, room, captions }: { captions: React.ReactNode; state: LiveState; eventId: string; run: Run; busy: boolean; secondsLeft: (e: string | null) => number | null; room: ReturnType<typeof useLiveRoom> }) {
  const { t } = useTranslation();
  const ev = state.event;
  const speaking = state.speaking;
  const left = speaking ? secondsLeft(speaking.endsAt) : null;
  const next = state.line[0];
  const [minutes, setMinutes] = useState(String(Math.round(ev.turnSeconds / 6) / 10));
  useEffect(() => setMinutes(String(Math.round(ev.turnSeconds / 6) / 10)), [ev.turnSeconds]);
  const setLength = () => {
    const seconds = Math.round(Number(minutes.replace(',', '.')) * 60);
    if (Number.isFinite(seconds)) void run(() => liveApi.turnSeconds(eventId, seconds));
  };
  return (
    <div className="space-y-3 px-4 pb-10 pt-3">
      <div className="flex items-center gap-3 rounded-2xl bg-white/10 p-3">
        <Face p={state.host} size={48} ring talking={room.talking.has(state.host.personId)} />
        <p className="min-w-0 flex-1 truncate font-bold">{state.host.name}</p>
        <button type="button" onClick={() => void room.setMic(!room.micOn)} className={`rounded-full px-4 py-2 text-sm font-extrabold ${room.micOn ? 'bg-emerald-500/25 text-emerald-100' : 'bg-rose-500/25 text-rose-100'}`}>{room.micOn ? '🎙️ ' + t('live.micOnLabel', 'Microphone on') : '🔇 ' + t('live.micOffLabel', 'Muted')}</button>
      </div>

      {speaking ? (
        <div className="rounded-2xl border border-gold-400/50 bg-white/10 p-3">
          <div className="flex items-center gap-3">
            <Face p={speaking} size={50} ring talking={room.talking.has(speaking.personId)} />
            <div className="min-w-0 flex-1"><p className="text-[11px] font-extrabold tracking-wider text-gold-400">{t('live.speakingNow', 'SPEAKING NOW')}</p><p className="truncate font-bold">{speaking.name}</p></div>
            <p className={`text-2xl font-extrabold ${(left ?? 99) <= ev.warningSeconds ? 'text-amber-300' : ''}`}>{clock(left)}</p>
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" disabled={busy} onClick={() => void run(() => liveApi.extend(eventId, 60))} className="flex-1 rounded-xl border border-white/25 bg-white/10 py-2.5 text-sm font-bold">{t('live.plusMinute', '+1 min')}</button>
            <button type="button" disabled={busy} onClick={() => void run(() => liveApi.stop(eventId))} className="flex-1 rounded-xl border border-white/25 bg-white/10 py-2.5 text-sm font-bold">{t('live.stopNow', 'Stop now')}</button>
          </div>
        </div>
      ) : state.called ? (
        <div className="flex items-center gap-3 rounded-2xl border border-emerald-400/50 bg-emerald-500/10 p-3">
          <Face p={state.called} size={46} />
          <div className="min-w-0 flex-1"><p className="text-[11px] font-extrabold tracking-wider text-emerald-200">{t('live.calledWaiting', 'CALLED · WAITING FOR THEM TO START')}</p><p className="truncate font-bold">{state.called.name}</p></div>
        </div>
      ) : null}

      {captions}

      <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-white/10 p-3">
        <p className="flex-1 font-bold">🚪 {t('live.door', 'Door')}</p>
        <button type="button" disabled={busy} onClick={() => void run(() => liveApi.door(eventId, !ev.doorOpen))} className={`rounded-full px-4 py-1.5 text-xs font-extrabold ${ev.doorOpen ? 'border border-emerald-400/60 bg-emerald-500/20 text-emerald-200' : 'border border-white/30 bg-white/10 text-white/80'}`}>
          {ev.doorOpen ? t('live.doorOpenWord', 'OPEN — tap to close') : t('live.doorClosedWord', 'CLOSED — tap to open')}
        </button>
        <label className="flex w-full items-center gap-2 text-xs text-white/70">
          {t('live.timePerTurn', 'Time per turn (minutes)')}
          <input value={minutes} onChange={(e) => setMinutes(e.target.value)} onBlur={setLength} inputMode="decimal" className="w-16 rounded-lg border border-white/25 bg-white/10 px-2 py-1 text-center font-bold text-gold-400" aria-label={t('live.timePerTurn', 'Time per turn (minutes)')} />
        </label>
      </div>

      <div className="rounded-2xl bg-white/10 p-3">
        <p className="mb-1 text-[11px] font-extrabold tracking-wider text-white/60">{t('live.handsRaised', 'HANDS RAISED ({{count}}) — IN ORDER', { count: state.line.length })}</p>
        {state.line.length === 0 && <p className="py-2 text-sm text-white/65">{t('live.noHands', 'Nobody has raised a hand yet.')}</p>}
        <ul>
          {state.line.map((l) => (
            <li key={l.handId} className="flex items-center gap-3 py-1.5">
              <span className="grid h-6 w-6 place-items-center rounded-full bg-white/15 text-xs font-extrabold">{l.position}</span>
              <Face p={l} size={36} />
              <p className="min-w-0 flex-1 truncate font-semibold">{l.name}</p>
              <button type="button" disabled={busy} onClick={() => void run(() => liveApi.call(eventId, l.personId))} className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold">{t('live.call', 'Call')}</button>
              <button type="button" disabled={busy} onClick={() => void run(() => liveApi.remove(eventId, l.handId))} className="rounded-full bg-white/10 px-2.5 py-1 text-xs text-white/70" aria-label={t('live.removeFromLine', 'Remove from the line')}>✕</button>
            </li>
          ))}
        </ul>
        <button type="button" disabled={busy || !next} onClick={() => void run(() => liveApi.next(eventId))} className="mt-2 block w-full rounded-2xl bg-gradient-to-b from-gold-400 to-gold-500 px-4 py-3.5 text-base font-extrabold text-brand-950 shadow-lg disabled:opacity-40">
          ▶ {next ? t('live.nextInLine', 'Next in line: {{name}}', { name: next.name }) : t('live.lineEmpty', 'The line is empty')}
        </button>
      </div>

      <div className="rounded-2xl bg-white/10 p-3">
        <p className="mb-2 text-[11px] font-extrabold tracking-wider text-white/60">{t('live.listeningNow', 'LISTENING NOW ({{count}}) — TAP TO INVITE TO SPEAK', { count: state.listening })}</p>
        <div className="flex flex-wrap gap-2">
          {(state.listeners ?? []).map((p) => (
            <button key={p.personId} type="button" disabled={busy} onClick={() => void run(() => liveApi.call(eventId, p.personId))} title={p.name} aria-label={t('live.inviteToSpeak', 'Invite {{name}} to speak', { name: p.name })} className="rounded-full">
              <Face p={p} size={40} talking={room.talking.has(p.personId)} />
            </button>
          ))}
          {(state.listeners ?? []).length === 0 && <p className="text-sm text-white/65">{t('live.nobodyYet', 'Nobody is listening yet.')}</p>}
        </div>
      </div>

      <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('live.confirmEnd', 'End the live event for everyone?'))) void run(() => liveApi.end(eventId)); }} className="block w-full rounded-2xl border border-rose-500 bg-rose-600/20 px-4 py-3 text-sm font-extrabold text-rose-100">{t('live.endEvent', 'End the event')}</button>
    </div>
  );
}
