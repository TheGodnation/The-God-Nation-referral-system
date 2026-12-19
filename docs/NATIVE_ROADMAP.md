# Road to a native, WhatsApp-like app (agreed 19 December 2026)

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

## Step 3 — native screens, one at a time
Chat first (phone database with SQLite, outbox, ticks, native push opens the chat), then the voice player, Home, Me, Learn,
the meditation and prayer room. The WebView shrinks with each screen. iPhone is submitted to Apple only after native chat exists.

## Step 4 — live programmes inside the app
Two-way live audio and video in the app (LiveKit). YouTube live card (LV1) stays an option until then.

## Switch-over
The website is never switched off (public pages, API, admin dashboard, fallback for phones that cannot install the app).
The member web app stops being the primary app only after the parity and quality criteria are met (about week 44).

Full plan for audit: the shared document "The God Nation: plan to move from the wrapped web app to a true native app"
(about 44 weeks, estimates not promises).
