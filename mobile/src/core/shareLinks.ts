/** The link of a shared meditation or prayer, as the website makes it (components/chat/GatheringShare): whoever registers through it is the sharer's invite. */
export function gatheringLink(origin: string, eventId: string, code: string | null, lang: 'en' | 'fr'): string {
  const query = [code ? `ref=${encodeURIComponent(code)}` : '', lang === 'fr' ? 'lang=fr' : '', 'utm_source=app'].filter(Boolean).join('&');
  return `${origin}/g/${encodeURIComponent(eventId)}?${query}`;
}
