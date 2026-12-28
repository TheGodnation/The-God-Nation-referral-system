import type { VoiceTranslation } from './RoomTranslation';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { gatheringKicker } from '../../lib/gatheringName';
import { api } from '../../lib/api';
import { Avatar } from '../Avatar';
import { TokenText } from '../TokenText';
import { GatheringRoom } from './GatheringRoom';
import { GatheringShare } from './GatheringShare';

// The card of a gathering (group Bible meditation or prayer) in the assembly's chat: small and clear. It says what is on (LIVE, how
// many are in the room), shows the scripture, who is there and the reactions, and one big button opens the full-screen Meditation
// and Prayer Room (GatheringRoom). While the gathering is on, the card refreshes by itself.

export interface GatheringClip {
  durationMs: number;
  byteSize: number;
}

export interface GatheringSharingItem {
  id: string;
  personId: string;
  name: string;
  photoUrl: string | null;
  isOwn: boolean;
  createdAt: string;
  en: GatheringClip | null;
  fr: GatheringClip | null;
  note: string | null;
}

export interface GatheringInfo {
  eventId: string;
  communityId: string;
  kind: 'MEDITATION' | 'PRAYER';
  title: string;
  startsAt: string;
  endsAt: string;
  cancelled: boolean;
  stage: 'BEFORE' | 'MEDITATE' | 'SHARING' | 'CLOSING' | 'ENDED';
  scriptureRef: string | null;
  scripture: string | null;
  present: { count: number; faces: { personId: string; name: string; photoUrl: string | null }[] };
  mine: { startAt: string | null; endAt: string | null; tokens: number | null; tookPart?: boolean };
  windows: { startOpensAt: string; startClosesAt: string; endOpensAt: string; endClosesAt: string };
  reward: number;
  sharingOpen: boolean;
  isFounder: boolean;
  maxMs: number;
  founderWord: GatheringSharingItem | null;
  sharings: GatheringSharingItem[];
  /** The leader's directions and questions for the day (in the reader's language). */
  direction?: string | null;
  questions?: string[];
  /** The time line: the first part ends at openingEndsAt, the closing starts at closingAt. */
  openingEndsAt?: string;
  closingAt?: string;
  // The prayer card.
  leaders: { personId: string; name: string; photoUrl: string | null; role: 'LEAD' | 'HELPER' }[];
  canLead: boolean;
  topics: PrayerTopicItem[];
  rounds: PrayerRoundItem[];
  activeRoundId: string | null;
  /** The room: where the leaders have taken it, the leaders' words, reactions, comments and the member's own presence. */
  room: RoomInfo;
}

export interface RoomWord {
  id: string;
  /** What was given to this word (the closing word included). */
  reactions?: Record<ReactionKind, number>;
  myReactions?: ReactionKind[];
  kind: 'WORD' | 'CLOSING' | 'WELCOME' | 'GUIDE' | 'DIRECTION' | 'TEACHING' | 'PRAYER_CALL';
  personId: string;
  name: string;
  photoUrl: string | null;
  isFounder: boolean;
  createdAt: string;
  en: { durationMs: number } | null;
  fr: { durationMs: number } | null;
  note: string | null;
  translation?: VoiceTranslation | null;
}

/** A leader's direction or teaching in the Headquarters room: its place among its kind (seq) and how many of that kind there are (of). */
export interface LeaderWord extends RoomWord {
  kind: 'DIRECTION' | 'TEACHING' | 'PRAYER_CALL';
  seq: number;
  of: number;
}

export type QueueKind = 'SHARING' | 'WORD' | 'LIGHT' | 'CORRECTION';

/** What one language list is playing now: everyone in the list hears it from the same moment (startedAt, server time). */
export interface QueueHead {
  type: 'SHARING' | 'WORD';
  id: string;
  kind: QueueKind;
  name: string;
  photoUrl: string | null;
  isFounder: boolean;
  startedAt: string;
  endsAt: string;
  durationMs: number;
}

