import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { formatDuration } from '../../lib/chatMedia';
import { Avatar } from '../Avatar';
import { PrayerSection } from './PrayerSection';
import type { GatheringInfo, GatheringSharingItem } from './GatheringCard';

// What is inside the Meditation and Prayer Room, under the steps: the scripture, the leader's directions and questions, everyone's
// voice sharings (English and French, never translated) and the prayer part (topics and praying together).

const SHOWN = 3;
const LONG_SCRIPTURE = 320;

export function GatheringBody({ info, onInfo, now, canRemoveAll }: { info: GatheringInfo; onInfo: (next: GatheringInfo) => void; now: number; canRemoveAll: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const eventId = info.eventId;
  const [showAll, setShowAll] = useState(false);
  const [fullScripture, setFullScripture] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => audioRef.current?.pause(), []);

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
      onInfo(await api.delete<GatheringInfo>(`/api/gatherings/${eventId}/sharings/${s.id}`));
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

  // The member's own language first: a French speaker sees the French voices first (the two lists, one tap apart).
  const mine: 'en' | 'fr' = lang.startsWith('fr') ? 'fr' : 'en';
  const other: 'en' | 'fr' = mine === 'en' ? 'fr' : 'en';
  const [listLang, setListLang] = useState<'en' | 'fr'>(mine);
  const inList = (s: GatheringSharingItem) => Boolean(s[listLang]);
  const counts = { en: info.sharings.filter((s) => s.en).length, fr: info.sharings.filter((s) => s.fr).length };

  const chip = (s: GatheringSharingItem, which: 'en' | 'fr') => {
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
  };

  const scripture = info.scripture ?? '';
  const longScripture = scripture.length > LONG_SCRIPTURE;
  const prayer = info.kind === 'PRAYER';
  const shown = info.sharings.filter(inList);
  const list = showAll ? shown : shown.slice(0, SHOWN);
  const showSharings = info.room.sharingsOn;
  const showPrayer = info.room.topicsOn || info.canLead || info.rounds.length > 0;

  return (
    <div className="overflow-hidden rounded-[18px] bg-white text-sm text-slate-900 shadow-[0_4px_14px_rgba(0,0,0,0.25)]" data-testid="gathering-body">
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

      {showSharings && (
        <div className="px-3.5 py-3">
          {info.founderWord && (
            <div className="mb-3 rounded-xl bg-amber-50 p-2.5" data-testid="gathering-founder">
              <p className="mb-1.5 text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.founder_word')}</p>
              <div className="flex items-center gap-2.5">
                <span className="rounded-full ring-2 ring-gold-400">
                  <Avatar name={info.founderWord.name} photoUrl={info.founderWord.photoUrl} size={36} personId={info.founderWord.personId} />
                </span>
                <span className="min-w-0 flex-1 text-[13.5px] font-bold leading-snug text-slate-900">{info.founderWord.name}</span>
              </div>
              <div className="-ml-1 mt-2 flex flex-wrap gap-y-1">{(['en', 'fr'] as const).map((w) => chip(info.founderWord!, w))}</div>
              {info.founderWord.note && <p className="mt-2 whitespace-pre-line text-[14px] leading-relaxed text-slate-800">{info.founderWord.note}</p>}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-slate-500">{t('gathering.sharings', { count: info.sharings.length })}</p>
            {/* The two lists, one tap apart: the member's own language first. */}
            <span className="flex overflow-hidden rounded-full border border-slate-200 text-[12px] font-extrabold" role="tablist" data-testid="gathering-lists">
              {[mine, other].map((l) => (
                <button key={l} type="button" role="tab" aria-selected={listLang === l} className={`px-2.5 py-1 ${listLang === l ? 'bg-brand-700 text-white' : 'bg-white text-slate-600'}`} onClick={() => { setListLang(l); setShowAll(false); }} data-testid={`list-${l}`}>
                  {l === 'en' ? '🇬🇧' : '🇫🇷'} {counts[l]}
                </button>
              ))}
            </span>
          </div>
          {shown.length === 0 ? (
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
                  <span className="flex flex-wrap justify-end gap-y-1">{chip(s, listLang)}</span>
                </li>
              ))}
            </ul>
          )}
          {shown.length > SHOWN && (
            <button type="button" className="w-full pt-2 text-center text-[13px] font-bold text-brand-700" onClick={() => setShowAll((v) => !v)} data-testid="gathering-see-all">
              {showAll ? t('gathering.see_less') : t('gathering.see_all', { count: shown.length })}
            </button>
          )}
        </div>
      )}

      {showPrayer && <PrayerSection info={info} onInfo={onInfo} now={now} />}

      {error && (
        <p role="alert" className="px-3.5 pb-3 text-[12.5px] text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
