import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, ImageBackground, Linking, Pressable, Share, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { newClientId, type ChatStore, type OutboxItem, type ServerMessage } from '../core/chatStore';
import { editedMessage, type ChatSync, type GroupInfo, type GroupLive, type PrivateHeader, type RefreshResult } from '../core/chatSync';
import { ChatPeople, ChatTeaching } from './ChatTop';
import { ChatBackground } from './ChatBackground';
import { gatheringLink } from '../core/shareLinks';
import type { Wallpaper } from '../core/wallpaper';
import { idOf, kindOf, paths } from '../core/chatKey';
import { applyChange, buildRows, groupActivity, presenceLabel, summaryOf, type Row } from '../core/chatView';
import type { LiveLine } from '../core/liveLine';
import { actionsFor, reactionsOf } from '../core/messageActions';
import { mergeThread, readSoFar, unreadIds } from '../core/thread';
import { linkedPage } from '../core/urlGuard';
import { ALLOWED_HOSTS } from '../config';
import { getLang, plural, t } from '../core/texts';
import { Avatar } from './Avatar';
import { ForwardSheet } from './ForwardSheet';
import * as Clipboard from 'expo-clipboard';
import { MessageMenu } from './MessageMenu';
import { MessageRow, type RowActs } from './MessageRow';
import { removeCopies } from './files';
import { pickDocument, pickPhoto, pickVideo, type FileResult, type PickedPhoto } from './media';
import { SearchPanel } from './SearchPanel';
import { stopVoice } from './voice';
import { useScreenReader } from './useScreenReader';
import { SheetMenu } from './SheetMenu';
import { copyText, selectionActions } from '../core/selection';
import type { Journey } from '../core/journey';
import { SelectionBar } from './SelectionBar';
import { AgreeBar, JourneyLine, QuickAsk } from './CoordinatorExtras';
import { TEACHING_FROM_MS, TurnStrip, TurnVoiceSheet, useMyTurn } from './MyTurn';
import { VoiceRecorder, type RecordedVoice } from './VoiceRecorder';

// A chat on the app's own screen (an assembly's or a private one): opens at once from the messages kept on the phone, shows ticks, writes
// while offline (the message waits and goes by itself), and does what the website's chat does with a message. The special cards (a
// teaching, a gathering...) open in the website. The rules (who can write, what is allowed) are the server's: this screen only shows
// what the server says.

const BLUE = '#16349a';
const GOLD = '#b8891b';
/** How many of the kept messages are drawn at first, and how many more each time the member scrolls back. */
const PAGE = 60;
/** Scrolling back to a message found by its words or by a reply: at most this many pages are brought. */
const FAR_PAGES = 20;
/** Writing or recording is told to the others again after this long (the server forgets it after 6 seconds). */
const SIGNAL_MS = 3000;

interface Props {
  chatKey: string;
  origin: string;
  store: ChatStore;
  sync: ChatSync;
  live: LiveLine;
  /** A current access token for pictures (they need the phone's sign-in). */
  accessToken: () => Promise<string | null>;
  onBack: () => void;
  /** Leave this screen and open the same chat in the website (cards, or when writing is held back). */
  onOpenWeb: () => void;
  /** Leave this screen for a page of the website (the live event, the group's page, a link of ours). */
  onOpenPage: (path: string) => void;
  /** Another chat of the app, on its own screen (a private message announced at the top of a group). */
  onOpenChat: (chatKey: string) => void;
}


