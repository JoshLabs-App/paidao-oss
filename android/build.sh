#!/bin/bash
# Build android/build/paidao.apk with the Android SDK command-line tools only (no Gradle).
# Needs: ANDROID_HOME (or ~/Library/Android/sdk), build-tools 35+, platform android-35, JDK 17.
#   bash android/build.sh
set -euo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
BT="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)"
JAR="$SDK/platforms/android-35/android.jar"
OUT=build
rm -rf "$OUT" && mkdir -p "$OUT/res" "$OUT/classes" "$OUT/dex"

"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -o "$OUT/unsigned.apk" -I "$JAR" --manifest AndroidManifest.xml \
  --min-sdk-version 29 --target-sdk-version 34 "$OUT/res.zip"

javac -source 11 -target 11 -nowarn -encoding UTF-8 -classpath "$JAR" -d "$OUT/classes" \
  $(find src -name '*.java') 2>&1 | grep -v "bootstrap classpath" || true
"$BT/d8" --release --min-api 29 --lib "$JAR" --output "$OUT/dex" $(find "$OUT/classes" -name '*.class')
(cd "$OUT/dex" && zip -q ../unsigned.apk classes.dex)

"$BT/zipalign" -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"
KS="${PAIDAO_KEYSTORE:-$HOME/.android/debug.keystore}"
if [ ! -f "$KS" ]; then
  mkdir -p "$(dirname "$KS")"
  keytool -genkeypair -keystore "$KS" -storepass android -keypass android -alias androiddebugkey \
    -dname "CN=Android Debug,O=Android,C=US" -keyalg RSA -keysize 2048 -validity 10000
fi
"$BT/apksigner" sign --ks "$KS" --ks-pass pass:android --key-pass pass:android \
  --out "$OUT/paidao.apk" "$OUT/aligned.apk"
"$BT/apksigner" verify "$OUT/paidao.apk"
echo "built $(pwd)/$OUT/paidao.apk"
