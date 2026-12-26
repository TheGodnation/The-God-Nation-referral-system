import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { newClientId, type ChatStore, type OutboxItem, type ServerMessage } from '../core/chatStore';
import type { ChatSync, GroupLive, PrivateHeader } from '../core/chatSync';
import { idOf, kindOf } from '../core/chatKey';
import { buildRows, clock, describe, initials, newestOthersId, presenceLabel, tickOf, tickText, timeLabel, type Row } from '../core/chatView';
import type { LiveLine } from '../core/liveLine';
import { actionsFor, reactionsOf } from '../core/messageActions';
import { t } from '../core/texts';
import { MessageMenu } from './MessageMenu';
import { PhotoBubble, VoiceBubble } from './MediaBubbles';
import { pickPhoto, type PickedPhoto } from './media';
import { VoiceRecorder, type RecordedVoice } from './VoiceRecorder';

// The assembly chat on its own native screen: opens at once from the messages kept on the phone, shows ticks, writes while offline
// (the message waits and goes by itself), and hands voice messages, photos and cards over to the website's chat, which can play and
// show them. The rules (who can write, what is allowed) are the server's: this screen only shows what the server says.

const BLUE = '#16349a';
const GOLD = '#b8891b';

interface Props {
  chatKey: string;
  origin: string;
  store: ChatStore;
  sync: ChatSync;
  live: LiveLine;
  /** A current access token for pictures (they need the phone's sign-in). */
  accessToken: () => Promise<string | null>;
  onBack: () => void;
  /** Leave this screen and open the same chat in the website (voice, photos, cards, or when writing is held back). */
  onOpenWeb: () => void;
  /** Leave this screen for a page of the website (the live event). */
  onOpenPage: (path: string) => void;
}

