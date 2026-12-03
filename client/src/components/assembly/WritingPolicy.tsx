import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

export type WritablePolicy = 'EVERYONE' | 'VOICE_ONLY' | 'ADMIN_ONLY';

// "Who can write" in a group (the central admin's emergency switch, 3 December 2026), on the group info page so that it
// never covers the chat: everyone, voice notes only, or only the central admin (members can still react).
export function WritingPolicy({ communityId, policy, onChanged }: { communityId: string; policy: string; onChanged: (p: WritablePolicy) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  async function change(p: WritablePolicy) {
    setBusy(true);
    try {
      await api.put(`/api/communities/${communityId}/conversation/posting-policy`, { policy: p });
      onChanged(p);
    } catch (e) {
      window.alert(e instanceof ApiError ? e.message : t('groupChat.writing_failed'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="bg-white px-4 py-4 shadow-sm sm:rounded-xl" data-testid="writing-controls">
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-brand-700">✍️ {t('groupChat.who_writes')}</h3>
      <div className="flex flex-wrap gap-2">
        {(['EVERYONE', 'VOICE_ONLY', 'ADMIN_ONLY'] as const).map((p) => (
          <button
            key={p}
            type="button"
            disabled={busy}
            aria-pressed={policy === p}
            onClick={() => void change(p)}
            className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${policy === p ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-300 text-slate-700'}`}
            data-testid={`policy-${p}`}
          >
            {t(`groupChat.policy_${p}`)}
          </button>
        ))}
      </div>
    </section>
  );
}
