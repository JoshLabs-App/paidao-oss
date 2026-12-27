// 用途：手机相册：把手机里所有照片（含文件夹）列给网页，并按需给出小图、大图和原片。只读，不改手机里的照片。
import ImageIO
import Photos
import UIKit
import UniformTypeIdentifiers

/// The same answers as Android's PhoneLibrary.kt. Used on the main thread; `done` is called there too.
final class PhoneLibrary {
    static let shared = PhoneLibrary()
    /// paidao://app/phone/pic?id=<asset>&s=<long side in pixels; 0 = the photo itself, for editing>
    static let path = "/phone/pic"
    /// The editor works on no more than this (web/import.js IMPORT_LONG).
    static let long = 4096
    struct Picture { let data: Data, type: String, name: String }

    private let work = DispatchQueue(label: "app.joshlabs.paidao.phone", qos: .userInitiated)
    private var shown: (album: String, photos: PHFetchResult<PHAsset>)?

    // MARK: - permission

    static var access: String { word(PHPhotoLibrary.authorizationStatus(for: .readWrite)) }
    private static func word(_ s: PHAuthorizationStatus) -> String {
        switch s {
        case .authorized: return "all"
        case .limited: return "some"
        case .notDetermined: return "ask"
        default: return "no"
        }
    }
    static func ask(_ done: @escaping (String) -> Void) {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { s in DispatchQueue.main.async { done(word(s)) } }
    }
    private static var readable: Bool { ["all", "some"].contains(access) }

    // MARK: - what there is

    private static func newestFirst() -> PHFetchOptions {
        let o = PHFetchOptions()
        o.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)
        o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
        return o
    }

    /// [{id, name, n}], the largest first. All photos together are the page's own first entry.
    func albums(_ done: @escaping (String) -> Void) {
        guard Self.readable else { return done("[]") }
        work.async {
            var out: [[String: Any]] = []
            let add = { (c: PHAssetCollection) in
                let n = PHAsset.fetchAssets(in: c, options: Self.newestFirst()).count
                if n > 0, let name = c.localizedTitle { out.append(["id": c.localIdentifier, "name": name, "n": n]) }
            }
            for kind in [PHAssetCollectionSubtype.smartAlbumFavorites, .smartAlbumSelfPortraits, .smartAlbumScreenshots] {
                PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: kind, options: nil).enumerateObjects { c, _, _ in add(c) }
            }
            PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil).enumerateObjects { c, _, _ in add(c) }
            out.sort { ($0["n"] as? Int ?? 0) > ($1["n"] as? Int ?? 0) }
            let text = Self.json(out)
            DispatchQueue.main.async { done(text) }
        }
    }

    /// [{id, t: taken, in ms}], newest first. from == 0 looks again; the pages after it stay with what was found then.
    func list(_ album: String, _ from: Int, _ count: Int) -> String {
        guard Self.readable else { return "[]" }
        if from == 0 || shown?.album != album {
            if album.isEmpty { shown = (album, PHAsset.fetchAssets(with: Self.newestFirst())) } else {
                guard let c = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [album], options: nil).firstObject else { return "[]" }
                shown = (album, PHAsset.fetchAssets(in: c, options: Self.newestFirst()))
            }
        }
        guard let photos = shown?.photos, from >= 0, count > 0, from < photos.count else { return "[]" }
        return Self.json((from..<min(photos.count, from + count)).map { i in
            let a = photos.object(at: i)
            return ["id": a.localIdentifier, "t": Int((a.creationDate?.timeIntervalSince1970 ?? 0) * 1000)]
        })
    }

    private static func json(_ v: Any) -> String { (try? JSONSerialization.data(withJSONObject: v)).map { String(decoding: $0, as: UTF8.self) } ?? "[]" }

    // MARK: - pictures

    func picture(_ url: URL, _ done: @escaping (Picture?) -> Void) {
        let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let side = Int(q.first { $0.name == "s" }?.value ?? "") ?? 0
        guard Self.readable, let id = q.first(where: { $0.name == "id" })?.value,
              let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { return done(nil) }
        if side > 0 { small(asset, side, done) } else { whole(asset, done) }
    }

    private func small(_ asset: PHAsset, _ side: Int, _ done: @escaping (Picture?) -> Void) {
        let o = PHImageRequestOptions()
        o.isNetworkAccessAllowed = true // 优化储存空间: the photo itself may be in iCloud
        o.deliveryMode = .highQualityFormat // one answer only
        o.resizeMode = .fast
        PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: side, height: side), contentMode: side > 600 ? .aspectFit : .aspectFill, options: o) { image, _ in
            self.work.async {
                let data = image?.jpegData(compressionQuality: 0.85)
                DispatchQueue.main.async { done(data.map { Picture(data: $0, type: "image/jpeg", name: "") }) }
            }
        }
    }

    /// As it looks in 照片, with what was changed there. A JPEG that is not too large goes over as it is; HEIC, RAW and very large ones become a JPEG.
    private func whole(_ asset: PHAsset, _ done: @escaping (Picture?) -> Void) {
        let o = PHImageRequestOptions()
        o.isNetworkAccessAllowed = true
        o.deliveryMode = .highQualityFormat
        o.version = .current
        PHImageManager.default().requestImageDataAndOrientation(for: asset, options: o) { data, uti, _, _ in
            self.work.async {
                var p: Picture?
                if let data {
                    let name = (PHAssetResource.assetResources(for: asset).first?.originalFilename ?? "photo").addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
                    if uti == UTType.jpeg.identifier, max(asset.pixelWidth, asset.pixelHeight) <= Self.long { p = Picture(data: data, type: "image/jpeg", name: name) }
                    else { p = Self.jpeg(data).map { Picture(data: $0, type: "image/jpeg", name: name) } }
                }
                DispatchQueue.main.async { done(p) }
            }
        }
    }

    /// Upright, at most `long`, with when and how it was taken but not where.
    static func jpeg(_ data: Data) -> Data? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(src, 0, [
                  kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: long,
              ] as CFDictionary) else { return nil }
        let had = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any] ?? [:]
        var keep: [CFString: Any] = [kCGImagePropertyOrientation: 1, kCGImageDestinationLossyCompressionQuality: 0.95]
        keep[kCGImagePropertyExifDictionary] = had[kCGImagePropertyExifDictionary]
        if var tiff = had[kCGImagePropertyTIFFDictionary] as? [CFString: Any] { tiff[kCGImagePropertyTIFFOrientation] = 1; keep[kCGImagePropertyTIFFDictionary] = tiff }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, keep as CFDictionary)
        return CGImageDestinationFinalize(dest) ? out as Data : nil
    }
}
