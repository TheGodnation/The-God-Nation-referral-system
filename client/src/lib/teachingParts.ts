import { api } from './api';
import { uploadChatFile } from './chatMedia';

// "Keep as a part of a teaching" (in the two-language voice panel of a group): what was recorded is saved as the next part of a
// teaching in parts, to be sent from the list of parts. Uses the same server routes as the profile page.

export const SERIES = '/api/member/teaching-series';

export interface SeriesPartLite {
  id: string;
  partNumber: number;
  languages: ('en' | 'fr')[];
  ready: boolean;
  complete: boolean;
  released: boolean;
}
export interface SeriesLite {
  id: string;
  title: string;
  mode: 'AUTOMATIC' | 'MANUAL';
  status: 'DRAFT' | 'SCHEDULED' | 'RUNNING' | 'DONE';
  releasedCount: number;
  startsAt: string | null;
  gapMinutes: number;
  allGroups: boolean;
  communityIds: string[];
  homeCommunityId: string;
  parts: SeriesPartLite[];
  hasNext: boolean;
}

export async function listMySeries(): Promise<SeriesLite[]> {
  const r = await api.get<{ items: SeriesLite[] }>(SERIES);
  return Array.isArray(r?.items) ? r.items.filter((s) => s && Array.isArray(s.parts)) : [];
}

export interface KeepClip {
  language: 'en' | 'fr';
  blob: Blob;
  fileName: string;
}

/** Saves the recordings as the next part of `series` (a new teaching when `series` is null, for this group first). Returns the teaching and the part number. */
export async function keepAsPart(opts: { series: SeriesLite | null; topic: string; communityId: string; clips: KeepClip[] }): Promise<{ series: SeriesLite; partNumber: number }> {
  const base = opts.series ?? (await api.post<SeriesLite>(SERIES, { title: opts.topic.trim(), mode: 'MANUAL', allGroups: false, communityIds: [opts.communityId] }));
  const upload = `/api/communities/${base.homeCommunityId}/attachments/authorize`;
  const done = [];
  for (const c of opts.clips) {
    const f = await uploadChatFile(upload, c.blob, c.fileName);
    done.push({ language: c.language, storageKey: f.storageKey, mimeType: f.mimeType, byteSize: f.byteSize });
  }
  const next = await api.post<SeriesLite>(`${SERIES}/${base.id}/parts`, { clips: done });
  return { series: next, partNumber: next.parts[next.parts.length - 1]?.partNumber ?? next.parts.length };
}

/** Teachings the author still works on (not finished) first, then the latest finished one. */
export const activeSeries = (all: SeriesLite[]) => all.filter((s) => s.status !== 'DONE');
