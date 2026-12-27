#!/usr/bin/env bash
# Builds the Google Play version (.aab) on this machine, so that the Play upload key is never handed to a build service.
# Needs: Java 17 and 21, an Android SDK with platforms;android-37.0, build-tools;37.0.0, ndk;27.1.12297006, cmake;3.22.1,
# and google-services.json holding the real package org.thegodnationacademy.org.
#   OUT=<empty folder> ANDROID_HOME=<sdk> GOOGLE_SERVICES=<file> mobile/play-build/build.sh
#   then, with KEYSTORE=<file> and PASSWORD_FILE=<file>, the result is signed (the password is only read from its file).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
export NODE_ENV=production
git -C "$repo" archive HEAD mobile | tar x -C "$OUT"
cd "$OUT/mobile"
npm ci --no-audit --no-fund
cp "$GOOGLE_SERVICES" google-services.json
CI=1 npx expo prebuild --platform android --no-install
cd android
echo "sdk.dir=$ANDROID_HOME" > local.properties
# No signing by the build itself: the upload key signs the finished file below.
python3 - <<'P'
p = 'app/build.gradle'; s = open(p).read(); a = 'signingConfig signingConfigs.debug'
i = s.index(a, s.index('        release {')); open(p, 'w').write(s[:i] + 'signingConfig null' + s[i + len(a):])
P
sed -i 's/^org.gradle.jvmargs=.*/org.gradle.jvmargs=-Xmx6g -XX:MaxMetaspaceSize=1g/' gradle.properties
./gradlew :app:bundleRelease --no-daemon -I "$here/mirror.init.gradle" --console=plain
aab="$OUT/the-god-nation.aab"; cp app/build/outputs/bundle/release/app-release.aab "$aab"
if [ -n "${KEYSTORE:-}" ]; then
  jarsigner -keystore "$KEYSTORE" -storepass:file "$PASSWORD_FILE" -keypass:file "$PASSWORD_FILE" -sigalg SHA256withRSA -digestalg SHA-256 "$aab" godnation
  jarsigner -verify "$aab"
fi
echo "$aab"
