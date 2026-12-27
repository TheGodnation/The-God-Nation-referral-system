# Road to a native, WhatsApp-like app (agreed 19 December 2026)

**What is done and what remains today: `docs/WHAT_REMAINS.md`.**

**Goal (the founder's words):** the app must work like WhatsApp: messages arrive at once, chats open instantly and offline,
live programs are smooth. Built gradually, in small releases; the server, the database and all data stay as they are.

**Why it feels slow today:** each phone asks the server "anything new?" every 5–6 seconds (30 seconds when a chat is quiet).
There is no live connection. A native app that still asks every few seconds would feel just as slow, so the live line comes first.

## Step 1 — in the website (benefits the Android app at once, no store update needed)
- **1a. Faster first open** (done in this release): only the reader's own language is downloaded before the app opens
  (the other one arrives quietly later). First download: 381 KB → about 240–255 KB compressed (main file 110 KB + one language).
  Next idea: split the admin-only and leader-only texts out of the language file (about 40 % of it).
- **1b. The live line:** a live connection (WebSocket or server-sent events) so messages arrive in under a second, with proper
  ticks (sent / delivered / read), falling back to the present 5–6 second check on bad networks. Design is shown to the founder first.

## Step 2 — a React Native (Expo) app shell (revised 19 December)
Capacitor was proposed first, but it cannot grow into native screens, so it would be thrown away. Instead: an Expo / React Native
app, same Google Play package (existing users get it as an update), that first hosts the current website in a WebView, with native
push (FCM and APNs), token sign-in plus a session bridge for the WebView, and a shared package for types and the two language files.

### Step 2, Part A — the server side (built 20 December 2026, invisible to members)
Routes under `/api/mobile` (server/src/routes/mobileAuth.ts, lib/mobileAuth.ts, lib/nativePush.ts):
- `POST /auth/from-session`: the member signs in the usual way in the web view (any method); the app then asks for its own tokens
  (cookie + CSRF required). Access token 15 minutes, refresh token 90 days, both random, only hashes stored; the refresh token is
  replaced at every use; an old one shown again after a minute ends that sign-in (a retry within a minute is allowed for weak networks).
- `POST /auth/refresh`, `POST /auth/logout`, `GET /me`: Bearer header only. The website cookie is never accepted here and these tokens
  are never accepted by any other route (tested).
- `POST /auth/web-code` then `GET /enter?code=...&to=/member/...`: one-time code (60 seconds, single use) that gives the web view the
  normal website cookie; the landing page must be a `/member/` page.
- `POST` and `DELETE /devices`: the app's notification address (Firebase for Android and iPhone).
- Real push: `lib/nativePush.ts` sends through Firebase Cloud Messaging (HTTP v1) when `FCM_SERVICE_ACCOUNT_JSON` is set in the host's
  settings (a secret); until then it does nothing. Every web push to a person also goes to their phone app.
- Sign-ins end when the account deletion is requested or the password is set again. Up to 10 phone sign-ins per account.
- Not built yet (Part B and later): a password sign-in for the phone app itself (the central admin's emailed code on a new phone must be
  handled there), the shell app, de-duplicating web and native push on the same phone.

### Step 2, Part B-1 — the shell app's code (written 21 December 2026, not yet run on a phone)
`/mobile` (Expo SDK 58, outside the npm workspaces; see `mobile/README.md`): the web view host, secure token store, bridge, notification
wiring and the website's side of the bridge (`client/src/lib/nativeShell.ts`, `NativeSessionHandOver`). The logic is tested (18 tests);
the app bundles for Android. Added 22 December 2026: no double rings (the browser notification of a phone that has the app is skipped on the server) and sign-in inside the app (no Google button in the web view, a note for people who joined with Google, who set a password through the emailed code). Everyone signs in once again when the app replaces the old Play Store app (Chrome and a web view do not share cookies). Part B-2 is prepared (mobile/B2_STEPS.md: test variant that sits next to the real app, EAS profiles, real icons) and waits for the founder's accounts. Part B-2: the founder's Expo and Firebase accounts, a first test build, real-phone checks, then Play.

## Step 3 — native screens, one at a time
Chat first (phone database with SQLite, outbox, ticks, native push opens the chat), then the voice player, Home, Me, Learn,
the meditation and prayer room. The WebView shrinks with each screen. iPhone is submitted to Apple only after native chat exists.

**Home (27 December 2026).** Measured before rebuilding it as a native screen (phone six times slower than a computer): posts showed in 0.5 s on a
good network and offline, 3.4 s on a slow one, and scrolling was smooth. The page itself was therefore improved instead of rebuilt: saved posts show
first (0.7 s on the slow network), comments wait for the network and are saved once (id made on the phone), and inside the app Home has one top
line, comments that slide up and the three-dots menu (`docs/native-home/design.html`). Measure Learn, Me and People the same way before deciding to
rebuild them. Part 2 of Home (done): posts written offline wait on the phone and go by themselves; a half-written one is kept.

**Chats, Learn, People and Me (27 December 2026).** Measured the same way: 3.1 to 3.3 s on a slow network, now 0.2 to 0.5 s (what the phone has shows
at once, the fresh answer replaces it). The Chats lists asked the database up to 500 questions per opening, now about 12. No native rebuild needed for speed.

**Meditation and Prayer Room (27 December 2026).** The room itself opens at once, but every phone asked for the whole room every 4 seconds
(50 questions each): 100 phones needed 4.6 s of processor per round, more than the server has. What is the same for everybody is now read once a second for
all of them (`server/src/lib/roomShare.ts`; server setting `ROOM_SHARE=off` goes back): 0.27 s for 100 phones. The room stays in the web view.

**A full assembly chat (27 December 2026).** One new message makes every open phone ask at once: 100 phones cost 3.7 s of processor per message, now 1.6 s
(the messages are read once for all, `ROOM_SHARE=off` goes back). "Read" marks no longer make everybody ask again one by one: the first is signalled at once, those that follow are gathered for 3 seconds.

## Step 4 — live programmes inside the app
Two-way live audio and video in the app (LiveKit). YouTube live card (LV1) stays an option until then.

## Switch-over
The website is never switched off (public pages, API, admin dashboard, fallback for phones that cannot install the app).
The member web app stops being the primary app only after the parity and quality criteria are met (about week 70).

Full plan for audit: the shared document "The God Nation: plan to move from the wrapped web app to a true native app"
(about 60 to 70 weeks after the audit, estimates not promises).

## Audit outcome (19 December 2026)
The direction was confirmed (native shell around the site, live connection first). Changes accepted:
- Schedule 60 to 70 weeks, re-planned at every exit gate. Phase 1 (live line) is shipped and measured on its own before native work is committed.
- iPhone: native push only (WebViews on iPhone have no Web Push).
- Auth bridge: own token plus refresh token in secure phone storage; the WebView gets a normal cookie through a single-use code
  (no cookie injection); the WebView may open only our own domains; tokens revoked on logout; no endpoint accepts both cookie and token.
- Live line hardening: random reconnect delay (done), phone-made message IDs so a retry never duplicates, resume from the last
  message (the fetch already asks only for what is after the last message), monitoring of connections and delivery time.
- Apple 1.2 (user content): Report (a member-report feature exists), Block, filtering, contact route, fast removal before iPhone.
  Apple 5.1: privacy labels, in-app account deletion (exists). Apple 3.1.1: prices, tokens and giving stay hidden on iPhone.
- Phone security and privacy: tokens in secure storage, encrypted and versioned SQLite, excluded from backups, wiped on logout;
  GDPR (religion is special-category data) and Cameroon data-protection checks; a plain statement to members about who can read chats
  (founder decision needed before native chat).
- Release practice: staged rollout, remote feature switches (the live line already has a server off switch), minimum app version with
  forced update, server stays compatible with older apps; backups with a restore test; accessibility and low-data mode.
- Rooms and live programmes stay in the WebView unless there is a clear gain (Phase 6 optional).
