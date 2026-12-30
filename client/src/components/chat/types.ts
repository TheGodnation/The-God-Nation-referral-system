export interface ChatAttachment {
  id: string;
  originalFilename: string;
  mimeType: string;
  byteSize: number;
  /** Tiny blurred preview (data URL) shown before the photo downloads — for
   * a PDF, the top of its first page. */
  thumb?: string;
  /** A PDF's number of pages ("71 pages • 3.5 MB • PDF"). */
  pageCount?: number;
  /** A voice note's length in milliseconds, so it shows before the audio downloads (older voice notes do not have it). */
  durationMs?: number;
  /** One of the two clips of a voice message the central admin recorded in both languages. */
  language?: 'en' | 'fr';
}

export interface ChatReaction {
  emoji: string;
  count: number;
  mine: boolean;
}

/** Present only once a background translation has landed, and only when it
 * differs from the viewer's own language — see communityConversations.ts's
 * own translationField(). */
export interface ChatTranslation {
  sourceLanguage: 'en' | 'fr';
  translatedBody: string;
}

/** A voice note's transcript — shown whenever it's ready, regardless of
 * language; `translated`/`original` only apply when the spoken language
 * differs from the viewer's. See communityConversations.ts's own
 * transcriptField(). */
export interface ChatTranscript {
  sourceLanguage: 'en' | 'fr';
  text: string;
  translated: boolean;
  original: string | null;
}

export interface ChatReplyPreview {
  id: string;
  senderName: string;
  body: string | null;
  deleted: boolean;
  attachmentMimeType: string | null;
}

/** A teaching posted in an assembly (shown as a card): see TeachingCard. */
export interface ChatTeaching {
  id: string;
  title: string;
  mediaKind: 'AUDIO' | 'VIDEO' | 'PDF' | null;
  hasText: boolean;
  closesAt: string;
  /** Where the viewer is: not opened, started, finished (quiz open), passed, failed. */
  myState: 'NEW' | 'STARTED' | 'FINISHED' | 'PASSED' | 'FAILED';
  myPercentage: number | null;
  /** How the whole assembly is doing (the author is not counted). */
  totals?: { members: number; finished: number; taken: number; passed: number; top: { name: string; percentage: number; passed: boolean }[] } | null;
}

export type ScoreLabel = 'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'KEEP_GOING' | 'POOR';

/** One day of the Dominion Clinic daily teaching, as its card in Headquarters shows it (see server lib/dailyReadings.ts). */
export interface DailyCardInfo {
  readingId: string;
  /** The day's picture (a path under the site), shown first on the card. */
  image?: string;
  dayNumber: number;
  dateLine: string;
  hookTitle: string;
  /** The opening lines of the teaching. */
  excerpt?: string;
  doubleUntil: string;
  openUntil: string;
  /** What one correct answer earns (King's Token protocol): early (first 72 hours) and normal. */
  rates?: { block: number | null; early: number; normal: number };
  readCount: number;
  answeredCount: number;
  answerers: { personId: string; name: string; photoUrl: string | null; correct: number; label: ScoreLabel; tokens: number }[];
  mine: { read: boolean; answered: boolean; correct: number | null; tokens: number | null; canAnswer: boolean };
  /** Only for the day's teacher: the Teacher's reward given for this day. */
  teacherReward?: number | null;
  /** The reward teacher the central admin confirmed for the day. */
  taughtBy?: string | null;
}

