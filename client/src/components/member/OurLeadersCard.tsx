import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { Avatar } from '../Avatar';

interface Face {
  personId: string;
  name: string;
  photoUrl: string | null;
}

// The way into the Leadership Directory, at the top of the People page: a card
// called "Our Leaders" with a few faces on it (the National Team, then people
// appointed to represent a place), and — always — a clear button to ask to
// represent your own area, even before anyone has been appointed.
export function OurLeadersCard() {
  const { t } = useTranslation();
  const [faces, setFaces] = useState<Face[]>([]);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    api
      .get<{ items: Face[]; total?: number }>('/api/member/leadership-directory/faces')
      .then((res) => {
        setFaces(res.items.slice(0, 6));
        setTotal(res.total ?? res.items.length);
      })
      .catch(() => setFaces([]));
  }, []);

  // A dark blue card with a gold line: the most important way in on the People page.
  return (
    <section
      className="relative overflow-hidden rounded-[20px] bg-[radial-gradient(120%_140%_at_100%_0%,#2442a8_0%,#0f2260_55%,#0a1745_100%)] p-4 text-white shadow-[0_8px_24px_rgba(15,34,96,0.25)]"
      aria-labelledby="our-leaders-title"
    >
      <span aria-hidden className="pointer-events-none absolute -right-8 -top-8 h-36 w-36 rounded-full border border-gold-400/35" />
      <Link to="/member/representatives" className="relative block text-white no-underline">
        <span className="block text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-gold-400">The God Nation</span>
        <span id="our-leaders-title" className="mt-1 block font-display text-[20px] font-bold leading-snug">
          {t('representatives.title')}
        </span>
        <span className="mt-1 block text-[13.5px] leading-snug text-blue-100">{faces.length > 0 ? t('representatives.card_help') : t('people.our_leaders_none')}</span>
        {faces.length > 0 && (
          <span className="mt-3 flex -space-x-2" aria-hidden>
            {faces.map((f) => (
              <span key={f.personId} className="rounded-full ring-2 ring-brand-900">
                <Avatar name={f.name} photoUrl={f.photoUrl} size={38} />
              </span>
            ))}
            {total > faces.length && (
              <span className="flex h-[38px] min-w-[38px] items-center justify-center rounded-full bg-gold-400 px-1.5 text-xs font-extrabold text-brand-950 ring-2 ring-brand-900">+{total - faces.length}</span>
            )}
          </span>
        )}
        <span className="mt-3.5 flex items-center justify-center gap-2 rounded-xl bg-white px-3 py-2.5 text-[14px] font-extrabold text-brand-900" data-testid="meet-button">
          <span aria-hidden>👥</span>
          {t('representatives.meet_button')}
        </span>
      </Link>
      <p className="relative mt-3 text-center text-xs text-blue-100">{t('representatives.request_hint')}</p>
      <Link
        to="/member/represent"
        className="relative mt-1.5 flex items-center justify-center gap-2 rounded-xl bg-gold-400 px-3 py-2.5 text-[14px] font-extrabold text-brand-950 no-underline hover:bg-gold-500"
      >
        <span aria-hidden>🙋</span>
        {t('people.represent_button')}
      </Link>
    </section>
  );
}
