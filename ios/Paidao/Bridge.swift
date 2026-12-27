// 用途：window.PaidaoNative 的苹果实现，方法名和返回值与安卓 MainActivity.Bridge 一致，网页内核不分平台。
import AVFoundation
import Photos
import UIKit
import WebKit

/// The page calls window.PaidaoNative the same way in both apps (web/native.js), and some calls
/// must answer at once. WebKit has no such calls of its own, but prompt() waits for the app: the
/// ones with an answer go through it (WebShell passes them to `answer`), the others are messages.
final class Bridge: NSObject, WKScriptMessageHandler {
    static let prefix = "paidao-native:"
    static let handler = "paidaoNative"

    /// Runs in the page before any of its own code.
    static var script: String {
        """
        (() => {
          const ask = (f, ...a) => prompt('\(prefix)' + JSON.stringify({ f, a })) || '';
          const tell = (f) => (...a) => { webkit.messageHandlers.\(handler).postMessage({ f, a }); };
          const yes = (f) => (...a) => ask(f, ...a) === '1';
          window.PaidaoNative = Object.freeze({
            info: () => ask('info'), cameras: () => ask('cameras') || '[]',
            saveBegin: (n, m) => ask('saveBegin', n, m), saveChunk: yes('saveChunk'), saveEnd: (id) => ask('saveEnd', id), saveAbort: tell('saveAbort'),
            shareEnd: yes('shareEnd'),
            galleryTrash: (u, on) => ask('galleryTrash', u, on), galleryFind: () => '',
            phoneAccess: () => ask('phoneAccess'), phoneAsk: tell('phoneAsk'), phoneSettings: tell('phoneSettings'),
            phoneAlbums: () => ask('phoneAlbums') || '[]', phoneList: (album, from, count) => ask('phoneList', album, from, count) || '[]',
            ttsReady: () => \(voice != nil), speak: tell('speak'), stopSpeaking: tell('stopSpeaking'),
            keepScreenOn: tell('keepScreenOn'), setBars: tell('setBars'), vibrate: tell('vibrate'), bootHealthy: tell('bootHealthy'),
            setBusy() {}, // Android holds back installing itself; here the App Store does that
          });
        })();
        """
    }

    private static let voice = AVSpeechSynthesisVoice(language: "zh-CN")
    private let store: PackStore
    private weak var shell: WebShell?
    private let speaker = AVSpeechSynthesizer()
    private var files: [String: (handle: FileHandle, url: URL)] = [:]
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent("out", isDirectory: true)

    init(store: PackStore, shell: WebShell) {
        self.store = store
        self.shell = shell
        super.init()
        try? FileManager.default.removeItem(at: folder) // left over from last time
    }

    // MARK: - calls with an answer

    func answer(_ text: String, _ done: @escaping (String) -> Void) {
        guard let call = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [String: Any], let f = call["f"] as? String else { return done("") }
        let a = call["a"] as? [Any] ?? []
        let s = { (i: Int) in i < a.count ? a[i] as? String ?? "" : "" }
        switch f {
        case "info": done(info())
        case "cameras": done(Cameras.json())
        case "saveBegin": done(begin(name: s(0)))
        case "saveChunk": done(write(s(0), s(1)) ? "1" : "")
        case "saveEnd":
            guard let url = finish(s(0)) else { return done("") }
            addToPhotos(url, done)
        case "shareEnd":
            guard let url = finish(s(0)), let shell else { return done("") }
            shell.share(url)
            done("1")
        case "galleryTrash": trash(s(0), a.count > 1 && a[1] as? Bool == true, done)
        case "phoneAccess": done(PhoneLibrary.access)
        case "phoneAlbums": PhoneLibrary.shared.albums(done)
        case "phoneList": done(PhoneLibrary.shared.list(s(0), a.count > 1 ? a[1] as? Int ?? 0 : 0, a.count > 2 ? a[2] as? Int ?? 0 : 0))
        default: done("")
        }
    }

    private func info() -> String {
        let i = Bundle.main.infoDictionary ?? [:]
        let out: [String: Any] = [
            "platform": "ios", "versionName": i["CFBundleShortVersionString"] ?? "", "versionCode": Int(i["CFBundleVersion"] as? String ?? "") ?? 0,
            "sdk": UIDevice.current.systemVersion, "bundleId": store.currentBundleId,
        ]
        return (try? JSONSerialization.data(withJSONObject: out)).map { String(decoding: $0, as: UTF8.self) } ?? "{}"
    }

