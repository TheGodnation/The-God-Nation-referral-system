# What remains (checked against the plan of 19 December 2026 and the code, 27 December 2026)

Keep this list true: strike out what is done, with the date.

## 1. For the founder

**Tests on the phone** ("God Nation Test", second build of 27 December, in the Test Group)
- [ ] The Chats page opens at once when the app is opened, also in airplane mode; compare it with the website's page
- [ ] A notification rings with the app closed, and tapping it opens the right chat at once
- [ ] Airplane mode: write a message, leave the chat, put the network back: it goes by itself. The same with the app closed (it can take 15 minutes or more)
- [ ] Voice message: play it, lock the phone: it goes on, with buttons on the locked screen
- [ ] A French message shows in English, with "Show original"
- [ ] Hold a finger on a message: does the menu open? "Select messages", choose three, forward them
- [ ] Edit one of your own messages (within 15 minutes), then delete it
- [ ] Slide a message to the right to reply
- [ ] The + button: send a photo, a video and a PDF, and open each
- [ ] Record and send a voice message; half-written message: leave the chat and come back
- [ ] Scroll far up; search a word; tap the group's name: its people appear
- [ ] With a tester: "is typing" and the "new messages" line
- [ ] The cards: a teaching, the reading of the day, a gathering ("Enter the room")
- [ ] As a member (a tester): the private chat with the National Coordinator
- [ ] Sign out and in again
- [ ] The red "Start a live event" button, and a live event with one tester (voice, raised hand, captions)

**Google Play**
- [ ] 3 to 5 more testers before 2 January
- [ ] About 2 January: apply for production, guided one step at a time
- [ ] After approval: first look at the new app on the founder's phone, then the release

**Decisions and papers**
- [ ] Book 11: the book and its exam papers
- [ ] Exams: read and publish those still in draft; teaching notes for Book 4, if wanted
- [ ] Live events: recorded or not?
- [ ] The private sign-up link: keep or remove (weekly reminder)
- [ ] Make the code store (GitHub) private or not (reminder on 1 January)
- [ ] Delete the two unused LiveKit keys (guided)
- [ ] Ads page `/start` (built, not used by any ad yet): approve the words
- [ ] Google asks for a video of about 20 seconds of a voice message playing with the phone locked (guided)

## 2. For the Android launch (Claude)
- [ ] Corrections from the tests, then the final Play Store file (the file of the morning of 27 December is out of date)
- [x] The Play file of 30 December (version code 100), to be built again if the tests bring corrections
- [x] The words for Google's forms and the release notes: `docs/play-store/RELEASE_2.0.0.md` (27 December)
- [x] The ads page `/start`, and the list of those who left their number (27 December)
- [ ] The first app kept for Android 5 and 6 in the same release
- [ ] After the release: Google Play button on the website, one ring per phone, a new Firebase key, live events in Headquarters, `APP_LATEST_VERSION`

## 3. Promised in the plan: built on 27 December 2026, to be seen on real phones
- [x] Messages written with no network go by themselves, also with the chat or the app closed
- [x] Error reports from the app; "please update"; how long messages take to arrive (morning health note)
- [x] The app's own Chats page (`NATIVE_CHAT_LIST=off` goes back)
- [x] Cards, the chat with the National Coordinator, choosing several messages, listening with the screen locked
- [x] A button for the menu of a message for people whose phone reads the screen aloud; large letters
- [x] A test with many phones on a server as small as ours (half a processor), all with the same chat open: 50 phones, a message arrives in 0.2 s;
  150 phones, 0.6 s (it was 8.5 s before the correction made the same day); 300 phones, 1.8 s, which is the most this server can do.
  **Above about 250 people in the same chat at the same moment, a stronger server is needed on Render.**

- The live inside the Meditation and Prayer Room (on and off, in our app or by YouTube; the live teaching is kept in the room as "Part 1", "Part 2"): open in test groups and, on the founder's yes (27 December 2026), in the Headquarters (`ROOM_LIVE=headquarters`); still to be tried with real phones. Since 28 December: people ask to speak and are let in one at a time (no clock), somebody with a weak network records instead and the host plays it to everyone, and meditation and prayer are one programme ("Meditation and Prayer": Welcome, Share, Pray).
- The Daily Scripture Teaching (pasted program, reminders at 6 am and 6 pm, recording in the group, card with four remarks and three questions; drawings in `docs/scripture-teachers`): to be tried in a test group, then opened with `SCRIPTURE_GROUPS=all`.

## 3b. Added on 30 December 2026 (in the test app and Play files built that morning; to be seen on a real phone)
- [x] Top of a group chat: faces, the message from the National Coordinator, who teaches now and today
- [x] "Continue with Google" (through the phone's browser), saving the certificate and daily picture, sharing to other apps, full-screen videos
- [x] Record a video in the chat; teaching tools from the chat's + menu (the website's screens, inside the app); link cards; chat background; Share on the prayer card
- [ ] Still to be tried on a phone: the live, the microphone, the prayer room, and all of the above

## 4. Left as website pages inside the app, on purpose
- Home, Updates, Learn and the book reader, People, Me, notifications: made fast on 27 December. Rebuild only if they still feel slow on the phones
- Prayer Room and live events (the plan leaves them there unless there is a clear gain): their sound may stop when the phone is locked
- The smiley board: the phone's own keyboard has one

## 5. iPhone (reminder 1 March 2027)
- [ ] Apple Developer account (paid yearly), the iPhone build, Apple's notification key, TestFlight, review
- [ ] A filter for bad words in chats (Apple 1.2; Report and Block exist)
- [ ] Privacy labels; legal check of data protection (GDPR and Cameroon)
- [ ] Every voice message playable on iPhone

## 6. The last step: the app becomes the main door
Conditions agreed: 30 testers for two weeks, 99.5 % of openings without a crash, notifications proven on the members' phones, most active members on the app.
None of these is proven yet. The website stays for the public pages, administration and phones that cannot install the app.

## About the time
The 7 to 9 months (then 60 to 70 weeks after the audit) of 19 December assumed the pace of one human developer helped by AI, plus waiting periods: two weeks of
testing per stage, and Google's and Apple's reviews. The building went much faster; the waiting and testing periods were not done and cannot be shortened by building faster.
Some work was also replaced: pages were made fast instead of being rebuilt.