export function ChatScreen({ chatKey, origin, store, sync, live, accessToken, onBack, onOpenWeb, onOpenPage }: Props) {
  const [messages, setMessages] = useState<ServerMessage[]>(() => store.messages(chatKey, 100));
  const [outbox, setOutbox] = useState<OutboxItem[]>(() => store.outbox(chatKey));
  const isPrivate = kindOf(chatKey) === 'private';
  const [header, setHeader] = useState<PrivateHeader | null>(() => (isPrivate ? sync.header(chatKey) : null));
  const [title, setTitle] = useState<string>(() => (isPrivate ? header?.title ?? t('private_chat') : store.getMeta(`title:${chatKey}`) ?? t('assembly_chat')));
  const [canPost, setCanPost] = useState(true);
  const [held, setHeld] = useState(false);
  const [loaded, setLoaded] = useState(() => store.messages(chatKey, 1).length > 0);
  const [online, setOnline] = useState(true);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<ServerMessage | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  /** The message a finger was held on. */
  const [menuFor, setMenuFor] = useState<ServerMessage | null>(null);
  const [liveNow, setLiveNow] = useState<GroupLive | null>(null);
  const lastRead = useRef<string | null>(null);
  const busy = useRef(false);
  const again = useRef(false);

  const reload = useCallback(() => {
    setMessages(store.messages(chatKey, 100));
    setOutbox(store.outbox(chatKey));
  }, [store, chatKey]);

  // One round: send what waits, bring what is new, tell the server what was read. If a signal comes during a round, another follows.
  const tick = useCallback(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      do {
        again.current = false;
        const sent = await sync.flush();
        const r = await sync.refresh(chatKey);
        setOnline(r.ok || !sent.offline);
        if (r.ok) {
          setLoaded(true);
          setCanPost(r.canPost !== false);
          setHeld(Boolean(r.agreementRequired || r.muted));
          if (isPrivate) {
            const h = sync.header(chatKey);
            setHeader(h);
            if (h?.title) setTitle(h.title);
            // A chat with the National Coordinator has its welcome and quick buttons in the website: it opens there.
            if (h?.badge === 'NATIONAL_COORDINATOR') {
              store.setMeta(`web:${chatKey}`, '1');
              onOpenWeb();
            }
          }
        }
        reload();
        const newest = newestOthersId(store.messages(chatKey, 100));
        if (r.ok && newest && newest !== lastRead.current) {
          lastRead.current = newest;
          void sync.markRead(chatKey, newest);
        }
        setToken(await accessToken());
      } while (again.current);
    } finally {
      busy.current = false;
    }
  }, [sync, chatKey, reload, store, accessToken, isPrivate, onOpenWeb]);

  useEffect(() => {
    if (isPrivate && store.getMeta(`web:${chatKey}`) === '1') {
      onOpenWeb();
      return undefined;
    }
    if (!isPrivate) void sync.title(chatKey).then((name) => name && setTitle(name));
    void tick();
    const stopPoke = live.onPoke((p) => {
      if (p.k === '*' || (p.k === (isPrivate ? 'p' : 'g') && p.id === idOf(chatKey))) void tick();
    });
    live.start();
    // The line brings news at once; this check is the safety net (more often when the line is down or something waits to be sent).
    const timer = setInterval(() => {
      if (!live.isConnected || store.outbox(chatKey).some((o) => o.state === 'waiting')) void tick();
    }, 6000);
    const slow = setInterval(() => void tick(), 30000);
    const appState = AppState.addEventListener('change', (s) => s === 'active' && void tick());
    return () => {
      stopPoke();
      live.stop();
      clearInterval(timer);
      clearInterval(slow);
      appState.remove();
    };
  }, [chatKey, live, store, sync, tick, isPrivate, onOpenWeb]);

  // The LIVE card of a group: known at once by the live line, and checked again now and then.
  useEffect(() => {
    if (isPrivate) return undefined;
    let alive = true;
    const look = () => void sync.liveNow(chatKey).then((r) => alive && r && setLiveNow(r));
    look();
    const stop = live.onPoke((p) => (p.k === '*' || (p.k === 'e' && p.id === chatKey)) && look());
    const timer = setInterval(look, 20000);
    const appState = AppState.addEventListener('change', (s) => s === 'active' && look());
    return () => {
      alive = false;
      stop();
      clearInterval(timer);
      appState.remove();
    };
  }, [chatKey, isPrivate, live, sync]);

  const rows = useMemo(() => buildRows(messages, outbox), [messages, outbox]);

  const send = () => {
    const body = text.trim();
    if (!body || !canPost) return;
    store.enqueue(chatKey, body, reply?.id ?? null, newClientId());
    setText('');
    setReply(null);
    reload();
    void tick();
  };

  const retry = (o: OutboxItem) => {
    store.retry(o.clientId);
    reload();
    void tick();
  };
  const discard = (o: OutboxItem) => {
    store.discard(o.clientId);
    reload();
  };

  // The address of one attachment, asked from the server and kept for a few minutes (a message scrolling in and out asks only once).
  const urls = useRef(new Map<string, { url: string; at: number }>());
  const urlFor = useCallback(
    async (messageId: string, attachmentId: string) => {
      const kept = urls.current.get(attachmentId);
      if (kept && Date.now() - kept.at < 4 * 60 * 1000) return kept.url;
      const url = await sync.mediaUrl(chatKey, messageId, attachmentId);
      if (url) urls.current.set(attachmentId, { url, at: Date.now() });
      return url;
    },
    [sync, chatKey],
  );

  const sendPhoto = (photo: PickedPhoto) => {
    store.enqueueMedia(chatKey, text.trim(), { kind: 'photo', uri: photo.uri, mimeType: photo.mimeType, name: photo.name, size: photo.size, durationMs: null }, reply?.id ?? null, newClientId());
    setText('');
    setReply(null);
    reload();
    void tick();
  };
  const sendVoice = (v: RecordedVoice) => {
    setRecording(false);
    store.enqueueMedia(chatKey, '', { kind: 'voice', uri: v.uri, mimeType: v.mimeType, name: v.name, size: v.size, durationMs: v.durationMs }, reply?.id ?? null, newClientId());
    setReply(null);
    reload();
    void tick();
  };
  const choosePhoto = () => {
    const go = async (source: 'camera' | 'library') => {
      try {
        const r = await pickPhoto(source);
        if ('photo' in r) sendPhoto(r.photo);
        else if ('denied' in r) Alert.alert(t(r.denied === 'camera' ? 'camera' : 'photos'), t(r.denied === 'camera' ? 'allow_camera' : 'allow_photos'));
      } catch {
        Alert.alert(t('photo'), t('photo_failed'));
      }
    };
    Alert.alert(t('send_photo'), undefined, [
      { text: t('take_photo'), onPress: () => void go('camera') },
      { text: t('choose_photo'), onPress: () => void go('library') },
      { text: t('cancel'), style: 'cancel' },
    ]);
  };

  const react = async (m: ServerMessage, emoji: string) => {
    if (await sync.react(chatKey, m, emoji)) reload();
    else Alert.alert('', t('failed_network'));
  };
  const actionsOf = (m: ServerMessage) => actionsFor(m, chatKey, { id: header?.personId ?? null, name: title }, canPost && !held);
  const openMenu = (m: ServerMessage) => {
    const a = actionsOf(m);
    if (a.react || a.person) setMenuFor(m);
  };

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('back')} style={styles.back}>
          <Text style={styles.backText}>←</Text>
        </Pressable>
        {isPrivate && <Avatar name={title} url={header?.photoUrl ?? null} origin={origin} token={token} />}
        <View style={styles.titleBox}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            {!online ? t('offline_saved') : isPrivate ? subLine(header) : t('assembly_chat')}
          </Text>
        </View>
        <Pressable onPress={onOpenWeb} hitSlop={8} accessibilityRole="button" style={styles.webBtn}>
          <Text style={styles.webBtnText}>{t('open_in_web')}</Text>
        </Pressable>
      </View>

      {liveNow?.event ? (
        <Pressable style={styles.live} onPress={() => onOpenPage(`/member/live/${liveNow.event!.id}`)} accessibilityRole="button" accessibilityLabel={`${t('live_join')}: ${liveNow.event.title}`}>
          <Text style={styles.liveTag}>● LIVE</Text>
          <View style={styles.liveBox}>
            <Text style={styles.liveTitle} numberOfLines={1}>{liveNow.event.title}</Text>
            <Text style={styles.liveSub} numberOfLines={1}>{liveNow.event.hostName}{liveNow.event.doorOpen ? ` · ${t('live_door')}` : ''}</Text>
          </View>
          <Text style={styles.liveJoin}>🎧 {t('live_join')}</Text>
        </Pressable>
      ) : liveNow?.canStart ? (
        <Pressable style={styles.liveStart} onPress={() => onOpenPage(`/member/chats/group/${chatKey}?web=1&live=start`)} accessibilityRole="button">
          <Text style={styles.liveStartText}>🔴 {t('live_start')}</Text>
        </Pressable>
      ) : null}

      {!loaded ? (
        <View style={styles.centre}><ActivityIndicator size="large" color={BLUE} /></View>
      ) : (
        <FlatList
          style={styles.list}
          data={rows}
          inverted
          keyExtractor={(r) => r.key}
          renderItem={({ item }) => <RowView row={item} isPrivate={isPrivate} origin={origin} token={token} onOpenWeb={onOpenWeb} onHold={openMenu} onReact={(m, e) => void react(m, e)} onRetry={retry} onDiscard={discard} urlFor={urlFor} />}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={styles.empty}>{t('empty')}</Text>}
        />
      )}

      {held || !canPost ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{held ? t('held') : t('closed')}</Text>
          <Pressable onPress={onOpenWeb} style={styles.noticeBtn} accessibilityRole="button"><Text style={styles.noticeBtnText}>{t('open_in_web')}</Text></Pressable>
        </View>
      ) : (
        <View style={styles.composerWrap}>
          {reply && (
            <View style={styles.replyBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.replyName} numberOfLines={1}>{t('replying_to', { name: (reply as Record<string, unknown>).isOwn ? t('yourself') : String((reply as Record<string, unknown>).senderName ?? (isPrivate ? title : '')) })}</Text>
                <Text style={styles.replyText} numberOfLines={1}>{describe(reply).text}</Text>
              </View>
              <Pressable onPress={() => setReply(null)} hitSlop={10}><Text style={styles.replyClose}>✕</Text></Pressable>
            </View>
          )}
          {recording ? (
            <VoiceRecorder onDone={sendVoice} onCancel={() => setRecording(false)} />
          ) : (
          <View style={styles.composer}>
            <Pressable onPress={choosePhoto} hitSlop={6} style={styles.sideBtn} accessibilityRole="button" accessibilityLabel={t('send_photo')}>
              <Text style={styles.sideBtnText}>📷</Text>
            </Pressable>
            <TextInput
              style={styles.input}
              value={text}
              onChangeText={setText}
              placeholder={t('message')}
              placeholderTextColor="#94a3b8"
              multiline
              maxLength={4000}
            />
            {text.trim() ? (
              <Pressable onPress={send} style={styles.send} accessibilityRole="button" accessibilityLabel={t('send')}>
                <Text style={styles.sendText}>➤</Text>
              </Pressable>
            ) : (
              <Pressable onPress={() => setRecording(true)} style={styles.send} accessibilityRole="button" accessibilityLabel={t('record_voice')}>
                <Text style={styles.sendText}>🎙️</Text>
              </Pressable>
            )}
          </View>
          )}
        </View>
      )}
      {menuFor && (
        <MessageMenu
          message={menuFor}
          actions={actionsOf(menuFor)}
          onClose={() => setMenuFor(null)}
          onReply={() => setReply(menuFor)}
          onReact={(e) => void react(menuFor, e)}
          onReport={(kind, note) => sync.report(chatKey, menuFor, actionsOf(menuFor).person!.id, kind, note)}
          onBlock={() => sync.block(actionsOf(menuFor).person!.id)}
        />
      )}
    </View>
  );
}

