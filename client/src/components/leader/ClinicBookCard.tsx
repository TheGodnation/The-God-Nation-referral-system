import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

interface Status {
  book: { id: string; titleEn: string; titleFr: string | null } | null;
  // Leader view
  people?: number;
  // Central view
  members?: number;
  sent: number;
  waiting: number;
  /** Central view: whether the book goes out by itself. */
  autoSend?: boolean;
}

// The monthly Dominion Clinic book: how many have it, and one tap to send it to
// the rest as a private message. A leader sends to their own people; the
// central admin to everyone. Anyone it has not reached by then gets it
// automatically two days after it opens.
export function ClinicBookCard({ statusUrl, sendUrl, mode }: { statusUrl: string; sendUrl: string; mode: 'leader' | 'central' }) {
  const { t, i18n } = useTranslation();
  const isFr = i18n.language.startsWith('fr');
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  function load() {
    api.get<Status>(statusUrl).then(setStatus).catch(() => {});
  }
  useEffect(load, [statusUrl]);

  async function send() {
    setBusy(true);
    setMessage(null);
    try {
      const r = await api.post<{ sent: number }>(sendUrl, {});
      setMessage({ kind: 'ok', text: r.sent === 0 ? t('clinic.send_nobody') : t(mode === 'leader' ? 'clinic.send_done' : 'clinic.admin_done', { count: r.sent }) });
      load();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof ApiError ? err.message : t('clinic.send_failed') });
    } finally {
      setBusy(false);
    }
  }

  if (!status || !status.book) return null;
  const title = isFr ? status.book.titleFr || status.book.titleEn : status.book.titleEn;
  const total = mode === 'leader' ? status.people ?? 0 : status.members ?? 0;
  if (mode === 'leader' && total === 0) return null;

  return (
    <section className="card space-y-2" data-testid="clinic-book-card">
      <h2 className="font-semibold text-brand-900">{t('clinic.leader_title')}</h2>
      <p className="text-sm text-slate-700">
        {mode === 'leader'
          ? t('clinic.leader_help', { title, sent: status.sent, people: total })
          : t('clinic.admin_help', { title, sent: status.sent, members: total })}
      </p>
      {status.waiting > 0 && (
        <button type="button" className="btn-primary" disabled={busy} onClick={send}>
          {mode === 'leader' ? t('clinic.send_button', { count: status.waiting }) : t('clinic.admin_send_all', { count: status.waiting })}
        </button>
      )}
      {mode === 'central' && <ChooseRecipients base={sendUrl.replace(/\/send-all$/, '')} onSent={load} autoSend={Boolean(status.autoSend)} />}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${message.kind === 'error' ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}

// The central admin chooses who gets the book: one assembly, or members found by name and ticked. Each gets it as a private
// message (one tap opens it). Automatic sending stays off until they switch it on.
function ChooseRecipients({ base, onSent, autoSend }: { base: string; onSent: () => void; autoSend: boolean }) {
  const { t } = useTranslation();
  const [how, setHow] = useState<'assembly' | 'people' | null>(null);
  const [groups, setGroups] = useState<{ id: string; name: string; members: number; sent: number }[]>([]);
  const [groupId, setGroupId] = useState('');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ id: string; name: string; hasBook: boolean }[]>([]);
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(autoSend);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => setAuto(autoSend), [autoSend]);
  useEffect(() => {
    if (how === 'assembly' && groups.length === 0) api.get<{ items: typeof groups }>(`${base}/communities`).then((r) => setGroups(r.items)).catch(() => {});
  }, [how, base, groups.length]);
  useEffect(() => {
    if (how !== 'people' || search.trim().length < 2) {
      setFound([]);
      return;
    }
    const timer = window.setTimeout(() => {
      api.get<{ items: typeof found }>(`${base}/people?search=${encodeURIComponent(search.trim())}`).then((r) => setFound(r.items)).catch(() => {});
    }, 300);
    return () => window.clearTimeout(timer);
  }, [how, search, base]);

  function toggle(p: { id: string; name: string }) {
    setPicked((m) => {
      const next = new Map(m);
      if (next.has(p.id)) next.delete(p.id);
      else next.set(p.id, p.name);
      return next;
    });
  }

  async function send() {
    setBusy(true);
    setMessage(null);
    try {
      const body = how === 'assembly' ? { communityId: groupId } : { personIds: [...picked.keys()] };
      const r = await api.post<{ sent: number; alreadyHad: number }>(`${base}/send`, body);
      setMessage({ kind: 'ok', text: r.sent === 0 ? t('clinic.send_nobody') : t('clinic.admin_done', { count: r.sent }) });
      setPicked(new Map());
      setGroups([]);
      onSent();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof ApiError ? err.message : t('clinic.send_failed') });
    } finally {
      setBusy(false);
    }
  }

  async function switchAuto(on: boolean) {
    try {
      const r = await api.put<{ autoSend: boolean }>(`${base}/auto-send`, { on });
      setAuto(r.autoSend);
    } catch {
      /* the switch stays as it was */
    }
  }

  return (
    <div className="space-y-2 border-t border-slate-100 pt-2" data-testid="clinic-choose">
      <p className="text-sm font-semibold text-brand-900">{t('clinic.choose_title')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={how === 'assembly' ? 'btn-primary' : 'btn-secondary'} onClick={() => setHow(how === 'assembly' ? null : 'assembly')} data-testid="clinic-choose-assembly">
          {t('clinic.choose_assembly')}
        </button>
        <button type="button" className={how === 'people' ? 'btn-primary' : 'btn-secondary'} onClick={() => setHow(how === 'people' ? null : 'people')} data-testid="clinic-choose-people">
          {t('clinic.choose_people')}
        </button>
      </div>
      {how === 'assembly' && (
        <div className="space-y-2">
          <select className="input" value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label={t('clinic.choose_assembly') ?? ''} data-testid="clinic-assembly-select">
            <option value="">{t('clinic.pick_assembly')}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({t('clinic.have_of', { sent: g.sent, members: g.members })})
              </option>
            ))}
          </select>
          <button type="button" className="btn-primary w-full" disabled={busy || !groupId} onClick={() => void send()} data-testid="clinic-send-assembly">
            {t('clinic.send_to_assembly')}
          </button>
        </div>
      )}
      {how === 'people' && (
        <div className="space-y-2">
          <input className="input" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('clinic.search_placeholder') ?? ''} data-testid="clinic-people-search" />
          {found.length > 0 && (
            <ul className="max-h-60 space-y-1 overflow-y-auto" data-testid="clinic-people-found">
              {found.map((p) => (
                <li key={p.id}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={picked.has(p.id)} disabled={p.hasBook} onChange={() => toggle(p)} />
                    <span className={p.hasBook ? 'text-slate-400' : 'text-slate-800'}>{p.name}</span>
                    {p.hasBook && <span className="text-xs text-green-700">✓ {t('clinic.has_it')}</span>}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {picked.size > 0 && <p className="text-xs text-slate-600">{t('clinic.picked', { names: [...picked.values()].join(', ') })}</p>}
          <button type="button" className="btn-primary w-full" disabled={busy || picked.size === 0} onClick={() => void send()} data-testid="clinic-send-people">
            {t('clinic.send_to_people', { count: picked.size })}
          </button>
        </div>
      )}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`rounded-lg px-3 py-2 text-sm ${message.kind === 'error' ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-700'}`}>
          {message.text}
        </p>
      )}
      <label className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={auto} onChange={(e) => void switchAuto(e.target.checked)} data-testid="clinic-auto-send" />
        <span>{auto ? t('clinic.auto_on') : t('clinic.auto_off')}</span>
      </label>
    </div>
  );
}
