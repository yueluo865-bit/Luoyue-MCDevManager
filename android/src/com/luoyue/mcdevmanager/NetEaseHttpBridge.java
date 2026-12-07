package com.luoyue.mcdevmanager;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import java.io.OutputStream;

public class NetEaseHttpBridge {
    public static final String PREFS_NAME = "mcdev_prefs";
    public static final String KEY_NTES_SESS = "ntes_sess_token";
    public static final String KEY_SAVED_ACCOUNTS = "saved_accounts_json_v1";
    public static final String KEY_WEB_PREFS = "web_prefs_json_v1";

    private final MainActivity activity;
    private final SharedPreferences prefs;

    public NetEaseHttpBridge(MainActivity activity) {
        this.activity = activity;
        this.prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @JavascriptInterface
    public String getSavedToken() {
        return prefs.getString(KEY_NTES_SESS, "");
    }

    @JavascriptInterface
    public void saveToken(String token) {
        prefs.edit().putString(KEY_NTES_SESS, token == null ? "" : token.trim()).commit();
    }

    @JavascriptInterface
    public void clearToken() {
        prefs.edit().remove(KEY_NTES_SESS).commit();
    }

    @JavascriptInterface
    public String getSavedAccountsJson() {
        return prefs.getString(KEY_SAVED_ACCOUNTS, "");
    }

    @JavascriptInterface
    public void saveSavedAccountsJson(String json) {
        prefs.edit().putString(KEY_SAVED_ACCOUNTS, json == null ? "" : json).commit();
    }

    @JavascriptInterface
    public String getWebPrefsJson() {
        return prefs.getString(KEY_WEB_PREFS, "");
    }

    @JavascriptInterface
    public void saveWebPrefsJson(String json) {
        prefs.edit().putString(KEY_WEB_PREFS, json == null ? "" : json).commit();
    }

    @JavascriptInterface
    public String readOfficialCookie() {
        try {
            CookieManager cm = CookieManager.getInstance();
            String[] domains = new String[]{
                    "https://mcdev.webapp.163.com",
                    "https://mc-launcher.webapp.163.com",
                    "https://163.com"
            };
            String bestSess = "";
            for (String domain : domains) {
                String raw = cm.getCookie(domain);
                if (raw == null || raw.isEmpty()) continue;
                for (String part : raw.split(";")) {
                    String trimmed = part.trim();
                    int eq = trimmed.indexOf('=');
                    if (eq <= 0) continue;
                    String name = trimmed.substring(0, eq).trim();
                    String val = trimmed.substring(eq + 1).trim();
                    if ("NTES_SESS".equals(name) && val.length() > bestSess.length()) {
                        bestSess = val;
                    }
                }
            }
            return bestSess.isEmpty() ? "" : ("NTES_SESS=" + bestSess);
        } catch (Exception e) {
            return "";
        }
    }

    @JavascriptInterface
    public void openOfficialLogin(boolean fresh) {
        activity.runOnUiThread(() -> activity.launchOfficialLogin(fresh));
    }

    @JavascriptInterface
    public void setSystemTheme(boolean isDark) {
        activity.runOnUiThread(() -> activity.applySystemBarTheme(isDark));
    }

    @JavascriptInterface
    public void requestLocation() {
        activity.runOnUiThread(() -> activity.requestNativeLocation());
    }

    @JavascriptInterface
    public void showToast(String message) {
        if (message == null || message.trim().isEmpty()) return;
        activity.runOnUiThread(() -> Toast.makeText(activity, message, Toast.LENGTH_SHORT).show());
    }

    @JavascriptInterface
    public void copyText(String text) {
        activity.runOnUiThread(() -> {
            ClipboardManager cm = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("Luoyue MCDevManager", text == null ? "" : text));
                Toast.makeText(activity, "已复制到剪贴板", Toast.LENGTH_SHORT).show();
            }
        });
    }

    @JavascriptInterface
    public void shareText(String title, String text) {
        activity.runOnUiThread(() -> {
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("text/plain");
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, title == null ? "Luoyue MCDevManager" : title);
            sendIntent.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
            activity.startActivity(Intent.createChooser(sendIntent, title == null ? "分享" : title));
        });
    }

    @JavascriptInterface
    public boolean saveFileBase64(String fileName, String mimeType, String base64Data) {
        String safeName = (fileName == null || fileName.trim().isEmpty()) ? "mcdev-export.bin" : fileName.trim();
        String safeMime = (mimeType == null || mimeType.trim().isEmpty()) ? "application/octet-stream" : mimeType.trim();
        try {
            byte[] bytes = Base64.decode(base64Data == null ? "" : base64Data, Base64.DEFAULT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Luoyue MCDevManager");
                ContentResolver resolver = activity.getContentResolver();
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out != null) {
                            out.write(bytes);
                            out.flush();
                        }
                    }
                    activity.runOnUiThread(() ->
                            Toast.makeText(activity, "已保存到 下载/Luoyue MCDevManager/" + safeName, Toast.LENGTH_LONG).show());
                    return true;
                }
            }
            activity.runOnUiThread(() -> Toast.makeText(activity, "文件导出需要 Android 10 及以上系统", Toast.LENGTH_SHORT).show());
            return false;
        } catch (Exception e) {
            activity.runOnUiThread(() -> Toast.makeText(activity, "保存失败：" + e.getMessage(), Toast.LENGTH_LONG).show());
            return false;
        }
    }
}
