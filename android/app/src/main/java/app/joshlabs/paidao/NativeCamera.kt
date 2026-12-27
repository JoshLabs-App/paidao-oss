// 用途：原生取景。WebView 自己开的相机不能变焦，用不到长焦镜头；这里用系统相机打开「会自己换镜头」的那颗后置摄像头，按焦段切到真正的镜头，画面编码后逐帧交给网页（web/nativecam.js）。
package app.joshlabs.paidao

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureFailure
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.hardware.camera2.params.MeteringRectangle
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.ImageReader
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.util.Range
import android.util.Size
import android.view.Surface
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.concurrent.Executor

/**
 * The page talks to it through `window.PaidaoCam` (a message channel, only on our own page):
 *   page → app  {cmd:"open", gen, id, zoom, fps, still} · {cmd:"zoom", zoom} · {cmd:"key"} · {cmd:"close"}
 *               fps: pictures a second (30 when left out); still: photos at full size will be asked for
 *               {cmd:"pro", seq, time, iso, ev, awb, focus}: the camera set by hand (相机「专业」). Always the
 *               whole state: exposure time in ns with ISO (both 0 = automatic), exposure compensation in the
 *               camera's steps, white balance mode (1 = automatic), focus in dioptres (-1 = automatic)
 *               {cmd:"still", seq}: one photo at full size, with everything as it is set for the picture
 *               {cmd:"torch", on}: the lamp
 *               {cmd:"point", x, y, lock}: focus and meter there (0..1 across the sensor's picture as it is
 *               zoomed); lock: keep this brightness, too; without x and y: by itself again
 *   app → page  {t:"opened", gen, w, h, rotation, min, max, pro, can, still, fps} · {t:"error", gen, msg} · {t:"closed"}
 *               can: {still, torch, point, fps}: what this camera has; still, fps: what it was opened with
 *               {t:"pro", gen, seq, ok, exp, awb, focus}: the answer to a "pro", saying what is now by hand
 *               {t:"now", gen, time, iso, focus, f, mm}: what the camera is using, twice a second (f: aperture,
 *               mm: focal length of the lens in use)
 *               {t:"still", gen, seq, msg}: that photo could not be taken
 *               and binary frames: gen (int32), key frame 0/1 (int32), time in µs (float64), H.264 Annex B;
 *               with 2 in place of 0/1 it is a photo: its seq (float64), then the JPEG
 * `pro` in "opened" is what the camera can be set to, in its own numbers; the page works out what to
 * offer and does all the sums (core/nativepro.js), so this side only passes numbers on.
 * `gen` numbers the openings, so frames of an earlier one are never mistaken for the current one.
 * All camera and encoder work runs on one thread; messages go out on the main thread.
 */
class NativeCamera(private val context: Context) {
    companion object {
        private const val TAG = "PaidaoNativeCamera"
        private const val HEADER = 16
        private const val FPS = 30
        private const val PHOTO = 2 // in a binary frame, where 0/1 says whether it is a key frame
        private const val PHOTO_WIDE = 4700 // px: up to 16 million pixels; what is larger is of no use to the page, which keeps 4096
    }

    /** One opening of the camera, with everything that has to be let go afterwards. */
    private class Session(val gen: Int) {
        var device: CameraDevice? = null
        var capture: CameraCaptureSession? = null
        var request: CaptureRequest.Builder? = null
        var codec: MediaCodec? = null
        var surface: Surface? = null
        var config = ByteArray(0)
        var range: Range<Float> = Range(1f, 1f)
        var zoom = 1f
        var chars: CameraCharacteristics? = null
        var watch: CameraCaptureSession.CaptureCallback? = null
        var told = 0L
        var fps = FPS
        var reader: ImageReader? = null // photos at full size
        var photo = 0 // the seq of the photo that is being taken
        // as the page has set it
        var hand = JSONObject() // the last "pro"
        var torch = false
        var point: JSONObject? = null
    }

    /** What of the camera is set by hand. */
    private class Hand(val exp: Boolean, val awb: Int, val focus: Boolean)

