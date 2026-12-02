import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageShell } from '../components/PageShell';
import { MemberNav } from '../components/member/MemberNav';
import { api, ApiError } from '../lib/api';
import { PhoneInput } from '../components/PhoneInput';
import { GIFT_KINDS, type CampaignLite, type GiftKind } from '../components/give/GiveWithRepresentative';

interface GiftOrder {
  id: string;
  code: string;
  status: 'OPEN' | 'RECEIVED' | 'CANCELLED';
  kind: string;
  amountPlanned: number | null;
  amountReceived: number | null;
  createdAt: string;
  visitor: boolean;
  giver: { name: string; phone: string | null };
  agent: { name: string; photoUrl: string | null; online: boolean };
  youAreAgent: boolean;
  whatsappUrl: string | null;
  messages: { id: string; mine: boolean; senderName: string; body: string; createdAt: string }[];
}

const fcfa = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;

// One gift given through a representative. The member chats with the representative here (or on WhatsApp); the representative
// (or the central admin) sees the giver's WhatsApp and taps "Gift received" with the amount once the money has reached the ministry.
export function MemberGiftOrderPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const [order, setOrder] = useState<GiftOrder | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [kind, setKind] = useState<GiftKind>('FREE_WILL');
  const [campaignId, setCampaignId] = useState('');
  const [campaigns, setCampaigns] = useState<CampaignLite[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get<GiftOrder>(`/api/member/gift-orders/${encodeURIComponent(id)}`)
      .then((o) => {
        setOrder(o);
        setAmount((a) => a || (o.amountPlanned ? String(o.amountPlanned) : ''));
      })
      .catch(() => setFailed(true));
  }, [id]);
  useEffect(() => {
    api.get<{ campaigns: CampaignLite[] }>('/api/member/gift-orders/representatives').then((r) => setCampaigns(r.campaigns ?? [])).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const timer = window.setInterval(() => document.visibilityState === 'visible' && load(), 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function run(fn: () => Promise<GiftOrder>) {
    setBusy(true);
    setError(null);
    try {
      setOrder(await fn());
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('give.failed'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim()) return;
    if (await run(() => api.post<GiftOrder>(`/api/member/gift-orders/${id}/messages`, { body: text.trim() }))) setText('');
  }

  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        <Link to={order?.youAreAgent ? '/member/gift-desk' : '/member/give'} className="text-sm font-medium text-brand-700 underline">← {order?.youAreAgent ? t('give.desk_title') : t('giving.title')}</Link>
        {failed && <p className="card text-sm text-red-700">{t('give.load_failed')}</p>}
        {!order && !failed && <p className="py-6 text-center text-sm text-slate-400">{t('common.loading')}</p>}
        {order && (
          <>
            <header className="card space-y-1" data-testid="gift-order-head">
              <p className="text-xs font-bold uppercase tracking-widest text-gold-600">{t('give.support')}</p>
              <h1 className="text-xl font-bold text-brand-900">
                {order.youAreAgent ? t('give.from', { name: order.giver.name }) : t('give.with', { name: order.agent.name })}
              </h1>
              {order.youAreAgent && order.giver.phone && <p className="text-sm text-slate-700">WhatsApp: {order.giver.phone}</p>}
              {order.status === 'RECEIVED' && (
                <p className="rounded-lg bg-green-50 px-3 py-2 font-semibold text-green-800" data-testid="gift-received">
                  ✅ {t('give.received_line', { amount: fcfa(order.amountReceived ?? 0) })}
                </p>
              )}
              {order.status === 'CANCELLED' && <p className="text-sm text-slate-500">{t('give.status_cancelled')}</p>}
            </header>

            {order.whatsappUrl && order.status === 'OPEN' && (
              <a href={order.whatsappUrl} target="_blank" rel="noopener noreferrer" className="block rounded-xl bg-[#25D366] px-4 py-3 text-center font-bold text-white no-underline" data-testid="gift-whatsapp">
                {order.youAreAgent ? t('give.whatsapp_giver', { name: order.giver.name }) : t('give.open_whatsapp', { name: order.agent.name })}
              </a>
            )}

            <section className="card space-y-2" data-testid="gift-chat">
              <h2 className="font-semibold text-brand-900">{t('give.chat_title')}</h2>
              {order.messages.length === 0 && <p className="text-sm text-slate-500">{order.youAreAgent ? (order.visitor ? t('give.chat_visitor') : t('give.chat_empty_agent')) : t('give.chat_empty_member')}</p>}
              <ul className="space-y-2">
                {order.messages.map((m) => (
                  <li key={m.id} className={`max-w-[85%] rounded-xl px-3 py-2 text-sm ${m.mine ? 'ml-auto bg-brand-700 text-white' : 'bg-slate-100 text-slate-800'}`}>
                    {!m.mine && <span className="block text-xs font-semibold">{m.senderName}</span>}
                    <span className="whitespace-pre-line">{m.body}</span>
                  </li>
                ))}
              </ul>
              {order.status === 'OPEN' && !(order.youAreAgent && order.visitor) && (
                <form onSubmit={send} className="flex gap-2">
                  <input className="input flex-1" value={text} onChange={(e) => setText(e.target.value)} placeholder={t('give.write')} maxLength={2000} data-testid="gift-message" />
                  <button className="btn-primary" disabled={busy || !text.trim()}>{t('give.send')}</button>
                </form>
              )}
            </section>

            {order.youAreAgent && order.status === 'OPEN' && (
              <section className="card space-y-3" data-testid="gift-confirm">
                <h2 className="font-semibold text-brand-900">{t('give.confirm_title')}</h2>
                <p className="text-sm text-slate-600">{t('give.confirm_hint')}</p>
                <div>
                  <label className="label" htmlFor="gift-kind">{t('giving.what_for')}</label>
                  <select id="gift-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as GiftKind)}>
                    {GIFT_KINDS.map((k) => (
                      <option key={k} value={k}>{t(`giving.kind_${k.toLowerCase()}`)}</option>
                    ))}
                    {campaigns.length > 0 && <option value="CAMPAIGN">{t('giving.kind_campaign')}</option>}
                  </select>
                  {kind === 'CAMPAIGN' && (
                    <select className="input mt-2" aria-label={t('giving.which_campaign')} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                      <option value="">{t('giving.choose')}</option>
                      {campaigns.map((c) => (
                        <option key={c.id} value={c.id}>{i18n.language.startsWith('fr') ? c.titleFr || c.titleEn : c.titleEn}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div>
                  <label className="label" htmlFor="gift-amount">{t('give.amount_received')}</label>
                  <input id="gift-amount" className="input" type="number" inputMode="numeric" min={100} value={amount} onChange={(e) => setAmount(e.target.value)} />
                </div>
                <div>
                  <label className="label" htmlFor="gift-reference">{t('give.reference_optional')}</label>
                  <input id="gift-reference" className="input" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
                </div>
                <button
                  type="button"
                  className="btn-primary w-full"
                  disabled={busy || !amount || (kind === 'CAMPAIGN' && !campaignId)}
                  onClick={() =>
                    void run(() =>
                      api.post<GiftOrder>(`/api/member/gift-orders/${id}/received`, {
                        amount: Number(amount),
                        kind,
                        ...(kind === 'CAMPAIGN' ? { campaignId } : {}),
                        ...(reference.trim() ? { reference: reference.trim() } : {}),
                      }),
                    )
                  }
                  data-testid="gift-received-button"
                >
                  ✅ {t('give.received_button')}
                </button>
                <button type="button" className="w-full text-sm text-slate-500 underline" disabled={busy} onClick={() => window.confirm(t('give.cancel_confirm')) && void run(() => api.post<GiftOrder>(`/api/member/gift-orders/${id}/cancel`, {}))}>
                  {t('give.cancel')}
                </button>
              </section>
            )}
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          </>
        )}
        <MemberNav />
      </section>
    </PageShell>
  );
}

interface DeskRow { id: string; code: string; status: 'OPEN' | 'RECEIVED' | 'CANCELLED'; giverName: string; visitor: boolean; agentName: string; amountPlanned: number | null; amountReceived: number | null; createdAt: string; decidedAt: string | null }

// The representative's gifts (the central admin sees every representative's): the ones waiting, then the latest closed ones.
export function MemberGiftDeskPage() {
  const { t, i18n } = useTranslation();
  const [desk, setDesk] = useState<{ isDesk: boolean; allRepresentatives?: boolean; canRecord?: boolean; open: DeskRow[]; recent: DeskRow[] } | null>(null);
  const load = () => api.get<NonNullable<typeof desk>>('/api/member/gift-orders/desk').then(setDesk).catch(() => setDesk({ isDesk: false, open: [], recent: [] }));
  useEffect(() => {
    void load();
  }, []);
  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const row = (o: DeskRow) => (
    <li key={o.id}>
      <Link to={`/member/gift-orders/${o.id}`} className="card flex items-center justify-between gap-2 no-underline hover:bg-slate-50" data-testid={`gift-desk-${o.code}`}>
        <span className="min-w-0">
          <span className="block font-semibold text-brand-900">{o.giverName}{o.visitor ? ` (${t('give.visitor')})` : ''}</span>
          <span className="block text-xs text-slate-500">{when(o.createdAt)}{desk?.allRepresentatives ? ` · ${o.agentName}` : ''}</span>
        </span>
        <span className="text-right text-sm">
          {o.status === 'RECEIVED' ? <span className="font-semibold text-green-700">{fcfa(o.amountReceived ?? 0)}</span> : o.status === 'CANCELLED' ? <span className="text-slate-400">{t('give.status_cancelled')}</span> : o.amountPlanned ? fcfa(o.amountPlanned) : ''}
        </span>
      </Link>
    </li>
  );
  return (
    <PageShell minimal>
      <section className="mx-auto max-w-2xl space-y-4 px-4 py-6">
        <h1 className="text-2xl font-bold text-brand-900">🎁 {t('give.desk_title')}</h1>
        {!desk && <p className="py-6 text-center text-sm text-slate-400">{t('common.loading')}</p>}
        {desk && !desk.isDesk && <p className="card text-sm text-slate-600">{t('give.desk_none')}</p>}
        {desk?.isDesk && (
          <>
            {desk.canRecord && <RecordSupport onDone={() => void load()} />}
            <h2 className="font-semibold text-slate-800">{t('give.desk_waiting', { count: desk.open.length })}</h2>
            {desk.open.length === 0 && <p className="text-sm text-slate-500">{t('give.desk_nothing')}</p>}
            <ul className="space-y-2" data-testid="gift-desk-open">{desk.open.map(row)}</ul>
            {desk.recent.length > 0 && (
              <>
                <h2 className="pt-2 font-semibold text-slate-800">{t('give.desk_recent')}</h2>
                <ul className="space-y-2">{desk.recent.map(row)}</ul>
              </>
            )}
          </>
        )}
        <MemberNav />
      </section>
    </PageShell>
  );
}

// "Record support from WhatsApp": a visitor told the representative on WhatsApp that they gave; once it has been received, the
// representative records it here (name, number, amount, what for). It counts at once in the giving totals.
function RecordSupport({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<GiftKind>('FREE_WILL');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNote(null);
    try {
      await api.post('/api/member/gift-orders/record', { name: name.trim(), ...(phone ? { phone } : {}), amount: Number(amount), kind, ...(reference.trim() ? { reference: reference.trim() } : {}) });
      setNote({ ok: true, text: t('give.record_done') });
      setName('');
      setAmount('');
      setReference('');
      onDone();
    } catch (err) {
      setNote({ ok: false, text: err instanceof ApiError ? err.message : t('give.failed') });
    } finally {
      setBusy(false);
    }
  }
  if (!open)
    return (
      <button type="button" className="btn-primary w-full" onClick={() => setOpen(true)} data-testid="record-support-open">
        ＋ {t('give.record_title')}
      </button>
    );
  return (
    <form onSubmit={save} className="card space-y-3" data-testid="record-support">
      <h2 className="font-semibold text-brand-900">{t('give.record_title')}</h2>
      <p className="text-sm text-slate-600">{t('give.record_hint')}</p>
      <div>
        <label className="label" htmlFor="rec-name">{t('give.record_name')}</label>
        <input id="rec-name" className="input" required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor="rec-phone">{t('give.record_phone')}</label>
        <PhoneInput id="rec-phone" onChange={setPhone} />
      </div>
      <div>
        <label className="label" htmlFor="rec-amount">{t('give.amount_received')}</label>
        <input id="rec-amount" className="input" type="number" inputMode="numeric" min={100} required value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div>
        <label className="label" htmlFor="rec-kind">{t('giving.what_for')}</label>
        <select id="rec-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as GiftKind)}>
          {GIFT_KINDS.map((k) => (
            <option key={k} value={k}>{t(`giving.kind_${k.toLowerCase()}`)}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="rec-ref">{t('give.reference_optional')}</label>
        <input id="rec-ref" className="input" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>
      {note && <p role={note.ok ? 'status' : 'alert'} className={`rounded-lg px-3 py-2 text-sm ${note.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{note.text}</p>}
      <button className="btn-primary w-full" disabled={busy || !name.trim() || !amount} data-testid="record-support-save">✅ {t('give.received_button')}</button>
    </form>
  );
}

// For representatives (and the central admin): the way into the gift desk, with how many gifts are waiting.
export function GiftDeskCard() {
  const { t } = useTranslation();
  const [state, setState] = useState<{ isDesk: boolean; open: unknown[] } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => api.get<{ isDesk: boolean; open: unknown[] }>('/api/member/gift-orders/desk').then((r) => alive && setState(r)).catch(() => {});
    void load();
    const timer = window.setInterval(() => document.visibilityState !== 'hidden' && void load(), 60000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  // Only when someone is waiting, as one thin line, so it never pushes the chats down. The desk itself is on the Me page.
  if (!state?.isDesk || state.open.length === 0) return null;
  const waiting = state.open.length;
  return (
    <Link to="/member/gift-desk" className="mb-3 flex items-center gap-2 rounded-lg border border-gold-400 bg-amber-50 px-3 py-1.5 text-sm no-underline" data-testid="gift-desk-card">
      <span aria-hidden>🎁</span>
      <span className="min-w-0 flex-1 truncate font-medium text-brand-900">{t('give.desk_strip', { count: waiting })}</span>
      <span aria-hidden className="text-brand-700">›</span>
    </Link>
  );
}

// On the Me page, for representatives and the central admin: the way into the Support desk at any time (to record support
// received on WhatsApp, and to see recent ones), with how many members are waiting.
export function GiftDeskMeLink() {
  const { t } = useTranslation();
  const [state, setState] = useState<{ isDesk: boolean; open: unknown[] } | null>(null);
  useEffect(() => {
    api.get<{ isDesk: boolean; open: unknown[] }>('/api/member/gift-orders/desk').then(setState).catch(() => {});
  }, []);
  if (!state?.isDesk) return null;
  const waiting = state.open.length;
  return (
    <section className="card" data-testid="gift-desk-me">
      <h2 className="mb-2 font-semibold text-brand-900">🎁 {t('give.desk_title')}</h2>
      <Link to="/member/gift-desk" className="text-sm font-medium text-brand-700 underline">
        {waiting > 0 ? t('give.desk_card_waiting', { count: waiting }) : t('give.desk_me_link')}
      </Link>
    </section>
  );
}

