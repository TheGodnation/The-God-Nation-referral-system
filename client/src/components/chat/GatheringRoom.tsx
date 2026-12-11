import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { formatDuration } from '../../lib/chatMedia';
import { Avatar } from '../Avatar';
import { GatheringBody } from './GatheringBody';
import { GatheringRecorder } from './GatheringRecorder';
import { REACTION_EMOJI, type GatheringInfo, type ReactionKind, type RoomWord } from './GatheringCard';
import { ReactionPanel } from './ReactionPanel';
import type { ReactionAim, ReactionTarget } from './RoomQueue';

// The Meditation and Prayer Room (decided by the central admin on 10 December 2026): a full-screen room, simple enough for anyone.
// Three or four big steps with pictures at the top (Meditate, Listen, Pray, Amen), one sentence saying what is happening, one big
// button, five reaction buttons with their names, and a comment line. The day's leaders steer it live (their word, the sharings,
// the prayer, a closing word that everyone goes to at once). Presence is measured by itself: while the room is open on the screen
// the phone says "still here" every minute; half the time plus a reaction or the closing "Amen, I was here" makes the member present.

const HEARTBEAT_MS = 60_000;
const REFRESH_MS = 4_000;
const FLOAT_MS = 3_200;

type Step = 'meditate' | 'listen' | 'pray' | 'amen';

export function GatheringRoom({ info, onInfo, onRefresh, onClose, canRemoveAll }: { info: GatheringInfo; onInfo: (next: GatheringInfo) => void; onRefresh: () => Promise<void>; onClose: () => void; canRemoveAll: boolean }) {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const room = info.room;
  const [now, setNow] = useState(() => Date.now());
  const [recording, setRecording] = useState<null | { mode: 'sharing' | 'word' | 'closing' | 'light' | 'correction'; target?: { id: string; name: string } }>(null);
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
    commentsEnd.current?.scrollIntoView?.({ block: 'nearest' });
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
    { key: 'meditate', icon: '📖', label: t('room.step_meditate') },
    ...(room.sharingsOn || room.myWord ? [{ key: 'listen' as Step, icon: '🎧', label: t('room.step_listen') }] : []),
    ...(prayerUsed ? [{ key: 'pray' as Step, icon: '🙏', label: t('room.step_pray') }] : []),
    { key: 'amen', icon: '🙏', label: t('room.step_amen') },
  ];
  const at: Step | null = step === 'MEDITATE' ? 'meditate' : step === 'WORD' || step === 'SHARING' ? 'listen' : step === 'PRAYER' ? 'pray' : step === 'CLOSED' ? 'amen' : null;
  const order = steps.map((s) => s.key);
  const atIndex = at ? order.indexOf(at === 'listen' && !order.includes('listen') ? 'meditate' : at) : -1;
  const active = info.rounds.find((r) => r.id === info.activeRoundId) ?? null;
  const left = info.openingEndsAt ? Math.max(0, new Date(info.openingEndsAt).getTime() - now) : 0;
  const leader = room.canLead;
  const status =
    now < startsAt
      ? t('room.status_before', { time: new Date(info.startsAt).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' }) })
      : step === 'CLOSED'
      ? t('room.status_closed')
      : step === 'MEDITATE'
      ? left > 0 && !room.myWord
        ? t('room.status_meditate_left', { min: Math.ceil(left / 60_000) })
        : t('room.status_meditate')
      : step === 'WORD'
      ? t('room.status_word', { name: room.myWord?.name ?? '' })
      : step === 'PRAYER'
      ? active
        ? t('room.status_praying')
        : t('room.status_pray_time')
      : t('room.status_sharing');
  const myParts = room.queue.items.filter((i) => i.isOwn && i.kind === 'SHARING').length;
  const paused = Boolean(room.me.suspended);
  const canShare = room.sharingsOn && info.sharingOpen && !closed && !paused && (leader || myParts < 3);
  const amenOpen = closed || now >= endsAt;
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
      </div>
    ) : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[radial-gradient(130%_80%_at_50%_0%,#1d2e78_0%,#0b1640_55%,#060c26_100%)] text-white" role="dialog" aria-modal="true" aria-label={t('room.title')} data-testid="gathering-room">
      <style>{`@keyframes gr-float{from{transform:translateY(0) scale(1);opacity:1}to{transform:translateY(-260px) scale(1.4);opacity:0}}`}</style>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-3 text-[12px] text-indigo-200">
          <button type="button" onClick={onClose} aria-label={t('room.back')} className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-[13.5px] font-extrabold text-white active:scale-95" data-testid="room-close">
            <span aria-hidden="true" className="text-[17px] leading-none">←</span> {t('room.back')}
          </button>
          {!closed ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white" data-testid="room-live">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> {t('room.live_count', { count: Math.max(room.listening, 1) })}
            </span>
          ) : (
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider">{t('room.ended')}</span>
          )}
          <span className="text-[11.5px] font-bold text-emerald-300" data-testid="room-here">
            {room.me.counted ? `✓ ${t('room.counted')}` : room.me.minutes > 0 && !closed ? `● ${t('room.here', { min: room.me.minutes })}` : ''}
          </span>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-4 pb-24 pt-3">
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

          <p className="text-center text-[19px] font-extrabold leading-snug" data-testid="room-status">
            {status}
          </p>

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
          {canShare && (
            <button type="button" onClick={() => setRecording({ mode: 'sharing' })} className="w-full rounded-[20px] bg-gold-400 py-4 text-[18px] font-black text-brand-900 shadow-[0_8px_24px_rgba(245,197,66,0.25)] active:scale-[0.99]" data-testid="gathering-share">
              🎙 {myParts > 0 ? t('room.another_part') : t('gathering.share_meditation')}
            </button>
          )}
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

          {leader && !closed && (
            <div className="rounded-2xl border border-gold-400/40 bg-gold-400/[0.08] p-3" data-testid="room-leader">
              <p className="mb-2 text-[11px] font-extrabold uppercase tracking-[0.12em] text-gold-400">{t('room.leader_title')}</p>
              <div className="grid grid-cols-2 gap-2 text-[13px] font-extrabold">
                <button type="button" className={`rounded-xl px-2 py-2.5 ${step === 'MEDITATE' ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => void act(`${base}/step`, 'put', { step: 'MEDITATE' })}>
                  📖 {t('room.leader_meditate')}
                </button>
                <button type="button" className="rounded-xl bg-white/10 px-2 py-2.5" onClick={() => setRecording({ mode: 'word' })} data-testid="leader-word">
                  🎙 {t('room.leader_word')}
                </button>
                <button type="button" className={`rounded-xl px-2 py-2.5 ${step === 'SHARING' ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => void act(`${base}/step`, 'put', { step: 'SHARING' })} data-testid="leader-sharings">
                  🎧 {t('room.leader_sharings')}
                </button>
                <button type="button" className={`rounded-xl px-2 py-2.5 ${step === 'PRAYER' ? 'bg-gold-400 text-brand-900' : 'bg-white/10'}`} onClick={() => void act(`${base}/step`, 'put', { step: 'PRAYER' })} data-testid="leader-prayer">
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
