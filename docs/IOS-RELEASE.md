# 苹果 App（ios/）

和安卓同一个做法：薄外壳 + 同一套网页内核。改 `web/`、`core/` 只发网站，两边 App 都自己热更新；只有改了 `ios/` 才要重新装。

## 结构

| 文件 | 做什么 |
|---|---|
| `project.yml` | 工程的唯一来源，`xcodegen` 生成 `Paidao.xcodeproj`（不进库） |
| `Paidao/WebShell.swift` | 装网页、启动看门狗、相机权限、状态栏颜色、分享面板 |
| `Paidao/PackStore.swift` | 热更新，规则和安卓 `PackStore.kt` 逐条一致，要改一起改 |
| `Paidao/PackScheme.swift` | 网页地址 `paidao://app/`。应用相册和设置都存在这个地址名下，**不能改** |
| `Paidao/Bridge.swift` | `window.PaidaoNative`，方法名和返回值跟安卓一样；要当场回答的走 `prompt()` |
| `Paidao/Cameras.swift` | 报真实镜头的焦距 |
| `Tests/` | 热更新规则、真网页和外壳的联调 |

## 命令

```bash
bash scripts/build-ios.sh sim            # 模拟器版
bash scripts/build-ios.sh test <模拟器>   # 13 项测试；先 simctl privacy <模拟器> grant photos-add app.joshlabs.paidao，不然存相册两项会跳过
bash scripts/build-ios.sh device         # 正式包，装到 home 手机
```

真机上核对镜头（手机要解锁）：

```bash
xcrun devicectl device process launch --console --device 00008101-001641020C98001E app.joshlabs.paidao -diagnose
```

8 秒后输出这台手机有哪些镜头、网页正在用哪颗、能变焦到多少。

## 和安卓不一样的地方（苹果系统的规定）

- 删照片时，系统每次都会自己再问一遍；第一次还会问要不要「允许完全访问」。选「仅添加」也能用，只是相册里那份删不掉，App 会说明。
- 撤销删除是重新存一份进相册，旧的那份留在「最近删除」里 30 天。
- 外壳自己不能静默更新：现在靠电脑装，以后走 TestFlight 或 App Store。
- 镜头：安卓由外壳开相机；苹果让网页直接开「多镜头合一」的那颗相机，变焦时系统自己换镜头（iOS 17 起；iOS 16 退回单颗主摄）。
