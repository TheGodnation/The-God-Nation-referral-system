import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Application from 'expo-application';
import { ORIGIN } from './config';
import { updateNeed, type UpdateNeed } from './core/appHealth';
import { t } from './core/texts';

// "Please update": the server says which versions are too old (/api/mobile/app-version). A new version is only offered, with "Later"; a
// version that would no longer work must be updated. The test app is never asked: it does not come from Google Play.

const EVERY_MS = 6 * 3600 * 1000;
const isTest = (Application.applicationId ?? '').endsWith('.test');

export function UpdateNotice() {
  const [need, setNeed] = useState<UpdateNeed>('none');
  const [later, setLater] = useState(false);
  useEffect(() => {
    if (isTest || Platform.OS !== 'android') return undefined;
    let last = 0;
    const look = () => {
      if (Date.now() - last < EVERY_MS) return;
      last = Date.now();
      fetch(`${ORIGIN}/api/mobile/app-version`)
        .then((r) => (r.ok ? r.json() : null))
        .then((a) => setNeed(updateNeed(Number(Application.nativeBuildVersion), a)))
        .catch(() => {
          last = 0; // no network: asked again the next time the app comes to the front
        });
    };
    look();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && look());
    return () => sub.remove();
  }, []);
  if (need === 'none' || (need === 'offer' && later)) return null;
  const open = () => {
    const id = Application.applicationId;
    void Linking.openURL(`market://details?id=${id}`).catch(() => Linking.openURL(`https://play.google.com/store/apps/details?id=${id}`).catch(() => {}));
  };
  return (
    <View style={need === 'must' ? styles.all : styles.behind}>
      <View style={styles.card} accessibilityRole="alert">
        <Text style={styles.title}>{t('update_title')}</Text>
        <Text style={styles.text}>{t(need === 'must' ? 'update_must' : 'update_offer')}</Text>
        <Pressable onPress={open} style={styles.btn} accessibilityRole="button"><Text style={styles.btnText}>{t('update_now')}</Text></Pressable>
        {need === 'offer' && <Pressable onPress={() => setLater(true)} style={styles.later} accessibilityRole="button"><Text style={styles.laterText}>{t('update_later')}</Text></Pressable>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  all: { ...StyleSheet.absoluteFill, zIndex: 20, backgroundColor: '#eef2ff', alignItems: 'center', justifyContent: 'center', padding: 24 },
  behind: { ...StyleSheet.absoluteFill, zIndex: 20, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { backgroundColor: '#ffffff', borderRadius: 24, padding: 22, width: '100%', maxWidth: 420 },
  title: { fontSize: 20, fontWeight: '800', color: '#16349a', textAlign: 'center' },
  text: { fontSize: 16, color: '#334155', textAlign: 'center', marginTop: 10, marginBottom: 18, lineHeight: 23 },
  btn: { backgroundColor: '#16349a', borderRadius: 14, paddingVertical: 14, alignItems: 'center' },
  btnText: { color: '#ffffff', fontSize: 17, fontWeight: '800' },
  later: { paddingVertical: 14, alignItems: 'center' },
  laterText: { color: '#475569', fontSize: 16, fontWeight: '700' },
});