export interface QueueItem {
  type: 'SHARING' | 'WORD';
  id: string;
  kind: QueueKind;
  targetId: string | null;
  personId: string;
  name: string;
  photoUrl: string | null;
  isOwn: boolean;
  isFounder: boolean;
  createdAt: string;
  en: { durationMs: number } | null;
  fr: { durationMs: number } | null;
  note: string | null;
  playedEn: boolean;
  playedFr: boolean;
  playingEn: boolean;
  playingFr: boolean;
  /** What was given to this voice (Amen, Power, Glory, Love), and which of them this person gave. */
  reactions: Record<ReactionKind, number>;
  myReactions?: ReactionKind[];
  /** Leaders only: the voice is muted / the person is paused. */
  muted: boolean;
  paused: boolean;
  /** Recorded in one language only: its words, translated (see RoomTranslation). */
  translation?: VoiceTranslation | null;
}

export interface RoomQueue {
  paused: boolean;
  heads: { en: QueueHead | null; fr: QueueHead | null };
  items: QueueItem[];
  suspended: { personId: string; name: string; photoUrl: string | null; scope: 'ROOM' | 'DAY' | 'UNTIL_LIFTED'; until: string | null; told: boolean }[];
}

export type ReactionKind = 'AMEN' | 'POWER' | 'GLORY' | 'LOVE';

export interface LiveTeaching {
  id: string;
  part: number;
  /** A YouTube live: its video. Else the sound kept by the app. */
  videoId: string | null;
  ready: boolean;
  durationMs: number | null;
  createdAt: string;
}

export interface RoomInfo {
  step: 'BEFORE' | 'WELCOME' | 'MEDITATE' | 'WORD' | 'SHARING' | 'TOPICS' | 'PRAYER' | 'CLOSED';
  stepAt: string | null;
  closedAt: string | null;
  serverNow: string;
  sharingsOn: boolean;
  topicsOn: boolean;
  /** The leader opens these: members may contribute / give prayer requests only when they are open. */
  contributionsOpen?: boolean;
  topicsOpen?: boolean;
  /** The meditation countdown (server time), when the leader has started one. */
  meditationEndsAt?: string | null;
  listening: number;
  reactions: Record<ReactionKind, number>;
  recentReactions: { id: string; kind: string }[];
  comments: { id: string; personId: string; name: string; photoUrl: string | null; isOwn: boolean; isFounder: boolean; body: string; createdAt: string }[];
  myWord: RoomWord | null;
  closingWord: RoomWord | null;
  /** The leader's welcome and instructions for the night, and his instruction for the meditation (each heard in its own player). */
  welcome?: RoomWord | null;
  guide?: RoomWord | null;
  /** The Headquarters room lists the leader's directions and teachings first to last (see wordLabel). */
  ordered?: boolean;
  leaderWords?: LeaderWord[];
  /** Headquarters room: who came in a moment ago (first names), and the viewer's own name for the private welcome. */
  recentJoins?: { names: string[]; more: number } | null;
  meName?: string | null;
  me: { minutes: number; required: number; counted: boolean; amen: boolean; reacted: boolean; suspended?: boolean };
  canLead: boolean;
  /** The live inside the room: held in our app (people can speak too) or by YouTube; the switch is the National Coordinator's. */
  live?: { app: { id: string; provider: string; recorded?: boolean } | null; youtube: string | null; canSwitch: boolean; lastYoutube: string | null; /** When the live that is on was turned on. */ since?: string };
  /** The live teachings of the evening, kept for whoever comes later ("Part 1", "Part 2" ...). */
  recordings?: LiveTeaching[];
  /** The live line of voices, with what each language list is playing now. */
  queue: RoomQueue;
}

export interface PrayerTopicItem {
  id: string;
  personId: string;
  name: string;
  photoUrl: string | null;
  isOwn: boolean;
  text: string | null;
  audio: GatheringClip | null;
  private: boolean;
  createdAt: string;
}

