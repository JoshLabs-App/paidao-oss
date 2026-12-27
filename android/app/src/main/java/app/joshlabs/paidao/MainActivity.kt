// 用途：拍到安卓宿主：WebView 从本地（APK 内置 + PackStore 热更）加载网页，原生补上存相册、中文语音、相机麦克风权限、分享、返回键和自更新。
package app.joshlabs.paidao

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.provider.MediaStore
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.util.Log
import android.view.KeyEvent
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStream
import java.util.Locale
import java.util.UUID

/**
 * 拍到 Android host. The web app is served from https://appassets.androidplatform.net/assets/web/
 * (WebViewAssetLoader: real https origin, so the camera, ES modules and IndexedDB work as in a
 * browser) out of PackStore: the copy inside the APK, or a newer one it downloaded. So the app
 * opens instantly and offline, and screen changes arrive without a new APK.
 *
 * The page talks to native through `window.PaidaoNative` (web/native.js).
 */
class MainActivity : ComponentActivity() {
    companion object {
        private const val LOCAL_ASSET_HOST = "appassets.androidplatform.net"
        private const val APP_ENTRY_URL = "https://appassets.androidplatform.net/assets/web/index.html"
        private const val BOOT_WATCHDOG_START_MS = 10_000L
        private const val BOOT_WATCHDOG_FINISH_MS = 5_000L
        private const val DARKROOM = 0xFF0D0D0C.toInt()

        @Volatile var visible = false
    }

    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private var bootWatchdog: Runnable? = null
    private var pendingPermission: PermissionRequest? = null
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    @Volatile private var shutterKeys = false

    private val packStore by lazy { PackStore(this) }
    private val updater by lazy { AppUpdater(this) }
    private val camera by lazy { NativeCamera(this) }

