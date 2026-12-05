import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { type EventItem } from '../events/eventBits';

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
  // One thin line, so the posts and their pictures come into view at once.
  return (
    <Link to="/member/events" className="mx-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 no-underline shadow-sm sm:mx-0" data-testid="events-card">
      {when ? (
        <span className="shrink-0 rounded-md bg-brand-900 px-1.5 py-0.5 text-[11.5px] font-extrabold uppercase tracking-wide text-gold-400" aria-hidden="true">
          {when.toLocaleDateString(locale, { weekday: 'short' }).replace('.', '')} {when.toLocaleDateString(locale, { day: 'numeric' })}
        </span>
      ) : (
        <span aria-hidden className="text-base">📅</span>
      )}
      <span className="min-w-0 flex-1 truncate text-[13.5px] font-bold text-brand-900">
        {next ? (
          <>
            <span className="sr-only">{t('events.next_label')}: </span>
            {when!.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })} · {next.title}
          </>
        ) : next === null ? (
          t('events.card_none')
        ) : (
          t('events.card_title')
        )}
      </span>
      <span className="shrink-0 text-[12.5px] font-extrabold text-brand-700">{t('events.title')} ›</span>
    </Link>
  );
}
