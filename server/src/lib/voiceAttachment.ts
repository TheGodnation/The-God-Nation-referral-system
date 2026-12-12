import { z } from 'zod';
import type { Request, Response } from 'express';
import { ATTACHMENT_MIME_LIMITS } from './attachmentPolicy';
import { createDownloadUrl, createUploadUrl, headObject, isStorageConfigured } from './storage';
import { generateUpdatePhotoStorageKey, isStorageKeyForUpdatePhoto } from './updates';

// A voice recording with a Home post, a comment or a prayer request (decided by the central admin on 12 December 2026): the
// phone records, asks for an upload link, puts the file in storage, then sends its reference with the text. Kept under the same
// per-person "updates/<personId>/…" keys as the post photos.

export const MAX_VOICE_MS = 10 * 60 * 1000;

const isAudio = (mime: string) => mime.startsWith('audio/') && ATTACHMENT_MIME_LIMITS[mime] !== undefined;

export const voiceRefSchema = z.object({
  storageKey: z.string().min(1).max(300),
  mimeType: z.string().min(1).max(100),
  byteSize: z.number().int().positive(),
  durationMs: z.number().int().min(0).max(MAX_VOICE_MS),
});
export type VoiceRef = z.infer<typeof voiceRefSchema>;

const authorizeSchema = z.object({ mimeType: z.string().min(1), byteSize: z.number().int().positive() });

/** POST …/voice/authorize: an upload link for a recording of this person. */
export async function authorizeVoiceUpload(req: Request, res: Response, personId: string) {
  const parsed = authorizeSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid recording.' });
  const mimeType = parsed.data.mimeType.split(';')[0]!.trim();
  if (!isAudio(mimeType)) return res.status(400).json({ error: 'This recording cannot be sent.', code: 'UNSUPPORTED_TYPE' });
  if (parsed.data.byteSize > ATTACHMENT_MIME_LIMITS[mimeType]!) return res.status(400).json({ error: 'This recording is too long.', code: 'TOO_LARGE' });
  if (!isStorageConfigured()) return res.status(503).json({ error: 'Recordings cannot be sent right now.', code: 'STORAGE_UNAVAILABLE' });
  const storageKey = generateUpdatePhotoStorageKey(personId);
  const { url, expiresAt } = await createUploadUrl({ storageKey, mimeType });
  return res.json({ storageKey, uploadUrl: url, expiresAt });
}

/** The fields to save for a recording sent with the text, or an error to show (it must be this person's, and really in storage). */
export async function checkedVoice(ref: VoiceRef | undefined, personId: string): Promise<{ data: Record<string, unknown> } | { error: string }> {
  if (!ref) return { data: {} };
  const mimeType = ref.mimeType.split(';')[0]!.trim();
  if (!isStorageKeyForUpdatePhoto(ref.storageKey, personId) || !isAudio(mimeType) || ref.byteSize > ATTACHMENT_MIME_LIMITS[mimeType]!) {
    return { error: 'Invalid recording.' };
  }
  if (!isStorageConfigured()) return { error: 'Recordings cannot be sent right now.' };
  const head = await headObject({ storageKey: ref.storageKey });
  if (!head || head.contentLength !== ref.byteSize) return { error: 'The recording could not be checked. Please try again.' };
  return { data: { voiceStorageKey: ref.storageKey, voiceMimeType: mimeType, voiceByteSize: ref.byteSize, voiceDurationMs: ref.durationMs } };
}

/** What the app gets for a saved recording (null when there is none). */
export function voiceView(row: { voiceStorageKey: string | null; voiceByteSize: number | null; voiceDurationMs: number | null }, url: string) {
  return row.voiceStorageKey ? { url, byteSize: row.voiceByteSize ?? 0, durationMs: row.voiceDurationMs ?? 0 } : null;
}

/** Sends the listener to a short-lived link of the recording. */
export async function redirectToVoice(res: Response, storageKey: string | null) {
  if (!storageKey || !isStorageConfigured()) return res.status(404).json({ error: 'Not found.' });
  const { url } = await createDownloadUrl({ storageKey });
  res.setHeader('Cache-Control', 'private, max-age=3600');
  return res.redirect(302, url);
}
