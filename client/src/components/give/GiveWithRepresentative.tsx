import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

export type GiftKind = 'OFFERING' | 'TITHE' | 'FREE_WILL' | 'CAMPAIGN' | 'SEED_FAITH' | 'THANKSGIVING' | 'FIRST_FRUITS' | 'OTHER';
export const GIFT_KINDS: GiftKind[] = ['FREE_WILL', 'OFFERING', 'TITHE', 'SEED_FAITH', 'THANKSGIVING', 'FIRST_FRUITS', 'OTHER'];

export interface Representative { id: string; name: string; label: string | null; photoUrl: string | null; online: boolean; hasWhatsApp: boolean; whatsappUrl?: string | null }
export interface CampaignLite { id: string; titleEn: string; titleFr: string | null }

// Support, made simple: how to give (the ministry's numbers), then "After giving, write to one of our online representatives.
// They will confirm once they have received it." A visitor taps a representative and WhatsApp opens with a message already
// written; a member taps one and chats in the app. Nothing to fill in.
export function GiveWithRepresentative({ mode, instructions, representatives }: { mode: 'visitor' | 'member'; instructions: string; representatives: Representative[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function chat(r: Representative) {
    setBusy(r.id);
    setError(null);
    try {
      const o = await api.post<{ id: string }>('/api/member/gift-orders', { agentId: r.id });
      navigate(`/member/gift-orders/${o.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('give.failed'));
    } finally {
      setBusy(null);
    }
  }

  const face = (r: Representative) => (
    <>
      <span className="relative h-12 w-12 flex-none overflow-hidden rounded-full bg-slate-200">
        {r.photoUrl ? <img src={r.photoUrl} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center text-lg font-bold text-slate-500">{r.name.charAt(0)}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-brand-900">{r.name}</span>
        {r.label && <span className="block text-xs text-slate-500">{r.label}</span>}
        <span className={`flex items-center gap-1 text-xs font-semibold ${r.online ? 'text-green-700' : 'text-slate-400'}`}>
          <span className={`h-2 w-2 rounded-full ${r.online ? 'bg-green-500' : 'bg-slate-300'}`} aria-hidden />
          {r.online ? t('give.online') : t('give.offline')}
        </span>
      </span>
    </>
  );

  return (
    <div className="space-y-4" data-testid="give-representatives">
      <section className="card space-y-2" data-testid="give-how">
        <h2 className="font-semibold text-brand-900">1. {t('give.how_title')}</h2>
        {instructions ? <p className="whitespace-pre-line text-lg font-semibold text-slate-900">{instructions}</p> : <p className="text-sm text-slate-500">{t('give.no_instructions')}</p>}
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-brand-900">2. {t('give.after_title')}</h2>
        <p className="text-sm text-slate-700" data-testid="give-lead">{t('give.lead')}</p>
        {representatives.length === 0 && <p className="card text-sm text-slate-600">{t('give.no_reps')}</p>}
        <ul className="space-y-2">
          {representatives.map((r) => (
            <li key={r.id}>
              {mode === 'visitor' ? (
                r.whatsappUrl ? (
                  <a href={r.whatsappUrl} target="_blank" rel="noopener noreferrer" className="card flex items-center gap-3 no-underline hover:bg-slate-50" data-testid={`give-rep-${r.id}`}>
                    {face(r)}
                    <span className="rounded-lg bg-[#25D366] px-3 py-1.5 text-sm font-bold text-white">WhatsApp</span>
                  </a>
                ) : null
              ) : (
                <button type="button" onClick={() => void chat(r)} disabled={busy !== null} className="card flex w-full items-center gap-3 text-left hover:bg-slate-50" data-testid={`give-rep-${r.id}`}>
                  {face(r)}
                  <span className="rounded-lg bg-brand-700 px-3 py-1.5 text-sm font-bold text-white">{busy === r.id ? '…' : t('give.write_button')}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      </section>
    </div>
  );
}
