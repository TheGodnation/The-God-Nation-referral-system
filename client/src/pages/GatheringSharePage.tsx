import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { api } from '../lib/api';
import { formatDuration } from '../lib/chatMedia';
import { useDocumentMeta } from '../lib/useDocumentMeta';
import { useMemberAuth } from '../lib/MemberAuthContext';
import { rememberPostToReturnTo } from '../lib/sharedPreview';

// A meditation or prayer card shared on WhatsApp or Facebook (https://thegodnationacademy.org/g/<id>?ref=CODE). Anyone follows it
// live, read-only, without an account: the scripture, the directions and questions, the time line, how many are present and
// praying (photos only, never names), the founder's word, the public prayer topics and the "Prayed together" recordings. Every
// way of taking part asks to register first; after registering or signing in, the visitor comes back to the card in the chat.
// The ?ref in the link is recorded when the page opens (LandingVisitTracker), so whoever joins counts as the sharer's invite.

interface Face {
  photo: string | null;
}
interface PublicRound {
  id: string;
  topicId: string | null;
  title: string | null;
  active: boolean;
  endsAt: string;
  plannedMs: number;
  instruction: { durationMs: number } | null;
  joined: number;
  faces: Face[];
  mix: { durationMs: number; voices: number } | null;
}
interface PublicHead {
  id: string;
  isFounder: boolean;
  name: string | null;
  photo: string | null;
  startedAt: string;
  endsAt: string;
  durationMs: number;
}
interface PublicGathering {
  eventId: string;
  communityId: string;
  kind: 'MEDITATION' | 'PRAYER';
  title: string;
  startsAt: string;
  endsAt: string;
  cancelled: boolean;
  openingEndsAt: string;
  closingAt: string;
  scriptureRef: string | null;
  scripture: string | null;
  direction: string | null;
  questions: string[];
  present: { count: number; faces: Face[] };
  founderWord: { name: string; photo: string | null; en: { durationMs: number } | null; fr: { durationMs: number } | null; note: string | null } | null;
  sharingsCount: number;
  /** The room, read-only: reactions, comments (photo and words only) and the closing word. */
  room?: {
    step: string;
    serverNow: string;
    listening: number;
    playing: { en: PublicHead | null; fr: PublicHead | null };
    reactions: Record<string, number>;
    comments: { id: string; photo: string | null; body: string; createdAt: string }[];
    closingWord: { id: string; name: string | null; photo: string | null; en: { durationMs: number } | null; fr: { durationMs: number } | null; note: string | null } | null;
  };
  topics: { id: string; photo: string | null; text: string | null; audio: { durationMs: number } | null; createdAt: string }[];
  rounds: PublicRound[];
  activeRoundId: string | null;
}

function Photo({ face, size = 30, ring = 'ring-white' }: { face: Face; size?: number; ring?: string }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size };
  if (face.photo && !failed) return <img src={face.photo} alt="" style={style} className={`rounded-full object-cover ring-2 ${ring}`} onError={() => setFailed(true)} />;
  return (
    <span style={style} className={`flex items-center justify-center rounded-full bg-indigo-100 text-[12px] ring-2 ${ring}`} aria-hidden="true">
      🙏
    </span>
  );
}

