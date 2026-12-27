# 发安卓安装包

从 `docs/HANDOFF.md` 挪出来的操作步骤（2026-12-22），内容没改。

`gh` 登录了的话一条命令：`bash scripts/publish-android.sh "说明"`。

本机的 `gh` 现在**没登录**，这一条会卡在上传。2026-12-22 是这样手动做的，照做即可：

1. `bash scripts/build-android.sh`，产物是 `android/app/build/outputs/apk/sideload/release/app-sideload-release.apk`，用 `apksigner verify` 确认已签名。
2. 版本号：`CODE = 100 + git rev-list --count HEAD`，版本名 `1.0.(CODE-100)`，标签 `v版本名`，文件改名 `paidao-CODE.apk`。
3. 用 EGO 浏览器（`ego-browser`，2026-12-23 时已登录 GitHub；Chrome 里没登录）打开 `https://github.com/JoshLabs-App/paidao-releases/releases/new?tag=标签`，传上安装包，发布。
4. 下载回来核对 SHA‑256，然后照现有格式写 `android/latest.json`，提交。
5. `bash scripts/deploy-site.sh`，再探活 `/paidao.apk` 和 `/android/latest.json`。

## 发布前的守卫（2026-12-23）

`deploy-site.sh` 和 `publish-android.sh` 一开始会跑 `node scripts/release-guard.mjs`：当前提交必须包含 `origin/main` 和「线上 `version.json` 里记的提交」（`build.mjs` 现在把提交号写进 `version.json`），工作区不能有没提交的改动，读不到线上也停。从旧工作区发布会被拦下。确认要照发时用 `PAIDAO_FORCE_DEPLOY=1 bash scripts/deploy-site.sh`。线上第一次是在这套守卫之前发的，`version.json` 里没有提交号，那一次只查 `origin/main` 和工作区。

## 发坏了怎么办（命令未在线上演练过，用之前先看一眼）

先分清坏在哪：

1. **网页坏了（最常见）**：回到上一个好版本再发一次。最稳的是从上一个好提交发：`git switch --detach <好提交>`，`PAIDAO_FORCE_DEPLOY=1 bash scripts/deploy-site.sh`（守卫会拦，因为线上记的提交比它新，所以要加这个变量）。也可以在 Cloudflare 后台 Workers 里把上一个版本设为当前（`npx wrangler@4 rollback`）。手机会跟着换：已经热更新过的手机接受更旧的包（`PackStore.kt` 的比较），**刚装了新安装包、还在用内置包的手机不接受比内置包更旧的线上包**，这种手机只能再发一个更新的修复版。
2. **刚发的网页让 App 起不来**：App 自己有看门狗，新包起不来会回退并拉黑这个包；手机上不用做什么，修好后再发一版即可（包号变了才会再试）。
3. **安卓安装包坏了**：安装包不能降级，只能发一个版本号更大的修复版（`bash scripts/publish-android.sh "说明"`）。把 `android/latest.json` 改回上一版可以让还没升级的手机停在旧版：把上一个提交里的 `android/latest.json` 还原后 `bash scripts/deploy-site.sh`。已经升级的手机收不回。
4. **AI 修图被发没了**：从没有 `worker/` 的旧分支发布会这样，守卫现在会拦。真发生了就从 `origin/main` 重发。
