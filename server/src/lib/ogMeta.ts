// Link previews. When a link is shared in WhatsApp, Facebook, Telegram or
// X, those apps read the page's title, picture and sentence from the first
// HTML they get, without running any scripts. The app's pages are built in
// the browser, so every shared link used to show the same blank card. Here the
// right tags are written into the page before it is sent.

import { googleVerificationTag } from './siteVerification';
import type { NextFunction, Request, Response } from 'express';

type Lang = 'en' | 'fr';
/** The language of a shared link: ?lang=en, ?lang=fr, or neither (then the card shows both languages). */
export type CardLang = Lang | 'both';

export interface PreviewMeta {
  title: string;
  description: string;
  type: 'website' | 'article';
  /** A card picture of its own (a file in the site's public folder, or a path under /api), instead of the usual one. */
  image?: string;
  imageAlt?: string;
  /** The picture is a post's own photo (any size and shape), not one of our 1200x630 cards: do not declare its size. */
  imageIsPhoto?: boolean;
}

const SITE = 'The God Nation';
/** WhatsApp does not show a card picture much bigger than this. */
const WHATSAPP_IMAGE_MAX_BYTES = 300 * 1024;

// The picture of each card (drawn from docs/share-cards/cards.html). WhatsApp keeps a picture it has already
// fetched, so a new design gets new file names rather than replacing these files.
const CARD_IMAGE: Record<CardLang, string> = {
  both: 'share-card.jpg',
  en: 'share-card-en.jpg',
  fr: 'share-card-fr.jpg',
};
const CARD_ALT: Record<CardLang, string> = {
  both: 'The God Nation — Media & Leadership Academy · Académie des médias et du leadership',
  en: 'The God Nation — Media & Leadership Academy',
  fr: 'The God Nation — Académie des médias et du leadership',
};

/** The card picture for a link in this language. */
export function cardImageFile(lang: CardLang): string {
  return CARD_IMAGE[lang];
}

const DEFAULT: Record<CardLang, PreviewMeta> = {
  en: {
    title: 'The God Nation — Media & Leadership Academy',
    description: 'Go into the digital media spaces where billions gather. Make disciples who make disciples, taking the Gospel of the Kingdom to the ends of the earth.',
    type: 'website',
  },
  fr: {
    title: 'The God Nation — Académie des médias et du leadership',
    description: 'Allez dans les espaces des médias numériques où des milliards de personnes se rassemblent. Faites des disciples qui font des disciples, portant ainsi l’Évangile du Royaume jusqu’aux extrémités de la terre.',
    type: 'website',
  },
  both: {
    title: 'The God Nation — Media & Leadership Academy',
    description: 'Académie des médias et du leadership. Make disciples who make disciples · Faites des disciples qui font des disciples.',
    type: 'website',
  },
};

const JOIN: Record<CardLang, PreviewMeta> = {
  en: {
    title: 'Join The God Nation',
    description: 'Join a community of disciples online. Learn, pray and grow together, and be sent to make disciples who make disciples.',
    type: 'website',
  },
  fr: {
    title: 'Rejoignez The God Nation',
    description: 'Rejoignez une communauté de disciples en ligne. Apprenez, priez et grandissez ensemble, et soyez envoyés pour faire des disciples qui font des disciples.',
    type: 'website',
  },
  both: {
    title: 'Join The God Nation · Rejoignez The God Nation',
    description: 'Join a community of disciples online · Rejoignez une communauté de disciples en ligne. Make disciples who make disciples · Faites des disciples qui font des disciples.',
    type: 'website',
  },
};

