# What Google Play asks for version 2.0.0 (ready to copy, updated 30 December 2026)

Guide the founder one step at a time, only on screens seen in a photo.

## Release notes
**English:** A new, faster app. Your chats open at once, also without internet. Messages you write without internet go by themselves. Send voice messages, photos, videos and documents. Listen with your screen locked. Search, edit, forward and react. Record a video, save your certificate, sign in with Google. You sign in once more after this update; nothing you have is lost.

**French:** Une nouvelle application, plus rapide. Vos discussions s'ouvrent aussitôt, même sans internet. Les messages écrits sans internet partent tout seuls. Envoyez des messages vocaux, des photos, des vidéos et des documents. Écoutez avec l'écran verrouillé. Cherchez, modifiez, transférez et réagissez. Filmez, enregistrez votre certificat, connectez-vous avec Google. Vous vous connecterez une fois de plus après cette mise à jour ; vous ne perdez rien.

## Foreground service (new question)
Google asks why the app has `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, and for a short video.
- Choice: media playback.
- Words: "Members listen to voice messages and recorded teachings in their chats. Playback goes on when the screen is locked or another app is open, with play and pause on the lock screen. The member starts it by touching Play and can stop it at any time."
- Video (about 20 seconds, by the founder): open a chat, touch Play on a voice message, lock the phone, show the buttons on the locked screen, pause.
- If this question holds the release back: build with `"enableBackgroundPlayback": false` in `mobile/app.json`; everything else stays.

## Data safety (what changes from version 1.0.1)
- Audio files (voice messages), photos and videos, files and documents: collected, to send them in chats; optional; not shared.
- Device or other IDs: the phone's notification address (Firebase); collected, for notifications.
- Crash logs: collected (a short report without anything personal, sent to our own server); for the app to work well.
- Messages, name, email, phone number, location typed by the member (country to quarter): as before.
- Encrypted in transit: yes. Deletion can be asked in the app and on the website: yes.

## Before publishing
- The file: built here on 30 December 2026 with `mobile/play-build/build.sh` (version code 100, signed with the upload key; checked: package, key,
  no access to the whole photo library, media-playback foreground service). Build it again if `mobile/` changes, for example after the phone tests.
- Both bundles are listed (2.0.0, and 1.0.1 for Android 5 and 6), and no device is said to be lost.
- "Study points", never money, for King's Tokens.
