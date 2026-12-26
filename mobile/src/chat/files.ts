import { Directory, File, Paths } from 'expo-file-system';

// The app's own temporary copies: voice recordings, chosen photos and pictures already shown. They live in the app's cache folder; the
// member's gallery is never touched.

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
  for (const name of ['Audio', 'ImagePicker', 'image_cache', 'image_manager_disk_cache']) {
    try {
      const d = new Directory(Paths.cache, name);
      if (d.exists) d.delete();
    } catch {
      /* not there */
    }
  }
}
