import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { LinkPreview } from '../core/linkPreview';

// One answer for each link while the app is open, so a chat with the same link many times asks once.
const known = new Map<string, LinkPreview | null>();

/** Nothing shows while it is asked, for a link with no card, or without network: the message stays as it was. */
export function LinkCard({ url, load, onOpen, onHold }: { url: string; load: (url: string) => Promise<LinkPreview | null | undefined>; onOpen: (url: string) => void; onHold: () => void }) {
  const [preview, setPreview] = useState<LinkPreview | null>(() => known.get(url) ?? null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    let alive = true;
    setPreview(known.get(url) ?? null);
    setBroken(false);
    if (!known.has(url)) {
      void load(url).then((p) => {
        if (p === undefined) return; // no network: asked again when the message is next drawn
        known.set(url, p);
        if (alive) setPreview(p);
      });
    }
    return () => {
      alive = false;
    };
  }, [url, load]);
  if (!preview) return null;
  return (
    <Pressable onPress={() => onOpen(url)} onLongPress={onHold} style={styles.card} accessibilityRole="link" accessibilityLabel={preview.title}>
      {preview.image && !broken ? <Image source={{ uri: preview.image }} style={styles.picture} resizeMode="cover" onError={() => setBroken(true)} /> : null}
      <View style={styles.words}>
        {preview.site ? <Text style={styles.site} numberOfLines={1}>{preview.site.toUpperCase()}</Text> : null}
        <Text style={styles.title} numberOfLines={2}>{preview.title}</Text>
        {preview.description ? <Text style={styles.about} numberOfLines={2}>{preview.description}</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { marginTop: 6, width: 250, maxWidth: '100%', borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#e2e8f0', backgroundColor: '#ffffff' },
  picture: { width: '100%', aspectRatio: 1.91, backgroundColor: '#f1f5f9' },
  words: { paddingHorizontal: 10, paddingVertical: 8 },
  site: { fontSize: 10.5, fontWeight: '700', color: '#64748b' },
  title: { fontSize: 13.5, fontWeight: '700', color: '#0f172a' },
  about: { fontSize: 12, color: '#475569' },
});
