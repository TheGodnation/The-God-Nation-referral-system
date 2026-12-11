// Bringing a recording onto the phone, so playing it starts at once whatever the line is: its bytes are downloaded and played from
// the phone's own memory. Used by the prayer card's players.

/** Whether this phone can play that kind of sound. */
export function canPlayKind(mime: string): boolean {
  try {
    return new Audio().canPlayType(mime) !== '';
  } catch {
    return false;
  }
}

/**
 * The recording brought onto the phone: a link to the copy in the phone's memory, or null when that cannot be done (then it is played
 * from its address, as a voice note would be). onProgress tells how much has come (0 to 99).
 */
export async function bringToPhone(url: string, onProgress?: (percent: number) => void): Promise<string | null> {
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!res.ok) return null;
    const total = Number(res.headers.get('content-length')) || 0;
    const type = res.headers.get('content-type') ?? '';
    if (!res.body || !total || !onProgress) return URL.createObjectURL(await res.blob());
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      onProgress(Math.min(99, Math.round((got / total) * 100)));
    }
    return URL.createObjectURL(new Blob(parts as BlobPart[], { type: type.split(';')[0] }));
  } catch {
    return null;
  }
}
