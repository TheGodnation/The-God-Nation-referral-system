import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import type { ServerMessage } from '../core/chatStore';
import type { ChatSync } from '../core/chatSync';
import { kindOf } from '../core/chatKey';
import { MAX_TARGETS, toggleTarget, type ForwardTarget } from '../core/forward';
import { t } from '../core/texts';
import { Avatar } from './Avatar';

// "Forward to…": choose up to five chats (assemblies and private chats, the ones used last first) and send a copy of the message.
// It fills the screen from the top, so the keyboard of the search box only covers the end of the list.

interface Props {
  chatKey: string;
  /** One message, or several together (oldest first). */
  messages: ServerMessage[];
  sync: ChatSync;
  origin: string;
  token: string | null;
  onClose: () => void;
}

export function ForwardSheet({ chatKey, messages, sync, origin, token, onClose }: Props) {
  const [chats, setChats] = useState<ForwardTarget[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [canHideLabel, setCanHideLabel] = useState(false);
  const [mark, setMark] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const own = messages.every((m) => (m as Record<string, unknown>).isOwn === true);

  const load = useCallback(async () => {
    setFailed(false);
    const r = await sync.forwardChoices();
    if (!r) return setFailed(true);
    setChats(r.targets);
    setCanHideLabel(r.canHideLabel);
  }, [sync]);
  useEffect(() => void load(), [load]);

  const send = async () => {
    setSending(true);
    setProblem(null);
    const error = await sync.forward(chatKey, messages.map((m) => m.id), picked, canHideLabel && !own ? mark : undefined);
    setSending(false);
    if (error) return setProblem(error);
    onClose();
    Alert.alert('', t(picked.length === 1 ? 'forwarded_one' : 'forwarded_other', { count: String(picked.length) }));
  };

  const shown = (chats ?? []).filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.page}>
        <View style={styles.top}>
          <Pressable onPress={onClose} hitSlop={12} style={styles.close} accessibilityRole="button" accessibilityLabel={t('close')}><Text style={styles.closeText}>✕</Text></Pressable>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{t('forward_title')}</Text>
            <Text style={styles.hint}>{t('forward_hint', { max: String(MAX_TARGETS) })}</Text>
          </View>
          <Pressable onPress={() => void send()} disabled={sending || picked.length === 0} style={[styles.send, (sending || picked.length === 0) && { opacity: 0.4 }]} accessibilityRole="button">
            <Text style={styles.sendText}>{sending ? '…' : `${t('send')}${picked.length ? ` (${picked.length})` : ''}`}</Text>
          </Pressable>
        </View>
        {problem ? <Text style={styles.problem}>{problem}</Text> : null}
        {canHideLabel && own ? <Text style={styles.note}>{t('forward_own_note')}</Text> : null}
        {canHideLabel && !own ? (
          <View style={styles.markRow}>
            <Text style={styles.markText}>{t('forward_mark')}</Text>
            <Switch value={mark} onValueChange={setMark} />
          </View>
        ) : null}
        <TextInput style={styles.search} value={filter} onChangeText={setFilter} placeholder={t('search_chats')} placeholderTextColor="#94a3b8" />
        {failed ? (
          <View style={styles.centre}>
            <Text style={styles.note}>{t('no_connection')}</Text>
            <Pressable onPress={() => void load()} style={styles.send} accessibilityRole="button"><Text style={styles.sendText}>{t('try_again')}</Text></Pressable>
          </View>
        ) : !chats ? (
          <View style={styles.centre}><ActivityIndicator size="large" color="#16349a" /></View>
        ) : (
          <FlatList
            data={shown}
            keyExtractor={(c) => c.key}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 48 }}
            ListEmptyComponent={<Text style={styles.note}>{t('no_chats')}</Text>}
            renderItem={({ item }) => {
              const on = picked.includes(item.key);
              const full = !on && picked.length >= MAX_TARGETS;
              return (
                <Pressable onPress={() => setPicked((p) => toggleTarget(p, item.key))} disabled={full} style={[styles.row, full && { opacity: 0.4 }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                  <Avatar name={item.name} url={item.photoUrl} origin={origin} token={token} size={40} />
                  <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
                  {kindOf(item.key) === 'group' ? <Text style={styles.group}>👥 {t('group')}</Text> : null}
                  <View style={[styles.box, on && styles.boxOn]}><Text style={styles.tick}>{on ? '✓' : ''}</Text></View>
                </Pressable>
              );
            }}
          />
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#ffffff', paddingTop: 40 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#cbd5e1' },
  close: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  closeText: { fontSize: 20, color: '#334155' },
  title: { fontSize: 18, fontWeight: '800', color: '#0a1740' },
  hint: { fontSize: 13, color: '#64748b' },
  send: { backgroundColor: '#16349a', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 11 },
  sendText: { color: '#ffffff', fontWeight: '800', fontSize: 15 },
  problem: { color: '#b91c1c', fontSize: 14, paddingHorizontal: 16, paddingTop: 10 },
  note: { color: '#64748b', fontSize: 14, paddingHorizontal: 16, paddingTop: 10, textAlign: 'center' },
  markRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingTop: 8 },
  markText: { flex: 1, fontSize: 14, color: '#334155' },
  search: { margin: 12, borderRadius: 22, borderWidth: 1, borderColor: '#cbd5e1', paddingHorizontal: 16, paddingVertical: 9, fontSize: 15, color: '#0f172a' },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 9, gap: 6 },
  name: { flex: 1, fontSize: 16, fontWeight: '600', color: '#0f172a' },
  group: { fontSize: 12, color: '#64748b' },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: '#94a3b8', alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  boxOn: { backgroundColor: '#16349a', borderColor: '#16349a' },
  tick: { color: '#ffffff', fontSize: 14, fontWeight: '800' },
});
