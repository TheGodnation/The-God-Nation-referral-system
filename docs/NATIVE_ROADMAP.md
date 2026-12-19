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

## Step 2 — a real app shell (Capacitor), Android and iPhone
Native push that arrives reliably, a database on the phone (chats open instantly and fully offline), lock-screen audio controls,
unread number on the app icon, background voice-note upload. Needs an Apple developer account (about 99 US dollars a year).

## Step 3 — native screens, one at a time (React Native)
Chat list and the chat itself first, then the voice player, then Home. Screens not yet rebuilt keep working inside the app.

## Step 4 — live programs inside the app
Two-way live audio and video in the app (LiveKit). YouTube live card (LV1) stays an option until then.

Estimates (not promises): Step 1 about 2–3 weeks, Step 2 about 1 month, Step 3 about 3–6 months. Each step ships in small releases.
