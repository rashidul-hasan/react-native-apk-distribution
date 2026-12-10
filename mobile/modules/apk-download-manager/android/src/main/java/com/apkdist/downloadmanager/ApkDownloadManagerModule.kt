package com.apkdist.downloadmanager

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class ApkDownloadManagerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val downloadManager: DownloadManager
    get() = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

  private fun getDownloadsDir(): File {
    val dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
      ?: throw IllegalStateException("External downloads directory is unavailable.")
    if (!dir.exists()) {
      dir.mkdirs()
    }
    return dir
  }

  private fun safeFilename(filename: String): String {
    return File(filename).name
  }

  override fun definition() = ModuleDefinition {
    Name("ApkDownloadManager")

    AsyncFunction("enqueueDownload") { url: String, token: String, filename: String, title: String, description: String ->
      val cleanName = safeFilename(filename)
      val dir = getDownloadsDir()
      val existing = File(dir, cleanName)
      if (existing.exists()) {
        existing.delete()
      }

      val request = DownloadManager.Request(Uri.parse(url)).apply {
        addRequestHeader("Authorization", "Bearer $token")
        setTitle(title)
        setDescription(description)
        setMimeType("application/vnd.android.package-archive")
        setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
        setAllowedOverMetered(true)
        setAllowedOverRoaming(true)
        setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, cleanName)
      }

      val downloadId = downloadManager.enqueue(request)
      downloadId.toString()
    }

    AsyncFunction("getDownloadStatus") { downloadIdStr: String ->
      val id = downloadIdStr.toLongOrNull()
        ?: return@AsyncFunction mapOf("status" to "missing")

      val query = DownloadManager.Query().setFilterById(id)
      downloadManager.query(query)?.use { cursor ->
        if (!cursor.moveToFirst()) {
          return@AsyncFunction mapOf("status" to "missing")
        }

        val statusInt = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
        val downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
        val total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
        val reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
        val localUriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
        val localUri = if (localUriIdx >= 0) cursor.getString(localUriIdx) else null

        val statusStr = when (statusInt) {
          DownloadManager.STATUS_PENDING -> "pending"
          DownloadManager.STATUS_RUNNING -> "running"
          DownloadManager.STATUS_PAUSED -> "paused"
          DownloadManager.STATUS_SUCCESSFUL -> "successful"
          DownloadManager.STATUS_FAILED -> "failed"
          else -> "missing"
        }

        val contentUri = if (statusInt == DownloadManager.STATUS_SUCCESSFUL) {
          downloadManager.getUriForDownloadedFile(id)?.toString()
        } else {
          null
        }

        mapOf(
          "status" to statusStr,
          "bytesDownloaded" to downloaded.toDouble(),
          "totalBytes" to total.toDouble(),
          "reason" to reason,
          "localUri" to localUri,
          "contentUri" to contentUri
        )
      } ?: mapOf("status" to "missing")
    }

    AsyncFunction("cancelDownload") { downloadIdStr: String ->
      val id = downloadIdStr.toLongOrNull() ?: return@AsyncFunction false
      downloadManager.remove(id) > 0
    }

    AsyncFunction("installDownload") { downloadIdStr: String ->
      val id = downloadIdStr.toLongOrNull()
        ?: throw IllegalArgumentException("Invalid download ID.")

      val uri = downloadManager.getUriForDownloadedFile(id)
        ?: throw IllegalStateException("Downloaded APK file URI not available.")

      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }

    AsyncFunction("installLocalFile") { filename: String ->
      val file = File(getDownloadsDir(), safeFilename(filename))
      if (!file.exists()) {
        throw IllegalStateException("APK file is not downloaded on this device.")
      }

      val authority = "${context.packageName}.apkdist.fileprovider"
      val contentUri = FileProvider.getUriForFile(context, authority, file)

      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
      true
    }

    AsyncFunction("getLocalApkInfo") { filename: String ->
      val file = File(getDownloadsDir(), safeFilename(filename))
      mapOf(
        "exists" to file.exists(),
        "sizeBytes" to if (file.exists()) file.length().toDouble() else 0.0
      )
    }

    AsyncFunction("deleteLocalApk") { filename: String ->
      val file = File(getDownloadsDir(), safeFilename(filename))
      if (file.exists()) file.delete() else false
    }

    AsyncFunction("getLocalCacheSummary") {
      val dir = getDownloadsDir()
      val apks = dir.listFiles { f -> f.isFile && f.name.endsWith(".apk", ignoreCase = true) }
        ?: emptyArray()
      val totalBytes = apks.sumOf { it.length() }
      mapOf(
        "fileCount" to apks.size,
        "totalBytes" to totalBytes.toDouble(),
        "files" to apks.map { it.name }
      )
    }

    AsyncFunction("clearLocalCache") {
      val dir = getDownloadsDir()
      val apks = dir.listFiles { f -> f.isFile && f.name.endsWith(".apk", ignoreCase = true) }
        ?: emptyArray()
      var deleted = 0
      for (file in apks) {
        if (file.delete()) deleted += 1
      }
      deleted
    }
  }
}
