import { useCallback, useEffect, useRef, useState } from 'react';
import { TokenText } from '../TokenText';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { formatDuration } from '../../lib/chatMedia';
import { Avatar } from '../Avatar';
import { GatheringRecorder } from './GatheringRecorder';
import { PrayerSection } from './PrayerSection';
import { GatheringShare } from './GatheringShare';

// The card of a gathering (group Bible meditation or prayer) in the assembly's chat. It shows the day's scripture in the reader's
// language, the stages (meditate 30 minutes, sharing, closing), who is present, "I was here at the start" / "I stayed to the end"
// (both: King's Tokens), the founder's word first, and everyone's voice sharings (English and/or French, never translated).
// While the gathering is on, the card refreshes by itself.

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
  topicId: string | null;
  title: string | null;
  privateTopic: boolean;
  startedBy: string | null;
  startedByMe: boolean;
  startedAt: string;
  endsAt: string;
  plannedMs: number;
  active: boolean;
  instruction: GatheringClip | null;
  joined: number;
  faces: { personId: string; name: string; photoUrl: string | null }[];
  voices: { id: string; personId: string; name: string; durationMs: number; offsetMs: number }[];
  mix: { durationMs: number; byteSize: number; voices: number } | null;
  mine: { joined: boolean; sent: boolean };
}

const REFRESH_MS = 20_000;
const FAST_REFRESH_MS = 4_000;
const SHOWN = 3;
const LONG_SCRIPTURE = 320;

const clock = (iso: string, lang: string) => new Date(iso).toLocaleTimeString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
const tokenText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''));

/** The stage now, worked out on the phone (so it moves on even between two refreshes). */
function stageNow(info: GatheringInfo, now: number): GatheringInfo['stage'] {
  const s = new Date(info.startsAt).getTime();
  const e = new Date(info.endsAt).getTime();
  if (now < s) return 'BEFORE';
  if (now >= e) return 'ENDED';
  const meditateEnd = info.openingEndsAt ? new Date(info.openingEndsAt).getTime() : Math.min(s + 30 * 60_000, e);
  const closingFrom = info.closingAt ? new Date(info.closingAt).getTime() : Math.max(e - 10 * 60_000, meditateEnd);
  if (now < meditateEnd) return 'MEDITATE';
  if (now < closingFrom) return 'SHARING';
  return 'CLOSING';
}

