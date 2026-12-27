import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { formatDuration, uploadChatFile, extensionFor } from '../../lib/chatMedia';
import { canMix, compactSound, mixVoices } from '../../lib/prayerMix';
import { bringToPhone, canPlayKind } from '../../lib/audioOnPhone';
import { ringBell } from '../../lib/bell';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { forgetPendingPrayer, keepPendingPrayer, pendingPrayersFor } from '../../lib/pendingPrayer';
import { PlayerCard } from './PlayerCard';
import { ReactionChips } from './ReactionChips';
import { usePlayer } from './usePlayer';
import { Avatar } from '../Avatar';
import { useQuietWhile } from '../../lib/liveQuiet';
import { useVoiceRecorder, type Recorded } from './useVoiceRecorder';
import type { GatheringInfo, PrayerRoundItem, PrayerTopicItem } from './GatheringCard';

// The prayer part of the Saturday card: the day's leaders, "Give a prayer topic", the topics, and the times of praying together.
// A leader starts praying for a topic (1, 2, 3 or 5 minutes, with a short voice instruction if they wish); everyone taps "Join the
// prayer" and their phone records them praying; at Amen (or when the time is up) every phone stops and sends its recording; the
// leader's phone then joins the voices into one recording, posted under the topic ("Prayed together · 24 people").

const MINUTES = [1, 2, 3, 5] as const;
const TOPIC_MAX_MS = 60_000;
const INSTRUCTION_MAX_MS = 2 * 60_000;
/** The server joins the voices right after the prayer. The leader's phone only does it if the server has not, this long after the end. */
const MIX_WAIT_MS = 2 * 60_000;

const authorizePath = (info: GatheringInfo) => `/api/communities/${info.communityId}/attachments/authorize`;

async function upload(info: GatheringInfo, r: Recorded, name: string) {
  const up = await uploadChatFile(authorizePath(info), r.blob, `${name}.${extensionFor(r.mime)}`);
  return { storageKey: up.storageKey, mimeType: up.mimeType, byteSize: up.byteSize, durationMs: Math.round(r.durationMs) };
}

type AudioItem = { url: () => Promise<string>; offsetMs?: number };

/** A recording got ready (downloaded to the phone, or its link made) earlier than this is played as it is. */
const READY_MS = 30 * 60_000;

