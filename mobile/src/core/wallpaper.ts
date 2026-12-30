// The background of the chats, chosen by the organisation on the website (client/src/lib/wallpaper.ts): an uploaded picture, or one of
// five light patterns. The patterns are small pictures kept in the app (assets/wallpaper), repeated over the screen.

export const PRESETS = ['classic', 'sky', 'sage', 'blush', 'sand'] as const;
export type Preset = (typeof PRESETS)[number];
export type Wallpaper = { image: string } | { preset: Preset };

export function wallpaperOf(kept: string | null | undefined): Wallpaper {
  try {
    const w = JSON.parse(kept ?? 'null') as { preset?: unknown; imageUrl?: unknown } | null;
    if (typeof w?.imageUrl === 'string' && /^\/api\/[A-Za-z0-9/?=&_.%-]+$/.test(w.imageUrl)) return { image: w.imageUrl };
    return { preset: PRESETS.find((p) => p === w?.preset) ?? 'classic' };
  } catch {
    return { preset: 'classic' };
  }
}
