import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';
import { ProfileImageError, uploadAdminImage } from '../../lib/profileImages';

interface Row {
  id: string;
  url: string;
  captionEn: string;
  captionFr: string;
}

// Admin: the "Moments from our family" photo strip on every member's Chats page. Add photos, write the captions in both languages,
// put them in order, take one out.
export function MomentsAdmin() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [max, setMax] = useState(12);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  function load() {
    api
      .get<{ items: Row[]; max: number }>('/api/admin/moments')
      .then((r) => {
        setRows(r.items);
        setMax(r.max);
      })
      .catch(() => setRows([]));
  }
  useEffect(load, []);

  const edit = (id: string, patch: Partial<Row>) => setRows((rs) => (rs ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)));

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError && err.code === 'TOO_MANY' ? t('admin.moments.too_many') : t('admin.moments.failed'));
    } finally {
      setBusy(false);
    }
  }

  const saveCaptions = (r: Row) =>
    run(async () => {
      await api.patch(`/api/admin/moments/${r.id}`, { captionEn: r.captionEn, captionFr: r.captionFr });
      setSavedId(r.id);
      window.setTimeout(() => setSavedId((s) => (s === r.id ? null : s)), 2500);
    });
  const move = (r: Row, direction: 'earlier' | 'later') =>
    run(async () => {
      await api.post(`/api/admin/moments/${r.id}/move`, { direction });
      load();
    });
  const remove = (r: Row) =>
    run(async () => {
      if (!window.confirm(t('admin.moments.confirm_remove'))) return;
      await api.delete(`/api/admin/moments/${r.id}`);
      load();
    });
  async function add(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await uploadAdminImage('/api/admin/moments/photo', file, 1280);
      load();
    } catch (err) {
      const reason = err instanceof ProfileImageError ? err.reason : 'failed';
      setError(reason === 'storage' ? t('wall.storage_off') : reason === 'type' ? t('wall.wrong_type') : reason === 'size' ? t('wall.too_big') : t('admin.moments.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card space-y-3" data-testid="moments-admin">
      <h3 className="font-semibold text-brand-900">{t('admin.moments.title')}</h3>
      <p className="text-xs text-slate-500">{t('admin.moments.hint')}</p>
      <ul className="space-y-3">
        {(rows ?? []).map((r, i) => (
          <li key={r.id} className="flex gap-3 rounded-xl border border-slate-200 p-2" data-testid="moment-row">
            <img src={r.url} alt="" className="h-20 w-28 flex-none rounded-lg object-cover" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <input className="input py-1 text-sm" aria-label={t('admin.moments.caption_en') ?? ''} placeholder={t('admin.moments.caption_en') ?? ''} maxLength={60} value={r.captionEn} onChange={(e) => edit(r.id, { captionEn: e.target.value })} />
              <input className="input py-1 text-sm" aria-label={t('admin.moments.caption_fr') ?? ''} placeholder={t('admin.moments.caption_fr') ?? ''} maxLength={60} value={r.captionFr} onChange={(e) => edit(r.id, { captionFr: e.target.value })} />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button type="button" className="btn-primary px-3 py-1 text-xs" disabled={busy} onClick={() => void saveCaptions(r)}>
                  {t('admin.moments.save')}
                </button>
                <button type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy || i === 0} onClick={() => void move(r, 'earlier')} aria-label={t('admin.moments.earlier') ?? ''}>
                  ←
                </button>
                <button type="button" className="btn-secondary px-2 py-1 text-xs" disabled={busy || i === (rows ?? []).length - 1} onClick={() => void move(r, 'later')} aria-label={t('admin.moments.later') ?? ''}>
                  →
                </button>
                <button type="button" className="px-2 py-1 text-xs font-semibold text-red-700 underline" disabled={busy} onClick={() => void remove(r)}>
                  {t('admin.moments.remove')}
                </button>
                {savedId === r.id && <span className="font-semibold text-emerald-700">{t('admin.moments.saved')}</span>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {(rows ?? []).length < max && (
        <label className="btn-secondary inline-block cursor-pointer px-3 py-1.5 text-sm">
          {t('admin.moments.add')}
          <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={busy} onChange={(e) => void add(e.target.files?.[0])} data-testid="moments-add" />
        </label>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
