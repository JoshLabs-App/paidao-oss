import XCTest
@testable import Paidao

/// The update rules, with a pretend website and a pretend built-in copy.
final class PackStoreTests: XCTestCase {
    private var tmp: URL!
    private var site: [String: Data] = [:]
    private var asked: [String] = []

    override func setUpWithError() throws {
        tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try builtin("builtin1", 100, ["index.html": "old", "core/a.js": "same"])
    }
    override func tearDown() { try? FileManager.default.removeItem(at: tmp) }

    private func manifest(_ id: String, _ at: Int, _ files: [String: String], protocol p: Int = 1) -> Data {
        try! JSONSerialization.data(withJSONObject: ["schemaVersion": 1, "hostProtocol": p, "bundleId": id, "builtAt": at,
            "files": files.map { ["path": $0.key, "sha256": PackStore.sha256(Data($0.value.utf8)), "size": $0.value.utf8.count] as [String: Any] }] as [String: Any])
    }
    private func builtin(_ id: String, _ at: Int, _ files: [String: String]) throws {
        let d = tmp.appendingPathComponent("web")
        try? FileManager.default.removeItem(at: d)
        for (k, v) in files {
            let u = d.appendingPathComponent(k)
            try FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(v.utf8).write(to: u)
        }
        try manifest(id, at, files).write(to: d.appendingPathComponent("pack-manifest.json"))
    }
    private func publish(_ id: String, _ at: Int, _ files: [String: String], protocol p: Int = 1) {
        site = files.mapValues { Data($0.utf8) }
        site["pack-manifest.json"] = manifest(id, at, files, protocol: p)
    }
    private func launch() -> PackStore {
        PackStore(builtin: tmp.appendingPathComponent("web"), root: tmp.appendingPathComponent("store"), base: URL(string: "https://x.test/")!) { [unowned self] u in
            let p = String(u.path.dropFirst())
            asked.append(p)
            guard let d = site[p] else { throw PackStore.Failure(description: "404 \(p)") }
            return d
        }
    }
    private func index(_ s: PackStore) -> String { String(decoding: s.file("/index.html") ?? Data(), as: UTF8.self) }

    func testUpdateFetchesOnlyChangedFilesAndIsKeptOnceHealthy() {
        let s = launch()
        XCTAssertEqual(index(s), "old")
        publish("bundle2", 200, ["index.html": "new", "core/a.js": "same"])
        XCTAssertEqual(s.update(), .applied("bundle2"))
        XCTAssertEqual(asked, ["pack-manifest.json", "index.html"])
        XCTAssertEqual(index(s), "new")
        XCTAssertTrue(s.hasPendingTrial)
        s.confirmBootHealthy()
        XCTAssertFalse(s.hasPendingTrial)
        XCTAssertEqual(index(launch()), "new")
        XCTAssertEqual(launch().update(), .latest)
    }

    func testBundleThatDoesNotStartIsRolledBackAndNotTakenAgain() {
        let s = launch()
        publish("bundle2", 200, ["index.html": "good"]); _ = s.update(); s.confirmBootHealthy()
        publish("bundle3", 300, ["index.html": "bad"]); _ = s.update()
        XCTAssertEqual(index(s), "bad")
        XCTAssertTrue(s.quarantinePendingAndRollback("test"))
        XCTAssertEqual(index(s), "good")
        XCTAssertEqual(s.update(), .quarantined)
        XCTAssertEqual(launch().update(), .quarantined)
    }

    func testTwoLaunchesThatNeverReportHealthyGoBack() {
        publish("bundle2", 200, ["index.html": "bad"])
        _ = launch().update()
        XCTAssertEqual(index(launch()), "bad")
        XCTAssertEqual(index(launch()), "bad")
        XCTAssertEqual(index(launch()), "old")
    }

    func testDamagedFileChangesNothing() {
        let s = launch()
        publish("bundle2", 200, ["index.html": "new"])
        site["index.html"] = Data("changed on the way".utf8)
        guard case .failed = s.update() else { return XCTFail("taken") }
        XCTAssertEqual(index(s), "old")
        XCTAssertFalse(s.hasPendingTrial)
    }

    func testNewerAppReplacesOlderDownload() throws {
        let s = launch()
        publish("bundle2", 200, ["index.html": "downloaded"]); _ = s.update(); s.confirmBootHealthy()
        try builtin("builtin3", 300, ["index.html": "newest"])
        XCTAssertEqual(index(launch()), "newest")
    }

    func testHigherProtocolAndOlderSiteAreLeftAlone() {
        let s = launch()
        publish("bundle2", 200, ["index.html": "x"], protocol: 2)
        XCTAssertEqual(s.update(), .hostUpgradeNeeded)
        publish("bundle0", 50, ["index.html": "x"])
        XCTAssertEqual(s.update(), .latest)
    }

    func testPathsStayInside() {
        let s = launch()
        XCTAssertNil(s.file("/../store/active.json"))
        XCTAssertNil(s.file("/core//a.js"))
        XCTAssertNil(s.file("/vendor/none.js"))
        XCTAssertFalse(PackStore.safePath("a\\b"))
    }
}
