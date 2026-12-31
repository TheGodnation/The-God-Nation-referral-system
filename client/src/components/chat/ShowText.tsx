import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMemberAuth } from '../../lib/MemberAuthContext';
import { getAttachmentUrl } from '../../lib/chatMedia';
import { getFile, mediaKey } from '../../lib/offlineStore';
import { AsrError, asrIsOnPhone, transcribeOnPhone, type AsrProgress } from '../../lib/asr/transcribeOnPhone';
import type { ChatAttachment } from './types';

// "Show text" under a private voice message: the phone writes it down itself (TinyASR), in the language spoken, without translation;
// nothing is sent anywhere, and the text stays on this phone. On trial: the National Coordinator only.
export function ShowText({ mediaBase, messageId, a }: { mediaBase: string; messageId: string; a: ChatAttachment }) {
  const { member } = useMemberAuth();
  const { t } = useTranslation();
  const key = `asr-text:${member?.personId}:${a.id}`;
  const [text, setText] = useState(() => {
    try {
      return localStorage.getItem(key) ?? '';
    } catch {
      return '';
    }
  });
  const [progress, setProgress] = useState<AsrProgress | 'start' | null>(null);
  const [error, setError] = useState('');
  if (!member?.isCentralAdmin) return null;
  const show = async () => {
    if (!(await asrIsOnPhone()) && !window.confirm(t('showText.first_time') ?? '')) return;
    setError('');
    setProgress('start');
    try {
      const saved = await getFile(mediaKey(member.personId ?? '', a.id)).catch(() => null);
      let sound = saved?.blob;
      if (!sound) {
        const res = await fetch(await getAttachmentUrl(mediaBase, messageId, a.id));
        if (!res.ok) throw new AsrError('network');
        sound = await res.blob();
      }
      const made = await transcribeOnPhone(sound, setProgress);
      setText(made.text);
      try {
        localStorage.setItem(key, made.text);
      } catch {
        /* shown anyway */
      }
    } catch (e) {
      setError(t(`showText.error_${e instanceof AsrError ? e.reason : 'network'}`));
    } finally {
      setProgress(null);
    }
  };
  if (text) {
    return (
      <div className="mb-1 rounded-md bg-slate-900/5 px-2 py-1.5" data-testid="phone-text" onClick={(e) => e.stopPropagation()}>
        <p className="whitespace-pre-wrap break-words text-sm text-slate-800">{text}</p>
        <p className="mt-1 text-[11px] text-slate-400">{t('showText.made_here')}</p>
      </div>
    );
  }
  return (
    <div className="mb-1" onClick={(e) => e.stopPropagation()}>
      <button type="button" disabled={progress !== null} onClick={() => void show()} className="rounded-full bg-slate-900/5 px-3 py-1.5 text-[13px] font-bold text-brand-800" data-testid="show-text">
        {progress === null ? `📝 ${t('showText.button')}` : progress === 'start' ? t('common.loading') : t(`showText.${progress.step}`, { percent: progress.percent })}
      </button>
      {error && <p role="alert" className="mt-1 text-[12px] text-red-700">{error}</p>}
    </div>
  );
}
