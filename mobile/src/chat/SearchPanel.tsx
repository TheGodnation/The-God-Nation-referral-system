import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { ChatSync, Found } from '../core/chatSync';
import { dayLabel, timeLabel } from '../core/chatView';
import { plainText } from '../core/richText';
import { t } from '../core/texts';

/** Looks for words in this chat; a tapped result is shown in its place in the chat. */
export function SearchPanel({ chatKey, sync, onPick, onClose }: { chatKey: string; sync: ChatSync; onPick: (id: string) => void; onClose: () => void }) {
  const [words, setWords] = useState('');
  const [found, setFound] = useState<Found[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const look = async () => {
    const q = words.trim();
    if (q.length < 2 || busy) return;
    setBusy(true);
    setProblem(null);
    const r = await sync.search(chatKey, q);
    setBusy(false);
    if (typeof r === 'string') setProblem(r);
    else setFound(r);
  };
  return (
    <View style={styles.panel}>
      <View style={styles.bar}>
        <Pressable onPress={onClose} hitSlop={12} style={styles.back} accessibilityRole="button" accessibilityLabel={t('close')}><Text style={styles.backText}>←</Text></Pressable>
        <TextInput style={styles.input} value={words} onChangeText={setWords} onSubmitEditing={() => void look()} placeholder={t('search_hint')} placeholderTextColor="#94a3b8" autoFocus returnKeyType="search" maxLength={100} />
        <Pressable onPress={() => void look()} style={styles.go} accessibilityRole="button" accessibilityLabel={t('search')}>{busy ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.goText}>🔍</Text>}</Pressable>
      </View>
      {problem ? <Text style={styles.note}>{problem}</Text> : null}
      <FlatList
        data={found ?? []}
        keyExtractor={(m) => m.id}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={found && !problem ? <Text style={styles.note}>{t('search_none')}</Text> : undefined}
        renderItem={({ item }) => {
          const at = Date.parse(item.createdAt);
          return (
            <Pressable onPress={() => onPick(item.id)} style={styles.row} accessibilityRole="button">
              <Text style={styles.who} numberOfLines={1}>{item.own ? t('you') : item.sender}<Text style={styles.when}>{`  ${dayLabel(at)} ${timeLabel(at)}`}</Text></Text>
              <Text style={styles.words} numberOfLines={3}>{plainText(item.words)}</Text>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: '#ffffff', zIndex: 5 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#cbd5e1' },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 24, color: '#0f172a' },
  input: { flex: 1, minHeight: 44, backgroundColor: '#f1f5f9', borderRadius: 21, paddingHorizontal: 14, fontSize: 16, color: '#0f172a' },
  go: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#16349a', alignItems: 'center', justifyContent: 'center' },
  goText: { fontSize: 17 },
  note: { padding: 20, textAlign: 'center', color: '#64748b', fontSize: 15 },
  row: { paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#e2e8f0' },
  who: { fontSize: 13, fontWeight: '700', color: '#16349a' },
  when: { fontWeight: '400', color: '#64748b' },
  words: { fontSize: 15, color: '#0f172a', marginTop: 2 },
});
