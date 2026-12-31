package com.xiaowang.jizhang;

import android.content.Context;
import android.content.Intent;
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

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 应用内自更新：
 * 1) fetchText：原生发起 HTTPS 请求读取 version.json（WebView 的 fetch 受 CORS 限制，
 *    下载站不返回 Access-Control-Allow-Origin，因此在原生侧请求）；
 * 2) download / getDownloadStatus / install：应用内线程下载 APK 并调用系统安装器覆盖安装。
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private static final String APK_NAME = "xiaowang-jizhang-update.apk";
    private static final String TMP_NAME = "xiaowang-jizhang-update.apk.part";
    private static final int CONNECT_TIMEOUT = 15000;
    private static final int READ_TIMEOUT = 30000;

    /** 下载状态：0=空闲/进行中 1=完成 2=失败 3=暂停 */
    private volatile int dlState = 0;
    private volatile long dlDone = 0;
    private volatile long dlTotal = 0;
    private volatile String dlError = "";
    private volatile boolean dlRunning = false;
    private Thread dlThread;

    private File apkFile() {
        File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return dir == null ? null : new File(dir, APK_NAME);
    }

    private File tmpFile() {
        File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return dir == null ? null : new File(dir, TMP_NAME);
    }

    private void resolveOnUi(PluginCall call, JSObject res) {
        if (getActivity() == null) { call.resolve(res); return; }
        getActivity().runOnUiThread(() -> call.resolve(res));
    }

    private void rejectOnUi(PluginCall call, String msg) {
        if (getActivity() == null) { call.reject(msg); return; }
        getActivity().runOnUiThread(() -> call.reject(msg));
    }

    private static HttpURLConnection open(String urlStr) throws IOException {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(CONNECT_TIMEOUT);
        conn.setReadTimeout(READ_TIMEOUT);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("Accept", "*/*");
        conn.setRequestProperty("User-Agent", "XiaoWangJiZhang-Android");
        conn.setRequestProperty("Cache-Control", "no-cache");
        return conn;
    }

    /** 原生 GET 文本（用于读取 version.json / 下载站首页），绕过 WebView 的 CORS 限制 */
    @PluginMethod
    public void fetchText(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("地址无效");
            return;
        }
        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = open(url);
                int status = conn.getResponseCode();
                InputStream is = status >= 200 && status < 400 ? conn.getInputStream() : conn.getErrorStream();
                StringBuilder sb = new StringBuilder();
                if (is != null) {
                    try (BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8))) {
                        char[] buf = new char[4096];
                        int n;
                        while ((n = br.read(buf)) > 0) {
                            sb.append(buf, 0, n);
                            if (sb.length() > 512 * 1024) break;
                        }
                    }
                }
                JSObject res = new JSObject()
                        .put("status", status)
                        .put("ok", status >= 200 && status < 300)
                        .put("body", sb.toString());
                resolveOnUi(call, res);
            } catch (Exception e) {
                rejectOnUi(call, e.getMessage() == null ? "网络请求失败" : e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("下载地址无效");
            return;
        }
        Context ctx = getContext();
        final File apk = apkFile();
        final File tmp = tmpFile();
        if (apk == null || tmp == null) {
            call.reject("存储不可用");
            return;
        }
        if (dlRunning) {
            // 已有下载任务，直接复用
            call.resolve(new JSObject().put("downloadId", 1));
            return;
        }

        // 清理旧包，避免安装到上一版
        if (apk.exists()) apk.delete();
        if (tmp.exists()) tmp.delete();
        dlState = 0;
        dlDone = 0;
        dlTotal = 0;
        dlError = "";
        dlRunning = true;

        dlThread = new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                conn = open(url);
                int status = conn.getResponseCode();
                if (status != 200) throw new IOException("服务器返回 " + status);
                dlTotal = conn.getContentLength();
                try (InputStream is = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[16 * 1024];
                    int n;
                    while ((n = is.read(buf)) > 0) {
                        fos.write(buf, 0, n);
                        dlDone += n;
                    }
                    fos.flush();
                }
                if (tmp.length() < 1024) throw new IOException("安装包内容异常");
                if (apk.exists()) apk.delete();
                if (!tmp.renameTo(apk)) throw new IOException("保存安装包失败");
                dlState = 1;
            } catch (Exception e) {
                dlError = e.getMessage() == null ? "下载失败" : e.getMessage();
                dlState = 2;
                if (tmp.exists()) tmp.delete();
            } finally {
                if (conn != null) conn.disconnect();
                dlRunning = false;
            }
        }, "apk-download");
        dlThread.start();
        call.resolve(new JSObject().put("downloadId", 1));
    }

    /** 查询下载进度：status 0=进行中 1=完成 2=失败 3=暂停 */
    @PluginMethod
    public void getDownloadStatus(PluginCall call) {
        int state = dlState;
        if (state == 0 && !dlRunning) state = 0;
        int progress = dlTotal > 0 ? (int) Math.min(100, dlDone * 100L / dlTotal) : 0;
        JSObject res = new JSObject()
                .put("status", state)
                .put("progress", Math.max(0, progress))
                .put("bytesDownloaded", dlDone)
                .put("totalBytes", dlTotal)
                .put("error", dlError);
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
