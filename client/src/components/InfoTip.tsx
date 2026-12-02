import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

// A small ⓘ beside a heading or a button: one tap shows a short explanation right there, another tap hides it.
export function InfoTip({ children, label }: { children: ReactNode; label?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={label ?? t('common.more_info')}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className={`inline-flex h-6 w-6 flex-none items-center justify-center rounded-full border text-xs font-bold ${open ? 'border-brand-700 bg-brand-700 text-white' : 'border-brand-300 bg-white text-brand-700'}`}
        data-testid="info-tip"
      >
        i
      </button>
      {open && (
        <span id={id} role="note" className="mt-1 block w-full basis-full rounded-lg bg-brand-50 px-3 py-2 text-sm font-normal text-slate-700">
          {children}
        </span>
      )}
    </>
  );
}
