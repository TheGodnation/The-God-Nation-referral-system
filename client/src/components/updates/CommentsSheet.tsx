import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

// In the phone app the comments of a post slide up over the page, so nobody loses their place. A tap above it, ✕, Esc or the phone's
// Back button closes it.
export function CommentsSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const close = useRef(onClose);
  close.current = onClose;
  const pushed = useRef(false);

  useEffect(() => {
    try {
      window.history.pushState({ ...(window.history.state ?? {}), gnComments: true }, '');
      pushed.current = true;
    } catch {
      pushed.current = false;
    }
    const onBack = () => {
      pushed.current = false;
      close.current();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && shut();
    window.addEventListener('popstate', onBack);
    window.addEventListener('keydown', onKey);
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden'; // the page behind stays where it is
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = before;
    };
  }, []);

  function shut() {
    if (pushed.current && (window.history.state as { gnComments?: boolean } | null)?.gnComments) window.history.back();
    else close.current();
  }

  return createPortal(
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-brand-950/45" onClick={(e) => e.target === e.currentTarget && shut()} data-testid="comments-sheet">
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[82vh] min-h-[50vh] w-full max-w-2xl flex-col rounded-t-3xl bg-white shadow-2xl">
        <div className="relative flex items-center justify-between px-4 pb-2 pt-5">
          <span aria-hidden className="absolute left-1/2 top-2 h-1.5 w-11 -translate-x-1/2 rounded-full bg-slate-300" />
          <h2 className="text-[17px] font-extrabold text-brand-950">{title}</h2>
          <button type="button" onClick={shut} aria-label={t('notifications.dismiss') ?? ''} className="rounded-full px-2.5 py-1 text-lg text-slate-500">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}
