// 用途：网页层离线托管与静默热更（App 内置一份，本地秒开；按 SHA-256 只下载变了的文件；pending→active 两阶段启用，启动失败自动隔离回退）。
// Same rules as the Android app's PackStore.kt: change them together.
import CryptoKit
import Foundation

/// Serves the web app out of, in order: a pending bundle on trial, the active bundle, or the copy
/// inside the app (Paidao.app/web).
///
/// Updates: pd.joshlabs.app/pack-manifest.json (scripts/build.mjs) lists every file with its
/// sha256. A newer bundleId is staged file by file (unchanged files are copied from what the phone
/// already has), then becomes "pending": the next page load uses it, and once the page reports
/// bootHealthy it is promoted to "active". A pending bundle that does not boot (the watchdog in
/// WebShell, or two failed launches) is quarantined and the previous one comes back.
final class PackStore {
    static let supportedHostProtocol = 1
    static let prodBase = URL(string: "https://pd.joshlabs.app/")!
    static let entry = "index.html"
    private static let manifestName = "pack-manifest.json"
    private static let checkEvery: TimeInterval = 15 * 60
    private static let maxQuarantined = 32
    private static let maxBootAttempts = 2

    struct Manifest: Decodable {
        struct File: Decodable { let path: String; let sha256: String; let size: Int }
        let schemaVersion: Int
        let hostProtocol: Int?
        let bundleId: String
        let builtAt: Int64?
        let files: [File]
    }

    struct Record: Codable {
        var bundleId: String
        var builtAt: Int64
        var installedOnBuiltinId: String
        var bootAttempts = 0
    }

    enum Outcome: Equatable { case latest, applied(String), hostUpgradeNeeded, quarantined, failed(String) }
    struct Failure: Error, CustomStringConvertible { let description: String }

    private let lock = NSLock()
    private let worker = DispatchQueue(label: "app.joshlabs.paidao.pack", qos: .utility)
    private let builtin: URL
    private let root: URL
    private let bundles: URL
    private let fetch: (URL) throws -> Data
    private let base: URL

    private var builtinId = "builtin"
    private var builtinBuiltAt: Int64 = 0
    private var active: Record?
    private var pending: Record?
    private var quarantined: [String] = []
    private var lastCheck = Date.distantPast

    private var activeFile: URL { root.appendingPathComponent("active.json") }
    private var pendingFile: URL { root.appendingPathComponent("pending.json") }
    private var quarantineFile: URL { root.appendingPathComponent("quarantine_bundles.json") }

