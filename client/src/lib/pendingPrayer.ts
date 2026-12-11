import { deleteSaved, getFile, listSaved, saveFile } from './offlineStore';

// A prayed voice that has not reached the server yet (a very poor line) is kept on the phone until it does, even if the app is closed
// and opened again. Never throws.

const key = (ownerId: string, roundId: string) => `prayer-pending:${ownerId}:${roundId}`;

export async function keepPendingPrayer(ownerId: string, eventId: string, roundId: string, blob: Blob, mime: string, durationMs: number): Promise<void> {
  try {
    await saveFile({ key: key(ownerId, roundId), ownerId, kind: 'MEDIA', title: 'prayer', blob, meta: { pendingPrayer: true, eventId, roundId, mime, durationMs } });
  } catch {
    /* the voice is still tried from memory */
  }
}

export async function forgetPendingPrayer(ownerId: string, roundId: string): Promise<void> {
  try {
    await deleteSaved([key(ownerId, roundId)]);
  } catch {
    /* nothing to forget */
  }
}

/** The voices of this gathering still waiting to be sent from this phone. */
export async function pendingPrayersFor(ownerId: string, eventId: string): Promise<{ roundId: string; blob: Blob; mime: string; durationMs: number }[]> {
  try {
    const rows = (await listSaved(ownerId)).filter((r) => r.kind === 'MEDIA' && r.meta?.pendingPrayer === true && r.meta?.eventId === eventId);
    const out: { roundId: string; blob: Blob; mime: string; durationMs: number }[] = [];
    for (const r of rows) {
      const file = await getFile(r.key);
      if (!file) continue;
      out.push({ roundId: String(r.meta?.roundId), blob: file.blob, mime: String(r.meta?.mime ?? file.blob.type), durationMs: Number(r.meta?.durationMs ?? 0) });
    }
    return out;
  } catch {
    return [];
  }
}
