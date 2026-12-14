import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { usePublicSettings } from '../../lib/usePublicSettings';

/** full: the picture as uploaded, nothing cut (the ready-made pictures use their wide one). */
export interface ShareImages { square: string; wide: string; full?: string }

/** The member's own link to a day: whoever joins through it is counted as theirs. */
export function dailyShareLink(origin: string, readingId: string, referralCode: string | null, lang: 'en' | 'fr', source?: string): string {
  const q = new URLSearchParams();
  if (referralCode) q.set('ref', referralCode);
  if (lang === 'fr') q.set('lang', 'fr');
  // Each Share button marks its own link, so the central admin sees which app brought the visitor (WhatsApp tells a website nothing).
  if (source) q.set('utm_source', source);
  const s = q.toString();
  return `${origin}/daily/${encodeURIComponent(readingId)}${s ? `?${s}` : ''}`;
}

/**
 * The heading that opens a shared day's message, one idea per line (order agreed with the central admin on 14 December 2026):
 * THE GOD NATION / CLINIQUE DE LA DOMINATION (DOMINION CLINIC) / JOUR 14 (DAY 13). The day is left out when not known.
 */
export function dailyShareHeadingLines(lang: 'en' | 'fr', dayNumber?: number): string[] {
  // The French name of the clinic is the one in the French book: "Clinique de la Domination" (The God Nation stays as it is).
  const lines = ['THE GOD NATION', lang === 'fr' ? 'CLINIQUE DE LA DOMINATION' : 'DOMINION CLINIC'];
  if (dayNumber) lines.push(`${lang === 'fr' ? 'JOUR' : 'DAY'} ${dayNumber}`);
  return lines;
}
export function dailyShareHeading(lang: 'en' | 'fr', dayNumber?: number): string {
  return dailyShareHeadingLines(lang, dayNumber).join('\n');
}

const RULE = '━━━━━━━━━━━━━━';

/** What the heading, the two lines and the title look like at the start of the message (bold only where the app understands *bold*: WhatsApp). */
function shareHead(lang: 'en' | 'fr', hookTitle: string, dayNumber: number | undefined, bold: boolean) {
  const b = (x: string) => (bold ? `*${x}*` : x);
  // *bold* does not run across a line break, so each line of the heading is bold on its own.
  return { heading: dailyShareHeadingLines(lang, dayNumber).map(b).join('\n'), title: b(hookTitle.toUpperCase()), rule: RULE, b };
}

/** The opening of the teaching as the start of the text: it ends with "…" (the full teaching is one tap away). */
const teaser = (excerpt: string) => (excerpt.trimEnd().endsWith('…') ? excerpt.trimEnd() : `${excerpt.trimEnd()} …`);

/**
 * The invitation that goes with a shared day (the wording agreed with the founder on 3 and 13 December 2026): the heading
 * "THE GOD NATION DOMINION CLINIC · DAY 13", the day's title in bold capitals between two lines, the opening of the teaching as the
 * start of the text, "Continue reading" with the member's own link right under it, and last, who The God Nation is.
 */
export function dailyShareText(t: (k: string, o?: Record<string, unknown>) => string, hookTitle: string, link: string, excerpt?: string, opts: { lang?: 'en' | 'fr'; dayNumber?: number; bold?: boolean } = {}): string {
  const h = shareHead(opts.lang ?? 'en', hookTitle, opts.dayNumber, Boolean(opts.bold));
  return excerpt
    ? t('dailyShare.text_excerpt', { heading: h.heading, title: h.title, rule: h.rule, excerpt: teaser(excerpt), continue: h.b(t('dailyShare.continue_reading')), link })
    : t('dailyShare.text', { heading: h.heading, title: h.title, rule: h.rule, link });
}

/**
 * What a visitor without an account shares (the founder's decision, 4 December 2026): not the website, but the two WhatsApp
 * community links — the visitor's language first — so people join the community, hear the vision every day, and join the website later.
 * A link not set by the central admin falls back to the website link for that language.
 */