export function ChatScreen({ chatKey, origin, store, sync, live, onBack, onOpenPage, onOpenChat, ...given }: Props) {
  // The app draws itself again when the keyboard moves: these two stay the same here, so that nothing is asked again for it.
  const latest = useRef(given);
  latest.current = given;
  const accessToken = useCallback(() => latest.current.accessToken(), []);
  const onOpenWeb = useCallback(() => latest.current.onOpenWeb(), []);
  const isPrivate = kindOf(chatKey) === 'private';
  const [kept, setKept] = useState<ServerMessage[]>(() => store.messages(chatKey, PAGE));
  /** Older messages brought by scrolling back: on the screen only, never kept on the phone. */
  const [older, setOlder] = useState<ServerMessage[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>(() => store.outbox(chatKey));
  const [header, setHeader] = useState<PrivateHeader | null>(() => (isPrivate ? sync.header(chatKey) : null));
  const [info, setInfo] = useState<GroupInfo | null>(() => (isPrivate ? null : sync.keptInfo(chatKey)));
  const [state, setState] = useState<RefreshResult | null>(null);
  const [loaded, setLoaded] = useState(() => store.messages(chatKey, 1).length > 0);
  const [online, setOnline] = useState(true);
  const [text, setText] = useState(() => store.getMeta(`draft:${chatKey}`) ?? '');
  const [reply, setReply] = useState<ServerMessage | null>(null);
  const [editing, setEditing] = useState<ServerMessage | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  /** The message a finger was held on. */
  const [menuFor, setMenuFor] = useState<ServerMessage | null>(null);
  const [sheet, setSheet] = useState<'attach' | 'more' | null>(null);
  const [searching, setSearching] = useState(false);
  const [forwarding, setForwarding] = useState<ServerMessage[] | null>(null);
  /** The messages chosen together (empty: none are being chosen). */
  const [chosen, setChosen] = useState<string[]>([]);
  const [journey, setJourney] = useState<Journey | null>(null);
  const [agreement, setAgreement] = useState(false);
  const [liveNow, setLiveNow] = useState<GroupLive | null>(null);
  const [wallpaper, setWallpaper] = useState<Wallpaper>(() => sync.keptWallpaper());
  useEffect(() => {
    let alive = true;
    void sync.wallpaper().then((w) => alive && w && setWallpaper(w));
    return () => {
      alive = false;
    };
  }, [sync]);
  /** The first unread message when the chat was opened, with how many there were. */
  const [fresh, setFresh] = useState<{ id: string; count: number } | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [away, setAway] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const title = isPrivate ? header?.title ?? t('private_chat') : info?.name ?? store.getMeta(`title:${chatKey}`) ?? t('assembly_chat');
  const canPost = state?.canPost !== false;
  const held = Boolean(state?.agreementRequired || state?.muted);
  // My own scripture teaching to come in this assembly, and the voice message I just recorded while it waits.
  const { turn, reload: reloadTurn } = useMyTurn(sync, chatKey, !isPrivate);
  const [turnVoice, setTurnVoice] = useState<RecordedVoice | null>(null);
  const turnWaits = Boolean(turn && !turn.kept && !held);

  const reader = useScreenReader();
  const list = useRef<FlatList<Row> | null>(null);
  const shown = useRef(PAGE);
  const noMore = useRef(false);
  const olderRef = useRef(older);
  const seen = useRef(new Set<string>());
  const unread = useRef<string[]>([]);
  const readTo = useRef<string | null>(null);
  const opened = useRef(false);
  const busy = useRef(false);
  const again = useRef(false);

  const keptRef = useRef(kept);
  const reload = useCallback(() => {
    const now = store.messages(chatKey, shown.current);
    // While older ones are on the screen, a message that new ones pushed out of the kept list stays: no hole in what is read.
    if (olderRef.current.length && now.length) {
      const pushed = keptRef.current.filter((m) => Date.parse(m.createdAt) < Date.parse(now[0].createdAt));
      if (pushed.length) {
        olderRef.current = mergeThread(olderRef.current, pushed);
        setOlder(olderRef.current);
      }
    }
    keptRef.current = now;
    setKept(now);
    setOutbox(store.outbox(chatKey));
  }, [store, chatKey]);
  const everything = useCallback(() => mergeThread(olderRef.current, store.messages(chatKey, shown.current)), [store, chatKey]);
  /** A change to one message, wherever it is (the kept ones are changed by chatSync). */
  const change = useCallback(
    (id: string, how: (m: ServerMessage) => ServerMessage | null) => {
      keptRef.current = keptRef.current.filter((m) => m.id !== id);
      if (olderRef.current.some((m) => m.id === id)) {
        olderRef.current = olderRef.current.flatMap((m) => (m.id === id ? how(m) ?? [] : m));
        setOlder(olderRef.current);
      }
      reload();
    },
    [reload],
  );

  /** One more page of earlier messages: first those kept on the phone, then the server's. False when there are no more, or no network. */
  const bring = useCallback(async (): Promise<boolean> => {
    const before = everything();
    if (olderRef.current.length === 0 && store.messages(chatKey, shown.current + 1).length > shown.current) {
      shown.current += PAGE;
      reload();
      return true;
    }
    if (noMore.current || !before.length) return false;
    const page = await sync.older(chatKey, before[0].id);
    if (!page) return false;
    noMore.current = !page.hasMore;
    olderRef.current = mergeThread(page.items, olderRef.current);
    setOlder(olderRef.current);
    return page.items.length > 0;
  }, [chatKey, everything, reload, store, sync]);
  /** Two who ask at the same moment (the finger, and the opening at the first unread) get the same page. */
  const bringing = useRef<Promise<boolean> | null>(null);
  const back = useCallback(() => {
    bringing.current ??= bring().finally(() => {
      bringing.current = null;
    });
    return bringing.current;
  }, [bring]);
  const pulling = useRef(false);
  const showOlder = useCallback(async () => {
    if (pulling.current) return;
    pulling.current = true;
    setLoadingOlder(true);
    try {
      await back();
    } finally {
      pulling.current = false;
      setLoadingOlder(false);
    }
  }, [back]);

  const rows = useMemo(() => buildRows(mergeThread(older, kept), outbox, Date.now(), fresh), [older, kept, outbox, fresh]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  /**
   * Shows one row, at the top (the first unread) or in the middle. A far row is not drawn yet: the list goes as near as it can and tries
   * again, until the row is there (or a member's finger, or four seconds, end it).
   */
  const aim = useRef<{ key: string; place: number; tries: number } | null>(null);
  const goTo = useCallback((key: string, place: number, tries = 0) => {
    const index = rowsRef.current.findIndex((r) => r.key === key);
    aim.current = index < 0 ? null : { key, place, tries };
    if (index >= 0) list.current?.scrollToIndex({ index, viewPosition: place, animated: false });
  }, []);
  const notMeasured = useCallback(
    (e: { index: number; highestMeasuredFrameIndex: number; averageItemLength: number }) => {
      const now = aim.current;
      if (!now || now.tries >= 60) return;
      list.current?.scrollToOffset({ offset: e.averageItemLength * Math.min(e.index, e.highestMeasuredFrameIndex + 12), animated: false });
      setTimeout(() => aim.current === now && goTo(now.key, now.place, now.tries + 1), 65);
    },
    [goTo],
  );
  const litTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showMessage = useCallback(
    async (id: string) => {
      setSearching(false);
      let pages = 0;
      while (!everything().some((m) => m.id === id) && pages < FAR_PAGES && (await back())) pages += 1;
      if (!everything().some((m) => m.id === id)) return Alert.alert('', t('search_far'));
      setLit(id);
      setTimeout(() => goTo(id, 0.5), 60);
      clearTimeout(litTimer.current);
      litTimer.current = setTimeout(() => setLit(null), 2600);
    },
    [back, everything, goTo],
  );

  /** "Unread" goes down only as messages are really seen on the screen, as on the website. */
  const noteRead = useCallback(() => {
    if (AppState.currentState !== 'active') return;
    const { upTo, rest } = readSoFar(unread.current, seen.current);
    unread.current = rest;
    setWaiting(rest.length);
    if (upTo && upTo !== readTo.current) {
      readTo.current = upTo;
      void sync.markRead(chatKey, upTo);
    }
  }, [sync, chatKey]);
  const viewable = useRef({ itemVisiblePercentThreshold: 8, minimumViewTime: 250 }).current;
  const noteReadRef = useRef(noteRead);
  noteReadRef.current = noteRead;
  const onSeen = useRef(({ viewableItems }: { viewableItems: { item: unknown }[] }) => {
    for (const v of viewableItems) {
      const row = v.item as Row;
      if (row?.type === 'message') seen.current.add(row.message.id);
    }
    noteReadRef.current();
  }).current;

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
          if (r.restarted) {
            olderRef.current = [];
            setOlder([]);
            noMore.current = false;
          }
          setLoaded(true);
          setState(r);
          if (isPrivate) {
            setHeader(sync.header(chatKey));
          }
          // What waits to be read: the server's count, less what was read here meanwhile.
          const count = r.unreadCount ?? 0;
          if (!opened.current) {
            for (let n = 0; n < 4 && unreadIds(everything(), count).length < count; n += 1) if (!(await back())) break;
          }
          const ids = unreadIds(everything(), count);
          const done = readTo.current ? ids.indexOf(readTo.current) : -1;
          // Not all of them are on the phone yet: nothing counts as read until the member has scrolled back to them.
          unread.current = ids.length >= count ? ids.slice(done + 1) : ids.length ? ['earlier', ...ids] : [];
          setWaiting(count - (done + 1) > 0 ? count - (done + 1) : 0);
          if (!opened.current) {
            opened.current = true;
            if (ids.length) {
              setFresh({ id: ids[0], count });
              // Like WhatsApp: the chat opens at the first message not read yet.
              setTimeout(() => goTo('new', 0.92), 80);
            }
          }
          noteRead();
        }
        reload();
        setToken(await accessToken());
      } while (again.current);
    } finally {
      busy.current = false;
    }
  }, [sync, chatKey, reload, accessToken, isPrivate, everything, back, goTo, noteRead]);

  const someoneActive = Boolean(state?.typing?.length || state?.recording?.length || header?.typing || header?.recording);
  const activeRef = useRef(someoneActive);
  activeRef.current = someoneActive;
  useEffect(() => {
    const about = () => !isPrivate && void sync.info(chatKey).then((i) => i && setInfo(i));
    about();
    void tick();
    const stopPoke = live.onPoke((p) => {
      if (p.k === '*' || (p.k === (isPrivate ? 'p' : 'g') && p.id === idOf(chatKey))) void tick();
    });
    live.start();
    // The line brings news at once; this check is the safety net (more often when the line is down, when something waits to be sent, or
    // while "is typing" is shown, so that it goes away).
    const timer = setInterval(() => {
      if (!live.isConnected || activeRef.current || store.outbox(chatKey).some((o) => o.state === 'waiting')) void tick();
    }, 6000);
    const slow = setInterval(() => void tick(), 30000);
    const pins = setInterval(about, 60000);
    const appState = AppState.addEventListener('change', (s) => s === 'active' && void tick());
    return () => {
      stopPoke();
      live.stop();
      clearInterval(timer);
      clearInterval(slow);
      clearInterval(pins);
      appState.remove();
    };
  }, [chatKey, live, store, sync, tick, isPrivate]);

  // The chat with the National Coordinator: a student's journey through the books, and the conditions still to be answered.
  const withCoordinator = header?.badge === 'NATIONAL_COORDINATOR';
  useEffect(() => {
    if (!isPrivate) return undefined;
    let alive = true;
    void sync.agreementPending(chatKey).then((p) => alive && setAgreement(p));
    if (withCoordinator) void sync.journey().then((j) => alive && setJourney(j));
    return () => {
      alive = false;
    };
  }, [isPrivate, withCoordinator, sync, chatKey]);
  const input = useRef<{ focus: () => void } | null>(null);
  const agree = async () => {
    if (!(await sync.agree())) return Alert.alert('', t('a_failed'));
    setAgreement(false);
    void tick();
  };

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

  // Writing and recording are told to the others; and a half-written message stays on the phone until it is sent.
  const signalled = useRef(0);
  const quiet = useCallback(() => {
    if (signalled.current) void sync.signal(chatKey, 'stopped');
    signalled.current = 0;
  }, [sync, chatKey]);
  const onType = (next: string) => {
    setText(next);
    if (!editing) store.setMeta(`draft:${chatKey}`, next);
    if (!next.trim()) return quiet();
    if (Date.now() - signalled.current > SIGNAL_MS) {
      signalled.current = Date.now();
      void sync.signal(chatKey, 'typing');
    }
  };
  useEffect(() => {
    if (!recording) return undefined;
    const say = () => {
      signalled.current = Date.now();
      void sync.signal(chatKey, 'recording');
    };
    say();
    const timer = setInterval(say, SIGNAL_MS + 1000);
    return () => {
      clearInterval(timer);
      quiet();
    };
  }, [recording, sync, chatKey, quiet]);
  useEffect(() => () => quiet(), [quiet]);
  useEffect(() => stopVoice, [chatKey]);

  /** The box is empty again, and nothing is being answered or edited. */
  const cleared = () => {
    setText('');
    store.setMeta(`draft:${chatKey}`, '');
    setReply(null);
    quiet();
  };
  const toLatest = () => list.current?.scrollToOffset({ offset: 0, animated: false });
  const queued = () => {
    reload();
    toLatest();
    void tick();
  };

  const stopEditing = () => {
    setEditing(null);
    setText(store.getMeta(`draft:${chatKey}`) ?? '');
  };
  const saveEdit = async (m: ServerMessage, body: string) => {
    if (body === m.body) return stopEditing();
    const problem = await sync.edit(chatKey, m.id, body);
    if (problem) return Alert.alert('', problem);
    change(m.id, (x) => editedMessage(x, body));
    stopEditing();
  };
  const send = () => {
    const body = text.trim();
    if (!body || !canPost) return;
    if (editing) return void saveEdit(editing, body);
    store.enqueue(chatKey, body, reply?.id ?? null, newClientId());
    cleared();
    queued();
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
      const known = urls.current.get(attachmentId);
      if (known && Date.now() - known.at < 4 * 60 * 1000) return known.url;
      const url = await sync.mediaUrl(chatKey, messageId, attachmentId);
      if (url) urls.current.set(attachmentId, { url, at: Date.now() });
      return url;
    },
    [sync, chatKey],
  );

  const sendPhoto = (photo: PickedPhoto) => {
    store.enqueueMedia(chatKey, text.trim(), { kind: 'photo', uri: photo.uri, mimeType: photo.mimeType, name: photo.name, size: photo.size, durationMs: null }, reply?.id ?? null, newClientId());
    cleared();
    queued();
  };
  const voiceDone = (v: RecordedVoice) => {
    if (turnWaits && (v.durationMs >= TEACHING_FROM_MS || !canPost)) {
      setRecording(false);
      setTurnVoice(v);
    } else sendVoice(v);
  };
  const sendVoice = (v: RecordedVoice) => {
    setRecording(false);
    store.enqueueMedia(chatKey, '', { kind: 'voice', uri: v.uri, mimeType: v.mimeType, name: v.name, size: v.size, durationMs: v.durationMs }, reply?.id ?? null, newClientId());
    setReply(null);
    queued();
  };
  const choosePhoto = async (source: 'camera' | 'library') => {
    try {
      const r = await pickPhoto(source);
      if ('photo' in r) sendPhoto(r.photo);
      else if ('denied' in r) Alert.alert(t(r.denied === 'camera' ? 'camera' : 'photos'), t(r.denied === 'camera' ? 'allow_camera' : 'allow_photos'));
    } catch {
      Alert.alert(t('photo'), t('photo_failed'));
    }
  };
  const chooseFile = async (pick: () => Promise<FileResult>) => {
    try {
      const r = await pick();
      if ('file' in r) {
        store.enqueueMedia(chatKey, text.trim(), r.file, reply?.id ?? null, newClientId());
        cleared();
        queued();
      } else if ('denied' in r) Alert.alert(t(r.denied === 'camera' ? 'camera' : 'photos'), t(r.denied === 'camera' ? 'allow_camera' : 'allow_photos'));
      else if ('tooLarge' in r) Alert.alert('', t('file_too_large', { max: String(r.tooLarge) }));
    } catch {
      Alert.alert('', t('file_failed'));
    }
  };

  const react = async (m: ServerMessage, emoji: string) => {
    if (await sync.react(chatKey, m, emoji)) {
      const mine = reactionsOf(m).find((r) => r.mine)?.emoji;
      // The kept copy already has the server's answer; an older one on the screen is counted here.
      const counted = new Map(reactionsOf(m).map((r) => [r.emoji, r.count]));
      if (mine) counted.set(mine, (counted.get(mine) ?? 1) - 1);
      if (mine !== emoji) counted.set(emoji, (counted.get(emoji) ?? 0) + 1);
      change(m.id, (x) => ({ ...x, reactions: [...counted].filter(([, n]) => n > 0).map(([e, count]) => ({ emoji: e, count, mine: mine !== emoji && e === emoji })) }));
    } else Alert.alert('', t('failed_network'));
  };
  const remove = async (m: ServerMessage, how: 'hide' | 'unsend' | 'remove') => {
    const problem = how === 'hide' ? await sync.hide(chatKey, m.id) : await sync.remove(chatKey, m.id, how === 'unsend');
    if (problem) return Alert.alert('', problem);
    change(m.id, (x) => (how === 'hide' ? null : applyChange(x, { id: x.id, deleted: true, deletedBySender: how === 'unsend' })));
  };
  const pin = async (m: ServerMessage, on: boolean) => {
    const problem = await sync.pin(chatKey, m.id, on);
    if (problem) return Alert.alert('', problem);
    change(m.id, (x) => ({ ...x, pinned: on }));
    void sync.info(chatKey).then((i) => i && setInfo(i));
  };
  const powers = { administrator: state?.administrator === true, canPin: info?.canPin === true };
  const actionsOf = (m: ServerMessage) => actionsFor(m, chatKey, { id: header?.personId ?? null, name: title }, canPost && !held, powers);
  const openMenu = (m: ServerMessage) => {
    const a = actionsOf(m);
    if (a.react || a.person) setMenuFor(m);
  };
  /** Chosen, oldest first, whatever order they were touched in. */
  const chosenMessages = chosen.length ? everything().filter((m) => chosen.includes(m.id)) : [];
  const together = selectionActions(chosenMessages, actionsOf);
  const toggle = (m: ServerMessage) => setChosen((c) => (c.includes(m.id) ? c.filter((x) => x !== m.id) : [...c, m.id]));
  const copyChosen = () => {
    void Clipboard.setStringAsync(chosenMessages.length === 1 ? String(actionsOf(chosenMessages[0]).copy ?? '') : copyText(chosenMessages)).catch(() => {});
    setChosen([]);
  };
  /** One after the other; what could not be done is said once at the end. */
  const deleteChosen = async (how: 'hide' | 'everyone') => {
    let failed = 0;
    for (const m of chosenMessages) {
      const mine = actionsOf(m).unsend;
      const problem = how === 'hide' ? await sync.hide(chatKey, m.id) : await sync.remove(chatKey, m.id, mine);
      if (problem) failed += 1;
      else change(m.id, (x) => (how === 'hide' ? null : applyChange(x, { id: x.id, deleted: true, deletedBySender: mine })));
    }
    setChosen([]);
    if (failed) Alert.alert('', t('some_failed'));
  };
  const askDelete = () =>
    Alert.alert(t('sure_many', { count: String(chosenMessages.length) }), undefined, [
      { text: t('cancel'), style: 'cancel' },
      ...(together.hide ? [{ text: t('hide'), onPress: () => void deleteChosen('hide') }] : []),
      ...(together.everyone ? [{ text: t('unsend'), style: 'destructive' as const, onPress: () => void deleteChosen('everyone') }] : []),
    ]);
  const startEditing = (m: ServerMessage) => {
    setReply(null);
    setEditing(m);
    setText(String(m.body ?? ''));
  };
  const openLink = (href: string) => {
    const ours = linkedPage(href, { allowedHosts: ALLOWED_HOSTS });
    if (ours) onOpenPage(ours);
    else void Linking.openURL(href).catch(() => {});
  };

  // The rows keep the same functions from one drawing to the next, so a new message does not draw the whole chat again.
  const latestActs = useRef<RowActs>(null as unknown as RowActs);
  latestActs.current = {
    onOpenWeb, onHold: openMenu, onReact: (m, e) => void react(m, e), onReply: (m) => { setEditing(null); setReply(m); },
    onRetry: retry, onDiscard: discard, onLink: openLink, onGoTo: (id) => void showMessage(id), urlFor,
    onOpenPage, onToggle: toggle, gathering: (id) => sync.gathering(id),
    linkPreview: (url) => sync.linkPreview(url),
    shareGathering: (id, title, when) => {
      void sync.referralCode().then((code) => Share.share({ message: t('g_share_text', { title, when, link: gatheringLink(origin, id, code, getLang()) }) })).catch(() => {});
    },
    rate: async (id, level) => {
      const card = await sync.rate(id, level);
      if (card) change(id, (x) => ({ ...x, ratingCard: card }));
      return card;
    },
  };
  const acts = useRef<RowActs>({
    onOpenWeb: () => latestActs.current.onOpenWeb(), onHold: (m) => latestActs.current.onHold(m), onReact: (m, e) => latestActs.current.onReact(m, e),
    onReply: (m) => latestActs.current.onReply(m), onRetry: (o) => latestActs.current.onRetry(o), onDiscard: (o) => latestActs.current.onDiscard(o),
    onLink: (h) => latestActs.current.onLink(h), onGoTo: (id) => latestActs.current.onGoTo(id), urlFor: (m, a) => latestActs.current.urlFor(m, a),
    onOpenPage: (p) => latestActs.current.onOpenPage(p), onToggle: (m) => latestActs.current.onToggle(m), gathering: (id) => latestActs.current.gathering(id), rate: (id, l) => latestActs.current.rate(id, l),
    linkPreview: (url) => latestActs.current.linkPreview(url), shareGathering: (id, title, when) => latestActs.current.shareGathering(id, title, when),
  }).current;

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const far = e.nativeEvent.contentOffset.y > 320;
    if (far !== away) setAway(far);
  };
  /** The round button: to the newest message; everything then counts as read, because the member chose to skip ahead. */
  const skipToLatest = () => {
    for (const m of everything()) seen.current.add(m.id);
    seen.current.add('earlier');
    noteRead();
    toLatest();
  };

  const activity = groupActivity(state?.typing ?? [], state?.recording ?? []);
  const sub = !online ? t('offline_saved')
    : isPrivate ? subLine(header)
    : activity || (state?.members ? t('members_online', { members: String(state.members), online: String(state.online ?? 0) }) : t('assembly_chat'));
  const aboutPage = isPrivate ? (header?.personId ? `/member/people/${header.personId}` : null) : paths(chatKey).about;
  const pins = info?.pins ?? [];
  const firstPin = pins.find((p) => p.unseen) ?? pins[0];
  const quoted = editing ?? reply;

  return (
    <View style={styles.screen}>
      {chosen.length > 0 ? (
        <SelectionBar count={chosen.length} actions={together} onClose={() => setChosen([])} onCopy={copyChosen} onForward={() => setForwarding(chosenMessages)} onDelete={askDelete} />
      ) : (
      <View style={styles.header}>
        <Pressable onPress={onBack} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('back')} style={styles.back}>
          <Text style={styles.backText}>←</Text>
        </Pressable>
        <Pressable onPress={() => aboutPage && onOpenPage(aboutPage)} style={styles.who} accessibilityRole="button" accessibilityLabel={`${title}. ${t(isPrivate ? 'about_person' : 'about_group')}`}>
          <Avatar name={title} url={(isPrivate ? header?.photoUrl : info?.photoUrl) ?? null} origin={origin} token={token} size={38} />
          <View style={styles.titleBox}>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            <Text style={[styles.sub, online && (activity || header?.typing || header?.recording) ? styles.subActive : null]} numberOfLines={1}>{sub}</Text>
          </View>
        </Pressable>
        <Pressable onPress={() => setSearching(true)} hitSlop={6} style={styles.headBtn} accessibilityRole="button" accessibilityLabel={t('search')}><Text style={styles.headIcon}>🔍</Text></Pressable>
        <Pressable onPress={() => setSheet('more')} hitSlop={6} style={styles.headBtn} accessibilityRole="button" accessibilityLabel={t('more')}><Text style={styles.dots}>⋮</Text></Pressable>
      </View>
      )}
      {journey && <JourneyLine journey={journey} />}

      {!isPrivate && <ChatPeople chatKey={chatKey} sync={sync} origin={origin} token={token} onOpenChat={onOpenChat} onEveryone={() => aboutPage && onOpenPage(aboutPage)} />}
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

      {!isPrivate && <ChatTeaching chatKey={chatKey} sync={sync} origin={origin} token={token} latestId={kept[kept.length - 1]?.id ?? null} onListen={(id) => void showMessage(id)} />}
      {turn && <TurnStrip turn={turn} sync={sync} onChanged={() => void reloadTurn()} />}

      {firstPin ? (
        <Pressable onPress={() => onOpenPage(`${paths(chatKey).web}/pinned`)} style={styles.pin} accessibilityRole="button">
          <Text style={styles.pinIcon}>📌</Text>
          <View style={styles.titleBox}>
            <Text style={styles.pinTitle} numberOfLines={1}>{plural('pinned_one', 'pinned_other', pins.length)}</Text>
            <Text style={styles.sub} numberOfLines={1}>{firstPin.words}</Text>
          </View>
        </Pressable>
      ) : null}

      {!loaded ? (
        <View style={styles.centre}><ActivityIndicator size="large" color={BLUE} /></View>
      ) : (
        <View style={styles.list}>
          <ChatBackground wallpaper={wallpaper} origin={origin} />
          <FlatList
            ref={list}
            style={styles.list}
            data={rows}
            inverted
            keyExtractor={(r) => r.key}
            renderItem={({ item }) => <MessageRow row={item} isPrivate={isPrivate} origin={origin} token={token} canReply={canPost && !held} lit={item.key === lit} reader={reader} chosen={chosen.length ? item.type === 'message' && chosen.includes(item.message.id) : null} acts={acts} />}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            onScroll={onScroll}
            scrollEventThrottle={100}
            onScrollBeginDrag={() => { aim.current = null; }}
            onEndReached={() => void showOlder()}
            onEndReachedThreshold={0.6}
            onScrollToIndexFailed={notMeasured}
            viewabilityConfig={viewable}
            onViewableItemsChanged={onSeen}
            // A message that comes while the member reads further back does not move what they are reading.
            maintainVisibleContentPosition={{ minIndexForVisible: 1, autoscrollToTopThreshold: 80 }}
            ListFooterComponent={loadingOlder ? <Text style={styles.olderNote}>{t('loading_older')}</Text> : undefined}
            ListEmptyComponent={<Text style={styles.empty}>{t('empty')}</Text>}
          />
          {away && (
            <Pressable onPress={skipToLatest} style={styles.latest} accessibilityRole="button" accessibilityLabel={t('latest')}>
              <Text style={styles.latestText}>⌄</Text>
              {waiting > 0 && <Text style={styles.latestCount}>{waiting > 99 ? '99+' : waiting}</Text>}
            </Pressable>
          )}
        </View>
      )}

      {held || (!canPost && !turnWaits) ? (
        <View style={styles.notice}>
          <Text style={styles.noticeText}>{held ? t('held') : t('closed')}</Text>
          <Pressable onPress={onOpenWeb} style={styles.noticeBtn} accessibilityRole="button"><Text style={styles.noticeBtnText}>{t('open_in_web')}</Text></Pressable>
        </View>
      ) : (
        <View style={styles.composerWrap}>
          {agreement && <AgreeBar onAgree={agree} onQuestion={() => input.current?.focus()} />}
          {withCoordinator && loaded && !text && !kept.some((m) => (m as Record<string, unknown>).isOwn) && <QuickAsk onPick={(words) => { onType(words); input.current?.focus(); }} />}
          {quoted && (
            <View style={styles.replyBar}>
              <View style={{ flex: 1 }}>
                <Text style={styles.replyName} numberOfLines={1}>{editing ? `✏️ ${t('editing')}` : t('replying_to', { name: quoted.isOwn ? t('yourself') : String(quoted.senderName ?? (isPrivate ? title : '')) })}</Text>
                <Text style={styles.replyText} numberOfLines={1}>{summaryOf(quoted)}</Text>
              </View>
              <Pressable onPress={() => (editing ? stopEditing() : setReply(null))} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('cancel')}><Text style={styles.replyClose}>✕</Text></Pressable>
            </View>
          )}
          {recording ? (
            <VoiceRecorder maxMs={turnWaits ? turn?.maxMs : undefined} onDone={voiceDone} onCancel={() => setRecording(false)} />
          ) : (
          <View style={styles.composer}>
            {!editing && canPost && (
              <Pressable onPress={() => setSheet('attach')} hitSlop={6} style={styles.sideBtn} accessibilityRole="button" accessibilityLabel={t('attach')}>
                <Text style={styles.sideBtnText}>＋</Text>
              </Pressable>
            )}
            <TextInput
              ref={(r) => { input.current = r; }}
              style={styles.input}
              value={text}
              onChangeText={onType}
              // Writing is closed here, but this member has a teaching to record: only the microphone.
              editable={canPost}
              placeholder={canPost ? t('message') : t('closed')}
              placeholderTextColor="#94a3b8"
              multiline
              maxLength={65536}
            />
            {text.trim() || editing ? (
              <Pressable onPress={send} style={[styles.send, !text.trim() && styles.sendOff]} accessibilityRole="button" accessibilityLabel={t(editing ? 'save' : 'send')}>
                <Text style={styles.sendText}>{editing ? '✓' : '➤'}</Text>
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

      {turn && turnVoice && (
        <TurnVoiceSheet
          turn={turn}
          voice={turnVoice}
          chatKey={chatKey}
          sync={sync}
          onClose={() => { removeCopies([turnVoice.uri]); setTurnVoice(null); }}
          onOrdinary={canPost && !turn.live ? () => { setTurnVoice(null); sendVoice(turnVoice); } : undefined}
          onDone={(posted) => {
            removeCopies([turnVoice.uri]);
            setTurnVoice(null);
            Alert.alert('', t(posted ? 's_given' : 's_kept_done'));
            void reloadTurn();
          }}
        />
      )}
      {searching && <SearchPanel chatKey={chatKey} sync={sync} onPick={(id) => void showMessage(id)} onClose={() => setSearching(false)} />}
      {sheet === 'attach' && (
        <SheetMenu
          title={t('attach')}
          onClose={() => setSheet(null)}
          choices={[
            { icon: '📷', label: t('take_photo'), onPress: () => void choosePhoto('camera') },
            { icon: '🖼️', label: t('send_photo'), onPress: () => void choosePhoto('library') },
            { icon: '🎥', label: t('record_video'), onPress: () => void chooseFile(() => pickVideo('camera')) },
            { icon: '🎬', label: t('choose_video'), onPress: () => void chooseFile(() => pickVideo('library')) },
            { icon: '📄', label: t('choose_document'), onPress: () => void chooseFile(pickDocument) },
            // The teaching tools are the website's own screens, opened inside the app.
            ...(!isPrivate && info?.canPostTeaching
              ? [
                  { icon: '🎓', label: t('teach_record'), onPress: () => onOpenPage(`${paths(chatKey).web}?web=1&teach=record`) },
                  { icon: '📚', label: t('teach_new'), onPress: () => onOpenPage(`${paths(chatKey).web}/teaching/new`) },
                ]
              : []),
          ]}
        />
      )}
      {sheet === 'more' && (
        <SheetMenu
          onClose={() => setSheet(null)}
          choices={[
            ...(aboutPage ? [{ icon: isPrivate ? '👤' : '👥', label: t(isPrivate ? 'about_person' : 'about_group'), onPress: () => onOpenPage(aboutPage) }] : []),
            { icon: '🔍', label: t('search'), onPress: () => setSearching(true) },
            { icon: '🌐', label: t('open_in_web'), onPress: onOpenWeb },
          ]}
        />
      )}
      {menuFor && (
        <MessageMenu
          message={menuFor}
          actions={actionsOf(menuFor)}
          onClose={() => setMenuFor(null)}
          onReply={() => acts.onReply(menuFor)}
          onReact={(e) => void react(menuFor, e)}
          onForward={() => setForwarding([menuFor])}
          onSelect={() => setChosen([menuFor.id])}
          onEdit={() => startEditing(menuFor)}
          onDelete={(how) => void remove(menuFor, how)}
          onPin={(on) => void pin(menuFor, on)}
          onReport={(kind, note) => sync.report(chatKey, menuFor, actionsOf(menuFor).person!.id, kind, note)}
          onBlock={() => sync.block(actionsOf(menuFor).person!.id)}
        />
      )}
      {forwarding && <ForwardSheet chatKey={chatKey} messages={forwarding} sync={sync} origin={origin} token={token} onClose={() => { setForwarding(null); setChosen([]); void tick(); }} />}
    </View>
  );
}

function subLine(h: PrivateHeader | null): string {
  if (!h) return t('private_chat');
  const presence = presenceLabel(h);
  const lang = h.language ? (h.language === 'fr' ? `🇫🇷 ${t('reads_fr')}` : `🇬🇧 ${t('reads_en')}`) : '';
  return [presence, lang].filter(Boolean).join(' · ') || t('private_chat');
}

const styles = StyleSheet.create({
  who: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  subActive: { color: '#059669', fontWeight: '700' },
  headBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  headIcon: { fontSize: 18 },
  dots: { fontSize: 24, fontWeight: '700', color: '#334155' },
  pin: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fffbeb', paddingHorizontal: 12, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#fde68a' },
  pinIcon: { fontSize: 16 },
  pinTitle: { fontSize: 13, fontWeight: '700', color: GOLD },
  olderNote: { textAlign: 'center', color: '#64748b', fontSize: 13, padding: 12 },
  latest: { position: 'absolute', right: 12, bottom: 12, width: 44, height: 44, borderRadius: 22, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center', elevation: 4 },
  latestText: { fontSize: 24, lineHeight: 26, color: '#334155', fontWeight: '700' },
  latestCount: { position: 'absolute', top: -8, right: -4, minWidth: 22, textAlign: 'center', fontSize: 12, fontWeight: '800', color: '#ffffff', backgroundColor: BLUE, borderRadius: 11, paddingHorizontal: 5, paddingVertical: 2, overflow: 'hidden' },
  screen: { flex: 1, backgroundColor: '#ece5dd' },
  header: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', paddingHorizontal: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#cbd5e1' },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  backText: { fontSize: 24, color: '#0f172a' },
  titleBox: { flex: 1, paddingHorizontal: 4 },
  title: { fontSize: 17, fontWeight: '700', color: '#0f172a' },
  sub: { fontSize: 12, color: '#64748b' },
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
  sendText: { color: '#ffffff', fontSize: 18 },
  notice: { backgroundColor: '#fff7ed', padding: 12, borderTopWidth: 1, borderTopColor: '#fed7aa', flexDirection: 'row', alignItems: 'center', gap: 10 },
  noticeText: { flex: 1, fontSize: 14, color: '#9a3412' },
  noticeBtn: { backgroundColor: BLUE, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10 },
  noticeBtnText: { color: '#ffffff', fontWeight: '700', fontSize: 13 },
});