export interface RatingCardInfo {
  teacherName: string;
  topic: string;
  /** How many gave each level, and the total. */
  total: number;
  counts: Record<'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'KEEP_GROWING', number>;
  /** Who rated, the National Coordinator first. */
  raters?: { personId: string; name: string; photoUrl: string | null; level: 'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'KEEP_GROWING'; isCoordinator?: boolean }[];
  myLevel: 'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'KEEP_GROWING' | null;
  /** The National Coordinator's own rating, shown to everyone. */
  coordinator: { name: string; level: 'EXCELLENT' | 'VERY_GOOD' | 'GOOD' | 'KEEP_GROWING' } | null;
  isOwnTeaching: boolean;
  canRate: boolean;
  /** A daily scripture teaching: its three questions, and everyone who answered with their score and King's Tokens. */
  quiz?: {
    turnId: string;
    teacher?: { personId: string; photoUrl: string | null; sex?: 'MALE' | 'FEMALE' | null };
    state: 'PREPARING' | 'OPEN' | 'CLOSED' | 'NONE';
    answered: number;
    mine: { correct: number; tokens: number } | null;
    people: { personId: string; name: string; photoUrl: string | null; correct: number; tokens: number }[];
  };
}

export interface ChatMessage {
  id: string;
  senderName: string;
  senderPhotoUrl?: string | null;
  /** "National Coordinator" — the central admin. */
  senderBadge?: string | null;
  /** A leader of this assembly: a gold edge and "★ Leader" beside the name. */
  senderLeader?: boolean;
  /** A part of a teaching in parts: its title, which part, and whether the teaching is still going on. */
  series?: { id: string; title: string; part: number; running: boolean } | null;
  /** Tapping the sender's photo/name opens /member/people/:id — absent for your own messages. */
  senderPersonId?: string | null;
  isOwn: boolean;
  /** "JOINED": the welcome line shown when someone joins (body, when set, is how many joined together). */
  kind?: 'JOINED' | 'TEACHING_RATING' | 'DAILY_READING' | 'GATHERING';
  /** A meditation or prayer card (kind GATHERING): its event, loaded from /api/gatherings/:eventId. */
  gathering?: { eventId: string } | null;
  /** The rating card of a finished weekly teaching (kind TEACHING_RATING). */
  ratingCard?: RatingCardInfo | null;
  /** The Dominion Clinic daily teaching card in Headquarters (kind DAILY_READING). */
  dailyCard?: DailyCardInfo | null;
  body: string | null;
  createdAt: string;
  deleted: boolean;
  attachments: ChatAttachment[];
  /** Marked by the central admin as a live teaching. */
  liveTeaching?: boolean;
  replyTo?: ChatReplyPreview | null;
  reactions?: ChatReaction[];
  /** Shown while a message is still being sent. */
  pending?: boolean;
  /** Typed while offline — will be sent when the network comes back. */
  queued?: boolean;
  /** Ticks on your own messages: ✓ sent, ✓✓ received, blue ✓✓ seen. */
  status?: 'sent' | 'delivered' | 'read';
  /** Deleted for everyone by the person who sent it (vs removed by a leader). */
  deletedBySender?: boolean;
  /** Changed after sending — "edited" next to the time. */
  edited?: boolean;
  /** A copy of a message from another chat — "↪ Forwarded". */
  forwarded?: boolean;
  translation?: ChatTranslation | null;
  /** One-to-one chats: "Translate" was already tapped on this message (by either person), so it is not offered again. */
  translationChecked?: boolean;
  transcript?: ChatTranscript | null;
  teaching?: ChatTeaching | null;
  /** Pinned to the top of the assembly's chat by the central admin. */
  pinned?: boolean;
}

/** Edit allowed for 15 minutes; delete for everyone for 2 days (like WhatsApp). */
export const EDIT_WINDOW_MS = 15 * 60 * 1000;
export const UNSEND_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

export function canEditMessage(m: ChatMessage, now = Date.now()) {
  return m.isOwn && !m.deleted && !m.pending && !m.queued && Boolean(m.body) && now - new Date(m.createdAt).getTime() <= EDIT_WINDOW_MS;
}

export function canUnsendMessage(m: ChatMessage, now = Date.now()) {
  return m.isOwn && !m.deleted && !m.pending && !m.queued && now - new Date(m.createdAt).getTime() <= UNSEND_WINDOW_MS;
}

export const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

export function mediaKind(mime: string | null | undefined): 'photo' | 'video' | 'voice' | 'document' | null {
  if (!mime) return null;
  if (mime.startsWith('image/')) return 'photo';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'voice';
  return 'document';
}
