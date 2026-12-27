import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { clock } from '../core/chatView';
import { t } from '../core/texts';
import { sizeOfFile } from './media';
import { removeCopies } from './files';
import { pauseVoice } from './voice';

// The recording row that replaces the message bar while a voice message is recorded: a red dot, the time, ✕ to throw it away and ➤
// to send it. The file stays on the phone (the outbox keeps it until it is uploaded), so a recording is never lost to a bad network.

export interface RecordedVoice { uri: string; mimeType: 'audio/mp4'; name: string; size: number; durationMs: number }

const MIN_MS = 1000;

/** `maxMs`: the recording stops there by itself (a teaching is 7 minutes at most). */
export function VoiceRecorder({ onDone, onCancel, maxMs }: { maxMs?: number; onDone: (v: RecordedVoice) => void; onCancel: () => void }) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [seconds, setSeconds] = useState(0);
  const started = useRef(false);
  const finished = useRef(false);

  const finishRef = useRef<(send: boolean) => Promise<void>>(async () => {});
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const permission = await requestRecordingPermissionsAsync();
        if (!permission.granted) {
          Alert.alert(t('microphone'), t('allow_microphone'));
          return onCancel();
        }
        pauseVoice();
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        if (!alive) return;
        recorder.record();
        started.current = true;
      } catch {
        Alert.alert(t('voice_message'), t('record_failed'));
        onCancel();
      }
    })();
    const timer = setInterval(() => {
      const at = recorder.currentTime ?? 0;
      setSeconds(Math.round(at));
      if (maxMs && at * 1000 >= maxMs) void finishRef.current(true);
    }, 250);
    return () => {
      alive = false;
      clearInterval(timer);
      if (started.current && !finished.current) void recorder.stop().catch(() => {});
      void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = async (send: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const lengthMs = Math.round((recorder.currentTime ?? seconds) * 1000);
    try {
      if (started.current) await recorder.stop();
    } catch {
      /* the file is read below anyway */
    }
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    const uri = recorder.uri;
    if (!send || !uri || lengthMs < MIN_MS) {
      if (uri) removeCopies([uri]);
      return onCancel();
    }
    const size = await sizeOfFile(uri);
    if (!size) {
      Alert.alert(t('voice_message'), t('record_not_saved'));
      return onCancel();
    }
    onDone({ uri, mimeType: 'audio/mp4', name: `voice-${Date.now()}.m4a`, size, durationMs: lengthMs });
  };

  finishRef.current = finish;

  return (
    <View style={styles.row}>
      <Pressable onPress={() => void finish(false)} hitSlop={10} style={styles.cancel} accessibilityRole="button" accessibilityLabel={t('throw_away')}>
        <Text style={styles.cancelText}>✕</Text>
      </Pressable>
      <View style={styles.dot} />
      <Text style={styles.time}>{clock(seconds * 1000)}{maxMs ? ` / ${clock(maxMs)}` : ''}</Text>
      <Text style={styles.hint} numberOfLines={1}>{t('recording')}</Text>
      <Pressable onPress={() => void finish(true)} style={styles.send} accessibilityRole="button" accessibilityLabel={t('send_voice')}>
        <Text style={styles.sendText}>➤</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 10, backgroundColor: '#f1f5f9' },
  cancel: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  cancelText: { fontSize: 18, color: '#b91c1c', fontWeight: '700' },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: '#dc2626' },
  time: { fontSize: 18, fontWeight: '700', color: '#0f172a', minWidth: 52 },
  hint: { flex: 1, fontSize: 14, color: '#64748b' },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#16349a', alignItems: 'center', justifyContent: 'center' },
  sendText: { color: '#ffffff', fontSize: 18 },
});