    private val phone by lazy { PhoneLibrary(this) }
    private val askPhone = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        web.evaluateJavascript("window.__paidaoPhone && window.__paidaoPhone('${phone.access().replace("ask", "no")}')", null)
    }

    private val loader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/web/", packStore)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
    }

    private val periodicPackPoll = object : Runnable {
        override fun run() {
            checkPack()
            if (::web.isInitialized) web.postDelayed(this, 30 * 60 * 1000L)
        }
    }

    private val askPermissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        pendingPermission?.let { grantAllowed(it) }
        pendingPermission = null
    }

    // <input type="file"> in the web app (importing a Lightroom preset) opens the system file
    // picker. The page reads the chosen files itself; nothing is copied or uploaded here.
    private var fileChooser: ValueCallback<Array<Uri>>? = null
    private val pickFiles = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        fileChooser?.onReceiveValue(if (uris.isNullOrEmpty()) null else uris.toTypedArray())
        fileChooser = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Edge to edge (always on from Android 15): the page sits between the system bars,
        // and the bars take the page's colour (setBars).
        WindowCompat.setDecorFitsSystemWindows(window, false)
        root = FrameLayout(this).apply { setBackgroundColor(DARKROOM) }
        web = WebView(this).apply { setBackgroundColor(DARKROOM) }
        root.addView(web, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        setContentView(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setBars(DARKROOM, false)

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true // album (IndexedDB) and settings stay in the app's private storage
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            userAgentString = "$userAgentString PaidaoAndroid/${BuildConfig.VERSION_NAME}"
        }
        web.addJavascriptInterface(Bridge(), "PaidaoNative")
        camera.attach(web, "https://$LOCAL_ASSET_HOST")
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread { handlePermission(request) }
            }

            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
                fileChooser?.onReceiveValue(null) // an earlier picker that never answered
                fileChooser = callback
                return try {
                    pickFiles.launch(arrayOf("*/*")) // preset files have no usable type, so show everything
                    true
                } catch (e: Exception) { // this phone has no file picker
                    fileChooser = null
                    false
                }
            }
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (request.url.host == LOCAL_ASSET_HOST && request.url.path == PhoneLibrary.PATH) phone.picture(request.url)
                else loader.shouldInterceptRequest(request.url)

            override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                camera.close() // the page that was using it is gone
                shutterKeys = false
                if (url?.contains(LOCAL_ASSET_HOST) == true) armBootWatchdog(BOOT_WATCHDOG_START_MS)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                if (url?.contains(LOCAL_ASSET_HOST) == true && packStore.hasPendingTrial) armBootWatchdog(BOOT_WATCHDOG_FINISH_MS)
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                super.onReceivedError(view, request, error)
                if (request.isForMainFrame && packStore.hasPendingTrial) triggerPendingRollback("main_frame_error")
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                cancelBootWatchdog()
                if (packStore.hasPendingTrial) packStore.quarantinePendingAndRollback("render_process_gone")
                if (!isFinishing && !isDestroyed) recreate()
                return true
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url ?: return false
                if (uri.scheme.equals("https", true) && uri.host.equals(LOCAL_ASSET_HOST, true)) return false
                if (uri.scheme == "http" || uri.scheme == "https") runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
                return true
            }
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        tts = TextToSpeech(this) { status ->
            if (status != TextToSpeech.SUCCESS) return@TextToSpeech
            val t = tts ?: return@TextToSpeech
            var r = t.setLanguage(Locale.SIMPLIFIED_CHINESE)
            if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) r = t.setLanguage(Locale.CHINESE)
            t.setSpeechRate(1.08f)
            ttsReady = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED
        }

        // Back steps through the app's own screens; on the camera it leaves the app.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                web.evaluateJavascript("(window.__paidaoBack ? window.__paidaoBack() : false)") { v ->
                    if (v != "true") moveTaskToBack(true)
                }
            }
        })

        armBootWatchdog(BOOT_WATCHDOG_START_MS)
        web.loadUrl(APP_ENTRY_URL)
        web.postDelayed(periodicPackPoll, 1500)
    }

    /** While the page shows the camera, the volume keys (and a camera key) are its shutter: pressed and let go, so holding one is 连拍 as on the screen. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val shutter = event.keyCode == KeyEvent.KEYCODE_VOLUME_UP || event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN || event.keyCode == KeyEvent.KEYCODE_CAMERA
        if (!shutter || !shutterKeys) return super.dispatchKeyEvent(event)
        if (event.repeatCount == 0) web.evaluateJavascript("window.__paidaoShutter && window.__paidaoShutter(${event.action == KeyEvent.ACTION_DOWN})", null)
        return true
    }

    override fun onResume() {
        super.onResume()
        visible = true
        web.onResume()
        checkPack()
        if (BuildConfig.ENABLE_SELF_UPDATE) updater.onForeground()
    }

    override fun onPause() {
        visible = false
        camera.close()
        web.onPause()
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        if (BuildConfig.ENABLE_SELF_UPDATE) updater.onBackground()
    }

    override fun onDestroy() {
        cancelBootWatchdog()
        camera.destroy()
        if (::web.isInitialized) {
            web.removeCallbacks(periodicPackPoll)
            web.destroy()
        }
        tts?.shutdown()
        super.onDestroy()
    }

    // ---------------------------------------------------------------- web layer updates

    /** A newer web bundle is staged: tell the page; it reloads when nothing is in progress. */
    private fun checkPack() {
        packStore.maybeCheck { res ->
            if (res.optString("status") == "applied" && ::web.isInitialized) {
                web.evaluateJavascript("window.__paidaoPackReady && window.__paidaoPackReady()", null)
            }
        }
    }

    private fun armBootWatchdog(timeoutMs: Long) {
        cancelBootWatchdog()
        if (!packStore.hasPendingTrial || !::web.isInitialized) return
        packStore.markPendingBootStarted()
        val task = Runnable { triggerPendingRollback("boot_timeout_${timeoutMs}ms") }
        bootWatchdog = task
        web.postDelayed(task, timeoutMs)
    }

    private fun cancelBootWatchdog() {
        bootWatchdog?.let { if (::web.isInitialized) web.removeCallbacks(it) }
        bootWatchdog = null
    }

    private fun triggerPendingRollback(reason: String) {
        cancelBootWatchdog()
        packStore.quarantinePendingAndRollback(reason) ?: return
        if (!isFinishing && !isDestroyed && ::web.isInitialized) web.loadUrl(APP_ENTRY_URL)
    }

    // ---------------------------------------------------------------- camera / microphone for the page

    private fun handlePermission(request: PermissionRequest) {
        val need = request.resources.mapNotNull {
            when (it) {
                PermissionRequest.RESOURCE_VIDEO_CAPTURE -> Manifest.permission.CAMERA
                PermissionRequest.RESOURCE_AUDIO_CAPTURE -> Manifest.permission.RECORD_AUDIO
                else -> null
            }
        }
        val missing = need.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) { grantAllowed(request); return }
        pendingPermission?.deny()
        pendingPermission = request
        askPermissions.launch(missing.toTypedArray())
    }

    private fun grantAllowed(request: PermissionRequest) {
        val ok = request.resources.filter {
            (it == PermissionRequest.RESOURCE_VIDEO_CAPTURE && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) ||
                (it == PermissionRequest.RESOURCE_AUDIO_CAPTURE && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
        }
        if (ok.isEmpty()) request.deny() else request.grant(ok.toTypedArray())
    }

    // ---------------------------------------------------------------- system bars, screen

    private fun setBars(color: Int, darkIcons: Boolean) {
        runOnUiThread {
            root.setBackgroundColor(color)
            web.setBackgroundColor(color)
            WindowCompat.getInsetsController(window, window.decorView).apply {
                isAppearanceLightStatusBars = darkIcons
                isAppearanceLightNavigationBars = darkIcons
            }
        }
    }

    // ---------------------------------------------------------------- window.PaidaoNative

    private class Saving(val uri: Uri, val out: OutputStream)

    inner class Bridge {
        private val saving = HashMap<String, Saving>()

        @JavascriptInterface
        fun info(): String = JSONObject()
            .put("versionName", BuildConfig.VERSION_NAME)
            .put("versionCode", BuildConfig.VERSION_CODE)
            .put("sdk", android.os.Build.VERSION.SDK_INT)
            .put("bundleId", packStore.currentBundleId)
            .toString()

        /** The page started fine: a newly downloaded web bundle becomes the one to keep. */
        @JavascriptInterface
        fun bootHealthy(bundleId: String?) {
            runOnUiThread {
                cancelBootWatchdog()
                packStore.confirmBootHealthy(bundleId ?: "")
            }
        }

        /**
         * The phone's real lenses, for the focal lengths on the zoom buttons (core/lens.js): every
         * camera the page can open, by the number in its label ("camera2 0, facing back"), with
         * focal length and sensor size in mm. `lenses` = the lenses a camera switches between by
         * itself while zooming. Raw numbers only; the page does the sums. Needs no permission.
         */
        @JavascriptInterface
        fun cameras(): String = runCatching {
            val m = getSystemService(CameraManager::class.java)
            fun optics(c: CameraCharacteristics): JSONObject? {
                val f = c.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return null
                val s = c.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE) ?: return null
                return JSONObject().put("f", f.toDouble()).put("w", s.width.toDouble()).put("h", s.height.toDouble())
            }
            val out = JSONArray()
            for (id in m.cameraIdList) {
                val c = m.getCameraCharacteristics(id)
                val o = optics(c) ?: continue
                val inner = JSONArray()
                for (p in c.physicalCameraIds) runCatching { optics(m.getCameraCharacteristics(p)) }.getOrNull()?.let { inner.put(it) }
                val facing = if (c.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT) "user" else "environment"
                out.put(o.put("id", id).put("facing", facing).put("lenses", inner))
            }
            out.toString()
        }.getOrDefault("[]")

        // ---- the phone's gallery (DCIM/拍到), written in pieces ----
        @JavascriptInterface
        @Synchronized
        fun saveBegin(name: String, mime: String?): String = try {
            val video = mime?.startsWith("video/") == true
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, "DCIM/拍到")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val collection = if (video) MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            else MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            begin(collection, values)
        } catch (e: Exception) {
            ""
        }

        /**
         * A file that is not a picture (an exported preset): into the phone's Download/拍到, which the
         * gallery does not take. Written and finished like a gallery file (saveChunk, saveEnd).
         */
        @JavascriptInterface
        @Synchronized
        fun downloadBegin(name: String): String = try {
            // the type the phone knows for this ending, else none: given any other, the phone adds an ending of its own to the name
            val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase(Locale.ROOT))
            begin(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                put(MediaStore.MediaColumns.MIME_TYPE, type ?: "application/octet-stream")
                put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/拍到")
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            })
        } catch (e: Exception) {
            ""
        }

        private fun begin(collection: Uri, values: ContentValues): String {
            val uri = contentResolver.insert(collection, values)
            val out = uri?.let { contentResolver.openOutputStream(it) }
            if (uri == null || out == null) {
                uri?.let { contentResolver.delete(it, null, null) }
                return ""
            }
            val id = UUID.randomUUID().toString()
            saving[id] = Saving(uri, out)
            return id
        }

        @JavascriptInterface
        @Synchronized
        fun saveChunk(id: String, base64: String): Boolean {
            val s = saving[id] ?: return false
            return runCatching { s.out.write(Base64.decode(base64, Base64.NO_WRAP)) }.isSuccess
        }

        @JavascriptInterface
        @Synchronized
        fun saveEnd(id: String): String {
            val s = saving.remove(id) ?: return ""
            return try {
                s.out.close()
                contentResolver.update(s.uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
                s.uri.toString()
            } catch (e: Exception) {
                runCatching { contentResolver.delete(s.uri, null, null) }
                ""
            }
        }

        @JavascriptInterface
        @Synchronized
        fun saveAbort(id: String) {
            val s = saving.remove(id) ?: return
            runCatching { s.out.close() }
            runCatching { contentResolver.delete(s.uri, null, null) }
        }

        /** Into the phone's bin, or back out. The app made these files itself, so Android does not ask. */
        @JavascriptInterface
        @Synchronized
        fun galleryTrash(uri: String, trash: Boolean): String = try {
            val u = Uri.parse(uri)
            if (u.scheme != "content" || u.authority != MediaStore.AUTHORITY) ""
            else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                if (!trash) "" else { contentResolver.delete(u, null, null); "deleted" }
            } else {
                val all = Bundle().apply { putInt(MediaStore.QUERY_ARG_MATCH_TRASHED, MediaStore.MATCH_INCLUDE) }
                val there = contentResolver.query(u, arrayOf(MediaStore.MediaColumns._ID), all, null)?.use { it.count > 0 } ?: false
                val values = ContentValues().apply { put(MediaStore.MediaColumns.IS_TRASHED, if (trash) 1 else 0) }
                if (!there) { if (trash) "gone" else "" }
                else if (contentResolver.update(u, values, all) < 1) ""
                else if (trash) "trashed" else "restored"
            }
        } catch (e: Exception) {
            Log.w("PaidaoGallery", "trash=$trash failed", e)
            ""
        }

        /** The file of exactly this name in DCIM/拍到 (only this app's own files are visible to it). */
        @JavascriptInterface
        fun galleryFind(name: String): String = runCatching {
            val video = name.endsWith(".mp4") || name.endsWith(".webm")
            val c = if (video) MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            else MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            contentResolver.query(
                c, arrayOf(MediaStore.MediaColumns._ID),
                "${MediaStore.MediaColumns.DISPLAY_NAME} = ? AND ${MediaStore.MediaColumns.RELATIVE_PATH} = ?", arrayOf(name, "DCIM/拍到/"), null,
            )?.use { if (it.count == 1 && it.moveToFirst()) ContentUris.withAppendedId(c, it.getLong(0)).toString() else "" } ?: ""
        }.getOrDefault("")

        @JavascriptInterface
        fun share(uri: String, mime: String) {
            runOnUiThread {
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = mime
                    putExtra(Intent.EXTRA_STREAM, Uri.parse(uri))
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                runCatching { startActivity(Intent.createChooser(send, "分享")) }
            }
        }

        // ---- 手机相册: the phone's own photos, only to look at and to copy from (PhoneLibrary.kt) ----
        /** "all", "some" (only the ones the owner picked) or "ask". */
        @JavascriptInterface
        fun phoneAccess(): String = phone.access()

        /** Asks the owner; the answer comes to window.__paidaoPhone("all" | "some" | "no"). */
        @JavascriptInterface
        fun phoneAsk() { runOnUiThread { askPhone.launch(phone.permissions) } }

        /** The page of this app in the phone's settings, once Android does not ask any more. */
        @JavascriptInterface
        fun phoneSettings() {
            runOnUiThread { runCatching { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) } }
        }

        @JavascriptInterface
        fun phoneAlbums(): String = phone.albums()

        @JavascriptInterface
        fun phoneList(album: String, from: Int, count: Int): String = phone.list(album, from, count)

        // ---- voice ----
        @JavascriptInterface
        fun ttsReady(): Boolean = ttsReady

        @JavascriptInterface
        fun speak(text: String) {
            if (ttsReady) tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "tip")
        }

        @JavascriptInterface
        fun stopSpeaking() {
            if (ttsReady) tts?.stop()
        }

        // ---- screen ----
        @JavascriptInterface
        fun keepScreenOn(on: Boolean) {
            runOnUiThread { web.keepScreenOn = on }
        }

        /** The page shows the camera: the volume keys are its shutter now (window.__paidaoShutter). */
        @JavascriptInterface
        fun shutterKeys(on: Boolean) {
            shutterKeys = on
        }

        @JavascriptInterface
        fun setBars(color: String, darkIcons: Boolean) {
            runCatching { this@MainActivity.setBars(Color.parseColor(color), darkIcons) }
        }

        @JavascriptInterface
        fun vibrate(ms: Int) {
            getSystemService(Vibrator::class.java)?.vibrate(VibrationEffect.createOneShot(ms.coerceIn(1, 500).toLong(), VibrationEffect.DEFAULT_AMPLITUDE))
        }

        /** Recording / saving / camera open: hold back installing an app update. */
        @JavascriptInterface
        fun setBusy(busy: Boolean) {
            updater.busy = busy
        }
    }
}