export interface PrayerRoundItem {
  id: string;
  /** Its place in the evening: 1 = the first prayer, 2 = the second ... */
  number?: number;
  topicId: string | null;
  title: string | null;
  privateTopic: boolean;
  startedBy: string | null;
  startedByMe: boolean;
  startedAt: string;
  endsAt: string;
  plannedMs: number;
  active: boolean;
  /** Ended by a leader's Amen, not by the time running out. */
  endedByAmen?: boolean;
  instruction: GatheringClip | null;
  joined: number;
  /** What was given to the prayed-together recording, and which of them this person gave. */
  reactions?: Record<ReactionKind, number>;
  myReactions?: ReactionKind[];
  faces: { personId: string; name: string; photoUrl: string | null }[];
  voices: { id: string; personId: string; name: string; durationMs: number; offsetMs: number }[];
  /** small: the compact version of the same joined prayer (about 12 times smaller), when the leader's phone made it. */
  mix: { durationMs: number; byteSize: number; voices: number; small?: { byteSize: number; mime: string } | null } | null;
  mine: { joined: boolean; sent: boolean };
}

const REFRESH_MS = 20_000;
const FAST_REFRESH_MS = 4_000;

const clock = (iso: string, lang: string) => new Date(iso).toLocaleTimeString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
const tokenText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''));
export const REACTION_EMOJI: Record<ReactionKind, string> = { AMEN: '🙏', POWER: '🔥', GLORY: '🙌', LOVE: '❤️' };

