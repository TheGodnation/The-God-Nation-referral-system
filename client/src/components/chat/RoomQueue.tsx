import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { formatDuration } from '../../lib/chatMedia';
import { Avatar } from '../Avatar';
import { ReactionPanel } from './ReactionPanel';
import { REACTION_EMOJI, type GatheringInfo, type QueueItem, type ReactionKind } from './GatheringCard';

/** What a reaction is given to: a voice (a sharing, or a leader's word), or nothing in particular (the whole room). */
export type ReactionTarget = { type: 'SHARING' | 'WORD'; id: string } | null;
export interface ReactionAim {
  what: string;
  target: ReactionTarget;
  counts?: Record<ReactionKind, number>;
}

// The voices of the Meditation and Prayer Room. One line, shown as two lists, English and French (nothing is transcribed or
// translated): each listener starts on their own language and can switch with one tap. Everyone in a list hears the same voice
// at the same moment (the server says what is playing and when it started; the phone plays from there). A voice that did not get
// its turn stays in the list as "not played live yet". The leaders have their tools on each voice: move up or down, add light,
// correct, play now or next, mute; and on the line: pause, skip. They can also pause a member (only the central admin can pause
// another leader).

type Lang = 'en' | 'fr';
type Tool = null | { kind: 'mute'; item: QueueItem } | { kind: 'pause'; item: QueueItem };

