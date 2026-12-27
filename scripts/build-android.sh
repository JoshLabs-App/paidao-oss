#!/usr/bin/env bash
# 用途：把最新网页打进 Android 的 assets 并编译 APK（和其它 JoshLabs App 一样：网页层内置 + PackStore 热更）。
# Builds the Android thin shell: builds dist/ (with pack-manifest.json), copies the web bundle
# into android/app/src/main/assets/web (git-ignored) and assembles the sideload release APK,
# signed with ~/signing.keystore when it is there
# (PAIDAO_KEYSTORE=/path overrides).   bash scripts/build-android.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
node "$ROOT/scripts/build.mjs" >/dev/null
WEB="$ROOT/android/app/src/main/assets/web"
node "$ROOT/scripts/copy-pack.mjs" "$WEB"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
CODE=$((100 + $(git -C "$ROOT" rev-list --count HEAD)))
KS_ARG=()
[[ -n "${PAIDAO_KEYSTORE:-}" ]] && KS_ARG=(-PpaidaoKeystore="$PAIDAO_KEYSTORE")
cd "$ROOT/android"
./gradlew -q assembleSideloadRelease -PpaidaoVersionCode="$CODE" ${KS_ARG[@]+"${KS_ARG[@]}"}
ls -la app/build/outputs/apk/sideload/release/*.apk
