// Makes a shared post's picture the right size for where it is shown. WhatsApp shows a link card's picture only when it is small
// (about 300 KB), and Facebook wants about 1200x630, so the card picture is always exactly that size, whatever the original size or
// shape. The picture is fitted in the middle and the space around it (on the sides of a tall flyer, above and below a wide photo)
// is filled with a soft, blurred copy of the same picture. That blurred space is only half of what fitting the whole picture
// would leave, so the picture shows bigger: a strip of a tall picture is cut, a little from the top (heads and titles stay)
// and more from the bottom; a wide picture loses a strip on each side. The pictures on the shared page
// are scaled down too, so the page opens quickly on a phone.
// The image tool (sharp) is loaded only when needed; if it cannot be loaded the server still runs and the old behaviour is used.

type SharpFactory = (input?: Buffer) => {
  rotate(): ReturnType<SharpFactory>;
  resize(options: { width?: number; height?: number; fit?: 'cover' | 'inside'; withoutEnlargement?: boolean }): ReturnType<SharpFactory>;
  jpeg(options: { quality: number; mozjpeg?: boolean }): ReturnType<SharpFactory>;
  flatten(options: { background: string }): ReturnType<SharpFactory>;
  blur(sigma: number): ReturnType<SharpFactory>;
  modulate(options: { brightness?: number }): ReturnType<SharpFactory>;
  composite(images: { input: Buffer; gravity?: string }[]): ReturnType<SharpFactory>;
  extract(region: { left: number; top: number; width: number; height: number }): ReturnType<SharpFactory>;
  png(): ReturnType<SharpFactory>;
  toBuffer(): Promise<Buffer>;
  metadata(): Promise<{ width?: number; height?: number }>;
};

let loaded: SharpFactory | null | undefined;

async function getSharp(): Promise<SharpFactory | null> {
  if (loaded === undefined) {
    try {
      const mod = (await import('sharp')) as unknown as { default?: SharpFactory };
      loaded = (mod.default ?? (mod as unknown as SharpFactory)) || null;
    } catch {
      loaded = null;
    }
  }
  return loaded;
}

export async function isPhotoResizingAvailable(): Promise<boolean> {
  return (await getSharp()) !== null;
}

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
const CARD_TARGET_BYTES = 280 * 1024;
/** A picture bigger than this is not even opened (it would take too much memory). */
export const MAX_INPUT_BYTES = 25 * 1024 * 1024;

/** Share of the blurred space (left by fitting the whole picture) that is kept: half. */
export const CARD_BLUR_KEPT = 0.5;
/** Of what is cut from a tall picture, this share comes off the top and the rest off the bottom. */
const CUT_FROM_TOP = 0.2;

/**
 * Where the picture goes on the card: its size once scaled (w x h, at least the card in one direction when it is cut) and the
 * part of it that shows (left, top, width, height, in the scaled picture).
 */
export function cardLayout(width: number, height: number) {
  const ratio = width / height;
  let w: number;
  let h: number;
  if (ratio < CARD_WIDTH / CARD_HEIGHT) {
    const fitted = CARD_HEIGHT * ratio;
    w = Math.min(CARD_WIDTH, Math.round(fitted + (CARD_WIDTH - fitted) * (1 - CARD_BLUR_KEPT)));
    h = Math.max(CARD_HEIGHT, Math.round(w / ratio));
  } else {
    const fitted = CARD_WIDTH / ratio;
    h = Math.min(CARD_HEIGHT, Math.round(fitted + (CARD_HEIGHT - fitted) * (1 - CARD_BLUR_KEPT)));
    w = Math.max(CARD_WIDTH, Math.round(h * ratio));
  }
  const shownW = Math.min(w, CARD_WIDTH);
  const shownH = Math.min(h, CARD_HEIGHT);
  return { w, h, left: Math.round((w - shownW) / 2), top: Math.round((h - shownH) * CUT_FROM_TOP), width: shownW, height: shownH };
}

/**
 * The picture as a 1200x630 JPEG of at most about 280 KB, turned the right way up, shown big in the middle on a blurred copy of
 * itself (see cardLayout). Null when it cannot be done.
 */
export async function cardJpeg(input: Buffer): Promise<Buffer | null> {
  const sharp = await getSharp();
  if (!sharp || input.length > MAX_INPUT_BYTES) return null;
  try {
    // The background: the picture stretched over the whole card, blurred and a little darker, so the real picture stands out.
    const background = await sharp(input).rotate().flatten({ background: '#ffffff' }).resize({ width: CARD_WIDTH, height: CARD_HEIGHT, fit: 'cover' }).blur(28).modulate({ brightness: 0.8 }).png().toBuffer();
    // The picture, bigger than "just fits" (half the blurred space), with the strip that does not fit cut off.
    const turned = await sharp(input).rotate().flatten({ background: '#ffffff' }).png().toBuffer();
    const meta = await sharp(turned).metadata();
    if (!meta.width || !meta.height) return null;
    const at = cardLayout(meta.width, meta.height);
    const whole = await sharp(turned).resize({ width: at.w, height: at.h }).extract({ left: at.left, top: at.top, width: at.width, height: at.height }).png().toBuffer();
    let out: Buffer = Buffer.alloc(0);
    for (const quality of [80, 68, 56, 45]) {
      out = await sharp(background).composite([{ input: whole, gravity: 'center' }]).jpeg({ quality, mozjpeg: true }).toBuffer();
      if (out.length <= CARD_TARGET_BYTES) break;
    }
    return out;
  } catch {
    return null;
  }
}

/** The picture scaled to fit 1280 pixels wide at most (never enlarged), as a JPEG, for the shared page. Null when it cannot be done. */
export async function pageJpeg(input: Buffer): Promise<Buffer | null> {
  const sharp = await getSharp();
  if (!sharp || input.length > MAX_INPUT_BYTES) return null;
  try {
    return await sharp(input).rotate().flatten({ background: '#ffffff' }).resize({ width: 1280, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
  } catch {
    return null;
  }
}

/** Like pageJpeg, with the finished picture's width and height (for the website, which reserves the picture's space). */
export async function pageJpegInfo(input: Buffer): Promise<{ bytes: Buffer; width: number; height: number } | null> {
  const bytes = await pageJpeg(input);
  if (!bytes) return null;
  const sharp = await getSharp();
  try {
    const meta = await sharp!(bytes).metadata();
    return meta.width && meta.height ? { bytes, width: meta.width, height: meta.height } : null;
  } catch {
    return null;
  }
}
