import { Image, Pressable, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import type { Me } from '../core/chatList';
import { t, type TextKey } from '../core/texts';

// The bottom bar of the app's own Chats page: the same five places and pictures as the website's (components/member/MemberNav.tsx).

const ICONS = { chats: require('../../assets/chats/chats.png'), home: require('../../assets/chats/home.png'), learn: require('../../assets/chats/learn.png'), people: require('../../assets/chats/people.png') } as const;
const ME = { MALE: require('../../assets/chats/brother.png'), FEMALE: require('../../assets/chats/sister.png'), none: require('../../assets/chats/me.png') } as const;
const TABS: { key: keyof typeof ICONS | 'me'; to: string; label: TextKey }[] = [
  { key: 'chats', to: '/member/chats', label: 'tab_chats' },
  { key: 'home', to: '/member/updates', label: 'tab_home' },
  { key: 'learn', to: '/member/learn', label: 'tab_learn' },
  { key: 'people', to: '/member/people', label: 'tab_people' },
  { key: 'me', to: '/member/me', label: 'tab_me' },
];

export function BottomBar({ me, origin, token, unread, onGo, onTop }: { me: Me | null; origin: string; token: string | null; unread: number; onGo: (path: string) => void; onTop: () => void }) {
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {TABS.map((tab) => {
        const on = tab.key === 'chats';
        const photo = tab.key === 'me' && me?.photoUrl && token;
        const picture: ImageSourcePropType = tab.key === 'me' ? (photo ? { uri: `${origin}${me!.photoUrl}`, headers: { Authorization: `Bearer ${token}` } } : ME[me?.sex ?? 'none']) : ICONS[tab.key];
        const size = on ? 34 : 30;
        return (
          <Pressable key={tab.key} onPress={() => (on ? onTop() : onGo(tab.to))} style={styles.tab} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={on && unread > 0 ? `${t(tab.label)}, ${unread}` : t(tab.label)}>
            <View style={styles.iconBox}>
              <Image source={picture} style={{ width: size, height: size, ...(photo ? { borderRadius: size / 2 } : {}) }} />
              {on && unread > 0 && <Text style={styles.count} maxFontSizeMultiplier={1.2}>{unread > 99 ? '99+' : unread}</Text>}
            </View>
            <Text style={[styles.label, on && styles.labelOn]} numberOfLines={2} maxFontSizeMultiplier={1.3}>{t(tab.label)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', backgroundColor: '#ffffff', borderTopWidth: 1, borderTopColor: '#e2e8f0' },
  tab: { flex: 1, alignItems: 'center', paddingTop: 6, paddingBottom: 6, minHeight: 58 },
  iconBox: { height: 36, width: 56, alignItems: 'center', justifyContent: 'flex-end' },
  count: { position: 'absolute', top: -4, right: 0, minWidth: 20, textAlign: 'center', backgroundColor: '#dc2626', color: '#ffffff', fontSize: 11, fontWeight: '800', borderRadius: 10, borderWidth: 2, borderColor: '#ffffff', paddingHorizontal: 3, overflow: 'hidden' },
  label: { fontSize: 11, color: '#64748b', textAlign: 'center', marginTop: 2 },
  labelOn: { color: '#0f2260', fontWeight: '800' },
});
