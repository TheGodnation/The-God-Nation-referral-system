# Replacing the first Play Store app with the new one (decided with the founder, 27 December 2026)

## Where things stand
- The first app (1.0.1, a window on the website through Chrome) is in Google's closed test. The new app (2.0.0, version code 100) is built and signed but
  **not sent to Google**. The file was given to the founder to keep; `play-build/build.sh` makes it again (see `B2_STEPS.md`).
- Every change in `mobile/` after 27 December 2026 needs a new file, with a higher version code if one was already uploaded.

## The order
1. The founder tests the new app ("God Nation Test"): message menu when holding a finger on a message, the red "Start a live event" button (test groups
   only), voice, photo, forward, sign out and in, and a live event with one tester.
2. About 2 January 2027: apply to Google for production with the **current** app.
3. After approval: the new version goes on the founder's phone first (internal test), including the opening of website links, which no test build can show.
4. Then to everybody, a small share first, more when all is well (staged rollout; it can be stopped).
5. After that: `PLAY_STORE_PUBLIC=on`, the ads page, `LIVE_GROUPS=all` when the founder approves Headquarters, `NATIVE_PUSH_DEDUPE=on` once the app's own
   notifications are proven, a new Firebase server key.

## Who gets what
- **Android 7 or newer:** the new app. Those who have the first app are updated by Google Play (with automatic updates off: when they choose to).
  Everyone signs in once more. Google cannot keep members on the first app and give the new one only to newcomers: it chooses by phone, not by person.
- **Android 5 and 6** (Google's figures of October 2026: 0.2 % and 0.3 % of phones): the new app cannot run there (React Native needs Android 7). Whoever has
  the first app keeps it and it goes on working. **When publishing 2.0.0, include the earlier app bundle (version code of 1.0.1) in the same release**
  ("Not included" list, "Include"), so that these phones are still offered the first app. Google's help does not describe our exact case (one developer
  reports it works): check in the release's summary, before publishing, that Play Console lists both bundles and warns of no lost devices.
- iPhone: the website, until there is an iPhone app (the founder is reminded on 1 March 2027 to start it).

## In Play Console when 2.0.0 is uploaded
- Data safety: microphone, camera and photos are now asked by the app itself; the phone's notification address (Firebase) is kept.
- Release notes in English and French; "study points", never money, for King's Tokens.
- Guide the founder one step at a time, only on screens seen in a photo. Never a password or key in a photo or in chat.
