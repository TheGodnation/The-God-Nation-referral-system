import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { getAttachmentUrl } from '../../lib/chatMedia';
import { getFile, mediaKey } from '../../lib/offlineStore';
import { AsrError, asrIsOnPhone, type AsrLang } from '../../lib/asr/transcribeOnPhone';
import { jobOf, startJob, watchJobs } from '../../lib/asr/jobs';
import type { ChatAttachment } from './types';

// "Show text" under a private voice message: the phone writes it down itself (TinyASR), in the language spoken, without translation;
// nothing is sent anywhere, and the text stays on this phone. On trial: the National Coordinator only.
export function ShowText({ mediaBase, messageId, a }: { mediaBase: string; messageId: string; a: ChatAttachment }) {
  const { member } = useMemberAuth();
  const { t } = useTranslation();
  const key = `asr-text:${member?.personId}:${a.id}`;
  const job = useSyncExternalStore(watchJobs, () => jobOf(key));
  if (!member?.isCentralAdmin) return null;
  let kept = '';
  let keptLang: AsrLang = 'en';
  try {
    kept = localStorage.getItem(key) ?? '';
    if (localStorage.getItem(`${key}:lang`) === 'fr') keptLang = 'fr';
  } catch {
    /* none */
  }
  const text = job.text ?? kept;
  const { progress, error } = job;
  const show = async (lang: AsrLang) => {
    if (!(await asrIsOnPhone(lang)) && !window.confirm(t('showText.first_time') ?? '')) return;
    await startJob(key, lang, async () => {
      const saved = await getFile(mediaKey(member.personId ?? '', a.id)).catch(() => null);
      if (saved) return saved.blob;
      const res = await fetch(await getAttachmentUrl(mediaBase, messageId, a.id));
      if (!res.ok) throw new AsrError('network');
      return res.blob();
    });
  };
  const pill = 'rounded-full bg-slate-900/5 px-3 py-1.5 text-[13px] font-bold text-brand-800';
  if (text && progress === null) {
    const other: AsrLang = keptLang === 'en' ? 'fr' : 'en';
    return (
      <div className="mb-1 rounded-md bg-slate-900/5 px-2 py-1.5" data-testid="phone-text" onClick={(e) => e.stopPropagation()}>
        <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{text}</p>
        <p className="mt-1 text-[11px] text-slate-400">{t('showText.made_here')}</p>
        <button type="button" onClick={() => void show(other)} className="mt-1 text-[12px] font-bold text-brand-800 underline" data-testid="show-text-other">{t(`showText.again_${other}`)}</button>
        {error && <p role="alert" className="mt-1 text-[12px] text-red-700">{t(`showText.error_${error}`)}</p>}
      </div>
    );
  }
  return (
    <div className="mb-1" onClick={(e) => e.stopPropagation()}>
      {progress === null ? (
        // The person says which language was spoken: a guess by the phone went wrong for French.
        <p className="flex flex-wrap items-center gap-2 text-[13px] font-bold text-slate-600" data-testid="show-text">
          📝 {t('showText.button')}
          <button type="button" onClick={() => void show('en')} className={pill} data-testid="show-text-en">English</button>
          <button type="button" onClick={() => void show('fr')} className={pill} data-testid="show-text-fr">Français</button>
        </p>
      ) : (
        <p className={`inline-block ${pill}`} data-testid="show-text-working">
          {progress === 'start' ? t('common.loading') : progress.step === 'download' ? t('showText.download', { mb: progress.mb, total: progress.total }) : t('showText.listen', { percent: progress.percent })}
        </p>
      )}
      {progress !== null && progress !== 'start' && progress.step === 'download' && <p className="mt-1 text-[12px] text-slate-500" data-testid="show-text-keep">{t('showText.keep_open')}</p>}
      {error && <p role="alert" className="mt-1 text-[12px] text-red-700">{t(`showText.error_${error}`)}</p>}
    </div>
  );
}
