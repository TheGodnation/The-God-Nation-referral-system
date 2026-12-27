import { useTranslation } from 'react-i18next';
import { Avatar } from '../Avatar';
import { liveApi, type LivePerson, type LiveState } from '../../lib/liveEvent';
import type { useLiveRoom } from '../../lib/useLiveRoom';

// The parts of a live event's screen that its own page (MemberLiveEventPage) and the prayer room (RoomLive) share: each person's own
// microphone, and the host's controls. One thing to steer (the founder, 27 December 2026): everybody can speak, or only the host.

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

export function HostPanel({ state, eventId, run, busy, room, captions, inRoom = false }: { /** In the prayer room the live is turned off by the room's own switch. */ inRoom?: boolean; captions: React.ReactNode; state: LiveState; eventId: string; run: Run; busy: boolean; room: ReturnType<typeof useLiveRoom> }) {
  const { t } = useTranslation();
  const ev = state.event;
  const open = ev.openMics === true;
  const people = state.listeners ?? [];
  return (
    <div className="space-y-3 px-4 pb-10 pt-3">
      <div className="flex items-center gap-3 rounded-2xl bg-white/10 p-3">
        <Face p={state.host} size={48} ring talking={room.talking.has(state.host.personId)} />
        <p className="min-w-0 flex-1 truncate font-bold">{state.host.name}</p>
        <button type="button" onClick={() => void room.setMic(!room.micOn)} className={`rounded-full px-4 py-2 text-sm font-extrabold ${room.micOn ? 'bg-emerald-500/25 text-emerald-100' : 'bg-rose-500/25 text-rose-100'}`}>{room.micOn ? '🎙️ ' + t('live.micOnLabel', 'Microphone on') : '🔇 ' + t('live.micOffLabel', 'Muted')}</button>
      </div>

      {/* The one thing the host steers: who can be heard. What is so now, and the button that changes it. */}
      <div className={`rounded-3xl border-2 p-4 text-center ${open ? 'border-emerald-400 bg-emerald-500/15' : 'border-rose-400 bg-rose-500/15'}`} data-testid="live-all-mics">
        <p className="text-[20px] font-black leading-snug">{open ? `🎙️ ${t('live.allMicsOpen')}` : `🔇 ${t('live.allMicsClosed')}`}</p>
        <button type="button" disabled={busy} onClick={() => void run(() => liveApi.openMics(eventId, !open))} className={`mt-3 block w-full rounded-2xl px-4 py-5 text-[20px] font-black text-white shadow-lg disabled:opacity-50 ${open ? 'bg-rose-600' : 'bg-emerald-600'}`} data-testid="live-mics-switch">
          {open ? `🔇 ${t('live.muteAll')}` : `🎙️ ${t('live.openAll')}`}
        </button>
      </div>

      {captions}

      <div className="rounded-2xl bg-white/10 p-3" data-testid="live-people">
        <p className="mb-2 text-[13px] font-extrabold text-white/80">{t('live.inTheLive', { count: state.listening })}</p>
        <div className="flex flex-wrap gap-3">
          {people.map((p) => (
            <span key={p.personId} className="flex w-16 flex-col items-center gap-1 text-center">
              <Face p={p} size={44} talking={room.talking.has(p.personId)} />
              <span className="w-full truncate text-[11.5px] font-bold">{p.name.split(' ')[0]}</span>
            </span>
          ))}
          {people.length === 0 && <p className="text-sm text-white/65">{t('live.nobodyYet', 'Nobody is listening yet.')}</p>}
        </div>
      </div>

      {!inRoom && <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('live.confirmEnd', 'End the live event for everyone?'))) void run(() => liveApi.end(eventId)); }} className="block w-full rounded-2xl border border-rose-500 bg-rose-600/20 px-4 py-3 text-sm font-extrabold text-rose-100">{t('live.endEvent', 'End the event')}</button>}
    </div>
  );
}
