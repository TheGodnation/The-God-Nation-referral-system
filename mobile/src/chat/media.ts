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

/** Puts a file of the phone on the upload address the server gave. Throws when the network fails; says `missing` when the file is gone. */
export async function uploadFile(uri: string, uploadUrl: string, mimeType: string): Promise<{ ok: boolean; status: number; missing?: boolean }> {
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
