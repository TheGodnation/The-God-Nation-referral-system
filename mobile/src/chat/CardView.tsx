import { useEffect, useState, type ReactNode } from 'react';
import { Alert, AppState, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ServerMessage } from '../core/chatStore';
import { wasHeard } from './voice';
import { gatheringOf, LEVELS, ratedLine, ratingOf, type Card, type Gathering, type Level, type Rating, type RatingQuiz } from '../core/cards';
import { plural, t } from '../core/texts';
import { Avatar } from './Avatar';

// The special cards of an assembly's chat, drawn like the website's: a teaching, the reading of the day, a gathering (meditation or
// prayer) and the rating of a teaching. Their button opens the page of the website; a teaching is rated here.

export interface CardActs {
  onOpenPage: (path: string) => void;
  gathering: (eventId: string) => Promise<unknown | null>;
  rate: (messageId: string, level: Level | null) => Promise<unknown | null>;
  /** "Share" on a meditation or prayer card: the phone's own list (WhatsApp, Facebook…). */
  shareGathering: (eventId: string, title: string, when: string) => void;
}
interface Props { message: ServerMessage; card: Card; origin: string; token: string | null; acts: CardActs; onHold: () => void }

export function CardView({ message, card, origin, token, acts, onHold }: Props) {
  if (card.type === 'teaching') {
    return (
      <Pressable onPress={() => acts.onOpenPage(card.to)} onLongPress={onHold} style={[styles.card, styles.teaching]} accessibilityRole="button">
        <Text style={styles.teachingTag}>📖 {t('teaching').toUpperCase()}</Text>
        <Text style={styles.title}>{card.title}</Text>
        {card.parts ? <Text style={styles.small}>{card.parts}</Text> : null}
        <Text style={[styles.status, card.tone === 'good' ? styles.good : card.tone === 'warn' ? styles.warn : card.tone === 'next' ? styles.next : null]}>{card.status}</Text>
        {card.totals ? <Text style={[styles.small, { marginTop: 6 }]}>{card.totals}</Text> : null}
        <Text style={styles.teachingOpen}>{t('open')} →</Text>
      </Pressable>
    );
  }
  if (card.type === 'daily') {
    return (
      <Pressable onPress={() => acts.onOpenPage(card.to)} onLongPress={onHold} style={[styles.card, styles.daily]} accessibilityRole="button">
        {card.image ? <Image source={{ uri: `${origin}${card.image}` }} style={styles.dailyImage} resizeMode="contain" /> : null}
        <View style={styles.dailyHead}>
          <View style={{ flex: 1 }}>
            <Text style={styles.ribbon}>👑 DOMINION CLINIC</Text>
            <Text style={styles.dailyTitle}>{card.title}</Text>
            <Text style={styles.dailyDate}>{card.date}</Text>
          </View>
          <View style={styles.day}><Text style={styles.dayWord} maxFontSizeMultiplier={1.1}>{t('d_day').toUpperCase()}</Text><Text style={styles.dayNumber} maxFontSizeMultiplier={1.1}>{card.day}</Text></View>
        </View>
        <View style={styles.body}>
          {card.excerpt ? <Text style={styles.excerpt} numberOfLines={6}>{card.excerpt}</Text> : null}
          <Text style={styles.note}>{card.note}</Text>
          {card.taught ? <Text style={styles.taught}>{card.taught}</Text> : null}
          {card.score ? <Text style={[styles.status, styles.good]}>{card.score}</Text> : null}
          <GoldButton label={card.button} />
          <Text style={[styles.small, { marginTop: 8 }]}>{card.counts}</Text>
        </View>
      </Pressable>
    );
  }
  if (card.type === 'gathering') return <GatheringView eventId={card.eventId} origin={origin} token={token} acts={acts} onHold={onHold} />;
  return <RatingView message={message} rating={card.rating} origin={origin} token={token} acts={acts} onHold={onHold} />;
}

const GoldButton = ({ label }: { label: string }) => <View style={styles.gold}><Text style={styles.goldText}>{label}</Text></View>;

const LOOK_MS = 20_000;
/** What was last known of each gathering, so a card scrolled back into view is not empty for a moment. */
const known = new Map<string, unknown>();

