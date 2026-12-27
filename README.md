# Paidao 拍到

[English](#english) · [中文](#中文)

## English

A camera that coaches your pose: pick a reference pose and it watches your body on-device, gives one spoken cue at a time, and auto-shoots when you match — plus LUT / Lightroom-preset color, pro controls and an editor. Web core with thin Android/iOS shells; pose detection runs entirely on the phone.

### Run / build

```bash
npm test          # unit tests
npm run serve     # local preview (prints a LAN address for your phone)
npm run build     # build dist/
```

Camera access needs HTTPS (or localhost) in a phone browser. The optional AI
photo templates call the small Cloudflare Worker in `worker/`; deploy your own
(see `wrangler.jsonc`) or use the app fully offline without them.

Sample pose photos in `web/samples/` are AI-generated illustrations (not real people), labeled as such in the app. Only the four presets authored by this project ship in this snapshot; third-party community presets are excluded. Third-party data/licences: see `docs/LICENSES.md`.

### License & trademark

Code is open source under the [MIT License](LICENSE) © 2026 JoshLabs.
The names “Paidao 拍到” and “JoshLabs”, and the app icons / store artwork,
are trademarks / brand assets of JoshLabs and are **not** licensed under MIT —
forks must use their own name and artwork. Content/data you process with this
software remains its owners'.

## 中文

会教你摆姿势的相机：选一个参考姿势，手机在本机看你的身体，一次说一句怎么调，摆对了自动拍；还有 LUT / Lightroom 预设调色、专业参数与修图页。网页核心 + Android/iOS 薄外壳，姿态识别全部在手机上跑。

### 运行 / 构建

```bash
npm test          # 单元测试
npm run serve     # 本机预览（会打印手机能打开的局域网地址）
npm run build     # 生成 dist/
```

手机浏览器用相机需要 HTTPS（或 localhost）。可选的 AI 修图模板会调用
`worker/` 里的小型 Cloudflare Worker；请部署你自己的（见 `wrangler.jsonc`），
或完全离线使用其余功能。

`web/samples/` 里的示意照片是 AI 生成图（非真人），界面上有标注。本快照只带本项目自己做的 4 个预设，第三方社区预设不随开源仓分发。第三方数据与授权见 `docs/LICENSES.md`。

### 许可证与商标

代码以 [MIT 许可证](LICENSE) 开源 © 2026 JoshLabs。
“Paidao 拍到”与“JoshLabs”名称、应用图标与商店素材是 JoshLabs 的商标/品牌资产，
**不在** MIT 授权范围内——fork 请使用自己的名称与素材。
你用本软件处理的内容/数据版权仍归其权利人。

---

See also: [SECURITY.md](SECURITY.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

---

## Project notes / 项目说明（原文）

# 拍到 Paidao

一打开就是普通相机，直接拍。可以选画面比例（1:1、3:4、9:16、全屏，默认 1:1）和滤镜（8 种黑白：标准、高反差、柔和、胶片颗粒、红滤镜、哑光、棕调、冷调，还有彩色几种），取景时就能看到效果。上次的选择都会记住：比例、滤镜（拍完换的也算）、前后摄像头、语音、自动快门、姿势分类。想按参考姿势拍时，点右下角「参考」选一个姿势：手机实时看你的身体，一次说一句怎么调，摆对了自动拍，拍完按模板配好的调色出片；点左上角 ✕ 回到普通拍照。
参考模式也能教拿手机的人怎么拍，支持双人姿势。

相机功能：
- **LUT 和 Lightroom 预设**：滤镜条最后点「导入」，选 `.cube`、`.3dl`、HaldCLUT 图片、Lightroom 配置文件和预设（`.xmp`、`.lrtemplate`、`.dng`），或装着它们的 `.zip`。取景、照片、视频、修图页是同一套颜色，强度 0–200 可调。调好的样子也能存成 LUT，导出 `.cube` 或 Lightroom 文件。
- **边拍边调**：点「调色」，曝光度、对比度、高光、阴影、色阶、曲线、白平衡（带吸管）、混色、颜色分级、去朦胧、晕影、颗粒都能在取景时调；照片存的是原图加数字，以后还能接着改。
- **专业**：手动曝光、快门速度、感光度、白平衡、对焦距离（看手机的摄像头给不给）。
- **拍摄方式**：定时、间隔拍摄、按住快门连拍、闪光灯和自拍补光、横拍自动转正、全分辨率（要新版 App 或安卓 Chrome，默认关）。
- **取景辅助**：四种构图线、水平仪、直方图、过曝提示、对焦提示。
- **视频设置**：720p / 1080p，24 / 30 / 60 帧，三档画质，录不录声音。
- **批量**：相册里选多张，一次套滤镜或 LUT、粘贴设置、存到手机、删除；套之前先看效果，中途能停，整批能撤销。
- **自动保存**：拍到的照片和视频立刻存进应用内相册，可选同时自动下载到手机。
- **视频**：照片/视频两种模式，视频里带滤镜和声音。
- **拍什么**：「模块 → 姿势参考」里除了姿势还有拍摄模板，点一下直接进相机拍。首批 10 个题材（美食、风光、旅行、亲子、展厅、家居、房子、产品、人物采访、婚礼），每个都有照片模板和一条短片分镜单，一镜一镜带着拍，到秒数自动停，拍过的打勾；拍房子、展厅、家居会提醒把手机端平。另有 13 个经典运镜（推近、拉远、横摇、环绕等），每个一镜，点了就练。全部离线。
- **一键场景**：快门上方点「星空」「延时」「流动」直接进入，曝光、对焦、时长都配好：星空、银河、星轨、星空延时；云、日出日落、车流、慢变化；流水、海浪、雾海、流云、车灯。每种都有「指引」。
- **远近镜头**：按焦段切换（如 13 / 23 / 35 / 50 / 70 / 230mm，App 里用的是手机真正的镜头），双指捏合变焦，⟲ 切前后摄像头。
- **滤镜置前**：拍之前就选滤镜，取景器实时看到效果；长按一个滤镜就置前到第一个，依次长按来排序。
- **修图（对齐 Lightroom）**：点开拍好的照片（或在相册页用「添加照片」从手机里选的照片）就是修图页，底部是预设和 LUT、裁剪、编辑、蒙版（画笔、渐变、按颜色或亮度选，只改照片的一部分）、移除（点一下修掉杂物），滑块名称和操作方式照 Lightroom 手机版；修改不动原片，可以撤销、复位、复制粘贴、存版本。详见 docs/DESIGN.md「修图页」。

- **core/**：纯 JavaScript，零依赖。骨架特征、打分、提示、取景、双人、自动快门、调色、镜头和变焦、30 个姿势模板和示意图、13 个拍摄题材、13 个经典运镜和分镜状态机。网页版和以后的 iOS/Android 外壳共用。
- **web/**：手机网页原型。识别用 MediaPipe Pose/Face Landmarker，全部在手机上跑，画面不上传；只有 AI 修图会把用户点了模板的那一张传到自家接口（`worker/`）。
- **test/**：单元测试（`npm test`）。**scripts/acceptance.mjs**：验收（`npm run accept`），报告在 docs/ACCEPTANCE.md。

```
npm test            # 单元测试
npm run accept      # 验收报告
npm run serve       # 本机预览，改了文件页面自动刷新；会打印手机能打开的局域网地址
npm run build       # 生成 dist/
```

线上地址：https://pd.joshlabs.app

**苹果 App（ios/）**：和安卓一样是薄外壳，装同一套网页，自己热更新。见 `docs/IOS-RELEASE.md`。

**安卓 App（android/）**：做法和 OpenBizBooks 等其它 JoshLabs App 一样。Kotlin 薄外壳（Android 10+，约 1.7MB），网页层打包在 APK 里，所以打开就是本地秒开，没网也能拍。原生补上网页做不好的事：照片视频直接存进手机相册（DCIM/拍到）、系统中文语音、相机和麦克风权限、屏幕常亮、系统分享、返回键。

- **日常更新（99%）只发网站**：`bash scripts/deploy-site.sh`（这里的云端环境用 `--inline`）。App 里的 PackStore 读 `pd.joshlabs.app/pack-manifest.json`，只下载变了的文件，下次回到 App 时换上，不弹窗、不用装 APK。新版本启动失败时自动隔离并退回上一版。
- **只有改了 android/ 原生层才发 APK**：`bash scripts/publish-android.sh "说明"`。它先编译签名，再把 APK 传到 GitHub Releases（JoshLabs-App/paidao-releases），最后写 `android/latest.json` 并发布网站。App 在后台下载、核对 SHA‑256，等你离开 App 时安装；Android 12+ 从第一次自更新起完全静默。`https://pd.joshlabs.app/paidao.apk` 总是指向最新的 APK。
- 版本号 = 100 + 提交数。`bash scripts/build-android.sh` 只编译（需要 Android SDK，默认 `~/Library/Android/sdk`）。有 `sideload`（自更新）和 `play`（商店，不自更新）两种渠道。
- **签名密钥**放在 `~/signing.keystore`（密码只放在本机，不要提交进仓库）。要永久保存：换了密钥，已装的 App 就再也装不上更新。

**也可以不装 APK**：用 Chrome 打开 https 网址 → ⋮ →「安装应用」，作为网页 App 使用，同样会自动更新。

**在手机上试**：电脑和手机连同一个 Wi‑Fi，`npm run serve`（换端口：`PORT=32907 npm run serve`），手机打开打印出来的 `http://192.168.x.x:端口`。
改了代码、或 `git pull` 拉到新版本后，手机上打开的页面会自己刷新（录像中会等录完）。

但手机浏览器只允许 **https** 网址（或 localhost）用相机，所以用局域网 http 地址能看界面、不能开相机。要在手机上拍：
- 用 mkcert 给局域网地址做一张本机信任的证书：
  `mkcert -install && mkcert 192.168.1.9 localhost`，
  然后 `CERT=192.168.1.9+1.pem KEY=192.168.1.9+1-key.pem PORT=32907 npm run serve -- --https`，手机打开 `https://192.168.1.9:32907`（手机也要信任 mkcert 的根证书，见 mkcert 说明）；
- 或者用发布后的 https 正式地址。正式地址每次发布都会带新的版本号，打开着的 App 回到前台时发现新版本会自己刷新（拍摄中不会）。

推到 main 后 GitHub Actions 跑测试和验收，并在设置了 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID` 后发布到 Cloudflare（Worker 名 `paidao`）。

设计见 docs/DESIGN.md，数据和第三方授权见 docs/LICENSES.md。