export function GatheringCard({ eventId, canRemoveAll = false }: { eventId: string; canRemoveAll?: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [info, setInfo] = useState<GatheringInfo | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<'START' | 'END' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [fullScripture, setFullScripture] = useState(false);
  const [recording, setRecording] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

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

  // While it is on (and for a while after the end, for the last sharings), the card refreshes itself.
  const endsAt = info ? new Date(info.endsAt).getTime() : 0;
  const live = info ? !info.cancelled && now < endsAt + 2 * 60 * 60_000 : false;
  // While people pray together (and just after, while the voices come in), every few seconds.
  const fast = Boolean(info && (info.activeRoundId || info.rounds?.some((r) => !r.mix && r.voices.length < r.joined && now < new Date(r.endsAt).getTime() + 3 * 60_000)));
  useEffect(() => {
    if (!live) return;
    const tick = setInterval(() => setNow(Date.now()), fast ? 3_000 : 15_000);
    const refresh = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void load();
    }, fast ? FAST_REFRESH_MS : REFRESH_MS);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, [live, fast, load]);

  useEffect(() => () => audioRef.current?.pause(), []);

  if (!info) return null;
  const prayer = info.kind === 'PRAYER';
  const stage = stageNow(info, now);

  async function mark(phase: 'START' | 'END') {
    setBusy(phase);
    setError(null);
    try {
      const r = await api.post<{ tokens: number; card: GatheringInfo }>(`/api/gatherings/${eventId}/presence`, { phase });
      setInfo(r.card);
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('gathering.failed'));
      void load();
    } finally {
      setBusy(null);
    }
  }

  async function play(s: GatheringSharingItem, which: 'en' | 'fr') {
    const key = `${s.id}-${which}`;
    const current = audioRef.current;
    if (playing === key && current) {
      current.pause();
      setPlaying(null);
      return;
    }
    current?.pause();
    setPlaying(key);
    setError(null);
    try {
      const { url } = await api.get<{ url: string }>(`/api/gatherings/${eventId}/sharings/${s.id}/url?lang=${which}`);
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => setPlaying((p) => (p === key ? null : p));
      await audio.play();
    } catch {
      setPlaying(null);
      setError(t('gathering.play_failed'));
    }
  }

  async function remove(s: GatheringSharingItem) {
    if (typeof window !== 'undefined' && !window.confirm(t('gathering.remove_confirm'))) return;
    try {
      setInfo(await api.delete<GatheringInfo>(`/api/gatherings/${eventId}/sharings/${s.id}`));
    } catch {
      setError(t('gathering.failed'));
    }
  }

  const ago = (iso: string) => {
    const m = Math.floor((now - new Date(iso).getTime()) / 60_000);
    if (m < 1) return t('gathering.ago_now');
    if (m < 60) return t('gathering.ago_min', { n: m });
    if (m < 24 * 60) return t('gathering.ago_hour', { n: Math.floor(m / 60) });
    return new Date(iso).toLocaleDateString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' });
  };

  const chips = (s: GatheringSharingItem) =>
    (['en', 'fr'] as const).map((which) => {
      const c = s[which];
      if (!c) return null;
      const key = `${s.id}-${which}`;
      const on = playing === key;
      return (
        <button
          key={which}
          type="button"
          onClick={() => void play(s, which)}
          aria-label={`${on ? t('gathering.pause') : t('gathering.play')} · ${which === 'en' ? t('gathering.english') : t('gathering.french')}`}
          className={`ml-1 inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[12px] font-extrabold ${on ? 'bg-brand-700 text-white' : 'bg-indigo-50 text-brand-900'}`}
          data-testid={`play-${which}`}
        >
          {which === 'en' ? '🇬🇧' : '🇫🇷'} {on ? '❚❚' : '▶'} {formatDuration(c.durationMs)}
        </button>
      );
    });

  const w = info.windows;
  const startState = info.mine.startAt ? 'done' : now < new Date(w.startOpensAt).getTime() ? 'locked' : now > new Date(w.startClosesAt).getTime() ? 'closed' : 'open';
  const endState = info.mine.endAt ? 'done' : now < new Date(w.endOpensAt).getTime() ? 'locked' : now > new Date(w.endClosesAt).getTime() ? 'closed' : 'open';
  const presenceButton = (phase: 'START' | 'END', state: string) => {
    const done = state === 'done';
    const open = state === 'open' && !info.cancelled;
    const label =
      phase === 'START'
        ? done
          ? t('gathering.start_done')
          : state === 'locked'
          ? t('gathering.start_locked', { time: clock(w.startOpensAt, lang) })
          : state === 'closed'
          ? t('gathering.start_closed')
          : t('gathering.start_tap')
        : done
        ? t('gathering.end_done')
        : state === 'locked'
        ? t('gathering.end_locked', { time: clock(w.endOpensAt, lang) })
        : state === 'closed'
        ? t('gathering.end_closed')
        : t('gathering.end_tap');
    return (
      <button
        type="button"
        disabled={!open || busy !== null}
        onClick={() => void mark(phase)}
        className={`flex-1 rounded-xl px-1.5 py-2.5 text-center text-[13px] font-extrabold leading-tight ${
          done ? 'bg-emerald-600 text-white' : open ? 'bg-brand-700 text-white shadow-sm active:scale-[0.98]' : 'border border-dashed border-slate-300 bg-slate-100 text-slate-500'
        }`}
        data-testid={`presence-${phase.toLowerCase()}`}
      >
        {done ? '✓ ' : state === 'locked' ? '🔒 ' : ''}
        {busy === phase ? '…' : label}
      </button>
    );
  };

  const openingEnd = info.openingEndsAt ?? new Date(Math.min(new Date(info.startsAt).getTime() + 30 * 60_000, new Date(info.endsAt).getTime())).toISOString();
  const closingAt = info.closingAt ?? new Date(Math.max(new Date(info.endsAt).getTime() - 10 * 60_000, new Date(openingEnd).getTime())).toISOString();
  const steps = [
    { key: 'MEDITATE', from: info.startsAt, to: openingEnd, label: t(prayer ? 'gathering.line_topics' : 'gathering.line_meditate') },
    { key: 'SHARING', from: openingEnd, to: closingAt, label: t(prayer ? 'gathering.line_praying' : 'gathering.line_sharing') },
    { key: 'CLOSING', from: closingAt, to: info.endsAt, label: t(prayer ? 'gathering.line_closing' : 'gathering.line_closing_prayer') },
  ].filter((st) => new Date(st.to).getTime() > new Date(st.from).getTime());
  const scripture = info.scripture ?? '';
  const longScripture = scripture.length > LONG_SCRIPTURE;
  const list = showAll ? info.sharings : info.sharings.slice(0, SHOWN);
  const mine = info.isFounder ? info.founderWord : info.sharings.find((s) => s.isOwn) ?? null;
  const when = new Date(info.startsAt).toLocaleDateString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="mx-auto my-3 w-[94%] max-w-md overflow-hidden rounded-[18px] bg-white text-sm shadow-[0_4px_14px_rgba(15,34,96,0.12)]" data-testid={`gathering-card-${eventId}`}>
      <div className="bg-[radial-gradient(120%_140%_at_100%_0%,#2442a8_0%,#0f2260_60%,#0a1745_100%)] px-3.5 py-3.5 text-white">
        <p className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-gold-400">{t(prayer ? 'gathering.kicker_prayer' : 'gathering.kicker_meditation')}</p>
        <h3 className="mt-1 font-display text-[19px] font-bold leading-snug">{info.scriptureRef || info.title}</h3>
        <p className="text-[12.5px] text-indigo-200 first-letter:uppercase">{when}</p>
        {info.cancelled ? (
          <p className="mt-2.5 rounded-full bg-white/10 px-3 py-1 text-center text-[12px] font-bold text-indigo-100">{t('gathering.cancelled')}</p>
        ) : (
          <>
            {(stage === 'BEFORE' || stage === 'ENDED') && (
              <p className="mt-2 text-[12px] font-bold text-gold-400" data-testid="gathering-status">
                {stage === 'BEFORE' ? t('gathering.starts_at', { time: clock(info.startsAt, lang) }) : t('gathering.ended')}
              </p>
            )}
            <ol className="mt-2 space-y-0.5 rounded-xl bg-white/[0.08] px-2.5 py-2 text-[12.5px] text-indigo-100" data-testid="gathering-stage">
              {steps.map((st) => {
                const on = st.key === stage;
                return (
                  <li key={st.key} className="flex items-center gap-2" aria-current={on ? 'step' : undefined}>
                    <span className="w-[92px] shrink-0 font-bold tabular-nums text-gold-400">
                      {clock(st.from, lang)} – {clock(st.to, lang)}
                    </span>
                    <span className={on ? 'rounded-md bg-gold-400 px-1.5 font-extrabold text-brand-900' : ''}>{st.label}</span>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>

      {scripture && (
        <div className="border-b border-slate-100 px-3.5 py-3" data-testid="gathering-scripture">
          {info.scriptureRef && <p className="text-[12px] font-extrabold uppercase tracking-[0.06em] text-amber-700">{info.scriptureRef}</p>}
          <p className={`mt-1 whitespace-pre-line font-quote text-[15.5px] leading-relaxed text-slate-800 ${longScripture && !fullScripture ? 'line-clamp-6' : ''}`}>{scripture}</p>
          {longScripture && (
            <button type="button" className="mt-1 text-[13px] font-bold text-brand-700" onClick={() => setFullScripture((v) => !v)}>
              {fullScripture ? t('gathering.read_less') : t('gathering.read_all')}
            </button>
          )}
        </div>
      )}

      {info.direction && (
        <div className="border-b border-slate-100 px-3.5 py-3" data-testid="gathering-direction">
          <p className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t(prayer ? 'gathering.direction_prayer' : 'gathering.direction_meditation')}</p>
          <p className="whitespace-pre-line text-[14px] leading-relaxed text-slate-700">{info.direction}</p>
        </div>
      )}
      {info.questions && info.questions.length > 0 && (
        <div className="border-b border-slate-100 px-3.5 py-3" data-testid="gathering-questions">
          <p className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.think_about')}</p>
          <ul className="space-y-1.5">
            {info.questions.map((q, i) => (
              <li key={i} className="flex gap-2 text-[14px] text-slate-800">
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10.5px] font-extrabold text-brand-900">?</span>
                <span>{q}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="border-b border-slate-100 px-3.5 py-3">
        <div className="flex items-center" data-testid="gathering-present">
          {info.present.faces.map((f, i) => (
            <span key={f.personId} className={`rounded-full ring-2 ring-white ${i > 0 ? '-ml-2' : ''}`}>
              <Avatar name={f.name} photoUrl={f.photoUrl} size={30} personId={f.personId} />
            </span>
          ))}
          {info.present.count > info.present.faces.length && (
            <span className="-ml-2 flex h-[30px] w-[30px] items-center justify-center rounded-full bg-indigo-100 text-[11px] font-bold text-brand-900 ring-2 ring-white">+{info.present.count - info.present.faces.length}</span>
          )}
          <span className={`text-[12.5px] font-semibold text-slate-600 ${info.present.count ? 'ml-2' : ''}`}>
            {info.present.count ? t('gathering.present', { count: info.present.count }) : t('gathering.nobody_yet')}
          </span>
        </div>
        <div className="mt-2.5 flex gap-2">
          {presenceButton('START', startState)}
          {presenceButton('END', endState)}
        </div>
        {/* Once there at the start: an invitation to take part (no word about King's Tokens on the card). */}
        {info.mine.startAt && info.mine.tookPart === false && !info.cancelled && stage !== 'ENDED' && (
          <p className="mt-2 rounded-lg bg-indigo-50 px-2.5 py-1.5 text-[12px] font-semibold text-brand-900" data-testid="take-part-hint">
            🙏 {t(prayer ? 'gathering.take_part_prayer' : 'gathering.take_part_meditation')}
          </p>
        )}
        {/* No promise of King's Tokens on the card (the founder, 6 December 2026): only the member who received them sees it, afterwards. */}
        {info.mine.tokens ? (
          <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11.5px] font-semibold text-amber-900" data-testid="gathering-reward">
            👑 <TokenText text={t('gathering.reward_got', { n: tokenText(info.mine.tokens) })} />
          </p>
        ) : null}
        {!info.cancelled && <GatheringShare eventId={info.eventId} title={info.scriptureRef ? `${info.title} · ${info.scriptureRef}` : info.title} when={`${when} · ${clock(info.startsAt, lang)}`} />}
      </div>

      {prayer ? (
        <PrayerSection info={info} onInfo={setInfo} now={now} />
      ) : (
      <div className="px-3.5 py-3">
        {info.sharingOpen && (
          <button
            type="button"
            onClick={() => setRecording(true)}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-blue-700 px-3 py-3 text-[14.5px] font-extrabold text-white shadow-sm active:scale-[0.99]"
            data-testid="gathering-share"
          >
            🎙 {mine ? t('gathering.share_change') : t(prayer ? 'gathering.share_prayer' : 'gathering.share_meditation')}
          </button>
        )}

        {info.founderWord && (
          <>
            <p className="mb-1.5 mt-3.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.founder_word')}</p>
            <div className="rounded-xl bg-amber-50 p-2.5" data-testid="gathering-founder">
              <div className="flex items-center gap-2.5">
                <span className="rounded-full ring-2 ring-gold-400">
                  <Avatar name={info.founderWord.name} photoUrl={info.founderWord.photoUrl} size={36} personId={info.founderWord.personId} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-bold leading-snug text-slate-900">{info.founderWord.name}</span>
                  <span className="block text-[11.5px] font-semibold text-amber-800">
                    {info.founderWord.note
                      ? t('gathering.founder_langs', { langs: [info.founderWord.en && 'EN', info.founderWord.fr && 'FR'].filter(Boolean).join(' + ') })
                      : [info.founderWord.en && 'EN', info.founderWord.fr && 'FR'].filter(Boolean).join(' + ')}
                  </span>
                </span>
              </div>
              <div className="-ml-1 mt-2 flex flex-wrap gap-y-1">{chips(info.founderWord)}</div>
              {info.founderWord.note && <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-slate-800">{info.founderWord.note}</p>}
              {(canRemoveAll || info.founderWord.isOwn) && (
                <button type="button" className="mt-1 text-[12px] font-semibold text-slate-500 underline" onClick={() => void remove(info.founderWord!)}>
                  {t('gathering.remove')}
                </button>
              )}
            </div>
          </>
        )}

        <p className="mb-1 mt-3.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.sharings', { count: info.sharings.length })}</p>
        {info.sharings.length === 0 ? (
          <p className="py-1 text-[13px] text-slate-500">{t('gathering.no_sharings')}</p>
        ) : (
          <ul data-testid="gathering-sharings">
            {list.map((s) => (
              <li key={s.id} className="flex items-center gap-2.5 border-t border-slate-100 py-2">
                <Avatar name={s.name} photoUrl={s.photoUrl} size={34} personId={s.personId} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-bold text-slate-900">{s.isOwn ? t('gathering.you') : s.name}</span>
                  <span className="block text-[11.5px] text-slate-500">
                    {ago(s.createdAt)}
                    {(s.isOwn || canRemoveAll) && (
                      <>
                        {' · '}
                        <button type="button" className="font-semibold underline" onClick={() => void remove(s)}>
                          {t('gathering.remove')}
                        </button>
                      </>
                    )}
                  </span>
                </span>
                <span className="flex flex-wrap justify-end gap-y-1">{chips(s)}</span>
              </li>
            ))}
          </ul>
        )}
        {info.sharings.length > SHOWN && (
          <button type="button" className="w-full pt-2 text-center text-[13px] font-bold text-brand-700" onClick={() => setShowAll((v) => !v)} data-testid="gathering-see-all">
            {showAll ? t('gathering.see_less') : t('gathering.see_all', { count: info.sharings.length })}
          </button>
        )}
      </div>
      )}
      {error && (
        <p role="alert" className="px-3.5 pb-3 text-[12.5px] text-red-700">
          {error}
        </p>
      )}

      {recording && (
        <GatheringRecorder
          info={info}
          onClose={() => setRecording(false)}
          onSent={(next) => {
            setInfo(next);
            setRecording(false);
          }}
        />
      )}
    </div>
  );
}
