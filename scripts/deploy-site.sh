#!/usr/bin/env bash
# 用途：构建网页并部署到 pd.joshlabs.app；安卓 App 的 PackStore 随后无感热更到这一版。
# Deploys the website (dist/) to pd.joshlabs.app as Workers static assets (wrangler.jsonc), then
# checks the live pack-manifest.json against the local build.
#   bash scripts/deploy-site.sh            normal deploy (static assets)
#   bash scripts/deploy-site.sh --inline   files embedded in the Worker script (wrangler.inline.jsonc),
#                                          for environments where the assets upload is not allowed
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# stale-checkout guard: must contain origin/main and the commit the live site was built from, tree clean (--force / PAIDAO_FORCE_DEPLOY=1 to override)
node scripts/release-guard.mjs
node --test test/*.test.js >/dev/null
if [[ "${1:-}" == "--inline" ]]; then
  shift
  node scripts/build-inline-worker.mjs
  CONFIG=wrangler.inline.jsonc
else
  node scripts/build.mjs
  CONFIG=wrangler.jsonc
fi
for pass in 1 2 3; do
  if WRANGLER_SEND_METRICS=false npx --yes wrangler@4 deploy -c "$CONFIG" "$@"; then break; fi
  (( pass == 3 )) && exit 1
  sleep $((pass * 2))
done
WANT="$(node -p 'require("./dist/pack-manifest.json").bundleId')"
# the new files can take longer than half a minute to arrive (2026-12-23: the upload was fine, the old bundle was still answering after 30 s): wait up to 90 s
for i in $(seq 1 18); do
  GOT="$(curl -fsS "https://pd.joshlabs.app/pack-manifest.json?t=$(date +%s)" | node -p 'JSON.parse(require("fs").readFileSync(0)).bundleId' || true)"
  if [[ "$GOT" == "$WANT" ]]; then echo "==> pd.joshlabs.app is live with bundle $WANT"; LIVE=1; break; fi
  sleep 5
done
[[ -n "${LIVE:-}" ]] || { echo "live bundle is '$GOT', expected '$WANT'" >&2; exit 1; }
# other edge nodes may still hand out the old files for some seconds (2026-12-23: more than 20, later that day more than 50): the fourth try decides
node scripts/check-live-pack.mjs || { sleep 20; node scripts/check-live-pack.mjs; } || { sleep 30; node scripts/check-live-pack.mjs; } || { sleep 60; node scripts/check-live-pack.mjs; }
# AI 修图 answers (asks only how many are left today: costs nothing)
curl -fsS "https://pd.joshlabs.app/api/ai-photo" | grep -q '"left"' || { echo "AI 修图 (/api/ai-photo) does not answer" >&2; exit 1; }
echo "==> /api/ai-photo answers"
