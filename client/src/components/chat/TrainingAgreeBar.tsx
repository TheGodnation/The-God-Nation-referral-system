import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useStoreApp } from '../../lib/storeApp';

// Shown above the message box in the chat with the founder while the person has been sent the Leadership Academy conditions and has
// not answered yet: one big "Yes, I agree" (the first book opens at once) and "I have a question" (which only moves the cursor to the
// message box). Nothing shows for anyone else, or in any other chat.
export function TrainingAgreeBar({ conversationId, onAgreed, onQuestion }: { conversationId: string; onAgreed: () => void; onQuestion: () => void }) {
  const { t } = useTranslation();
  const store = useStoreApp();
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get<{ pending: boolean; conversationId: string | null }>('/api/member/training/agreement')
      .then((r) => alive && setPending(r.pending && r.conversationId === conversationId))
      .catch(() => alive && setPending(false));
    return () => {
      alive = false;
    };
  }, [conversationId]);

  if (!pending) return null;

  async function agree() {
    setBusy(true);
    setError(false);
    try {
      await api.post('/api/member/training/agree', store ? { approval: true } : {});
      setPending(false);
      onAgreed();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-t border-slate-200 bg-white px-3 pb-2 pt-2" data-testid="training-agree-bar">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void agree()}
          disabled={busy}
          className="min-h-0 rounded-full bg-gradient-to-b from-emerald-500 to-emerald-700 px-4 py-2.5 text-[15px] font-extrabold text-white shadow disabled:opacity-60"
          data-testid="training-agree"
        >
          {t('trainingAgree.yes')}
        </button>
        <button type="button" onClick={onQuestion} className="min-h-0 rounded-full border-2 border-brand-200 bg-white px-4 py-2.5 text-[15px] font-bold text-brand-900" data-testid="training-question">
          {t('trainingAgree.question')}
        </button>
      </div>
      <p className="mt-1.5 text-center text-xs text-slate-500">{t(store ? 'trainingAgree.hint_store' : 'trainingAgree.hint')}</p>
      {error && <p role="alert" className="mt-1 text-center text-xs text-red-700">{t('trainingAgree.failed')}</p>}
    </div>
  );
}
