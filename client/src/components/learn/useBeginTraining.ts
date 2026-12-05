import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { useStoreApp } from '../../lib/storeApp';

/**
 * "Begin your training", the same everywhere (Learn page, Academy page, a book's page): a private chat opens with the leadership
 * team and the conditions arrive in it. Nothing opens until the person says "Yes, I agree" there. Safe to tap again: it only brings
 * the person back to the same chat.
 */
export function useBeginTraining(onNoChat?: () => void) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const store = useStoreApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function begin() {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ conversationId: string | null }>('/api/member/training/begin', store ? { approval: true } : {});
      if (r.conversationId) navigate(`/member/chats/private/${r.conversationId}`);
      else onNoChat?.();
    } catch {
      setError(t('learn.begin_failed'));
    } finally {
      setBusy(false);
    }
  }
  return { begin, busy, error };
}
