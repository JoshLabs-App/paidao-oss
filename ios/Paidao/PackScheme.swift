// 用途：把本地网页包以 paidao://app/ 提供给 WKWebView（固定来源，应用相册和设置存在这个来源下，不能改）。
import WebKit

final class PackScheme: NSObject, WKURLSchemeHandler {
    static let scheme = "paidao"
    /// The page's origin. The album (IndexedDB) and the settings belong to it: never change it.
    /// worker/api.js lets this origin use AI 修图.
    static let entry = URL(string: "paidao://app/index.html")!

    private static let mime = [
        "html": "text/html", "js": "text/javascript", "mjs": "text/javascript", "css": "text/css",
        "json": "application/json", "webmanifest": "application/manifest+json", "wasm": "application/wasm",
        "svg": "image/svg+xml", "png": "image/png", "webp": "image/webp", "jpg": "image/jpeg", "jpeg": "image/jpeg",
    ]
    private static let text: Set = ["html", "js", "mjs", "css", "json", "webmanifest", "svg"]

    private let store: PackStore
    private let reader = DispatchQueue(label: "app.joshlabs.paidao.read", qos: .userInitiated, attributes: .concurrent)
    private var open = Set<ObjectIdentifier>() // main thread only

    init(store: PackStore) { self.store = store }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let id = ObjectIdentifier(task), url = task.request.url!
        open.insert(id)
        if url.path == PhoneLibrary.path { return picture(url, task, id) }
        reader.async { [store] in
            let data = store.file(url.path)
            DispatchQueue.main.async {
                guard self.open.remove(id) != nil else { return } // stopped meanwhile: answering would crash
                let ext = url.pathExtension.lowercased()
                var type = data == nil ? "text/plain" : Self.mime[ext] ?? "application/octet-stream"
                if data == nil || Self.text.contains(ext) { type += "; charset=utf-8" }
                let body = data ?? Data()
                task.didReceive(HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: [
                    "Content-Type": type, "Content-Length": String(body.count), "Cache-Control": "no-store",
                ])!)
                task.didReceive(body)
                task.didFinish()
            }
        }
    }

    /// A photo of the phone's own library (手机相册).
    private func picture(_ url: URL, _ task: WKURLSchemeTask, _ id: ObjectIdentifier) {
        PhoneLibrary.shared.picture(url) { p in
            guard self.open.remove(id) != nil else { return }
            let body = p?.data ?? Data()
            task.didReceive(HTTPURLResponse(url: url, statusCode: p == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: [
                "Content-Type": p?.type ?? "text/plain", "Content-Length": String(body.count), "X-Name": p?.name ?? "", "Cache-Control": "no-store",
            ])!)
            task.didReceive(body)
            task.didFinish()
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { open.remove(ObjectIdentifier(task)) }
}
