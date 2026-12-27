import Photos
import WebKit
import XCTest
@testable import Paidao

/// The real page in the real app: does window.PaidaoNative do what web/native.js expects?
/// Saving needs the permission first: xcrun simctl privacy <udid> grant photos-add app.joshlabs.paidao
final class BridgeTests: XCTestCase {
    private var web: WKWebView!

    @MainActor override func setUp() async throws {
        let shell = try XCTUnwrap((UIApplication.shared.delegate as? AppDelegate)?.window?.rootViewController as? WebShell)
        web = try XCTUnwrap(shell.view.subviews.compactMap { $0 as? WKWebView }.first)
        for _ in 0..<100 {
            if let ok = try? await web.evaluateJavaScript("document.readyState === 'complete' && typeof window.__paidaoBack === 'function'") as? Bool, ok { return }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        XCTFail("the page did not start")
    }

    @MainActor private func js(_ code: String) async throws -> String {
        try await web.callAsyncJavaScript(code, arguments: [:], in: nil, contentWorld: .page) as? String ?? "nil"
    }

    func testPageHasWhatTheCameraNeeds() async throws {
        let r = try await js("""
          const c = document.createElement('canvas');
          return JSON.stringify([isSecureContext, !!navigator.mediaDevices?.getUserMedia, !!c.getContext('webgl2'), typeof c.captureStream, MediaRecorder.isTypeSupported('video/mp4'), !!window.indexedDB, location.origin]);
        """)
        XCTAssertEqual(r, #"[true,true,true,"function",true,true,"paidao://app"]"#)
    }

    func testInfoIsReadAsTheIphoneApp() async throws {
        let r = try await js("const n = await import('paidao://app/native.js'); const i = n.nativeInfo(); return JSON.stringify([n.isNative, i.platform, i.versionCode >= 100, i.bundleId.length, n.galleryName, n.canPickFiles(), n.hasNativeSpeech(), n.nativeCameras()]);")
        XCTAssertEqual(r, #"[true,"ios",true,16,"手机相册",true,true,[]]"#) // a simulator has no cameras
    }

    func testMissingFileIsA404() async throws {
        let r = try await js("const r = await fetch('vendor/none.js'); return String(r.status);")
        XCTAssertEqual(r, "404")
    }

    func testPhotoIsSavedWithItsName() async throws {
        let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        try XCTSkipUnless(status == .authorized || status == .limited, "no permission to add photos")
        let r = try await js("""
          const n = await import('paidao://app/native.js');
          const c = new OffscreenCanvas(1600, 1200), g = c.getContext('2d');
          const d = g.createImageData(1600, 1200); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 255; g.putImageData(d, 0, 0);
          const b = await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 });
          const t = performance.now(), uri = await n.saveToGallery(b, 'paidao-test.jpg', 'image/jpeg');
          return JSON.stringify([uri.startsWith('ph://') && uri.length > 20, b.size > 786432, Math.round(performance.now() - t)]);
        """)
        print("SAVED", r)
        XCTAssertTrue(r.hasPrefix("[true,true,"), r)
    }

    func testVideoOfTheViewfinderIsSaved() async throws {
        let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        try XCTSkipUnless(status == .authorized || status == .limited, "no permission to add photos")
        let r = try await js("""
          const { Recorder } = await import('paidao://app/recorder.js'), n = await import('paidao://app/native.js');
          const c = document.createElement('canvas'); c.width = 720; c.height = 960; const g = c.getContext('2d');
          const t = setInterval(() => { g.fillStyle = `hsl(${performance.now() / 5 % 360} 80% 50%)`; g.fillRect(0, 0, 720, 960); }, 33);
          const rec = new Recorder(); await rec.start(c, { audio: false });
          await new Promise((ok) => setTimeout(ok, 1500));
          const v = await rec.stop(); clearInterval(t);
          const uri = await n.saveToGallery(v.blob, 'paidao-test.mp4', v.mime);
          return JSON.stringify([v.mime, uri.startsWith('ph://')]);
        """)
        XCTAssertEqual(r, #"["video/mp4",true]"#)
    }

    func testRepeatedChunksOfAnUnknownFileAreRefused() async throws {
        let r = try await js("return JSON.stringify([PaidaoNative.saveChunk('nope', 'AAAA'), PaidaoNative.saveEnd('nope'), PaidaoNative.galleryTrash('file:///x', true), PaidaoNative.galleryTrash('ph://x', false)]);")
        XCTAssertEqual(r, #"[false,"","",""]"#)
    }
}