function subLine(h: PrivateHeader | null): string {
  if (!h) return t('private_chat');
  const presence = presenceLabel(h);
  const lang = h.language ? (h.language === 'fr' ? `🇫🇷 ${t('reads_fr')}` : `🇬🇧 ${t('reads_en')}`) : '';
  return [presence, lang].filter(Boolean).join(' · ') || t('private_chat');
}

function Avatar({ name, url, origin, token }: { name: string; url: string | null; origin: string; token: string | null }) {
  const [failed, setFailed] = useState(false);
  if (url && token && !failed) {
    return <Image source={{ uri: `${origin}${url}`, headers: { Authorization: `Bearer ${token}` } }} style={styles.avatar} onError={() => setFailed(true)} />;
  }
  return (
    <View style={[styles.avatar, styles.avatarFallback]}>
      <Text style={styles.avatarText}>{initials(name)}</Text>
    </View>
  );
}

function RowView({ row, isPrivate, origin, token, onOpenWeb, onHold, onReact, onRetry, onDiscard, urlFor }: {
  row: Row; isPrivate: boolean; origin: string; token: string | null; onOpenWeb: () => void; onHold: (m: ServerMessage) => void; onReact: (m: ServerMessage, emoji: string) => void; onRetry: (o: OutboxItem) => void; onDiscard: (o: OutboxItem) => void; urlFor: (messageId: string, attachmentId: string) => Promise<string | null>;
}) {
  if (row.type === 'day') return <View style={styles.dayWrap}><Text style={styles.day}>{row.label}</Text></View>;

  if (row.type === 'pending') {
    const o = row.item;
    return (
      <View style={[styles.line, styles.lineOwn]}>
        <View style={[styles.bubble, styles.bubbleOwn, o.state === 'failed' && styles.bubbleFailed]}>
          {o.media?.kind === 'photo' ? <Image source={{ uri: o.media.uri }} style={styles.pendingPhoto} resizeMode="cover" /> : null}
          {o.media?.kind === 'voice' ? <Text style={styles.body}>🎙️ {t('voice_message')} {clock(o.media.durationMs)}</Text> : null}
          {o.body ? <Text style={styles.body}>{o.body}</Text> : null}
          {o.state === 'failed' ? (
            <View>
              <Text style={styles.failedText}>{t('not_sent')}{o.lastError ? `: ${o.lastError}` : ''}</Text>
              <View style={styles.failedRow}>
                <Pressable onPress={() => onRetry(o)}><Text style={styles.link}>{t('try_again')}</Text></Pressable>
                <Pressable onPress={() => onDiscard(o)}><Text style={[styles.link, { color: '#b91c1c' }]}>{t('delete')}</Text></Pressable>
              </View>
            </View>
          ) : (
            <Text style={styles.meta}>🕓 {t('waiting')}</Text>
          )}
        </View>
      </View>
    );
  }

  const m = row.message as Record<string, any>;
  const own = Boolean(m.isOwn);
  const shown = describe(row.message);
  const badge = m.senderBadge ? String(m.senderBadge) : m.senderLeader ? t('leader') : '';
  const kind = m.kind as string | undefined;
  if (kind === 'JOINED') return <View style={styles.dayWrap}><Text style={styles.day}>{shown.text}</Text></View>;

  return (
    <View style={[styles.line, own ? styles.lineOwn : styles.lineOther]}>
      {!own && !isPrivate && <Avatar name={String(m.senderName ?? '')} url={m.senderPhotoUrl ?? null} origin={origin} token={token} />}
      <Pressable
        onLongPress={() => onHold(row.message)}
        style={[styles.bubble, own ? styles.bubbleOwn : styles.bubbleOther, badge ? styles.bubbleLeader : null]}
      >
        {!own && !isPrivate && (
          <Text style={styles.sender} numberOfLines={1}>
            {String(m.senderName ?? '')}
            {badge ? <Text style={styles.badge}>{`  ★ ${badge}`}</Text> : null}
          </Text>
        )}
        {m.replyTo ? (
          <View style={styles.quote}>
            <Text style={styles.quoteName} numberOfLines={1}>{String(m.replyTo.senderName ?? (m.replyTo.isOwn ? t('you') : ''))}</Text>
            <Text style={styles.quoteText} numberOfLines={2}>{m.replyTo.deleted ? t('deleted') : String(m.replyTo.body ?? (m.replyTo.attachmentMimeType ? t('attachment') : ''))}</Text>
          </View>
        ) : null}
        {shown.kind === 'deleted' ? (
          <Text style={styles.deleted}>🚫 {shown.text}</Text>
        ) : shown.kind === 'voice' ? (
          <View>
            <VoiceBubble attachment={shown.attachment} own={own} urlFor={(a) => urlFor(row.message.id, a)} />
            {shown.text ? <Text style={[styles.body, { marginTop: 6 }]}>{shown.text}</Text> : null}
          </View>
        ) : shown.kind === 'photo' ? (
          <View>
            <PhotoBubble attachment={shown.attachment} urlFor={(a) => urlFor(row.message.id, a)} />
            {shown.text ? <Text style={[styles.body, { marginTop: 6 }]}>{shown.text}</Text> : null}
          </View>
        ) : shown.kind === 'open' ? (
          <Pressable onPress={onOpenWeb} onLongPress={() => onHold(row.message)} style={styles.openBox} accessibilityRole="button">
            <Text style={styles.openText}>{shown.text}</Text>
            <Text style={styles.openHint}>{t('tap_web')}</Text>
          </Pressable>
        ) : (
          <Text style={styles.body}>{shown.text}</Text>
        )}
        <View style={styles.metaRow}>
          {m.edited ? <Text style={styles.meta}>{t('edited')}  </Text> : null}
          <Text style={styles.meta}>{timeLabel(Date.parse(m.createdAt))}</Text>
          {own ? <Text style={[styles.tick, tickOf(m.status) === 'read' && styles.tickRead]}>{`  ${tickText(tickOf(m.status))}`}</Text> : null}
        </View>
        {reactionsOf(row.message).length > 0 && shown.kind !== 'deleted' ? (
          <View style={styles.reactions}>
            {reactionsOf(row.message).map((r) => (
              <Pressable key={r.emoji} onPress={() => onReact(row.message, r.emoji)} style={[styles.reaction, r.mine && styles.reactionMine]} accessibilityRole="button" accessibilityLabel={`${r.emoji} ${r.count}`}>
                <Text style={styles.reactionText}>{r.emoji} {r.count}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#ece5dd' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', paddingHorizontal: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#cbd5e1' },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 24, color: '#0f172a' },
  titleBox: { flex: 1, paddingHorizontal: 4 },
  title: { fontSize: 17, fontWeight: '700', color: '#0f172a' },
  sub: { fontSize: 12, color: '#64748b' },
  webBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1, borderColor: '#cbd5e1' },
  webBtnText: { fontSize: 12, color: '#334155', fontWeight: '600' },
  live: { flexDirection: 'row', alignItems: 'center', gap: 10, margin: 8, padding: 12, borderRadius: 16, borderWidth: 2, borderColor: '#f43f5e', backgroundColor: '#122a78' },
  liveTag: { color: '#ffffff', backgroundColor: '#e11d48', fontSize: 11, fontWeight: '800', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  liveBox: { flex: 1 },
  liveTitle: { color: '#ffffff', fontSize: 15, fontWeight: '800' },
  liveSub: { color: '#d9e6ff', fontSize: 12 },
  liveJoin: { color: '#0a1740', backgroundColor: '#f2c94c', fontWeight: '800', fontSize: 14, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, overflow: 'hidden' },
  liveStart: { alignSelf: 'flex-end', margin: 8, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: '#fda4af', backgroundColor: '#fff1f2' },
  liveStartText: { color: '#be123c', fontWeight: '700', fontSize: 13 },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { flex: 1 },
  listContent: { paddingHorizontal: 8, paddingVertical: 8 },
  empty: { textAlign: 'center', color: '#64748b', padding: 24, transform: [{ scaleY: -1 }] },
  dayWrap: { alignItems: 'center', marginVertical: 8 },
  day: { backgroundColor: '#ffffff', color: '#475569', fontSize: 12, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  line: { flexDirection: 'row', marginVertical: 3, alignItems: 'flex-end' },
  lineOwn: { justifyContent: 'flex-end' },
  lineOther: { justifyContent: 'flex-start' },
  avatar: { width: 30, height: 30, borderRadius: 15, marginRight: 6 },
  avatarFallback: { backgroundColor: '#dbe4ff', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 11, fontWeight: '700', color: BLUE },
  bubble: { maxWidth: '80%', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
  bubbleOwn: { backgroundColor: '#d9fdd3' },
  bubbleOther: { backgroundColor: '#ffffff' },
  bubbleLeader: { borderLeftWidth: 3, borderLeftColor: GOLD },
  bubbleFailed: { borderWidth: 1, borderColor: '#fca5a5' },
  sender: { fontSize: 13, fontWeight: '700', color: BLUE, marginBottom: 2 },
  badge: { color: GOLD, fontWeight: '700', fontSize: 12 },
  body: { fontSize: 16, color: '#0f172a' },
  deleted: { fontSize: 15, fontStyle: 'italic', color: '#64748b' },
  quote: { borderLeftWidth: 3, borderLeftColor: BLUE, backgroundColor: 'rgba(0,0,0,0.05)', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, marginBottom: 4 },
  quoteName: { fontSize: 12, fontWeight: '700', color: BLUE },
  quoteText: { fontSize: 13, color: '#475569' },
  openBox: { backgroundColor: '#eef2ff', borderRadius: 8, padding: 8 },
  openText: { fontSize: 15, color: '#0f172a' },
  openHint: { fontSize: 12, color: BLUE, marginTop: 2 },
  reactions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  reaction: { backgroundColor: '#ffffff', borderRadius: 999, borderWidth: 1, borderColor: '#e2e8f0', paddingHorizontal: 8, paddingVertical: 3 },
  reactionMine: { backgroundColor: '#dbe4ff', borderColor: '#80abff' },
  reactionText: { fontSize: 13, color: '#0f172a' },
  metaRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 2 },
  meta: { fontSize: 11, color: '#64748b' },
  tick: { fontSize: 11, color: '#64748b', fontWeight: '700' },
  tickRead: { color: '#2563eb' },
  failedText: { fontSize: 12, color: '#b91c1c', marginTop: 2 },
  failedRow: { flexDirection: 'row', gap: 18, marginTop: 4 },
  link: { fontSize: 13, fontWeight: '700', color: BLUE },
  composerWrap: { backgroundColor: '#f1f5f9' },
  replyBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', paddingHorizontal: 12, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#cbd5e1' },
  replyName: { fontSize: 12, fontWeight: '700', color: BLUE },
  replyText: { fontSize: 13, color: '#475569' },
  replyClose: { fontSize: 16, color: '#64748b', paddingHorizontal: 8 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 8, paddingVertical: 6, gap: 6 },
  sideBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  sideBtnText: { fontSize: 20 },
  input: { flex: 1, minHeight: 42, maxHeight: 120, backgroundColor: '#ffffff', borderRadius: 21, paddingHorizontal: 14, paddingVertical: 8, fontSize: 16, color: '#0f172a' },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: BLUE, alignItems: 'center', justifyContent: 'center' },
  sendOff: { backgroundColor: '#94a3b8' },
  pendingPhoto: { width: 220, height: 220, borderRadius: 10, marginBottom: 4 },
  sendText: { color: '#ffffff', fontSize: 18 },
  notice: { backgroundColor: '#fff7ed', padding: 12, borderTopWidth: 1, borderTopColor: '#fed7aa', flexDirection: 'row', alignItems: 'center', gap: 10 },
  noticeText: { flex: 1, fontSize: 14, color: '#9a3412' },
  noticeBtn: { backgroundColor: BLUE, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  noticeBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
});
