import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PrayerSection } from './PrayerSection';
import { RoomQueue, type ReactionAim, type ReactionTarget } from './RoomQueue';
import type { GatheringInfo, ReactionKind } from './GatheringCard';

// What is inside the Meditation and Prayer Room, under the steps: the scripture, the leader's directions and questions, everyone's
// voice sharings (English and French, never translated) and the prayer part (topics and praying together).

const LONG_SCRIPTURE = 320;

export function GatheringBody({ info, onInfo, now, canRemoveAll, onRecord, onReact, onAim }: { info: GatheringInfo; onInfo: (next: GatheringInfo) => void; now: number; canRemoveAll: boolean; onRecord: (mode: 'light' | 'correction', target: { id: string; name: string }) => void; onReact: (kind: ReactionKind, target: ReactionTarget) => void; onAim?: (aim: ReactionAim | null) => void }) {
  const { t } = useTranslation();
  const [fullScripture, setFullScripture] = useState(false);

  const scripture = info.scripture ?? '';
  const longScripture = scripture.length > LONG_SCRIPTURE;
  const prayer = info.kind === 'PRAYER';
  const showSharings = info.room.sharingsOn;
  const showPrayer = info.room.topicsOn || info.canLead || info.rounds.length > 0 || (Boolean(info.room.ordered) && (info.room.step === 'TOPICS' || info.room.step === 'PRAYER'));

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

      {showSharings && <RoomQueue info={info} onInfo={onInfo} now={now} canRemoveAll={canRemoveAll} onRecord={onRecord} onReact={onReact} onAim={onAim} />}

      {showPrayer && <PrayerSection info={info} onInfo={onInfo} now={now} />}

    </div>
  );
}
