import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import { liveApi, type LivePerson, type LiveState, type LiveTurn } from '../../lib/liveEvent';
import type { useLiveRoom } from '../../lib/useLiveRoom';

// The parts of a live event's screen that its own page (MemberLiveEventPage) and the prayer room (RoomLive) share: the call to speak, the
// speaker's own clock, and the host's controls.

export const clock = (s: number | null) => {
  const total = Math.max(0, s ?? 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export function Ring({ fraction, warn, children }: { fraction: number; warn?: boolean; children: React.ReactNode }) {
  const deg = Math.round(Math.max(0, Math.min(1, fraction)) * 360);
  return (
    <div className="grid h-24 w-24 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${warn ? '#f59e0b' : '#f2c94c'} ${deg}deg, rgba(255,255,255,.18) 0deg)` }}>
      <div className="grid h-[84px] w-[84px] place-items-center rounded-full bg-brand-900 text-center leading-tight">{children}</div>
    </div>
  );
}

export function Face({ p, size = 44, ring = false, talking = false }: { p: LivePerson; size?: number; ring?: boolean; talking?: boolean }) {
  return (
    <span className={`inline-block rounded-full ${ring ? 'ring-[3px] ring-gold-400 ring-offset-2 ring-offset-brand-950' : ''} ${talking ? 'shadow-[0_0_0_4px_rgba(242,201,76,.45)]' : ''}`}>
      <Avatar name={p.name} photoUrl={p.photoUrl} size={size} personId={p.personId} noLink />
    </span>
  );
}

export type Run = (fn: () => Promise<unknown>) => Promise<void>;

/** Where the phone holds the sound back until a tap. */
export function HearButton({ room }: { room: ReturnType<typeof useLiveRoom> }) {
  const { t } = useTranslation();
  if (!room.soundBlocked) return null;
  return (
    <button type="button" onClick={room.playSound} className="mt-3 block w-full rounded-2xl bg-gold-400 px-4 py-4 text-[17px] font-black text-brand-900" data-testid="live-hear">
      🔊 {t('live.tapToHear')}
    </button>
  );
}

/** While every microphone is open: this person's own, on or off. */
export function OwnMic({ room }: { room: ReturnType<typeof useLiveRoom> }) {
  const { t } = useTranslation();
  return (
    <div data-testid="live-own-mic">
      <p className="mb-2 text-center text-[13px] font-bold">{t(room.micOn ? 'live.ownMicOnNote' : 'live.ownMicOffNote')}</p>
      <button type="button" aria-pressed={room.micOn} onClick={() => void room.setMic(!room.micOn)} className={`block w-full rounded-2xl px-4 py-4 text-base font-extrabold ${room.micOn ? 'bg-emerald-600 text-white' : 'bg-gold-400 text-brand-950'}`}>
        {room.micOn ? `🎙️ ${t('live.ownMicTurnOff')}` : `🔇 ${t('live.ownMicTurnOn')}`}
      </button>
    </div>
  );
}

export function CalledView({ turn, state, startLeft, run, eventId, room }: { turn: LiveTurn; state: LiveState; startLeft: (e: string | null) => number | null; run: Run; eventId: string; room: ReturnType<typeof useLiveRoom> }) {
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

export function SpeakingView({ turn, state, secondsLeft, run, eventId }: { turn: LiveTurn; state: LiveState; secondsLeft: (e: string | null) => number | null; run: Run; eventId: string }) {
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

export function HostPanel({ state, eventId, run, busy, secondsLeft, room, captions, inRoom = false }: { /** In the prayer room the live is turned off by the room's own switch. */ inRoom?: boolean; captions: React.ReactNode; state: LiveState; eventId: string; run: Run; busy: boolean; secondsLeft: (e: string | null) => number | null; room: ReturnType<typeof useLiveRoom> }) {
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

      <div className="rounded-2xl bg-white/10 p-3" data-testid="live-all-mics">
        <p className="mb-2 text-sm font-bold">{t(ev.openMics ? 'live.allMicsOpen' : 'live.allMicsClosed')}</p>
        <button type="button" disabled={busy} onClick={() => void run(() => liveApi.openMics(eventId, !ev.openMics))} className={`block w-full rounded-2xl px-4 py-3.5 text-base font-extrabold disabled:opacity-50 ${ev.openMics ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'}`} data-testid="live-mics-switch">
          {ev.openMics ? `🔇 ${t('live.muteAll')}` : `🎙️ ${t('live.openAll')}`}
        </button>
      </div>

      {!ev.openMics && (<>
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

      </>)}

      <div className="rounded-2xl bg-white/10 p-3">
        <p className="mb-2 text-[11px] font-extrabold tracking-wider text-white/60">{t(ev.openMics ? 'live.listeningNowOpen' : 'live.listeningNow', 'LISTENING NOW ({{count}}) — TAP TO INVITE TO SPEAK', { count: state.listening })}</p>
        <div className="flex flex-wrap gap-2">
          {(state.listeners ?? []).map((p) => (
            <button key={p.personId} type="button" disabled={busy || ev.openMics} onClick={() => void run(() => liveApi.call(eventId, p.personId))} title={p.name} aria-label={t('live.inviteToSpeak', 'Invite {{name}} to speak', { name: p.name })} className="rounded-full">
              <Face p={p} size={40} talking={room.talking.has(p.personId)} />
            </button>
          ))}
          {(state.listeners ?? []).length === 0 && <p className="text-sm text-white/65">{t('live.nobodyYet', 'Nobody is listening yet.')}</p>}
        </div>
      </div>

      {!inRoom && <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('live.confirmEnd', 'End the live event for everyone?'))) void run(() => liveApi.end(eventId)); }} className="block w-full rounded-2xl border border-rose-500 bg-rose-600/20 px-4 py-3 text-sm font-extrabold text-rose-100">{t('live.endEvent', 'End the event')}</button>}
    </div>
  );
}
