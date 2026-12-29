import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import { useEffect, useState } from 'react';
import { liveApi, type LivePerson, type LiveState } from '../../lib/liveEvent';
import type { useLiveRoom } from '../../lib/useLiveRoom';

// The parts of a live event's screen that its own page (MemberLiveEventPage) and the prayer room (RoomLive) share: each person's own
// microphone or turn, and the host's controls. Everybody can speak, or only the host; while muted, people ask to speak and are let in one
// at a time, in the order they asked, with no clock (the founder, 27 and 28 December 2026; drawing: docs/live-room/speak-in-turn.html).

export const clock = (s: number | null) => {
  const total = Math.max(0, s ?? 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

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

const first = (name: string) => name.trim().split(/\s+/)[0] || name;

/** The names in order: who speaks now, then those waiting. */
function Line({ state }: { state: LiveState }) {
  const { t } = useTranslation();
  const now = state.speaking ?? state.called;
  if (!now && state.line.length === 0) return null;
  const row = (key: string, mark: string, name: string, note?: string) => (
    <li key={key} className="flex items-center gap-2.5 py-1">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gold-400 text-sm font-black text-brand-950">{mark}</span>
      <span className="min-w-0 flex-1 truncate text-[16px] font-bold">{name}</span>
      {note && <span className="text-[12.5px] font-bold text-white/75">{note}</span>}
    </li>
  );
  return (
    <ul className="rounded-2xl bg-white/10 p-3 text-left" data-testid="live-line">
      {now && row(now.handId, '✓', now.personId === state.me.personId ? t('live.you') : now.name, t(state.speaking ? 'live.speaking' : 'live.called'))}
      {state.line.map((l) => row(l.handId, String(l.position), l.personId === state.me.personId ? t('live.you') : l.name))}
    </ul>
  );
}

/** What a member does about speaking: their own microphone while everybody may, else their turn. */
export function MyTurn({ state, eventId, run, busy, room }: { state: LiveState; eventId: string; run: Run; busy: boolean; room: ReturnType<typeof useLiveRoom> }) {
  const { t } = useTranslation();
  const status = state.me.status;
  const muted = state.me.muted === true;
  // A buzz when it becomes their turn (phones that allow it).
  useEffect(() => {
    if (status !== 'CALLED' && status !== 'SPEAKING') return;
    try {
      navigator.vibrate?.([250, 120, 250]);
    } catch {
      /* not available */
    }
  }, [status]);
  if (state.event.openMics === true && !muted) return <OwnMic room={room} />;
  const big = 'block w-full rounded-2xl px-4 py-4 text-[17px] font-black disabled:opacity-50';
  const away = (label: string) => (
    <button type="button" disabled={busy} onClick={() => void run(() => liveApi.lower(eventId))} className="mt-2 block w-full rounded-2xl border-2 border-white/35 px-4 py-3 text-[15px] font-extrabold" data-testid="turn-done">{label}</button>
  );
  const speak = () =>
    void run(async () => {
      if (status === 'CALLED') await liveApi.startTurn(eventId);
      await room.setMic(true);
    });
  const before = state.speaking ?? state.called;
  return (
    <div className="space-y-2 text-center" data-testid="live-my-turn">
      {status === null && (
        <>
          <p role="status" className="text-[14px] font-bold" data-testid="live-muted">🔇 {t(muted ? 'live.hostMutedYou' : 'live.mutedNow')}</p>
          <button type="button" disabled={busy} onClick={() => void run(() => liveApi.raise(eventId))} className={`${big} bg-gold-400 text-brand-950`} data-testid="turn-ask">✋ {t('live.askToSpeak')}</button>
        </>
      )}
      {status === 'WAITING' && (
        <>
          <p role="status" className="text-[21px] font-black leading-snug">{state.me.position === 1 && before ? t('live.youAreNext') : t('live.youAreNumber', { n: state.me.position })}</p>
          {state.me.position === 1 && before && <p className="text-[14px] text-white/80">{t('live.afterThem', { name: first(before.name) })}</p>}
          <Line state={state} />
          {away(t('live.takeNameOff'))}
        </>
      )}
      {status === 'CALLED' && (
        <>
          <p role="status" className="text-[21px] font-black leading-snug">{t('live.itIsYourTurn', { name: first(state.called?.name ?? '') })}</p>
          <button type="button" disabled={busy} onClick={speak} className={`${big} bg-emerald-600 text-white`} data-testid="turn-speak">🎙️ {t('live.turnOnAndSpeak')}</button>
          {away(`✓ ${t('live.iHaveFinished')}`)}
        </>
      )}
      {status === 'SPEAKING' && (
        <>
          <p role="status" className="text-[19px] font-black">{t(room.micOn ? 'live.youAreSpeaking' : 'live.ownMicOffNote')}</p>
          {!room.micOn && <button type="button" disabled={busy} onClick={speak} className={`${big} bg-emerald-600 text-white`} data-testid="turn-speak">🎙️ {t('live.turnOnAndSpeak')}</button>}
          {away(`✓ ${t('live.iHaveFinished')}`)}
        </>
      )}
    </div>
  );
}

export function HostPanel({ state, eventId, run, busy, room, captions, inRoom = false }: { /** In the prayer room the live is turned off by the room's own switch. */ inRoom?: boolean; captions: React.ReactNode; state: LiveState; eventId: string; run: Run; busy: boolean; room: ReturnType<typeof useLiveRoom> }) {
  const { t } = useTranslation();
  const ev = state.event;
  const open = ev.openMics === true;
  const people = state.listeners ?? [];
  // Who has the turn now (speaking, or called and about to), and who comes after.
  const now = state.speaking ?? state.called;
  const next = state.line[0];
  const muting = open || Boolean(now);
  // The person tapped in the list, to let them speak or to mute them.
  const [chosen, setChosen] = useState<string | null>(null);
  const person = people.find((p) => p.personId === chosen) ?? null;
  const act = (fn: () => Promise<unknown>) => {
    setChosen(null);
    void run(fn);
  };
  return (
    <div className="space-y-3 px-4 pb-10 pt-3">
      <div className="flex items-center gap-3 rounded-2xl bg-white/10 p-3">
        <Face p={state.host} size={48} ring talking={room.talking.has(state.host.personId)} />
        <p className="min-w-0 flex-1 truncate font-bold">{state.host.name}</p>
        <button type="button" onClick={() => void room.setMic(!room.micOn)} className={`rounded-full px-4 py-2 text-sm font-extrabold ${room.micOn ? 'bg-emerald-500/25 text-emerald-100' : 'bg-rose-500/25 text-rose-100'}`}>{room.micOn ? '🎙️ ' + t('live.micOnLabel', 'Microphone on') : '🔇 ' + t('live.micOffLabel', 'Muted')}</button>
      </div>

      {/* What is so now, and the buttons that change it. */}
      <div className={`rounded-3xl border-2 p-4 text-center ${muting ? 'border-emerald-400 bg-emerald-500/15' : 'border-rose-400 bg-rose-500/15'}`} data-testid="live-all-mics">
        <p className="text-[20px] font-black leading-snug">
          {open ? `🎙️ ${t('live.allMicsOpen')}` : state.speaking ? `🎙️ ${t('live.isSpeaking', { name: first(state.speaking.name) })}` : state.called ? `⏳ ${t('live.waitingFor', { name: first(state.called.name) })}` : `🔇 ${t('live.allMicsClosed')}`}
        </p>
        {!open && (now || next) && (
          <button type="button" disabled={busy} onClick={() => void run(() => (next ? liveApi.letSpeak(eventId, next.personId) : liveApi.stop(eventId)))} className="mt-3 block w-full rounded-2xl bg-gold-400 px-4 py-4 text-[18px] font-black text-brand-950 shadow-lg disabled:opacity-50" data-testid="live-next">
            {now && next ? `⏭ ${t('live.doneThenNext', { done: first(now.name), next: first(next.name) })}` : next ? `▶ ${t('live.letSpeak', { name: first(next.name) })}` : `✓ ${t('live.isDone', { name: first(now!.name) })}`}
          </button>
        )}
        {muting && (
          <button type="button" disabled={busy} onClick={() => void run(() => liveApi.openMics(eventId, false))} className="mt-3 block w-full rounded-2xl bg-rose-600 px-4 py-5 text-[20px] font-black text-white shadow-lg disabled:opacity-50" data-testid="live-mics-switch">
            🔇 {t('live.muteAll')}
          </button>
        )}
        {!open && (
          <button type="button" disabled={busy} onClick={() => void run(() => liveApi.openMics(eventId, true))} className="mt-3 block w-full rounded-2xl bg-emerald-600 px-4 py-4 text-[18px] font-black text-white shadow-lg disabled:opacity-50" data-testid="live-mics-open">
            🎙️ {t('live.openAll')}
          </button>
        )}
      </div>

      {state.line.length > 0 && (
        <div>
          <p className="mb-1.5 px-1 text-[11px] font-extrabold uppercase tracking-wider text-white/70">{t('live.waitingToSpeak')}</p>
          <Line state={{ ...state, speaking: null, called: null }} />
        </div>
      )}

      {captions}

      <div className="rounded-2xl bg-white/10 p-3" data-testid="live-people">
        <p className="mb-2 text-[13px] font-extrabold text-white/80">{t('live.inTheLive', { count: state.listening })}</p>
        {people.length > 0 && <p className="mb-2 text-[13px] leading-snug text-white/75">{t('live.tapAPerson')}</p>}
        {person && (
          <div className="mb-3 rounded-2xl border-2 border-gold-400 bg-brand-900 p-3 text-center" data-testid="live-person">
            <p className="truncate text-[17px] font-black">{person.name}</p>
            {person.canSpeak ? (
              <button type="button" disabled={busy} onClick={() => act(() => liveApi.mute(eventId, person.personId))} className="mt-2 block w-full rounded-2xl bg-rose-600 px-4 py-3.5 text-[17px] font-black disabled:opacity-50" data-testid="live-person-mute">
                🔇 {t('live.muteOne', { name: first(person.name) })}
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => act(() => liveApi.letSpeak(eventId, person.personId))} className="mt-2 block w-full rounded-2xl bg-emerald-600 px-4 py-3.5 text-[17px] font-black disabled:opacity-50" data-testid="live-person-speak">
                🎙️ {t('live.letSpeak', { name: first(person.name) })}
              </button>
            )}
            <button type="button" onClick={() => setChosen(null)} className="mt-2 block w-full rounded-2xl border-2 border-white/35 px-4 py-2.5 text-[14px] font-extrabold">
              {t('live.closePerson')}
            </button>
          </div>
        )}
        {people.some((p) => p.micOn !== undefined) && (
          <p className="mb-2 text-[14px] font-extrabold" data-testid="live-mic-count">
            🎙️ {t('live.micsOnCount', { count: people.filter((p) => p.canSpeak && p.micOn).length })} · 🔇 {t('live.micsOffCount', { count: people.filter((p) => !p.canSpeak || !p.micOn).length })}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          {people.map((p) => {
            // What is so on their phone: muted by the host, their own microphone off, or on.
            const mic = !p.canSpeak ? 'muted' : p.micOn === false ? 'off' : 'on';
            const word = t(mic === 'muted' ? 'live.micMuted' : mic === 'off' ? 'live.micIsOff' : 'live.micIsOn');
            const tone = mic === 'on' ? 'bg-emerald-600' : mic === 'off' ? 'bg-amber-500 text-brand-950' : 'bg-rose-600';
            return (
              <button type="button" key={p.personId} onClick={() => setChosen(p.personId)} aria-pressed={chosen === p.personId} aria-label={`${p.name}: ${word}`} className="flex w-[4.75rem] flex-col items-center gap-1 text-center" data-testid="live-face">
                <span className="relative">
                  <Face p={p} size={44} talking={room.talking.has(p.personId)} />
                  <span aria-hidden="true" className={`absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full text-[11px] ${tone}`}>{mic === 'on' ? '🎙' : '🔇'}</span>
                </span>
                <span className="w-full truncate text-[11.5px] font-bold">{first(p.name)}</span>
                <span className={`w-full rounded-full px-1 py-0.5 text-[10.5px] font-black ${tone}`}>{word}</span>
              </button>
            );
          })}
          {people.length === 0 && <p className="text-sm text-white/65">{t('live.nobodyYet', 'Nobody is listening yet.')}</p>}
        </div>
      </div>

      {!inRoom && <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('live.confirmEnd', 'End the live event for everyone?'))) void run(() => liveApi.end(eventId)); }} className="block w-full rounded-2xl border border-rose-500 bg-rose-600/20 px-4 py-3 text-sm font-extrabold text-rose-100">{t('live.endEvent', 'End the event')}</button>}
    </div>
  );
}