export function RoomQueue({
  info,
  onInfo,
  now,
  canRemoveAll,
  onRecord,
  onReact,
  onAim,
}: {
  info: GatheringInfo;
  onInfo: (next: GatheringInfo) => void;
  now: number;
  canRemoveAll: boolean;
  onRecord: (mode: 'light' | 'correction', target: { id: string; name: string }) => void;
  onReact: (kind: ReactionKind, target: ReactionTarget) => void;
  /** Tells the room who the reaction buttons are for right now (the floating button uses it). */
  onAim?: (aim: ReactionAim | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const eventId = info.eventId;
  const base = `/api/gatherings/${eventId}`;
  const room = info.room;
  const queue = room.queue;
  const lead = room.canLead;
  const mine: Lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const other: Lang = mine === 'en' ? 'fr' : 'en';
  const [listLang, setListLang] = useState<Lang>(mine);
  const [liveOn, setLiveOn] = useState(true);
  const [needTap, setNeedTap] = useState(false);
  const [retry, setRetry] = useState(0);
  const [solo, setSolo] = useState<string | null>(null);
  const [openTools, setOpenTools] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [tell, setTell] = useState(false);
  const [scope, setScope] = useState<'ROOM' | 'DAY' | 'UNTIL_LIFTED'>('ROOM');
  const [error, setError] = useState<string | null>(null);
  const liveRef = useRef<HTMLAudioElement | null>(null);
  const soloRef = useRef<HTMLAudioElement | null>(null);
  // The server's clock against the phone's, at the moment the room was last read.
  const skew = useRef(0);
  skew.current = Date.parse(room.serverNow) - Date.now();

  const langName = (l: Lang) => (l === 'en' ? t('gathering.english') : t('gathering.french'));
  const head = queue.heads[listLang];
  const headKey = head ? `${head.id}|${head.startedAt}` : '';
  const closed = room.step === 'CLOSED';

  // Who the reaction buttons are for: the voice that is playing in this list, else the whole room.
  const headItem = head ? queue.items.find((i) => i.id === head.id) ?? null : null;
  const kindWhat = (kind: string, name: string) => t(`room.react_what_${kind === 'SHARING' ? 'sharing' : kind === 'LIGHT' ? 'light' : kind === 'CORRECTION' ? 'correction' : 'word'}`, { name });
  const aim: ReactionAim | null = closed
    ? null
    : head
      ? { what: kindWhat(head.kind, head.name), target: { type: head.type, id: head.id }, counts: headItem?.reactions }
      : { what: t('room.react_what_room'), target: null };
  const aimKey = aim ? `${aim.target?.id ?? 'room'}|${aim.what}` : '';
  useEffect(() => {
    onAim?.(aim);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aimKey]);

  // The live voice: plays from where the list is now, and stops when the room is closed, the voice is muted or the person goes solo.
  useEffect(() => {
    liveRef.current?.pause();
    liveRef.current = null;
    if (!head || !liveOn || solo || closed) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      try {
        const path = head.type === 'SHARING' ? 'sharings' : 'words';
        const { url } = await api.get<{ url: string }>(`${base}/${path}/${head.id}/url?lang=${listLang}`);
        if (cancelled) return;
        const audio = new Audio(url);
        liveRef.current = audio;
        const startAt = Date.parse(head.startedAt);
        const begin = async () => {
          if (cancelled) return;
          const offset = Date.now() + skew.current - startAt;
          if (offset >= head.durationMs) return;
          if (offset > 1500) audio.currentTime = offset / 1000;
          try {
            await audio.play();
            setNeedTap(false);
          } catch {
            // The phone wants a tap first.
            setNeedTap(true);
          }
        };
        const wait = startAt - (Date.now() + skew.current);
        if (wait > 0) timer = setTimeout(() => void begin(), wait);
        else await begin();
      } catch {
        /* the next refresh tries again */
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      liveRef.current?.pause();
      liveRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headKey, listLang, liveOn, solo, closed, retry]);
  useEffect(() => () => soloRef.current?.pause(), []);

  async function playSolo(item: QueueItem, which: Lang) {
    const key = `${item.id}-${which}`;
    if (solo === key) {
      soloRef.current?.pause();
      setSolo(null);
      return;
    }
    soloRef.current?.pause();
    setSolo(key);
    setError(null);
    try {
      const { url } = await api.get<{ url: string }>(`${base}/${item.type === 'SHARING' ? 'sharings' : 'words'}/${item.id}/url?lang=${which}`);
      const audio = new Audio(url);
      soloRef.current = audio;
      audio.onended = () => setSolo((p) => (p === key ? null : p));
      await audio.play();
    } catch {
      setSolo(null);
      setError(t('gathering.play_failed'));
    }
  }

  async function act(path: string, method: 'post' | 'put' | 'delete', body: unknown = {}) {
    setError(null);
    try {
      const next = method === 'put' ? await api.put<GatheringInfo>(path, body) : method === 'delete' ? await api.delete<GatheringInfo>(path) : await api.post<GatheringInfo>(path, body);
      onInfo(next);
      return true;
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      return false;
    }
  }
  async function removeOwn(item: QueueItem) {
    if (typeof window !== 'undefined' && !window.confirm(t('gathering.remove_confirm'))) return;
    await act(`${base}/sharings/${item.id}`, 'delete');
  }

  const inList = (i: QueueItem) => Boolean(i[listLang]);
  const counts = { en: queue.items.filter((i) => i.en).length, fr: queue.items.filter((i) => i.fr).length };
  const playedIn = (i: QueueItem, l: Lang) => (l === 'en' ? i.playedEn : i.playedFr);
  const playingIn = (i: QueueItem, l: Lang) => (l === 'en' ? i.playingEn : i.playingFr);
  const sharingName = (id: string | null) => queue.items.find((i) => i.id === id)?.name ?? '';
  const pct = head ? Math.max(0, Math.min(100, ((now + skew.current - Date.parse(head.startedAt)) / Math.max(1, head.durationMs)) * 100)) : 0;
  const kindLabel = (i: QueueItem) =>
    i.kind === 'LIGHT' ? `${t('room.kind_light')} ${t('room.on_sharing', { name: sharingName(i.targetId) })}` : i.kind === 'CORRECTION' ? `${t('room.kind_correction')} ${t('room.on_sharing', { name: sharingName(i.targetId) })}` : i.kind === 'WORD' ? t('room.kind_word') : null;
  const ago = (iso: string) => {
    const m = Math.floor((now - new Date(iso).getTime()) / 60_000);
    if (m < 1) return t('gathering.ago_now');
    if (m < 60) return t('gathering.ago_min', { n: m });
    return t('gathering.ago_hour', { n: Math.floor(m / 60) });
  };

  const chip = (i: QueueItem, which: Lang) => {
    const c = i[which];
    if (!c) return null;
    const on = solo === `${i.id}-${which}`;
    return (
      <button
        key={which}
        type="button"
        onClick={() => void playSolo(i, which)}
        aria-label={`${on ? t('gathering.pause') : t('gathering.play')} · ${langName(which)}`}
        className={`ml-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[12px] font-extrabold ${on ? 'bg-brand-700 text-white' : 'bg-indigo-50 text-brand-900'}`}
        data-testid={`play-${which}`}
      >
        {which === 'en' ? '🇬🇧' : '🇫🇷'} {on ? '❚❚' : '▶'} {formatDuration(c.durationMs)}
      </button>
    );
  };

  const toolBtn = 'rounded-lg bg-slate-100 px-2.5 py-2 text-[12.5px] font-extrabold text-slate-800 active:scale-95';

  return (
    <div className="px-3.5 py-3" data-testid="room-queue">
      {/* What is playing now in this list. */}
      <div className="mb-3 rounded-2xl bg-indigo-50 p-2.5" data-testid="now-playing">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('room.now_playing')}</p>
          {!closed && (
            <button type="button" className="rounded-full bg-white px-2.5 py-1 text-[11.5px] font-extrabold text-slate-700" onClick={() => setLiveOn((v) => !v)} data-testid="live-sound">
              {liveOn ? t('room.live_sound') : t('room.sound_off')}
            </button>
          )}
        </div>
        {head && !closed ? (
          <div className="mt-1.5">
            <div className="flex items-center gap-2.5">
              <span className={`rounded-full ${head.isFounder ? 'ring-2 ring-gold-400' : ''}`}>
                <Avatar name={head.name} photoUrl={head.photoUrl} size={34} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13.5px] font-bold text-slate-900">{head.name}</span>
                <span className="block text-[11.5px] text-slate-500">{t(`room.kind_${head.kind.toLowerCase()}`)} · {formatDuration(head.durationMs)}</span>
              </span>
              {needTap && (
                <button type="button" className="animate-pulse rounded-full bg-gold-400 px-3 py-1.5 text-[12.5px] font-extrabold text-brand-900" onClick={() => setRetry((n) => n + 1)} data-testid="live-tap">
                  {t('room.tap_to_listen')}
                </button>
              )}
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-indigo-100">
              <div className="h-full rounded-full bg-brand-700 transition-[width] duration-1000 ease-linear" style={{ width: `${pct}%` }} data-testid="now-progress" />
            </div>
            {aim && <ReactionPanel tone="light" what={aim.what} counts={aim.counts} onReact={(k) => onReact(k, aim.target)} />}
          </div>
        ) : (
          <>
            <p className="mt-1 text-[13px] text-slate-600" data-testid="now-empty">
              {closed ? t('room.status_closed') : room.step !== 'SHARING' ? t('room.queue_not_open') : queue.paused ? t('room.queue_paused') : t('room.queue_waiting')}
            </p>
            {aim && <ReactionPanel tone="light" what={aim.what} onReact={(k) => onReact(k, aim.target)} />}
          </>
        )}
      </div>

      {lead && !closed && (
        <div className="mb-2 flex gap-2" data-testid="queue-leader">
          <button type="button" className={`${toolBtn} flex-1`} onClick={() => void act(`${base}/queue/paused`, 'put', { paused: !queue.paused })} data-testid="queue-pause">
            {queue.paused ? t('room.leader_queue_go') : t('room.leader_queue_pause')}
          </button>
          <button type="button" className={`${toolBtn} flex-1`} onClick={() => void act(`${base}/queue/skip`, 'post')} disabled={!head} data-testid="queue-skip">
            {t('room.leader_skip')}
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.sharings', { count: queue.items.length })}</p>
        <span className="flex overflow-hidden rounded-full border border-slate-200 text-[12px] font-extrabold" role="tablist" data-testid="gathering-lists">
          {[mine, other].map((l) => (
            <button key={l} type="button" role="tab" aria-selected={listLang === l} className={`px-2.5 py-1 ${listLang === l ? 'bg-brand-700 text-white' : 'bg-white text-slate-600'}`} onClick={() => setListLang(l)} data-testid={`list-${l}`}>
              {l === 'en' ? '🇬🇧' : '🇫🇷'} {counts[l]}
            </button>
          ))}
        </span>
      </div>

      {queue.items.length === 0 ? (
        <p className="py-1 text-[13px] text-slate-500">{t('gathering.no_sharings')}</p>
      ) : (
        <ul data-testid="gathering-sharings">
          {queue.items.map((i) => {
            const playing = playingIn(i, listLang);
            const here = inList(i);
            const label = kindLabel(i);
            const tools = openTools === i.id;
            return (
              <li key={i.id} className={`border-t border-slate-100 py-2 ${i.muted ? 'opacity-60' : ''}`} data-testid={`queue-item-${i.id}`}>
                <div className="flex items-center gap-2.5">
                  <span className={`rounded-full ${i.isFounder ? 'ring-2 ring-gold-400' : ''}`}>
                    <Avatar name={i.name} photoUrl={i.photoUrl} size={34} personId={i.personId} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-bold text-slate-900">{i.isOwn ? t('gathering.you') : i.name}</span>
                    {label && <span className="block truncate text-[11.5px] font-bold text-amber-700">{label}</span>}
                    <span className="block text-[11.5px] text-slate-500">
                      {ago(i.createdAt)}
                      {' · '}
                      {!here ? (
                        <span data-testid="item-other-only">{t('room.only_in', { lang: langName(listLang === 'en' ? 'fr' : 'en') })}</span>
                      ) : playing ? (
                        <b className="text-emerald-700" data-testid="item-playing">▶ {t('room.playing')}</b>
                      ) : playedIn(i, listLang) ? (
                        <span data-testid="item-played">✓ {t('room.played')}</span>
                      ) : (
                        <span className="text-amber-700" data-testid="item-unplayed">{t('room.not_played')}</span>
                      )}
                      {i.muted && <b className="text-red-600"> · {t('room.muted_tag')}</b>}
                      {i.paused && <b className="text-red-600"> · {t('room.paused_tag')}</b>}
                      {i.isOwn && i.kind === 'SHARING' && (
                        <>
                          {' · '}
                          <button type="button" className="font-semibold underline" onClick={() => void removeOwn(i)}>
                            {t('gathering.remove')}
                          </button>
                        </>
                      )}
                      {!i.isOwn && canRemoveAll && i.kind === 'SHARING' && !lead && (
                        <>
                          {' · '}
                          <button type="button" className="font-semibold underline" onClick={() => void removeOwn(i)}>
                            {t('gathering.remove')}
                          </button>
                        </>
                      )}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className="flex flex-wrap justify-end gap-y-1">{here ? chip(i, listLang) : chip(i, listLang === 'en' ? 'fr' : 'en')}</span>
                    {(['AMEN', 'POWER', 'GLORY', 'LOVE'] as const).some((k) => i.reactions?.[k] > 0) && (
                      <span className="whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[11.5px] font-extrabold text-amber-900" data-testid={`tally-${i.id}`}>
                        {(['AMEN', 'POWER', 'GLORY', 'LOVE'] as const).filter((k) => i.reactions[k] > 0).map((k) => `${REACTION_EMOJI[k]} ${i.reactions[k]}`).join(' ')}
                      </span>
                    )}
                  </span>
                </div>
                {i.note && <p className="mt-1.5 whitespace-pre-line pl-[44px] text-[13.5px] leading-relaxed text-slate-800">{i.note}</p>}
                {lead && !closed && (
                  <div className="pl-[44px]">
                    <button type="button" className="mt-1 text-[12px] font-bold text-brand-700" onClick={() => setOpenTools(tools ? null : i.id)} data-testid={`tools-${i.id}`}>
                      {t('room.tools')} {tools ? '▴' : '▾'}
                    </button>
                    {tools && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5" data-testid="item-tools">
                        {i.kind === 'SHARING' && (
                          <>
                            <button type="button" className={toolBtn} onClick={() => void act(`${base}/sharings/${i.id}/move`, 'post', { dir: 'up' })} data-testid="tool-up">
                              {t('room.tool_up')}
                            </button>
                            <button type="button" className={toolBtn} onClick={() => void act(`${base}/sharings/${i.id}/move`, 'post', { dir: 'down' })} data-testid="tool-down">
                              {t('room.tool_down')}
                            </button>
                            <button type="button" className={toolBtn} onClick={() => onRecord('light', { id: i.id, name: i.name })} data-testid="tool-light">
                              {t('room.tool_light')}
                            </button>
                            <button type="button" className={toolBtn} onClick={() => onRecord('correction', { id: i.id, name: i.name })} data-testid="tool-correct">
                              {t('room.tool_correct')}
                            </button>
                          </>
                        )}
                        <button type="button" className={toolBtn} onClick={() => void act(`${base}/queue/play`, 'post', { type: i.type, id: i.id, mode: 'now' })} disabled={i.muted} data-testid="tool-now">
                          {t('room.tool_now')}
                        </button>
                        <button type="button" className={toolBtn} onClick={() => void act(`${base}/queue/play`, 'post', { type: i.type, id: i.id, mode: 'next' })} disabled={i.muted} data-testid="tool-next">
                          {t('room.tool_next')}
                        </button>
                        {i.muted ? (
                          <button type="button" className={toolBtn} onClick={() => void act(`${base}/mute`, 'post', { type: i.type, id: i.id, muted: false })} data-testid="tool-unmute">
                            {t('room.tool_unmute')}
                          </button>
                        ) : (
                          !i.isOwn && (
                            <button type="button" className={toolBtn} onClick={() => { setTell(false); setTool({ kind: 'mute', item: i }); }} data-testid="tool-mute">
                              {t('room.tool_mute')}
                            </button>
                          )
                        )}
                        {!i.isOwn && !i.isFounder && !i.paused && (
                          <button type="button" className={toolBtn} onClick={() => { setTell(false); setScope('ROOM'); setTool({ kind: 'pause', item: i }); }} data-testid="tool-pause-person">
                            {t('room.tool_pause_person')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {lead && queue.suspended.length > 0 && (
        <div className="mt-3 rounded-xl bg-red-50 p-2.5" data-testid="paused-people">
          <p className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-red-700">{t('room.paused_people')}</p>
          {queue.suspended.map((p) => (
            <div key={p.personId} className="flex items-center gap-2 py-1 text-[13px]">
              <Avatar name={p.name} photoUrl={p.photoUrl} size={26} personId={p.personId} />
              <span className="min-w-0 flex-1 truncate font-bold">{p.name}</span>
              {lead && (
                <button type="button" className={toolBtn} onClick={() => void act(`${base}/suspend/lift`, 'post', { personId: p.personId })} data-testid="lift-person">
                  {t('room.lift')}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="pt-2 text-[12.5px] text-red-700">
          {error}
        </p>
      )}

      {tool && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center" role="dialog" aria-modal="true" data-testid="tool-sheet">
          <button type="button" aria-label={t('gathering.close')} className="absolute inset-0 bg-slate-900/45" onClick={() => setTool(null)} />
          <div className="relative w-full max-w-md rounded-t-[22px] bg-white px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-slate-900">
            <h4 className="text-center text-[16px] font-bold">{tool.kind === 'mute' ? t('room.mute_title') : t('room.pause_title', { name: tool.item.name })}</h4>
            <p className="mt-1 text-center text-[12.5px] text-slate-500">{tool.kind === 'mute' ? t('room.mute_sub') : t('room.pause_sub')}</p>
            {tool.kind === 'pause' && (
              <div className="mt-3 grid grid-cols-3 gap-1.5" role="radiogroup">
                {(['ROOM', 'DAY', 'UNTIL_LIFTED'] as const).map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={scope === s} className={`rounded-xl px-1.5 py-2.5 text-[12.5px] font-extrabold ${scope === s ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-700'}`} onClick={() => setScope(s)} data-testid={`scope-${s}`}>
                    {t(s === 'ROOM' ? 'room.scope_room' : s === 'DAY' ? 'room.scope_day' : 'room.scope_lifted')}
                  </button>
                ))}
              </div>
            )}
            <label className="mt-3 flex items-center gap-2 text-[13.5px] font-semibold">
              <input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} data-testid="tool-tell" />
              {t('room.tell_person')}
            </label>
            <button
              type="button"
              className="mt-3 w-full rounded-full bg-red-600 py-3 text-[15px] font-extrabold text-white"
              onClick={async () => {
                const done =
                  tool.kind === 'mute'
                    ? await act(`${base}/mute`, 'post', { type: tool.item.type, id: tool.item.id, muted: true, tell })
                    : await act(`${base}/suspend`, 'post', { personId: tool.item.personId, scope, tell });
                if (done) setTool(null);
              }}
              data-testid="tool-confirm"
            >
              {tool.kind === 'mute' ? t('room.confirm_mute') : t('room.confirm_pause')}
            </button>
            <button type="button" className="mt-1 w-full py-2 text-[13.5px] font-semibold text-slate-500" onClick={() => setTool(null)}>
              {t('gathering.close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
