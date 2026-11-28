import type { PrismaClient } from '@prisma/client';
import type { Lang } from './content';
import { BOOKS } from './content';
import type { CatalogBook, Ctx, PublicArticle, PublicBook, PublicTr } from './render';

const MEDIA_URL = /^\/media\/k\/([0-9a-f-]{36})\.(jpg|png|webp)$/;

// Loads what the public may see from the database. The rule lives here and nowhere else:
//   * the article must be PUBLISHED (a person pressed Publish; not DRAFT, REVIEW, SCHEDULED or ARCHIVED), and
//   * every language version that has been written is included. The founder decided (22 Nov 2026) that a version is posted
//     whether or not a person has reviewed it yet; review stays available (reviewedAt) and is shown in the admin tools.
// Only public fields are selected, so nothing private can reach a page by accident.

interface FaqItem { q: string; a: string }
function faqOf(v: unknown): FaqItem[] | null {
  if (!Array.isArray(v)) return null;
  const out = v.filter((x): x is FaqItem => !!x && typeof (x as FaqItem).q === 'string' && typeof (x as FaqItem).a === 'string' && (x as FaqItem).q.trim() !== '' && (x as FaqItem).a.trim() !== '');
  return out.length ? out : null;
}

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** The same book, by title: equal, or one contains the other (a long enough title, so "Book One: The Restoration of Dominion" still matches). */
function sameBook(site: { en: string; fr: string }, app: { titleEn: string; titleFr: string | null }): boolean {
  const pairs: [string, string][] = [[norm(site.en), norm(app.titleEn)], [norm(site.fr), norm(app.titleFr)]];
  return pairs.some(([a, b]) => a && b && (a === b || (Math.min(a.length, b.length) >= 12 && (a.includes(b) || b.includes(a)))));
}

/**
 * The chapters (and their summaries) the app holds for the books shown on the public site. Matched by title;
 * a book the app does not hold yet simply shows no chapters. Only titles and summaries are read: never the book.
 */
async function loadBooks(db: Pick<PrismaClient, 'libraryBook'>): Promise<PublicBook[]> {
  try {
    const rows = await db.libraryBook.findMany({
      where: { kind: 'TRAINING' },
      select: { titleEn: true, titleFr: true, chapters: { orderBy: { order: 'asc' }, select: { titleEn: true, titleFr: true, summaryEn: true, summaryFr: true } } },
    });
    return BOOKS.flatMap((b) => {
      const row = rows.find((r) => sameBook(b.title, r));
      return row && row.chapters.length ? [{ key: b.key, chapters: row.chapters }] : [];
    });
  } catch {
    return []; // the pages still work without the chapters
  }
}

/**
 * The short introduction of a book for the website, from the description the app shows on the book's page: its opening promise
 * ("After reading this book, you…", written in italics) or else its first paragraph, without the formatting marks, cut to a few lines.
 */
export function bookIntro(description: string | null | undefined, max = 240): string {
  const text = (description ?? '').trim();
  if (!text) return '';
  const first = text.split(/\n\s*\n/)[0].trim();
  const plain = first
    .split('\n')
    .map((line) => line.replace(/^\s*#{1,6}\s*/, '').replace(/^\s*[-*•]\s+/, ''))
    .join(' ')
    .replace(/\*\*|__|[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (plain.length <= max) return plain;
  const cut = plain.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30)).replace(/[,;:.\s]+$/, '')}…`;
}

/** A title without its "Book One:" / "Livre 2 :" start (the list already shows the book's number). */
const bareTitle = (t: string | null | undefined) => (t ?? '').replace(/^\s*(book|livre)\s+[\p{L}\d-]+\s*[:.\-–—]\s*/iu, '').trim();

/** Every Leadership Academy book, in its order, with its titles, short introductions and covers. Nothing (an empty list) if the library cannot be read. */
async function loadCatalogue(db: Pick<PrismaClient, 'libraryBook'>): Promise<CatalogBook[]> {
  try {
    const rows = await db.libraryBook.findMany({
      where: { kind: 'TRAINING', trainingOrder: { not: null } },
      orderBy: { trainingOrder: 'asc' },
      select: { id: true, trainingOrder: true, titleEn: true, titleFr: true, descriptionEn: true, descriptionFr: true, coverVersion: true, coverFrVersion: true },
    });
    return rows.map((r, i) => ({
      id: r.id,
      order: r.trainingOrder ?? i + 1,
      title: { en: bareTitle(r.titleEn), fr: bareTitle(r.titleFr) },
      intro: { en: bookIntro(r.descriptionEn), fr: bookIntro(r.descriptionFr) },
      cover: {
        en: r.coverVersion ? `/site-books/${r.id}/cover?v=${encodeURIComponent(r.coverVersion)}` : null,
        fr: r.coverFrVersion ? `/site-books/${r.id}/cover?lang=fr&v=${encodeURIComponent(r.coverFrVersion)}` : null,
      },
    }));
  } catch {
    return [];
  }
}

export async function loadPublicContext(db: Pick<PrismaClient, 'knowledgeArticle' | 'knowledgeMedia' | 'libraryBook'>): Promise<Ctx> {
  const rows = await db.knowledgeArticle.findMany({
    where: { status: 'PUBLISHED', publishedAt: { not: null, lte: new Date() }, translations: { some: {} } },
    orderBy: { publishedAt: 'desc' },
    select: {
      id: true, divisionKey: true, publishedAt: true, updatedAt: true,
      featuredImageUrl: true, featuredImageAltEn: true, featuredImageAltFr: true,
      author: { select: { name: true, bioEn: true, bioFr: true } },
      translations: {
        select: { lang: true, slug: true, title: true, summary: true, body: true, seoTitle: true, seoDescription: true, readingMinutes: true, faq: true },
      },
      relatedTo: { select: { toId: true } },
    },
  });
  // Sizes of the pictures we host, so the page can reserve their space (nothing jumps while loading).
  const ids = rows.map((r) => MEDIA_URL.exec(r.featuredImageUrl ?? '')?.[1]).filter((x): x is string => Boolean(x));
  const sizes = new Map<string, { w: number; h: number }>();
  if (ids.length) for (const m of await db.knowledgeMedia.findMany({ where: { id: { in: ids } }, select: { id: true, width: true, height: true } })) sizes.set(m.id, { w: m.width, h: m.height });
  const articles: PublicArticle[] = rows.map((r) => {
    const tr: Partial<Record<Lang, PublicTr>> = {};
    for (const t of r.translations) {
      tr[t.lang as Lang] = { slug: t.slug, title: t.title, summary: t.summary, body: t.body, seoTitle: t.seoTitle, seoDescription: t.seoDescription, readingMinutes: t.readingMinutes, faq: faqOf(t.faq) };
    }
    return {
      id: r.id,
      divisionKey: r.divisionKey,
      publishedAt: r.publishedAt!,
      // The page's "updated" date is the latest change to the article or any approved version.
      updatedAt: r.updatedAt,
      authorName: r.author?.name ?? null,
      authorBio: { en: r.author?.bioEn ?? null, fr: r.author?.bioFr ?? null },
      imageUrl: r.featuredImageUrl,
      imageSize: sizes.get(MEDIA_URL.exec(r.featuredImageUrl ?? '')?.[1] ?? ''),
      imageAlt: { en: r.featuredImageAltEn, fr: r.featuredImageAltFr },
      tr,
      relatedIds: r.relatedTo.map((x) => x.toId),
    };
  });
  return { articles, books: await loadBooks(db), catalogue: await loadCatalogue(db) };
}
