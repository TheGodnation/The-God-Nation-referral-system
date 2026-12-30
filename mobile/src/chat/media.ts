import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

// The phone's side of sending a photo: ask for the permission, take or choose the picture, and read its size. Nothing here talks to
// the server (that is chatSync); it only turns a picked picture into the little description the outbox keeps.

export interface PickedPhoto { uri: string; mimeType: string; name: string; size: number }
export type PickResult = { photo: PickedPhoto } | { cancelled: true } | { denied: 'camera' | 'photos' };

/** The size in bytes of a file on the phone (reads it once); null when it cannot be read. */
export async function sizeOfFile(uri: string): Promise<number | null> {
  try {
    const blob = await (await fetch(uri)).blob();
    return blob.size;
  } catch {
    return null;
  }
}

export async function pickPhoto(source: 'camera' | 'library'): Promise<PickResult> {
  const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return { denied: source === 'camera' ? 'camera' : 'photos' };
  // JPEG at good quality, at most about 2000 pixels wide: far below the server's 8 MB limit and quick to send on a slow network.
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, allowsEditing: false };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const asset = res.canceled ? null : res.assets?.[0];
  if (!asset) return { cancelled: true };
  const size = asset.fileSize ?? (await sizeOfFile(asset.uri)) ?? 0;
  const mime = asset.mimeType === 'image/png' || asset.mimeType === 'image/webp' ? asset.mimeType : 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  return { photo: { uri: asset.uri, mimeType: mime, name: `photo-${Date.now()}.${ext}`, size } };
}

/** The most a file may weigh, as the server accepts it (server/src/lib/attachmentPolicy.ts). */
export const MAX_MB = { video: 60, file: 15 } as const;
const VIDEO_TYPES: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };

export interface PickedFile { kind: 'video' | 'file'; uri: string; mimeType: string; name: string; size: number; durationMs: number | null }
export type FileResult = { file: PickedFile } | { cancelled: true } | { denied: 'photos' | 'camera' } | { tooLarge: number };

export async function pickVideo(source: 'camera' | 'library' = 'library'): Promise<FileResult> {
  const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return { denied: source === 'camera' ? 'camera' : 'photos' };
  // Recorded here: two minutes at most, so that it stays within what can be sent.
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync({ mediaTypes: ['videos'], allowsEditing: false, videoMaxDuration: 120 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsEditing: false });
  const asset = res.canceled ? null : res.assets?.[0];
  if (!asset) return { cancelled: true };
  const mimeType = asset.mimeType && VIDEO_TYPES[asset.mimeType] ? asset.mimeType : 'video/mp4';
  const size = asset.fileSize ?? new File(asset.uri).size ?? 0;
  if (size > MAX_MB.video * 1024 * 1024) return { tooLarge: MAX_MB.video };
  const durationMs = asset.duration ? Math.round(asset.duration) : null;
  return { file: { kind: 'video', uri: asset.uri, mimeType, name: `video-${Date.now()}.${VIDEO_TYPES[mimeType]}`, size, durationMs } };
}

export async function pickDocument(): Promise<FileResult> {
  const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
  const asset = res.canceled ? null : res.assets?.[0];
  if (!asset) return { cancelled: true };
  const size = asset.size ?? new File(asset.uri).size ?? 0;
  if (size > MAX_MB.file * 1024 * 1024) return { tooLarge: MAX_MB.file };
  // The server refuses a name with a slash in it, or a very long one.
  const name = (asset.name || 'document.pdf').replace(/[\\/\0]/g, '-').slice(-150);
  return { file: { kind: 'file', uri: asset.uri, mimeType: 'application/pdf', name, size, durationMs: null } };
}

/** Puts a file of the phone on the upload address the server gave. Throws when the network fails; says `missing` when the file is gone. */
export async function uploadFile(uri: string, uploadUrl: string, mimeType: string): Promise<{ ok: boolean; status: number; missing?: boolean }> {
  // A video or document can be large: it goes from the phone's storage straight to the network, never through the app's memory.
  if (!mimeType.startsWith('image/') && !mimeType.startsWith('audio/')) {
    const file = new File(uri);
    if (!file.exists || !file.size) return { ok: false, status: 0, missing: true };
    const r = await file.upload(uploadUrl, { httpMethod: 'PUT', headers: { 'content-type': mimeType } });
    return { ok: r.status >= 200 && r.status < 300, status: r.status };
  }
  let blob: Blob;
  try {
    blob = await (await fetch(uri)).blob();
  } catch {
    return { ok: false, status: 0, missing: true };
  }
  if (blob.size === 0) return { ok: false, status: 0, missing: true };
  const res = await fetch(uploadUrl, { method: 'PUT', headers: { 'content-type': mimeType }, body: blob });
  return { ok: res.ok, status: res.status };
}
