import { memo, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { OutboxItem, ServerMessage } from '../core/chatStore';
import { attachmentLabel, describe, tickOf, tickText, timeLabel, transcriptOf, translationOf, clock, type Row, type ShownAttachment } from '../core/chatView';
import { reactionsOf } from '../core/messageActions';
import { plainText } from '../core/richText';
import { plural, t, type Lang } from '../core/texts';
import { Avatar } from './Avatar';
import { FileBubble, PhotoBubble, VideoBubble, VoiceBubble } from './MediaBubbles';
import { RichText } from './RichText';
import { CardFrame, CardView, type CardActs } from './CardView';
import { cardOf } from '../core/cards';
import { firstUrl, type LinkPreview } from '../core/linkPreview';
import { LinkCard } from './LinkCard';
import { SwipeRow } from './SwipeRow';

// One line of the chat: a day, the "new messages" line, a message waiting to be sent, or a message.

const BLUE = '#16349a';
const GOLD = '#b8891b';

export interface RowActs extends CardActs {
  onOpenWeb: () => void;
  onHold: (m: ServerMessage) => void;
  onReact: (m: ServerMessage, emoji: string) => void;
  onReply: (m: ServerMessage) => void;
  onRetry: (o: OutboxItem) => void;
  onDiscard: (o: OutboxItem) => void;
  onLink: (href: string) => void;
  linkPreview: (url: string) => Promise<LinkPreview | null | undefined>;
  /** The message a reply answers was tapped. */
  onGoTo: (id: string) => void;
  urlFor: (messageId: string, attachmentId: string) => Promise<string | null>;
  /** Several messages are being chosen: this one is added or taken off. */
  onToggle: (m: ServerMessage) => void;
}

interface Props { row: Row; isPrivate: boolean; origin: string; token: string | null; canReply: boolean; lit: boolean; /** null: no messages are being chosen; otherwise whether this one is. */ chosen: boolean | null; /** The phone reads the screen aloud: every message gets a button for its menu. */ reader: boolean; acts: RowActs }

export const MessageRow = memo(function MessageRow({ row, ...rest }: Props) {
  if (row.type === 'day') return <View style={styles.dayWrap}><Text style={styles.day}>{row.label}</Text></View>;
  if (row.type === 'new') return <View style={styles.newWrap}><Text style={styles.newText}>{plural('new_one', 'new_other', row.count)}</Text></View>;
  if (row.type === 'pending') return <Waiting o={row.item} acts={rest.acts} />;
  const { chosen, acts } = rest;
  if (chosen === null) return <Message message={row.message} {...rest} />;
  const gone = (row.message as Record<string, unknown>).deleted === true || (row.message as Record<string, unknown>).kind === 'JOINED';
  // While choosing, a touch anywhere on the message ticks it, and nothing inside it answers.
  return (
    <Pressable onPress={() => !gone && acts.onToggle(row.message)} style={[styles.choosing, chosen && styles.chosen]} accessibilityRole="checkbox" accessibilityState={{ checked: chosen, disabled: gone }}>
      <View style={[styles.box, chosen && styles.boxOn, gone && { opacity: 0 }]}><Text style={styles.boxText}>{chosen ? '✓' : ''}</Text></View>
      <View style={{ flex: 1 }} pointerEvents="none"><Message message={row.message} {...rest} /></View>
    </Pressable>
  );
});

function Waiting({ o, acts }: { o: OutboxItem; acts: RowActs }) {
  const media = o.media;
  return (
    <View style={[styles.line, styles.lineOwn]}>
      <View style={[styles.bubble, styles.bubbleOwn, o.state === 'failed' && styles.bubbleFailed]}>
        {media?.kind === 'photo' ? <Image source={{ uri: media.uri }} style={styles.pendingPhoto} resizeMode="cover" /> : null}
        {media && media.kind !== 'photo' ? <Text style={styles.body}>{attachmentLabel(media.kind, media.name)}{media.durationMs ? ` ${clock(media.durationMs)}` : ''}</Text> : null}
        {o.body ? <Text style={styles.body}>{plainText(o.body)}</Text> : null}
        {o.state === 'failed' ? (
          <View>
            <Text style={styles.failedText}>{t('not_sent')}{o.lastError ? `: ${o.lastError}` : ''}</Text>
            <View style={styles.failedRow}>
              <Pressable onPress={() => acts.onRetry(o)}><Text style={styles.link}>{t('try_again')}</Text></Pressable>
              <Pressable onPress={() => acts.onDiscard(o)}><Text style={[styles.link, { color: '#b91c1c' }]}>{t('delete')}</Text></Pressable>
            </View>
          </View>
        ) : (
          <Text style={styles.meta}>🕓 {t('waiting')}</Text>
        )}
      </View>
    </View>
  );
}

/** "Translated from French · Show original". */
function TranslationNote({ from, original, onToggle }: { from: Lang; original: boolean; onToggle: () => void }) {
  return (
    <Text style={styles.note}>
      {original ? '' : `🌐 ${t('translated_from', { language: t(from === 'fr' ? 'french' : 'english') })} · `}
      <Text style={styles.noteLink} onPress={onToggle}>{t(original ? 'show_translation' : 'show_original')}</Text>
    </Text>
  );
}

function Message({ message, isPrivate, origin, token, canReply, lit, reader, acts }: Omit<Props, 'row' | 'chosen'> & { message: ServerMessage }) {
  const [original, setOriginal] = useState(false);
  const [saidOriginal, setSaidOriginal] = useState(false);
  const m = message as Record<string, any>;
  const own = Boolean(m.isOwn);
  const shown = describe(message);
  if (m.kind === 'JOINED') return <View style={styles.dayWrap}><Text style={styles.day}>{shown.text}</Text></View>;

  const badge = m.senderBadge === 'NATIONAL_COORDINATOR' ? t('coordinator') : m.senderBadge ? String(m.senderBadge) : m.senderLeader ? t('leader') : '';
  const hold = () => acts.onHold(message);
  const card = shown.kind === 'open' ? cardOf(message) : null;
  if (card) return <CardFrame lit={lit}><CardView message={message} card={card} origin={origin} token={token} acts={acts} onHold={() => acts.onHold(message)} /></CardFrame>;
  const urlFor = (a: string) => acts.urlFor(message.id, a);
  const translated = shown.kind === 'deleted' ? null : translationOf(message);
  const words = translated && !original ? translated.words : shown.text;
  const said = shown.kind === 'media' && shown.items.some((a) => a.type === 'voice') ? transcriptOf(message) : null;

  return (
    <SwipeRow enabled={canReply && shown.kind !== 'deleted'} onReply={() => acts.onReply(message)}>
      <View style={[styles.line, own ? styles.lineOwn : styles.lineOther, lit && styles.lit]}>
        {!own && !isPrivate && <Avatar name={String(m.senderName ?? '')} url={m.senderPhotoUrl ?? null} origin={origin} token={token} />}
        {/* Not one single thing for a screen reader: the words, the play button and the reactions are each reached on their own. */}
        <Pressable accessible={false} onLongPress={hold} style={[styles.bubble, own ? styles.bubbleOwn : styles.bubbleOther, badge ? styles.bubbleLeader : null]}>
          {!own && !isPrivate && (
            <Text style={styles.sender} numberOfLines={1}>
              {String(m.senderName ?? '')}
              {badge ? <Text style={styles.badge}>{`  ★ ${badge}`}</Text> : null}
            </Text>
          )}
          {m.forwarded && shown.kind !== 'deleted' ? <Text style={styles.forwarded}>↪ {t('forwarded')}</Text> : null}
          {m.replyTo ? (
            <Pressable onPress={() => acts.onGoTo(String(m.replyTo.id))} onLongPress={hold} style={styles.quote}>
              <Text style={styles.quoteName} numberOfLines={1}>{String(m.replyTo.senderName ?? (m.replyTo.isOwn ? t('you') : ''))}</Text>
              <Text style={styles.quoteText} numberOfLines={2}>{m.replyTo.deleted ? t('deleted') : m.replyTo.body ? plainText(String(m.replyTo.body)) : m.replyTo.attachmentMimeType ? t('attachment') : ''}</Text>
            </Pressable>
          ) : null}
          {shown.kind === 'deleted' ? (
            <Text style={styles.deleted}>🚫 {shown.text}</Text>
          ) : shown.kind === 'open' ? (
            <Pressable onPress={acts.onOpenWeb} onLongPress={hold} style={styles.openBox} accessibilityRole="button">
              <Text style={styles.openText}>{plainText(shown.text)}</Text>
              <Text style={styles.openHint}>{t('tap_web')}</Text>
            </Pressable>
          ) : (
            <>
              {shown.kind === 'media' && shown.label ? <Text style={styles.label}>🎓 {shown.label}</Text> : null}
              {shown.kind === 'media' ? shown.items.map((a) => <Attachment key={a.id} a={a} own={own} who={own ? '' : String(m.senderName ?? '')} urlFor={urlFor} />) : null}
              {words ? <RichText text={words} onLink={acts.onLink} onHold={hold} /> : null}
              {firstUrl(shown.text) ? <LinkCard url={firstUrl(shown.text)!} load={acts.linkPreview} onOpen={acts.onLink} onHold={hold} /> : null}
              {translated ? <TranslationNote from={translated.from} original={original} onToggle={() => setOriginal(!original)} /> : null}
              {said ? (
                <View style={styles.said}>
                  <Text style={styles.saidTitle}>{t('transcript')}</Text>
                  <RichText text={saidOriginal && said.original ? said.original : said.text} style={styles.saidText} onLink={acts.onLink} onHold={hold} lines={4} longFrom={220} />
                  {said.original ? <TranslationNote from={said.from} original={saidOriginal} onToggle={() => setSaidOriginal(!saidOriginal)} /> : null}
                </View>
              ) : null}
            </>
          )}
          <View style={styles.metaRow}>
            {m.pinned ? <Text style={styles.meta}>📌 </Text> : null}
            {m.edited ? <Text style={styles.meta}>{t('edited')}  </Text> : null}
            <Text style={styles.meta}>{timeLabel(Date.parse(m.createdAt))}</Text>
            {own ? <Text style={[styles.tick, tickOf(m.status) === 'read' && styles.tickRead]}>{`  ${tickText(tickOf(m.status))}`}</Text> : null}
          </View>
          {reader && shown.kind !== 'deleted' ? <Pressable onPress={hold} style={styles.menuBtn} accessibilityRole="button" accessibilityLabel={t('message_menu')}><Text style={styles.link}>⋯</Text></Pressable> : null}
          {reactionsOf(message).length > 0 && shown.kind !== 'deleted' ? (
            <View style={styles.reactions}>
              {reactionsOf(message).map((r) => (
                <Pressable key={r.emoji} onPress={() => acts.onReact(message, r.emoji)} style={[styles.reaction, r.mine && styles.reactionMine]} accessibilityRole="button" accessibilityLabel={`${r.emoji} ${r.count}`}>
                  <Text style={styles.reactionText}>{r.emoji} {r.count}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </Pressable>
      </View>
    </SwipeRow>
  );
}

function Attachment({ a, own, who, urlFor }: { a: ShownAttachment; own: boolean; who: string; urlFor: (id: string) => Promise<string | null> }) {
  return (
    <View style={styles.attachment}>
      {a.language ? <Text style={styles.listen}>🎧 {t(a.language === 'fr' ? 'listen_fr' : 'listen_en')}</Text> : null}
      {a.type === 'voice' ? <VoiceBubble attachment={a} own={own} who={who} urlFor={urlFor} /> : a.type === 'photo' ? <PhotoBubble attachment={a} urlFor={urlFor} /> : a.type === 'video' ? <VideoBubble attachment={a} urlFor={urlFor} /> : <FileBubble attachment={a} urlFor={urlFor} />}
    </View>
  );
}

const styles = StyleSheet.create({
  choosing: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12 },
  chosen: { backgroundColor: 'rgba(22,52,154,0.14)' },
  box: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#64748b', backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: BLUE, borderColor: BLUE },
  boxText: { color: '#ffffff', fontSize: 14, fontWeight: '900' },
  dayWrap: { alignItems: 'center', marginVertical: 8 },
  day: { backgroundColor: '#ffffff', color: '#475569', fontSize: 12, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' },
  newWrap: { alignItems: 'center', marginVertical: 8, marginHorizontal: -8, paddingVertical: 6, backgroundColor: 'rgba(22,52,154,0.12)' },
  newText: { color: BLUE, fontSize: 13, fontWeight: '800' },
  line: { flexDirection: 'row', marginVertical: 3, alignItems: 'flex-end', borderRadius: 12 },
  lit: { backgroundColor: 'rgba(242,201,76,0.45)' },
  lineOwn: { justifyContent: 'flex-end' },
  lineOther: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '80%', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
  bubbleOwn: { backgroundColor: '#d9fdd3' },
  bubbleOther: { backgroundColor: '#ffffff' },
  bubbleLeader: { borderLeftWidth: 3, borderLeftColor: GOLD },
  bubbleFailed: { borderWidth: 1, borderColor: '#fca5a5' },
  sender: { fontSize: 13, fontWeight: '700', color: BLUE, marginBottom: 2 },
  badge: { color: GOLD, fontWeight: '700', fontSize: 12 },
  body: { fontSize: 16, color: '#0f172a' },
  label: { fontSize: 13, fontWeight: '700', color: '#7c5a10', marginBottom: 4 },
  attachment: { marginBottom: 4 },
  listen: { fontSize: 12, color: '#475569', marginBottom: 2 },
  note: { fontSize: 12, color: '#64748b', marginTop: 2 },
  noteLink: { fontWeight: '700', color: '#047857', textDecorationLine: 'underline' },
  said: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#cbd5e1', marginTop: 4, paddingTop: 4 },
  saidTitle: { fontSize: 11, fontWeight: '700', color: '#64748b' },
  saidText: { fontSize: 14, color: '#1e293b' },
  forwarded: { fontSize: 12, fontStyle: 'italic', color: '#64748b', marginBottom: 2 },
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
  menuBtn: { alignSelf: 'flex-end', minWidth: 48, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  metaRow: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 2 },
  meta: { fontSize: 11, color: '#64748b' },
  tick: { fontSize: 11, color: '#64748b', fontWeight: '700' },
  tickRead: { color: '#2563eb' },
  failedText: { fontSize: 12, color: '#b91c1c', marginTop: 2 },
  failedRow: { flexDirection: 'row', gap: 18, marginTop: 4 },
  link: { fontSize: 13, fontWeight: '700', color: BLUE },
  pendingPhoto: { width: 220, height: 220, borderRadius: 10, marginBottom: 4 },
});
