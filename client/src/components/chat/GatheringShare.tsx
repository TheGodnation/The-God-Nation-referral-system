import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';

// "Share on WhatsApp / Facebook" on a meditation or prayer card (the founder, 6 December 2026). Anyone can share. The link opens the
// card live, read-only, for people without an account, and carries the sharer's own invite code: whoever registers through it is
// counted as their invite.

export function gatheringShareLink(origin: string, eventId: string, code: string | null, lang: 'en' | 'fr', source?: string): string {
  const q = new URLSearchParams();
  if (code) q.set('ref', code);
  if (lang === 'fr') q.set('lang', 'fr');
  if (source) q.set('utm_source', source);
  const s = q.toString();
  return `${origin}/g/${encodeURIComponent(eventId)}${s ? `?${s}` : ''}`;
}

export function GatheringShare({ eventId, title, when }: { eventId: string; title: string; when: string }) {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .get<{ referralCode?: string | null }>('/api/member/referrals/links')
      .then((r) => alive && setCode(r?.referralCode ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const link = (source: string) => gatheringShareLink(origin, eventId, code, lang, source);
  const text = (source: string) => t('gathering.share_text', { title, when, link: link(source) });
  const enc = encodeURIComponent;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link('copy'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the link stays visible to copy by hand */
    }
  }

  return (
    <div className="mt-3">
      <button type="button" className="w-full rounded-xl border border-slate-200 bg-white py-2.5 text-[13.5px] font-extrabold text-brand-800" onClick={() => setOpen((v) => !v)} data-testid="gathering-share-open">
        📤 {t('gathering.share_out')}
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl bg-slate-50 p-3" data-testid="gathering-share-panel">
          <p className="text-[12.5px] text-slate-600">{t('gathering.share_out_help')}</p>
          <div className="grid grid-cols-2 gap-2">
            <a href={`https://wa.me/?text=${enc(text('whatsapp'))}`} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-[#25D366] px-3 py-2 text-center text-sm font-bold text-white no-underline" data-testid="gathering-share-whatsapp">
              WhatsApp
            </a>
            <a href={`https://www.facebook.com/sharer/sharer.php?u=${enc(link('facebook'))}`} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-[#1877F2] px-3 py-2 text-center text-sm font-bold text-white no-underline" data-testid="gathering-share-facebook">
              Facebook
            </a>
          </div>
          <button type="button" className="w-full rounded-lg bg-white px-3 py-2 text-sm font-bold text-slate-700 ring-1 ring-slate-200" onClick={() => void copy()}>
            {copied ? `✓ ${t('gathering.copied')}` : `🔗 ${t('gathering.copy_link')}`}
          </button>
        </div>
      )}
    </div>
  );
}