/** onRemove: only the central admin gets it, to remove the card (and cancel the gathering) when it was posted by mistake. */
export function GatheringCard({ eventId, canRemoveAll = false, onRemove }: { eventId: string; canRemoveAll?: boolean; onRemove?: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [info, setInfo] = useState<GatheringInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [inRoom, setInRoom] = useState(false);

  const load = useCallback(async () => {
    try {
      setInfo(await api.get<GatheringInfo>(`/api/gatherings/${eventId}`));
    } catch {
      /* the card keeps what it had */
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  // While it is on (and for a while after), the card refreshes itself.
  const endsAt = info ? new Date(info.endsAt).getTime() : 0;
  const live = info ? !info.cancelled && now < endsAt + 2 * 60 * 60_000 : false;
  const fast = Boolean(info && (info.activeRoundId || info.rounds?.some((r) => !r.mix && r.voices.length < r.joined && now < new Date(r.endsAt).getTime() + 3 * 60_000)));
  useEffect(() => {
    if (!live) return;
    const tick = setInterval(() => setNow(Date.now()), fast ? 3_000 : 15_000);
    const refresh = setInterval(() => {
      // The room has its own, quicker refresh.
      if (!inRoom && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) void load();
    }, fast ? FAST_REFRESH_MS : REFRESH_MS);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, [live, fast, load, inRoom]);

  if (!info) return null;
  const prayer = info.kind === 'PRAYER';
  const startsAt = new Date(info.startsAt).getTime();
  const closed = info.room.step === 'CLOSED';
  const before = now < startsAt;
  const liveNow = !closed && !before && !info.cancelled;
  const scripture = info.scripture ?? '';
  const when = new Date(info.startsAt).toLocaleDateString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const reactions = info.room.reactions;
  const reactionTotal = Object.values(reactions).reduce((a, b) => a + b, 0);

  return (
    <div className="mx-auto my-3 w-[94%] max-w-md overflow-hidden rounded-[18px] bg-white text-sm shadow-[0_4px_14px_rgba(15,34,96,0.12)]" data-testid={`gathering-card-${eventId}`}>
      <div className="bg-[radial-gradient(120%_140%_at_100%_0%,#2442a8_0%,#0f2260_60%,#0a1745_100%)] px-3.5 py-3.5 text-white">
        <div className="flex items-center gap-2">
          {liveNow && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-[10.5px] font-extrabold uppercase tracking-wider" data-testid="gathering-live">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> {t('room.live_count', { count: Math.max(info.room.listening, info.present.count) })}
            </span>
          )}
          <p className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-gold-400">{t(gatheringKicker(info.kind, info.room.topicsOn))}</p>
        </div>
        <h3 className="mt-1 font-display text-[19px] font-bold leading-snug">{info.scriptureRef || info.title}</h3>
        <p className="text-[12.5px] text-indigo-200 first-letter:uppercase">
          {when} · {clock(info.startsAt, lang)} – {clock(info.endsAt, lang)}
        </p>
        {info.cancelled ? (
          <p className="mt-2 text-[12px] font-bold text-gold-400">{t('gathering.cancelled')}</p>
        ) : before ? (
          <p className="mt-2 text-[12px] font-bold text-gold-400" data-testid="gathering-status">{t('gathering.starts_at', { time: clock(info.startsAt, lang) })}</p>
        ) : closed ? (
          <p className="mt-2 text-[12px] font-bold text-gold-400" data-testid="gathering-status">{t('room.ended_listen')}</p>
        ) : null}
      </div>

      {scripture && (
        <div className="border-b border-slate-100 px-3.5 py-3" data-testid="gathering-scripture">
          <p className="line-clamp-3 whitespace-pre-line font-quote text-[15px] leading-relaxed text-slate-800">{scripture}</p>
        </div>
      )}

      {!info.cancelled && (
        <button
          type="button"
          onClick={() => setInRoom(true)}
          className="mx-3 mt-3 flex w-[calc(100%-1.5rem)] items-center justify-center gap-2 rounded-2xl bg-gold-400 px-3 py-3.5 text-[15.5px] font-black text-brand-900 shadow-sm active:scale-[0.99]"
          data-testid="gathering-enter"
        >
          ▶ {t(closed ? 'room.listen_room' : 'room.enter')}
        </button>
      )}

      <div className="px-3.5 py-3">
        <div className="flex items-center" data-testid="gathering-present">
          {info.present.faces.map((f, i) => (
            <span key={f.personId} className={`rounded-full ring-2 ring-white ${i > 0 ? '-ml-2' : ''}`}>
              <Avatar name={f.name} photoUrl={f.photoUrl} size={28} personId={f.personId} />
            </span>
          ))}
          {info.present.count > info.present.faces.length && (
            <span className="-ml-2 flex h-[28px] w-[28px] items-center justify-center rounded-full bg-indigo-100 text-[10.5px] font-bold text-brand-900 ring-2 ring-white">+{info.present.count - info.present.faces.length}</span>
          )}
          <span className={`text-[12.5px] font-semibold text-slate-600 ${info.present.count ? 'ml-2' : ''}`}>
            {info.present.count ? t('gathering.present', { count: info.present.count }) : t('gathering.nobody_yet')}
            {reactionTotal > 0 && <span data-testid="gathering-reactions"> · {(Object.keys(reactions) as ReactionKind[]).filter((k) => reactions[k] > 0).map((k) => `${REACTION_EMOJI[k]} ${reactions[k]}`).join(' ')}</span>}
          </span>
        </div>
        {/* No promise of King's Tokens on the card (the founder, 6 December 2026): only the member who received them sees it, afterwards. */}
        {info.mine.tokens ? (
          <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-amber-900" data-testid="gathering-reward">
            👑 <TokenText text={t('gathering.reward_got', { n: tokenText(info.mine.tokens) })} />
          </p>
        ) : null}
        {!info.cancelled && <GatheringShare eventId={info.eventId} title={info.scriptureRef ? `${info.title} · ${info.scriptureRef}` : info.title} when={`${when} · ${clock(info.startsAt, lang)}`} />}
      </div>

      {onRemove && (
        <div className="border-t border-slate-100 px-3.5 py-2 text-right">
          <button type="button" onClick={onRemove} className="text-[12.5px] font-bold text-red-700 underline" data-testid="gathering-remove">
            🗑️ {t('room.card_remove')}
          </button>
        </div>
      )}

      {inRoom && <GatheringRoom info={info} onInfo={setInfo} onRefresh={load} onClose={() => setInRoom(false)} canRemoveAll={canRemoveAll} />}
    </div>
  );
}
