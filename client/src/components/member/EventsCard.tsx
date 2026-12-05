import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { formatWhen, type EventItem } from '../events/eventBits';

// The way into the calendar, with the next event under it.
export function EventsCard() {
  const { t, i18n } = useTranslation();
  const [next, setNext] = useState<EventItem | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    api
      .get<{ upcoming: EventItem[] }>('/api/events')
      .then((r) => alive && setNext(r.upcoming.find((e) => !e.cancelled) ?? null))
      .catch(() => alive && setNext(null));
    return () => {
      alive = false;
    };
  }, []);

  const when = next ? new Date(next.startsAt) : null;
  const locale = i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB';
  return (
    <Link to="/member/events" className="mx-4 flex items-center gap-3 rounded-[18px] border border-slate-200 bg-white p-3 no-underline shadow-[0_5px_14px_rgba(15,34,96,0.07)] sm:mx-0" data-testid="events-card">
      {when ? (
        <span className="w-[50px] shrink-0 rounded-xl bg-brand-900 py-1.5 text-center text-white" aria-hidden="true">
          <b className="block font-serif text-[19px] leading-none text-gold-400">{when.toLocaleDateString(locale, { day: 'numeric' })}</b>
          <small className="text-[10.5px] font-bold uppercase tracking-[0.1em]">{when.toLocaleDateString(locale, { month: 'short' }).replace('.', '')}</small>
        </span>
      ) : (
        <span aria-hidden className="text-2xl">📅</span>
      )}
      <span className="min-w-0 flex-1">
        <small className="block text-[11px] font-extrabold uppercase tracking-[0.08em] text-slate-500">{next ? t('events.next_label') : t('events.card_title')}</small>
        <b className="block truncate text-[14.5px] text-brand-900">{next ? next.title : next === null ? t('events.card_none') : t('events.card_sub')}</b>
        {next && <small className="block truncate text-xs text-slate-500">{formatWhen(next.startsAt, i18n.language)}</small>}
      </span>
      <span className="shrink-0 text-[13px] font-extrabold text-brand-700">{t('events.all_events')} ›</span>
    </Link>
  );
}
