/**
 * The day's own words about sharing are the book's "Share:" paragraph ("Do you know someone who…? … you will also receive a crown
 * in Heaven…"). It sits at the end of the day's text; the Share box shows it instead, with the Share buttons under it (decided
 * with the founder on 4 December 2026). Returns the teaching without that paragraph, and the words without their label.
 */
export function splitShareWords(body: string): { teaching: string; words: string } {
  const label = /^\s*\*\*(Share|Partagez)\s*:\s*\*\*\s*/i;
  const lines = body.split('\n');
  const start = lines.findIndex((l) => label.test(l));
  if (start < 0) return { teaching: body, words: '' };
  let end = start + 1;
  while (end < lines.length && lines[end].trim() !== '') end++;
  const words = lines
    .slice(start, end)
    .join(' ')
    .replace(label, '')
    .replace(/\*+/g, '')
    .trim();
  return { teaching: [...lines.slice(0, start), ...lines.slice(end)].join('\n'), words };
}
