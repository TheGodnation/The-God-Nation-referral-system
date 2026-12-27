import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';

interface Left { id: string; name: string; whatsapp: string; language: 'en' | 'fr'; createdAt: string; campaign: string | null }

// "Left their number": visitors who gave a name and a WhatsApp number (the "Start here" page of the ads, or "Stay connected") and have
// not joined yet. One button for each, one person at a time: the message is written in their language and can be changed before it goes.
export function NumbersLeft({ base }: { base: string }) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<{ items: Left[]; total: number } | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<{ items: Left[]; total: number }>(`${base}/numbers-left`).then((r) => alive && setData(r)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [base]);
  if (!data?.items?.length) return null;
  const message = (p: Left) => i18n.getFixedT(p.language)('numbersLeft.message', { name: p.name.split(' ')[0], link: `${window.location.origin}/member/join` });
  return (
    <section className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4" data-testid="numbers-left">
      <h3 className="font-bold text-brand-900">{t('numbersLeft.title')} <span className="ml-1 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold text-white">{data.total}</span></h3>
      <p className="mt-0.5 text-sm text-slate-600">{t('numbersLeft.help')}</p>
      <ul className="mt-3 space-y-2">
        {data.items.map((p) => (
          <li key={p.id} className="flex items-center gap-3 rounded-xl bg-white p-3 shadow-sm">
            <span className="min-w-0 flex-1">
              <b className="block truncate text-slate-900">{p.name}</b>
              <span className="block text-xs text-slate-500">{p.whatsapp} · {new Date(p.createdAt).toLocaleDateString(i18n.language.startsWith('fr') ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short' })}{p.campaign ? ` · ${p.campaign}` : ''}</span>
            </span>
            <a href={`https://wa.me/${p.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(message(p))}`} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-full bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white">WhatsApp</a>
          </li>
        ))}
      </ul>
    </section>
  );
}
