import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../lib/api';
import { liveApi, useLiveEvent, type LiveState } from '../lib/liveEvent';
import { useLiveRoom } from '../lib/useLiveRoom';
import { useCaptionSender } from '../lib/useCaptionSender';
import { useCaptionChoice, useLiveCaptions } from '../lib/useLiveCaptions';
import { CaptionPanel } from '../components/live/CaptionPanel';
import { Face, HearButton, HostPanel, MyTurn, type Run } from '../components/live/LiveViews';

// The live event screen. A live starts with every microphone open: whoever joins hears, is heard, and switches their own microphone. The
// host has one button: mute everybody, or turn all microphones on again (the founder, 27 December 2026: no door, no raised hands, no
// turns). The server decides who may speak; this screen only shows it.

export function MemberLiveEventPage() {
  const { t, i18n } = useTranslation();
  const { eventId = '' } = useParams();
  const navigate = useNavigate();
  const { state, error, refresh } = useLiveEvent(eventId);
  const room = useLiveRoom();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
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
  const connected = room.status === 'connected';
  const captionLines = useLiveCaptions(eventId, state?.event.communityId, connected && captionChoice !== 'off');
  // The host's voice is sent in short clips for the captions.
  useCaptionSender({ active: connected && room.micOn && isHost, getTrack: room.localTrack, send: (clip) => liveApi.sendCaption(eventId, clip) });

  // Muted by the host: this person's microphone goes off. Open, it is their own to switch.
  // Muted, and not their turn (called, or speaking).
  const muted = state ? state.event.openMics !== true && state.me.status !== 'CALLED' && state.me.status !== 'SPEAKING' : false;
  useEffect(() => {
    if (!connected || isHost || !muted) return; // the host's microphone is only changed by the host's own button
    if (room.micOn) void room.setMic(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, muted, isHost, room.micOn]);

  // Tells the server this person is here, listening (it shows the host who is in the room, whichever sound service is used).
  useEffect(() => {
    if (!connected) return undefined;
    void liveApi.here(eventId).catch(() => {});
    const timer = window.setInterval(() => void liveApi.here(eventId).catch(() => {}), 20_000);
    return () => window.clearInterval(timer);
  }, [connected, eventId]);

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
        <HostPanel state={state} eventId={eventId} run={run} busy={busy} room={room} captions={<CaptionPanel lines={captionLines} choice={captionChoice} onChoice={setCaptionChoice} compact />} />
      ) : (
        <ListenerView state={state} room={room} eventId={eventId} run={run} busy={busy} captions={<CaptionPanel lines={captionLines} choice={captionChoice} onChoice={setCaptionChoice} />} />
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-gradient-to-b from-brand-950 via-brand-800 to-brand-600 pb-8 text-white" data-testid="live-event-page">{children}</div>;
}

function ListenerView({ state, captions, room, eventId, run, busy }: { state: LiveState; captions: React.ReactNode; room: ReturnType<typeof useLiveRoom>; eventId: string; run: Run; busy: boolean }) {
  const { t } = useTranslation();
  // Who is being heard: the person whose turn it is, else the host.
  const speaker = state.speaking ?? state.host;
  return (
    <div className="pb-72">
      <div className="mt-6 text-center">
        <div className="inline-block"><Face p={speaker} size={128} ring talking={room.talking.has(speaker.personId)} /></div>
        <p className="mt-3 text-xl font-extrabold">{speaker.name}</p>
        <p className="text-xs font-bold tracking-wider text-gold-400">{state.speaking ? t('live.speakingNow') : `★ ${t('live.hostTag', 'HOST')}`}</p>
      </div>

      {captions}

      <div className="fixed inset-x-0 bottom-0 max-h-[60vh] overflow-y-auto bg-gradient-to-t from-brand-950 via-brand-950/95 to-transparent px-4 pb-5 pt-6">
        <MyTurn state={state} eventId={eventId} run={run} busy={busy} room={room} />
      </div>
    </div>
  );
}
