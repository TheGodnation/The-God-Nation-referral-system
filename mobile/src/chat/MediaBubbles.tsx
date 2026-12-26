import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { clock, type ShownAttachment } from '../core/chatView';
import { t } from '../core/texts';

// A voice message that plays here and a photo that shows here (and opens full screen). Their addresses are short-lived and come from
// the server one attachment at a time, only when the message comes on screen or is tapped.

type UrlFor = (attachmentId: string) => Promise<string | null>;

// Only one voice message plays at a time.
let current: AudioPlayer | null = null;

export function VoiceBubble({ attachment, urlFor, own }: { attachment: ShownAttachment; urlFor: UrlFor; own: boolean }) {
  const playerRef = useRef<AudioPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // The status hook needs a player from the first render; one without a source is made lazily and replaced on the first tap.
  if (!playerRef.current) playerRef.current = createAudioPlayer(null);
  const player = playerRef.current;
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    return () => {
      if (current === player) current = null;
      try {
        player.remove();
      } catch {
        /* already released */
      }
    };
  }, [player]);

  useEffect(() => {
    if (status.didJustFinish) void player.seekTo(0);
  }, [status.didJustFinish, player]);

  const toggle = async () => {
    setFailed(false);
    if (status.playing) return player.pause();
    if (current && current !== player) current.pause();
    if (!ready) {
      setLoading(true);
      const url = await urlFor(attachment.id);
      setLoading(false);
      if (!url) return setFailed(true);
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
      player.replace(url);
      setReady(true);
    }
    current = player;
    player.play();
  };

  const total = status.duration && status.duration > 0 ? status.duration * 1000 : attachment.durationMs ?? 0;
  const shown = status.playing || status.currentTime > 0 ? status.currentTime * 1000 : total;
  const fraction = total > 0 ? Math.min(1, (status.currentTime * 1000) / total) : 0;

  return (
    <View style={styles.voice}>
      <Pressable onPress={() => void toggle()} style={[styles.play, own && styles.playOwn]} accessibilityRole="button" accessibilityLabel={status.playing ? 'Pause' : 'Play'}>
        {loading ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.playText}>{status.playing ? '❚❚' : '▶'}</Text>}
      </Pressable>
      <View style={styles.voiceBody}>
        <View style={styles.track}><View style={[styles.fill, { width: `${Math.round(fraction * 100)}%` }]} /></View>
        <Text style={styles.voiceTime}>{failed ? t('load_failed') : clock(shown)}</Text>
      </View>
    </View>
  );
}

export function PhotoBubble({ attachment, urlFor }: { attachment: ShownAttachment; urlFor: UrlFor }) {
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void urlFor(attachment.id).then((u) => alive && (u ? setUrl(u) : setFailed(true)));
    return () => {
      alive = false;
    };
  }, [attachment.id, urlFor]);

  const source = url ? { uri: url } : attachment.thumb ? { uri: attachment.thumb } : null;
  return (
    <>
      <Pressable onPress={() => url && setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel={t('photo')}>
        {source ? <Image source={source} style={styles.photo} resizeMode="cover" onError={() => setFailed(true)} /> : <View style={[styles.photo, styles.photoWait]}>{failed ? <Text style={styles.small}>📷 {t('photo')}</Text> : <ActivityIndicator color="#16349a" />}</View>}
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.viewer}>
          {url ? <Image source={{ uri: url }} style={styles.viewerImage} resizeMode="contain" /> : null}
          <Pressable onPress={() => setOpen(false)} style={styles.close} accessibilityRole="button" accessibilityLabel={t('close')}><Text style={styles.closeText}>✕</Text></Pressable>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  voice: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 190 },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#16349a', alignItems: 'center', justifyContent: 'center' },
  playOwn: { backgroundColor: '#15803d' },
  playText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  voiceBody: { flex: 1 },
  track: { height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.15)', overflow: 'hidden' },
  fill: { height: 4, backgroundColor: '#16349a' },
  voiceTime: { fontSize: 12, color: '#475569', marginTop: 4 },
  photo: { width: 220, height: 220, borderRadius: 10, backgroundColor: '#e2e8f0' },
  photoWait: { alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 14, color: '#475569' },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', alignItems: 'center', justifyContent: 'center' },
  viewerImage: { width: '100%', height: '100%' },
  close: { position: 'absolute', top: 40, right: 20, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#ffffff', fontSize: 20 },
});