    // MARK: - files, handed over in pieces

    private func begin(name: String) -> String {
        let id = UUID().uuidString, dir = folder.appendingPathComponent(id, isDirectory: true)
        let safe = name.replacingOccurrences(of: "/", with: "_")
        let url = dir.appendingPathComponent(safe.isEmpty || safe.hasPrefix(".") ? "paidao" + safe : safe)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try Data().write(to: url)
            files[id] = (try FileHandle(forWritingTo: url), url)
            return id
        } catch { return "" }
    }

    private func write(_ id: String, _ base64: String) -> Bool {
        guard let f = files[id], let d = Data(base64Encoded: base64) else { return false }
        return (try? f.handle.write(contentsOf: d)) != nil
    }

    private func finish(_ id: String) -> URL? {
        guard let f = files.removeValue(forKey: id), (try? f.handle.close()) != nil else { return nil }
        return f.url
    }

    static func discard(_ url: URL) { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }

    // MARK: - the phone's photo library

    /// Asks only for permission to add. Answers "ph://<id>", or "" when it was not saved.
    private func addToPhotos(_ url: URL, _ done: @escaping (String) -> Void) {
        let end = { (r: String) in DispatchQueue.main.async { Self.discard(url); done(r) } }
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else { return end("") }
            var id: String?
            PHPhotoLibrary.shared().performChanges {
                let video = ["mp4", "mov", "m4v"].contains(url.pathExtension.lowercased())
                let how = PHAssetResourceCreationOptions()
                how.originalFilename = url.lastPathComponent
                let r = PHAssetCreationRequest.forAsset()
                r.addResource(with: video ? .video : .photo, fileURL: url, options: how)
                id = r.placeholderForCreatedAsset?.localIdentifier
            } completionHandler: { ok, error in
                if !ok { NSLog("PaidaoGallery: save failed: %@", "\(String(describing: error))") }
                end(ok ? "ph://" + (id ?? "") : "")
            }
        }
    }

    /// Into 最近删除. iOS asks the owner itself, every time, and lets no app take a photo back out:
    /// so this answers "deleted" (the page then puts a new copy in when it is undone).
    private func trash(_ uri: String, _ on: Bool, _ done: @escaping (String) -> Void) {
        guard on, uri.hasPrefix("ph://"), uri.count > 5 else { return done("") }
        let end = { (r: String) in DispatchQueue.main.async { done(r) } }
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
            guard status == .authorized || status == .limited else { return end("") }
            let found = PHAsset.fetchAssets(withLocalIdentifiers: [String(uri.dropFirst(5))], options: nil)
            // with 有限访问 a photo may be there without this app being allowed to see it
            guard found.count > 0 else { return end(status == .authorized ? "gone" : "") }
            PHPhotoLibrary.shared().performChanges { PHAssetChangeRequest.deleteAssets(found) } completionHandler: { ok, _ in end(ok ? "deleted" : "") }
        }
    }

    // MARK: - messages

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.protocol == PackScheme.scheme,
              let call = message.body as? [String: Any], let f = call["f"] as? String else { return }
        let first = (call["a"] as? [Any])?.first
        switch f {
        case "bootHealthy": shell?.pageIsHealthy()
        case "keepScreenOn": UIApplication.shared.isIdleTimerDisabled = first as? Bool == true
        case "setBars":
            if let hex = first as? String, let rgb = UInt32(hex.dropFirst(), radix: 16) { shell?.setBars(rgb, darkIcons: (call["a"] as? [Any])?.last as? Bool == true) }
        case "vibrate": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        case "speak": speak(first as? String ?? "")
        case "stopSpeaking": speaker.stopSpeaking(at: .immediate)
        case "phoneAsk": PhoneLibrary.ask { [weak self] in self?.shell?.phoneAnswered($0) }
        case "phoneSettings": if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        case "saveAbort": if let id = first as? String, let url = finish(id) { Self.discard(url) }
        default: break
        }
    }

    private func speak(_ text: String) {
        speaker.stopSpeaking(at: .immediate)
        // Heard with the side switch on silent too, like every spoken guide; other music goes on.
        // While the page records, WebKit owns the session: leave it alone.
        let session = AVAudioSession.sharedInstance()
        if session.category != .playAndRecord, session.category != .playback { try? session.setCategory(.playback, options: [.mixWithOthers, .duckOthers]) }
        let u = AVSpeechUtterance(string: text)
        u.voice = Self.voice
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 1.08
        speaker.speak(u)
    }
}
