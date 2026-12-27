import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { SelectionActions } from '../core/selection';
import { t } from '../core/texts';

/** Takes the place of the chat's header while several messages are being chosen. */
export function SelectionBar({ count, actions, onClose, onCopy, onForward, onDelete }: { count: number; actions: SelectionActions; onClose: () => void; onCopy: () => void; onForward: () => void; onDelete: () => void }) {
  return (
    <View style={styles.bar}>
      <Button icon="✕" label={t('cancel')} onPress={onClose} />
      <Text style={styles.count} accessibilityLiveRegion="polite" numberOfLines={1}>{t('selected_n', { count: String(count) })}</Text>
      {actions.copy !== null && <Button icon="📋" label={t('copy')} onPress={onCopy} />}
      {actions.forward && <Button icon="↪️" label={t('forward')} onPress={onForward} />}
      {(actions.hide || actions.everyone) && <Button icon="🗑️" label={t('delete')} onPress={onDelete} />}
    </View>
  );
}
const Button = ({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) => (
  <Pressable onPress={onPress} style={styles.btn} accessibilityRole="button" accessibilityLabel={label}><Text style={styles.icon}>{icon}</Text></Pressable>
);
const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingHorizontal: 6, backgroundColor: '#dbe4ff' },
  count: { flex: 1, fontSize: 17, fontWeight: '700', color: '#0f2260', marginLeft: 4 },
  btn: { width: 46, height: 46, alignItems: 'center', justifyContent: 'center' },
  icon: { fontSize: 20, color: '#0f2260' },
});
