import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { formatDuration } from '../../lib/chatMedia';
import { ringBell } from '../../lib/bell';
import { Avatar } from '../Avatar';
import { GatheringBody } from './GatheringBody';
import { roomWordLabel } from '../../lib/roomWordLabel';
import { GatheringRecorder } from './GatheringRecorder';
import { REACTION_EMOJI, type GatheringInfo, type LeaderWord, type ReactionKind, type RoomWord } from './GatheringCard';
import { ReactionPanel } from './ReactionPanel';
import { RoomTranslation } from './RoomTranslation';
import { RoomLive } from '../live/RoomLive';
import { LiveTeachings } from '../live/LiveTeachings';
import type { ReactionAim, ReactionTarget } from './RoomQueue';

// The Meditation and Prayer Room (decided by the central admin on 10 December 2026): a full-screen room, simple enough for anyone.
// Three or four big steps with pictures at the top (Meditate, Listen, Pray, Amen), one sentence saying what is happening, one big
// button, five reaction buttons with their names, and a comment line. The day's leaders steer it live (their word, the sharings,
// the prayer, a closing word that everyone goes to at once). Presence is measured by itself: while the room is open on the screen
// the phone says "still here" every minute; half the time plus a reaction or the closing "Amen, I was here" makes the member present.

const HEARTBEAT_MS = 60_000;
const REFRESH_MS = 4_000;
const FLOAT_MS = 3_200;

type Step = 'welcome' | 'meditate' | 'listen' | 'topics' | 'pray' | 'amen';
type OStep = 'WELCOME' | 'MEDITATE' | 'SHARING' | 'TOPICS' | 'PRAYER' | 'CLOSED';
const OSTEP_ICON: Record<OStep, string> = { WELCOME: '👋', MEDITATE: '📖', SHARING: '🎙', TOPICS: '📝', PRAYER: '🙏', CLOSED: '✝' };
const toOStep = (step: string): OStep => (step === 'WORD' ? 'SHARING' : step === 'BEFORE' ? 'WELCOME' : (step as OStep));

