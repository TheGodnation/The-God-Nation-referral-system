import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { useChatsUnread } from '../../lib/useChatsUnread';
import { markAllChatsRead } from '../../lib/markAllRead';

// "Mark all as read" on the Chats page, shown only while something is unread. One tap opens a short question (so a slip of the
// finger never clears everything), then every assembly chat and private chat is read up to now. Nothing is deleted.
export function MarkAllReadButton({ className = 'mb-3' }: { className?: string }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const unread = useChatsUnread(pathname);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (unread <= 0) return null;

  async function confirm() {
    setBusy(true);
    setFailed(false);
    try {
      await markAllChatsRead();
      setAsking(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (!asking) {
    return (
      <div className={`${className} flex justify-end`}>
        <button type="button" className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-brand-800 ring-1 ring-brand-200" onClick={() => setAsking(true)} data-testid="mark-all-read">
          ✓ {t('markAllRead.button')}
        </button>
      </div>
    );
  }
  return (
    <div className={`${className} rounded-xl bg-white p-3 text-sm ring-1 ring-brand-200`} role="alertdialog" aria-label={t('markAllRead.ask') ?? ''} data-testid="mark-all-read-ask">
      <p className="font-semibold text-brand-900">{t('markAllRead.ask')}</p>
      <p className="mt-0.5 text-xs text-slate-600">{t('markAllRead.hint')}</p>
      {failed && <p className="mt-1 text-xs text-red-700" role="alert">{t('markAllRead.failed')}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" disabled={busy} className="btn-primary px-3 py-1.5 text-sm disabled:opacity-60" onClick={() => void confirm()} data-testid="mark-all-read-yes">
          {t('markAllRead.yes')}
        </button>
        <button type="button" disabled={busy} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-slate-600" onClick={() => setAsking(false)} data-testid="mark-all-read-no">
          {t('markAllRead.no')}
        </button>
      </div>
    </div>
  );
}
