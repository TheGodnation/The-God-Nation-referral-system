import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { ActivityIndicator, Alert, AppState, BackHandler, Keyboard, Linking, Platform, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import * as Sharing from 'expo-sharing';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytes } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { BrowserSignIn } from './src/core/signIn';
import { webShimScript } from './src/core/webShim';
import { StatusBar } from 'expo-status-bar';
import { ChatScreen } from './src/chat/ChatScreen';
import { ChatListScreen } from './src/chat/ChatListScreen';
import { ListSync } from './src/core/listSync';
import type { Me } from './src/core/chatList';
import type { ChatStore } from './src/core/chatStore';
import { chatOfPath, paths } from './src/core/chatKey';
import { LiveLine, type SocketLike } from './src/core/liveLine';
import { removeAllCopies } from './src/chat/files';
import { phoneChats, secureStorage, somethingWaits, tokens } from './src/phone';
import { sendLaterIfNeeded } from './src/background';
import { KeepSending } from './src/core/keepSending';
import { SafeScreen, watchForErrors } from './src/crash';
import { UpdateNotice } from './src/UpdateNotice';
import * as Network from 'expo-network';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { WebView as RNWebView, type WebViewMessageEvent, type WebViewProps } from 'react-native-webview';
import { ALLOWED_HOSTS, ORIGIN, START_PATH, USER_AGENT_APP_NAME } from './src/config';
import { decide, linkedPage, memberPath } from './src/core/urlGuard';
import { chatClosedScript, openChatInWebScript, openPageScript, parseFromWeb, stateScript, type NativeState, type PushPermission } from './src/core/bridge';
import { MobileApi, enterUrl } from './src/core/api';
import { InstallInvite } from './src/core/installInvite';
import { setLang, t } from './src/core/texts';
import * as Application from 'expo-application';
import * as push from './src/notifications';

// The God Nation phone app (shell). It shows the website inside a web view, signs the member in with a one-time code (no typing
// again), turns the website's notification screens into real phone notifications, and keeps the red number on the icon.
// Everything else is the website, which keeps updating by itself.

// The library's own type for the web view does not accept its props with the current TypeScript (a known typing quirk), so the
// few methods used here are named explicitly.
type WebHandle = { goBack(): void; reload(): void; injectJavaScript(script: string): void };
const Web = RNWebView as unknown as ComponentType<WebViewProps & { ref?: Ref<WebHandle> }>;

const GUARD = { allowedHosts: ALLOWED_HOSTS };
const VERSION = Constants.expoConfig?.version ?? '2.0.0';
const PLATFORM: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';
const rawScheme = Constants.expoConfig?.scheme;
const SCHEME = (Array.isArray(rawScheme) ? rawScheme[0] : rawScheme) ?? 'godnation';

/** A file the website made (a certificate, the daily picture): written to the app's cache, then the phone's own list to keep or send it. */
async function handOverFile(name: string, mime: string, data: string): Promise<void> {
  const folder = new Directory(Paths.cache, 'ChatDocuments', 'made');
  folder.create({ intermediates: true, idempotent: true });
  const file = new File(folder, name);
  if (file.exists) file.delete();
  file.create();
  await file.write(data, { encoding: 'base64' });
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: name });
}

function keptMe(store: ChatStore | null): Me | null {
  try {
    return JSON.parse(store?.getMeta('me') ?? 'null') as Me | null;
  } catch {
    return null;
  }
}

