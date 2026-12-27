#!/usr/bin/env bash
# 用途：把最新网页打进苹果 App 并编译；可直接装到手机或在模拟器跑测试。版本号规则和安卓一样（100 + 提交数）。
#   bash scripts/build-ios.sh sim              Debug build for the simulator
#   bash scripts/build-ios.sh test <udid>      unit tests on that simulator
#   bash scripts/build-ios.sh device [udid]    signed Release build, installed on the phone (default: home)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-sim}"
UDID="${2:-00008101-001641020C98001E}"
OUT="$ROOT/ios/build"
node "$ROOT/scripts/build.mjs" >/dev/null
node "$ROOT/scripts/copy-pack.mjs" "$ROOT/ios/web"
(cd "$ROOT/ios" && xcodegen -q)
N="$(git -C "$ROOT" rev-list --count HEAD)"
xc() { xcodebuild -quiet -project "$ROOT/ios/Paidao.xcodeproj" -scheme Paidao -derivedDataPath "$OUT" MARKETING_VERSION="1.0.$N" CURRENT_PROJECT_VERSION="$((100 + N))" "$@"; }
case "$MODE" in
  sim) xc -configuration Debug -destination 'generic/platform=iOS Simulator' build; echo "$OUT/Build/Products/Debug-iphonesimulator/Paidao.app" ;;
  test) xc -configuration Debug -destination "id=$UDID" test ;;
  device)
    xc -configuration Release -destination 'generic/platform=iOS' -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
    xcrun devicectl device install app --device "$UDID" "$OUT/Build/Products/Release-iphoneos/Paidao.app" ;;
  *) echo "sim | test <udid> | device [udid]" >&2; exit 2 ;;
esac
