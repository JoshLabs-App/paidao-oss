// 用途：拍到苹果宿主：WKWebView 从本地（App 内置 + PackStore 热更）加载同一套网页，原生补上相册、中文语音、分享、常亮和相机权限。
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow? // SceneDelegate's, for the tests
}

/// iOS 27 stops an app built with its SDK at the start when it has no scenes (2026-12-23, on the iPhone 12).
/// The one scene is named in project.yml (UIApplicationSceneManifest).
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let w = UIWindow(windowScene: scene)
        w.rootViewController = WebShell()
        w.makeKeyAndVisible()
        window = w
        (UIApplication.shared.delegate as? AppDelegate)?.window = w
    }
}

final class WebShell: UIViewController, WKUIDelegate, WKNavigationDelegate {
    private static let bootStart: TimeInterval = 10, bootFinish: TimeInterval = 5
    private static let darkroom: UInt32 = 0x0d0d0c

    private let store = PackStore()
    private var web: WKWebView!
    private var bridge: Bridge!
    private var watchdog: Timer?
    private var poll: Timer?
    private var darkIcons = false

    override var preferredStatusBarStyle: UIStatusBarStyle { darkIcons ? .darkContent : .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        bridge = Bridge(store: store, shell: self)
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(PackScheme(store: store), forURLScheme: PackScheme.scheme)
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.applicationNameForUserAgent = "PaidaoIOS/\(Bundle.main.infoDictionary?["CFBundleShortVersionString"] ?? "")"
        c.userContentController.addUserScript(WKUserScript(source: Bridge.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        c.userContentController.add(bridge, name: Bridge.handler)
        web = WKWebView(frame: view.bounds, configuration: c)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.uiDelegate = self
        web.navigationDelegate = self
        web.allowsLinkPreview = false
        // the page goes under the status bar and keeps clear of it itself (env(safe-area-inset-…))
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.alwaysBounceVertical = false
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif
        view.addSubview(web)
        setBars(Self.darkroom, darkIcons: false)

        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(checkPack), name: UIApplication.didBecomeActiveNotification, object: nil)
        poll = Timer.scheduledTimer(withTimeInterval: 30 * 60, repeats: true) { [weak self] _ in self?.checkPack() }
        load()
        if ProcessInfo.processInfo.arguments.contains("-diagnose") { DispatchQueue.main.asyncAfter(deadline: .now() + 8) { self.diagnose() } }
    }

    /// Which lenses this phone really gives the page, for checking on a real phone (docs/IOS-RELEASE.md):
    /// xcrun devicectl device process launch --console --device <udid> app.joshlabs.paidao -diagnose
    private func diagnose() {
        setvbuf(stdout, nil, _IONBF, 0) // else nothing arrives at the computer before the app ends
        print("DIAG app", store.currentBundleId, Cameras.json())
        web.callAsyncJavaScript("""
          const t = document.getElementById('video')?.srcObject?.getVideoTracks()[0], d = await navigator.mediaDevices.enumerateDevices();
          const s = t?.getSettings() || {}, z = t?.getCapabilities().zoom;
          return JSON.stringify({ cameras: d.filter((x) => x.kind === 'videoinput').map((x) => x.label), using: t?.label, zoom: z && [z.min, z.max], now: s.zoom, size: [s.width, s.height, s.frameRate], buttons: [...document.querySelectorAll('#zooms button')].map((b) => b.textContent) });
        """, arguments: [:], in: nil, in: .page) { print("DIAG page", $0) }
    }

    private func load() { web.load(URLRequest(url: PackScheme.entry)) }

    func setBars(_ rgb: UInt32, darkIcons: Bool) {
        let c = UIColor(red: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
        view.backgroundColor = c
        web.backgroundColor = c
        web.scrollView.backgroundColor = c
        self.darkIcons = darkIcons
        setNeedsStatusBarAppearanceUpdate()
    }

    func phoneAnswered(_ access: String) { web.evaluateJavaScript("window.__paidaoPhone && window.__paidaoPhone('\(access)')") }

    func share(_ file: URL) {
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.maxY, width: 1, height: 1)
        sheet.completionWithItemsHandler = { [weak self] _, _, _, _ in
            // also called when one app's own window closes and the sheet is still up
            if self?.presentedViewController == nil { Bridge.discard(file) }
        }
        (presentedViewController ?? self).present(sheet, animated: true)
    }

    // MARK: - web layer updates

    /// A newer web bundle is staged: tell the page; it reloads when nothing is in progress.
    @objc private func checkPack() {
        store.maybeCheck { [weak self] r in
            if case .applied = r { self?.web.evaluateJavaScript("window.__paidaoPackReady && window.__paidaoPackReady()") }
        }
    }

    func pageIsHealthy() {
        watchdog?.invalidate()
        store.confirmBootHealthy()
    }

    private func armWatchdog(_ seconds: TimeInterval) {
        watchdog?.invalidate()
        guard store.hasPendingTrial else { return }
        store.markPendingBootStarted()
        watchdog = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            // put away while it was starting: that is not the bundle's fault
            if UIApplication.shared.applicationState != .active { self?.armWatchdog(seconds) } else { self?.goBack("boot_timeout") }
        }
    }

    private func goBack(_ reason: String) {
        watchdog?.invalidate()
        if store.quarantinePendingAndRollback(reason) { load() }
    }

    func webView(_ w: WKWebView, didStartProvisionalNavigation n: WKNavigation!) { armWatchdog(Self.bootStart) }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { armWatchdog(Self.bootFinish) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError error: Error) { goBack("main_frame_error") }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) {
        watchdog?.invalidate()
        // in the background iOS takes the memory back: no sign of a bad bundle
        if UIApplication.shared.applicationState == .active { store.quarantinePendingAndRollback("process_gone") }
        load()
    }

    func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, action.targetFrame?.isMainFrame != false else { return decisionHandler(.allow) }
        if url.scheme == PackScheme.scheme { return decisionHandler(.allow) }
        if url.scheme == "https" || url.scheme == "http" { UIApplication.shared.open(url) }
        decisionHandler(.cancel)
    }

    // MARK: - what the page asks for

    /// The app has the permission question of its own; the page needs no second one.
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.protocol == PackScheme.scheme && frame.isMainFrame ? .grant : .deny)
    }

    /// Only Bridge.script uses prompt().
    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt text: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard text.hasPrefix(Bridge.prefix), frame.isMainFrame, frame.securityOrigin.protocol == PackScheme.scheme else { return completionHandler(nil) }
        bridge.answer(String(text.dropFirst(Bridge.prefix.count)), completionHandler)
    }
}
