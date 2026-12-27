#!/usr/bin/env bash
# 用途：编译 Android 新版 APK，上传到 GitHub Releases（稳定高速 CDN），再更新 latest.json 并发布网站，触发端内无感自动升级。
# Publishes the Android app for in-app self-update (AppUpdater.kt), the same way as the other
# JoshLabs apps:
#   1) builds the signed APK (versionCode = 100 + git commit count),
#   2) uploads it to GitHub Releases (JoshLabs-App/paidao-releases),
#   3) writes android/latest.json (with downloadUrl + sha256) and deploys the site last, so phones
#      only see a release once the APK is fully downloadable.
# Only when android/ (the native layer) changed: screens, filters and poses reach phones through
# the site (scripts/deploy-site.sh) and PackStore, with no install at all.
#   bash scripts/publish-android.sh [--skip-build] "这次更新的说明"
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SKIP_BUILD=0
if [[ "${1:-}" == "--skip-build" ]]; then SKIP_BUILD=1; shift; fi
NOTES="${1:-修复与改进。}"
RELEASE_REPO="${PAIDAO_ANDROID_RELEASE_REPO:-JoshLabs-App/paidao-releases}"

# stale-checkout guard first: before anything is built or uploaded
node "$ROOT/scripts/release-guard.mjs"
[[ "$SKIP_BUILD" == "1" ]] || bash "$ROOT/scripts/build-android.sh" >/dev/null
APK="$ROOT/android/app/build/outputs/apk/sideload/release/app-sideload-release.apk"
"$ANDROID_HOME/build-tools/$(ls "$ANDROID_HOME/build-tools" | sort -V | tail -1)/apksigner" verify "$APK" \
  || { echo "APK is not signed: put the key at ~/signing.keystore" >&2; exit 1; }
CODE=$((100 + $(git -C "$ROOT" rev-list --count HEAD)))
VERSION="1.0.$((CODE - 100))"
TAG="v$VERSION"
FILE="paidao-$CODE.apk"
SHA="$(shasum -a 256 "$APK" 2>/dev/null | cut -d' ' -f1 || sha256sum "$APK" | cut -d' ' -f1)"
SIZE="$(wc -c < "$APK" | tr -d ' ')"
COMMIT="$(git -C "$ROOT" rev-parse --short HEAD)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cp "$APK" "$TMP/$FILE"
if gh release view "$TAG" --repo "$RELEASE_REPO" >/dev/null 2>&1; then
  gh release upload "$TAG" "$TMP/$FILE" --repo "$RELEASE_REPO" --clobber
else
  gh release create "$TAG" "$TMP/$FILE" --repo "$RELEASE_REPO" \
    --title "拍到 Android $VERSION" --notes "$NOTES (commit $COMMIT, sha256 $SHA)"
fi
DOWNLOAD_URL="https://github.com/$RELEASE_REPO/releases/download/$TAG/$FILE"
curl -fsSIL "$DOWNLOAD_URL" >/dev/null || { echo "APK not downloadable yet: $DOWNLOAD_URL" >&2; exit 1; }

node -e 'const [c, v, f, s, z, n, m, u] = process.argv.slice(1);
console.log(JSON.stringify({ versionCode: +c, versionName: v, file: f, sha256: s, size: +z, notes: n, commit: m, downloadUrl: u, minSdk: 29 }, null, 2));' \
  "$CODE" "$VERSION" "$FILE" "$SHA" "$SIZE" "$NOTES" "$COMMIT" "$DOWNLOAD_URL" > "$ROOT/android/latest.json"
git -C "$ROOT" add android/latest.json
git -C "$ROOT" commit -q -m "Android $VERSION: $NOTES" -- android/latest.json

bash "$ROOT/scripts/deploy-site.sh"
echo "==> published $FILE ($SIZE bytes, sha256 $SHA) via $DOWNLOAD_URL"
curl -fsS "https://pd.joshlabs.app/android/latest.json?t=$(date +%s)"; echo
