import { useState } from 'react';
import { useTranslation } from 'react-i18next';

// Translation under a voice in the Meditation and Prayer Room (the founder, 12 December 2026), kept short so the room never grows
// long: one line with a "translated" badge; while the voice plays, two or three lines that move along with it, like subtitles; the
// whole text (and the original words) only when someone taps for it.

export interface VoiceTranslation {
  spoken: 'en' | 'fr';
  original: string;
  translated: string;
  pending: boolean;
}

/** The words around this point of the voice: a little already said (dim), what is being said (gold), a little to come. */
export function subtitleWindow(text: string, progress: number): { before: string; now: string; after: string } {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return { before: '', now: '', after: '' };
  const at = Math.min(words.length - 1, Math.max(0, Math.floor(progress * words.length)));
  const from = Math.max(0, at - 8);
  const nowEnd = Math.min(words.length, at + 6);
  const to = Math.min(words.length, nowEnd + 8);
  return { before: (from > 0 ? '…' : '') + words.slice(from, at).join(' '), now: words.slice(at, nowEnd).join(' '), after: words.slice(nowEnd, to).join(' ') + (to < words.length ? '…' : '') };
}

export function RoomTranslation({ translation, follow, progress, testId, dark = false }: { translation?: VoiceTranslation | null; follow: 'en' | 'fr'; progress: number | null; testId: string; dark?: boolean }) {
  const { t } = useTranslation();
  const [full, setFull] = useState(false);
  const [tab, setTab] = useState<'translated' | 'original'>('translated');
  if (!translation || translation.spoken === follow) return null;
  const flag = follow === 'fr' ? '🇫🇷' : '🇬🇧';
  const lng = { lng: follow };
  const muted = dark ? 'text-indigo-200' : 'text-slate-500';
  if (translation.pending) {
    return (
      <p className={`mt-1 pl-[44px] text-[12px] ${muted}`} data-testid={`${testId}-pending`}>
        ⏳ {t('roomTr.translating', lng)}
      </p>
    );
  }
  const sub = progress !== null ? subtitleWindow(translation.translated, progress) : null;
  return (
    <div className="mt-1.5 pl-[44px]" data-testid={testId}>
      {sub ? (
        <div className="rounded-xl bg-brand-950/90 px-3 py-2 text-[14px] leading-snug text-white" data-testid={`${testId}-subtitles`}>
          <span className="mb-0.5 flex justify-between text-[10.5px] font-black tracking-wide text-gold-400">
            <span>
              {flag} {t('roomTr.subtitles', lng)}
            </span>
            <button type="button" onClick={() => setFull(true)} className="font-black text-gold-400">
              {t('roomTr.full_text', lng)} ›
            </button>
          </span>
          <span className="text-indigo-300">{sub.before} </span>
          <span className="font-bold text-gold-400">{sub.now}</span>
          <span> {sub.after}</span>
        </div>
      ) : (
        <button type="button" onClick={() => setFull(true)} className="flex w-full items-center gap-1.5 text-left" data-testid={`${testId}-line`}>
          <span className="shrink-0 rounded bg-gold-400/25 px-1.5 text-[10px] font-black text-amber-800">
            {flag} {t('roomTr.badge', lng)}
          </span>
          <span className={`min-w-0 flex-1 truncate text-[12.5px] ${dark ? 'text-indigo-100' : 'text-slate-700'}`}>{translation.translated}</span>
          <span className="shrink-0 text-[12px] font-bold text-brand-700">›</span>
        </button>
      )}
      {full && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center" role="dialog" aria-modal="true" data-testid={`${testId}-sheet`}>
          <button type="button" aria-label={t('roomTr.close', lng) ?? ''} className="absolute inset-0 bg-black/50" onClick={() => setFull(false)} />
          <div className="relative max-h-[80vh] w-full max-w-md overflow-y-auto rounded-t-[22px] bg-white px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4 text-slate-900">
            <div className="flex gap-2">
              {(['translated', 'original'] as const).map((k) => (
                <button key={k} type="button" onClick={() => setTab(k)} aria-pressed={tab === k} className={`rounded-full px-3 py-1.5 text-[12.5px] font-extrabold ${tab === k ? 'bg-brand-900 text-white' : 'bg-brand-50 text-brand-700'}`}>
                  {k === 'translated' ? `${flag} ${t('roomTr.translation', lng)}` : `${translation.spoken === 'fr' ? '🇫🇷' : '🇬🇧'} ${t('roomTr.original', lng)}`}
                </button>
              ))}
            </div>
            <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed" data-testid={`${testId}-full`}>
              {tab === 'translated' ? translation.translated : translation.original}
            </p>
            <p className="mt-2 text-[11.5px] text-slate-500">{t('roomTr.note', lng)}</p>
            <button type="button" onClick={() => setFull(false)} className="mt-3 w-full rounded-2xl bg-gold-400 py-3 text-[16px] font-black text-brand-950">
              {t('roomTr.close', lng)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