export function GatheringSharePage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { member } = useMemberAuth();
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const locale = lang === 'fr' ? 'fr-FR' : 'en-GB';
  const [info, setInfo] = useState<PublicGathering | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [now, setNow] = useState(Date.now());
  const [locked, setLocked] = useState(false);
  // A visitor first sees the welcome sheet; a tap enters the room to listen. A member goes straight in.
  const [entered, setEntered] = useState(Boolean(member));
  const [soundOn, setSoundOn] = useState(true);
  const liveRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const joinRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setInfo(await api.get<PublicGathering>(`/api/public/gatherings/${encodeURIComponent(id)}?lang=${lang}`));
      setState('ready');
    } catch {
      setState((s) => (s === 'ready' ? s : 'missing'));
    }
  }, [id, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live: every few seconds while people pray, else every 15 seconds until two hours after the end.
  const live = info ? !info.cancelled && now < new Date(info.endsAt).getTime() + 2 * 60 * 60_000 : false;
  const fast = Boolean(info?.activeRoundId);
  useEffect(() => {
    if (!live) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const refresh = setInterval(() => void load(), fast ? 5000 : 15000);
    return () => {
      clearInterval(tick);
      clearInterval(refresh);
    };
  }, [live, fast, load]);
  useEffect(() => () => audioRef.current?.pause(), []);

  // The founder's voice playing live is followed from where it is now (a member's is never played to a visitor).
  const liveHead = info?.room?.playing?.[lang] ?? null;
  const liveKey = liveHead && liveHead.isFounder ? `${liveHead.id}|${liveHead.startedAt}` : '';
  const serverNow = info?.room?.serverNow;
  useEffect(() => {
    liveRef.current?.pause();
    liveRef.current = null;
    if (!entered || !soundOn || !liveHead || !liveHead.isFounder) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const skew = serverNow ? Date.parse(serverNow) - Date.now() : 0;
    void (async () => {
      try {
        const { url } = await api.get<{ url: string }>(`/api/public/gatherings/${encodeURIComponent(id)}/audio?what=live-${lang}&id=${encodeURIComponent(liveHead.id)}`);
        if (cancelled) return;
        const audio = new Audio(url);
        liveRef.current = audio;
        const startAt = Date.parse(liveHead.startedAt);
        const begin = async () => {
          const offset = Date.now() + skew - startAt;
          if (cancelled || offset >= liveHead.durationMs) return;
          if (offset > 1500) audio.currentTime = offset / 1000;
          try {
            await audio.play();
          } catch {
            /* the phone wants a tap: the sound button below */
          }
        };
        const wait = startAt - (Date.now() + skew);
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
  }, [liveKey, entered, soundOn, lang]);

  useDocumentMeta(info ? `🙏 ${info.title}${info.scriptureRef ? ` · ${info.scriptureRef}` : ''}` : t('gatheringPublic.page_title'), info?.direction ?? '');

  const back = info ? `/member/chats/group/${info.communityId}` : '';
  const lock = () => {
    setLocked(true);
    setTimeout(() => joinRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 50);
  };

  async function play(key: string, what: string, itemId = '') {
    const current = audioRef.current;
    if (playing === key && current) {
      current.pause();
      setPlaying(null);
      return;
    }
    current?.pause();
    setPlaying(key);
    try {
      const { url } = await api.get<{ url: string }>(`/api/public/gatherings/${encodeURIComponent(id)}/audio?what=${what}&id=${encodeURIComponent(itemId)}`);
      const a = new Audio(url);
      audioRef.current = a;
      a.onended = () => setPlaying((p) => (p === key ? null : p));
      await a.play();
    } catch {
      setPlaying(null);
    }
  }

  const clock = (iso: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const chip = (key: string, label: string, what: string, itemId?: string) => (
    <button key={key} type="button" onClick={() => void play(key, what, itemId)} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[12px] font-extrabold ${playing === key ? 'bg-brand-700 text-white' : 'bg-indigo-50 text-brand-900'}`}>
      {label} {playing === key ? '❚❚' : '▶'}
    </button>
  );

  if (state === 'loading') return <PageShell whatsapp><p className="p-8 text-center text-slate-500">…</p></PageShell>;
  if (state === 'missing' || !info) {
    return (
      <PageShell whatsapp>
        <div className="mx-auto max-w-md p-8 text-center">
          <p className="text-slate-700">{t('gatheringPublic.missing')}</p>
          <Link to="/member/join" className="btn-primary mt-4 inline-block no-underline">{t('gatheringPublic.join')}</Link>
        </div>
      </PageShell>
    );
  }

  const prayer = info.kind === 'PRAYER';
  const s = new Date(info.startsAt).getTime();
  const e = new Date(info.endsAt).getTime();
  const stage = now < s ? 'BEFORE' : now >= e ? 'ENDED' : now < new Date(info.openingEndsAt).getTime() ? 'MEDITATE' : now < new Date(info.closingAt).getTime() ? 'SHARING' : 'CLOSING';
  const steps = [
    { key: 'MEDITATE', from: info.startsAt, to: info.openingEndsAt, label: t(prayer ? 'gathering.line_topics' : 'gathering.line_meditate') },
    { key: 'SHARING', from: info.openingEndsAt, to: info.closingAt, label: t(prayer ? 'gathering.line_praying' : 'gathering.line_sharing') },
    { key: 'CLOSING', from: info.closingAt, to: info.endsAt, label: t(prayer ? 'gathering.line_closing' : 'gathering.line_closing_prayer') },
  ].filter((st) => new Date(st.to).getTime() > new Date(st.from).getTime());
  const active = info.rounds.find((r) => r.id === info.activeRoundId) ?? null;
  const left = active ? Math.max(0, new Date(active.endsAt).getTime() - now) : 0;
  const roundLabel = (r: PublicRound) => r.title || (r.topicId ? t('gatheringPublic.for_topic') : t('gathering.private_topic'));
  const lockedButton = (label: string, testid: string) => (
    <button type="button" onClick={lock} className="flex-1 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-1.5 py-2.5 text-center text-[13px] font-extrabold text-slate-600" data-testid={testid}>
      🔒 {label}
    </button>
  );

  return (
    <PageShell whatsapp>
      {!entered && !info.cancelled && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-[radial-gradient(130%_80%_at_50%_0%,#1d2e78_0%,#0b1640_55%,#060c26_100%)] px-5 pb-8 pt-8 text-white" role="dialog" aria-modal="true" data-testid="gathering-welcome">
          <div className="mx-auto max-w-md">
            {stage !== 'BEFORE' && stage !== 'ENDED' && (
              <p className="text-center">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> {t('gatheringPublic.live')}
                </span>
              </p>
            )}
            <h1 className="mt-3 text-center font-display text-[24px] font-bold leading-tight">{info.title}</h1>
            {info.scriptureRef && <p className="mt-1 text-center text-[14px] text-indigo-200">{info.scriptureRef}</p>}
            <div className="my-5 flex gap-2.5" aria-hidden="true">
              {[['📖', t('room.step_meditate')], ['🎧', t('room.step_listen')], ['🙏', t('room.step_pray')]].map(([icon, label]) => (
                <div key={label} className="flex-1 rounded-[18px] bg-white/[0.08] px-1 py-3.5 text-center text-[12.5px] font-bold">
                  <b className="mb-1 block text-[34px] leading-none">{icon}</b>
                  {label}
                </div>
              ))}
            </div>
            <div className="flex justify-center" data-testid="gathering-welcome-faces">
              {info.present.faces.slice(0, 5).map((f, i) => (
                <span key={i} className="-ml-2 first:ml-0">
                  <Photo face={f} size={34} ring="ring-[#0b1640]" />
                </span>
              ))}
            </div>
            {info.present.count > 0 && <p className="mb-5 mt-1.5 text-center text-[13px] text-indigo-200">{t('gatheringPublic.welcome_people', { count: info.present.count })}</p>}
            <button type="button" onClick={() => setEntered(true)} className="block w-full rounded-[20px] bg-gold-400 py-4 text-center text-[19px] font-black text-brand-900 shadow-[0_8px_24px_rgba(245,197,66,0.25)] active:scale-[0.99]" data-testid="gathering-welcome-enter">
              👂 {t('gatheringPublic.welcome_enter')}
              <small className="block text-[12.5px] font-bold opacity-80">{t('gatheringPublic.welcome_enter_hint')}</small>
            </button>
            <Link to="/member/join" onClick={() => rememberPostToReturnTo(back)} className="mt-3 block rounded-[20px] border-2 border-gold-400 py-3 text-center text-[15px] font-extrabold text-gold-400 no-underline" data-testid="gathering-welcome-join">
              {t('gatheringPublic.welcome_speak')}
              <small className="block text-[12px] font-semibold text-indigo-200">{t('gatheringPublic.welcome_join')}</small>
            </Link>
            <p className="mt-4 text-center text-[12px] text-indigo-300">{t('gatheringPublic.welcome_privacy')}</p>
          </div>
        </div>
      )}
      <div className="mx-auto max-w-md space-y-3 px-3 py-4" data-testid="gathering-public">
        {member && (
          <Link to={back} className="block rounded-xl bg-brand-700 px-4 py-3 text-center font-bold text-white no-underline" data-testid="gathering-public-open-chat">
            {t('gatheringPublic.open_in_chat')}
          </Link>
        )}
        {entered && liveHead && (
          <div className="rounded-2xl bg-indigo-50 p-3" data-testid="gathering-public-playing">
            <div className="flex items-center gap-2.5">
              <Photo face={{ photo: liveHead.photo }} size={36} ring={liveHead.isFounder ? 'ring-gold-400' : 'ring-white'} />
              <span className="min-w-0 flex-1 truncate text-[13.5px] font-bold text-slate-900">{liveHead.name ?? t('gatheringPublic.playing_member')}</span>
              {liveHead.isFounder && (
                <button type="button" className="rounded-full bg-white px-2.5 py-1 text-[11.5px] font-extrabold text-slate-700" onClick={() => setSoundOn((v) => !v)} data-testid="gathering-public-sound">
                  {soundOn ? t('gatheringPublic.playing_founder_sound') : t('gatheringPublic.playing_sound_off')}
                </button>
              )}
            </div>
          </div>
        )}
        <div className="overflow-hidden rounded-[18px] bg-white text-sm shadow-[0_4px_14px_rgba(15,34,96,0.12)]">
          <div className="bg-[radial-gradient(120%_140%_at_100%_0%,#2442a8_0%,#0f2260_60%,#0a1745_100%)] px-3.5 py-3.5 text-white">
            <p className="text-[10.5px] font-extrabold uppercase tracking-[0.14em] text-gold-400">{t(prayer ? 'gathering.kicker_prayer' : 'gathering.kicker_meditation')}</p>
            <h1 className="mt-1 font-display text-[20px] font-bold leading-snug">{info.scriptureRef || info.title}</h1>
            <p className="text-[12.5px] text-indigo-200 first-letter:uppercase">{new Date(info.startsAt).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            {info.cancelled ? (
              <p className="mt-2 text-[12px] font-bold text-gold-400">{t('gathering.cancelled')}</p>
            ) : (
              <>
                {stage === 'BEFORE' || stage === 'ENDED' ? (
                  <p className="mt-2 text-[12px] font-bold text-gold-400" data-testid="gathering-public-status">{stage === 'BEFORE' ? t('gathering.starts_at', { time: clock(info.startsAt) }) : t('gathering.ended')}</p>
                ) : (
                  <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider" data-testid="gathering-public-live">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> {t('gatheringPublic.live')}
                  </p>
                )}
                <ol className="mt-2 space-y-0.5 rounded-xl bg-white/[0.08] px-2.5 py-2 text-[12.5px] text-indigo-100">
                  {steps.map((st) => (
                    <li key={st.key} className="flex items-center gap-2">
                      <span className="w-[92px] shrink-0 font-bold tabular-nums text-gold-400">{clock(st.from)} – {clock(st.to)}</span>
                      <span className={st.key === stage ? 'rounded-md bg-gold-400 px-1.5 font-extrabold text-brand-900' : ''}>{st.label}</span>
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>

          {info.scripture && (
            <div className="border-b border-slate-100 px-3.5 py-3">
              {info.scriptureRef && <p className="text-[12px] font-extrabold uppercase tracking-[0.06em] text-amber-700">{info.scriptureRef}</p>}
              <p className="mt-1 whitespace-pre-line font-quote text-[15.5px] leading-relaxed text-slate-800">{info.scripture}</p>
            </div>
          )}
          {info.direction && (
            <div className="border-b border-slate-100 px-3.5 py-3">
              <p className="mb-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t(prayer ? 'gathering.direction_prayer' : 'gathering.direction_meditation')}</p>
              <p className="whitespace-pre-line text-[14px] leading-relaxed text-slate-700">{info.direction}</p>
            </div>
          )}
          {info.questions.length > 0 && (
            <div className="border-b border-slate-100 px-3.5 py-3">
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
            <div className="flex items-center" data-testid="gathering-public-present">
              {info.present.faces.map((f, i) => (
                <span key={i} className={i > 0 ? '-ml-2' : ''}>
                  <Photo face={f} />
                </span>
              ))}
              {info.present.count > info.present.faces.length && (
                <span className="-ml-2 flex h-[30px] w-[30px] items-center justify-center rounded-full bg-indigo-100 text-[11px] font-bold text-brand-900 ring-2 ring-white">+{info.present.count - info.present.faces.length}</span>
              )}
              <span className={`text-[12.5px] font-semibold text-slate-600 ${info.present.count ? 'ml-2' : ''}`}>{t('gathering.present', { count: info.present.count })}</span>
            </div>
            {!info.cancelled && stage !== 'ENDED' && (
              <div className="mt-2.5 flex gap-2">
                {lockedButton(t('gathering.start_tap'), 'locked-present')}
                {lockedButton(prayer ? t('gathering.give_topic') : t('gatheringPublic.share_short'), 'locked-take-part')}
              </div>
            )}
          </div>

          {active && (
            <div className="mx-3.5 mt-3 rounded-2xl bg-gradient-to-br from-orange-900 to-amber-700 p-3 text-white" data-testid="gathering-public-praying">
              <div className="flex justify-between text-[11px] font-extrabold uppercase tracking-wider text-amber-200">
                <span>🙏 {t('gathering.praying_now')}</span>
                <span>{t('gathering.time_left', { time: formatDuration(left) })}</span>
              </div>
              <h2 className="mt-1.5 text-[16px] font-bold leading-snug">{roundLabel(active)}</h2>
              <div className="my-2.5 h-1.5 rounded-full bg-white/25">
                <i className="block h-1.5 rounded-full bg-amber-200" style={{ width: `${Math.round(Math.min(1, 1 - left / active.plannedMs) * 100)}%` }} />
              </div>
              <button type="button" onClick={lock} className="w-full rounded-xl bg-white py-2.5 text-[14.5px] font-extrabold text-orange-800" data-testid="locked-join-prayer">
                🔒 {t('gathering.join_prayer')}
              </button>
              <div className="mt-2 flex items-center">
                {active.faces.map((f, i) => (
                  <span key={i} className={i > 0 ? '-ml-2' : ''}>
                    <Photo face={f} size={26} ring="ring-amber-700" />
                  </span>
                ))}
                <span className={`text-[12px] font-semibold text-orange-100 ${active.faces.length ? 'ml-2' : ''}`}>{t('gathering.praying_now_count', { count: active.joined })}</span>
              </div>
            </div>
          )}

          <div className="px-3.5 py-3">
            {info.founderWord && (
              <>
                <p className="mb-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.founder_word')}</p>
                <div className="rounded-xl bg-amber-50 p-2.5" data-testid="gathering-public-founder">
                  <div className="flex items-center gap-2.5">
                    <Photo face={{ photo: info.founderWord.photo }} size={36} ring="ring-gold-400" />
                    <span className="flex-1 text-[13.5px] font-bold text-slate-900">{info.founderWord.name}</span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {info.founderWord.en && chip('f-en', `🇬🇧 ${formatDuration(info.founderWord.en.durationMs)}`, 'founder-en')}
                    {info.founderWord.fr && chip('f-fr', `🇫🇷 ${formatDuration(info.founderWord.fr.durationMs)}`, 'founder-fr')}
                  </div>
                  {info.founderWord.note && <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-slate-800">{info.founderWord.note}</p>}
                </div>
              </>
            )}
            {info.room?.closingWord && (
              <div className="mt-3 rounded-xl bg-indigo-50 p-2.5" data-testid="gathering-public-closing">
                <p className="mb-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('room.closing_word')}</p>
                <div className="flex items-center gap-2.5">
                  <Photo face={{ photo: info.room.closingWord.photo }} size={36} ring="ring-gold-400" />
                  <span className="flex-1 text-[13.5px] font-bold text-slate-900">{info.room.closingWord.name ?? ''}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {info.room.closingWord.en && chip('c-en', `🇬🇧 ${formatDuration(info.room.closingWord.en.durationMs)}`, 'closing-en', info.room.closingWord.id)}
                  {info.room.closingWord.fr && chip('c-fr', `🇫🇷 ${formatDuration(info.room.closingWord.fr.durationMs)}`, 'closing-fr', info.room.closingWord.id)}
                </div>
                {info.room.closingWord.note && <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-slate-800">{info.room.closingWord.note}</p>}
              </div>
            )}
            {info.room && (info.room.reactions.AMEN > 0 || info.room.reactions.POWER > 0 || info.room.reactions.GLORY > 0 || info.room.reactions.LOVE > 0) && (
              <p className="mt-3 text-[14px] font-bold text-slate-700" data-testid="gathering-public-reactions">
                {[['AMEN', '🙏'], ['POWER', '🔥'], ['GLORY', '🙌'], ['LOVE', '❤️']].filter(([k]) => info.room!.reactions[k] > 0).map(([k, e]) => `${e} ${info.room!.reactions[k]}`).join('  ')}
              </p>
            )}
            {info.room && info.room.comments.length > 0 && (
              <ul className="mt-2 space-y-1.5" data-testid="gathering-public-comments">
                {info.room.comments.map((c) => (
                  <li key={c.id} className="flex items-start gap-2 text-[13px] text-slate-800">
                    <Photo face={{ photo: c.photo }} size={22} />
                    <span className="min-w-0 flex-1 break-words">{c.body}</span>
                  </li>
                ))}
              </ul>
            )}
            {!prayer && info.sharingsCount > 0 && (
              <p className="mt-3 text-[13px] font-semibold text-slate-600" data-testid="gathering-public-sharings">🎙 {t('gatheringPublic.sharings', { count: info.sharingsCount })}</p>
            )}
            {prayer && (
              <>
                <p className="mb-1 mt-3.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.topics', { count: info.topics.length })}</p>
                {info.topics.length === 0 && info.rounds.length === 0 ? (
                  <p className="py-1 text-[13px] text-slate-500">{t('gathering.no_topics')}</p>
                ) : (
                  <ul data-testid="gathering-public-topics">
                    {info.topics.map((x) => (
                      <li key={x.id} className="border-t border-slate-100 py-2.5">
                        <div className="flex items-start gap-2.5">
                          <Photo face={{ photo: x.photo }} size={32} />
                          <div className="min-w-0 flex-1">
                            {x.text && <p className="whitespace-pre-line text-[13.5px] text-slate-800">{x.text}</p>}
                            {x.audio && <div className="mt-1">{chip(`t-${x.id}`, formatDuration(x.audio.durationMs), 'topic', x.id)}</div>}
                            {info.rounds.filter((r) => r.topicId === x.id && !r.active && r.mix).map((r) => (
                              <div key={r.id} className="mt-1.5 flex items-center justify-between rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[12.5px] font-bold text-emerald-800">
                                <span>✓ {t('gathering.prayed_together', { count: r.mix!.voices })}</span>
                                {chip(`m-${r.id}`, formatDuration(r.mix!.durationMs), 'mix', r.id)}
                              </div>
                            ))}
                          </div>
                        </div>
                      </li>
                    ))}
                    {info.rounds.filter((r) => !r.topicId && !r.active && r.mix).map((r) => (
                      <li key={r.id} className="border-t border-slate-100 py-2.5">
                        <p className="text-[13.5px] font-bold text-slate-900">🙏 {roundLabel(r)}</p>
                        <div className="mt-1.5 flex items-center justify-between rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[12.5px] font-bold text-emerald-800">
                          <span>✓ {t('gathering.prayed_together', { count: r.mix!.voices })}</span>
                          {chip(`m-${r.id}`, formatDuration(r.mix!.durationMs), 'mix', r.id)}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
        </div>

        {!member && (
          <div ref={joinRef} className={`rounded-2xl border-2 bg-white p-5 text-center shadow ${locked ? 'border-gold-500' : 'border-slate-200'}`} data-testid="gathering-public-join">
            <p className="text-2xl" aria-hidden="true">🙏</p>
            <p className="mt-1 text-[16px] font-bold text-brand-900">{t('gatheringPublic.join_title')}</p>
            <p className="mt-1 text-[14px] text-slate-700">{t(prayer ? 'gatheringPublic.join_text_prayer' : 'gatheringPublic.join_text_meditation')}</p>
            <Link to="/member/join" onClick={() => rememberPostToReturnTo(back)} className="btn-primary mt-4 block no-underline" data-testid="gathering-public-register">
              {t('gatheringPublic.join')}
            </Link>
            <Link to="/member/login" onClick={() => rememberPostToReturnTo(back)} className="mt-2 block text-sm font-semibold text-brand-700 underline">
              {t('gatheringPublic.have_account')}
            </Link>
          </div>
        )}
      </div>
      {entered && !member && !info.cancelled && (
        <button type="button" onClick={lock} className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-md rounded-[18px] bg-white px-3 py-3 text-center text-[14px] font-extrabold text-brand-900 shadow-[0_6px_20px_rgba(0,0,0,0.25)]" data-testid="gathering-public-joinbar">
          {t('gatheringPublic.join_bar')}
        </button>
      )}
    </PageShell>
  );
}