export function dailyGroupLinks(lang: 'en' | 'fr', en: string, fr: string): { en: string; fr: string; first: string; second: string } {
  return { en, fr, first: lang === 'fr' ? fr : en, second: lang === 'fr' ? en : fr };
}
export function dailyShareGroupText(t: (k: string, o?: Record<string, unknown>) => string, hookTitle: string, links: { en: string; fr: string }, lang: 'en' | 'fr', excerpt?: string, opts: { dayNumber?: number; bold?: boolean } = {}): string {
  const lines = { en: t('dailyShare.group_en_line', { link: links.en }), fr: t('dailyShare.group_fr_line', { link: links.fr }) };
  const groups = lang === 'fr' ? `${lines.fr}\n\n${lines.en}` : `${lines.en}\n\n${lines.fr}`;
  const h = shareHead(lang, hookTitle, opts.dayNumber, Boolean(opts.bold));
  const head = { heading: h.heading, title: h.title, rule: h.rule };
  return excerpt ? t('dailyShare.text_group_excerpt', { ...head, excerpt: teaser(excerpt), groups }) : t('dailyShare.text_group', { ...head, groups });
}

// "Share today's teaching": the day's picture, the invitation with the member's own link, and a button for each app.
// Facebook reads the picture and title from the link itself; Instagram has no share link, so the picture is saved and the text copied.
export function ShareDay({ readingId, hookTitle, images, excerpt, words, onShared, visitor, dayNumber }: { readingId: string; hookTitle: string; images: ShareImages; excerpt?: string; words?: string; onShared?: () => void; visitor?: boolean; dayNumber?: number }) {
  const { t, i18n } = useTranslation();
  const lang: 'en' | 'fr' = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const [code, setCode] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const settings = usePublicSettings();

  useEffect(() => {
    if (visitor) return; // a visitor has no code of their own
    let alive = true;
    api
      .get<{ referralCode?: string | null }>('/api/member/referrals/links')
      .then((r) => alive && setCode(r?.referralCode ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [visitor]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const enc = encodeURIComponent;
  const short = t('dailyShare.short', { heading: dailyShareHeading(lang, dayNumber), title: hookTitle.toUpperCase() });
  const site = (source?: string) => dailyShareLink(origin, readingId, code, lang, source);
  // A visitor shares the WhatsApp community links; a member shares their own website link with their code.
  const groups = dailyGroupLinks(lang, settings.whatsappGroupEnUrl || site('whatsapp-en'), settings.whatsappGroupFrUrl || site('whatsapp-fr'));
  // *bold* is understood by WhatsApp only; elsewhere the capitals carry the emphasis.
  const textFor = (source?: string) => (visitor ? dailyShareGroupText(t, hookTitle, groups, lang, excerpt, { dayNumber, bold: source === 'whatsapp' }) : dailyShareText(t, hookTitle, site(source), excerpt, { lang, dayNumber, bold: source === 'whatsapp' }));
  const text = textFor();
  // For apps that take one link (Facebook, X, Telegram): the visitor's language group, or the member's own link.
  const linkFor = (source: string) => (visitor ? groups.first : site(source));
  const shortFor = visitor ? `${short}\n${groups.second}` : short;
  const square = `/${images.square}`;

  const apps: { key: string; label: string; href: string; tone: string }[] = [
    { key: 'whatsapp', label: 'WhatsApp', href: `https://wa.me/?text=${enc(textFor('whatsapp'))}`, tone: 'bg-[#25D366] text-white' },
    { key: 'facebook', label: 'Facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${enc(linkFor('facebook'))}`, tone: 'bg-[#1877F2] text-white' },
    { key: 'x', label: 'X', href: `https://x.com/intent/post?text=${enc(shortFor)}&url=${enc(linkFor('x'))}`, tone: 'bg-black text-white' },
    { key: 'telegram', label: 'Telegram', href: `https://t.me/share/url?url=${enc(linkFor('telegram'))}&text=${enc(shortFor)}`, tone: 'bg-[#229ED9] text-white' },
    { key: 'threads', label: 'Threads', href: `https://www.threads.net/intent/post?text=${enc(textFor('threads'))}`, tone: 'bg-slate-900 text-white' },
  ];

  function flash(message: string) {
    setNote(message);
    window.setTimeout(() => setNote((n) => (n === message ? null : n)), 4000);
  }

  async function copyText(what: string = text): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(what);
      return true;
    } catch {
      return false;
    }
  }

  async function pictureFile(): Promise<File | null> {
    try {
      const res = await fetch(square);
      if (!res.ok) return null;
      const blob = await res.blob();
      return new File([blob], `the-god-nation-dominion-clinic.jpg`, { type: blob.type || 'image/jpeg' });
    } catch {
      return null;
    }
  }

  async function savePicture(): Promise<boolean> {
    const file = await pictureFile();
    const a = document.createElement('a');
    const url = file ? URL.createObjectURL(file) : square;
    a.href = url;
    a.download = 'the-god-nation-dominion-clinic.jpg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (file) window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return true;
  }

  async function instagram() {
    onShared?.();
    const copied = await copyText(textFor('instagram'));
    await savePicture();
    flash(copied ? t('dailyShare.instagram_done') : t('dailyShare.saved'));
  }

  async function more() {
    onShared?.();
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (!nav.share) {
      flash((await copyText()) ? t('dailyShare.copied') : t('dailyShare.copy_failed'));
      return;
    }
    const file = await pictureFile();
    const withFile: ShareData = file ? { files: [file], text } : { text };
    try {
      await nav.share(file && nav.canShare?.(withFile) ? withFile : { text });
    } catch {
      /* closed without sharing */
    }
  }

  return (
    <section id="daily-share" className="card space-y-3" data-testid="daily-share">
      <h2 className="text-xl font-bold text-brand-900">📤 {t('dailyShare.title')}</h2>
      {words && (
        <p className="rounded-xl border-l-4 border-gold-400 bg-amber-50 px-4 py-3 text-[15px] leading-relaxed text-slate-800" data-testid="daily-share-words">{words}</p>
      )}
      {(!words || code) && <p className="text-sm text-slate-600">{t('dailyShare.hint')}</p>}
      <img src={square} alt="" className="mx-auto w-full max-w-xs rounded-xl shadow" data-testid="daily-share-picture" />
      <p className="whitespace-pre-line rounded-lg bg-slate-50 p-3 text-sm text-slate-700" data-testid="daily-share-text">{text}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {apps.map((a) => (
          <a key={a.key} href={a.href} target="_blank" rel="noopener noreferrer" onClick={() => onShared?.()} className={`rounded-lg px-3 py-2 text-center text-sm font-semibold no-underline ${a.tone}`} data-testid={`daily-share-${a.key}`}>
            {a.label}
          </a>
        ))}
        <button type="button" className="rounded-lg bg-gradient-to-r from-[#F58529] via-[#DD2A7B] to-[#8134AF] px-3 py-2 text-sm font-semibold text-white" onClick={() => void instagram()} data-testid="daily-share-instagram">
          Instagram
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" className="btn-secondary text-sm" onClick={async () => flash((await copyText()) ? t('dailyShare.copied') : t('dailyShare.copy_failed'))} data-testid="daily-share-copy">
          {t('dailyShare.copy')}
        </button>
        <button type="button" className="btn-secondary text-sm" onClick={async () => { await savePicture(); flash(t('dailyShare.saved')); }} data-testid="daily-share-save">
          {t('dailyShare.save')}
        </button>
        <button type="button" className="btn-secondary text-sm" onClick={() => void more()} data-testid="daily-share-more">
          {t('dailyShare.more')}
        </button>
      </div>
      {note && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800" data-testid="daily-share-note">{note}</p>}
    </section>
  );
}
