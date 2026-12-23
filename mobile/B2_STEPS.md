# Part B-2: the first test build on the founder's own phone

Written 23 December 2026. Everything on the code side is ready; what is left needs the founder's two free accounts.
The founder is guided **one step at a time, only describing screens we have both seen** (ask for a photo of the screen).

## What is already prepared
- `app.config.js`: with `APP_VARIANT=test` the build is a separate app, "God Nation Test", package `org.thegodnationacademy.org.test`.
  It sits next to the real app on a phone and never replaces or breaks the Play Store version. Without the variable it is the real package.
- `eas.json`: profile `test` (an .apk to install directly) and `production` (an .aab for Google Play).
- Real God Nation icon (1024 px, made from the website's 512 px logo: a sharper 1024 px original would be better), adaptive icon on white, splash.
- Firebase: `google-services.json` is read from the build host (`GOOGLE_SERVICES_JSON`, an EAS file variable) or from this folder; without it the
  app still builds, only phone notifications are off. The file is git-ignored on purpose (EAS leaves ignored files out; the variable is the way).

## Steps (in this order)
1. **Expo account (free)**, expo.dev. Then an **access token** (a long secret). The founder gives it through the secure form, never in chat.
   I run the builds from here, so he never needs a terminal.
2. **Firebase project (free)**, console.firebase.google.com, signed in with the church's Google account. Add an Android app with the package
   `org.thegodnationacademy.org.test` (the real package is added later, when the Play version is built). Download `google-services.json`.
3. **Firebase service-account key** (Project settings, Service accounts, new private key): the file goes to the server as `FCM_SERVICE_ACCOUNT_JSON`
   through the host's secure settings (never in chat, never in the repository). Until then the server sends no phone notifications.
4. **Network:** this sandbox must be allowed to reach the Expo build hosts (api.expo.dev and the few others the build names). Asked for at that
   moment through the environment's approval prompt, exact hosts only.
5. I run `eas build --platform android --profile test`. Expo builds it in the cloud (about 15 to 30 minutes on the free plan, a queue is possible)
   and gives a link. The founder opens the link on his phone, installs it (Android asks once to allow installs from the browser) and signs in.
6. Check on the phone (the list in README, "Things to check on a real phone"): sign-in, voice messages, photo upload, notification tap,
   the red number, one ring only when the web version is also on.
7. Later, with the Google production approval (about 1 January): `production` profile, versionCode above the last Play version,
   the Play upload key (the keystore stays on the founder's side, its password never in the repository), `google-services.json` for the real package.

## Things to know
- A member who has the old Play app and installs the test app has two apps; that is fine, they are separate.
- The first sign-in in the test app is a fresh one (a web view has its own cookies).
- The free Expo plan has a monthly number of builds; a test build is only a few of them.
