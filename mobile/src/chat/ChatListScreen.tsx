import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Image, ImageBackground, Platform, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { founderMessage, greeting, isHeadquarters, lastLine, listRows, listTime, nameOf, newLabel, number, rowKey, unreadIn, type GroupMeta, type LastMessage, type ListRow, type Me, type Membership, type Metas, type PrivateChat } from '../core/chatList';
import { privateKey } from '../core/chatKey';
import type { ChatStore } from '../core/chatStore';
import { tickOf, tickText } from '../core/chatView';
import type { ListSync } from '../core/listSync';
import type { LiveLine } from '../core/liveLine';
import { getLang, t } from '../core/texts';
import { Avatar } from './Avatar';
import { BottomBar } from './BottomBar';

// The Chats page on the app's own screen, drawn like the website's page: the banner, the assemblies, the private messages. It opens at
// once from what the phone kept, also without internet. What it does not have (teachings of the day, announcements, the payment desk) is
// one touch away on the website's page. The server can send everybody back to the website's page (NATIVE_CHAT_LIST=off).

const BLUE = '#16349a';
const NAVY = '#0f2260';
const GREEN = '#059669';
const serif = Platform.select({ android: 'serif', default: 'Georgia' });

interface Props {
  origin: string;
  store: ChatStore;
  sync: ListSync;
  live: LiveLine;
  me: Me | null;
  bell: number;
  /** This page is really in front (no chat over it). */
  active: boolean;
  askForNotifications: boolean;
  onAskNotifications: () => void;
  accessToken: () => Promise<string | null>;
  onOpenChat: (key: string) => void;
  onOpenPage: (path: string) => void;
}

