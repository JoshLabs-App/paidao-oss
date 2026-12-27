// 用途：安卓外壳自更新：静默检查 pd.joshlabs.app/android/latest.json，下载新 APK（GitHub Releases）、校验 SHA-256，离开 App 时无感安装。
package app.joshlabs.paidao

import android.app.Activity
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Sideload self-update, like the other JoshLabs apps (latest.json written by
 * scripts/publish-android.sh, the APK on GitHub Releases), but without asking: 拍到's updates
 * are meant to be unnoticed.
 *
 * On resume, at most every 6 hours: read latest.json. If its versionCode is newer, download the
 * APK in the background and check its sha256. Install it when the owner leaves the app and
 * nothing is being recorded or saved. On Android 12+ the install is silent once this app is the
 * installer of record (from the first self-update on); otherwise Android asks once, and that
 * confirmation is shown the next time the app is in front.
 *
 * Only native changes need a new APK; the screens update through PackStore.
 */
class AppUpdater(private val activity: Activity) {
    companion object {
        const val LATEST_URL = "https://pd.joshlabs.app/android/latest.json"
        private const val PREFS = "paidao.update"
        private const val CHECK_EVERY_MS = 6 * 60 * 60 * 1000L
        private const val TAG = "PaidaoUpdater"

        /** Confirmation screen Android asked for; shown the next time the app is in front. */
        @Volatile var confirm: Intent? = null
    }

    private val prefs = activity.getSharedPreferences(PREFS, Activity.MODE_PRIVATE)
    @Volatile var busy = false
    @Volatile private var ready: File? = null
    @Volatile private var checking = false

    val currentCode: Long
        get() {
            val info = activity.packageManager.getPackageInfo(activity.packageName, 0)
            return info.longVersionCode
        }

    /** From onResume. */
    fun onForeground() {
        confirm?.let { c ->
            confirm = null
            runCatching { activity.startActivity(c.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            return
        }
        if (System.currentTimeMillis() - prefs.getLong("lastCheck", 0) >= CHECK_EVERY_MS) check()
    }

    /** From onStop: the owner left the app. */
    fun onBackground() {
        val apk = ready
        if (apk != null && !busy) install(apk)
    }

    private fun check() {
        if (checking) return
        checking = true
        Thread {
            try {
                val latest = JSONObject(httpGet("$LATEST_URL?t=${System.currentTimeMillis()}").decodeToString())
                prefs.edit().putLong("lastCheck", System.currentTimeMillis()).apply()
                val code = latest.optLong("versionCode", 0)
                if (code <= currentCode) return@Thread
                val expected = latest.optString("sha256").lowercase()
                val url = latest.optString("downloadUrl")
                if (expected.length != 64 || url.isEmpty()) return@Thread
                val dir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val apk = File(dir, "paidao-$code.apk")
                if (!apk.isFile || sha256Hex(apk.readBytes()) != expected) {
                    dir.listFiles()?.forEach { it.delete() }
                    val bytes = httpGet(url)
                    if (sha256Hex(bytes) != expected) throw IllegalStateException("安装包校验不一致")
                    apk.writeBytes(bytes)
                }
                Log.i(TAG, "update $code ready")
                ready = apk
                if (!MainActivity.visible && !busy) install(apk)
            } catch (e: Exception) {
                Log.w(TAG, "update check failed: ${e.message}") // offline: try again next time
            } finally {
                checking = false
            }
        }.start()
    }

    @Synchronized
    private fun install(apk: File) {
        if (ready != apk) return
        ready = null
        try {
            val pi = activity.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(activity.packageName)
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            val id = pi.createSession(params)
            pi.openSession(id).use { s ->
                s.openWrite("paidao.apk", 0, apk.length()).use { out ->
                    apk.inputStream().use { it.copyTo(out, 65536) }
                    s.fsync(out)
                }
                val done = Intent(activity, InstallReceiver::class.java)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
                s.commit(PendingIntent.getBroadcast(activity, id, done, flags).intentSender)
            }
        } catch (e: Exception) {
            Log.w(TAG, "install failed: ${e.message}")
            ready = apk // try again the next time the owner leaves the app
        }
    }

    private fun httpGet(url: String): ByteArray {
        var current = url
        repeat(5) {
            val conn = URL(current).openConnection() as HttpURLConnection
            conn.connectTimeout = 10_000
            conn.readTimeout = 60_000
            conn.useCaches = false
            conn.instanceFollowRedirects = false
            conn.setRequestProperty("Cache-Control", "no-cache")
            try {
                val code = conn.responseCode
                if (code in 300..399) { // GitHub Releases redirects to its CDN
                    current = URL(URL(current), conn.getHeaderField("Location") ?: throw IllegalStateException("HTTP $code")).toString()
                    return@repeat
                }
                if (code != 200) throw IllegalStateException("HTTP $code")
                return conn.inputStream.use { it.readBytes() }
            } finally {
                conn.disconnect()
            }
        }
        throw IllegalStateException("too many redirects")
    }

    private fun sha256Hex(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
}
