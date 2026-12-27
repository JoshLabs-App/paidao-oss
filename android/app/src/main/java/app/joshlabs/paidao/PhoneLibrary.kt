// 用途：手机相册：把手机里所有照片（含文件夹）列给网页，并按需给出小图、大图和原片。只读，不改手机里的照片。
package app.joshlabs.paidao

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Log
import android.util.Size
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import kotlin.math.max

/** The same answers as the iPhone's PhoneLibrary.swift. Called on the page's own threads, never on the main one. */
class PhoneLibrary(private val app: Context) {
    companion object {
        /** https://appassets…/phone/pic?id=<MediaStore id>&s=<long side in pixels; 0 = the photo itself, for editing> */
        const val PATH = "/phone/pic"
        /** The editor works on no more than this (web/import.js IMPORT_LONG). */
        private const val LONG = 4096
        private val KEEP = arrayOf( // when and how it was taken; not where
            ExifInterface.TAG_DATETIME, ExifInterface.TAG_DATETIME_ORIGINAL, ExifInterface.TAG_OFFSET_TIME_ORIGINAL, ExifInterface.TAG_MAKE, ExifInterface.TAG_MODEL,
            ExifInterface.TAG_EXPOSURE_TIME, ExifInterface.TAG_F_NUMBER, ExifInterface.TAG_ISO_SPEED_RATINGS, ExifInterface.TAG_FOCAL_LENGTH, ExifInterface.TAG_FOCAL_LENGTH_IN_35MM_FILM,
        )
    }

    private class Photo(val id: Long, val taken: Long, val bucket: String, val folder: String)

    private val all: Uri = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL) // the memory card too
    @Volatile private var found: List<Photo> = emptyList()

    val permissions: Array<String> = when {
        Build.VERSION.SDK_INT >= 34 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES)
        else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    private fun has(p: String) = app.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
    fun access(): String = when {
        has(permissions[0]) -> "all"
        permissions.size > 1 && has(permissions[1]) -> "some"
        else -> "ask"
    }

    /** Looks again. Sorted here: a picture that was only received has no time it was taken, and then the file's own counts. */
    private fun look() {
        val m = MediaStore.Images.Media._ID; val list = ArrayList<Photo>()
        val columns = arrayOf(m, MediaStore.Images.Media.DATE_TAKEN, MediaStore.Images.Media.DATE_MODIFIED, MediaStore.Images.Media.BUCKET_ID, MediaStore.Images.Media.BUCKET_DISPLAY_NAME)
        app.contentResolver.query(all, columns, null, null, null)?.use { c ->
            while (c.moveToNext()) {
                val taken = c.getLong(1)
                list.add(Photo(c.getLong(0), if (taken > 0) taken else c.getLong(2) * 1000, c.getString(3) ?: "", c.getString(4) ?: ""))
            }
        }
        found = list.sortedWith(compareByDescending<Photo> { it.taken }.thenByDescending { it.id })
    }

    /** [{id, name, n}], the largest first. All photos together are the page's own first entry. */
    fun albums(): String = if (access() == "ask") "[]" else runCatching {
        look()
        val out = JSONArray()
        found.filter { it.folder.isNotEmpty() }.groupBy { it.bucket }.values.sortedByDescending { it.size }
            .forEach { out.put(JSONObject().put("id", it[0].bucket).put("name", it[0].folder).put("n", it.size)) }
        out.toString()
    }.getOrElse { Log.w("PaidaoPhone", "albums", it); "[]" }

    /** [{id, t: taken, in ms}], newest first. from == 0 looks again; the pages after it stay with what was found then. */
    fun list(album: String, from: Int, count: Int): String = if (access() == "ask") "[]" else runCatching {
        if (from == 0) look()
        val out = JSONArray()
        (if (album.isEmpty()) found else found.filter { it.bucket == album }).drop(max(0, from)).take(count)
            .forEach { out.put(JSONObject().put("id", it.id.toString()).put("t", it.taken)) }
        out.toString()
    }.getOrElse { Log.w("PaidaoPhone", "list", it); "[]" }

    fun picture(url: Uri): WebResourceResponse = try {
        val uri = ContentUris.withAppendedId(all, url.getQueryParameter("id")!!.toLong())
        val side = url.getQueryParameter("s")?.toIntOrNull() ?: 0
        when {
            side in 1..600 -> answer(jpeg(app.contentResolver.loadThumbnail(uri, Size(side, side), null), 85))
            side > 600 -> answer(jpeg(decode(uri, side), 88))
            else -> whole(uri)
        }
    } catch (e: Throwable) { // also: not enough memory for this one
        Log.w("PaidaoPhone", "picture", e)
        WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    private fun answer(body: InputStream, name: String = "") =
        WebResourceResponse("image/jpeg", null, 200, "OK", mapOf("Cache-Control" to "no-store", "X-Name" to Uri.encode(name)), body)

    private fun jpeg(b: Bitmap, quality: Int): InputStream {
        val out = ByteArrayOutputStream()
        b.compress(Bitmap.CompressFormat.JPEG, quality, out)
        b.recycle()
        return ByteArrayInputStream(out.toByteArray())
    }

    /** Upright, in the colours a page draws in. */
    private fun decode(uri: Uri, long: Int): Bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(app.contentResolver, uri)) { d, info, _ ->
        val k = long.toDouble() / max(info.size.width, info.size.height)
        if (k < 1) d.setTargetSize(max(1, (info.size.width * k).toInt()), max(1, (info.size.height * k).toInt()))
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        d.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
    }

    /** A JPEG that is not too large goes over as it is; HEIC, RAW and very large ones become a JPEG. */
    private fun whole(uri: Uri): WebResourceResponse {
        var name = ""; var type = ""; var long = 0
        app.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.MIME_TYPE, MediaStore.MediaColumns.WIDTH, MediaStore.MediaColumns.HEIGHT), null, null, null)?.use {
            if (it.moveToFirst()) { name = it.getString(0) ?: ""; type = it.getString(1) ?: ""; long = max(it.getInt(2), it.getInt(3)) }
        }
        if (type == "image/jpeg" && long in 1..LONG) return answer(app.contentResolver.openInputStream(uri)!!, name)
        val file = File.createTempFile("phone", ".jpg", app.cacheDir)
        try {
            val b = decode(uri, LONG)
            file.outputStream().use { b.compress(Bitmap.CompressFormat.JPEG, 95, it) }
            b.recycle()
            runCatching { // a PNG has none
                val from = app.contentResolver.openInputStream(uri)!!.use { ExifInterface(it) }
                val to = ExifInterface(file.path)
                for (t in KEEP) from.getAttribute(t)?.let { to.setAttribute(t, it) }
                to.saveAttributes()
            }
            return answer(ByteArrayInputStream(file.readBytes()), name)
        } finally { file.delete() }
    }
}
