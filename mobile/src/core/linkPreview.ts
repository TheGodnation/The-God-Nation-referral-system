// The little card under a link in a chat (picture, title, first lines), as on the website (components/LinkPreviewCard).

export interface LinkPreview { url: string; title: string; description: string; image: string | null; site: string }

/** The first web link in a message. A link written between < and > was sent without its card, so it is not counted. */
export function firstUrl(text: string | null | undefined): string | null {
  for (const m of (text ?? '').matchAll(/(<)?(https?:\/\/[^\s<>"']+)(>)?/gi)) {
    if (!m[1]) return m[2]!.replace(/[).,!?;:]+$/, '');
  }
  return null;
}

export function previewOf(v: unknown): LinkPreview | null {
  const p = (v as { preview?: Record<string, unknown> } | null)?.preview;
  if (!p || typeof p.title !== 'string' || !p.title) return null;
  const image = typeof p.image === 'string' && /^https:\/\//i.test(p.image) ? p.image : null;
  return { url: String(p.url ?? ''), title: p.title, description: typeof p.description === 'string' ? p.description : '', image, site: typeof p.site === 'string' ? p.site : '' };
}
