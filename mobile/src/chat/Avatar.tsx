import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { initials } from '../core/chatView';

/** A person's photo (it needs the phone's sign-in), or the first letters of their name. */
export function Avatar({ name, url, origin, token, size = 30 }: { name: string; url: string | null; origin: string; token: string | null; size?: number }) {
  const [failed, setFailed] = useState(false);
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (url && token && !failed) {
    return <Image source={{ uri: `${origin}${url}`, headers: { Authorization: `Bearer ${token}` } }} style={[styles.avatar, round]} onError={() => setFailed(true)} />;
  }
  return (
    <View style={[styles.avatar, styles.fallback, round]}>
      <Text style={styles.text}>{initials(name)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: { marginRight: 6 },
  fallback: { backgroundColor: '#dbe4ff', alignItems: 'center', justifyContent: 'center' },
  text: { fontSize: 11, fontWeight: '700', color: '#16349a' },
});
