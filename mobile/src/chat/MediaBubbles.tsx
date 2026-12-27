import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { createAudioPlayer, setAudioModeAsync, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { clock, sizeLabel, type ShownAttachment } from '../core/chatView';
import { openDocument } from './files';
import { t } from '../core/texts';

// A voice message that plays here and a photo that shows here (and opens full screen). Their addresses are short-lived and come from
// the server one attachment at a time, only when the message comes on screen or is tapped.

type UrlFor = (attachmentId: string) => Promise<string | null>;

// Only one voice message plays at a time.
let current: AudioPlayer | null = null;
const SPEEDS = [1, 1.5, 2];

export function VoiceBubble({ attachment, urlFor, own }: { attachment: ShownAttachment; urlFor: UrlFor; own: boolean }) {
  const playerRef = useRef<AudioPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [speed, setSpeed] = useState(1);
  const width = useRef(0);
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
    player.setPlaybackRate(speed);
  };
  const faster = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    if (ready) player.setPlaybackRate(next);
  };
  /** A tap on the line goes to that moment. */
  const seek = (x: number) => {
    if (ready && width.current > 0 && status.duration > 0) void player.seekTo(Math.max(0, Math.min(1, x / width.current)) * status.duration);
  };

  const total = status.duration && status.duration > 0 ? status.duration * 1000 : attachment.durationMs ?? 0;
  const shown = status.playing || status.currentTime > 0 ? status.currentTime * 1000 : total;
  const fraction = total > 0 ? Math.min(1, (status.currentTime * 1000) / total) : 0;

  return (
    <View style={styles.voice}>
      <Pressable onPress={() => void toggle()} style={[styles.play, own && styles.playOwn]} accessibilityRole="button" accessibilityLabel={t(status.playing ? 'pause' : 'play')}>
        {loading ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.playText}>{status.playing ? '❚❚' : '▶'}</Text>}
      </Pressable>
      <View style={styles.voiceBody}>
        <Pressable onPress={(e) => seek(e.nativeEvent.locationX)} onLayout={(e) => { width.current = e.nativeEvent.layout.width; }} hitSlop={{ top: 12, bottom: 12 }} style={styles.trackTap}>
          <View style={styles.track} pointerEvents="none"><View style={[styles.fill, { width: `${Math.round(fraction * 100)}%` }]} /></View>
        </Pressable>
        <Text style={styles.voiceTime}>{failed ? t('load_failed') : clock(shown)}</Text>
      </View>
      {ready && <Pressable onPress={faster} hitSlop={8} style={styles.speed} accessibilityRole="button" accessibilityLabel={`${t('speed')} ${speed}`}><Text style={styles.speedText}>{speed}×</Text></Pressable>}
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

/** A video: its little picture with ▶; a tap plays it over the whole screen (it comes as it plays, nothing is kept). */
export function VideoBubble({ attachment, urlFor }: { attachment: ShownAttachment; urlFor: UrlFor }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    if (current) current.pause();
    const u = await urlFor(attachment.id);
    setBusy(false);
    if (u) setUrl(u);
    else Alert.alert(t('video'), t('failed_network'));
  };
  const page = url
    ? `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#000}video{width:100%;height:100%}</style><video controls autoplay playsinline src="${url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"></video>`
    : '';
  return (
    <>
      <Pressable onPress={() => void open()} accessibilityRole="button" accessibilityLabel={`${t('play')}: ${t('video')}`}>
        {attachment.thumb ? <Image source={{ uri: attachment.thumb }} style={styles.photo} resizeMode="cover" /> : <View style={[styles.photo, styles.videoWait]} />}
        <View style={styles.videoPlay}>{busy ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.playText}>▶</Text>}</View>
        <Text style={styles.videoInfo}>🎬 {[attachment.durationMs ? clock(attachment.durationMs) : '', sizeLabel(attachment.byteSize)].filter(Boolean).join(' · ')}</Text>
      </Pressable>
      <Modal visible={url !== null} animationType="fade" onRequestClose={() => setUrl(null)}>
        <View style={styles.viewer}>
          {url ? <WebView source={{ html: page }} style={styles.videoView} originWhitelist={['*']} mediaPlaybackRequiresUserAction={false} allowsInlineMediaPlayback allowsFullscreenVideo javaScriptEnabled={false} /> : null}
          <Pressable onPress={() => setUrl(null)} style={styles.close} accessibilityRole="button" accessibilityLabel={t('close')}><Text style={styles.closeText}>✕</Text></Pressable>
        </View>
      </Modal>
    </>
  );
}