function GatheringView({ eventId, origin, token, acts, onHold }: { eventId: string; origin: string; token: string | null; acts: CardActs; onHold: () => void }) {
  const [g, setG] = useState<Gathering | null>(() => gatheringOf(known.get(eventId)));
  const on = g?.on ?? true;
  useEffect(() => {
    let alive = true;
    const look = () => {
      if (AppState.currentState !== 'active') return;
      void acts.gathering(eventId).then((answer) => {
        if (!alive || !answer) return;
        known.set(eventId, answer);
        setG(gatheringOf(answer));
      });
    };
    look();
    // While it is on, the card follows it; an old one is asked for once.
    const timer = on ? setInterval(look, LOOK_MS) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [eventId, acts, on]);
  const enter = () => acts.onOpenPage(`/member/room/${eventId}`);
  if (!g) return <Pressable onPress={enter} onLongPress={onHold} style={[styles.card, styles.room]} accessibilityRole="button"><Text style={styles.roomTitle}>{t('g_meditation_prayer')}</Text><GoldButton label={`▶ ${t('g_enter')}`} /></Pressable>;
  return (
    <Pressable onPress={g.button ? enter : undefined} onLongPress={onHold} style={styles.card} accessibilityRole="button">
      <View style={styles.room}>
        <View style={styles.roomTop}>
          {g.live ? <Text style={styles.live}>● {g.live}</Text> : null}
          <Text style={styles.kicker}>{g.kicker.toUpperCase()}</Text>
        </View>
        <Text style={styles.roomTitle}>{g.title}</Text>
        <Text style={styles.roomWhen}>{g.when}</Text>
        {g.status ? <Text style={styles.roomStatus}>{g.status}</Text> : null}
      </View>
      {g.scripture ? <Text style={styles.scripture} numberOfLines={3}>{g.scripture}</Text> : null}
      <View style={styles.body}>
        {g.button ? <GoldButton label={`▶ ${g.button}`} /> : null}
        {g.button ? (
          <Pressable onPress={() => acts.shareGathering(eventId, g.title, g.when)} style={styles.shareBtn} accessibilityRole="button">
            <Text style={styles.shareText}>📤 {t('g_share')}</Text>
          </Pressable>
        ) : null}
        <View style={styles.people}>
          {g.faces.map((f, i) => <View key={f.personId} style={{ marginLeft: i ? -8 : 0 }}><Avatar name={f.name} url={f.photoUrl} origin={origin} token={token} size={28} bare /></View>)}
          <Text style={[styles.small, { flex: 1, marginLeft: g.faces.length ? 8 : 0 }]}>{[g.present, g.reactions].filter(Boolean).join(' · ')}</Text>
        </View>
        {g.reward ? <Text style={[styles.status, styles.warn]}>{g.reward}</Text> : null}
      </View>
    </Pressable>
  );
}

const TONE: Record<Level, string> = { EXCELLENT: '#15803d', VERY_GOOD: '#047857', GOOD: '#0369a1', KEEP_GROWING: '#b45309' };

/** On the card of a scripture teaching each remark has a soft colour of its own; the chosen one is full. */
const SOFT: Record<Level, { back: string; line: string; ink: string; full: string }> = {
  EXCELLENT: { back: '#e7f7ec', line: '#a7dfb9', ink: '#14693a', full: '#17803f' },
  VERY_GOOD: { back: '#e3f7f4', line: '#99ddd4', ink: '#0b655c', full: '#0f766e' },
  GOOD: { back: '#e6f1fe', line: '#a9cdf8', ink: '#1a4f97', full: '#1d4ed8' },
  KEEP_GROWING: { back: '#fff4dd', line: '#f3d28d', ink: '#8a5207', full: '#a85f06' },
};

type RatingProps = { message: ServerMessage; rating: Rating; origin: string; token: string | null; acts: CardActs; onHold: () => void };

function RatingView({ message, rating, origin, token, acts, onHold }: RatingProps) {
  const [now, setNow] = useState(rating);
  const [busy, setBusy] = useState(false);
  const key = JSON.stringify(rating);
  useEffect(() => setNow(JSON.parse(key) as Rating), [key]);
  const choose = async (level: Level) => {
    if (busy) return;
    setBusy(true);
    const card = ratingOf(await acts.rate(message.id, now.mine === level ? null : level));
    setBusy(false);
    if (card) setNow(card);
    else Alert.alert('', t('r_failed'));
  };
  const quiz = now.quiz;
  const levels = (
    <View style={styles.levels}>
      {LEVELS.map((l) => {
        const mine = now.mine === l;
        const look = quiz ? { backgroundColor: mine ? SOFT[l].full : SOFT[l].back, borderColor: mine ? SOFT[l].full : SOFT[l].line, borderRadius: 13 } : mine ? { backgroundColor: TONE[l], borderColor: TONE[l] } : null;
        return (
          <Pressable key={l} onPress={() => void choose(l)} disabled={busy} style={[styles.level, look]} accessibilityRole="button" accessibilityState={{ selected: mine }}>
            <Text style={[styles.levelText, quiz && { color: SOFT[l].ink }, mine && { color: '#ffffff' }]}>{t(`r_${l}`)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
  if (quiz) return <ScriptureView now={now} quiz={quiz} levels={levels} origin={origin} token={token} acts={acts} onHold={onHold} />;
  return (
    <Pressable accessible={false} onLongPress={onHold} style={[styles.card, styles.rating]}>
      <Text style={styles.ratingTitle}>📖 {t('r_title', { name: now.teacher, topic: now.topic })}</Text>
      {now.canRate ? (
        <>
          <Text style={styles.small}>{t('r_listen')}</Text>
          {levels}
          {now.mine ? <Text style={styles.small}>✓ {t('r_chose', { level: t(`r_${now.mine}`) })}. {t('r_again')}</Text> : null}
        </>
      ) : now.own ? <Text style={styles.small}>{t('r_own')}</Text> : null}
      <Text style={[styles.small, { marginTop: 8, fontWeight: '700' }]}>{ratedLine(now)}</Text>
      {now.total > 0 ? <Text style={styles.small}>{LEVELS.filter((l) => now.counts[l] > 0).map((l) => `${t(`r_${l}`)}: ${now.counts[l]}`).join(' · ')}</Text> : null}
    </Pressable>
  );
}

/** The card after a daily scripture teaching, drawn like the website's (docs/scripture-teachers/card-colours.html). */
function ScriptureView({ now, quiz, levels, origin, token, acts, onHold }: Omit<RatingProps, 'message' | 'rating'> & { now: Rating; quiz: RatingQuiz; levels: ReactNode }) {
  const [all, setAll] = useState(false);
  const ask = () => acts.onOpenPage(`/member/scripture/${quiz.turnId}${wasHeard(quiz.voiceId) ? '?heard=1' : ''}`);
  return (
    <Pressable accessible={false} onLongPress={onHold} style={[styles.card, { backgroundColor: '#f3f9ff' }]}>
      <View style={styles.sHead}>
        <Text style={styles.kicker}>{t('q_program').toUpperCase()}</Text>
        <Text style={styles.sTitle}>{now.topic.charAt(0).toUpperCase() + now.topic.slice(1)}</Text>
        <View style={styles.sWho}>
          <View style={styles.sRing}><Avatar name={now.teacher} url={quiz.teacherPhoto} origin={origin} token={token} size={38} bare /></View>
          <View style={{ flex: 1 }}><Text style={styles.sName} numberOfLines={1}>{now.teacher}</Text><Text style={styles.sTaught}>{t('q_has_taught')}</Text></View>
        </View>
      </View>
      <View style={styles.body}>
        {now.canRate ? (
          <>
            {now.mine ? <Text style={[styles.small, { fontWeight: '700', color: SOFT.EXCELLENT.ink }]}>✓ {t('r_chose', { level: t(`r_${now.mine}`) })}</Text> : <Text style={styles.small}>{t('r_listen')}</Text>}
            {levels}
            {now.mine ? <Text style={styles.small}>{t('r_again')}</Text> : null}
          </>
        ) : now.own ? <Text style={styles.small}>{t('r_own')}</Text> : null}
        {quiz.mine ? (
          <Pressable onPress={ask} style={[styles.quiz, { backgroundColor: '#0d6b45' }]} accessibilityRole="button">
            <Text style={[styles.quizTitle, { flex: 1, color: '#ffffff' }]}>✓ {quiz.mine}</Text>
            {quiz.mineTokens ? <Text style={styles.crown}>{quiz.mineTokens}</Text> : null}
          </Pressable>
        ) : quiz.open ? (
          <Pressable onPress={ask} style={styles.quiz} accessibilityRole="button">
            <View style={styles.quizMark}><Text style={styles.quizMarkText} allowFontScaling={false}>?</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.quizTitle}>{t('q_3')} <Text style={{ fontSize: 14, fontWeight: '600' }}>{t('q_on', { name: now.teacher.split(' ')[0] ?? '' })}</Text></Text>
              <Text style={styles.quizSub}>{t(now.own ? 'q_see' : quiz.ready ? 'q_listen' : 'q_preparing')}</Text>
            </View>
            <Text style={styles.quizGo}>›</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={styles.sLow}>
        <Text style={styles.sLowTitle}>{t('q_names')}</Text>
        <Text style={styles.sLowLine}>{ratedLine(now)}{quiz.answered > 0 ? ` · ${plural('q_answered_one', 'q_answered_other', quiz.answered)}` : ''}</Text>
        {now.total > 0 ? <View style={styles.sCounts}>{LEVELS.filter((l) => now.counts[l] > 0).map((l) => <Text key={l} style={[styles.tag, { backgroundColor: SOFT[l].back, color: SOFT[l].ink }]}>{now.counts[l]} × {t(`r_${l}`)}</Text>)}</View> : null}
        {(all ? quiz.people : quiz.people.slice(0, 5)).map((p) => (
          <View key={p.personId} style={styles.person}>
            <Avatar name={p.name} url={p.photoUrl} origin={origin} token={token} size={32} bare />
            <View style={{ flex: 1 }}>
              <Text style={styles.personName} numberOfLines={1}>{p.name}</Text>
              <View style={styles.personUnder}>
                {p.level ? <Text style={[styles.tag, { backgroundColor: SOFT[p.level].back, color: SOFT[p.level].ink }]}>{t(`r_${p.level}`)}</Text> : null}
                {p.score ? <Text style={styles.personLine}>{p.score}</Text> : null}
              </View>
            </View>
            {p.tokens ? <Text style={styles.crown}>{p.tokens}</Text> : null}
          </View>
        ))}
        {!all && quiz.people.length > 5 ? <Pressable onPress={() => setAll(true)} hitSlop={8} accessibilityRole="button"><Text style={styles.sAll}>{t('q_all', { count: String(quiz.people.length) })}</Text></Pressable> : null}
      </View>
    </Pressable>
  );
}

export const CardFrame = ({ lit, children }: { lit: boolean; children: ReactNode }) => <View style={[styles.frame, lit && styles.lit]}>{children}</View>;

const styles = StyleSheet.create({
  shareBtn: { marginTop: 8, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 12, paddingVertical: 9, alignItems: 'center' },
  shareText: { fontSize: 13.5, fontWeight: '800', color: '#16349a' },
  frame: { marginVertical: 6, alignItems: 'center', borderRadius: 18 },
  lit: { backgroundColor: 'rgba(242,201,76,0.45)' },
  card: { width: '94%', maxWidth: 440, backgroundColor: '#ffffff', borderRadius: 18, overflow: 'hidden', elevation: 2 },
  title: { fontSize: 17, fontWeight: '700', color: '#0f172a', marginTop: 2 },
  small: { fontSize: 13, color: '#475569', marginTop: 2 },
  status: { alignSelf: 'flex-start', backgroundColor: '#f1f5f9', color: '#334155', fontSize: 13, fontWeight: '700', borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5, marginTop: 8, overflow: 'hidden' },
  good: { backgroundColor: '#dcfce7', color: '#166534' },
  warn: { backgroundColor: '#fef3c7', color: '#78350f' },
  next: { backgroundColor: '#e0f2fe', color: '#075985' },
  teaching: { borderWidth: 1, borderColor: '#a7f3d0', padding: 14 },
  teachingTag: { fontSize: 12, fontWeight: '800', color: '#047857', letterSpacing: 0.6 },
  teachingOpen: { fontSize: 15, fontWeight: '800', color: '#047857', marginTop: 10 },
  daily: { borderWidth: 2, borderColor: '#e0b027' },
  dailyImage: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#0f2260' },
  dailyHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#0f2260', padding: 14 },
  ribbon: { alignSelf: 'flex-start', backgroundColor: '#f2c94c', color: '#0f2260', fontSize: 11, fontWeight: '900', letterSpacing: 0.6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, overflow: 'hidden' },
  dailyTitle: { color: '#ffffff', fontSize: 18, fontWeight: '800', marginTop: 8 },
  dailyDate: { color: '#d9e6ff', fontSize: 13, marginTop: 2 },
  day: { width: 52, height: 52, borderRadius: 26, borderWidth: 2, borderColor: '#f2c94c', alignItems: 'center', justifyContent: 'center' },
  dayWord: { color: '#f2c94c', fontSize: 9, fontWeight: '800' },
  dayNumber: { color: '#f2c94c', fontSize: 18, fontWeight: '900' },
  body: { padding: 14 },
  excerpt: { fontSize: 15.5, lineHeight: 23, color: '#334155', marginBottom: 8 },
  note: { backgroundColor: '#fffbeb', color: '#78350f', fontSize: 13, fontWeight: '600', borderRadius: 8, padding: 10, overflow: 'hidden' },
  taught: { fontSize: 14, fontWeight: '700', color: '#16349a', marginTop: 8 },
  gold: { backgroundColor: '#f2c94c', borderRadius: 14, minHeight: 48, paddingHorizontal: 12, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  goldText: { color: '#0f2260', fontSize: 15.5, fontWeight: '900', textAlign: 'center' },
  room: { backgroundColor: '#0f2260', padding: 14 },
  roomTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  live: { backgroundColor: '#dc2626', color: '#ffffff', fontSize: 11, fontWeight: '900', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, overflow: 'hidden' },
  kicker: { color: '#f2c94c', fontSize: 11, fontWeight: '900', letterSpacing: 1.2, flexShrink: 1 },
  roomTitle: { color: '#ffffff', fontSize: 19, fontWeight: '800', marginTop: 5 },
  roomWhen: { color: '#c7d2fe', fontSize: 13, marginTop: 2 },
  roomStatus: { color: '#f2c94c', fontSize: 13, fontWeight: '700', marginTop: 8 },
  scripture: { fontSize: 15.5, lineHeight: 23, fontStyle: 'italic', color: '#1e293b', paddingHorizontal: 14, paddingTop: 12 },
  people: { flexDirection: 'row', alignItems: 'center', marginTop: 12 },
  rating: { backgroundColor: '#f0f9ff', borderWidth: 1, borderColor: '#bae6fd', padding: 14 },
  sHead: { backgroundColor: '#14297d', borderBottomWidth: 4, borderBottomColor: '#f2c94c', paddingHorizontal: 15, paddingTop: 13, paddingBottom: 14 },
  sTitle: { color: '#ffffff', fontSize: 22, fontWeight: '800', marginTop: 2 },
  sWho: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  sRing: { borderWidth: 2, borderColor: '#f2c94c', borderRadius: 21 },
  sName: { color: '#ffffff', fontSize: 15.5, fontWeight: '800' },
  sTaught: { color: '#cfdcff', fontSize: 13.5 },
  sLow: { backgroundColor: '#c9e8fd', paddingHorizontal: 12, paddingTop: 12, paddingBottom: 14 },
  sLowTitle: { fontSize: 15, fontWeight: '800', color: '#0f2260' },
  sLowLine: { fontSize: 13, color: '#24507c', marginTop: 1 },
  sCounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  sAll: { fontSize: 13, fontWeight: '700', color: '#122a78', textDecorationLine: 'underline', marginTop: 8 },
  quiz: { flexDirection: 'row', alignItems: 'center', gap: 11, backgroundColor: '#f3c94f', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 11, marginTop: 11 },
  quizMark: { width: 42, height: 42, borderRadius: 13, backgroundColor: '#0f2260', alignItems: 'center', justifyContent: 'center' },
  quizMarkText: { color: '#f6d774', fontSize: 21, fontWeight: '900' },
  quizTitle: { color: '#0a1740', fontSize: 16, fontWeight: '800' },
  quizSub: { color: '#3d3208', fontSize: 13, marginTop: 1 },
  quizGo: { color: '#0a1740', fontSize: 24, fontWeight: '700' },
  crown: { backgroundColor: '#f8dc83', color: '#5b3b00', fontSize: 13, fontWeight: '800', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4, overflow: 'hidden' },
  tag: { fontSize: 11.5, fontWeight: '800', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  person: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#ffffff', borderRadius: 14, paddingHorizontal: 8, paddingVertical: 7, marginTop: 6 },
  personName: { fontSize: 14.5, fontWeight: '700', color: '#0f172a' },
  personUnder: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 3, marginTop: 3 },
  personLine: { fontSize: 12.5, color: '#475569' },
  ratingTitle: { fontSize: 15.5, fontWeight: '700', color: '#082f49' },
  levels: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  level: { flexGrow: 1, flexBasis: '45%', minHeight: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 10, backgroundColor: '#ffffff', paddingHorizontal: 6 },
  levelText: { fontSize: 14, fontWeight: '700', color: '#334155', textAlign: 'center' },
});
