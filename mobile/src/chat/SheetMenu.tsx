import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { t } from '../core/texts';

// A short list of choices that slides over the bottom of the chat (what to send, what the ⋮ button offers).

export interface Choice { icon: string; label: string; onPress: () => void }

export function SheetMenu({ title, choices, onClose }: { title?: string; choices: Choice[]; onClose: () => void }) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.back}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('close')} />
        <View style={styles.sheet}>
          {title ? <Text style={styles.title}>{title}</Text> : null}
          {choices.map((c) => (
            <Pressable key={c.label} onPress={() => { onClose(); c.onPress(); }} style={styles.line} accessibilityRole="button">
              <Text style={styles.icon}>{c.icon}</Text>
              <Text style={styles.label}>{c.label}</Text>
            </Pressable>
          ))}
          <Pressable onPress={onClose} style={styles.line} accessibilityRole="button"><Text style={styles.icon}> </Text><Text style={[styles.label, { color: '#64748b' }]}>{t('cancel')}</Text></Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  back: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end', paddingHorizontal: 12, paddingBottom: 64 },
  sheet: { backgroundColor: '#ffffff', borderRadius: 22, padding: 12 },
  title: { fontSize: 14, fontWeight: '700', color: '#475569', paddingHorizontal: 8, paddingBottom: 4 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 13, paddingHorizontal: 8 },
  icon: { fontSize: 20, width: 30, textAlign: 'center' },
  label: { flex: 1, fontSize: 16, fontWeight: '600', color: '#0f172a' },
});
