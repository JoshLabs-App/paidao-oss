import Photos
import UniformTypeIdentifiers
import WebKit
import XCTest
@testable import Paidao

/// 手机相册 with the simulator's own photos (Apple's samples, some of them HEIC): what web/phone.js asks for.
/// Needs the permission first: xcrun simctl privacy <udid> grant photos app.joshlabs.paidao
final class PhoneLibraryTests: XCTestCase {
    @MainActor private func js(_ code: String) async throws -> String {
        let shell = try XCTUnwrap((UIApplication.shared.delegate as? AppDelegate)?.window?.rootViewController as? WebShell)
        let web = try XCTUnwrap(shell.view.subviews.compactMap { $0 as? WKWebView }.first)
        for _ in 0..<100 {
            if let ok = try? await web.evaluateJavaScript("typeof window.__paidaoBack === 'function'") as? Bool, ok { break }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        return try await web.callAsyncJavaScript(code, arguments: [:], in: nil, contentWorld: .page) as? String ?? "nil"
    }

    func testEveryPhotoCanBeSeenAndOpened() async throws {
        try XCTSkipUnless(PhoneLibrary.access == "all", "no permission to read photos: \(PhoneLibrary.access)")
        let r = try await js("""
          const n = await import('paidao://app/native.js'), { itemFromFile } = await import('paidao://app/import.js');
          const list = n.phoneList('', 0, 50), out = [];
          for (const x of list) {
            const small = await createImageBitmap(await (await fetch(n.phonePic(x.id, 360))).blob()), large = await createImageBitmap(await (await fetch(n.phonePic(x.id, 1600))).blob());
            const file = await n.loadPhone(x.id, x.t), it = await itemFromFile(file);
            out.push([file.name, file.type, it.w, it.h, small.width, large.width, large.height, Math.abs(it.w / it.h - large.width / large.height) < 0.02]);
          }
          const sorted = list.every((x, i) => !i || x.t <= list[i - 1].t);
          return JSON.stringify({ n: list.length, second: n.phoneList('', 1, 1)[0]?.id === list[1]?.id, end: n.phoneList('', 5000, 10).length, sorted, ok: out.every((o) => o[1] === 'image/jpeg' && o[7]), out });
        """)
        print("PHONE", r)
        XCTAssertTrue(r.contains(#""second":true,"end":0,"sorted":true,"ok":true"#), r)
        XCTAssertFalse(r.hasPrefix(#"{"n":0"#), r)
    }

    func testUnknownPhotoIsA404() async throws {
        let r = try await js("const n = await import('paidao://app/native.js'); return String((await fetch(n.phonePic('nope', 360))).status);")
        XCTAssertEqual(r, "404")
    }

    /// Larger than the editor works on, on its side, and with a place in it.
    func testLargePhotoIsMadeSmallerUprightAndWithoutThePlace() throws {
        let c = try XCTUnwrap(CGContext(data: nil, width: 5000, height: 2500, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let d = NSMutableData(), dest = try XCTUnwrap(CGImageDestinationCreateWithData(d, UTType.heic.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(dest, c.makeImage()!, [kCGImagePropertyOrientation: 6, kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 49.0, kCGImagePropertyGPSLatitudeRef: "N"], kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:12:01 10:00:00"]] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(dest))
        let src = try XCTUnwrap(CGImageSourceCreateWithData(try XCTUnwrap(PhoneLibrary.jpeg(d as Data)) as CFData, nil))
        let p = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any])
        XCTAssertEqual(p[kCGImagePropertyPixelWidth] as? Int, 2048)
        XCTAssertEqual(p[kCGImagePropertyPixelHeight] as? Int, 4096)
        XCTAssertNil(p[kCGImagePropertyGPSDictionary])
        XCTAssertEqual((p[kCGImagePropertyExifDictionary] as? [CFString: Any])?[kCGImagePropertyExifDateTimeOriginal] as? String, "2026:12:01 10:00:00")
    }
}
