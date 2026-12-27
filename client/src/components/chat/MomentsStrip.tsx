import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { cachedFirst } from '../../lib/cachedGet';
import { momentsKey } from '../../lib/chatCache';
import { useMemberAuth } from '../../lib/MemberAuthContext';

interface Moment {
  id: string;
  url: string;
  caption: string;
}

// "Moments from our family": a strip of the ministry's own photographs under the welcome banner, so a member feels the
// community the moment the page opens. The central admin chooses the photos and captions. It slides by itself every few
// seconds (never when the phone is set to reduce motion, and it stops while a finger is on it) and can always be swiped.
export function MomentsStrip() {
  const { t, i18n } = useTranslation();
  const { member } = useMemberAuth();
  const ownerId = member?.personId;
  const lang = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const [items, setItems] = useState<Moment[]>([]);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const paused = useRef(false);

  useEffect(() => {
    let alive = true;
    const show = (r: { items: Moment[] }) => {
      if (alive) setItems(r.items);
    };
    (ownerId ? cachedFirst('/api/moments', momentsKey(ownerId, lang), show) : api.get<{ items: Moment[] }>('/api/moments').then(show)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [ownerId, lang]);

  // Slide to the next photo every 4 seconds, and back to the first after the last.
  useEffect(() => {
    if (items.length < 2) return;
    let reduce = false;
    try {
      reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    } catch {
      /* no matchMedia: slide as usual */
    }
    if (reduce) return;
    const timer = window.setInterval(() => {
      const el = box.current;
      if (!el || paused.current || document.visibilityState !== 'visible' || typeof el.scrollTo !== 'function') return;
      const next = (active + 1) % items.length;
      const child = el.children[next] as HTMLElement | undefined;
      if (child) el.scrollTo({ left: child.offsetLeft - el.offsetLeft - 16, behavior: 'smooth' });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [items.length, active]);

  if (items.length === 0) return null;

  function onScroll() {
    const el = box.current;
    if (!el) return;
    // The photo nearest the left edge is the active one.
    let best = 0;
    let bestDist = Infinity;
    Array.from(el.children).forEach((c, i) => {
      const d = Math.abs((c as HTMLElement).offsetLeft - el.offsetLeft - 16 - el.scrollLeft);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    if (best !== active) setActive(best);
  }

  return (
    <section className="mb-5" aria-label={t('chatsPage.moments_title') ?? ''} data-testid="moments">
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="font-serif text-[17px] font-bold text-brand-900">{t('chatsPage.moments_title')}</h2>
        <span className="text-xs font-semibold text-slate-500">{t('chatsPage.moments_hint')}</span>
      </div>
      <div
        ref={box}
        onScroll={onScroll}
        onTouchStart={() => (paused.current = true)}
        onTouchEnd={() => window.setTimeout(() => (paused.current = false), 6000)}
        className="-mx-4 flex snap-x snap-mandatory gap-2.5 overflow-x-auto scroll-smooth px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {items.map((m) => (
          <figure key={m.id} className="relative h-[104px] w-[158px] flex-none snap-start overflow-hidden rounded-2xl bg-brand-100 shadow-[0_5px_14px_rgba(15,34,96,0.2)]" data-testid="moment">
            <img src={m.url} alt={m.caption} loading="lazy" className="h-full w-full object-cover" />
            {m.caption && (
              <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-brand-950/85 to-transparent px-2.5 pb-2 pt-6 text-[12.5px] font-bold leading-tight text-white">
                {m.caption}
              </figcaption>
            )}
          </figure>
        ))}
      </div>
      {items.length > 1 && (
        <div className="mt-2 flex justify-center gap-1.5" aria-hidden="true">
          {items.map((m, i) => (
            <i key={m.id} className={`h-1.5 rounded-full transition-all ${i === active ? 'w-[18px] bg-brand-600' : 'w-1.5 bg-slate-300'}`} />
          ))}
        </div>
      )}
    </section>
  );
}
