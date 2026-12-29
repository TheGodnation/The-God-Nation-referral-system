// Settings that depend on where the app is being built. app.json holds the fixed ones.
//
//  - APP_VARIANT=test  builds a separate "God Nation Test" app (package ending in .test) that sits next to the real one on a phone,
//    so a test build never replaces or breaks the Play Store version. Without it, the real package is used.
//  - Firebase: the file google-services.json (from the Firebase project) is used when it is next to this file, or when the build host
//    gives its path in GOOGLE_SERVICES_JSON (an EAS file variable). Without it the app still builds, only phone notifications are off.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const test = process.env.APP_VARIANT === 'test';
  const fromHost = process.env.GOOGLE_SERVICES_JSON;
  const local = path.join(__dirname, 'google-services.json');
  const googleServicesFile = fromHost || (fs.existsSync(local) ? './google-services.json' : undefined);
  return {
    ...config,
    name: test ? 'God Nation Test' : config.name,
    // The app's own kind of address (the sign-in comes back from the browser with it): the two apps must not share one.
    scheme: test ? 'godnationtest' : config.scheme,
    android: {
      ...config.android,
      // Links of the website open in the app, as in the first Play Store app (the website confirms it in /.well-known/assetlinks.json).
      // Not in the test app: the website does not name it, so the phone would ask each time which app to use.
      ...(test ? {} : { intentFilters: [{ action: 'VIEW', autoVerify: true, data: [{ scheme: 'https', host: 'thegodnationacademy.org' }], category: ['BROWSABLE', 'DEFAULT'] }] }),
      package: test ? `${config.android.package}.test` : config.android.package,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
    ios: { ...config.ios, bundleIdentifier: test ? `${config.ios.bundleIdentifier}.test` : config.ios.bundleIdentifier },
  };
};