function Shell() {
  const insets = useSafeAreaInsets();
  const web = useRef<WebHandle>(null);
  const canGoBack = useRef(false);
  const store = tokens;
  const api = useMemo(() => new MobileApi(store, ORIGIN, (u, i) => fetch(u, i) as never), [store]);
  // Who invited this person, handed over by the Play Store after the install (Android).
  const invite = useMemo(() => new InstallInvite(secureStorage, () => (Platform.OS === 'android' ? Application.getInstallReferrerAsync() : Promise.reject(new Error('no Play Store')))), []);
  const [source, setSource] = useState<{ uri: string } | null>(null);
  const [permission, setPermission] = useState<PushPermission>('undetermined');
  const signIn = useMemo(
    () => new BrowserSignIn({ storage: secureStorage, origin: ORIGIN, scheme: SCHEME, platform: PLATFORM, secret: () => Array.from(getRandomBytes(32), (b) => b.toString(16).padStart(2, '0')).join(''), sha256: (v) => digestStringAsync(CryptoDigestAlgorithm.SHA256, v), fetchFn: (u, i) => fetch(u, i) as never }),
    [],
  );
  const [hasSession, setHasSession] = useState(false);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const lastToken = useRef<string | null>(null);
  const [diag, setDiag] = useState('starting');
  // The screen runs edge to edge: the page must stay above the phone's own buttons, and above the keyboard while typing
  // (otherwise the message bar sits under the buttons and the keyboard covers what is typed).
  const [keyboard, setKeyboard] = useState(0);
  // Where the keyboard's top edge is on the screen (null when closed). The phone's own chat uses it to measure how much of its
  // bottom the keyboard really covers, instead of trusting the keyboard's height (which can leave out the phone's button bar).
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [chatCovered, setChatCovered] = useState(0);
  // The website page is lifted the same measured way: by what the keyboard really covers of the whole screen's bottom.
  const screenBox = useRef<{ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null>(null);
  const [screenCovered, setScreenCovered] = useState(0);
  const measureScreen = useCallback(() => {
    if (keyboardTop === null) return setScreenCovered(0);
    screenBox.current?.measureInWindow((_x, y, _w, h) => setScreenCovered(Math.max(0, Math.round(y + h - keyboardTop))));
  }, [keyboardTop]);
  useEffect(() => {
    measureScreen();
  }, [measureScreen]);
  const chatBox = useRef<{ measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) => void } | null>(null);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      setKeyboard(Math.max(0, Math.round(e.endCoordinates?.height ?? 0)));
      setKeyboardTop(typeof e.endCoordinates?.screenY === 'number' ? e.endCoordinates.screenY : null);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboard(0);
      setKeyboardTop(null);
      setChatCovered(0);
      setScreenCovered(0);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // The phone's own chat: its saved messages (a file on the phone), the talk with the server, and the live line.
  const chatStore = phoneChats()?.store ?? null;
  const chatSync = phoneChats()?.sync ?? null;
  // What was written without internet goes by itself: also when its chat is closed, and later when the app is closed too.
  const sendingRef = useRef<KeepSending | null>(null);
  useEffect(() => {
    if (!chatSync) return undefined;
    const sending = new KeepSending({ waiting: somethingWaits, send: () => chatSync.flush() });
    sending.start();
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') sending.start();
      else if (s === 'background') {
        sending.stop();
        void sendLaterIfNeeded();
      }
    });
    const net = Network.addNetworkStateListener((n) => n.isConnected && sending.now());
    sendingRef.current = sending;
    return () => {
      sending.stop();
      app.remove();
      net.remove();
      sendingRef.current = null;
    };
  }, [chatSync]);
  const liveLine = useMemo(
    () =>
      new LiveLine({
        url: `${ORIGIN.replace(/^http/, 'ws')}/api/live`,
        accessToken: () => store.accessToken(),
        open: (url, token) => new (WebSocket as unknown as new (u: string, p?: string[] | null, o?: { headers: Record<string, string> }) => SocketLike)(url, null, { headers: { Authorization: `Bearer ${token}` } }),
      }),
    [store],
  );
  const [chatId, setChatId] = useState<string | null>(null);
  // The app's own Chats page: shown when the website is on its Chats page (it says so), and at once when the app opens. The website's
  // last word on it is kept: "off" (a switch on the server) brings the website's own page back.
  const [listOpen, setListOpen] = useState(false);
  const [me, setMe] = useState<Me | null>(() => keptMe(chatStore));
  const [bell, setBell] = useState(0);
  const listSync = useMemo(() => (chatStore ? new ListSync({ store: chatStore, origin: ORIGIN, fetchFn: (u, i) => fetch(u, i) as never, accessToken: () => store.accessToken() }) : null), [chatStore, store]);
  const listOn = useCallback(() => chatStore?.getMeta('chatlist') === 'on', [chatStore]);
  /** A page asked for before the website was there: opened as soon as it is. */
  const pending = useRef<string | null>(null);
  const webReady = useRef(false);
  // A chat was left: what still waits in it goes on being sent.
  useEffect(() => {
    if (chatId === null) sendingRef.current?.now();
  }, [chatId]);
  /** Nothing of a member stays on the phone once their sign-in is over: chats, names, unsent messages, recordings, pictures. */
  const forgetMember = useCallback(() => {
    chatStore?.wipe();
    removeAllCopies();
    lastToken.current = null;
    setChatId(null);
    setListOpen(false);
    setMe(null);
    setBell(0);
    setHasSession(false);
    void push.setBadge(0);
  }, [chatStore]);
  useEffect(() => {
    store.onEnded = forgetMember; // ended from elsewhere: a new password, the account deleted...
    return () => {
      store.onEnded = undefined;
    };
  }, [store, forgetMember]);
  // The chat box stays where it is (above the phone's buttons); how much the keyboard covers of its bottom is measured and added as space.
  const measureChat = useCallback(() => {
    if (keyboardTop === null) return setChatCovered(0);
    chatBox.current?.measureInWindow((_x, y, _w, h) => setChatCovered(Math.max(0, Math.round(y + h - keyboardTop))));
  }, [keyboardTop]);
  useEffect(() => {
    if (chatId) measureChat();
  }, [chatId, measureChat]);
  const chatOpen = useRef(false);
  chatOpen.current = chatId !== null;
  const closeChat = useCallback(() => {
    setChatId(null);
    web.current?.injectJavaScript(chatClosedScript);
  }, []);
  const openChatInWeb = useCallback(() => {
    // Opened from the app's own list: the website is still on its Chats page, which stays behind for "back".
    if (chatId && listOpen) openPageRef.current(`${paths(chatId).web}?web=1`);
    else if (chatId) web.current?.injectJavaScript(openChatInWebScript(chatId));
    setChatId(null);
  }, [chatId, listOpen]);
  // From the chat: the live event, the group's page or a link of ours is a page of the website.
  const openPage = useCallback((path: string) => {
    const page = linkedPage(`${ORIGIN}${path}`, GUARD) ?? START_PATH;
    if (webReady.current) web.current?.injectJavaScript(openPageScript(page));
    else pending.current = page;
    setChatId(null);
    setListOpen(false);
  }, []);
  const openPageRef = useRef(openPage);
  openPageRef.current = openPage;

  const nativeState: NativeState = useMemo(
    () => ({ push: permission, hasSession, version: VERSION, platform: PLATFORM, diag, chat: hasSession && chatSync !== null, chatPrivate: hasSession && chatSync !== null, chatList: hasSession && listSync !== null, google: true }),
    [permission, hasSession, diag, chatSync, listSync],
  );

  // Gives the website the app's state now (and again whenever it changes).
  useEffect(() => {
    web.current?.injectJavaScript(stateScript(nativeState));
  }, [nativeState]);

  /** Sends this phone's notification address to the server (only when there is a sign-in and permission). */
  const registerAddress = useCallback(async () => {
    const perm = await push.pushPermission();
    if (perm !== 'granted') {
      setDiag(`no permission (${perm})`);
      return;
    }
    const a = await push.deviceAddress();
    if (!a) {
      setDiag(`no phone address: ${push.deviceAddressError() || 'unknown'}`);
      return;
    }
    if (await api.registerDevice(a.platform, a.token, VERSION)) {
      lastToken.current = a.token;
      setDiag('registered');
    } else {
      setDiag('the server did not accept the phone (no app sign-in yet, or the server refused)');
    }
  }, [api]);

  // The browser came back from "Continue with Google": the code is turned into the app's own sign-in. True when that happened.
  const takeSignIn = useCallback(
    async (url: unknown): Promise<boolean> => {
      const result = await signIn.finish(url);
      if (result === null) return false;
      if (result === 'failed') {
        Alert.alert('', t('signin_failed'));
        return false;
      }
      if ((await store.load()) === null) chatStore?.wipe(); // the person before may have been somebody else
      await store.save(result);
      setHasSession(true);
      void invite.finished();
      return true;
    },
    [signIn, store, chatStore, invite],
  );
  // While the app is open: the website then opens signed in.
  const finishSignIn = useCallback(
    async (url: unknown) => {
      if (!(await takeSignIn(url))) return;
      const code = await api.webCode();
      if (code) setSource({ uri: enterUrl(ORIGIN, code, '/member/chats') });
      void registerAddress();
    },
    [takeSignIn, api, registerAddress],
  );

  const startGoogle = useCallback(async () => {
    try {
      const result = await WebBrowser.openAuthSessionAsync(await signIn.start(), `${SCHEME}://signin`);
      if (result.type === 'success') await finishSignIn(result.url);
    } catch {
      Alert.alert('', t('signin_failed'));
    }
  }, [signIn, finishSignIn]);

  // Start: notification settings, then open the website signed in (one-time code) when there is a sign-in on this phone.
  useEffect(() => {
    let alive = true;
    push.configureForeground();
    void push.ensureAndroidChannel();
    (async () => {
      setPermission(await push.pushPermission());
      // The phone may have closed the app while the browser was in front: the sign-in then arrives with the app's opening.
      await takeSignIn(await Linking.getInitialURL().catch(() => null));
      const kept = (await store.load()) !== null;
      setHasSession(kept);
      if (!kept) chatStore?.wipe(); // nobody is signed in: nothing may be left from before
      // Opened by a tapped notification, by a link of our website (WhatsApp, an e-mail...), or simply by its icon.
      const link = linkedPage(await Linking.getInitialURL().catch(() => null), GUARD);
      const tapped = push.tapThatOpenedTheApp(GUARD);
      // With the app's own Chats page, what the phone kept is on the screen at once; the website gets ready behind it.
      const ownList = kept && listOn();
      const chat = ownList ? chatOfPath(tapped ?? link ?? '') : null;
      const landing = chat ? START_PATH : tapped ?? link ?? START_PATH;
      if (alive && ownList && landing === START_PATH) {
        setListOpen(true);
        if (chat) setChatId(chat);
      }
      const code = await api.webCode(); // null when signed out, offline or the sign-in ended
      const signedIn = (await store.load()) !== null;
      if (signedIn) void invite.finished();
      const start = signedIn || landing !== START_PATH ? landing : ((await invite.startPath()) ?? landing);
      if (!alive) return;
      // The one-time code can only land on a member page; a public page (a shared post, an invitation) opens as it is.
      if (link !== null && !chat && start === link && (!code || !link.startsWith('/member/'))) setSource({ uri: `${ORIGIN}${link}` });
      else setSource({ uri: code ? enterUrl(ORIGIN, code, memberPath(landing, GUARD)) : `${ORIGIN}${memberPath(start, GUARD)}` });
      if (code) void registerAddress();
    })();
    const stopTap = push.onNotificationTap(GUARD, (path) => {
      const chat = listOn() ? chatOfPath(path) : null;
      if (chat) return setChatId(chat);
      setChatId(null);
      setListOpen(false);
      if (!webReady.current) {
        pending.current = path;
        return;
      }
      web.current?.injectJavaScript(`window.location.assign(${JSON.stringify(path)});true;`);
    });
    // A link of our website tapped while the app is already open: its page comes in front, over the phone's own chat too.
    const links = Linking.addEventListener('url', (e) => {
      void finishSignIn(e.url); // only an address of the app's own kind does anything there
      const page = linkedPage(e.url, GUARD);
      if (!page) return;
      const chat = listOn() ? chatOfPath(page) : null;
      if (chat) return setChatId(chat);
      setChatId(null);
      setListOpen(false);
      if (!webReady.current) {
        pending.current = page;
        return;
      }
      web.current?.injectJavaScript(`window.location.assign(${JSON.stringify(page)});true;`);
    });
    const stopToken = push.onAddressChanged((a) => void api.registerDevice(a.platform, a.token, VERSION).then((ok) => ok && (lastToken.current = a.token)));
    return () => {
      alive = false;
      stopTap();
      links.remove();
      stopToken();
    };
  }, [api, store, registerAddress, invite, chatStore, listOn, takeSignIn, finishSignIn]);

  const closeChatRef = useRef(closeChat);
  closeChatRef.current = closeChat;
  const listOpenRef = useRef(listOpen);
  listOpenRef.current = listOpen;

  // Android's Back button closes the phone's own chat first, then goes back inside the website.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (chatOpen.current) {
        closeChatRef.current();
        return true;
      }
      if (listOpenRef.current) return false; // the first page of the app: Back leaves it
      if (canGoBack.current) {
        web.current?.goBack();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, []);

  const askPush = useCallback(async () => {
    const result = await push.requestPushPermission();
    setPermission(result);
    if (result === 'granted') void registerAddress();
    // Refused for good: the phone no longer asks, only its settings can change it.
    else if (result === 'denied') void Linking.openSettings().catch(() => {});
  }, [registerAddress]);


  const onMessage = useCallback(
    async (e: WebViewMessageEvent) => {
      const m = parseFromWeb(e.nativeEvent.data);
      if (!m) return;
      if (m.type === 'gn-session') {
        // A new sign-in starts clean: the person before may have been somebody else.
        if ((await store.load()) === null) chatStore?.wipe();
        await store.save(m);
        void invite.finished();
        setHasSession(true);
        void registerAddress();
      } else if (m.type === 'gn-signed-out') {
        forgetMember(); // the phone first: it must not wait for the network
        await api.signOut();
      } else if (m.type === 'gn-badge') {
        void push.setBadge(m.count);
      } else if (m.type === 'gn-open-chat') {
        if (m.lang) {
          setLang(m.lang);
          chatStore?.setMeta('lang', m.lang);
        }
        if (chatSync && (await store.load())) setChatId(m.communityId);
        else web.current?.injectJavaScript(openChatInWebScript(m.communityId));
      } else if (m.type === 'gn-chats') {
        if (m.lang) {
          setLang(m.lang);
          chatStore?.setMeta('lang', m.lang);
        }
        if (m.me) {
          chatStore?.setMeta('me', JSON.stringify(m.me));
          setMe(m.me);
        }
        if (m.show || m.off) chatStore?.setMeta('chatlist', m.off ? 'off' : 'on');
        setListOpen(m.show && listSync !== null && (await store.load()) !== null);
      } else if (m.type === 'gn-bell') {
        setBell(m.count);
      } else if (m.type === 'gn-register') {
        await registerAddress();
      } else if (m.type === 'gn-request-push') {
        await askPush();
      } else if (m.type === 'gn-awake') {
        // While a live is on, the screen does not sleep: a sleeping screen stops the microphone and the sound.
        if (m.on) await activateKeepAwakeAsync('live').catch(() => {});
        else await deactivateKeepAwake('live').catch(() => {});
      } else if (m.type === 'gn-google') {
        await startGoogle();
      } else if (m.type === 'gn-share') {
        await Share.share({ title: m.title, message: [m.text, m.text.includes(m.url) ? '' : m.url].filter(Boolean).join('\n') }).catch(() => {});
      } else if (m.type === 'gn-file') {
        await handOverFile(m.name, m.mime, m.data).catch(() => Alert.alert('', t('save_failed')));
      }
    },
    [api, store, registerAddress, chatStore, chatSync, listSync, invite, forgetMember, startGoogle],
  );

  if (!source && !listOpen) return <View style={styles.center}><ActivityIndicator size="large" color="#16349a" /></View>;

  return (
    <View
      ref={(r) => {
        screenBox.current = r as never;
      }}
      onLayout={measureScreen}
      collapsable={false}
      style={[styles.fill, { paddingTop: insets.top, paddingBottom: keyboardTop === null ? insets.bottom : Math.max(insets.bottom, screenCovered, keyboard), backgroundColor: '#ffffff' }]}
    >
      <StatusBar style="dark" />
      {source && <Web
        ref={web}
        source={source}
        style={styles.fill}
        originWhitelist={['https://*']}
        applicationNameForUserAgent={USER_AGENT_APP_NAME}
        injectedJavaScriptBeforeContentLoaded={stateScript(nativeState) + webShimScript}
        injectedJavaScript={webShimScript}
        // A video (YouTube too) can fill the whole screen.
        allowsFullscreenVideo
        onMessage={onMessage}
        onNavigationStateChange={(s: { canGoBack: boolean }) => {
          canGoBack.current = s.canGoBack;
        }}
        onShouldStartLoadWithRequest={(req: { url: string }) => {
          const d = decide(req.url, GUARD);
          if (d === 'open-outside') void Linking.openURL(req.url).catch(() => {});
          return d === 'load-in-app';
        }}
        onLoadStart={() => {
          webReady.current = false;
        }}
        onLoadEnd={() => {
          setLoading(false);
          webReady.current = true;
          if (pending.current) web.current?.injectJavaScript(openPageScript(pending.current));
          pending.current = null;
        }}
        onError={() => setOffline(true)}
        onHttpError={() => {}}
        onLoad={() => setOffline(false)}
        setSupportMultipleWindows={false}
        javaScriptEnabled
        domStorageEnabled
        sharedCookiesEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowsBackForwardNavigationGestures
        pullToRefreshEnabled
        geolocationEnabled={false}
        allowFileAccess={false}
        mixedContentMode="never"
      />}
      {loading && <View style={styles.overlay}><ActivityIndicator size="large" color="#16349a" /></View>}
      {offline && (
        <View style={styles.overlay}>
          <Text style={styles.offlineText}>{t('no_connection')}</Text>
          <Pressable style={styles.retry} onPress={() => { setOffline(false); web.current?.reload(); }} accessibilityRole="button">
            <Text style={styles.retryText}>{t('try_again')}</Text>
          </Pressable>
        </View>
      )}
      {listOpen && chatStore && listSync && (
        <View style={{ position: 'absolute', left: 0, right: 0, top: insets.top, bottom: insets.bottom, backgroundColor: '#ffffff' }}>
          <SafeScreen>
            <ChatListScreen
              origin={ORIGIN}
              store={chatStore}
              sync={listSync}
              live={liveLine}
              me={me}
              bell={bell}
              active={chatId === null}
              askForNotifications={permission !== 'granted'}
              onAskNotifications={() => void askPush()}
              accessToken={() => store.accessToken()}
              onOpenChat={setChatId}
              onOpenPage={openPage}
            />
          </SafeScreen>
        </View>
      )}
      {chatId && chatStore && chatSync && (
        <View
          ref={(r) => {
            chatBox.current = r as never;
          }}
          onLayout={measureChat}
          collapsable={false}
          style={{ position: 'absolute', left: 0, right: 0, top: insets.top, bottom: insets.bottom, paddingBottom: chatCovered, backgroundColor: '#ffffff' }}
        >
          <SafeScreen>
          <ChatScreen
            key={chatId}
            chatKey={chatId}
            onOpenChat={setChatId}
            origin={ORIGIN}
            store={chatStore}
            sync={chatSync}
            live={liveLine}
            accessToken={() => store.accessToken()}
            onBack={closeChat}
            onOpenWeb={openChatInWeb}
            onOpenPage={openPage}
          />
          </SafeScreen>
        </View>
      )}
    </View>
  );
}

watchForErrors();

export default function App() {
  return (
    <SafeAreaProvider>
      <Shell />
      <UpdateNotice />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' },
  offlineText: { fontSize: 16, color: '#334155', marginBottom: 16, textAlign: 'center', paddingHorizontal: 24 },
  retry: { backgroundColor: '#16349a', paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12 },
  retryText: { color: '#ffffff', fontWeight: '700', fontSize: 16 },
});