export function GatheringRoom({ info, onInfo, onRefresh, onClose, canRemoveAll }: { info: GatheringInfo; onInfo: (next: GatheringInfo) => void; onRefresh: () => Promise<void>; onClose: () => void; canRemoveAll: boolean }) {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const room = info.room;
  const [now, setNow] = useState(() => Date.now());
  const [recording, setRecording] = useState<null | { mode: 'sharing' | 'word' | 'closing' | 'light' | 'correction' | 'welcome' | 'guide' | 'direction' | 'teaching' | 'prayercall'; target?: { id: string; name: string } }>(null);
  const [text, setText] = useState('');
  // Who the reaction buttons are for right now (the voice playing, else the whole room); the floating button uses it.
  const [aim, setAim] = useState<ReactionAim | null>(null);
  const [reactSheet, setReactSheet] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [floats, setFloats] = useState<{ id: string; kind: string; left: number }[]>([]);
  const [playingWord, setPlayingWord] = useState<string | null>(null);
  const [needsTap, setNeedsTap] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const seenReactions = useRef<Set<string>>(new Set(room.recentReactions.map((r) => r.id)));
  const seenWords = useRef<Set<string>>(new Set([room.closingWord?.id].filter(Boolean) as string[]));
  const commentsEnd = useRef<HTMLDivElement>(null);
  // The leader's directions and teachings (Headquarters room): each new one comes as a pop-up; what was there when the room opened is only in the list.
  const leaderWords = room.leaderWords ?? [];
  const seenLeaderWords = useRef<Set<string>>(new Set(leaderWords.map((w) => w.id)));
  const [popup, setPopup] = useState<LeaderWord | null>(null);
  // Headquarters room: an alert on the screen at every new step (with a soft bell), and a private welcome for whoever comes in.
  const prevStep = useRef(room.step);
  const [stepAlert, setStepAlert] = useState<OStep | null>(null);
  const [welcomePop, setWelcomePop] = useState(() => Boolean(room.ordered && !room.canLead && room.meName && room.step !== 'CLOSED' && room.step !== 'BEFORE'));

  // The room refreshes every few seconds, and counts the clock.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const refresh = setInterval(() => {
      if (document.visibilityState !== 'hidden') void onRefresh();
    }, REFRESH_MS);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, [onRefresh]);

  // "Still here", every minute, while the room is open on the screen (not in the background). The screen is kept awake.
  const closed = room.step === 'CLOSED';
  useEffect(() => {
    if (closed) return;
    const beat = () => {
      if (document.visibilityState === 'visible') void api.post(`/api/gatherings/${info.eventId}/here`, {}).catch(() => {});
    };
    beat();
    const id = setInterval(beat, HEARTBEAT_MS);
    document.addEventListener('visibilitychange', beat);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', beat);
    };
  }, [closed, info.eventId]);
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let gone = false;
    const ask = async () => {
      try {
        const nav = navigator as unknown as { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
        const got = await nav.wakeLock?.request('screen');
        if (gone) void got?.release();
        else lock = got ?? null;
      } catch {
        /* the phone may refuse: the room still works */
      }
    };
    void ask();
    const again = () => document.visibilityState === 'visible' && void ask();
    document.addEventListener('visibilitychange', again);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', again);
      void lock?.release().catch(() => {});
    };
  }, []);
  useEffect(() => () => audioRef.current?.pause(), []);

  // Other people's reactions float up the screen as they come (each once).
  useEffect(() => {
    const fresh = room.recentReactions.filter((r) => !seenReactions.current.has(r.id));
    if (fresh.length === 0) return;
    fresh.forEach((r) => seenReactions.current.add(r.id));
    float(fresh.slice(-6).map((r) => r.kind));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.recentReactions]);
  function float(kinds: string[]) {
    const made = kinds.map((kind) => ({ id: `${Date.now()}-${Math.random()}`, kind, left: 10 + Math.random() * 70 }));
    setFloats((f) => [...f, ...made]);
    setTimeout(() => setFloats((f) => f.filter((x) => !made.some((m) => m.id === x.id))), FLOAT_MS);
  }

  // The closing word is played at once for everyone in the room (anything playing live has stopped). The leaders' other words play
  // in the live line, the same for everybody.
  const wordUrl = useCallback(async (w: RoomWord, which: 'en' | 'fr') => (await api.get<{ url: string }>(`/api/gatherings/${info.eventId}/words/${w.id}/url?lang=${which}`)).url, [info.eventId]);
  const playWord = useCallback(
    async (w: RoomWord, auto = false) => {
      const which: 'en' | 'fr' = w[lang] ? lang : lang === 'en' ? 'fr' : 'en';
      if (!w[which]) return;
      if (!auto && playingWord === w.id) {
        audioRef.current?.pause();
        setPlayingWord(null);
        return;
      }
      audioRef.current?.pause();
      try {
        const audio = new Audio(await wordUrl(w, which));
        audioRef.current = audio;
        audio.onended = () => setPlayingWord((p) => (p === w.id ? null : p));
        setPlayingWord(w.id);
        await audio.play();
        setNeedsTap(null);
      } catch {
        // The phone asked for a tap first: the button says so.
        setPlayingWord(null);
        if (auto) setNeedsTap(w.id);
      }
    },
    [lang, playingWord, wordUrl],
  );
  useEffect(() => {
    const w = room.closingWord;
    if (w && !seenWords.current.has(w.id)) {
      seenWords.current.add(w.id);
      void playWord(w, true);
    }
  }, [room.closingWord, playWord]);

  useEffect(() => {
    const fresh = leaderWords.filter((w) => !seenLeaderWords.current.has(w.id));
    if (fresh.length === 0) return;
    fresh.forEach((w) => seenLeaderWords.current.add(w.id));
    // The leader who sent it does not need the pop-up.
    if (!room.canLead) setPopup(fresh[fresh.length - 1]);
  }, [leaderWords, room.canLead]);

  useEffect(() => {
    if (prevStep.current === room.step) return;
    prevStep.current = room.step;
    if (room.ordered && !room.canLead) {
      setStepAlert(toOStep(room.step));
      setWelcomePop(false);
      ringBell();
    }
  }, [room.step, room.ordered, room.canLead]);
  useEffect(() => {
    if (!stepAlert) return;
    const id = setTimeout(() => setStepAlert(null), 10_000);
    return () => clearTimeout(id);
  }, [stepAlert]);
  useEffect(() => {
    if (!welcomePop) return;
    const id = setTimeout(() => setWelcomePop(false), 14_000);
    return () => clearTimeout(id);
  }, [welcomePop]);

  useEffect(() => {
    // Only the comments' own box moves to its newest line: the room itself stays where the person is reading (the live is at the top).
    const box = commentsEnd.current?.parentElement;
    if (box) box.scrollTop = box.scrollHeight;
  }, [room.comments.length]);

  async function run<T>(fn: () => Promise<T>) {
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      return null;
    }
  }
  const act = async (path: string, method: 'post' | 'put' | 'delete', body: unknown = {}) => {
    const next = await run(() => (method === 'put' ? api.put<GatheringInfo>(path, body) : method === 'delete' ? api.delete<GatheringInfo>(path) : api.post<GatheringInfo>(path, body)));
    if (next && 'room' in (next as object)) onInfo(next as GatheringInfo);
  };
  const base = `/api/gatherings/${info.eventId}`;
  const react = (kind: ReactionKind, target: ReactionTarget = null) => {
    float([kind]);
    void act(`${base}/reactions`, 'post', { kind, target });
  };
  const sendComment = () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    void act(`${base}/comments`, 'post', { body });
  };

  // ---- What the screen says ----
  const startsAt = new Date(info.startsAt).getTime();
  const endsAt = new Date(info.endsAt).getTime();
  const step = room.step;
  const prayerUsed = room.topicsOn || info.rounds.length > 0 || step === 'PRAYER';
  const steps: { key: Step; icon: string; label: string }[] = [
    { key: 'welcome', icon: '👋', label: t('room.step_welcome') },
    { key: 'meditate', icon: '📖', label: t('room.step_meditate') },
    ...(room.sharingsOn || room.myWord ? [{ key: 'listen' as Step, icon: room.ordered ? '🎙' : '🎧', label: t(room.ordered ? 'room.step_share' : 'room.step_listen') }] : []),
    ...(room.ordered ? [{ key: 'topics' as Step, icon: '📝', label: t('room.step_topics') }] : []),
    ...(prayerUsed ? [{ key: 'pray' as Step, icon: '🙏', label: t('room.step_pray') }] : []),
    { key: 'amen', icon: '🙏', label: t('room.step_amen') },
  ];
  const at: Step | null = step === 'WELCOME' ? 'welcome' : step === 'MEDITATE' ? 'meditate' : step === 'WORD' || step === 'SHARING' ? 'listen' : step === 'TOPICS' ? 'topics' : step === 'PRAYER' ? 'pray' : step === 'CLOSED' ? 'amen' : null;
  const order = steps.map((s) => s.key);
  const atIndex = at ? order.indexOf(at === 'listen' && !order.includes('listen') ? 'meditate' : at) : -1;
  const active = info.rounds.find((r) => r.id === info.activeRoundId) ?? null;
  const left = info.openingEndsAt ? Math.max(0, new Date(info.openingEndsAt).getTime() - now) : 0;
  const leader = room.canLead;
  // The meditation countdown the leader set (server time, so every phone shows the same).
  const serverOffset = useMemo(() => Date.parse(room.serverNow) - Date.now(), [room.serverNow]);
  const countdownLeft = room.meditationEndsAt ? Date.parse(room.meditationEndsAt) - (now + serverOffset) : null;
  const timeUp = step === 'MEDITATE' && countdownLeft !== null && countdownLeft <= 0;
  const clockText = (ms: number) => {
    const total = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };
  const [medMinutes, setMedMinutes] = useState(() => {
    const planned = info.openingEndsAt ? Math.round((new Date(info.openingEndsAt).getTime() - new Date(info.startsAt).getTime()) / 60_000) : 20;
    return planned >= 1 && planned <= 180 ? planned : 20;
  });
  const status =
    now < startsAt
      ? t('room.status_before', { time: new Date(info.startsAt).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) })
      : step === 'CLOSED'
      ? t('room.status_closed')
      : step === 'WELCOME'
      ? t('room.status_welcome')
      : step === 'MEDITATE'
      ? countdownLeft !== null
        ? countdownLeft > 0
          ? t('room.status_meditate')
          : t('room.status_meditate_done')
        : left > 0 && !room.myWord
        ? t('room.status_meditate_left', { min: Math.ceil(left / 60_000) })
        : t('room.status_meditate')
      : step === 'TOPICS'
      ? t('room.status_topics')
      : step === 'WORD'
      ? t('room.status_word', { name: room.myWord?.name ?? '' })
      : step === 'PRAYER'
      ? active
        ? t('room.status_praying')
        : t('room.status_pray_time')
      : t('room.status_sharing');
  const myParts = room.queue.items.filter((i) => i.isOwn && i.kind === 'SHARING').length;
  const paused = Boolean(room.me.suspended);
  // While the live is on everyone listens; recording opens when it is off (the founder, 27 December 2026). Someone already recording when
  // it starts may finish: the live is quiet on their phone until then (lib/liveQuiet.ts).
  const liveOn = Boolean(room.live?.app || room.live?.youtube);
  const canShare = room.sharingsOn && info.sharingOpen && !closed && !paused && !liveOn && (leader || myParts < 3);
  const amenOpen = closed || now >= endsAt;
  // "👉 Now: …": the one thing to do, in a few words, for whoever is looking at the screen.
  const roundMine = active?.mine.joined ?? false;
  // The live is the one thing to follow (unless prayer points are being given, or everyone is praying): the page says only that.
  const teachingLive = liveOn && !active && step !== 'TOPICS';
  const nowText: { text: string; sub?: string } | null = closed || now < startsAt
    ? null
    : active
    ? { text: roundMine ? t('room.now_praying') : t('room.now_join'), sub: roundMine ? t('room.now_praying_sub') : t('room.now_join_sub') }
    : teachingLive
    ? leader
      ? null
      : { text: t('roomlive.now_listen'), sub: room.live?.app ? t('roomlive.now_listen_app') : t('roomlive.now_listen_youtube') }
    : step === 'TOPICS' && !leader
    ? { text: t('room.now_topics'), sub: t('room.topic_consent') }
    : step === 'WELCOME'
    ? { text: room.welcome ? t('room.now_welcome') : t('room.now_welcome_wait') }
    : step === 'MEDITATE'
    ? timeUp
      ? { text: t('room.now_wait_share') }
      : { text: t('room.now_meditate'), sub: t('room.next_share') }
    : !leader && room.topicsOpen && room.topicsOn && !paused
    ? { text: t('room.now_topics'), sub: t('room.now_topics_sub') }
    : canShare && myParts === 0
    ? { text: t('room.now_share'), sub: t('room.now_share_sub') }
    : !leader && room.sharingsOn && !info.sharingOpen
    ? { text: t('room.now_wait_share') }
    : null;
  // The bell: when the meditation time runs out on a member's phone, once.
  const bellRung = useRef(false);
  useEffect(() => {
    if (timeUp && !leader && !bellRung.current) {
      bellRung.current = true;
      ringBell();
    }
    if (!timeUp) bellRung.current = false;
  }, [timeUp, leader]);
  const wordPanel = (w: RoomWord | null, title: string, testid: string) =>
    w ? (
      <div className="rounded-2xl bg-white/[0.08] p-3" data-testid={testid}>
        <p className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.12em] text-gold-400">{title}</p>
        <div className="flex items-center gap-2.5">
          <span className="rounded-full ring-2 ring-gold-400">
            <Avatar name={w.name} photoUrl={w.photoUrl} size={44} personId={w.personId} />
          </span>
          <span className="min-w-0 flex-1 text-[14px] font-bold">{w.name}</span>
          <button
            type="button"
            onClick={() => void playWord(w)}
            className={`rounded-full px-3 py-2 text-[13px] font-extrabold ${needsTap === w.id ? 'animate-pulse bg-gold-400 text-brand-900' : 'bg-white/15 text-white'}`}
            data-testid={`${testid}-play`}
          >
            {playingWord === w.id ? '❚❚' : '▶'} {needsTap === w.id ? t('room.tap_to_listen') : formatDuration((w[lang] ?? w.en ?? w.fr)?.durationMs ?? 0)}
          </button>
        </div>
        {w.note && <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-indigo-50">{w.note}</p>}
        <div className="-ml-[44px]">
          <RoomTranslation translation={w.translation} follow={lang} progress={null} testId={`${testid}-tr`} dark />
        </div>
      </div>
    ) : null;

  const ostep = toOStep(step);
  const ostepTitle = (k: OStep) => t(`room.ostep.${k}.title`);
  const ostepHow = (k: OStep) => t(`room.ostep.${k}.how`);
  const joinedLine = room.recentJoins
    ? room.recentJoins.more > 0
      ? t('room.joined_more', { names: room.recentJoins.names.join(', '), count: room.recentJoins.more })
      : t('room.joined_some', { names: room.recentJoins.names.join(', ') })
    : null;
  // The leader's desk (Headquarters room): what is on now, one big button for the next step, what to say, what was sent.
  const nextStep: { label: string; run: () => void } | null =
    ostep === 'WELCOME'
      ? { label: t('room.desk_next_meditate', { min: medMinutes }), run: () => void act(`${base}/meditation`, 'post', { minutes: medMinutes }) }
      : ostep === 'MEDITATE'
      ? { label: t('room.desk_next_sharing'), run: () => void act(`${base}/step`, 'put', { step: 'SHARING' }) }
      : ostep === 'SHARING'
      ? { label: t('room.desk_next_topics'), run: () => void act(`${base}/step`, 'put', { step: 'TOPICS' }) }
      : ostep === 'TOPICS'
      ? { label: t('room.desk_next_prayer'), run: () => void act(`${base}/step`, 'put', { step: 'PRAYER' }) }
      : ostep === 'PRAYER'
      ? { label: t('room.desk_next_close'), run: () => setRecording({ mode: 'closing' }) }
      : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[radial-gradient(130%_80%_at_50%_0%,#1d2e78_0%,#0b1640_55%,#060c26_100%)] text-white" role="dialog" aria-modal="true" aria-label={t('room.title')} data-testid="gathering-room">
      <style>{`@keyframes gr-float{from{transform:translateY(0) scale(1);opacity:1}to{transform:translateY(-260px) scale(1.4);opacity:0}}`}</style>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-3 text-[12px] text-indigo-200">
          <button type="button" onClick={onClose} aria-label={t('room.back')} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[13.5px] font-extrabold text-white active:scale-95" data-testid="room-close">
            <span aria-hidden="true" className="text-[17px] leading-none">←</span> {t('room.back')}
          </button>
          {!closed ? (
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-center text-[11.5px] font-extrabold text-white" data-testid="room-live">
              👥 {t('room.people_here', { count: Math.max(room.listening, 1) })}
            </span>
          ) : (
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider">{t('room.ended')}</span>
          )}
          <span className="text-[11.5px] font-bold text-emerald-300" data-testid="room-here">
            {room.me.counted ? `✓ ${t('room.counted')}` : room.me.minutes > 0 && !closed ? `● ${t('room.here', { min: room.me.minutes })}` : ''}
          </span>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-24 pt-3">
          {!closed && room.live && <RoomLive live={room.live} communityId={info.communityId} turnOn={async (body) => onInfo(await api.post<GatheringInfo>(`${base}/live`, body))} turnOff={async () => onInfo(await api.delete<GatheringInfo>(`${base}/live`))} />}
          {joinedLine && (
            <p className="rounded-full bg-white/10 px-3 py-1.5 text-center text-[12.5px] font-bold text-indigo-100" data-testid="room-joined">
              👋 {joinedLine}
            </p>
          )}
          <div className="flex gap-1.5" data-testid="room-steps">
            {steps.map((s, i) => {
              const on = i === atIndex;
              const done = atIndex > i;
              return (
                <div key={s.key} className={`flex-1 rounded-2xl px-1 py-2 text-center text-[11.5px] font-bold ${on ? 'bg-gold-400 text-brand-900' : done ? 'bg-white/[0.07] text-emerald-300' : 'bg-white/[0.07] text-indigo-200'}`} aria-current={on ? 'step' : undefined} data-testid={`room-step-${s.key}`}>
                  <b className="block text-[22px] leading-tight">{done ? '✓' : s.icon}</b>
                  {s.label}
                </div>
              );
            })}
          </div>

          {!teachingLive && (
            <p className="text-center text-[19px] font-extrabold leading-snug" data-testid="room-status">
              {status}
            </p>
          )}

          {!teachingLive && room.ordered && !leader && !closed && now >= startsAt && (
            <>
              <div className="rounded-3xl bg-gradient-to-b from-[#2d49d6] to-[#16227a] px-4 py-3 text-center shadow-[0_0_34px_rgba(70,100,255,0.5)] ring-1 ring-white/25" data-testid="room-banner">
                <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-gold-400">{t('room.alert_now')}</p>
                <p className="text-[26px] font-black leading-tight">
                  {OSTEP_ICON[ostep]} {ostepTitle(ostep)}
                </p>
              </div>
              <div className="rounded-2xl border border-dashed border-white/30 bg-white/[0.06] px-3 py-2.5 text-[13.5px] leading-relaxed text-indigo-50" data-testid="room-how">
                <b className="text-gold-400">{t('room.how_title')}:</b> {ostepHow(ostep)}
              </div>
            </>
          )}
          {nowText && (
            <div className="rounded-2xl bg-gold-400 px-3.5 py-2.5 text-center text-brand-900" data-testid="now-line">
              <p className="text-[15.5px] font-black">👉 {t('room.now_label')}: {nowText.text}</p>
              {nowText.sub && <p className="text-[12px] font-bold opacity-75">{nowText.sub}</p>}
            </div>
          )}
          {room.ordered && leaderWords.length > 0 && (
            <div data-testid="leader-words">
              <div className="flex items-center justify-between rounded-2xl bg-gradient-to-r from-red-600 to-rose-600 px-3.5 py-2 text-[13.5px] font-black uppercase tracking-wide shadow-[0_6px_18px_rgba(220,38,38,0.35)]">
                <span>🎧 {t('room.words_title')}</span>
                <span>{leaderWords.length}</span>
              </div>
              <p className="mt-1 flex justify-between px-1 text-[11.5px] font-extrabold text-gold-400">
                <span>▼ {t('room.words_follow')}</span>
                <span className="text-indigo-200">{t('room.words_newest_last')}</span>
              </p>
              <div className="mt-1.5 space-y-2">
                {leaderWords.map((w, i) => (
                  <div key={w.id} className={i === leaderWords.length - 1 && leaderWords.length > 1 ? 'rounded-2xl ring-2 ring-red-500/70' : ''}>
                    {wordPanel(w, `${i + 1} · ${roomWordLabel(t, w)}`, `leader-word-${i + 1}`)}
                  </div>
                ))}
              </div>
              <p className="mt-1.5 rounded-xl bg-white/[0.06] px-3 py-2 text-[12.5px] text-indigo-100">{t('room.words_how')}</p>
            </div>
          )}
          {!liveOn && room.recordings && room.recordings.length > 0 && <LiveTeachings eventId={info.eventId} items={room.recordings} onRemove={canRemoveAll ? (id) => act(`${base}/recordings/${id}`, 'delete') : undefined} />}
          {step === 'WELCOME' && !room.welcome && <p className="text-center text-[13px] text-indigo-200" data-testid="welcome-hint">{t('room.welcome_hint')}</p>}
          {(step === 'WELCOME' || step === 'MEDITATE') && wordPanel(room.welcome ?? null, t('room.the_welcome'), 'room-welcome')}
          {step === 'MEDITATE' && wordPanel(room.guide ?? null, t('room.the_guide'), 'room-guide')}
          {step === 'MEDITATE' && countdownLeft !== null && countdownLeft > 0 && (
            <div className="text-center" data-testid="meditate-clock">
              <p className="text-[54px] font-black tabular-nums leading-none text-gold-400">{clockText(countdownLeft)}</p>
              <p className="mt-1 text-[12.5px] text-indigo-200">{t('room.meditate_minutes_left')}</p>
            </div>
          )}
          {!closed && !leader && !teachingLive && step !== 'BEFORE' && room.sharingsOn && !info.sharingOpen && (
            <p className="rounded-2xl bg-white/[0.07] px-3 py-3 text-center text-[13.5px] font-semibold text-indigo-100" data-testid="contrib-locked">
              {t('room.contrib_locked')}
            </p>
          )}
          {wordPanel(room.closingWord, t('room.closing_word'), 'room-closing-word')}
          {room.closingWord && (
            <div className="-mt-1 rounded-2xl border border-gold-400/30 bg-gold-400/[0.06] px-3 pb-3" data-testid="closing-reactions">
              <ReactionPanel tone="gold" what={t('room.react_what_closing')} counts={room.closingWord.reactions} onReact={(k) => react(k, { type: 'WORD', id: room.closingWord!.id })} />
            </div>
          )}
          {wordPanel(room.myWord, t('room.the_word'), 'room-word')}

          {paused && (
            <p className="rounded-2xl bg-red-500/15 px-3 py-3 text-center text-[13.5px] font-bold text-red-200" data-testid="room-paused">
              ⏸ {t('room.you_paused')}
            </p>
          )}

          {/* The one big button. */}
          {canShare && myParts === 0 && (
            <div className="text-center" data-testid="share-guide">
              <p className="text-[22px] font-black leading-snug">{t('room.share_title')}</p>
              <p className="text-[14px] font-semibold text-indigo-200">{t('room.share_title_sub')}</p>
              <div className="mt-3 flex gap-2">
                {[['🔴', 'room.pic_speak'], ['⏹', 'room.pic_stop'], ['📤', 'room.pic_send']].map(([icon, key], i) => (
                  <div key={key} className="flex-1 rounded-2xl bg-white/[0.09] px-1 py-3 text-[12.5px] font-extrabold">
                    <span className="mx-auto mb-1.5 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-gold-400 text-[12px] text-brand-900">{i + 1}</span>
                    <b className="block text-[30px] leading-tight">{icon}</b>
                    {t(key)}
                  </div>
                ))}
              </div>
            </div>
          )}
          {canShare && (
            <button type="button" onClick={() => setRecording({ mode: 'sharing' })} className="w-full rounded-[20px] bg-gold-400 py-4 text-[18px] font-black text-brand-900 shadow-[0_8px_24px_rgba(245,197,66,0.25)] active:scale-[0.99]" data-testid="gathering-share">
              🎙 {myParts > 0 ? t('room.another_part') : t('room.share_big')}
              {myParts === 0 && <small className="block text-[12.5px] font-bold opacity-75">{t('room.share_big_sub')} 👆</small>}
            </button>
          )}
          {teachingLive && !leader && room.sharingsOn && <p className="text-center text-[13px] font-semibold text-indigo-200" data-testid="share-in-live">{t('roomlive.share_note')}</p>}
          {amenOpen && !room.me.amen && (
            <button type="button" onClick={() => void act(`${base}/amen`, 'post')} className="w-full rounded-[20px] bg-green-600 py-4 text-[19px] font-black text-white active:scale-[0.99]" data-testid="room-amen">
              🙏 {t('room.amen_big')}
              <small className="block text-[12.5px] font-bold opacity-85">{t('room.amen_hint')}</small>
            </button>
          )}
          {room.me.amen && (
            <p className="rounded-2xl bg-green-600/20 px-3 py-3 text-center text-[14px] font-bold text-emerald-200" data-testid="room-amen-done">
              ✓ {t('room.amen_done')}
            </p>
          )}

          {leader && !closed && room.ordered && (
            <div className="rounded-2xl border border-gold-400/40 bg-gold-400/[0.08] p-3" data-testid="room-desk">
              <p className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.12em] text-gold-400">{t('room.leader_title')}</p>
              <div className="rounded-2xl bg-white/[0.08] p-3" data-testid="desk-now">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-gold-400">{t('room.desk_now')}</p>
                <p className="text-[24px] font-black leading-tight">
                  {OSTEP_ICON[ostep]} {ostepTitle(ostep)}
                </p>
                {ostep === 'MEDITATE' && countdownLeft !== null && countdownLeft > 0 && <p className="text-[13px] font-bold text-indigo-100">{clockText(countdownLeft)} {t('room.leader_minutes_left')}</p>}
              </div>
              {timeUp && (
                <p className="mt-2 rounded-xl bg-amber-100 p-2.5 text-[13px] font-extrabold text-amber-900" data-testid="time-up">
                  {t('room.leader_time_up')}
                </p>
              )}
              {ostep === 'WELCOME' && (
                <div className="mt-2" data-testid="desk-minutes">
                  <p className="text-[11.5px] font-bold text-indigo-200">{t('room.desk_minutes')}</p>
                  <span className="mt-1 flex gap-1.5" role="radiogroup">
                    {[10, 15, 20, 30, 45].map((m) => (
                      <button key={m} type="button" role="radio" aria-checked={medMinutes === m} className={`flex-1 rounded-lg px-1 py-1.5 text-[13px] font-extrabold ${medMinutes === m ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => setMedMinutes(m)}>
                        {m}
                      </button>
                    ))}
                  </span>
                </div>
              )}
              {ostep === 'MEDITATE' && room.meditationEndsAt && (
                <span className="mt-2 flex gap-1.5 text-[13px] font-extrabold">
                  <button type="button" className="flex-1 rounded-lg bg-white/15 px-1 py-2" onClick={() => void act(`${base}/meditation/adjust`, 'post', { delta: -5 })} data-testid="leader-minus5">{t('room.leader_minus5')}</button>
                  <button type="button" className="flex-1 rounded-lg bg-white/15 px-1 py-2" onClick={() => void act(`${base}/meditation/adjust`, 'post', { delta: 5 })} data-testid="leader-plus5">{t('room.leader_plus5')}</button>
                  <button type="button" className="flex-1 rounded-lg bg-white/15 px-1 py-2" onClick={() => void act(`${base}/meditation/finish`, 'post')} data-testid="leader-finish">{t('room.leader_finish_now')}</button>
                </span>
              )}
              {nextStep && (
                <button type="button" className="mt-3 w-full rounded-2xl bg-gold-400 px-3 py-4 text-[18px] font-black text-brand-900 shadow-[0_8px_24px_rgba(245,197,66,0.25)] active:scale-[0.99]" onClick={nextStep.run} data-testid="desk-next">
                  {nextStep.label}
                </button>
              )}
              <p className="mb-1.5 mt-4 text-[11px] font-extrabold uppercase tracking-[0.12em] text-gold-400">{t('room.desk_say')}</p>
              <div className="grid grid-cols-3 gap-1.5 text-[12.5px] font-extrabold">
                <button type="button" className="rounded-xl bg-white/10 px-1 py-2.5" onClick={() => setRecording({ mode: 'direction' })} data-testid="leader-direction">
                  🎙 {t('room.leader_direction')}
                  <small className="mt-0.5 block text-[10.5px] font-bold opacity-70">{t('room.leader_next_is', { label: roomWordLabel(t, { kind: 'DIRECTION', seq: leaderWords.filter((w) => w.kind === 'DIRECTION').length + 1, of: leaderWords.filter((w) => w.kind === 'DIRECTION').length + 1 }) })}</small>
                </button>
                <button type="button" className="rounded-xl bg-white/10 px-1 py-2.5" onClick={() => setRecording({ mode: 'teaching' })} data-testid="leader-teaching">
                  🎙 {t('room.leader_teaching')}
                  <small className="mt-0.5 block text-[10.5px] font-bold opacity-70">{t('room.leader_next_is', { label: roomWordLabel(t, { kind: 'TEACHING', seq: leaderWords.filter((w) => w.kind === 'TEACHING').length + 1, of: leaderWords.filter((w) => w.kind === 'TEACHING').length + 1 }) })}</small>
                </button>
                <button type="button" className="rounded-xl bg-white/10 px-1 py-2.5" onClick={() => setRecording({ mode: 'prayercall' })} data-testid="leader-call">
                  📣 {t('room.leader_call')}
                  <small className="mt-0.5 block text-[10.5px] font-bold opacity-70">{t('room.leader_next_is', { label: roomWordLabel(t, { kind: 'PRAYER_CALL', seq: leaderWords.filter((w) => w.kind === 'PRAYER_CALL').length + 1, of: leaderWords.filter((w) => w.kind === 'PRAYER_CALL').length + 1 }) })}</small>
                </button>
              </div>
              <p className="mb-1 mt-4 text-[11px] font-extrabold uppercase tracking-[0.12em] text-gold-400">{t('room.desk_sent')}</p>
              {leaderWords.length === 0 ? (
                <p className="text-[12.5px] text-indigo-200">{t('room.desk_sent_none')}</p>
              ) : (
                <ul className="space-y-1" data-testid="desk-sent">
                  {leaderWords.map((w, i) => (
                    <li key={w.id} className="flex items-center justify-between rounded-xl bg-white/[0.08] px-2.5 py-2 text-[12.5px] font-bold">
                      <span>{i + 1} · {roomWordLabel(t, w)}</span>
                      <span className="text-emerald-300">✓ {new Date(w.createdAt).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
                    </li>
                  ))}
                </ul>
              )}
              <details className="mt-4 rounded-xl bg-white/[0.06] p-2" data-testid="desk-more">
                <summary className="cursor-pointer text-[12.5px] font-extrabold text-indigo-100">{t('room.desk_more')}</summary>
                <div className="mt-2 space-y-1.5 text-[12.5px] font-extrabold">
                  <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${room.welcome ? 'bg-emerald-600/60' : 'bg-white/10'}`} onClick={() => setRecording({ mode: 'welcome' })} data-testid="leader-welcome-record">🎙 {t('room.leader_record_welcome')} {room.welcome && `✓ ${t('room.leader_recorded')}`}</button>
                  <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${room.guide ? 'bg-emerald-600/60' : 'bg-white/10'}`} onClick={() => setRecording({ mode: 'guide' })} data-testid="leader-guide-record">🎙 {t('room.leader_record_guide')} {room.guide && `✓ ${t('room.leader_recorded')}`}</button>
                  <button type="button" className="w-full rounded-xl bg-white/10 px-2 py-2.5" onClick={() => void act(`${base}/step`, 'put', { step: 'WELCOME' })} data-testid="leader-welcome">👋 {t('room.leader_welcome')}</button>
                  <button type="button" className="w-full rounded-xl bg-white/10 px-2 py-2.5" onClick={() => void act(`${base}/step`, 'put', { step: 'SHARING' })} data-testid="leader-sharings">🎙 {t('room.leader_open_contrib')}</button>
                  <button type="button" className="w-full rounded-xl bg-white/10 px-2 py-2.5" onClick={() => void act(`${base}/step`, 'put', { step: 'TOPICS' })} data-testid="leader-topics-step">📝 {t('room.leader_topics_step')}</button>
                  <button type="button" className="w-full rounded-xl bg-white/10 px-2 py-2.5" onClick={() => void act(`${base}/step`, 'put', { step: 'PRAYER' })} data-testid="leader-prayer">🙏 {t('room.leader_prayer')}</button>
                  <button
                    type="button"
                    className="w-full py-1 text-[12px] font-semibold text-indigo-200 underline"
                    onClick={() => {
                      if (window.confirm(t('room.close_plain_confirm'))) void act(`${base}/close`, 'post');
                    }}
                  >
                    {t('room.leader_close_plain')}
                  </button>
                </div>
              </details>
            </div>
          )}

          {leader && !closed && !room.ordered && (
            <div className="rounded-2xl border border-gold-400/40 bg-gold-400/[0.08] p-3" data-testid="room-leader">
              <p className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.12em] text-gold-400">{t('room.leader_title')}</p>
              {timeUp && (
                <div className="mb-2 rounded-xl bg-amber-100 p-2.5 text-[13px] font-extrabold text-amber-900" data-testid="time-up">
                  {t('room.leader_time_up')}
                  <span className="mt-1.5 flex gap-2">
                    <button type="button" className="flex-1 rounded-lg bg-brand-700 px-2 py-2 text-white" onClick={() => void act(`${base}/step`, 'put', { step: 'SHARING' })} data-testid="time-up-open">
                      🎧 {t('room.leader_open_contrib')}
                    </button>
                    <button type="button" className="flex-1 rounded-lg bg-white px-2 py-2 text-brand-900" onClick={() => void act(`${base}/meditation/adjust`, 'post', { delta: 5 })} data-testid="time-up-add">
                      {t('room.leader_time_up_add')}
                    </button>
                  </span>
                </div>
              )}
              <div className="space-y-2 text-[13px] font-extrabold">
                <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${step === 'WELCOME' ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => void act(`${base}/step`, 'put', { step: 'WELCOME' })} data-testid="leader-welcome">
                  1 · 👋 {t('room.leader_welcome')}
                </button>
                <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${room.welcome ? 'bg-emerald-600/60' : 'bg-white/10'}`} onClick={() => setRecording({ mode: 'welcome' })} data-testid="leader-welcome-record">
                  🎙 {t('room.leader_record_welcome')} {room.welcome && `✓ ${t('room.leader_recorded')}`}
                </button>
                <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${room.guide ? 'bg-emerald-600/60' : 'bg-white/10'}`} onClick={() => setRecording({ mode: 'guide' })} data-testid="leader-guide-record">
                  🎙 {t('room.leader_record_guide')} {room.guide && `✓ ${t('room.leader_recorded')}`}
                </button>
                {step === 'MEDITATE' && room.meditationEndsAt ? (
                  <div className="rounded-xl bg-gold-400 p-2 text-brand-900" data-testid="leader-meditating">
                    <p className="px-1 pb-1.5">
                      📖 {t('room.leader_meditate')} · {countdownLeft !== null && countdownLeft > 0 ? `${clockText(countdownLeft)} ${t('room.leader_minutes_left')}` : '0:00'}
                    </p>
                    <span className="flex gap-1.5">
                      <button type="button" className="flex-1 rounded-lg bg-white/70 px-1 py-2" onClick={() => void act(`${base}/meditation/adjust`, 'post', { delta: -5 })} data-testid="leader-minus5">
                        {t('room.leader_minus5')}
                      </button>
                      <button type="button" className="flex-1 rounded-lg bg-white/70 px-1 py-2" onClick={() => void act(`${base}/meditation/adjust`, 'post', { delta: 5 })} data-testid="leader-plus5">
                        {t('room.leader_plus5')}
                      </button>
                      <button type="button" className="flex-1 rounded-lg bg-brand-900 px-1 py-2 text-white" onClick={() => void act(`${base}/meditation/finish`, 'post')} data-testid="leader-finish">
                        {t('room.leader_finish_now')}
                      </button>
                    </span>
                  </div>
                ) : (
                  <div className="rounded-xl bg-white/10 p-2">
                    <span className="flex gap-1.5" role="radiogroup">
                      {[10, 15, 20, 30, 45].map((m) => (
                        <button key={m} type="button" role="radio" aria-checked={medMinutes === m} className={`flex-1 rounded-lg px-1 py-1.5 ${medMinutes === m ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => setMedMinutes(m)} data-testid={`leader-minutes-${m}`}>
                          {m}
                        </button>
                      ))}
                    </span>
                    <button type="button" className="mt-1.5 w-full rounded-lg bg-white/15 px-2 py-2.5" onClick={() => void act(`${base}/meditation`, 'post', { minutes: medMinutes })} data-testid="leader-meditate">
                      📖 {t('room.leader_start_meditation', { min: medMinutes })}
                    </button>
                  </div>
                )}
                {room.ordered ? (
                  <span className="flex gap-1.5">
                    {(['direction', 'teaching'] as const).map((m) => {
                      const kind = m === 'direction' ? 'DIRECTION' : 'TEACHING';
                      const count = leaderWords.filter((w) => w.kind === kind).length;
                      const next = roomWordLabel(t, { kind, seq: count + 1, of: count + 1 });
                      return (
                        <button key={m} type="button" className="flex-1 rounded-xl bg-white/10 px-2 py-2.5" onClick={() => setRecording({ mode: m })} data-testid={`leader-${m}`}>
                          🎙 {t(`room.leader_${m}`)}
                          <small className="block text-[11px] font-bold opacity-70">{t('room.leader_next_is', { label: next })}</small>
                        </button>
                      );
                    })}
                  </span>
                ) : (
                  <button type="button" className="w-full rounded-xl bg-white/10 px-2 py-2.5" onClick={() => setRecording({ mode: 'word' })} data-testid="leader-word">
                    🎙 {t('room.leader_word')}
                  </button>
                )}
                <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${step === 'SHARING' ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => void act(`${base}/step`, 'put', { step: 'SHARING' })} data-testid="leader-sharings">
                  🎧 {t('room.leader_open_contrib')}
                  {room.contributionsOpen && <span className="ml-1.5 text-[11px] opacity-80">✓ {t('room.leader_now')}</span>}
                </button>
                {room.ordered && (
                  <span className="flex gap-1.5">
                    <button type="button" className={`flex-1 rounded-xl px-2 py-2.5 ${step === 'TOPICS' ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => void act(`${base}/step`, 'put', { step: 'TOPICS' })} data-testid="leader-topics-step">
                      📝 {t('room.leader_topics_step')}
                    </button>
                    <button type="button" className="flex-1 rounded-xl bg-white/10 px-2 py-2.5" onClick={() => setRecording({ mode: 'prayercall' })} data-testid="leader-call">
                      📣 {t('room.leader_call')}
                      <small className="block text-[11px] font-bold opacity-70">{t('room.leader_next_is', { label: roomWordLabel(t, { kind: 'PRAYER_CALL', seq: leaderWords.filter((w) => w.kind === 'PRAYER_CALL').length + 1, of: leaderWords.filter((w) => w.kind === 'PRAYER_CALL').length + 1 }) })}</small>
                    </button>
                  </span>
                )}
                <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${room.topicsOpen ? 'bg-emerald-600/80' : 'bg-white/10'}`} onClick={() => void act(`${base}/topics/open`, 'put', { open: !room.topicsOpen })} data-testid="leader-topics">
                  🙏 {room.topicsOpen ? t('room.leader_close_topics') : t('room.leader_open_topics')}
                </button>
                <button type="button" className={`w-full rounded-xl px-2 py-2.5 ${step === 'PRAYER' ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => void act(`${base}/step`, 'put', { step: 'PRAYER' })} data-testid="leader-prayer">
                  🙏 {t('room.leader_prayer')}
                </button>
              </div>
              <button type="button" className="mt-2 w-full rounded-xl bg-red-600 px-2 py-3 text-[14px] font-black" onClick={() => setRecording({ mode: 'closing' })} data-testid="leader-close">
                🙏 {t('room.leader_close')}
              </button>
              <button
                type="button"
                className="mt-1.5 w-full py-1 text-[12px] font-semibold text-indigo-200 underline"
                onClick={() => {
                  if (window.confirm(t('room.close_plain_confirm'))) void act(`${base}/close`, 'post');
                }}
              >
                {t('room.leader_close_plain')}
              </button>
            </div>
          )}

          <GatheringBody info={info} onInfo={onInfo} now={now} canRemoveAll={canRemoveAll} onRecord={(mode, target) => setRecording({ mode, target })} onReact={react} onAim={setAim} />

          {/* Comments: one stream for the whole room, both languages, with its own title and its own writing line. */}
          <div className="rounded-2xl bg-white/[0.07] p-3" data-testid="room-comments">
            <p className="text-[15px] font-extrabold">💬 {t('room.comments_title')}</p>
            <p className="mb-2 text-[12px] text-indigo-200">{t('room.comments_help')}</p>
            <div className="max-h-56 space-y-1.5 overflow-y-auto">
              {room.comments.length === 0 && <p className="text-[12.5px] text-indigo-200">{t('room.no_comments')}</p>}
              {room.comments.map((c) => (
                <div key={c.id} className="flex items-start gap-2 text-[13px]">
                  <Avatar name={c.name} photoUrl={c.photoUrl} size={22} personId={c.personId} />
                  <span className="min-w-0 flex-1 break-words">
                    <b className={c.isFounder ? 'text-gold-400' : ''}>{c.name}</b> {c.body}
                  </span>
                  {(c.isOwn || room.canLead || canRemoveAll) && (
                    <button type="button" className="text-[12px] text-indigo-300" aria-label={t('gathering.remove')} onClick={() => void act(`${base}/comments/${c.id}`, 'delete')} data-testid="comment-remove">
                      ✕
                    </button>
                  )}
                </div>
              ))}
              <div ref={commentsEnd} />
            </div>
            <form
              className="mt-2.5 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                sendComment();
              }}
            >
              <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} disabled={paused} placeholder={t('room.comment_ph')} className="min-w-0 flex-1 rounded-full bg-white/10 px-4 py-2.5 text-[14px] text-white placeholder:text-indigo-300" data-testid="comment-input" />
              <button type="submit" disabled={!text.trim()} className="rounded-full bg-blue-600 px-4 text-[14px] font-extrabold disabled:opacity-40" data-testid="comment-send">
                {t('room.send')}
              </button>
            </form>
          </div>
          {error && (
            <p role="alert" className="text-center text-[12.5px] text-red-300">
              {error}
            </p>
          )}
        </div>

        {/* The floating button: the four reactions, with the sentence that says who they are for. */}
        {!closed || room.closingWord ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-end px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <div className="pointer-events-none absolute inset-x-0 bottom-full h-0" aria-hidden="true">
              {floats.map((f) => (
                <span key={f.id} className="absolute bottom-0 text-3xl" style={{ left: `${f.left}%`, animation: `gr-float ${FLOAT_MS}ms ease-out forwards` }}>
                  {REACTION_EMOJI[f.kind as ReactionKind] ?? '🙏'}
                </span>
              ))}
            </div>
            <button type="button" onClick={() => setReactSheet(true)} className="pointer-events-auto rounded-full bg-gold-400 px-4 py-2.5 text-[14px] font-black text-brand-900 shadow-[0_6px_20px_rgba(0,0,0,0.35)] active:scale-95" data-testid="react-float">
              🙏 {t('room.react_float')}
            </button>
          </div>
        ) : null}
      </div>

      {reactSheet && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center" role="dialog" aria-modal="true" data-testid="react-sheet">
          <button type="button" aria-label={t('gathering.close')} className="absolute inset-0 bg-black/50" onClick={() => setReactSheet(false)} />
          <div className="relative w-full max-w-md rounded-t-[22px] bg-[#0b1640] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1 text-white">
            <ReactionPanel
              what={room.closingWord ? t('room.react_what_closing') : aim?.what ?? t('room.react_what_room')}
              counts={room.closingWord ? room.closingWord.reactions : aim?.counts}
              onReact={(k) => {
                react(k, room.closingWord ? { type: 'WORD', id: room.closingWord.id } : aim?.target ?? null);
                setReactSheet(false);
              }}
            />
          </div>
        </div>
      )}

      {stepAlert && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center px-5" role="alertdialog" aria-modal="true" data-testid="step-alert">
          <button type="button" aria-label={t('gathering.close')} className="absolute inset-0 bg-black/70" onClick={() => setStepAlert(null)} />
          <div className="relative w-full max-w-sm rounded-[28px] bg-gradient-to-b from-[#2d49d6] to-[#16227a] p-5 text-center text-white shadow-[0_0_60px_rgba(80,110,255,0.6)] ring-1 ring-white/30">
            <p className="text-[12px] font-extrabold uppercase tracking-[0.25em] text-gold-400">{t('room.alert_now')}</p>
            <p className="mt-1 text-[56px] leading-none">{OSTEP_ICON[stepAlert]}</p>
            <p className="mt-1 text-[30px] font-black leading-tight" data-testid="step-alert-title">{ostepTitle(stepAlert)}</p>
            <p className="mt-2 text-[14.5px] leading-relaxed text-indigo-50">{ostepHow(stepAlert)}</p>
            <button type="button" onClick={() => setStepAlert(null)} className="mt-4 w-full rounded-2xl bg-gold-400 py-3 text-[16px] font-black text-brand-900" data-testid="step-alert-ok">
              {t('room.alert_ok')}
            </button>
          </div>
        </div>
      )}

      {welcomePop && !stepAlert && room.meName && (
        <div className="fixed inset-x-0 top-14 z-[74] flex justify-center px-4" data-testid="welcome-pop">
          <div className="w-full max-w-sm rounded-3xl bg-white p-4 text-slate-900 shadow-[0_20px_60px_rgba(0,0,0,0.55)]">
            <span className="rounded-full bg-brand-900 px-2.5 py-1 text-[10.5px] font-extrabold uppercase tracking-wider text-white">{t('room.only_you')}</span>
            <p className="mt-2 text-[21px] font-black leading-tight text-brand-900">{t('room.welcome_private_title', { name: room.meName.trim().split(/\s+/)[0] })}</p>
            <p className="mt-0.5 text-[14px] font-bold text-slate-700">{t('room.welcome_private_sub', { step: `${OSTEP_ICON[ostep]} ${ostepTitle(ostep)}` })}</p>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-slate-600">{ostepHow(ostep)}</p>
            <button type="button" onClick={() => setWelcomePop(false)} className="mt-3 w-full rounded-xl bg-gold-400 py-2.5 text-[15px] font-black text-brand-900" data-testid="welcome-ok">
              {t('room.popup_ok')}
            </button>
          </div>
        </div>
      )}

      {popup && (
        <div className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-16" role="dialog" aria-modal="true" data-testid="leader-popup">
          <button type="button" aria-label={t('gathering.close')} className="absolute inset-0 bg-black/55" onClick={() => setPopup(null)} />
          <div className="relative w-full max-w-md rounded-3xl bg-white p-4 text-slate-900 shadow-[0_20px_60px_rgba(0,0,0,0.6)]">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-red-600">🎧 {t('room.popup_new')}</p>
            <p className="mt-1 text-[21px] font-black leading-tight text-brand-900" data-testid="popup-label">{roomWordLabel(t, popup)}</p>
            <div className="mt-2 flex items-center gap-2.5">
              <span className="rounded-full ring-2 ring-gold-400">
                <Avatar name={popup.name} photoUrl={popup.photoUrl} size={40} personId={popup.personId} />
              </span>
              <span className="min-w-0 flex-1 text-[14px] font-bold">{popup.name}</span>
              {(popup.en || popup.fr) && (
                <button type="button" onClick={() => void playWord(popup)} className="rounded-full bg-brand-700 px-4 py-2.5 text-[14px] font-extrabold text-white" data-testid="popup-play">
                  {playingWord === popup.id ? '❚❚' : '▶'} {formatDuration((popup[lang] ?? popup.en ?? popup.fr)?.durationMs ?? 0)}
                </button>
              )}
            </div>
            {popup.note && <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed">{popup.note}</p>}
            <button type="button" onClick={() => setPopup(null)} className="mt-3 w-full rounded-xl bg-gold-400 py-2.5 text-[15px] font-black text-brand-900" data-testid="popup-ok">
              {t('room.popup_ok')}
            </button>
          </div>
        </div>
      )}

      {recording && (
        <GatheringRecorder
          info={info}
          mode={recording.mode}
          target={recording.target}
          onClose={() => setRecording(null)}
          onSent={(next) => {
            onInfo(next);
            setRecording(null);
          }}
        />
      )}
    </div>
  );
}