    init(
        builtin: URL = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true),
        root: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("pack_store", isDirectory: true),
        base: URL = PackStore.prodBase,
        fetch: @escaping (URL) throws -> Data = PackStore.download
    ) {
        self.builtin = builtin
        self.root = root
        self.base = base
        self.fetch = fetch
        bundles = root.appendingPathComponent("bundles", isDirectory: true)
        try? FileManager.default.createDirectory(at: bundles, withIntermediateDirectories: true)
        var dir = root, noBackup = URLResourceValues() // it can all be downloaded again
        noBackup.isExcludedFromBackup = true
        try? dir.setResourceValues(noBackup)
        bootstrap()
    }

    var currentBundleId: String { lock.withLock { (pending ?? active)?.bundleId ?? builtinId } }
    var hasPendingTrial: Bool { lock.withLock { pending != nil } }

    private func bootstrap() {
        if let d = try? Data(contentsOf: builtin.appendingPathComponent(Self.manifestName)), let m = try? JSONDecoder().decode(Manifest.self, from: d) {
            builtinId = m.bundleId
            builtinBuiltAt = m.builtAt ?? 0
        }
        quarantined = ((try? JSONDecoder().decode([String].self, from: Data(contentsOf: quarantineFile))) ?? []).filter { Self.validId($0) && $0 != builtinId }

        // A newer app carries a newer built-in copy: drop downloaded bundles that are not newer.
        func outdated(_ r: Record) -> Bool { r.bundleId == builtinId || (r.installedOnBuiltinId != builtinId && builtinBuiltAt >= r.builtAt) }
        if let r = read(activeFile) {
            if outdated(r) { remove(activeFile); remove(pendingFile); prune(); return }
            if usable(r.bundleId), !quarantined.contains(r.bundleId) { active = r } else { remove(activeFile) }
        }
        if var r = read(pendingFile) {
            if outdated(r) {
                remove(pendingFile)
            } else if quarantined.contains(r.bundleId) || r.bootAttempts >= Self.maxBootAttempts {
                quarantine(r.bundleId)
                remove(pendingFile)
            } else if usable(r.bundleId) {
                r.bootAttempts += 1
                write(r, pendingFile)
                pending = r
            } else {
                remove(pendingFile)
            }
        }
        prune()
    }

    // MARK: - reading

    /// The file at this path in the newest usable copy, or nil (the page then gets a 404: e.g.
    /// vendor/ is not in the bundle and the page loads MediaPipe from its CDN).
    func file(_ path: String) -> Data? {
        var rel = path
        while rel.hasPrefix("/") { rel.removeFirst() }
        if rel.isEmpty { rel = Self.entry }
        guard Self.safePath(rel) else { return nil }
        let roots = lock.withLock { [pending, active].compactMap { $0.map { dir($0.bundleId) } } } + [builtin]
        for r in roots { if let d = try? Data(contentsOf: r.appendingPathComponent(rel)) { return d } }
        return nil
    }

    // MARK: - trial, promotion, going back

    /// A page load with a pending bundle begins (counts as one try, also when the app dies in it).
    func markPendingBootStarted() {
        lock.withLock {
            guard var r = pending, r.bootAttempts == 0 else { return }
            r.bootAttempts = 1
            pending = r
            write(r, pendingFile)
        }
    }

    /// The page started fine: the pending bundle (if any) becomes the one to keep.
    func confirmBootHealthy(_ reported: String = "") {
        lock.withLock {
            guard var r = pending, reported.isEmpty || reported == r.bundleId else { return }
            r.bootAttempts = 0
            write(r, activeFile)
            remove(pendingFile)
            active = r
            pending = nil
            prune()
        }
    }

    /// Returns false when nothing was on trial.
    @discardableResult
    func quarantinePendingAndRollback(_ reason: String) -> Bool {
        lock.withLock {
            guard let r = pending else { return false }
            quarantine(r.bundleId)
            remove(pendingFile)
            pending = nil
            prune()
            NSLog("PaidaoPack: rolled back %@ (%@)", r.bundleId, reason)
            return true
        }
    }

    // MARK: - updating

    /// At most every 15 minutes, in the background; `done` runs on the main thread.
    func maybeCheck(_ done: @escaping (Outcome) -> Void) {
        worker.async { [self] in
            guard Date().timeIntervalSince(lastCheck) >= Self.checkEvery else { return }
            let r = update()
            DispatchQueue.main.async { done(r) }
        }
    }

    /// One check, on the calling thread.
    func update() -> Outcome {
        do { return try updateOrThrow() } catch {
            NSLog("PaidaoPack: update failed: %@", "\(error)")
            return .failed("\(error)")
        }
    }

    private func updateOrThrow() throws -> Outcome {
        let raw = try fetch(url(Self.manifestName, "t=\(Int(Date().timeIntervalSince1970 * 1000))"))
        let m = try JSONDecoder().decode(Manifest.self, from: raw)
        lastCheck = Date()
        guard m.schemaVersion == 1, Self.validId(m.bundleId), !m.files.isEmpty else { throw Failure(description: "热更清单格式无效") }
        if (m.hostProtocol ?? 1) > Self.supportedHostProtocol { return .hostUpgradeNeeded }

        let (current, hot, blocked) = lock.withLock { ((pending ?? active)?.bundleId ?? builtinId, [pending, active].compactMap { $0.map { dir($0.bundleId) } }, quarantined) }
        if blocked.contains(m.bundleId) { return .quarantined }
        let builtAt = m.builtAt ?? 0
        if m.bundleId == current || (hot.isEmpty && builtAt > 0 && builtAt < builtinBuiltAt) { return .latest }
        if m.bundleId == builtinId { // the site went back to what the app carries
            lock.withLock {
                remove(pendingFile); remove(activeFile)
                pending = nil; active = nil
                prune()
            }
            return .applied(builtinId)
        }

        let fm = FileManager.default
        let staging = root.appendingPathComponent("staging-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: staging, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: staging) }
        for f in m.files {
            guard Self.safePath(f.path), f.size >= 0 else { throw Failure(description: "非法文件路径: \(f.path)") }
            let want = f.sha256.lowercased()
            func good(_ d: Data) -> Bool { d.count == f.size && Self.sha256(d) == want }
            var data = (hot + [builtin]).lazy.compactMap { try? Data(contentsOf: $0.appendingPathComponent(f.path)) }.first(where: good)
            if data == nil {
                let d = try fetch(url(f.path, "v=\(want.prefix(8))"))
                guard good(d) else { throw Failure(description: "文件校验不一致: \(f.path)") }
                data = d
            }
            let to = staging.appendingPathComponent(f.path)
            try fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data!.write(to: to)
        }
        guard fm.fileExists(atPath: staging.appendingPathComponent(Self.entry).path) else { throw Failure(description: "入口文件缺失") }
        try raw.write(to: staging.appendingPathComponent(Self.manifestName))

        // Two phases: only pending.json now; active.json (last known good) stays until bootHealthy.
        return try lock.withLock {
            let target = dir(m.bundleId)
            try? fm.removeItem(at: target)
            try fm.moveItem(at: staging, to: target)
            let r = Record(bundleId: m.bundleId, builtAt: m.builtAt ?? Int64(Date().timeIntervalSince1970 * 1000), installedOnBuiltinId: builtinId)
            write(r, pendingFile)
            pending = r
            prune()
            return .applied(m.bundleId)
        }
    }

    private func url(_ path: String, _ query: String) -> URL {
        var c = URLComponents(url: base.appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        c.query = query
        return c.url!
    }

    /// Two tries, no cache; redirects (Workers static assets send /x.html to /x) are followed.
    static func download(_ url: URL) throws -> Data {
        var last: Error = Failure(description: "network")
        for attempt in 1...2 {
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 35)
            req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
            let wait = DispatchSemaphore(value: 0)
            var result: Result<Data, Error> = .failure(last)
            URLSession.shared.dataTask(with: req) { data, res, err in
                let code = (res as? HTTPURLResponse)?.statusCode ?? 0
                if let data, (200..<300).contains(code) { result = .success(data) } else { result = .failure(err ?? Failure(description: "HTTP \(code)")) }
                wait.signal()
            }.resume()
            wait.wait()
            switch result {
            case .success(let d): return d
            case .failure(let e): last = e
            }
            if attempt < 2 { Thread.sleep(forTimeInterval: 0.8) }
        }
        throw last
    }

    // MARK: - files

    private func dir(_ id: String) -> URL { bundles.appendingPathComponent(id, isDirectory: true) }
    private func usable(_ id: String) -> Bool { FileManager.default.fileExists(atPath: dir(id).appendingPathComponent(Self.entry).path) }
    private func remove(_ url: URL) { try? FileManager.default.removeItem(at: url) }
    private func read(_ url: URL) -> Record? {
        guard let d = try? Data(contentsOf: url), let r = try? JSONDecoder().decode(Record.self, from: d), Self.validId(r.bundleId) else { return nil }
        return r
    }
    private func write(_ r: Record, _ url: URL) { try? JSONEncoder().encode(r).write(to: url, options: .atomic) }

    private func quarantine(_ id: String) {
        guard Self.validId(id), id != builtinId else { return }
        quarantined = (quarantined.filter { $0 != id } + [id]).suffix(Self.maxQuarantined)
        try? JSONEncoder().encode(quarantined).write(to: quarantineFile, options: .atomic)
    }

    /// Only the bundles in use stay on the phone.
    private func prune() {
        let keep = [pending, active].compactMap { $0?.bundleId }
        for d in (try? FileManager.default.contentsOfDirectory(at: bundles, includingPropertiesForKeys: nil)) ?? [] where !keep.contains(d.lastPathComponent) { remove(d) }
    }

    static func validId(_ s: String) -> Bool { (4...64).contains(s.count) && s.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") } }
    static func safePath(_ p: String) -> Bool {
        !p.isEmpty && !p.contains("\\") && !p.contains("\0") && p.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { !$0.isEmpty && $0 != "." && $0 != ".." }
    }
    static func sha256(_ d: Data) -> String { SHA256.hash(data: d).map { String(format: "%02x", $0) }.joined() }
}
