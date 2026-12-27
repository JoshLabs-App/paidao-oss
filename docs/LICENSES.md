# 数据和第三方授权

| 内容 | 来源 | 授权 | 用法 |
|---|---|---|---|
| 30 个姿势模板、提示文字、示意图 | 本项目自己写 | 本项目所有 | 打包在 app 里 |
| 30 张示意照片（web/samples/） | Cloudflare Workers AI 生成（FLUX.2 klein 9B），提示词在 scripts/sample-prompts.mjs | 生成图，不是真人照片 | 打包在 app 里，界面上标“AI 生成的示意照片” |
| MediaPipe Tasks Vision 0.10.14 | Google，npm `@mediapipe/tasks-vision` | Apache-2.0 | 网页里跑姿态和人脸识别，发布时打包 |
| pose_landmarker_lite / face_landmarker / gesture_recognizer 模型 | Google MediaPipe | Apache-2.0 | 同上 |
| 4 个 Lightroom 预设（web/presets/ 的 josh、josh-1、blue、blue-dot） | JOSHUA 自己在 Lightroom 里做的 | 本项目所有 | 打包在 app 里，作为内置滤镜 |
| Lightroom 配置文件里颜色表的存法（`core/xmp.js`） | Adobe DNG SDK 公开的源码 `dng_big_table.cpp`、DNG 规范 | 只照着格式自己写，没有用 Adobe 的代码 | 读写 `.xmp` 里的 `RGBTable`、`LookTable` |
| `.cube`、`.3dl`、HaldCLUT 的格式（`core/lut.js`） | 公开的文本 / 图片格式（Adobe 和 IRIDAS 的 `.cube`、Autodesk 的 `.3dl`、HaldCLUT） | 只照着格式自己写，没有用别人的代码 | 读 LUT，写 `.cube` |
| 用户自己导入的预设和 LUT | 用户 | 归用户和原作者 | 只存在用户手机上，不随 App 分发，不上传 |
| COCO 2017 person keypoints 标注 | cocodataset.org | CC BY 4.0 | 只在 CI 里做检查，只用关节坐标，不用也不分发照片，不打包进 app |

COCO 署名：Lin et al., “Microsoft COCO: Common Objects in Context”, ECCV 2014. 标注 © COCO Consortium，CC BY 4.0。

> 开源快照只带本项目自己做的 4 个预设；其余社区预设未取得作者授权，不随开源仓分发。
