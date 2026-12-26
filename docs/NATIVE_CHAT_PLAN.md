# Step 3: the native chat (plan for approval, written 24 December 2026, nothing built yet)

Goal: chats open at once even with no internet, messages are kept on the phone, proper ticks, a failed send is retried, a notification opens the right chat.
The website and the web chat stay as the fallback; every stage ships on its own and can be switched off.

Stage A (about 2 weeks): the phone's own store (SQLite in the app): last messages of each chat, and an outbox for messages not yet sent.
  Server: the chat routes accept the phone app's token (a small `/api/mobile/chat/*` layer over the existing logic: same rules, same ticks, same live line).
Stage B (about 3 weeks): the native chat list and one chat screen: text, replies, ticks, "new messages" line, the live line, offline reading. Voice and photos open in the web view for now.
Stage C (about 3 weeks): voice messages and photos sent natively (record, upload in the background, retry).
Stage D (later): reactions, forwarding, "Report" and "Block" (needed before the iPhone app), then the other chats.
  Built 26 December 2026: reactions, copy, Report and Block from the menu that opens when a finger is held on a message, and the app's own screens in English and French. Forwarding (one message, up to five chats) was added the same day. Still to do: the chat list itself.

Start with: the assembly (group) chat or the private chats? (founder to choose; recommendation: the assembly chat, because it is used most.)
Risks: two chat screens (web and native) must follow the same rules; every change to chat rules must be made once on the server. Voice recording and photo upload are the hardest part.
Needs from the founder: nothing now; real-phone tests at the end of each stage.
