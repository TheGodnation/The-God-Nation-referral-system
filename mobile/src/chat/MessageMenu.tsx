import { useState } from 'react';
import { Alert, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { ServerMessage } from '../core/chatStore';
import { REACTIONS, REPORT_KINDS, reactionsOf, type MessageActions, type ReportKind } from '../core/messageActions';
import { t } from '../core/texts';

// What opens when a finger is held on a message: the six reactions, Reply, Forward, Copy, Edit, Pin, Delete, Report and Block. Report asks for the reason (the
// same five as for a post on the website) and an optional word; the sheet then sits at the top, so the keyboard never covers it.

interface Props {
  message: ServerMessage;
  actions: MessageActions;
  onClose: () => void;
  onReply: () => void;
  onReact: (emoji: string) => void;
  onForward: () => void;
  onEdit: () => void;
  /** Asked once more before it is done. */
  onDelete: (how: 'hide' | 'unsend' | 'remove') => void;
  onPin: (on: boolean) => void;
  /** Start choosing several messages, this one first. */
  onSelect: () => void;
  /** Both answer null when done, or the words to show when not. */
  onReport: (kind: ReportKind, note: string) => Promise<string | null>;
  onBlock: () => Promise<string | null>;
}

export function MessageMenu({ message, actions, onClose, onReply, onReact, onForward, onEdit, onDelete, onPin, onSelect, onReport, onBlock }: Props) {
  const [reporting, setReporting] = useState(false);
  const [kind, setKind] = useState<ReportKind>('IMMORAL');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = reactionsOf(message).find((r) => r.mine)?.emoji;
  const person = actions.person;
  const name = person?.name || t('this_person');

  const sendReport = async () => {
    setBusy(true);
    setProblem(null);
    const error = await onReport(kind, note);
    setBusy(false);
    if (error) return setProblem(error);
    onClose();
    Alert.alert('', t('report_sent'));
  };
  const block = () => {
    onClose();
    Alert.alert(t('block_title', { name }), t('block_body'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('block_yes'), style: 'destructive', onPress: () => void onBlock().then((error) => Alert.alert('', error ?? t('blocked', { name }))) },
    ]);
  };

  const remove = (how: 'hide' | 'unsend' | 'remove') => {
    onClose();
    Alert.alert(t(how), t(`sure_${how}`), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('delete'), style: 'destructive', onPress: () => onDelete(how) },
    ]);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.back, reporting ? styles.atTop : styles.atBottom]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('close')} />
        <View style={styles.sheet}>
          {reporting ? (
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.title}>{t('report')}</Text>
              <Text style={styles.help}>{t('report_help')}</Text>
              {(Object.keys(REPORT_KINDS) as ReportKind[]).map((k) => (
                <Pressable key={k} onPress={() => setKind(k)} style={styles.choice} accessibilityRole="radio" accessibilityState={{ checked: kind === k }}>
                  <View style={[styles.radio, kind === k && styles.radioOn]} />
                  <Text style={styles.choiceText}>{t(`report_${k}`)}</Text>
                </Pressable>
              ))}
              <TextInput style={styles.note} value={note} onChangeText={setNote} placeholder={t('report_note')} placeholderTextColor="#94a3b8" multiline maxLength={900} />
              {problem ? <Text style={styles.problem}>{problem}</Text> : null}
              <View style={styles.buttons}>
                <Pressable onPress={onClose} style={styles.cancel} accessibilityRole="button"><Text style={styles.cancelText}>{t('cancel')}</Text></Pressable>
                <Pressable onPress={() => void sendReport()} disabled={busy} style={[styles.go, busy && { opacity: 0.6 }]} accessibilityRole="button"><Text style={styles.goText}>{busy ? '…' : t('report_send')}</Text></Pressable>
              </View>
            </ScrollView>
          ) : (
            <ScrollView>
              {actions.react && (
                <View style={styles.reactions}>
                  {REACTIONS.map((e) => (
                    <Pressable key={e} onPress={() => { onReact(e); onClose(); }} style={[styles.reaction, mine === e && styles.reactionMine]} accessibilityRole="button" accessibilityLabel={e}>
                      <Text style={styles.reactionText}>{e}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {actions.reply && <Line icon="↩️" label={t('reply')} onPress={() => { onReply(); onClose(); }} />}
              {actions.forward && <Line icon="↪️" label={t('forward')} onPress={() => { onForward(); onClose(); }} />}
              {actions.copy !== null && <Line icon="📋" label={t('copy')} onPress={() => { void Clipboard.setStringAsync(actions.copy!).catch(() => {}); onClose(); }} />}
              {actions.edit && <Line icon="✏️" label={t('edit')} onPress={() => { onEdit(); onClose(); }} />}
              {actions.pin !== null && <Line icon="📌" label={t(actions.pin ? 'pin' : 'unpin')} onPress={() => { onPin(actions.pin === true); onClose(); }} />}
              <Line icon="☑️" label={t('select')} onPress={() => { onSelect(); onClose(); }} />
              {actions.hide && <Line icon="🗑️" label={t('hide')} onPress={() => remove('hide')} />}
              {actions.unsend && <Line icon="🗑️" label={t('unsend')} danger onPress={() => remove('unsend')} />}
              {actions.remove && <Line icon="🗑️" label={t('remove')} danger onPress={() => remove('remove')} />}
              {person && <Line icon="🚩" label={t('report')} onPress={() => setReporting(true)} />}
              {person && <Line icon="🚫" label={t('block', { name })} danger onPress={block} />}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

function Line({ icon, label, onPress, danger = false }: { icon: string; label: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} style={styles.line} accessibilityRole="button">
      <Text style={styles.icon}>{icon}</Text>
      <Text style={[styles.lineText, danger && { color: '#b91c1c' }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', paddingHorizontal: 12 },
  atBottom: { justifyContent: 'flex-end', paddingBottom: 64 },
  atTop: { justifyContent: 'flex-start', paddingTop: 56 },
  sheet: { backgroundColor: '#ffffff', borderRadius: 22, padding: 12, maxHeight: '90%' },
  reactions: { flexDirection: 'row', justifyContent: 'space-between', paddingBottom: 8, marginBottom: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#cbd5e1' },
  reaction: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  reactionMine: { backgroundColor: '#dbe4ff' },
  reactionText: { fontSize: 26 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13, paddingHorizontal: 8 },
  icon: { fontSize: 19, width: 28, textAlign: 'center' },
  lineText: { flex: 1, fontSize: 16, fontWeight: '600', color: '#0f172a' },
  title: { fontSize: 18, fontWeight: '800', color: '#0a1740', paddingHorizontal: 4 },
  help: { fontSize: 14, color: '#475569', marginTop: 4, marginBottom: 6, paddingHorizontal: 4 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 4 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#94a3b8' },
  radioOn: { borderWidth: 6, borderColor: '#16349a' },
  choiceText: { flex: 1, fontSize: 15, color: '#0f172a' },
  note: { minHeight: 64, maxHeight: 110, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 12, padding: 10, fontSize: 15, color: '#0f172a', textAlignVertical: 'top', marginTop: 6 },
  problem: { color: '#b91c1c', fontSize: 14, marginTop: 8 },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 12 },
  cancel: { paddingHorizontal: 18, paddingVertical: 13, borderRadius: 14, borderWidth: 1, borderColor: '#cbd5e1' },
  cancelText: { fontSize: 15, fontWeight: '700', color: '#334155' },
  go: { flex: 1, alignItems: 'center', paddingVertical: 13, borderRadius: 14, backgroundColor: '#16349a' },
  goText: { fontSize: 15, fontWeight: '800', color: '#ffffff' },
});
