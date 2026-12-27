import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import type { MyTurn } from '../core/cards';
import type { ChatSync } from '../core/chatSync';
import { clock } from '../core/chatView';
import { t } from '../core/texts';
import type { RecordedVoice } from './VoiceRecorder';
import { playVoice, stopVoice, useVoice } from './voice';

// A member's own next scripture teaching in this assembly: the strip at the top of the chat (only on their own phone), and what to do with a voice
// message just recorded while it is waiting: keep it for its time, or (at the time) send it at once.

/** A shorter voice message is a word to the group, not the teaching: nothing is asked. */
export const TEACHING_FROM_MS = 30_000;

export function useMyTurn(sync: ChatSync, chatKey: string, on: boolean) {
  const [turn, setTurn] = useState<MyTurn | null>(null);
  const load = useCallback(async () => {
    if (!on) return;
    const next = await sync.myTurn(chatKey);
    // Could not be asked (no network): what is on the screen stays.
    if (next !== undefined) setTurn(next);
  }, [sync, chatKey, on]);
  useEffect(() => {
    setTurn(null);
    void load();
    const id = setInterval(() => void load(), 60_000);
    return () => clearInterval(id);
  }, [load]);
  return { turn, reload: load };
}

export function TurnStrip({ turn, sync, onChanged }: { turn: MyTurn; sync: ChatSync; onChanged: () => void }) {
  const [closed, setClosed] = useState(false);
  const mine = useVoice(`turn:${turn.id}`);
  const again = () => Alert.alert('', t('s_delete'), [
    { text: t('cancel'), style: 'cancel' },
    { text: t('s_again'), style: 'destructive', onPress: () => void sync.dropTeaching(turn.id).then((problem) => { if (problem) Alert.alert('', problem); stopVoice(); onChanged(); }) },
  ]);
  return (
    <View style={styles.strip}>
      <Pressable onPress={() => setClosed((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: !closed }}>
        <Text style={styles.kicker}>{t('s_only_you').toUpperCase()}</Text>
        <Text style={styles.scripture} numberOfLines={2}>📖 {turn.scripture}</Text>
        <Text style={styles.line}>{turn.when}</Text>
      </Pressable>
      {!closed && (
        <>
          {turn.guidance ? <Text style={styles.line}>{turn.guidance}</Text> : null}
          {turn.kept ? (
            <>
              <Text style={styles.kept}>✓ {t('s_kept', { length: clock(turn.keptMs), time: turn.time })}</Text>
              <View style={styles.row}>
                <Pressable style={styles.small} onPress={() => void playVoice(`turn:${turn.id}`, '', () => sync.keptTeachingUrl(turn.id))} accessibilityRole="button"><Text style={styles.smallText}>{mine.playing ? '❚❚' : '▶'} {t('s_listen')}</Text></Pressable>
                <Pressable style={styles.small} onPress={again} accessibilityRole="button"><Text style={[styles.smallText, { color: '#b91c1c' }]}>↺ {t('s_again')}</Text></Pressable>
              </View>
            </>
          ) : (
            <Text style={styles.how}>🎙 {t(turn.live ? 's_now' : 's_below')}</Text>
          )}
        </>
      )}
    </View>
  );
}

export function TurnVoiceSheet({ turn, voice, chatKey, sync, onDone, onOrdinary, onClose }: { turn: MyTurn; voice: RecordedVoice; chatKey: string; sync: ChatSync; onDone: (posted: boolean) => void; onOrdinary?: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const file = useRef<RecordedVoice & { storageKey?: string }>({ ...voice });
  const id = `new:${voice.uri}`;
  const mine = useVoice(id);
  const give = async () => {
    setBusy(true);
    setProblem('');
    const r = await sync.giveTeaching(turn.id, chatKey, file.current);
    setBusy(false);
    if ('problem' in r) return setProblem(r.problem);
    stopVoice();
    onDone(r.posted);
  };
  const leave = (then: () => void) => () => { stopVoice(); then(); };
  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => {}}>
      <View style={styles.back}>
        <View style={styles.sheet}>
          <Text style={styles.title}>{t('s_recorded', { length: clock(voice.durationMs) })}</Text>
          <Text style={styles.line}>📖 {turn.scripture}</Text>
          <Pressable style={styles.listen} onPress={() => void playVoice(id, '', async () => voice.uri)} accessibilityRole="button"><Text style={styles.smallText}>{mine.playing ? '❚❚' : '▶'} {t('s_listen')}{mine.id ? `  ${clock(mine.at * 1000)}` : ''}</Text></Pressable>
          {problem ? <Text style={styles.problem} accessibilityRole="alert">{problem}</Text> : null}
          <Pressable style={[styles.give, busy && { opacity: 0.6 }]} disabled={busy} onPress={() => void give()} accessibilityRole="button">
            {busy ? <ActivityIndicator color="#0f2260" /> : <Text style={styles.giveText}>{turn.live ? t('s_send') : t('s_keep', { time: turn.time })}</Text>}
          </Pressable>
          <Pressable style={styles.redo} disabled={busy} onPress={leave(onClose)} accessibilityRole="button"><Text style={styles.redoText}>↺ {t('s_redo')}</Text></Pressable>
          {onOrdinary && <Pressable style={styles.ordinary} disabled={busy} onPress={leave(onOrdinary)} accessibilityRole="button"><Text style={styles.ordinaryText}>{t('s_ordinary')}</Text></Pressable>}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  strip: { backgroundColor: '#fffbeb', borderBottomWidth: 2, borderBottomColor: '#f2c94c', paddingHorizontal: 14, paddingVertical: 9 },
  kicker: { fontSize: 11, fontWeight: '800', color: '#b45309' },
  scripture: { fontSize: 16, fontWeight: '800', color: '#0f2260' },
  line: { fontSize: 14, color: '#334155', marginTop: 1 },
  how: { fontSize: 14, fontWeight: '700', color: '#16349a', marginTop: 3 },
  kept: { fontSize: 14, fontWeight: '700', color: '#047857', marginTop: 3 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  small: { backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 99, paddingHorizontal: 13, paddingVertical: 7 },
  smallText: { fontSize: 14, fontWeight: '700', color: '#16349a' },
  back: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'flex-end', paddingHorizontal: 12, paddingBottom: 64 },
  sheet: { backgroundColor: '#ffffff', borderRadius: 24, padding: 16 },
  title: { fontSize: 19, fontWeight: '800', color: '#0f2260' },
  listen: { alignSelf: 'flex-start', backgroundColor: '#eef4ff', borderRadius: 99, paddingHorizontal: 16, paddingVertical: 9, marginTop: 10 },
  problem: { color: '#b91c1c', fontSize: 14, marginTop: 8 },
  give: { backgroundColor: '#f2c94c', borderRadius: 18, minHeight: 52, alignItems: 'center', justifyContent: 'center', marginTop: 12, paddingHorizontal: 12 },
  giveText: { fontSize: 17, fontWeight: '900', color: '#0f2260', textAlign: 'center' },
  redo: { borderWidth: 2, borderColor: '#cbd5e1', borderRadius: 18, paddingVertical: 12, alignItems: 'center', marginTop: 9 },
  redoText: { fontSize: 15, fontWeight: '700', color: '#334155' },
  ordinary: { paddingVertical: 12, alignItems: 'center', marginTop: 2 },
  ordinaryText: { fontSize: 14, color: '#475569', textDecorationLine: 'underline' },
});