function useAudio() {
  const [playing, setPlaying] = useState<string | null>(null);
  // Recordings being brought onto the phone (percent; -1 when not known).
  const [loading, setLoading] = useState<Record<string, number>>({});
  const audios = useRef<HTMLAudioElement[]>([]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const objectUrls = useRef<string[]>([]);
  // Recordings already asked for and downloading (or downloaded): tapping them starts at once, like a voice note.
  const ready = useRef<Map<string, { at: number; audios: Promise<HTMLAudioElement[]> }>>(new Map());
  const stopAll = () => {
    audios.current.forEach((a) => a.pause());
    timers.current.forEach(clearTimeout);
    audios.current = [];
    timers.current = [];
    setPlaying(null);
  };
  useEffect(
    () => () => {
      stopAll();
      objectUrls.current.forEach((u) => URL.revokeObjectURL(u));
    },
    [],
  );

  const prepare = (key: string, items: AudioItem[]) => {
    const old = ready.current.get(key);
    if (old && Date.now() - old.at < READY_MS) return old.audios;
    const single = items.length === 1;
    setLoading((l) => ({ ...l, [key]: -1 }));
    const audios = Promise.all(
      items.map(async (i) => {
        const url = await i.url();
        const local = await bringToPhone(url, single ? (p) => setLoading((l) => (key in l ? { ...l, [key]: p } : l)) : undefined);
        if (local) objectUrls.current.push(local);
        const a = new Audio(local ?? url);
        a.preload = 'auto';
        if (!local) a.load();
        return a;
      }),
    );
    const done = () => setLoading((l) => {
      const n = { ...l };
      delete n[key];
      return n;
    });
    // A failure is forgotten, so the next tap tries again.
    audios.then(done, () => {
      ready.current.delete(key);
      done();
    });
    ready.current.set(key, { at: Date.now(), audios });
    return audios;
  };
  /** Gets the recordings ready before anyone taps (a joined prayer plays at once). */
  const prefetch = (key: string, items: AudioItem[]) => {
    void prepare(key, items).catch(() => {});
  };

  /** Plays one or several recordings (several: together, each from its own moment). */
  const play = async (key: string, items: AudioItem[]) => {
    if (playing === key) return stopAll();
    stopAll();
    setPlaying(key);
    try {
      const list = await prepare(key, items);
      let left = list.length;
      list.forEach((a, i) => {
        a.currentTime = 0;
        a.onended = () => {
          left -= 1;
          if (left === 0) setPlaying((p) => (p === key ? null : p));
        };
        audios.current.push(a);
        const go = () => void a.play().catch(() => setPlaying((p) => (p === key ? null : p)));
        const offset = items[i].offsetMs ?? 0;
        if (offset > 0) timers.current.push(setTimeout(go, offset));
        else go();
      });
    } catch {
      stopAll();
      throw new Error('play');
    }
  };
  /** What a play button shows: ▶, ❚❚ while playing, or the recording coming onto the phone (⏳ and the percent). */
  const mark = (key: string) => (key in loading ? (loading[key] >= 0 ? `⏳ ${loading[key]}%` : '⏳') : playing === key ? '❚❚' : '▶');
  return { playing, play, prefetch, stopAll, mark };
}

export function PrayerSection({ info, onInfo, now }: { info: GatheringInfo; onInfo: (next: GatheringInfo) => void; now: number }) {
  const { t } = useTranslation();
  const eventId = info.eventId;
  const [topicSheet, setTopicSheet] = useState(false);
  const [startFor, setStartFor] = useState<{ topic: PrayerTopicItem | null; minutes: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<'idle' | 'sending' | 'waiting' | 'sent'>('idle');
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const delivering = useRef<Set<string>>(new Set());
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const [recordingRound, setRecordingRound] = useState<string | null>(null);
  const [mixing, setMixing] = useState<Set<string>>(new Set());
  const [mixFailed, setMixFailed] = useState<Set<string>>(new Set());
  const tried = useRef<Set<string>>(new Set());
  const [tick, setTick] = useState(Date.now());
  const audio = useAudio();
  const player = usePlayer();
  const playOne = (key: string, link: () => Promise<string>, ms: number) => {
    audio.stopAll();
    player.toggle(key, link, ms, () => setError(t('gathering.play_failed')));
  };
  const recorder = useVoiceRecorder(5 * 60_000 + 20_000);
  // When a prayer I joined ends, a bell rings and the screen says why it ended (time, or the leader's Amen).
  const [ended, setEnded] = useState<{ id: string; byAmen: boolean } | null>(null);
  const lastActive = useRef<string | null>(null);

  const active = info.rounds.find((r) => r.id === info.activeRoundId) ?? null;
  const clock = Math.max(now, tick);

  useEffect(() => {
    const prev = lastActive.current;
    lastActive.current = active?.id ?? null;
    if (!prev || active) return;
    const r = info.rounds.find((x) => x.id === prev);
    if (r?.mine.joined) {
      setEnded({ id: r.id, byAmen: Boolean(r.endedByAmen) });
      ringBell();
    }
  }, [active, info.rounds]);

  // A second-by-second count while a prayer is going on.
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);

  const audioUrl = (what: string, id: string) => async () => (await api.get<{ url: string }>(`/api/gatherings/${eventId}/audio?what=${what}&id=${id}`)).url;

  // The latest joined prayers (and the instruction of the one going on) are brought onto the phone while the card is on the screen,
  // so a tap starts at once. The compact version is used when there is one (and this phone can play it); the plain sound file
  // (about 12 times bigger) only for the latest prayer, to spare the phone's data.
  const mixLink = (r: PrayerRoundItem) => audioUrl(r.mix?.small && canPlayKind(r.mix.small.mime) ? 'mixsmall' : 'mix', r.id);
  const latestMixes = info.rounds.filter((r) => r.mix).slice(-2);
  const latestMix = latestMixes.map((r) => `${r.id}:${r.mix?.small ? 's' : 'w'}`).join(',');
  const activeInstruction = active?.instruction ? active.id : '';
  useEffect(() => {
    latestMixes.forEach((r, i) => {
      // The server's joined prayer is small (and so is a compact copy): always got ready. A large plain sound only for the latest.
      const small = Boolean(r.mix?.small && canPlayKind(r.mix.small.mime)) || (r.mix?.byteSize ?? 0) <= 1_500_000;
      if (small || i === latestMixes.length - 1) player.prefetch(`mix-${r.id}-${r.mix?.byteSize ?? 0}`, mixLink(r));
    });
    if (activeInstruction) player.prefetch(`ins-${activeInstruction}`, audioUrl('instruction', activeInstruction));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestMix, activeInstruction]);

  async function act(path: string, body: unknown = {}, method: 'post' | 'delete' = 'post') {
    setError(null);
    try {
      const next = method === 'post' ? await api.post<GatheringInfo>(`/api/gatherings/${eventId}${path}`, body) : await api.delete<GatheringInfo>(`/api/gatherings/${eventId}${path}`);
      onInfo(next);
      return next;
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      return null;
    }
  }

  // ---- Praying: join, record until the end, send ----
  async function join(round: PrayerRoundItem) {
    const next = await act(`/rounds/${round.id}/join`);
    if (!next) return;
    setSending('idle');
    if (await recorder.start()) setRecordingRound(round.id);
  }

  async function finish(roundId: string) {
    const r = await recorder.stop();
    setRecordingRound(null);
    if (!r || r.durationMs < 1500) return;
    if (ownerId) await keepPendingPrayer(ownerId, eventId, roundId, r.blob, r.mime, r.durationMs);
    void deliver(roundId, r);
  }

  /**
   * Sends the voice until it gets through: on a very poor line it waits and tries again (and again when the phone is back online),
   * and the phone keeps the recording meanwhile. It gives up only when the server says the prayer is over for good.
   */
  async function deliver(roundId: string, r: Recorded) {
    if (delivering.current.has(roundId)) return;
    delivering.current.add(roundId);
    setSending('sending');
    let wait = 4000;
    try {
      for (;;) {
        try {
          const clip = await upload(info, r, 'prayer');
          const next = await api.post<GatheringInfo>(`/api/gatherings/${eventId}/rounds/${roundId}/voice`, clip);
          if (ownerId) await forgetPendingPrayer(ownerId, roundId);
          if (alive.current) {
            onInfo(next);
            setSending('sent');
          }
          return;
        } catch (err) {
          // The server says it is too late, or this phone never joined: nothing more to send.
          if (err instanceof ApiError && (err.status === 409 || err.status === 403 || err.status === 404)) {
            if (ownerId) await forgetPendingPrayer(ownerId, roundId);
            if (alive.current) {
              setSending('idle');
              setError(err.message || t('gathering.failed'));
            }
            return;
          }
          if (!alive.current) return;
          setSending('waiting');
          await new Promise<void>((resolve) => {
            const done = () => {
              window.removeEventListener('online', done);
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(done, wait);
            window.addEventListener('online', done);
          });
          wait = Math.min(wait * 2, 30_000);
        }
      }
    } finally {
      delivering.current.delete(roundId);
    }
  }

  // A voice kept on this phone from before (the app was closed on a poor line) goes on its way again.
  useEffect(() => {
    if (!ownerId) return;
    let gone = false;
    void pendingPrayersFor(ownerId, eventId).then((list) => {
      if (gone) return;
      for (const p of list) {
        const round = info.rounds.find((x) => x.id === p.roundId);
        if (!round || round.mine.sent) void forgetPendingPrayer(ownerId, p.roundId);
        else void deliver(p.roundId, { blob: p.blob, mime: p.mime, durationMs: p.durationMs });
      }
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, eventId]);

  // The prayer stops for everyone at Amen or when the time is up: the recording stops and is sent.
  const recRound = recordingRound ? info.rounds.find((r) => r.id === recordingRound) : null;
  const recEnded = Boolean(recordingRound && (!recRound || !recRound.active || clock >= new Date(recRound.endsAt).getTime()));
  useEffect(() => {
    if (recEnded && recordingRound) void finish(recordingRound);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recEnded, recordingRound]);

  // ---- The leader's phone joins the voices into one recording ----
  async function mix(round: PrayerRoundItem) {
    tried.current.add(round.id);
    setMixing((s) => new Set(s).add(round.id));
    setMixFailed((s) => {
      const n = new Set(s);
      n.delete(round.id);
      return n;
    });
    try {
      const fresh = await api.get<GatheringInfo>(`/api/gatherings/${eventId}`);
      const r = fresh.rounds.find((x) => x.id === round.id) ?? round;
      const voices = await Promise.all(r.voices.map(async (v) => ({ url: await audioUrl('voice', v.id)(), offsetMs: v.offsetMs })));
      const mixed = await mixVoices(voices, r.plannedMs + 30_000);
      if (!mixed) throw new Error('mix');
      const clip = await upload(info, { blob: mixed.blob, mime: 'audio/wav', durationMs: mixed.durationMs }, 'prayed-together');
      onInfo(await api.post<GatheringInfo>(`/api/gatherings/${eventId}/rounds/${round.id}/mix`, { ...clip, voices: mixed.voices }));
      // Then, quietly, the compact version (a phone on a slow line plays it at once). It takes as long as the prayer lasted.
      void (async () => {
        const small = await compactSound(mixed.buffer);
        if (!small) return;
        const smallClip = await upload(info, { blob: small.blob, mime: small.mime, durationMs: small.durationMs }, 'prayed-together-small');
        onInfo(await api.post<GatheringInfo>(`/api/gatherings/${eventId}/rounds/${round.id}/mix-small`, smallClip));
      })().catch(() => {});
    } catch {
      setMixFailed((s) => new Set(s).add(round.id));
    } finally {
      setMixing((s) => {
        const n = new Set(s);
        n.delete(round.id);
        return n;
      });
    }
  }

  useEffect(() => {
    if (!info.canLead || !canMix()) return;
    for (const r of info.rounds) {
      if (!r.startedByMe || r.active || r.mix || r.voices.length === 0 || tried.current.has(r.id)) continue;
      if (clock >= new Date(r.endsAt).getTime() + MIX_WAIT_MS) void mix(r);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.rounds, info.canLead, clock]);

  const baseLabelOf = (r: PrayerRoundItem) => {
    if (r.title) return r.title;
    const topic = info.topics.find((x) => x.id === r.topicId);
    if (topic) return t('gathering.for_person', { name: topic.isOwn ? t('gathering.you') : topic.name });
    return t('gathering.private_topic');
  };
  // The Headquarters room numbers its prayers: "First prayer · For Ruth", "Second prayer · …".
  const ordered = Boolean(info.room.ordered);
  const labelOf = (r: PrayerRoundItem) => {
    if (!ordered || !r.number) return baseLabelOf(r);
    const ord = r.number <= 10 ? t(`room.ord_${r.number}`) : t('room.ord_n', { n: r.number });
    return `${t('room.label_prayer_n', { ord })} · ${baseLabelOf(r)}`;
  };

  const roundLine = (r: PrayerRoundItem) => {
    if (r.active) return <p className="mt-1.5 rounded-lg bg-orange-50 px-2.5 py-1.5 text-[12.5px] font-bold text-orange-800">🙏 {t('gathering.praying_now_count', { count: r.joined })}</p>;
    const busy = mixing.has(r.id);
    if (r.mix) {
      const key = `mix-${r.id}-${r.mix.byteSize}`;
      const ms = r.mix.durationMs;
      return (
        <div className="mt-2" data-testid={`round-${r.id}`}>
          <PlayerCard
            testId={`player-${r.id}`}
            title={labelOf(r)}
            badge={`🙏 ${t('gathering.prayed_together', { count: r.mix.voices || r.voices.length || r.joined })}`}
            meta={formatDuration(ms)}
            faces={r.faces}
            view={player.view(key, ms)}
            onToggle={() => playOne(key, mixLink(r), ms)}
            onSeek={player.seek}
            onSkip={player.skip}
            onRate={player.cycleRate}
          />
          <ReactionChips
            testId={`react-round-${r.id}`}
            counts={r.reactions}
            mine={r.myReactions}
            onReact={(kind) => void api.post<GatheringInfo>(`/api/gatherings/${eventId}/reactions`, { kind, target: { type: 'ROUND', id: r.id } }).then(onInfo, () => setError(t('gathering.failed')))}
          />
        </div>
      );
    }
    return (
      <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[12.5px] font-bold text-emerald-800" data-testid={`round-${r.id}`}>
        <span>✓ {t('gathering.prayed_together', { count: r.voices.length || r.joined })}</span>
        {busy ? (
          <span className="text-[12px] font-semibold">{t('gathering.joining_voices')}</span>
        ) : r.voices.length > 0 ? (
          <span className="flex items-center gap-1">
            {info.canLead && mixFailed.has(r.id) && (
              <button type="button" className="rounded-full bg-white px-2 py-1 text-[11.5px] font-bold text-emerald-800" onClick={() => void mix(r)}>
                {t('gathering.join_voices_again')}
              </button>
            )}
            <button
              type="button"
              className="rounded-full bg-indigo-50 px-2.5 py-1 text-[12px] font-extrabold text-brand-900"
              onClick={() => { player.stop(); void audio.play(`all-${r.id}`, r.voices.map((v) => ({ url: audioUrl('voice', v.id), offsetMs: v.offsetMs - Math.min(...r.voices.map((x) => x.offsetMs)) }))).catch(() => setError(t('gathering.play_failed'))); }}
            >
              {audio.mark(`all-${r.id}`)} {t('gathering.play_together')}
            </button>
          </span>
        ) : null}
      </div>
    );
  };

  const startChips = (topic: PrayerTopicItem | null) =>
    info.canLead && !active && !info.cancelled ? (
      <div className="mt-2" data-testid="start-chips">
        <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-amber-700">{t('gathering.leaders_only')}</p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {(ordered ? [2] : MINUTES).map((m) => (
            <button key={m} type="button" className={`rounded-full px-3 py-1.5 text-[12px] font-extrabold ${m === 2 ? 'bg-amber-700 text-white' : 'border border-orange-200 bg-orange-50 text-orange-800'}`} onClick={() => setStartFor({ topic, minutes: m })}>
              {m === 2 ? `${t('gathering.minutes', { count: m })} ▶ ${t('gathering.start_praying')}` : t('gathering.minutes', { count: m })}
            </button>
          ))}
        </div>
      </div>
    ) : null;

  // Topics and the points prayed without a topic, in the order they came.
  const loose = info.rounds.filter((r) => !r.topicId);
  const entries = [
    ...info.topics.map((x) => ({ at: x.createdAt, topic: x as PrayerTopicItem | null, round: null as PrayerRoundItem | null })),
    ...loose.map((r) => ({ at: r.startedAt, topic: null, round: r })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  // The Headquarters leader's inbox of topics: newest on top.
  if (info.room.ordered && info.canLead) entries.reverse();
  const left = active ? Math.max(0, new Date(active.endsAt).getTime() - clock) : 0;
  const progress = active ? Math.min(1, 1 - left / active.plannedMs) : 0;
  const leads = info.leaders.filter((l) => l.role === 'LEAD');
  const helpers = info.leaders.filter((l) => l.role === 'HELPER');

  return (
    <div data-testid="prayer-section">
      {active && (
        <div className="mx-3.5 mt-3 rounded-2xl bg-gradient-to-br from-orange-900 to-amber-700 p-3 text-white" data-testid="praying-now">
          <div className="flex justify-between text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
            <span>🙏 {t('gathering.praying_now')}</span>
            <span>{t('gathering.time_left', { time: formatDuration(left) })}</span>
          </div>
          <h4 className="mt-1.5 text-[16px] font-bold leading-snug">{labelOf(active)}</h4>
          {active.instruction && (
            <div className="mt-2">
              <PlayerCard
                variant="mini"
                testId={`player-ins-${active.id}`}
                title={`${active.startedBy ? `${active.startedBy} · ` : ''}${t('gathering.instruction')}`}
                view={player.view(`ins-${active.id}`, active.instruction.durationMs)}
                onToggle={() => playOne(`ins-${active.id}`, audioUrl('instruction', active.id), active.instruction!.durationMs)}
                onSeek={player.seek}
                onSkip={player.skip}
                onRate={player.cycleRate}
              />
            </div>
          )}
          {!active.mine.joined && (
            <div className="mt-3 flex gap-2" data-testid="join-guide">
              {[['👆', t('room.pic_join')], ['🗣', t('room.pic_pray_loud', { count: Math.round(active.plannedMs / 60_000) })], ['🔔', t('room.pic_bell')]].map(([icon, label], i) => (
                <div key={i} className="flex-1 rounded-2xl bg-black/20 px-1 py-3 text-center text-[12.5px] font-extrabold">
                  <span className="mx-auto mb-1.5 flex h-[22px] w-[22px] items-center justify-center rounded-full bg-amber-200 text-[12px] text-orange-900">{i + 1}</span>
                  <b className="block text-[28px] leading-tight">{icon}</b>
                  {label}
                </div>
              ))}
            </div>
          )}
          {active.mine.joined && (
            <div className="mt-3 text-center" data-testid="praying-clock">
              <div className="mx-auto flex h-[84px] w-[84px] items-center justify-center rounded-full bg-red-600/25">
                <span className="flex h-[58px] w-[58px] animate-pulse items-center justify-center rounded-full bg-red-600 text-[26px]">🎙</span>
              </div>
              <p className="mt-2 text-[52px] font-black tabular-nums leading-none text-amber-200">{formatDuration(left)}</p>
              <p className="mt-1 text-[13px] font-bold text-orange-100">{t('room.keep_praying')}</p>
            </div>
          )}
          <div className="my-2.5 h-1.5 rounded-full bg-white/25">
            <i className="block h-1.5 rounded-full bg-amber-200" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          {recordingRound === active.id && recorder.active ? (
            <div className="flex items-center gap-2 rounded-xl bg-black/20 px-2.5 py-2 text-[13px] font-bold" data-testid="my-prayer-recording">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
              <span className="flex-1">{t('gathering.being_recorded', { time: formatDuration(recorder.elapsed) })}</span>
              <button type="button" className="rounded-full bg-white/15 px-2.5 py-1 text-[12px]" onClick={() => void finish(active.id)}>
                {t('gathering.stop')}
              </button>
            </div>
          ) : active.mine.joined ? (
            <p className="rounded-xl bg-black/20 px-2.5 py-2 text-center text-[13px] font-bold">✓ {active.mine.sent ? t('gathering.prayer_added') : active.joined > 1 ? t('room.in_prayer', { count: active.joined - 1 }) : t('room.in_prayer_alone')}</p>
          ) : (
            <button type="button" className="w-full rounded-2xl bg-amber-200 py-3.5 text-[18px] font-black text-orange-900 shadow-lg active:scale-[0.99]" onClick={() => void join(active)} data-testid="join-prayer">
              🙏 {t('room.tap_join_big')}
              <small className="block text-[12.5px] font-bold opacity-75">{t('room.already_in', { count: active.joined })} 👆</small>
            </button>
          )}
          {active.mine.joined && <p className="mt-2 text-center text-[11.5px] text-orange-100">{t('room.bell_note')}</p>}
          <div className="mt-2 flex items-center">
            {active.faces.map((f, i) => (
              <span key={f.personId} className={`rounded-full ring-2 ring-amber-700 ${i > 0 ? '-ml-2' : ''}`}>
                <Avatar name={f.name} photoUrl={f.photoUrl} size={26} personId={f.personId} />
              </span>
            ))}
            <span className={`text-[12px] font-semibold text-orange-100 ${active.faces.length ? 'ml-2' : ''}`}>{t('gathering.praying_now_count', { count: active.joined })}</span>
          </div>
          {info.canLead && (
            <button type="button" className="mt-2.5 w-full rounded-2xl bg-red-600 py-3 text-[15px] font-black text-white" onClick={() => void act(`/rounds/${active.id}/amen`)} data-testid="amen">
              🙏 {t('gathering.amen')}
              <small className="block text-[11.5px] font-bold opacity-85">{t('room.leader_amen_hint')}</small>
            </button>
          )}
        </div>
      )}
      {!active && ended && ended.id && (() => {
        const r = info.rounds.find((x) => x.id === ended.id);
        if (!r) return null;
        return (
          <div className="mx-3.5 mt-3 rounded-2xl bg-gradient-to-br from-emerald-900 to-emerald-700 p-4 text-center text-white" data-testid="prayer-ended">
            <p className="inline-block rounded-full bg-white/15 px-3 py-1 text-[12px] font-extrabold">👉 {t('room.now_label')}: {t('room.now_amen')}</p>
            <p className="mt-2 text-[44px] leading-none">🔔</p>
            <h4 className="mt-1 text-[22px] font-black">{ended.byAmen ? t('room.leader_amen_title') : t('room.time_up_title')}</h4>
            <p className="mt-1 text-[14px] font-semibold text-emerald-100">{t('room.stop_praying')}</p>
            {!r.mix && <p className="mt-3 rounded-xl bg-black/20 px-3 py-2 text-[13px] font-bold">⏳ {t('room.joining_all')}</p>}
            {r.mix && <p className="mt-3 rounded-xl bg-black/20 px-3 py-2 text-[13px] font-bold">👉 {t('room.now_label')}: {t('room.now_listen_prayer')}</p>}
          </div>
        );
      })()}
      {sending !== 'idle' && !active && (
        <p className="mx-3.5 mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-[12.5px] font-semibold text-emerald-800">{sending === 'sending' ? t('gathering.sending_prayer') : sending === 'waiting' ? `💾 ${t('room.prayer_saved_waiting')}` : `✓ ${t('gathering.prayer_added')}`}</p>
      )}

      <div className="px-3.5 py-3">
        {info.leaders.length > 0 && (
          <p className="mb-2 text-[12.5px] text-slate-600" data-testid="prayer-leaders">
            🙏 {t('gathering.led_by', { names: leads.map((l) => l.name).join(', ') || '—' })}
            {helpers.length > 0 && ` · ${t('gathering.helped_by', { names: helpers.map((l) => l.name).join(', ') })}`}
          </p>
        )}
        {!info.cancelled && new Date(info.endsAt).getTime() + 30 * 60_000 > clock && !info.canLead && info.room.topicsOpen === false && (
          <p className="rounded-2xl bg-slate-100 px-3 py-3 text-center text-[13px] font-semibold text-slate-600" data-testid="topics-locked">{t('room.topics_locked')}</p>
        )}
        {!info.cancelled && new Date(info.endsAt).getTime() + 30 * 60_000 > clock && (info.canLead || info.room.topicsOpen !== false) && !active && (
          <div className="mb-2 text-center" data-testid="topic-guide">
            <p className="text-[26px] leading-none">🙏</p>
            <p className="mt-1 text-[19px] font-black text-slate-900">{t('room.need_prayer')}</p>
            <p className="text-[13px] font-semibold text-slate-600">{t('room.need_prayer_sub')}</p>
            <div className="mt-2.5 flex gap-2">
              {[['✍️', 'room.pic_write'], ['🎙', 'room.pic_speak_it'], ['👥', 'room.pic_everyone']].map(([icon, key]) => (
                <div key={key} className="flex-1 rounded-2xl bg-slate-100 px-1 py-2.5 text-[12px] font-extrabold text-slate-800">
                  <b className="block text-[26px] leading-tight">{icon}</b>
                  {t(key)}
                </div>
              ))}
            </div>
          </div>
        )}
        {!info.cancelled && new Date(info.endsAt).getTime() + 30 * 60_000 > clock && (info.canLead || info.room.topicsOpen !== false) && (
          <button type="button" className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-700 px-3 py-3 text-[14.5px] font-extrabold text-white shadow-sm" onClick={() => setTopicSheet(true)} data-testid="give-topic">
            ✋ {t('room.ask_prayer')}
          </button>
        )}
        {info.canLead && !active && !info.cancelled && (
          <button type="button" className="mt-2 w-full rounded-2xl border border-orange-200 bg-orange-50 py-2.5 text-[13.5px] font-extrabold text-orange-800" onClick={() => setStartFor({ topic: null, minutes: 2 })} data-testid="new-point">
            ＋ {t('gathering.new_point')}
          </button>
        )}

        <p className="mb-1 mt-3.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.topics', { count: info.topics.length })}</p>
        {entries.length === 0 ? (
          <p className="py-1 text-[13px] text-slate-500">{t('gathering.no_topics')}</p>
        ) : (
          <ul data-testid="prayer-topics">
            {entries.map((e) =>
              e.topic ? (
                <li key={e.topic.id} className="border-t border-slate-100 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <Avatar name={e.topic.name} photoUrl={e.topic.photoUrl} size={34} personId={e.topic.personId} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] font-bold text-slate-900">
                        {e.topic.isOwn ? t('gathering.you') : e.topic.name} {e.topic.private && <span className="text-[11px] font-semibold text-slate-500">🔒 {t('gathering.private_badge')}</span>}
                      </span>
                      {(e.topic.isOwn || info.canLead) && (
                        <button type="button" className="text-[11.5px] font-semibold text-slate-500 underline" onClick={() => window.confirm(t('gathering.remove_topic_confirm')) && void act(`/topics/${e.topic!.id}`, undefined, 'delete')}>
                          {t('gathering.remove')}
                        </button>
                      )}
                    </span>
                  </div>
                  {e.topic.audio && (
                    <div className="ml-[44px] mt-1.5">
                      <PlayerCard
                        variant="mini"
                        testId={`player-topic-${e.topic.id}`}
                        title=""
                        view={player.view(`topic-${e.topic.id}`, e.topic.audio.durationMs)}
                        onToggle={() => playOne(`topic-${e.topic!.id}`, audioUrl('topic', e.topic!.id), e.topic!.audio!.durationMs)}
                        onSeek={player.seek}
                        onSkip={player.skip}
                        onRate={player.cycleRate}
                      />
                    </div>
                  )}
                  {e.topic.text && <p className="ml-[44px] mt-1 whitespace-pre-line text-[13.5px] text-slate-700">{e.topic.text}</p>}
                  <div className="ml-[44px]">
                    {info.rounds.filter((r) => r.topicId === e.topic!.id).map((r) => (
                      <div key={r.id}>{roundLine(r)}</div>
                    ))}
                    {!info.rounds.some((r) => r.topicId === e.topic!.id) && startChips(e.topic)}
                  </div>
                </li>
              ) : (
                <li key={e.round!.id} className="border-t border-slate-100 py-2.5">
                  <p className="text-[13.5px] font-bold text-slate-900">🙏 {labelOf(e.round!)}</p>
                  {e.round!.startedBy && <p className="text-[11.5px] text-slate-500">{e.round!.startedBy}</p>}
                  {roundLine(e.round!)}
                </li>
              ),
            )}
          </ul>
        )}
        {error && (
          <p role="alert" className="mt-2 text-[12.5px] text-red-700">
            {error}
          </p>
        )}
        {recorder.error && <p className="mt-2 text-[12.5px] text-red-700">{recorder.error}</p>}
      </div>

      {topicSheet && <TopicSheet info={info} onClose={() => setTopicSheet(false)} onDone={(next) => { onInfo(next); setTopicSheet(false); }} />}
      {startFor && <StartSheet info={info} topic={startFor.topic} minutes={startFor.minutes} labelOf={(x) => t('gathering.for_person', { name: x.isOwn ? t('gathering.you') : x.name })} onClose={() => setStartFor(null)} onDone={(next) => { onInfo(next); setStartFor(null); }} />}
    </div>
  );
}

function Sheet({ title, children, onClose, busy }: { title: string; children: React.ReactNode; onClose: () => void; busy: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label={t('gathering.close')} className="absolute inset-0 bg-slate-900/45" onClick={() => !busy && onClose()} />
      <div className="relative max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-[22px] bg-white px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto mb-2.5 h-[5px] w-[42px] rounded-full bg-slate-300" />
        <h4 className="text-center text-[16px] font-bold text-slate-900">{title}</h4>
        {children}
        <button type="button" className="mt-2 w-full py-2 text-[13.5px] font-semibold text-slate-500" onClick={onClose} disabled={busy}>
          {t('gathering.close')}
        </button>
      </div>
    </div>
  );
}

/** Record a short voice (optional) with listen / record again. */
function VoicePart({ maxMs, label, value, onChange, disabled }: { maxMs: number; label: string; value: Recorded | null; onChange: (r: Recorded | null) => void; disabled: boolean }) {
  const { t } = useTranslation();
  const rec = useVoiceRecorder(maxMs, (r) => r && onChange(r));
  useQuietWhile(rec.active);
  const [url, setUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [listening, setListening] = useState(false);
  useEffect(() => {
    if (!value) return setUrl(null);
    const u = URL.createObjectURL(value.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [value]);
  useEffect(() => () => audioRef.current?.pause(), []);
  const listen = () => {
    if (listening) {
      audioRef.current?.pause();
      setListening(false);
      return;
    }
    if (!url) return;
    const a = new Audio(url);
    audioRef.current = a;
    a.onended = () => setListening(false);
    setListening(true);
    void a.play().catch(() => setListening(false));
  };
  return (
    <div className="mt-3 rounded-2xl border border-dashed border-slate-300 p-3">
      <div className="flex items-center justify-between text-[13.5px] font-extrabold text-slate-900">
        <span>🎙 {label}</span>
        {value && !rec.active && <span className="text-emerald-600">✓ {t('gathering.recorded', { time: formatDuration(value.durationMs) })}</span>}
      </div>
      {rec.active ? (
        <div className="mt-2">
          <p className="flex items-center gap-2 text-[13px] font-bold text-red-700">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-600" />
            {t('gathering.recording', { time: `${formatDuration(rec.elapsed)} / ${formatDuration(maxMs)}` })}
          </p>
          <button type="button" className="mt-2 w-full rounded-xl bg-red-600 py-2.5 text-[13.5px] font-extrabold text-white" onClick={() => void rec.stop().then((r) => r && r.durationMs >= 1500 && onChange(r))}>
            ■ {t('gathering.stop')}
          </button>
        </div>
      ) : value ? (
        <div className="mt-2 flex gap-2">
          <button type="button" className="flex-1 rounded-xl bg-slate-100 py-2.5 text-[13.5px] font-extrabold text-slate-700" onClick={listen} disabled={disabled}>
            {listening ? `■ ${t('gathering.stop_listening')}` : `▶ ${t('gathering.listen')}`}
          </button>
          <button type="button" className="flex-1 rounded-xl bg-slate-100 py-2.5 text-[13.5px] font-extrabold text-slate-700" onClick={() => { onChange(null); void rec.start(); }} disabled={disabled}>
            ↺ {t('gathering.record_again')}
          </button>
        </div>
      ) : (
        <button type="button" className="mt-2 w-full rounded-xl bg-red-600 py-2.5 text-[13.5px] font-extrabold text-white disabled:opacity-50" onClick={() => void rec.start()} disabled={disabled}>
          ● {t('gathering.record_voice')}
        </button>
      )}
      {rec.error && <p className="mt-2 text-[12.5px] text-red-700">{rec.error}</p>}
    </div>
  );
}

function TopicSheet({ info, onClose, onDone }: { info: GatheringInfo; onClose: () => void; onDone: (next: GatheringInfo) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [voice, setVoice] = useState<Recorded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    setBusy(true);
    setError(null);
    try {
      const audio = voice ? await upload(info, voice, 'prayer-topic') : null;
      onDone(await api.post<GatheringInfo>(`/api/gatherings/${info.eventId}/topics`, { text, audio }));
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      setBusy(false);
    }
  }
  return (
    <Sheet title={t('gathering.give_topic')} onClose={onClose} busy={busy}>
      <p className="mt-0.5 text-center text-[12.5px] text-slate-500">{t('gathering.topic_sub')}</p>
      {info.room.ordered && <p className="mt-1 rounded-xl bg-amber-50 px-3 py-2 text-center text-[12.5px] font-semibold text-amber-900" data-testid="topic-consent">{t('room.topic_consent')}</p>}
      <textarea className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-[14.5px]" rows={3} maxLength={1000} placeholder={t('gathering.topic_ph')} value={text} onChange={(e) => setText(e.target.value)} data-testid="topic-text" />
      <VoicePart maxMs={TOPIC_MAX_MS} label={t('gathering.topic_voice')} value={voice} onChange={setVoice} disabled={busy} />
      {error && <p role="alert" className="mt-2 text-[12.5px] text-red-700">{error}</p>}
      <button type="button" className="mt-3.5 w-full rounded-full bg-blue-700 py-3 text-[15px] font-extrabold text-white disabled:opacity-50" onClick={() => void send()} disabled={busy || (!text.trim() && !voice)} data-testid="topic-send">
        {busy ? t('gathering.sending') : t('gathering.topic_send')}
      </button>
    </Sheet>
  );
}

function StartSheet({ info, topic, minutes: first, labelOf, onClose, onDone }: { info: GatheringInfo; topic: PrayerTopicItem | null; minutes: number; labelOf: (x: PrayerTopicItem) => string; onClose: () => void; onDone: (next: GatheringInfo) => void }) {
  const { t } = useTranslation();
  const [minutes, setMinutes] = useState(first);
  const [title, setTitle] = useState('');
  const [voice, setVoice] = useState<Recorded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function start() {
    setBusy(true);
    setError(null);
    try {
      const instruction = voice ? await upload(info, voice, 'prayer-instruction') : null;
      onDone(await api.post<GatheringInfo>(`/api/gatherings/${info.eventId}/rounds`, { topicId: topic?.id ?? null, title: topic ? null : title, minutes, instruction }));
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      setBusy(false);
    }
  }
  return (
    <Sheet title={t('gathering.start_title')} onClose={onClose} busy={busy}>
      {topic ? (
        <p className="mt-2 rounded-xl bg-orange-50 px-3 py-2 text-[13.5px] text-orange-900">
          <b>{labelOf(topic)}</b>
          {topic.text ? ` — ${topic.text}` : ''}
        </p>
      ) : (
        <input className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-[14.5px]" maxLength={200} placeholder={t('gathering.point_ph')} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="point-title" />
      )}
      {!info.room.ordered && <p className="mt-3 text-[12px] font-extrabold uppercase tracking-wider text-slate-500">{t('gathering.how_long')}</p>}
      {info.room.ordered && <p className="mt-3 rounded-xl bg-orange-50 px-3 py-2 text-[12.5px] font-semibold text-orange-900" data-testid="two-minutes">{t('room.prayer_two_min')}</p>}
      <div className={`mt-1.5 flex gap-2 ${info.room.ordered ? 'hidden' : ''}`}>
        {MINUTES.map((m) => (
          <button key={m} type="button" className={`flex-1 rounded-xl py-2.5 text-[13.5px] font-extrabold ${m === minutes ? 'bg-amber-700 text-white' : 'bg-orange-50 text-orange-800'}`} onClick={() => setMinutes(m)}>
            {t('gathering.minutes', { count: m })}
          </button>
        ))}
      </div>
      <VoicePart maxMs={INSTRUCTION_MAX_MS} label={t('gathering.instruction_optional')} value={voice} onChange={setVoice} disabled={busy} />
      {error && <p role="alert" className="mt-2 text-[12.5px] text-red-700">{error}</p>}
      <button type="button" className="mt-3.5 w-full rounded-full bg-amber-700 py-3 text-[15px] font-extrabold text-white disabled:opacity-50" onClick={() => void start()} disabled={busy || (!topic && !title.trim())} data-testid="start-round">
        {busy ? t('gathering.sending') : `🙏 ${t('gathering.start_now', { count: minutes })}`}
      </button>
    </Sheet>
  );
}
