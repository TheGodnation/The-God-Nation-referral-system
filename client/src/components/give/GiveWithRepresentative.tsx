import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { PhoneInput } from '../PhoneInput';

export type GiftKind = 'OFFERING' | 'TITHE' | 'FREE_WILL' | 'CAMPAIGN' | 'SEED_FAITH' | 'THANKSGIVING' | 'FIRST_FRUITS' | 'OTHER';
export const GIFT_KINDS: GiftKind[] = ['FREE_WILL', 'OFFERING', 'TITHE', 'SEED_FAITH', 'THANKSGIVING', 'FIRST_FRUITS', 'OTHER'];

export interface Representative { id: string; name: string; label: string | null; photoUrl: string | null; online: boolean; hasWhatsApp: boolean }
export interface CampaignLite { id: string; titleEn: string; titleFr: string | null }

const VISITOR_KEY = 'godnation:myGifts';

/** The visitor's own gifts (their keys), kept only in this browser so the page can say what became of them. */
export function rememberedGiftTokens(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(VISITOR_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 5) : [];
  } catch {
    return [];
  }
}
function rememberGiftToken(token: string) {
  try {
    localStorage.setItem(VISITOR_KEY, JSON.stringify([token, ...rememberedGiftTokens().filter((x) => x !== token)].slice(0, 5)));
  } catch {
    /* not remembered: the gift still goes ahead */
  }
}

// "Choose one of our online representatives": the representatives (online ones first), what the gift is for, and, for a visitor,
// a name and a WhatsApp number. A visitor then opens WhatsApp with the representative (a message with the gift number is ready);
// a member goes to the gift's page, with a chat in the app and WhatsApp.
export function GiveWithRepresentative({ mode, representatives, campaigns }: { mode: 'visitor' | 'member'; representatives: Representative[]; campaigns: CampaignLite[] }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const isFr = i18n.language.startsWith('fr');
  const [chosen, setChosen] = useState<Representative | null>(null);
  const [kind, setKind] = useState<GiftKind>('FREE_WILL');
  const [campaignId, setCampaignId] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [amount, setAmount] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<{ code: string; agentName: string; whatsappUrl: string | null } | null>(null);

  useEffect(() => {
    setError(null);
  }, [chosen]);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!chosen) return;
    setBusy(true);
    setError(null);
    const body = {
      agentId: chosen.id,
      kind,
      ...(kind === 'CAMPAIGN' ? { campaignId, anonymous } : {}),
      ...(amount.trim() ? { amount: Number(amount) } : {}),
    };
    try {
      if (mode === 'member') {
        const r = await api.post<{ id: string }>('/api/member/gift-orders', body);
        navigate(`/member/gift-orders/${r.id}`);
        return;
      }
      const r = await api.post<{ code: string; token: string; agentName: string; whatsappUrl: string | null }>('/api/give/orders', {
        ...body,
        name: name.trim(),
        phone,
        language: isFr ? 'fr' : 'en',
        website,
      });
      if (r.token) rememberGiftToken(r.token);
      setStarted({ code: r.code, agentName: r.agentName, whatsappUrl: r.whatsappUrl });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('give.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (started) {
    return (
      <section className="card space-y-3 border-2 border-green-300 text-center" data-testid="give-started">
        <p className="text-3xl" aria-hidden>🙏</p>
        <h2 className="text-xl font-bold text-brand-900">{t('give.started_title')}</h2>
        <p className="text-slate-700">{t('give.started_text', { name: started.agentName })}</p>
        <p className="text-sm text-slate-600">
          {t('give.your_number')} <strong className="text-lg text-brand-900" data-testid="give-code">{started.code}</strong>
        </p>
        {started.whatsappUrl ? (
          <a href={started.whatsappUrl} target="_blank" rel="noopener noreferrer" className="inline-block rounded-xl bg-[#25D366] px-6 py-3 text-lg font-bold text-white no-underline shadow" data-testid="give-whatsapp">
            {t('give.open_whatsapp', { name: started.agentName })}
          </a>
        ) : (
          <p className="text-sm text-slate-600">{t('give.rep_will_write')}</p>
        )}
        <p className="text-xs text-slate-500">{t('give.started_note')}</p>
      </section>
    );
  }

  return (
    <div className="space-y-3" data-testid="give-representatives">
      {representatives.length === 0 && <p className="card text-sm text-slate-600">{t('give.no_reps')}</p>}
      <ul className="space-y-2">
        {representatives.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => setChosen(r)}
              className={`card flex w-full items-center gap-3 text-left ${chosen?.id === r.id ? 'border-2 border-brand-600 bg-brand-50' : 'hover:bg-slate-50'}`}
              data-testid={`give-rep-${r.id}`}
            >
              <span className="relative h-12 w-12 flex-none overflow-hidden rounded-full bg-slate-200">
                {r.photoUrl ? <img src={r.photoUrl} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full items-center justify-center text-lg font-bold text-slate-500">{r.name.charAt(0)}</span>}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-brand-900">{r.name}</span>
                {r.label && <span className="block text-xs text-slate-500">{r.label}</span>}
              </span>
              <span className={`flex items-center gap-1 text-xs font-semibold ${r.online ? 'text-green-700' : 'text-slate-400'}`}>
                <span className={`h-2.5 w-2.5 rounded-full ${r.online ? 'bg-green-500' : 'bg-slate-300'}`} aria-hidden />
                {r.online ? t('give.online') : t('give.offline')}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {chosen && (
        <form onSubmit={start} className="card space-y-3" data-testid="give-form">
          <p className="font-semibold text-brand-900">{t('give.with', { name: chosen.name })}</p>
          <div>
            <label className="label" htmlFor="give-kind">{t('giving.what_for')}</label>
            <select id="give-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as GiftKind)}>
              {GIFT_KINDS.map((k) => (
                <option key={k} value={k}>{t(`giving.kind_${k.toLowerCase()}`)}</option>
              ))}
              {campaigns.length > 0 && <option value="CAMPAIGN">{t('giving.kind_campaign')}</option>}
            </select>
          </div>
          {kind === 'CAMPAIGN' && (
            <div>
              <label className="label" htmlFor="give-campaign">{t('giving.which_campaign')}</label>
              <select id="give-campaign" className="input" required value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                <option value="">{t('giving.choose')}</option>
                {campaigns.map((c) => (
                  <option key={c.id} value={c.id}>{isFr ? c.titleFr || c.titleEn : c.titleEn}</option>
                ))}
              </select>
              <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
                {t('giving.anonymous')}
              </label>
            </div>
          )}
          <div>
            <label className="label" htmlFor="give-amount">{t('give.amount_optional')}</label>
            <input id="give-amount" className="input" type="number" inputMode="numeric" min={100} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          {mode === 'visitor' && (
            <>
              <div>
                <label className="label" htmlFor="give-name">{t('give.your_name')}</label>
                <input id="give-name" className="input" required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div>
                <label className="label" htmlFor="give-phone">{t('give.your_whatsapp')}</label>
                <PhoneInput id="give-phone" required onChange={setPhone} />
              </div>
              {/* Never seen by people: a bot that fills it in is ignored. */}
              <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </>
          )}
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button className="btn-primary w-full" disabled={busy || (kind === 'CAMPAIGN' && !campaignId) || (mode === 'visitor' && (!name.trim() || !phone))} data-testid="give-start">
            {busy ? t('give.starting') : mode === 'visitor' ? t('give.continue_whatsapp') : t('give.continue_member')}
          </button>
        </form>
      )}
    </div>
  );
}
