// 用途：把手机真实镜头的焦距报给网页（core/lens.js 写焦段用），格式与安卓 MainActivity.cameras() 一致。
import AVFoundation

/// Every camera the page can open, by the name the page sees for it (`label`), with focal length
/// and sensor size. iOS gives the angle of view instead of the size, so both are worked out for a
/// 36 × 27 mm sensor. `lenses` = the lenses a camera changes between by itself while zooming.
/// WebKit offers those cameras to a page and measures their zoom against the main lens (1×).
enum Cameras {
    private static let sensor = (w: 36.0, h: 27.0) // 4:3, like the phone's

    static func json() -> String {
        let kinds: [AVCaptureDevice.DeviceType] = [
            .builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera, .builtInUltraWideCamera, .builtInTelephotoCamera, .builtInTrueDepthCamera,
        ]
        let found = AVCaptureDevice.DiscoverySession(deviceTypes: kinds, mediaType: .video, position: .unspecified).devices
        // the one that holds the most lenses first
        let list = found.sorted { $0.constituentDevices.count > $1.constituentDevices.count }.compactMap(describe)
        return (try? JSONSerialization.data(withJSONObject: list)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
    }

    private static func describe(_ d: AVCaptureDevice) -> [String: Any]? {
        let parts = d.constituentDevices
        guard let main = parts.first(where: { $0.deviceType == .builtInWideAngleCamera }) ?? (parts.isEmpty ? d : nil), let f = focal(main) else { return nil }
        var out = optics(f)
        out["id"] = d.localizedName
        out["label"] = d.localizedName
        out["facing"] = d.position == .front ? "user" : "environment"
        // The zoom at which each lens takes over (the first is on from the start) is exact; the
        // angles are rounded.
        let steps = [1.0] + d.virtualDeviceSwitchOverVideoZoomFactors.map(\.doubleValue)
        if steps.count == parts.count, let at = parts.firstIndex(of: main) {
            out["lenses"] = steps.map { optics(f * $0 / steps[at]) }
        } else {
            out["lenses"] = [[String: Any]]()
        }
        return out
    }

    private static func optics(_ f: Double) -> [String: Any] { ["f": f, "w": sensor.w, "h": sensor.h] }

    /// From the widest picture of the camera in the sensor's own shape.
    private static func focal(_ d: AVCaptureDevice) -> Double? {
        let angle = d.formats.filter {
            let s = CMVideoFormatDescriptionGetDimensions($0.formatDescription)
            return s.width * 3 == s.height * 4
        }.map(\.videoFieldOfView).max() ?? d.activeFormat.videoFieldOfView
        return angle > 0 ? sensor.w / 2 / tan(Double(angle) * .pi / 360) : nil
    }
}
