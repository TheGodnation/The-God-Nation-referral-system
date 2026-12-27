# What remains (checked against the plan of 19 December 2026 and the code, 27 December 2026)

Keep this list true: strike out what is done, with the date.

## 1. For the founder

**Tests on the phone** ("God Nation Test", build of 27 December, in the Test Group)
- [ ] A French message shows in English, with "Show original"
- [ ] Hold a finger on a message: does the menu open?
- [ ] Edit one of your own messages (within 15 minutes), then delete it
- [ ] Slide a message to the right to reply
- [ ] The + button: send a photo, a video and a PDF, and open each
- [ ] Record and send a voice message; forward a message
- [ ] Half-written message: leave the chat and come back
- [ ] Scroll far up; search a word with the magnifying glass
- [ ] Tap the group's name: its people appear
- [ ] With a tester: "is typing" and the "new messages" line
- [ ] Airplane mode: chats open; a message written there goes when the network is back
- [ ] A notification rings with the app closed, and tapping it opens the right chat
- [ ] Sign out and in again; open the Prayer Room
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
- [ ] Ads page: approve the words and the order

## 2. For the Android launch (Claude)
- [ ] Corrections from the tests, then the final Play Store file (the file of the morning of 27 December is out of date)
- [ ] Google's data safety form and the release notes, EN and FR
- [ ] The first app kept for Android 5 and 6 in the same release
- [ ] After the release: Google Play button on the website, one ring per phone, a new Firebase key, live events in Headquarters
- [ ] The ads page `/start`

## 3. Promised in the plan, not built (found by reading the code)
- [ ] A message written with no network goes only while a chat is open in the app: it must also go when the chat is closed, and in the background
- [ ] Crash reports from the app
- [ ] "Please update" notice (minimum app version)
- [ ] Measuring how long a message takes to arrive (the server counts errors, notifications and live connections, not this)
- [ ] A load test with many live connections, to choose the server size
- [ ] Accessibility check of the app's own screens (large letters, screen reader)

## 4. Still website pages inside the app
- [ ] The chat list
- [ ] Teaching, gathering and daily-reading cards; the private chat with the National Coordinator; choosing several messages; the smiley board
- [ ] Voice and teachings playing with the screen locked, with buttons on the lock screen
- [ ] Home, Updates, Learn and the book reader, People, Me, notifications: made fast on 27 December instead of rebuilt. Rebuild only if they still feel slow
- [ ] Prayer Room and live events (the plan leaves them there unless there is a clear gain). Live sound while the screen is locked is part of this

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
