# The God Nation phone app (shell)

An Expo / React Native app (Expo SDK 58) that shows the website inside a web view and adds what a website cannot do on its own:
real phone notifications (Firebase on Android, Apple on iPhone), a red number on the icon, and signing in without typing again.
It is Part B of Phase 2 of `docs/NATIVE_ROADMAP.md`. The server side (Part A) is `/api/mobile` (server/src/routes/mobileAuth.ts).

This folder is **not** part of the npm workspaces: the website and server build as before, and nothing here is used until a build is
made and published. The website keeps updating by itself inside the app.

## How it works

1. **Start.** The app looks in the phone's secure storage for its own sign-in tokens. If it has them, it asks
   `POST /api/mobile/auth/web-code` for a one-time code (60 seconds) and opens `/api/mobile/enter?code=...&to=/member/...`, which
   gives the web view the normal website cookie. No password is typed again. If it has none, it opens the website's sign-in page.
2. **Hand-over.** After the member signs in on the page (any method), the page (`NativeSessionHandOver`) asks
   `POST /api/mobile/auth/from-session` and hands the tokens to the app with a bridge message. The app keeps them in secure storage.
3. **Bridge.** The page and the app talk through four checked messages only (`src/core/bridge.ts`): `gn-session`, `gn-signed-out`,
   `gn-badge`, `gn-request-push`. The app tells the page its state (`window.__GN_NATIVE`: notification permission, whether it has a
   sign-in, version, platform). Inside the app the website counts as installed and never shows "Install the app".
4. **Notifications.** The website's own "Turn on notifications" screens ask the app, which asks the phone, then registers the phone's
   notification address with `POST /api/mobile/devices`. The server sends through Firebase Cloud Messaging when
   `FCM_SERVICE_ACCOUNT_JSON` is set (server/src/lib/nativePush.ts). Tapping a notification opens its page (`data.url`, only a `/member/` page).
5. **Safety.** Only secure pages of `thegodnationacademy.org` load in the web view (`src/core/urlGuard.ts`); everything else opens in the
   phone's own browser or app. Tokens never leave secure storage; a refused refresh token signs the app out.

## What is tested here

`npm test` runs the pure logic (address guard, bridge messages, token renewal, server calls): 18 tests, no phone needed.
`npm run typecheck` checks all the code. `npx expo export --platform android` bundles the app (done: 683 modules).
The screen (`App.tsx`) and the notification wiring have **not** been run on a phone yet.

## Before the first real build (needs the founder)

- See `B2_STEPS.md` for the exact order. An Expo account (free) for EAS Build, and the app's Android signing key: the Play app uses the existing upload key (the keystore
  password stays on the founder's machine and is never put in the repository or in chat).
- A Firebase project with the Android app `org.thegodnationacademy.org`: put its `google-services.json` in this folder
  (`android.googleServicesFile` in `app.json`) and give the server the service-account key as `FCM_SERVICE_ACCOUNT_JSON` through the host's secure settings.
- Check `android.versionCode` in `app.json` (100 now): it must be higher than the last version published in Google Play.
- iPhone later: an Apple Developer account, the APNs key uploaded in Firebase, and the native-chat requirements of the roadmap (report/block) before submitting.
- Icons are the God Nation logo at 1024 px (enlarged from the website's 512 px logo; swap in a sharper original when there is one).

## Things to check on a real phone (the risks)

- Voice recording and the camera inside the web view (microphone permission on Android; `NSMicrophoneUsageDescription` on iPhone).
- File and photo upload from the chat's + button.
- Notification tap opening the right page from closed, from the background and while open.
- The red number on the icon, and signing out clearing it.
- Ringing twice: the rule `withoutBrowserCopiesOfApp` (server/src/lib/push.ts) is OFF by default since 24 Dec 2026 (it hid the browser notification of a phone whose app notification did not show). Switch it on with `NATIVE_PUSH_DEDUPE=on` only after the app's own notifications are proven on real phones. When on: for a person who has the app on an Android
  phone, the browser notification subscriptions that come from an Android phone are left out (the same for iPhone); computers are kept.
  Check on a phone that has both: one ring only. Needs `FCM_SERVICE_ACCOUNT_JSON`; without it nothing is left out.
- Sign-in: Google refuses to open inside a web view, so in the app the sign-in and join pages show only the email form (and a note for people
  who joined with Google: "Forgot your password, or never set one?" sends a code and they choose a password).
- Everyone must sign in once again after the app replaces the old Play Store app: the old one was Chrome (its own cookies), the new one is a web view.