/** A document: tapped, it comes onto the phone once and opens in the phone's own reader (also later, without internet). */
export function FileBubble({ attachment, urlFor }: { attachment: ShownAttachment; urlFor: UrlFor }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    if (busy) return;
    setBusy(true);
    const r = await openDocument(attachment, () => urlFor(attachment.id));
    setBusy(false);
    // No app on this phone reads it: the phone's browser is asked instead.
    if (typeof r === 'object') void Linking.openURL(r.url).catch(() => Alert.alert(attachment.name, t('file_failed')));
    else if (r === 'failed') Alert.alert(attachment.name, t('failed_network'));
  };
  const about = [attachment.pageCount ? t('pages', { count: String(attachment.pageCount) }) : '', sizeLabel(attachment.byteSize)].filter(Boolean).join(' · ');
  return (
    <Pressable onPress={() => void open()} style={styles.file} accessibilityRole="button">
      {attachment.thumb ? <Image source={{ uri: attachment.thumb }} style={styles.fileThumb} resizeMode="cover" /> : null}
      <View style={styles.fileRow}>
        {busy ? <ActivityIndicator color="#16349a" /> : <Text style={styles.fileIcon}>📄</Text>}
        <View style={styles.voiceBody}>
          <Text style={styles.fileName} numberOfLines={2}>{attachment.name || t('file')}</Text>
          {about ? <Text style={styles.voiceTime}>{about}</Text> : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  trackTap: { paddingVertical: 6 },
  speed: { minWidth: 38, alignItems: 'center', paddingVertical: 5, borderRadius: 12, backgroundColor: 'rgba(15,23,42,0.08)' },
  speedText: { fontSize: 12, fontWeight: '800', color: '#334155' },
  videoWait: { backgroundColor: '#1e293b' },
  videoPlay: { position: 'absolute', top: 84, left: 84, width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  videoInfo: { position: 'absolute', left: 8, bottom: 8, color: '#ffffff', fontSize: 12, fontWeight: '700', backgroundColor: 'rgba(0,0,0,0.45)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  videoView: { width: '100%', height: '100%', backgroundColor: '#000000', alignSelf: 'stretch' },
  file: { width: 230, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.7)', overflow: 'hidden' },
  fileThumb: { width: '100%', height: 96 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10 },
  fileIcon: { fontSize: 26 },
  fileName: { fontSize: 15, fontWeight: '600', color: '#0f172a' },
  voice: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 190 },
  play: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#16349a', alignItems: 'center', justifyContent: 'center' },
  playOwn: { backgroundColor: '#15803d' },
  playText: { color: '#ffffff', fontSize: 15, fontWeight: '700' },
  voiceBody: { flex: 1 },
  track: { height: 4, borderRadius: 2, backgroundColor: 'rgba(0,0,0,0.15)', overflow: 'hidden' },
  fill: { height: 4, backgroundColor: '#16349a' },
  voiceTime: { fontSize: 12, color: '#475569' },
  photo: { width: 220, height: 220, borderRadius: 10, backgroundColor: '#e2e8f0' },
  photoWait: { alignItems: 'center', justifyContent: 'center' },
  small: { fontSize: 14, color: '#475569' },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', alignItems: 'center', justifyContent: 'center' },
  viewerImage: { width: '100%', height: '100%' },
  close: { position: 'absolute', top: 40, right: 20, width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#ffffff', fontSize: 20 },
});
