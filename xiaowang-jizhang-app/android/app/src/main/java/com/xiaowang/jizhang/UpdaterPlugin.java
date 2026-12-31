package com.xiaowang.jizhang;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

/** 应用内自更新：下载下载站 APK 并调用系统安装器覆盖安装 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private static final String APK_NAME = "xiaowang-jizhang-update.apk";
    private DownloadManager downloadManager;
    private long lastDownloadId = -1;

    private File apkFile() {
        File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return dir == null ? null : new File(dir, APK_NAME);
    }

    @PluginMethod
    public void download(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("下载地址无效");
            return;
        }
        Context ctx = getContext();
        downloadManager = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        if (downloadManager == null) {
            call.reject("系统下载服务不可用");
            return;
        }

        // 清理旧包，避免安装到上一版
        File apk = apkFile();
        if (apk != null && apk.exists()) {
            apk.delete();
        }

        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
        req.setTitle("小王记账更新");
        req.setDescription("正在下载最新安装包…");
        req.setMimeType("application/vnd.android.package-archive");
        req.setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, APK_NAME);
        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE);
        req.setAllowedOverMetered(true);
        req.setAllowedOverRoaming(true);

        try {
            lastDownloadId = downloadManager.enqueue(req);
        } catch (Exception e) {
            call.reject("下载启动失败：" + e.getMessage());
            return;
        }
        call.resolve(new JSObject().put("downloadId", lastDownloadId));
    }

    /** 查询下载进度：status 0=进行中 1=完成 2=失败 3=暂停 */
    @PluginMethod
    public void getDownloadStatus(PluginCall call) {
        long id = call.getLong("downloadId", lastDownloadId);
        if (downloadManager == null) {
            downloadManager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        }
        JSObject res = new JSObject().put("status", -1).put("progress", 0)
                .put("bytesDownloaded", 0).put("totalBytes", 0);
        if (downloadManager != null && id >= 0) {
            DownloadManager.Query q = new DownloadManager.Query();
            q.setFilterById(id);
            Cursor c = downloadManager.query(q);
            if (c != null && c.moveToFirst()) {
                int status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                long total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                long done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                int progress = total > 0 ? (int) (done * 100L / total) : 0;
                int mapped = status == DownloadManager.STATUS_SUCCESSFUL ? 1
                        : status == DownloadManager.STATUS_FAILED ? 2
                        : status == DownloadManager.STATUS_PAUSED ? 3 : 0;
                res.put("status", mapped)
                        .put("progress", Math.min(100, Math.max(0, progress)))
                        .put("bytesDownloaded", done)
                        .put("totalBytes", total);
            }
            c.close();
        }
        call.resolve(res);
    }

    /** 安装已下载完成的 APK（需与当前版本同一签名，可无缝覆盖安装） */
    @PluginMethod
    public void install(PluginCall call) {
        Context ctx = getContext();
        File apk = apkFile();
        if (apk == null || !apk.exists() || apk.length() < 1024) {
            call.reject("安装包尚未下载完成，请重新下载");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + ctx.getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(settings);
            call.reject("需要开启「允许安装未知应用」权限，开启后返回点「立即安装」");
            return;
        }
        Uri uri = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                ? FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk)
                : Uri.fromFile(apk);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        ctx.startActivity(intent);
        call.resolve(new JSObject().put("ok", true));
    }
}