    private val main = Handler(Looper.getMainLooper())
    private val thread = HandlerThread("paidao-camera").apply { start() }
    private val work = Handler(thread.looper)
    private val executor = Executor { work.post(it) }
    private val manager = context.getSystemService(CameraManager::class.java)
    private var current: Session? = null // only touched on `work`
    @Volatile private var page: JavaScriptReplyProxy? = null

    /** Adds window.PaidaoCam to the page. Before the page loads; does nothing on phones that cannot do it. */
    fun attach(web: WebView, origin: String) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return // zoom that changes lenses came with Android 11
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) return
        WebViewCompat.addWebMessageListener(web, "PaidaoCam", setOf(origin)) { _, message: WebMessageCompat, _, isMainFrame, reply ->
            if (!isMainFrame) return@addWebMessageListener
            page = reply
            val m = runCatching { JSONObject(message.data ?: "") }.getOrNull() ?: return@addWebMessageListener
            work.post {
                when (m.optString("cmd")) {
                    "open" -> open(m)
                    "zoom" -> zoom(m.optDouble("zoom", 1.0).toFloat())
                    "pro" -> pro(m)
                    "still" -> still(m.optInt("seq"))
                    "torch" -> torch(m.optBoolean("on"))
                    "point" -> point(m)
                    "key" -> current?.codec?.let { c -> runCatching { c.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) } }
                    "close" -> { release(); send(JSONObject().put("t", "closed")) }
                }
            }
        }
    }

    /** The app went to the background, or the page is being reloaded. */
    fun close() { work.post { release() } }

    fun destroy() {
        page = null
        work.post { release() }
        thread.quitSafely()
    }

    private fun send(o: JSONObject) {
        val text = o.toString()
        main.post { runCatching { page?.postMessage(text) } }
    }

    private fun fail(s: Session, why: String) {
        Log.w(TAG, "camera failed: $why")
        send(JSONObject().put("t", "error").put("gen", s.gen).put("msg", why))
        if (current === s) release()
    }

    @SuppressLint("MissingPermission", "NewApi")
    private fun open(m: JSONObject) {
        release()
        val id = m.optString("id")
        val s = Session(m.optInt("gen"))
        current = s
        try {
            if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) { fail(s, "permission"); return }
            val c = manager.getCameraCharacteristics(id)
            s.chars = c
            s.range = c.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE) ?: s.range
            s.zoom = s.range.clamp(m.optDouble("zoom", 1.0).toFloat())
            s.fps = m.optInt("fps", FPS).let { if (speeds(c, it) != null && pickSize(c, it) != null) it else FPS }
            val size = pickSize(c, s.fps) ?: run { fail(s, "no 4:3 size"); return }
            startEncoder(s, size)
            manager.openCamera(id, executor, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    if (current !== s) { device.close(); return }
                    s.device = device
                    runCatching { startPreview(s, device, c, size, m.optBoolean("still")) }.onFailure { fail(s, it.toString()) }
                }
                override fun onDisconnected(device: CameraDevice) { device.close(); if (current === s) fail(s, "disconnected") }
                override fun onError(device: CameraDevice, error: Int) { device.close(); if (current === s) fail(s, "error $error") }
            })
        } catch (e: Exception) {
            fail(s, e.toString())
        }
    }

    /** The whole sensor is 4:3, so a 4:3 picture shows everything the lens sees. The largest one the camera gives so many of a second. */
    private fun pickSize(c: CameraCharacteristics, fps: Int): Size? {
        val map = c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return null
        return map.getOutputSizes(MediaCodec::class.java)
            ?.filter { it.width * 3 == it.height * 4 && it.width in 960..1920 }
            ?.filter { fps <= FPS || map.getOutputMinFrameDuration(MediaCodec::class.java, it) in 1..(1_010_000_000L / fps) }
            ?.maxByOrNull { it.width }
    }

    /** The camera's setting for so many pictures a second at most, fewer in the dark so the picture stays bright. */
    private fun speeds(c: CameraCharacteristics, fps: Int): Range<Int>? =
        c.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)?.filter { it.upper == fps }?.minByOrNull { it.lower }

    /** The size of a photo: the largest of the picture's shape that is of any use. Null when it is hardly more than the picture has. */
    private fun photoSize(c: CameraCharacteristics, picture: Size): Size? =
        c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)?.getOutputSizes(ImageFormat.JPEG)
            ?.filter { it.width <= PHOTO_WIDE && it.width * 5 > picture.width * 6 && Math.abs(it.width * 3 - it.height * 4) * 50 <= it.width * 3 }
            ?.maxByOrNull { it.width.toLong() * it.height }

    private fun startEncoder(s: Session, size: Size) {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, size.width, size.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, if (s.fps > FPS) 60_000_000 else 40_000_000) // photos are made from these frames
            setInteger(MediaFormat.KEY_FRAME_RATE, s.fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
            setInteger(MediaFormat.KEY_LATENCY, 1)
            setInteger(MediaFormat.KEY_PRIORITY, 0)
            setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT709)
            setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED)
            setInteger(MediaFormat.KEY_COLOR_TRANSFER, MediaFormat.COLOR_TRANSFER_SDR_VIDEO)
        }
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        s.codec = codec
        codec.setCallback(object : MediaCodec.Callback() {
            override fun onInputBufferAvailable(codec: MediaCodec, index: Int) = Unit
            override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) = Unit
            override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) { if (current === s) fail(s, "encoder: ${e.diagnosticInfo}") }
            override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
                if (current !== s) return
                runCatching {
                    val buf = codec.getOutputBuffer(index)
                    if (buf != null && info.size > 0) {
                        buf.position(info.offset).limit(info.offset + info.size)
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            s.config = ByteArray(info.size).also { buf.get(it) }
                        } else {
                            val key = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                            val head = if (key) s.config else ByteArray(0) // every key frame can be decoded on its own
                            val out = ByteBuffer.allocate(HEADER + head.size + info.size)
                            out.putInt(s.gen).putInt(if (key) 1 else 0).putDouble(info.presentationTimeUs.toDouble()).put(head).put(buf)
                            main.post { runCatching { page?.postMessage(out.array()) } }
                        }
                    }
                    codec.releaseOutputBuffer(index, false)
                }
            }
        }, work)
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        s.surface = codec.createInputSurface()
        codec.start()
    }

    /**
     * A request with the camera as the page has set it; everything it has not set is automatic. Always made
     * afresh, so what goes back to automatic is exactly as it was when the camera was opened (some cameras
     * keep using a sensitivity that was once set).
     */
    @SuppressLint("NewApi")
    private fun request(s: Session, device: CameraDevice, c: CameraCharacteristics, surface: Surface, template: Int): Pair<CaptureRequest.Builder, Hand> {
        val r = device.createCaptureRequest(template)
        r.addTarget(surface)
        if (CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE in ints(c, CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)) r.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
        speeds(c, s.fps)?.let { r.set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, it) }
        r.set(CaptureRequest.CONTROL_ZOOM_RATIO, s.zoom)
        if (s.torch) r.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_TORCH)
        val hand = byHand(s, r, c)
        s.point?.let { aim(r, c, it, hand) }
        return r to hand
    }

    /** The running picture, as the page has set the camera by now. */
    private fun again(s: Session): Hand {
        val session = s.capture
        val device = s.device
        val c = s.chars
        val surface = s.surface
        check(session != null && device != null && c != null && surface != null) { "not open" }
        val (r, hand) = request(s, device, c, surface, CameraDevice.TEMPLATE_PREVIEW)
        session.setRepeatingRequest(r.build(), s.watch, work)
        s.request = r // zooming goes on from here
        return hand
    }

    /** @param still with photos at full size beside the picture; when this camera cannot do both at once, without them */
    @SuppressLint("NewApi")
    private fun startPreview(s: Session, device: CameraDevice, c: CameraCharacteristics, size: Size, still: Boolean) {
        val surface = s.surface ?: return
        val reader = if (still) photoSize(c, size)?.let { ImageReader.newInstance(it.width, it.height, ImageFormat.JPEG, 2) } else null
        val without = { reader?.close(); s.reader = null; startPreview(s, device, c, size, false) }
        s.reader = reader
        s.watch = watch(s)
        val config = SessionConfiguration(SessionConfiguration.SESSION_REGULAR, listOfNotNull(surface, reader?.surface).map { OutputConfiguration(it) }, executor,
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (current !== s) return
                    s.capture = session
                    runCatching { again(s) }.onFailure { fail(s, it.toString()); return }
                    send(JSONObject().put("t", "opened").put("gen", s.gen).put("w", size.width).put("h", size.height)
                        .put("rotation", c.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90) // the app is always upright
                        .put("min", s.range.lower.toDouble()).put("max", s.range.upper.toDouble())
                        .put("pro", proInfo(c)).put("can", can(c, size)).put("still", s.reader != null).put("fps", s.fps))
                }
                override fun onConfigureFailed(session: CameraCaptureSession) {
                    if (current !== s) return
                    if (reader != null) runCatching { without() }.onFailure { fail(s, it.toString()) } else fail(s, "configure")
                }
            })
        // (a camera that does not answer the question gets a try)
        if (reader != null && !runCatching { device.isSessionConfigurationSupported(config) }.getOrDefault(true)) { without(); return }
        reader?.setOnImageAvailableListener({ photoReady(s, it) }, work)
        device.createCaptureSession(config)
    }

    /** What this camera has besides what 「专业」 sets. */
    private fun can(c: CameraCharacteristics, size: Size) = JSONObject()
        .put("still", photoSize(c, size) != null)
        .put("torch", c.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true)
        .put("point", (c.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AF) ?: 0) > 0 || (c.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AE) ?: 0) > 0)
        .put("fps", if (speeds(c, 60) != null && pickSize(c, 60) != null) 60 else FPS)

    @SuppressLint("NewApi")
    private fun zoom(z: Float) {
        val s = current ?: return
        s.zoom = s.range.clamp(z)
        val r = s.request ?: return
        r.set(CaptureRequest.CONTROL_ZOOM_RATIO, s.zoom)
        runCatching { s.capture?.setRepeatingRequest(r.build(), s.watch, work) }
    }

    // ---- 相机「专业」: the camera set by hand ----

    private fun ints(c: CameraCharacteristics, key: CameraCharacteristics.Key<IntArray>): IntArray = c.get(key) ?: IntArray(0)

    /** What this camera can be set to by hand, in its own numbers. Whatever it does not say is left out. */
    private fun proInfo(c: CameraCharacteristics): JSONObject {
        val o = JSONObject()
        fun list(a: IntArray) = JSONArray().apply { a.forEach { put(it) } }
        runCatching {
            o.put("manual", CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR in ints(c, CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES))
            o.put("ae", list(ints(c, CameraCharacteristics.CONTROL_AE_AVAILABLE_MODES)))
            o.put("af", list(ints(c, CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)))
            o.put("awb", list(ints(c, CameraCharacteristics.CONTROL_AWB_AVAILABLE_MODES)))
            val ev = c.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE)
            val step = c.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_STEP)
            if (ev != null && step != null) o.put("ev", JSONObject().put("min", ev.lower).put("max", ev.upper).put("step", step.toDouble()))
            c.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE)?.let { o.put("time", JSONObject().put("min", it.lower).put("max", it.upper)) }
            c.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE)?.let { o.put("iso", JSONObject().put("min", it.lower).put("max", it.upper)) }
            c.get(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE)?.let { o.put("near", it.toDouble()) }
            c.get(CameraCharacteristics.LENS_INFO_FOCUS_DISTANCE_CALIBRATION)?.let { o.put("calibration", it) }
        }
        return o
    }

    /** Twice a second: what the camera is using, so a setting taken off automatic starts where the camera is. */
    private fun watch(s: Session) = object : CameraCaptureSession.CaptureCallback() {
        override fun onCaptureCompleted(session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult) {
            val t = SystemClock.elapsedRealtime()
            if (current !== s || t - s.told < 500) return
            s.told = t
            val o = JSONObject().put("t", "now").put("gen", s.gen)
            runCatching {
                result.get(CaptureResult.SENSOR_EXPOSURE_TIME)?.let { o.put("time", it) }
                result.get(CaptureResult.SENSOR_SENSITIVITY)?.let { o.put("iso", it) }
                result.get(CaptureResult.LENS_FOCUS_DISTANCE)?.let { if (it.isFinite()) o.put("focus", it.toDouble()) }
                result.get(CaptureResult.LENS_APERTURE)?.let { if (it.isFinite()) o.put("f", it.toDouble()) }
                result.get(CaptureResult.LENS_FOCAL_LENGTH)?.let { if (it.isFinite()) o.put("mm", it.toDouble()) }
            }
            send(o)
        }
    }

    /**
     * Sets the camera by hand, or back to automatic. The message is the whole state. A value the camera
     * cannot take is brought into its range, and what it cannot do at all stays automatic — the answer
     * says which, and the page believes the answer.
     */
    private fun pro(m: JSONObject) {
        val s = current ?: return
        val answer = JSONObject().put("t", "pro").put("gen", s.gen).put("seq", m.optInt("seq"))
        val before = s.hand
        s.hand = m
        try {
            val hand = again(s)
            send(answer.put("ok", true).put("exp", hand.exp).put("awb", hand.awb).put("focus", hand.focus))
        } catch (e: Exception) {
            Log.w(TAG, "pro: $e")
            s.hand = before
            send(answer.put("ok", false).put("msg", e.toString()))
        }
    }

    /** Puts the last "pro" into a request. */
    private fun byHand(s: Session, r: CaptureRequest.Builder, c: CameraCharacteristics): Hand {
        val m = s.hand
        val manual = CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES_MANUAL_SENSOR in ints(c, CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES)
        // exposure: time and ISO by hand together, or the camera's own
        val times = c.get(CameraCharacteristics.SENSOR_INFO_EXPOSURE_TIME_RANGE)
        val isos = c.get(CameraCharacteristics.SENSOR_INFO_SENSITIVITY_RANGE)
        val time = m.optLong("time")
        val iso = m.optInt("iso")
        val exp = manual && time > 0 && iso > 0 && times != null && isos != null &&
            CaptureRequest.CONTROL_AE_MODE_OFF in ints(c, CameraCharacteristics.CONTROL_AE_AVAILABLE_MODES)
        if (exp) {
            val t = times!!.clamp(time)
            r.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_OFF)
            r.set(CaptureRequest.SENSOR_EXPOSURE_TIME, t)
            r.set(CaptureRequest.SENSOR_SENSITIVITY, isos!!.clamp(iso))
            r.set(CaptureRequest.SENSOR_FRAME_DURATION, maxOf(t, 1_000_000_000L / s.fps)) // a long exposure takes its time
        }
        val ev = m.optInt("ev")
        if (ev != 0) c.get(CameraCharacteristics.CONTROL_AE_COMPENSATION_RANGE)?.let { r.set(CaptureRequest.CONTROL_AE_EXPOSURE_COMPENSATION, it.clamp(ev)) }
        // white balance: one of the camera's own settings, or automatic
        val modes = ints(c, CameraCharacteristics.CONTROL_AWB_AVAILABLE_MODES)
        var awb = m.optInt("awb", CaptureRequest.CONTROL_AWB_MODE_AUTO)
        if (awb == CaptureRequest.CONTROL_AWB_MODE_OFF || awb !in modes) awb = CaptureRequest.CONTROL_AWB_MODE_AUTO
        if (awb != CaptureRequest.CONTROL_AWB_MODE_AUTO) r.set(CaptureRequest.CONTROL_AWB_MODE, awb)
        // focus: a distance, or the camera focusing by itself as before
        val af = ints(c, CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)
        val near = c.get(CameraCharacteristics.LENS_INFO_MINIMUM_FOCUS_DISTANCE) ?: 0f
        val d = m.optDouble("focus", -1.0)
        val focus = manual && d >= 0 && near > 0f && CaptureRequest.CONTROL_AF_MODE_OFF in af
        if (focus) {
            r.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
            r.set(CaptureRequest.LENS_FOCUS_DISTANCE, d.toFloat().coerceIn(0f, near))
        }
        return Hand(exp, awb, focus)
    }

    // ---- the lamp, a place to focus on, photos at full size ----

    private fun torch(on: Boolean) {
        val s = current ?: return
        if (s.torch == on || s.chars?.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) != true) return
        s.torch = on
        runCatching { again(s) }.onFailure { Log.w(TAG, "torch: $it") }
    }

    /** Focus and meter where the user has tapped. What is set by hand stays as it is. */
    private fun point(m: JSONObject) {
        val s = current ?: return
        val before = s.point
        s.point = if (m.has("x") && m.has("y")) m else null
        runCatching {
            val hand = again(s)
            val r = s.request ?: return
            // look for the sharp distance once, and stay there; the brightness alone is locked without looking again
            if (s.point != null && !hand.focus && !(m.optBoolean("lock") && before != null) && r.get(CaptureRequest.CONTROL_AF_MODE) == CaptureRequest.CONTROL_AF_MODE_AUTO) {
                r.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START)
                s.capture?.capture(r.build(), null, work)
                r.set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_IDLE)
            }
        }.onFailure { Log.w(TAG, "point: $it") }
    }

    /** Puts that place into a request. While a zoom ratio is set, these rectangles lie on the picture as it is zoomed. */
    private fun aim(r: CaptureRequest.Builder, c: CameraCharacteristics, at: JSONObject, hand: Hand) {
        val whole = c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE) ?: return
        fun place(part: Int): Array<MeteringRectangle> {
            val w = whole.width() / part
            val h = whole.height() / part
            val x = (at.optDouble("x") * whole.width() - w / 2.0).toInt().coerceIn(0, whole.width() - w)
            val y = (at.optDouble("y") * whole.height() - h / 2.0).toInt().coerceIn(0, whole.height() - h)
            return arrayOf(MeteringRectangle(x, y, w, h, MeteringRectangle.METERING_WEIGHT_MAX))
        }
        if (!hand.focus && (c.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AF) ?: 0) > 0 && CaptureRequest.CONTROL_AF_MODE_AUTO in ints(c, CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)) {
            r.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_AUTO)
            r.set(CaptureRequest.CONTROL_AF_REGIONS, place(8))
        }
        if (!hand.exp && (c.get(CameraCharacteristics.CONTROL_MAX_REGIONS_AE) ?: 0) > 0) {
            r.set(CaptureRequest.CONTROL_AE_REGIONS, place(6))
            if (at.optBoolean("lock") && c.get(CameraCharacteristics.CONTROL_AE_LOCK_AVAILABLE) == true) r.set(CaptureRequest.CONTROL_AE_LOCK, true)
        }
    }

    /** One photo at full size. The JPEG comes back in photoReady. */
    private fun still(seq: Int) {
        val s = current ?: return
        val no = { why: String -> send(JSONObject().put("t", "still").put("gen", s.gen).put("seq", seq).put("msg", why)) }
        val session = s.capture
        val device = s.device
        val c = s.chars
        val reader = s.reader
        if (session == null || device == null || c == null || reader == null) { no("not open for photos"); return }
        try {
            val (r, _) = request(s, device, c, reader.surface, CameraDevice.TEMPLATE_STILL_CAPTURE)
            r.set(CaptureRequest.JPEG_QUALITY, 95.toByte())
            r.set(CaptureRequest.JPEG_ORIENTATION, c.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90) // the app is always upright
            s.photo = seq
            session.capture(r.build(), object : CameraCaptureSession.CaptureCallback() {
                override fun onCaptureFailed(session: CameraCaptureSession, request: CaptureRequest, failure: CaptureFailure) { if (current === s) no("failed ${failure.reason}") }
            }, work)
        } catch (e: Exception) {
            Log.w(TAG, "still: $e")
            no(e.toString())
        }
    }

    private fun photoReady(s: Session, reader: ImageReader) {
        val image = runCatching { reader.acquireNextImage() }.getOrNull() ?: return
        runCatching {
            image.use {
                if (current !== s) return
                val jpeg = it.planes[0].buffer
                val out = ByteBuffer.allocate(HEADER + jpeg.remaining())
                out.putInt(s.gen).putInt(PHOTO).putDouble(s.photo.toDouble()).put(jpeg)
                main.post { runCatching { page?.postMessage(out.array()) } }
            }
        }.onFailure { Log.w(TAG, "photo: $it") }
    }

    private fun release() {
        val s = current ?: return
        current = null
        runCatching { s.capture?.close() }
        runCatching { s.device?.close() }
        runCatching { s.codec?.stop() }
        runCatching { s.codec?.release() }
        runCatching { s.surface?.release() }
        runCatching { s.reader?.close() }
    }
}
