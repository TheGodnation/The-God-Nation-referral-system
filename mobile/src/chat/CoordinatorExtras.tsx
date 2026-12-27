import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Journey } from '../core/journey';
import { t, type TextKey } from '../core/texts';

// In a member's chat with the National Coordinator, as on the website: a student's journey through the books, the "Yes, I agree" of the
// Leadership Academy, and, until the member has written anything, first sentences that fill the message box. Nothing about payments.

export function JourneyLine({ journey }: { journey: Journey }) {
  return (
    <View style={styles.journey} accessible accessibilityLabel={t('w_journey', { done: String(journey.done), total: String(journey.total) })}>
      <Text style={styles.journeyText}>{t('w_journey', { done: String(journey.done), total: String(journey.total) })}</Text>
      <View style={styles.dots}>
        {Array.from({ length: journey.total }, (_, i) => <View key={i} style={[styles.dot, i < journey.done ? styles.done : journey.current === i + 1 ? styles.now : null]} />)}
      </View>
    </View>
  );
}

export function QuickAsk({ onPick }: { onPick: (words: string) => void }) {
  const items: [TextKey, string][] = [['w_books', t('w_books_text')], ['w_start', t('w_start_text')], ['w_other', '']];
  return (
    <View style={styles.ask}>
      <Text style={styles.askTitle}>{t('w_ask')}</Text>
      <View style={styles.chips}>
        {items.map(([label, words]) => <Pressable key={label} onPress={() => onPick(words)} style={styles.chip} accessibilityRole="button"><Text style={styles.chipText}>{t(label)}</Text></Pressable>)}
      </View>
    </View>
  );
}

export function AgreeBar({ onAgree, onQuestion }: { onAgree: () => Promise<unknown>; onQuestion: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <View style={styles.ask}>
      <View style={styles.chips}>
        <Pressable onPress={() => { setBusy(true); void onAgree().finally(() => setBusy(false)); }} disabled={busy} style={[styles.yes, busy && { opacity: 0.6 }]} accessibilityRole="button"><Text style={styles.yesText}>{t('a_yes')}</Text></Pressable>
        <Pressable onPress={onQuestion} style={styles.chip} accessibilityRole="button"><Text style={styles.chipText}>{t('a_question')}</Text></Pressable>
      </View>
      <Text style={styles.hint}>{t('a_hint')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  journey: { backgroundColor: '#f8fafc', paddingHorizontal: 12, paddingTop: 7, paddingBottom: 9, borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  journeyText: { fontSize: 12, fontWeight: '800', color: '#0f2260', marginBottom: 6 },
  dots: { flexDirection: 'row', gap: 3 },
  dot: { flex: 1, height: 8, borderRadius: 4, backgroundColor: '#e2e8f0' },
  done: { backgroundColor: '#059669' },
  now: { backgroundColor: '#fbbf24' },
  ask: { backgroundColor: '#ffffff', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6 },
  askTitle: { fontSize: 12.5, fontWeight: '700', color: '#64748b', marginBottom: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { maxWidth: '100%', paddingVertical: 8, borderWidth: 1, borderColor: '#b3ccff', backgroundColor: '#eef4ff', borderRadius: 999, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  chipText: { color: '#0f2260', fontSize: 14, fontWeight: '700' },
  yes: { maxWidth: '100%', paddingVertical: 10, backgroundColor: '#047857', borderRadius: 999, paddingHorizontal: 16, minHeight: 46, justifyContent: 'center' },
  yesText: { color: '#ffffff', fontSize: 15.5, fontWeight: '800' },
  hint: { textAlign: 'center', color: '#64748b', fontSize: 12.5, marginTop: 6 },
});
