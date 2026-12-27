import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../../lib/api';

export interface EventItem {
  id: string;
  communityId: string;
  communityName: string;
  title: string;
  startsAt: string;
  endsAt: string;
  location: string | null;
  onlineUrl: string | null;
  cancelled: boolean;
  /** "DAILY" / "WEEKLY" for a repeating event that still runs. */
  repeat?: 'DAILY' | 'WEEKLY' | null;
  hasReplay: boolean;
  going: boolean;
  goingCount: number;
  presence: 'LIVE' | 'REPLAY' | null;
}

/** "Every day" / "Every Monday" for a repeating event. */
export function repeatLabel(repeat: 'DAILY' | 'WEEKLY' | null | undefined, startsAt: string, lang: string, t: (k: string, o?: Record<string, unknown>) => string): string | null {
  if (repeat === 'DAILY') return t('events.repeat_daily_label');
  if (repeat === 'WEEKLY') return t('events.repeat_weekly_label', { day: new Date(startsAt).toLocaleDateString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { weekday: 'long' }) });
  return null;
}

/** "Sun 3 Nov, 10:00" in the member's language. */
export function formatWhen(iso: string, lang: string) {
  return new Date(iso).toLocaleString(lang.startsWith('fr') ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// <input type="datetime-local"> wants local "YYYY-MM-DDTHH:mm".
function toLocalInput(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface EventFormValues {
  id?: string;
  communityId: string;
  title: string;
  description: string | null;
  titleFr?: string | null;
  descriptionFr?: string | null;
  startsAt: string | null;
  endsAt: string | null;
  location: string | null;
  onlineUrl: string | null;
  replayTeachingId: string | null;
  repeat?: 'DAILY' | 'WEEKLY' | null;
  gatheringKind?: 'MEDITATION' | 'PRAYER' | null;
  scriptureRef?: string | null;
  scriptureEn?: string | null;
  scriptureFr?: string | null;
  directionEn?: string | null;
  directionFr?: string | null;
  questionsEn?: string | null;
  questionsFr?: string | null;
  openingMinutes?: number | null;
  closingMinutes?: number | null;
  sharingsOn?: boolean;
  topicsOn?: boolean;
}

/** Adding a new event, or changing one (the assembly cannot be changed afterwards). */
export function EventForm({
  initial,
  assemblies,
  onSaved,
  onClose,
}: {
  initial?: EventFormValues;
  assemblies: { id: string; name: string }[];
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const editing = Boolean(initial?.id);
  const [repeat, setRepeat] = useState<'NONE' | 'DAILY' | 'WEEKLY'>('NONE');
  // Changing one date of a repeating event: by default all the later dates change with it.
  const [applyToSeries, setApplyToSeries] = useState(true);
  const [communityId, setCommunityId] = useState(initial?.communityId ?? assemblies[0]?.id ?? '');
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [titleFr, setTitleFr] = useState(initial?.titleFr ?? '');
  const [descriptionFr, setDescriptionFr] = useState(initial?.descriptionFr ?? '');
  const [startsAt, setStartsAt] = useState(toLocalInput(initial?.startsAt));
  const [endsAt, setEndsAt] = useState(toLocalInput(initial?.endsAt));
  const [location, setLocation] = useState(initial?.location ?? '');
  const [onlineUrl, setOnlineUrl] = useState(initial?.onlineUrl ?? '');
  const [replayTeachingId, setReplayTeachingId] = useState(initial?.replayTeachingId ?? '');
  // The card in the chat (meditation / prayer) and the day's scripture, written on each date.
  const [gatheringKind, setGatheringKind] = useState<'NONE' | 'MEDITATION' | 'PRAYER'>(initial?.gatheringKind ?? 'NONE');
  const [scriptureRef, setScriptureRef] = useState(initial?.scriptureRef ?? '');
  const [scriptureEn, setScriptureEn] = useState(initial?.scriptureEn ?? '');
  const [scriptureFr, setScriptureFr] = useState(initial?.scriptureFr ?? '');
  const [directionEn, setDirectionEn] = useState(initial?.directionEn ?? '');
  const [directionFr, setDirectionFr] = useState(initial?.directionFr ?? '');
  const [questionsEn, setQuestionsEn] = useState(initial?.questionsEn ?? '');
  const [questionsFr, setQuestionsFr] = useState(initial?.questionsFr ?? '');
  const [sharingsOn, setSharingsOn] = useState(initial?.sharingsOn ?? true);
  const [topicsOn, setTopicsOn] = useState(initial?.topicsOn ?? false);
  const [openingMinutes, setOpeningMinutes] = useState(initial?.openingMinutes != null ? String(initial.openingMinutes) : '');
  const [closingMinutes, setClosingMinutes] = useState(initial?.closingMinutes != null ? String(initial.closingMinutes) : '');
  const [teachings, setTeachings] = useState<{ id: string; title: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!communityId) return;
    let alive = true;
    api
      .get<{ items: { id: string; title: string }[] }>(`/api/events/replay-options?communityId=${encodeURIComponent(communityId)}`)
      .then((r) => alive && setTeachings(r.items))
      .catch(() => alive && setTeachings([]));
    return () => {
      alive = false;
    };
  }, [communityId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const body = {
      title,
      description,
      titleFr,
      descriptionFr,
      startsAt: startsAt ? new Date(startsAt).toISOString() : undefined,
      ...(endsAt ? { endsAt: new Date(endsAt).toISOString() } : {}),
      location,
      onlineUrl,
      replayTeachingId: replayTeachingId || null,
      gatheringKind,
      ...(gatheringKind !== 'NONE' || initial?.scriptureRef || initial?.scriptureEn || initial?.scriptureFr
        ? {
            sharingsOn,
            topicsOn,
            scriptureRef,
            scriptureEn,
            scriptureFr,
            directionEn,
            directionFr,
            questionsEn,
            questionsFr,
            openingMinutes: openingMinutes.trim() ? Math.max(0, Math.round(Number(openingMinutes)) || 0) : null,
            closingMinutes: closingMinutes.trim() ? Math.max(0, Math.round(Number(closingMinutes)) || 0) : null,
          }
        : {}),
      ...(editing && initial?.repeat ? { applyToSeries } : {}),
    };
    try {
      if (editing && initial?.id) {
        await api.patch(`/api/events/${initial.id}`, body);
        onSaved(initial.id);
      } else {
        const r = await api.post<{ id: string }>('/api/events', { ...body, communityId, repeat });
        onSaved(r.id);
      }
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : t('events.save_failed'));
      setSaving(false);
    }
  }

  const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2';
  return (
    <form onSubmit={submit} className="card space-y-3">
      <h2 className="text-lg font-semibold text-brand-900">{editing ? t('events.edit_title') : t('events.new_title')}</h2>
      {!editing && (
        <label className="block text-sm font-medium text-slate-700">
          {t('events.f_assembly')}
          <select className={field} value={communityId} onChange={(e) => setCommunityId(e.target.value)}>
            {assemblies.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_title')}
        <input className={field} value={title} maxLength={200} required onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_description')}
        <textarea className={field} rows={6} value={description} maxLength={6000} onChange={(e) => setDescription(e.target.value)} />
        <span className="mt-1 block text-xs font-normal text-slate-500">{t('events.f_description_help')}</span>
      </label>
      {/* The same in French (optional): French speakers see it; when empty they see the text above. */}
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_title_fr')}
        <input className={field} value={titleFr} maxLength={200} onChange={(e) => setTitleFr(e.target.value)} />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_description_fr')}
        <textarea className={field} rows={6} value={descriptionFr} maxLength={6000} onChange={(e) => setDescriptionFr(e.target.value)} />
        <span className="mt-1 block text-xs font-normal text-slate-500">{t('events.f_fr_help')}</span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium text-slate-700">
          {t('events.f_start')}
          <input type="datetime-local" className={field} value={startsAt} required onChange={(e) => setStartsAt(e.target.value)} />
        </label>
        <label className="block text-sm font-medium text-slate-700">
          {t('events.f_end')}
          <input type="datetime-local" className={field} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} />
        </label>
      </div>
      {!editing && (
        <label className="block text-sm font-medium text-slate-700">
          {t('events.f_repeat')}
          <select className={field} value={repeat} onChange={(e) => setRepeat(e.target.value as 'NONE' | 'DAILY' | 'WEEKLY')} data-testid="event-repeat">
            <option value="NONE">{t('events.repeat_none')}</option>
            <option value="DAILY">{t('events.repeat_daily')}</option>
            <option value="WEEKLY">
              {startsAt
                ? t('events.repeat_weekly_on', { day: new Date(startsAt).toLocaleDateString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { weekday: 'long' }) })
                : t('events.repeat_weekly')}
            </option>
          </select>
          <span className="mt-1 block text-xs font-normal text-slate-500">{t('events.f_repeat_help')}</span>
        </label>
      )}
      {editing && initial?.repeat && (
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-1" checked={applyToSeries} onChange={(e) => setApplyToSeries(e.target.checked)} data-testid="apply-to-series" />
          <span>{t('events.apply_to_series')}</span>
        </label>
      )}
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_card')}
        <select className={field} value={gatheringKind} onChange={(e) => { const k = e.target.value as 'NONE' | 'MEDITATION' | 'PRAYER'; setGatheringKind(k); if (!editing) setTopicsOn(k === 'PRAYER'); }} data-testid="event-card">
          <option value="NONE">{t('events.card_off')}</option>
          <option value="MEDITATION">{t('events.card_meditation')}</option>
          {/* "Group prayer" is no longer offered: a corporate meditation with prayer switched on replaces it. Older events made with it keep it. */}
          {initial?.gatheringKind === 'PRAYER' && <option value="PRAYER">{t('events.card_prayer')}</option>}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-500">{t('events.f_card_help')}</span>
      </label>
      {gatheringKind !== 'NONE' && (
        <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="event-scripture">
          <p className="text-xs text-amber-900">{t('events.scripture_help')}</p>
          <label className="block text-sm font-medium text-slate-700">
            {t('events.f_scripture_ref')}
            <input className={field} value={scriptureRef} maxLength={200} placeholder={t('events.scripture_ref_ph')} onChange={(e) => setScriptureRef(e.target.value)} />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('events.f_scripture_en')}
            <textarea className={field} rows={4} value={scriptureEn} maxLength={8000} onChange={(e) => setScriptureEn(e.target.value)} />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('events.f_scripture_fr')}
            <textarea className={field} rows={4} value={scriptureFr} maxLength={8000} onChange={(e) => setScriptureFr(e.target.value)} />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('events.f_direction_en')}
            <textarea className={field} rows={3} value={directionEn} maxLength={4000} onChange={(e) => setDirectionEn(e.target.value)} data-testid="event-direction-en" />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('events.f_direction_fr')}
            <textarea className={field} rows={3} value={directionFr} maxLength={4000} onChange={(e) => setDirectionFr(e.target.value)} />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('events.f_questions_en')}
            <textarea className={field} rows={3} value={questionsEn} maxLength={2000} onChange={(e) => setQuestionsEn(e.target.value)} data-testid="event-questions-en" />
          </label>
          <label className="block text-sm font-medium text-slate-700">
            {t('events.f_questions_fr')}
            <textarea className={field} rows={3} value={questionsFr} maxLength={2000} onChange={(e) => setQuestionsFr(e.target.value)} />
          </label>
          <div className="space-y-1.5 rounded-lg bg-white/70 p-2.5" data-testid="event-room-switches">
            <p className="text-xs text-amber-900">{t('events.f_room_help')}</p>
            <label className="flex items-start gap-2 text-sm text-slate-800">
              <input type="checkbox" className="mt-1" checked={sharingsOn} onChange={(e) => setSharingsOn(e.target.checked)} data-testid="event-sharings" />
              <span>{t('events.f_sharings')}</span>
            </label>
            <label className="flex items-start gap-2 text-sm text-slate-800">
              <input type="checkbox" className="mt-1" checked={topicsOn} onChange={(e) => setTopicsOn(e.target.checked)} data-testid="event-topics" />
              <span>{t('events.f_topics')}</span>
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {gatheringKind === 'PRAYER' && (
              <label className="block text-sm font-medium text-slate-700">
                {t('events.f_opening')}
                <input type="number" min={0} max={180} inputMode="numeric" className={field} value={openingMinutes} placeholder={gatheringKind === 'PRAYER' ? '15' : '30'} onChange={(e) => setOpeningMinutes(e.target.value)} data-testid="event-opening" />
              </label>
            )}
            <label className="block text-sm font-medium text-slate-700">
              {t('events.f_closing')}
              <input type="number" min={0} max={120} inputMode="numeric" className={field} value={closingMinutes} placeholder="10" onChange={(e) => setClosingMinutes(e.target.value)} />
            </label>
          </div>
          <p className="text-xs text-slate-500">{t('events.minutes_help')}</p>
        </div>
      )}
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_place')}
        <input className={field} value={location} maxLength={200} onChange={(e) => setLocation(e.target.value)} />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_online')}
        <input className={field} value={onlineUrl} maxLength={500} inputMode="url" placeholder="https://" onChange={(e) => setOnlineUrl(e.target.value)} />
      </label>
      <label className="block text-sm font-medium text-slate-700">
        {t('events.f_replay')}
        <select className={field} value={replayTeachingId} onChange={(e) => setReplayTeachingId(e.target.value)}>
          <option value="">{t('events.f_replay_none')}</option>
          {teachings.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
        <span className="mt-1 block text-xs font-normal text-slate-500">{t('events.f_replay_help')}</span>
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? t('events.saving') : editing ? t('events.save') : t('events.create')}
        </button>
        <button type="button" onClick={onClose} className="btn-secondary">
          {t('events.cancel_form')}
        </button>
      </div>
    </form>
  );
}
