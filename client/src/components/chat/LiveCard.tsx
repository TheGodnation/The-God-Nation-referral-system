import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api';
import { useEffect } from 'react';
import { liveApi, useCurrentLive, type SoundService } from '../../lib/liveEvent';

// The red "LIVE" card at the top of an assembly's chat: members join the live event from it; the National Coordinator (who is not
// live yet) sees a small "Start a live event" button in the groups where the server allows it. The phone app's own chat screen opens this
// page with ?live=start, straight on the form. See docs/live-events/design.html (screen 6).
export function LiveCard({ communityId }: { communityId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { event: live, canStart } = useCurrentLive(communityId);
  const [asking, setAsking] = useState(() => new URLSearchParams(window.location.search).get('live') === 'start');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [services, setServices] = useState<SoundService[]>([]);
  const [service, setService] = useState('');
  useEffect(() => {
    if (!asking) return;
    liveApi.providers().then((r) => {
      setServices(r.providers);
      setService((cur) => cur || (r.providers.find((p) => p.isDefault)?.id ?? ''));
    }).catch(() => {});
  }, [asking]);

  if (live) {
    return (
      <Link to={`/member/live/${live.id}`} data-testid="live-card" className="mx-3 mt-2 block rounded-2xl border-2 border-rose-500 bg-gradient-to-br from-brand-900 to-brand-600 p-3 text-white shadow-lg">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-1 text-[11px] font-extrabold tracking-wider"><i className="h-2 w-2 rounded-full bg-white" />{t('live.liveTag', 'LIVE')}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-extrabold">{live.title}</p>
            <p className="truncate text-xs text-white/80">{live.hostName}{live.doorOpen ? ' · ' + t('live.doorOpenShort', 'the door is open') : ''}</p>
          </div>
          <span className="rounded-xl bg-gradient-to-b from-gold-400 to-gold-500 px-3 py-2 text-sm font-extrabold text-brand-950">🎧 {t('live.joinButton', 'Join the live')}</span>
        </div>
      </Link>
    );
  }
  if (!canStart) return null;
  if (!asking) {
    return (
      <div className="mx-3 mt-2 text-right">
        <button type="button" onClick={() => setAsking(true)} className="rounded-full border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700">🔴 {t('live.startLive', 'Start a live event')}</button>
      </div>
    );
  }
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await liveApi.start(communityId, title.trim() || t('live.defaultTitle', 'Live event'), service || undefined);
      navigate(`/member/live/${r.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('live.network', 'The network is slow. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-3 mt-2 rounded-2xl border border-rose-300 bg-rose-50 p-3">
      <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder={t('live.titlePlaceholder', 'Title of the live event')} className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm" aria-label={t('live.titlePlaceholder', 'Title of the live event')} />
      {services.filter((p) => p.configured).length > 1 && (
        <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-slate-700">
          {t('live.soundService', 'Sound service')}
          <select value={service} onChange={(e) => setService(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm" aria-label={t('live.soundService', 'Sound service')}>
            {services.filter((p) => p.configured).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        <button type="button" disabled={busy} onClick={() => void go()} className="flex-1 rounded-xl bg-rose-600 px-3 py-2 text-sm font-extrabold text-white">🔴 {t('live.goLive', 'Go live now')}</button>
        <button type="button" onClick={() => setAsking(false)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700">{t('live.cancel', 'Cancel')}</button>
      </div>
    </div>
  );
}
