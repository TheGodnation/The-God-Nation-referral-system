import { Directory, File, Paths } from 'expo-file-system';
import type { ShownAttachment } from '../core/chatView';

// The app's own temporary copies: voice recordings, chosen photos and pictures already shown. They live in the app's cache folder; the
// member's gallery is never touched.

const DOCUMENTS = 'ChatDocuments';

const ownCopy = (uri: string) => uri.startsWith('file://') && uri.startsWith(Paths.cache.uri);

/** Removes recordings and photo copies that are no longer needed (sent, or thrown away). */
export function removeCopies(uris: string[]): void {
  for (const uri of uris) {
    if (!ownCopy(uri)) continue;
    try {
      const f = new File(uri);
      if (f.exists) f.delete();
    } catch {
      /* already gone */
    }
  }
}

/** Signing out: every recording, photo copy and kept picture goes. */
export function removeAllCopies(): void {
  for (const name of ['Audio', 'ImagePicker', 'DocumentPicker', DOCUMENTS, 'image_cache', 'image_manager_disk_cache']) {
    try {
      const d = new Directory(Paths.cache, name);
      if (d.exists) d.delete();
    } catch {
      /* not there */
    }
  }
}

/**
 * Opens a document of a chat in the phone's own reader. It is brought onto the phone the first time (into the app's own folder, emptied at
 * sign-out). "failed": it could not be brought; `{ url }`: no app here can read it, the caller may offer its short-lived address.
 */
export async function openDocument(a: ShownAttachment, urlFor: () => Promise<string | null>): Promise<'opened' | 'failed' | { url: string }> {
  try {
    const folder = new Directory(Paths.cache, DOCUMENTS, a.id.replace(/[^A-Za-z0-9-]/g, ''));
    // The name the reader shows; nothing that could point to another folder.
    const name = a.name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/^\.+/, '').slice(-80) || 'document';
    const file = new File(folder, name);
    if (!file.exists) {
      const url = await urlFor();
      if (!url) return 'failed';
      folder.create({ intermediates: true, idempotent: true });
      await File.downloadFileAsync(url, file, { idempotent: true });
    }
    if (!(await file.canPreview({ mimeType: a.mimeType }))) {
      const url = await urlFor();
      return url ? { url } : 'failed';
    }
    await file.preview({ mimeType: a.mimeType });
    return 'opened';
  } catch {
    return 'failed';
  }
}
