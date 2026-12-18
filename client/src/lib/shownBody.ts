// What a message says on the reader's screen: the translation in their language by default, the original when they tapped
// "Show original". Copying must give exactly this (a French reader copies the French text, an English reader the English text).
const originalShown = new Set<string>();

export function markOriginalShown(id: string, on: boolean): void {
  if (on) originalShown.add(id);
  else originalShown.delete(id);
}

export function bodyAsShown(m: { id: string; body: string | null; translation?: { translatedBody: string } | null }): string | null {
  return m.translation && !originalShown.has(m.id) ? m.translation.translatedBody : m.body;
}
