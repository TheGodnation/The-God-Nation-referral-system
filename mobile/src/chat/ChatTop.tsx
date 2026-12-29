import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ChatSync } from '../core/chatSync';
import { cameroonTime, moreLabel, type CoordinatorMessage, type PeopleSummary, type TeachingNow, type TeachingToday } from '../core/chatTop';
import { plural, t } from '../core/texts';
import { Avatar } from './Avatar';

// The top of a group chat, as on the website (components/assembly/GroupPeople, chat/FounderMessageSign, TeachingLiveBanner and
// TeachingTodayStrip): each line shows only when there is something to say.

type Shared = { chatKey: string; sync: ChatSync; origin: string; token: string | null };

/** Asks now, then every so often and when the app comes back to the front. An answer that could not be had keeps what is shown. */
function useAsked<T>(ask: () => Promise<T | undefined>, first: T, every: number, again: unknown): T {
  const [value, setValue] = useState<T>(first);
  useEffect(() => {
    let alive = true;
    const look = () => void ask().then((v) => alive && v !== undefined && setValue(v));
    look();
    const timer = setInterval(look, every);
    const appState = AppState.addEventListener('change', (s) => s === 'active' && look());
    return () => {
      alive = false;
      clearInterval(timer);
      appState.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);
  return value;
}

/** A private message waiting from the National Coordinator, then the faces of the people in the assembly. */
export function ChatPeople({ chatKey, sync, origin, token, onOpenChat, onEveryone }: Shared & { onOpenChat: (key: string) => void; onEveryone: () => void }) {
  const message = useAsked<CoordinatorMessage | null>(() => sync.coordinatorMessage(), null, 60000, chatKey);
  const people = useAsked<PeopleSummary | null>(() => sync.people(chatKey), sync.keptPeople(chatKey), 5 * 60000, chatKey);
  return (
    <>
      {message && (
        <Pressable style={styles.coordinator} onPress={() => onOpenChat(`p:${message.id}`)} accessibilityRole="button" accessibilityLabel={`${t('coord_title', { name: message.name })}. ${t('coord_read')}`}>
          <Avatar name={message.name} url={message.photoUrl} origin={origin} token={token} size={32} />
          <View style={styles.grow}>
            <Text style={styles.strong} numberOfLines={2}>{t('coord_title', { name: message.name })}</Text>
            <Text style={styles.small} numberOfLines={1}>{plural('coord_sub_one', 'coord_sub_other', message.count)}</Text>
          </View>
          <Text style={styles.read}>{t('coord_read')} ›</Text>
        </Pressable>
      )}
      {people && (
        <Pressable style={styles.people} onPress={onEveryone} accessibilityRole="button" accessibilityLabel={t('people_label', { count: String(people.total) })}>
          {people.leaders.map((p, i) => (
            <View key={p.personId} style={[styles.gold, i > 0 && styles.overlap]}>
              <Avatar name={p.name} url={p.photoUrl} origin={origin} token={token} size={28} bare />
            </View>
          ))}
          {people.leaders.length > 0 && people.faces.length > 0 && <View style={styles.divider} />}
          {people.faces.map((p, i) => (
            <View key={p.personId} style={[styles.ring, i > 0 && styles.overlap]}>
              <Avatar name={p.name} url={p.photoUrl} origin={origin} token={token} size={28} bare />
              {p.online && <View style={styles.online} />}
            </View>
          ))}
          {people.more > 0 && <Text style={styles.more} maxFontSizeMultiplier={1.1}>{moreLabel(people.more)}</Text>}
          <View style={styles.grow} />
          <Text style={styles.everyone} maxFontSizeMultiplier={1.2}>{t('people_everyone')} ›</Text>
        </Pressable>
      )}
    </>
  );
}

/** Who is teaching in this group right now (with a way to the first voice message), then who teaches today. */
export function ChatTeaching({ chatKey, sync, origin, token, latestId, onListen }: Shared & { latestId: string | null; onListen: (messageId: string) => void }) {
  // Asked again when a new message comes, so the red line appears with the first voice message.
  const now = useAsked<TeachingNow[]>(() => sync.teachingNow(chatKey), [], 30000, `${chatKey}:${latestId}`);
  const today = useAsked<TeachingToday[]>(() => sync.teachingToday(chatKey), [], 10 * 60000, chatKey);
  return (
    <>
      {now.map((i) => (
        <View key={i.personId} style={styles.now}>
          <Avatar name={i.name} url={i.photoUrl} origin={origin} token={token} size={32} />
          <View style={styles.grow}>
            <Text style={styles.nowTitle} numberOfLines={2}>● {t('teach_now', { name: i.name })}</Text>
            {i.topic && <Text style={styles.small} numberOfLines={1}>{i.topic}</Text>}
          </View>
          <Pressable onPress={() => onListen(i.firstMessageId)} hitSlop={8} style={styles.listen} accessibilityRole="button">
            <Text style={styles.listenText}>{t('teach_listen')}</Text>
          </Pressable>
        </View>
      ))}
      {today.length > 0 && (
        <View style={styles.today}>
          <Text style={styles.todayText}>
            <Text style={styles.bold}>🎓 {t('teach_today')} </Text>
            {today.map((i) => `${t('teach_at', { name: i.name, time: cameroonTime(i.startsAt) })}${i.passed ? ` (${t('teach_earlier')})` : ''}`).join(' · ')}
            <Text style={styles.zone}> ({t('teach_zone')})</Text>
          </Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  bold: { fontWeight: '700' },
  strong: { fontSize: 13, fontWeight: '800', color: '#1e293b' },
  small: { fontSize: 12, color: '#475569' },
  coordinator: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#fffbeb', borderBottomWidth: 2, borderBottomColor: '#fbbf24' },
  read: { backgroundColor: '#16349a', color: '#ffffff', fontSize: 13, fontWeight: '800', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, overflow: 'hidden' },
  people: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, backgroundColor: '#ffffff', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  gold: { borderWidth: 2, borderColor: '#f5b82e', borderRadius: 18, padding: 1, backgroundColor: '#ffffff' },
  ring: { borderWidth: 2, borderColor: '#ffffff', borderRadius: 18 },
  overlap: { marginLeft: -8 },
  divider: { width: 1, height: 24, backgroundColor: '#e2e8f0', marginHorizontal: 6 },
  online: { position: 'absolute', top: -1, right: -1, width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: '#ffffff', backgroundColor: '#10b981' },
  more: { marginLeft: -8, minWidth: 30, height: 30, lineHeight: 26, borderRadius: 15, borderWidth: 2, borderColor: '#ffffff', backgroundColor: '#16349a', color: '#ffffff', fontSize: 10.5, fontWeight: '800', textAlign: 'center', paddingHorizontal: 3, overflow: 'hidden' },
  everyone: { backgroundColor: '#eef2ff', color: '#16349a', fontSize: 12.5, fontWeight: '800', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, overflow: 'hidden' },
  now: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#fef2f2', borderBottomWidth: 1, borderBottomColor: '#fecaca' },
  nowTitle: { fontSize: 14, fontWeight: '700', color: '#b91c1c' },
  listen: { backgroundColor: '#dc2626', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  listenText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  today: { paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#eef2ff', borderBottomWidth: 1, borderBottomColor: '#e0e7ff' },
  todayText: { fontSize: 13.5, color: '#0f2260' },
  zone: { color: '#16349a' },
});
