import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

// "Send an alert" (National Coordinator only): choose who, write a short title and message, see how many people it reaches,
// test it on your own phone, then send now or at a chosen time. `base` is the server address (website admin or the app).

type Audience = 'EVERYONE' | 'LEADERS' | 'GROUP' | 'STUDENTS';
const TITLE_MAX = 60;
const BODY_MAX = 180;

interface Preview {
  people: number;
  reachable: number;
  groupName: string | null;
  titleEn: string | null;
  titleFr: string | null;
  bodyEn: string | null;
  bodyFr: string | null;
  translated: boolean;
  /** The inputs this preview was made for: a change of any of them asks for a new preview. */
  key: string;
}

interface AlertRow {
  id: string;
  titleEn: string;
  bodyEn: string;
  audience: Audience;
  groupName: string | null;
  status: 'SCHEDULED' | 'SENDING' | 'SENT' | 'CANCELLED';
  scheduledFor: string | null;
  sentAt: string | null;
  reachable: number;
  delivered: number;
}

const LINKS = [
  { value: '/member/chats', key: 'chats' },
  { value: '/member/updates', key: 'updates' },
  { value: '/member/learn', key: 'learn' },
  { value: '/member/me', key: 'me' },
] as const;

/** `datetime-local` text for a date (in the phone's own time). */
function localInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function AlertsPanel({ base = '/api/admin/alerts' }: { base?: string }) {
  const { t, i18n } = useTranslation();
  const [audience, setAudience] = useState<Audience>('EVERYONE');
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [communityId, setCommunityId] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState<string>(LINKS[0].value);
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState(() => localInput(new Date(Date.now() + 60 * 60 * 1000)));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [history, setHistory] = useState<AlertRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const key = [audience, communityId, title.trim(), body.trim()].join('|');
  const previewOk = preview !== null && preview.key === key;

  const loadHistory = useCallback(() => {
    api.get<{ items: AlertRow[] }>(base).then((r) => setHistory(r.items)).catch(() => {});
  }, [base]);
  useEffect(() => {
    loadHistory();
    api.get<{ items: { id: string; name: string }[] }>(`${base}/groups`).then((r) => setGroups(r.items)).catch(() => {});
  }, [base, loadHistory]);

  const ready = title.trim().length > 0 && body.trim().length > 0 && (audience !== 'GROUP' || communityId !== '');
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.message : t('alerts.failed'));

  async function check() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await api.post<Omit<Preview, 'key'>>(`${base}/preview`, { audience, communityId: audience === 'GROUP' ? communityId : undefined, title: title.trim(), body: body.trim() });
      setPreview({ ...r, key });
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function testMe() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await api.post<{ devices: number; sent: number }>(`${base}/test`, { title: title.trim(), body: body.trim(), url });
      setNote(r.sent > 0 ? t('alerts.test_sent') : t('alerts.test_none'));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!preview || !previewOk) return;
    const sendAt = later ? new Date(when) : null;
    if (sendAt && Number.isNaN(sendAt.getTime())) return setError(t('alerts.pick_time'));
    const question = sendAt
      ? t('alerts.confirm_later', { count: preview.reachable, when: sendAt.toLocaleString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }) })
      : t('alerts.confirm_now', { count: preview.reachable });
    if (!window.confirm(question)) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api.post(base, {
        audience,
        communityId: audience === 'GROUP' ? communityId : undefined,
        title: title.trim(),
        body: body.trim(),
        url,
        titleEn: preview.titleEn ?? undefined,
        titleFr: preview.titleFr ?? undefined,
        bodyEn: preview.bodyEn ?? undefined,
        bodyFr: preview.bodyFr ?? undefined,
        sendAt: sendAt ? sendAt.toISOString() : undefined,
      });
      setNote(sendAt ? t('alerts.saved_later') : t('alerts.sent_now', { count: preview.reachable }));
      setTitle('');
      setBody('');
      setPreview(null);
      setLater(false);
      loadHistory();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    if (!window.confirm(t('alerts.cancel_confirm') ?? '')) return;
    try {
      await api.post(`${base}/${id}/cancel`, {});
      loadHistory();
    } catch (err) {
      fail(err);
    }
  }

  const choices: { id: Audience; icon: string; label: string }[] = [
    { id: 'EVERYONE', icon: '🌍', label: t('alerts.who_everyone') },
    { id: 'LEADERS', icon: '🧭', label: t('alerts.who_leaders') },
    { id: 'GROUP', icon: '🏛️', label: t('alerts.who_group') },
    { id: 'STUDENTS', icon: '🎓', label: t('alerts.who_students') },
  ];
  const whoText = (a: AlertRow) => (a.audience === 'GROUP' ? a.groupName ?? t('alerts.who_group') : choices.find((c) => c.id === a.audience)?.label ?? '');
  const time = (iso: string) => new Date(iso).toLocaleString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  return (
    <div className="space-y-5" data-testid="alerts-panel">
      <p className="text-sm text-slate-600">{t('alerts.help')}</p>

      <section className="space-y-2">
        <h3 className="text-base font-bold text-brand-900">1. {t('alerts.step_who')}</h3>
        <div className="grid grid-cols-2 gap-2">
          {choices.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={audience === c.id}
              onClick={() => setAudience(c.id)}
              data-testid={`alert-who-${c.id}`}
              className={`rounded-xl border-2 px-2 py-3 text-center text-sm font-bold ${audience === c.id ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white text-slate-800'}`}
            >
              <span className="block text-2xl">{c.icon}</span>
              {c.label}
            </button>
          ))}
        </div>
        {audience === 'GROUP' && (
          <select className="input" value={communityId} onChange={(e) => setCommunityId(e.target.value)} aria-label={t('alerts.pick_group') ?? ''} data-testid="alert-group">
            <option value="">{t('alerts.pick_group')}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-base font-bold text-brand-900">2. {t('alerts.step_write')}</h3>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">{t('alerts.title_label')}</span>
          <input className="input mt-1" value={title} maxLength={TITLE_MAX} onChange={(e) => setTitle(e.target.value)} placeholder={t('alerts.title_placeholder') ?? ''} data-testid="alert-title" />
          <span className="text-xs text-slate-500">{title.length}/{TITLE_MAX}</span>
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">{t('alerts.body_label')}</span>
          <textarea className="input mt-1" rows={3} value={body} maxLength={BODY_MAX} onChange={(e) => setBody(e.target.value)} placeholder={t('alerts.body_placeholder') ?? ''} data-testid="alert-body" />
          <span className="text-xs text-slate-500">{body.length}/{BODY_MAX}</span>
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">{t('alerts.link_label')}</span>
          <select className="input mt-1" value={url} onChange={(e) => setUrl(e.target.value)} data-testid="alert-link">
            {LINKS.map((l) => (
              <option key={l.value} value={l.value}>
                {t(`alerts.link_${l.key}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-secondary w-full py-3 text-base" disabled={!ready || busy} onClick={() => void check()} data-testid="alert-check">
          👁️ {t('alerts.check')}
        </button>
      </section>

      {previewOk && preview && (
        <section className="space-y-3 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4" data-testid="alert-preview">
          <h3 className="text-base font-bold text-emerald-900">3. {t('alerts.step_check')}</h3>
          <div className="rounded-2xl bg-white p-3 shadow ring-1 ring-slate-200">
            <p className="text-xs text-slate-500">THE GOD NATION · {t('alerts.now')}</p>
            <p className="font-bold text-slate-900">{title.trim()}</p>
            <p className="text-sm text-slate-700">{body.trim()}</p>
          </div>
          {preview.titleFr && (preview.titleFr !== title.trim() || preview.bodyFr !== body.trim()) && (
            <div className="rounded-2xl bg-white p-3 text-sm shadow ring-1 ring-slate-200">
              <p className="text-xs font-semibold text-slate-500">🇫🇷 {t('alerts.french_version')}</p>
              <p className="font-bold text-slate-900">{preview.titleFr}</p>
              <p className="text-slate-700">{preview.bodyFr}</p>
            </div>
          )}
          {!preview.translated && <p className="text-xs text-amber-800">{t('alerts.not_translated')}</p>}
          <p className="text-base font-bold text-emerald-900" data-testid="alert-count">
            {t('alerts.reach', { reachable: preview.reachable, people: preview.people })}
          </p>
          <p className="text-xs text-slate-600">{t('alerts.reach_help')}</p>

          <div className="flex gap-2">
            <button type="button" aria-pressed={!later} onClick={() => setLater(false)} className={`flex-1 rounded-lg border-2 px-2 py-2 text-sm font-bold ${!later ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white'}`} data-testid="alert-when-now">
              ⚡ {t('alerts.when_now')}
            </button>
            <button type="button" aria-pressed={later} onClick={() => setLater(true)} className={`flex-1 rounded-lg border-2 px-2 py-2 text-sm font-bold ${later ? 'border-brand-700 bg-brand-700 text-white' : 'border-slate-200 bg-white'}`} data-testid="alert-when-later">
              🕐 {t('alerts.when_later')}
            </button>
          </div>
          {later && <input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} data-testid="alert-when" />}

          <button type="button" className="btn-secondary w-full py-2" disabled={busy} onClick={() => void testMe()} data-testid="alert-test">
            📱 {t('alerts.test_me')}
          </button>
          <button type="button" className="w-full rounded-xl bg-green-600 px-4 py-3 text-base font-bold text-white hover:bg-green-700 disabled:opacity-60" disabled={busy || preview.reachable === 0} onClick={() => void send()} data-testid="alert-send">
            {later ? t('alerts.send_later_button', { count: preview.reachable }) : t('alerts.send_now_button', { count: preview.reachable })}
          </button>
          {preview.reachable === 0 && <p className="text-sm text-red-700">{t('alerts.nobody')}</p>}
        </section>
      )}

      {note && <p role="status" className="rounded-lg bg-green-50 p-2 text-sm font-semibold text-green-800" data-testid="alert-note">✓ {note}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}

      <section className="space-y-2">
        <h3 className="text-base font-bold text-brand-900">{t('alerts.history')}</h3>
        {history.length === 0 && <p className="text-sm text-slate-500">{t('alerts.history_none')}</p>}
        <ul className="divide-y divide-slate-100 text-sm" data-testid="alert-history">
          {history.map((a) => (
            <li key={a.id} className="space-y-0.5 py-2">
              <p className="font-semibold text-slate-900">{a.titleEn}</p>
              <p className="text-slate-600">{a.bodyEn}</p>
              <p className="text-xs text-slate-500">
                {whoText(a)} ·{' '}
                {a.status === 'SCHEDULED' && t('alerts.status_scheduled', { when: a.scheduledFor ? time(a.scheduledFor) : '' })}
                {a.status === 'SENDING' && t('alerts.status_sending')}
                {a.status === 'SENT' && t('alerts.status_sent', { when: a.sentAt ? time(a.sentAt) : '', reachable: a.reachable, delivered: a.delivered })}
                {a.status === 'CANCELLED' && t('alerts.status_cancelled')}
              </p>
              {a.status === 'SCHEDULED' && (
                <button type="button" className="text-xs text-red-700 underline" onClick={() => void cancel(a.id)} data-testid={`alert-cancel-${a.id}`}>
                  {t('alerts.cancel')}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