// The "Congratulations" page for the students who finished the books. No names here: a link preview must never carry them.
const CELEBRATION: Record<CardLang, PreviewMeta> = {
  en: { title: 'Congratulations to our students! 🎉', description: 'They have completed all 15 books of The God Nation Media & Leadership Academy. Come and celebrate with us.', type: 'website', image: 'congratulations-card.jpg', imageAlt: 'Congratulations to our students — The God Nation' },
  fr: { title: 'Félicitations à nos étudiants ! 🎉', description: 'Ils ont terminé les 15 livres de The God Nation — Académie des médias et du leadership. Venez célébrer avec nous.', type: 'website', image: 'congratulations-card.jpg', imageAlt: 'Félicitations à nos étudiants — The God Nation' },
  both: { title: 'Congratulations to our students! · Félicitations à nos étudiants ! 🎉', description: 'They completed all 15 books · Ils ont terminé les 15 livres. Come and celebrate with us · Venez célébrer avec nous.', type: 'website', image: 'congratulations-card.jpg', imageAlt: 'Congratulations · Félicitations — The God Nation' },
};

const JOIN_PATHS = new Set(['/join', '/welcome', '/member/join', '/register']);

export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A plain sentence from page text: markup and extra spaces removed, cut at a word. */
export function excerpt(text: string, max = 180): string {
  const plain = text.replace(/<[^>]*>/g, ' ').replace(/[*_#>`~\[\]]/g, '').replace(/\s+/g, ' ').trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

export function pageSlugOf(path: string): string | null {
  const m = /^\/page\/([a-z0-9-]+)\/?$/.exec(path);
  return m ? m[1] : null;
}

/** /news/post/<id> or /news/announcement/<id>: a post or announcement the central admin shared by link. */
export function newsPathOf(path: string): { kind: 'post' | 'announcement' | 'update'; id: string } | null {
  const m = /^\/news\/(post|announcement|update)\/([A-Za-z0-9-]{1,64})\/?$/.exec(path);
  return m ? { kind: m[1] as 'post' | 'announcement' | 'update', id: m[2] } : null;
}

/** /daily/<id>: a day of the Dominion Clinic shared by a member. */
/** A shared meditation or prayer card: /g/<eventId>. */
export function gatheringPathOf(path: string): string | null {
  const m = /^\/g\/([A-Za-z0-9-]{1,64})\/?$/.exec(path);
  return m ? m[1] : null;
}

export function dailyPathOf(path: string): string | null {
  const m = /^\/daily\/([A-Za-z0-9-]{1,64})\/?$/.exec(path);
  return m ? m[1] : null;
}

export function metaFor(path: string, lang: CardLang, page?: { title: string; text: string; image?: string | null } | null): PreviewMeta {
  if (page) {
    return {
      title: `${page.title} — ${SITE}`,
      description: excerpt(page.text) || DEFAULT[lang].description,
      type: 'article',
      // The post's own picture, when it has one, takes the place of the usual card; with none, the usual card stays.
      ...(page.image ? { image: page.image, imageAlt: page.title, imageIsPhoto: true } : {}),
    };
  }
  const clean = path.replace(/\/+$/, '') || '/';
  if (clean === '/congratulations') return CELEBRATION[lang];
  if (JOIN_PATHS.has(clean)) return JOIN[lang];
  return DEFAULT[lang];
}

/** The page with its title, description and share tags set for this link. Only the page's own path is used for the address, so a referral code in the link is never copied into it. */
export function renderIndexHtml(template: string, opts: { appUrl: string; path: string; lang: CardLang; meta: PreviewMeta; query?: string }): string {
  const { appUrl, path, lang, meta } = opts;
  const base = appUrl.replace(/\/+$/, '');
  const url = `${base}${path === '/' ? '' : path}${opts.query ?? ''}` || base;
  const image = `${base}/${meta.image ?? CARD_IMAGE[lang]}`;
  const pageLang: Lang = lang === 'fr' ? 'fr' : 'en';
  const t = escapeAttr(meta.title);
  const d = escapeAttr(meta.description);
  const tags = [
    `<meta property="og:type" content="${meta.type}" />`,
    `<meta property="og:site_name" content="${SITE}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:url" content="${escapeAttr(url)}" />`,
    `<meta property="og:image" content="${escapeAttr(image)}" />`,
    ...(meta.imageIsPhoto ? [] : [`<meta property="og:image:width" content="1200" />`, `<meta property="og:image:height" content="630" />`, `<meta property="og:image:type" content="image/jpeg" />`]),
    `<meta property="og:image:alt" content="${escapeAttr(meta.imageAlt ?? CARD_ALT[lang])}" />`,
    `<meta property="og:locale" content="${pageLang === 'fr' ? 'fr_FR' : 'en_US'}" />`,
    ...(lang === 'both' ? [`<meta property="og:locale:alternate" content="fr_FR" />`] : []),
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${escapeAttr(image)}" />`,
    `<link rel="canonical" href="${escapeAttr(url)}" />`,
  ].join('\n    ');

  let html = template;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${t}</title>`);
  html = html.replace(/<meta\s+name="description"[\s\S]*?\/>/i, `<meta name="description" content="${d}" />`);
  html = html.replace(/<html lang="[a-z-]*"/i, `<html lang="${pageLang}"`);
  const verification = googleVerificationTag();
  return html.replace(/<\/head>/i, `    ${tags}${verification ? `\n    ${verification}` : ''}\n  </head>`);
}

type Lookup = (slug: string, lang: Lang) => Promise<{ title: string; text: string; image?: string | null; imageBytes?: number | null } | null>;

/** The handler for every page address that is not a file or an API call. */
export function spaHandler(
  template: string,
  appUrl: string,
  findPage: Lookup,
  findShared?: (kind: 'post' | 'announcement' | 'update', id: string, lang: Lang) => Promise<{ title: string; text: string; image?: string | null; imageBytes?: number | null } | null>,
  findDaily?: (id: string, lang: Lang) => Promise<{ title: string; text: string; image?: string | null; imageBytes?: number | null } | null>,
  findGathering?: (id: string, lang: Lang) => Promise<{ title: string; text: string; image?: string | null; imageBytes?: number | null } | null>,
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.path.startsWith('/api')) return next();
      // The link's own language decides the card (WhatsApp says nothing about who will read it).
      const lang: CardLang = req.query.lang === 'fr' ? 'fr' : req.query.lang === 'en' ? 'en' : 'both';
      const slug = pageSlugOf(req.path);
      const news = newsPathOf(req.path);
      const daily = dailyPathOf(req.path);
      const gathering = gatheringPathOf(req.path);
      let page = slug
        ? await findPage(slug, lang === 'fr' ? 'fr' : 'en')
        : news && findShared
          ? await findShared(news.kind, news.id, lang === 'fr' ? 'fr' : 'en')
          : daily && findDaily
            ? await findDaily(daily, lang === 'fr' ? 'fr' : 'en')
            : gathering && findGathering
              ? await findGathering(gathering, lang === 'fr' ? 'fr' : 'en')
              : null;
      // WhatsApp drops a card picture above about 300 KB: for it a bigger photo keeps the usual card, so the card is never left bare.
      if (page?.image && /whatsapp/i.test(req.get('user-agent') ?? '') && (page.imageBytes ?? 0) > WHATSAPP_IMAGE_MAX_BYTES) page = { ...page, image: null };
      // A shared news link keeps its own version in the card's address (?lang and ?v only, never anything else), so a link shared
      // again is read again by WhatsApp and Facebook instead of showing the card they kept from an earlier time.
      let query: string | undefined;
      if (news || daily || gathering) {
        const v = typeof req.query.v === 'string' && /^[a-z0-9]{1,12}$/i.test(req.query.v) ? req.query.v : null;
        const parts = [lang === 'fr' || lang === 'en' ? `lang=${lang}` : null, v ? `v=${v}` : null].filter(Boolean);
        query = parts.length ? `?${parts.join('&')}` : undefined;
      }
      res.set('Content-Type', 'text/html; charset=utf-8');
      res.send(renderIndexHtml(template, { appUrl, path: req.path, lang, meta: metaFor(req.path, lang, page), query }));
    } catch (err) {
      next(err);
    }
  };
}