export function ChatListScreen({ origin, store, sync, live, me, bell, active, askForNotifications, onAskNotifications, accessToken, onOpenChat, onOpenPage }: Props) {
  const [groups, setGroups] = useState<Membership[] | null>(() => sync.keptGroups());
  const [metas, setMetas] = useState<Metas>(() => sync.keptMetas());
  const [chats, setChats] = useState<PrivateChat[] | null>(() => sync.keptChats()?.items ?? null);
  const [older, setOlder] = useState<PrivateChat[]>([]);
  const [total, setTotal] = useState(() => sync.keptChats()?.total ?? 0);
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const pages = useRef(1);
  const list = useRef<FlatList<ListRow> | null>(null);
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const tokenOf = useRef(accessToken);
  tokenOf.current = accessToken;

  const each = useCallback((id: string, meta: GroupMeta) => setMetas((m) => ({ ...m, [id]: meta })), []);
  const loadChats = useCallback(async () => {
    const page = await sync.chats();
    if (!page) return;
    setChats(page.items);
    setTotal(page.total);
  }, [sync]);
  const loading = useRef(false);
  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      setToken(await tokenOf.current());
      const [found] = await Promise.all([sync.groups(), loadChats()]);
      if (found) setGroups(found);
      await sync.metas((found ?? groupsRef.current ?? []).filter((m) => m.status === 'ACTIVE').map((m) => m.communityId), each);
    } finally {
      loading.current = false;
    }
  }, [sync, loadChats, each]);

  // In front: ask now, again when something happens on the live line, and now and then in any case. Behind a chat: nothing is asked.
  useEffect(() => {
    if (!active) return undefined;
    void load();
    const waiting = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = (what: string) => {
      waiting.add(what);
      // A burst of messages is one question, not one for each.
      timer ??= setTimeout(() => {
        timer = undefined;
        const now = [...waiting];
        waiting.clear();
        if (now.includes('*')) return void load();
        if (now.includes('private')) void loadChats();
        const ids = now.filter((x) => x !== 'private');
        if (ids.length) void sync.metas(ids, each);
      }, 400);
    };
    const stop = live.onPoke((p) => {
      if (p.k === '*') soon('*');
      else if (p.k === 'p') soon('private');
      else if (p.k === 'g') soon(p.id);
    });
    live.start();
    const slow = setInterval(() => void load(), 60000);
    const app = AppState.addEventListener('change', (s) => s === 'active' && void load());
    return () => {
      stop();
      live.stop();
      clearTimeout(timer);
      clearInterval(slow);
      app.remove();
    };
  }, [active, live, load, loadChats, sync, each]);

  const all = useMemo(() => {
    const first = chats ?? [];
    const have = new Set(first.map((c) => c.id));
    return chats === null ? null : [...first, ...older.filter((c) => !have.has(c.id))];
  }, [chats, older]);
  const state = useMemo(() => ({ groups, metas, chats: all, total, open, askForNotifications }), [groups, metas, all, total, open, askForNotifications]);
  const rows = useMemo(() => listRows(state), [state]);
  const unread = unreadIn(state);

  const showOlder = async () => {
    if (loadingOlder) return;
    setLoadingOlder(true);
    const page = await sync.chats(pages.current + 1);
    setLoadingOlder(false);
    if (!page) return Alert.alert('', t('failed_network'));
    pages.current += 1;
    setOlder((o) => [...o, ...page.items]);
    setTotal(page.total);
  };
  const readAll = () =>
    Alert.alert(t('mark_all_ask'), t('mark_all_hint'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('mark_all_yes'), onPress: () => void sync.readAll().then((ok) => (ok ? load() : Alert.alert('', t('failed_network')))) },
    ]);
  const jump = (to: 'groups' | 'private') => {
    const index = rows.findIndex((r) => r.type === 'heading' && r.which === to);
    if (index >= 0) list.current?.scrollToIndex({ index, animated: true });
  };
  const hq = (groups ?? []).find((g) => g.generation === 0);

  const draw = ({ item: r }: { item: ListRow }) => {
    switch (r.type) {
      case 'hero':
        return <Hero me={me} bell={bell} home={hq ? metas[hq.communityId] : undefined} message={founderMessage(all ?? [])} origin={origin} token={token} onOpenChat={onOpenChat} onBell={() => onOpenPage('/member/chats?web=1&bell=1')} />;
      case 'notify':
        return (
          <View style={styles.notify}>
            <Text style={styles.notifyText}>{t('notify_ask')}</Text>
            <Pressable onPress={onAskNotifications} style={styles.notifyBtn} accessibilityRole="button"><Text style={styles.notifyBtnText}>{t('notify_yes')}</Text></Pressable>
          </View>
        );
      case 'markall':
        return <Pressable onPress={readAll} style={styles.markAll} hitSlop={6} accessibilityRole="button"><Text style={styles.markAllText}>✓ {t('mark_all')}</Text></Pressable>;
      case 'heading':
        return (
          <View style={styles.heading}>
            <Image source={r.which === 'groups' ? require('../../assets/chats/assembly.png') : require('../../assets/chats/private.png')} style={styles.headIcon} />
            <Text style={styles.headText} accessibilityRole="header" numberOfLines={2}>{t(r.which === 'groups' ? 'my_assemblies' : 'private_messages')}</Text>
            {r.count > 0 && <Text style={styles.redCount}>{r.count}</Text>}
            <View style={{ flex: 1 }} />
            <Pressable onPress={() => jump(r.which === 'groups' ? 'private' : 'groups')} style={styles.jump} hitSlop={6} accessibilityRole="button">
              <Text style={styles.jumpText}>{r.which === 'groups' ? `${t('jump_private')} ↓` : `↑ ${t('my_assemblies')}`}</Text>
              {r.which === 'groups' && unread.privates > 0 && <Text style={styles.smallRed}>{unread.privates}</Text>}
            </Pressable>
          </View>
        );
      case 'loading':
        return <ActivityIndicator color={BLUE} style={{ margin: 20 }} />;
      case 'group':
        return <GroupCard group={r.group} meta={r.meta} draft={store.getMeta(`draft:${r.group.communityId}`)} origin={origin} token={token} onOpen={onOpenChat} />;
      case 'more':
        return (
          <Pressable onPress={() => setOpen(true)} style={styles.wide} accessibilityRole="button">
            <Text style={styles.wideText}>{t('more_assemblies', { count: String(r.count) })}</Text>
            {r.unread > 0 && <Text style={styles.redCount}>{r.unread}</Text>}
          </Pressable>
        );
      case 'newin':
        return (
          <View style={styles.newIn}>
            <Text style={styles.newInTitle}>{t('new_in')}</Text>
            <View style={styles.chips}>
              {r.groups.map((g) => (
                <Pressable key={g.id} onPress={() => onOpenChat(g.id)} style={styles.chip} accessibilityRole="button">
                  <Text style={styles.chipText} numberOfLines={1}>{g.name}</Text>
                  <Text style={styles.smallRed}>{g.count}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        );
      case 'coordinator':
        return <Text style={styles.coordinator}>★ {t('all_assemblies')}</Text>;
      case 'noassembly':
        return (
          <View style={styles.noAssembly}>
            <Text style={styles.warnTag}>{t('not_in_tag')}</Text>
            <Text style={styles.help}>{t('not_in_text')}</Text>
            <Pressable onPress={() => onOpenPage('/member/chats?web=1')} style={styles.bigBtn} accessibilityRole="button"><Text style={styles.bigBtnText}>{t('not_in_button')}</Text></Pressable>
          </View>
        );
      case 'private':
        return <PrivateCard chat={r.chat} mine={me?.leaderId === r.chat.otherPartyPersonId && Boolean(me?.leaderId)} draft={store.getMeta(`draft:${privateKey(r.chat.id)}`)} origin={origin} token={token} onOpen={onOpenChat} />;
      case 'older':
        return <Pressable onPress={() => void showOlder()} style={styles.older} accessibilityRole="button">{loadingOlder ? <ActivityIndicator color={BLUE} /> : <Text style={styles.olderText}>{t('older_chats')}</Text>}</Pressable>;
      case 'find':
        return (
          <View>
            {r.empty && <Text style={[styles.help, { textAlign: 'center', paddingHorizontal: 24 }]}>{t('find_empty')}</Text>}
            <Pressable onPress={() => onOpenPage('/member/people')} style={styles.wide} accessibilityRole="button"><Text style={styles.wideText}>{t('find_people')}</Text></Pressable>
          </View>
        );
      case 'rest':
        return <Pressable onPress={() => onOpenPage('/member/chats?web=1')} style={[styles.wide, { marginBottom: 24 }]} accessibilityRole="button"><Text style={styles.wideText}>{t('rest')}</Text></Pressable>;
      default:
        return null;
    }
  };

  return (
    <View style={styles.page}>
      <FlatList
        ref={list}
        data={rows}
        keyExtractor={rowKey}
        renderItem={draw}
        extraData={token}
        initialNumToRender={8}
        onScrollToIndexFailed={(e) => list.current?.scrollToOffset({ offset: e.averageItemLength * e.index, animated: true })}
        refreshControl={<RefreshControl refreshing={pulling} colors={[BLUE]} onRefresh={() => { setPulling(true); void load().finally(() => setPulling(false)); }} />}
      />
      <BottomBar me={me} origin={origin} token={token} unread={unread.all} onGo={onOpenPage} onTop={() => list.current?.scrollToOffset({ offset: 0, animated: true })} />
    </View>
  );
}

/** The gold sign of a private message from the National Coordinator, and the welcome. */
function Hero({ me, bell, home, message, origin, token, onOpenChat, onBell }: { me: Me | null; bell: number; home: GroupMeta | undefined; message: PrivateChat | null; origin: string; token: string | null; onOpenChat: (key: string) => void; onBell: () => void }) {
  const faces = home?.faces ?? [];
  return (
    <ImageBackground source={require('../../assets/chats/hero.jpg')} resizeMode="cover" style={styles.hero} imageStyle={styles.heroImage}>
      <View style={styles.heroTop}>
        <Image source={require('../../assets/chats/logo.png')} style={styles.logo} />
        <Text style={styles.brand} numberOfLines={1}>THE GOD NATION</Text>
        <Pressable onPress={onBell} hitSlop={8} style={styles.bell} accessibilityRole="button" accessibilityLabel={bell > 0 ? `${t('bell')}, ${bell}` : t('bell')}>
          <Text style={styles.bellIcon}>🔔</Text>
          {bell > 0 && <Text style={styles.bellCount} maxFontSizeMultiplier={1.2}>{bell > 99 ? '99+' : bell}</Text>}
        </Pressable>
      </View>
      <View style={styles.goldLine} />
      <Text style={styles.greeting} accessibilityRole="header">{greeting(me)}</Text>
      <Text style={styles.family}>{me?.isNew && home?.memberCount ? t('family_line_new', { n: number(home.memberCount) }) : t('family_line')}</Text>
      {(faces.length > 0 || (home?.onlineCount ?? 0) > 0 || message) && (
        <View style={styles.heroPeople}>
          <Faces faces={faces.slice(0, message ? 4 : 5)} size={28} ring="#122a78" origin={origin} token={token} />
          {(home?.onlineCount ?? 0) > 0 && <><View style={styles.dot} /><Text style={styles.online} numberOfLines={1}>{t('online_now', { count: String(home!.onlineCount) })}</Text></>}
          <View style={{ flex: 1 }} />
          {message && (
            <Pressable onPress={() => onOpenChat(privateKey(message.id))} style={styles.goldSign} accessibilityRole="button" accessibilityLabel={`${nameOf(message)}, ${newLabel(message.unreadCount)}. ${t('read_it')}`}>
              <Text style={styles.goldSignText}>✉️ {message.unreadCount} · {t('read_it')} ›</Text>
            </Pressable>
          )}
        </View>
      )}
    </ImageBackground>
  );
}

function Faces({ faces, size, ring, origin, token }: { faces: { personId: string; name: string; photoUrl: string }[]; size: number; ring: string; origin: string; token: string | null }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      {faces.map((f, i) => (
        <View key={f.personId} style={{ marginLeft: i ? -10 : 0, borderWidth: 2.5, borderColor: ring, borderRadius: (size + 5) / 2, backgroundColor: ring }}>
          <Avatar name={f.name} url={f.photoUrl} origin={origin} token={token} size={size} bare />
        </View>
      ))}
    </View>
  );
}

/** The latest message as a bubble: green and "You" when it is mine; the red "Draft" when something is half written here. */
function Line({ last, draft, who, empty }: { last: LastMessage | null | undefined; draft: string | null; who: string; empty?: string }) {
  if (draft?.trim()) return <View style={styles.bubble}><Text style={styles.line} numberOfLines={1}><Text style={styles.draft}>{t('draft')}: </Text>{draft.trim()}</Text></View>;
  if (!last) return <View style={[styles.bubble, styles.bubbleEmpty]}><Text style={styles.line} numberOfLines={2}>{empty ?? t('empty')}</Text></View>;
  const name = last.isOwn ? t('you') : who;
  return (
    <View style={[styles.bubble, last.isOwn && styles.bubbleOwn]}>
      <Text style={styles.line} numberOfLines={1}>
        {name ? <Text style={[styles.lineWho, last.isOwn && { color: '#047857' }]}>{name}: </Text> : null}
        {last.isOwn && last.status ? <Text style={{ color: tickOf(last.status) === 'read' ? '#2563eb' : '#64748b' }}>{tickText(tickOf(last.status))} </Text> : null}
        {lastLine(last)}
      </Text>
    </View>
  );
}

const Time = ({ at, unread }: { at: string; unread: number }) => <Text style={[styles.time, unread > 0 && styles.timeNew]}>{listTime(at)}</Text>;
const New = ({ count }: { count: number }) => (count > 0 ? <Text style={styles.newPill}>{newLabel(count)}</Text> : null);

const GroupCard = memo(function GroupCard({ group, meta, draft, origin, token, onOpen }: { group: Membership; meta: GroupMeta | undefined; draft: string | null; origin: string; token: string | null; onOpen: (key: string) => void }) {
  const name = meta?.name || group.communityName;
  const unread = meta?.unreadCount ?? 0;
  const welcome = Boolean(meta?.agreementRequired);
  const faces = meta?.faces ?? [];
  const more = (meta?.memberCount ?? 0) - faces.length;
  return (
    <Card gold={group.generation === 0} onPress={() => onOpen(group.communityId)} label={[name, unread ? newLabel(unread) : ''].filter(Boolean).join(', ')}>
      <View style={styles.row}>
        <Avatar name={name} url={meta?.photoUrl ?? null} origin={origin} token={token} size={56} bare />
        <View style={styles.main}>
          <View style={styles.row}>
            <Text style={styles.name} numberOfLines={1}>{name}</Text>
            {meta?.lastMessage && <Time at={meta.lastMessage.createdAt} unread={unread} />}
          </View>
          <View style={[styles.row, { marginTop: 4 }]}>
            <Text style={[styles.tag, welcome && styles.tagGreen]} numberOfLines={1}>{t(welcome ? 'tag_member' : 'tag_group')}</Text>
            <View style={{ flex: 1 }} />
            <New count={unread} />
          </View>
        </View>
      </View>
      {welcome && <Text style={styles.help}>{t('member_help')}</Text>}
      {(faces.length > 0 || (meta?.memberCount ?? 0) > 0) && (
        <View style={[styles.row, { marginTop: 12 }]}>
          <Faces faces={faces} size={34} ring="#ffffff" origin={origin} token={token} />
          {faces.length > 0 && more > 0 && <Text style={styles.moreFaces} maxFontSizeMultiplier={1.1}>+{more > 999 ? `${Math.round(more / 100) / 10}K` : more}</Text>}
          <Text style={styles.members}>{t('members_count', { n: number(meta?.memberCount ?? 0) })}</Text>
        </View>
      )}
      <View style={[styles.row, { marginTop: 12 }]}>
        <Line last={meta?.lastMessage} draft={draft} who={(meta?.lastMessage?.senderName ?? '').split(' ')[0]!} empty={meta ? t('list_empty_chat') : ' '} />
        {!welcome && <View style={styles.openPill}><Image source={require('../../assets/chats/chats.png')} style={{ width: 24, height: 24 }} /><Text style={styles.openText}>{t('open')}</Text></View>}
      </View>
      {welcome && <View style={styles.sayHi}><Text style={styles.sayHiText}>{t('say_hi')}</Text></View>}
    </Card>
  );
});

const PrivateCard = memo(function PrivateCard({ chat, mine, draft, origin, token, onOpen }: { chat: PrivateChat; mine: boolean; draft: string | null; origin: string; token: string | null; onOpen: (key: string) => void }) {
  const hq = isHeadquarters(chat);
  const name = nameOf(chat);
  const line = (
    <View style={[styles.row, { marginTop: hq ? 12 : 6 }]}>
      <Line last={chat.lastMessage} draft={draft} who="" />
      <Image source={require('../../assets/chats/chats.png')} style={{ width: 32, height: 32, marginLeft: 6 }} />
    </View>
  );
  return (
    <Card onPress={() => onOpen(privateKey(chat.id))} label={[name, chat.unreadCount ? newLabel(chat.unreadCount) : ''].filter(Boolean).join(', ')}>
      <View style={styles.row}>
        {hq ? <Image source={require('../../assets/chats/logo.png')} style={styles.hqLogo} /> : <Avatar name={name} url={chat.otherPartyPhotoUrl ?? null} origin={origin} token={token} size={56} bare />}
        <View style={styles.main}>
          <View style={styles.row}>
            <Text style={styles.name} numberOfLines={1}>{name}{chat.otherPartyLanguage ? (chat.otherPartyLanguage === 'fr' ? ' 🇫🇷' : ' 🇬🇧') : ''}</Text>
            {chat.lastMessage && <Time at={chat.lastMessage.createdAt} unread={chat.unreadCount} />}
          </View>
          {(hq || mine || chat.otherPartyBadge) && <Text style={[styles.tag, styles.tagStar, { marginTop: 4, alignSelf: 'flex-start' }]} numberOfLines={1}>{hq ? t('tag_hq') : `★ ${t(chat.otherPartyBadge === 'NATIONAL_COORDINATOR' ? 'coordinator' : mine ? 'your_leader' : 'leader')}`}</Text>}
          {!hq && line}
          {chat.unreadCount > 0 && <View style={{ alignItems: 'flex-end', marginTop: 4 }}><New count={chat.unreadCount} /></View>}
        </View>
      </View>
      {hq && line}
    </Card>
  );
});

function Card({ gold, onPress, label, children }: { gold?: boolean; onPress: () => void; label: string; children: ReactNode }) {
  return <Pressable onPress={onPress} style={({ pressed }) => [styles.card, gold && styles.cardGold, pressed && { opacity: 0.85 }]} accessibilityRole="button" accessibilityLabel={label} accessibilityLanguage={getLang()}>{children}</Pressable>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#f8fafc' },
  hero: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 14, backgroundColor: NAVY, borderBottomLeftRadius: 30, borderBottomRightRadius: 30, marginBottom: 12, overflow: 'hidden' },
  heroImage: { borderBottomLeftRadius: 30, borderBottomRightRadius: 30 },
  heroTop: { flexDirection: 'row', alignItems: 'center' },
  logo: { width: 28, height: 28, borderRadius: 8, marginRight: 8 },
  brand: { flex: 1, color: '#f2c94c', fontSize: 12, fontWeight: '800', letterSpacing: 2.4 },
  bell: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' },
  bellIcon: { fontSize: 19 },
  bellCount: { position: 'absolute', top: -2, right: -4, minWidth: 20, textAlign: 'center', backgroundColor: '#dc2626', color: '#ffffff', fontSize: 11, fontWeight: '800', borderRadius: 10, paddingHorizontal: 4, paddingVertical: 1, overflow: 'hidden' },
  goldLine: { width: 44, height: 2, borderRadius: 1, backgroundColor: '#f2c94c', marginTop: 8, marginBottom: 6 },
  greeting: { color: '#ffffff', fontSize: 25, fontWeight: '700', fontFamily: serif },
  family: { color: '#d9e6ff', fontSize: 13.5, lineHeight: 19, marginTop: 4 },
  heroPeople: { flexDirection: 'row', alignItems: 'center', marginTop: 9, minHeight: 33 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#34d399', marginLeft: 12, marginRight: 6 },
  online: { color: '#ffffff', fontSize: 13, fontWeight: '700', flexShrink: 1 },
  goldSign: { backgroundColor: '#fbbf24', borderRadius: 999, paddingHorizontal: 12, minHeight: 36, justifyContent: 'center' },
  goldSignText: { color: '#78350f', fontSize: 13, fontWeight: '900' },
  notify: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fffbeb', borderWidth: 1, borderColor: '#fcd34d', borderRadius: 18, padding: 12, marginHorizontal: 16, marginBottom: 12 },
  notifyText: { flex: 1, fontSize: 14, fontWeight: '600', color: '#78350f' },
  notifyBtn: { backgroundColor: BLUE, borderRadius: 999, paddingHorizontal: 16, minHeight: 44, justifyContent: 'center' },
  notifyBtnText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  markAll: { alignSelf: 'flex-end', marginRight: 16, marginBottom: 10, borderWidth: 1, borderColor: '#b3ccff', borderRadius: 999, paddingHorizontal: 14, minHeight: 36, justifyContent: 'center', backgroundColor: '#ffffff' },
  markAllText: { color: '#122a78', fontSize: 13, fontWeight: '700' },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, marginTop: 6, marginBottom: 12 },
  headIcon: { width: 24, height: 24 },
  headText: { fontSize: 18.5, fontWeight: '700', fontFamily: serif, color: NAVY, flexShrink: 1 },
  redCount: { backgroundColor: '#dc2626', color: '#ffffff', fontSize: 12, fontWeight: '800', borderRadius: 11, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  smallRed: { backgroundColor: '#dc2626', color: '#ffffff', fontSize: 11, fontWeight: '800', borderRadius: 9, paddingHorizontal: 6, paddingVertical: 1, overflow: 'hidden' },
  jump: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 2, borderColor: '#80abff', backgroundColor: '#eef4ff', borderRadius: 999, paddingHorizontal: 12, minHeight: 36 },
  jumpText: { color: NAVY, fontSize: 13, fontWeight: '800' },
  card: { backgroundColor: '#ffffff', borderRadius: 24, padding: 16, marginHorizontal: 16, marginBottom: 12, borderWidth: 1, borderColor: '#e7ebf3', elevation: 3, shadowColor: NAVY, shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 5 } },
  cardGold: { borderLeftWidth: 5, borderLeftColor: '#f2c94c' },
  row: { flexDirection: 'row', alignItems: 'center' },
  main: { flex: 1, marginLeft: 12 },
  name: { flex: 1, fontSize: 18, fontWeight: '700', fontFamily: serif, color: '#0f172a' },
  time: { fontSize: 12, color: '#64748b', marginLeft: 8 },
  timeNew: { color: GREEN, fontWeight: '800' },
  tag: { flexShrink: 1, backgroundColor: '#d9e6ff', color: '#1c42c4', fontSize: 11, fontWeight: '800', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
  tagGreen: { backgroundColor: '#d1fae5', color: '#065f46' },
  tagStar: { backgroundColor: '#fef3c7', color: '#92400e' },
  newPill: { backgroundColor: GREEN, color: '#ffffff', fontSize: 12, fontWeight: '800', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden', marginLeft: 8 },
  help: { fontSize: 14, lineHeight: 20, color: '#334155', marginTop: 10 },
  moreFaces: { marginLeft: -10, minWidth: 36, height: 36, lineHeight: 34, textAlign: 'center', borderRadius: 18, backgroundColor: '#e2e8f0', color: '#334155', fontSize: 11, fontWeight: '800', overflow: 'hidden' },
  members: { flex: 1, marginLeft: 12, fontSize: 14, fontWeight: '700', color: NAVY },
  bubble: { flex: 1, backgroundColor: '#eef4ff', borderRadius: 16, borderBottomLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 9 },
  bubbleOwn: { backgroundColor: '#d1fae5', borderBottomLeftRadius: 16, borderBottomRightRadius: 4 },
  bubbleEmpty: { backgroundColor: '#ffffff', borderWidth: 2, borderStyle: 'dashed', borderColor: '#b3ccff', borderBottomLeftRadius: 16 },
  line: { fontSize: 14.5, color: '#1e293b' },
  lineWho: { color: '#1c42c4', fontWeight: '800' },
  draft: { color: '#dc2626', fontWeight: '800' },
  openPill: { flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 8, borderWidth: 1, borderColor: '#b3ccff', borderRadius: 999, backgroundColor: '#ffffff', paddingLeft: 6, paddingRight: 13, paddingVertical: 5 },
  openText: { color: BLUE, fontWeight: '800', fontSize: 13.5 },
  sayHi: { backgroundColor: GREEN, borderRadius: 16, paddingVertical: 13, marginTop: 12, alignItems: 'center' },
  sayHiText: { color: '#ffffff', fontSize: 16, fontWeight: '800', textAlign: 'center' },
  hqLogo: { width: 56, height: 56, borderRadius: 28, borderWidth: 1, borderColor: '#e2e8f0' },
  wide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderColor: '#b3ccff', backgroundColor: '#eef4ff', borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14, marginHorizontal: 16, marginBottom: 12 },
  wideText: { color: NAVY, fontSize: 14.5, fontWeight: '800', textAlign: 'center', flexShrink: 1 },
  newIn: { borderWidth: 1, borderColor: '#fecaca', backgroundColor: '#fef2f2', borderRadius: 16, padding: 12, marginHorizontal: 16, marginBottom: 12 },
  newInTitle: { color: '#b91c1c', fontSize: 13, fontWeight: '800', marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#ffffff', borderWidth: 1, borderColor: '#fecaca', borderRadius: 999, paddingHorizontal: 13, minHeight: 40, maxWidth: '100%' },
  chipText: { color: NAVY, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  coordinator: { color: '#92400e', fontSize: 14, fontWeight: '800', marginHorizontal: 18, marginTop: 6, marginBottom: 10 },
  noAssembly: { borderWidth: 2, borderColor: '#f2c94c', backgroundColor: '#fffbeb', borderRadius: 24, padding: 16, marginHorizontal: 16, marginBottom: 12 },
  warnTag: { color: '#92400e', fontSize: 12, fontWeight: '800' },
  bigBtn: { backgroundColor: BLUE, borderRadius: 16, paddingVertical: 14, alignItems: 'center', marginTop: 12 },
  bigBtnText: { color: '#ffffff', fontSize: 16, fontWeight: '800' },
  older: { alignSelf: 'center', backgroundColor: '#e2e8f0', borderRadius: 999, paddingHorizontal: 20, minHeight: 44, justifyContent: 'center', marginBottom: 12 },
  olderText: { color: '#334155', fontWeight: '700', fontSize: 14 },
});
