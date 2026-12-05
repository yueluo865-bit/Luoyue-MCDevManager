package com.luoyue.mcdevmanager;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class MainActivity extends Activity {
    private static final int REQ_OFFICIAL_LOGIN = 1001;
    private static final int REQ_FILE_CHOOSER = 1002;
    private static final int REQ_LOCATION_PERMISSION = 1003;
    private static final int REQ_CHUNKER_PICK = 1004;

    public static final class PickedFileResult {
        public boolean cancelled;
        public String path;
        public String displayName;
        public String error;
    }

    private ChunkerEngineServer chunkerServer;
    private LocalAssetServer localServer;
    private final Object pickLock = new Object();
    private volatile CountDownLatch pendingPickLatch;
    private volatile PickedFileResult pendingPickResult;
    private final ExecutorService pickIoExecutor = Executors.newSingleThreadExecutor();
    private WebView webView;
    private NetEaseHttpBridge bridge;
    private ValueCallback<Uri[]> filePathCallback;
    private long lastBackPressMs = 0L;
    private int lastSafeTop = 0;
    private int lastSafeBottom = 0;
    private int lastSafeLeft = 0;
    private int lastSafeRight = 0;
    private boolean pageLoaded = false;

    // Geolocation state
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService geoExecutor = Executors.newSingleThreadExecutor();
    private GeolocationPermissions.Callback pendingWebGeoCallback;
    private String pendingWebGeoOrigin;
    private boolean pendingJsLocationRequest = false;
    private boolean locationRequestInFlight = false;
    private LocationListener activeLocationListener;
    private Runnable locationTimeoutRunnable;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        chunkerServer = new ChunkerEngineServer(this);
        localServer = new LocalAssetServer(this, chunkerServer);
        int port;
        try {
            port = localServer.start();
        } catch (Exception e) {
            Toast.makeText(this, "本地服务初始化失败：" + e.getMessage(), Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#F5F5F7"));
        setContentView(webView);

        setupEdgeToEdge();
        setupWebView();

        webView.loadUrl("http://127.0.0.1:" + port + "/");
    }

    private void setupEdgeToEdge() {
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }

        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
        applySystemBarTheme(night);

        webView.setOnApplyWindowInsetsListener((v, insets) -> {
            float density = getResources().getDisplayMetrics().density;
            if (density <= 0f) density = 1f;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets sys = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                lastSafeTop = Math.round(sys.top / density);
                lastSafeBottom = Math.round(Math.max(sys.bottom, ime.bottom) / density);
                lastSafeLeft = Math.round(sys.left / density);
                lastSafeRight = Math.round(sys.right / density);
            } else {
                lastSafeTop = Math.round(insets.getSystemWindowInsetTop() / density);
                lastSafeBottom = Math.round(insets.getSystemWindowInsetBottom() / density);
                lastSafeLeft = Math.round(insets.getSystemWindowInsetLeft() / density);
                lastSafeRight = Math.round(insets.getSystemWindowInsetRight() / density);
            }
            pushSafeInsetsToJs();
            return insets;
        });
    }

    private void pushSafeInsetsToJs() {
        if (!pageLoaded || webView == null) return;
        String js = "document.documentElement.style.setProperty('--safe-top','" + lastSafeTop + "px');"
                + "document.documentElement.style.setProperty('--safe-bottom','" + lastSafeBottom + "px');"
                + "document.documentElement.style.setProperty('--safe-left','" + lastSafeLeft + "px');"
                + "document.documentElement.style.setProperty('--safe-right','" + lastSafeRight + "px');";
        webView.evaluateJavascript(js, null);
    }

    public void applySystemBarTheme(boolean isDark) {
        if (webView != null) {
            webView.setBackgroundColor(Color.parseColor(isDark ? "#0C0C0E" : "#F5F5F7"));
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController ctrl = getWindow().getInsetsController();
            if (ctrl != null) {
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                ctrl.setSystemBarsAppearance(isDark ? 0 : mask, mask);
            }
        } else {
            int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (!isDark) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                }
            }
            getWindow().getDecorView().setSystemUiVisibility(flags);
        }
    }

    private boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestRuntimeLocationPermissions() {
        requestPermissions(
                new String[]{
                        Manifest.permission.ACCESS_COARSE_LOCATION,
                        Manifest.permission.ACCESS_FINE_LOCATION
                },
                REQ_LOCATION_PERMISSION);
    }

    public void requestNativeLocation() {
        if (hasLocationPermission()) {
            locateWithBestProvider();
            return;
        }
        pendingJsLocationRequest = true;
        requestRuntimeLocationPermissions();
    }

    @SuppressLint("MissingPermission")
    private void locateWithBestProvider() {
        if (locationRequestInFlight) return;
        locationRequestInFlight = true;

        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) {
            resolveViaIpFallback();
            return;
        }

        List<String> allProviders;
        try {
            allProviders = lm.getAllProviders();
        } catch (Exception e) {
            allProviders = new ArrayList<>();
        }

        String[] candidateOrder = new String[]{
                "fused",
                LocationManager.NETWORK_PROVIDER,
                LocationManager.GPS_PROVIDER,
                LocationManager.PASSIVE_PROVIDER
        };

        Location bestCached = null;
        for (String provider : candidateOrder) {
            if (!allProviders.contains(provider)) continue;
            try {
                Location loc = lm.getLastKnownLocation(provider);
                if (loc == null) continue;
                if (bestCached == null || loc.getTime() > bestCached.getTime()) {
                    bestCached = loc;
                }
            } catch (Exception ignored) {
            }
        }

        long now = System.currentTimeMillis();
        // If we have a recent cached location (< 2 hours old), deliver immediately!
        if (bestCached != null && (now - bestCached.getTime()) < 2L * 60L * 60L * 1000L) {
            locationRequestInFlight = false;
            deliverLocationWithGeocode(bestCached.getLatitude(), bestCached.getLongitude(), bestCached.getAccuracy());
            return;
        }

        final Location olderCachedBackup = bestCached;
        List<String> enabledProviders = new ArrayList<>();
        for (String provider : new String[]{"fused", LocationManager.NETWORK_PROVIDER, LocationManager.GPS_PROVIDER}) {
            if (!allProviders.contains(provider)) continue;
            try {
                if (lm.isProviderEnabled(provider)) {
                    enabledProviders.add(provider);
                }
            } catch (Exception ignored) {
            }
        }

        if (enabledProviders.isEmpty()) {
            if (olderCachedBackup != null) {
                locationRequestInFlight = false;
                deliverLocationWithGeocode(
                        olderCachedBackup.getLatitude(),
                        olderCachedBackup.getLongitude(),
                        olderCachedBackup.getAccuracy());
            } else {
                resolveViaIpFallback();
            }
            return;
        }

        clearActiveLocationWait(lm);

        activeLocationListener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                if (location == null || !locationRequestInFlight) return;
                locationRequestInFlight = false;
                clearActiveLocationWait(lm);
                deliverLocationWithGeocode(location.getLatitude(), location.getLongitude(), location.getAccuracy());
            }

            @Override
            public void onStatusChanged(String provider, int status, Bundle extras) {
            }

            @Override
            public void onProviderEnabled(String provider) {
            }

            @Override
            public void onProviderDisabled(String provider) {
            }
        };

        boolean subscribed = false;
        for (String provider : enabledProviders) {
            try {
                lm.requestLocationUpdates(provider, 0L, 0f, activeLocationListener, Looper.getMainLooper());
                subscribed = true;
            } catch (Exception ignored) {
            }
        }

        if (!subscribed) {
            clearActiveLocationWait(lm);
            if (olderCachedBackup != null) {
                locationRequestInFlight = false;
                deliverLocationWithGeocode(
                        olderCachedBackup.getLatitude(),
                        olderCachedBackup.getLongitude(),
                        olderCachedBackup.getAccuracy());
            } else {
                resolveViaIpFallback();
            }
            return;
        }

        locationTimeoutRunnable = () -> {
            if (!locationRequestInFlight) return;
            clearActiveLocationWait(lm);
            if (olderCachedBackup != null) {
                locationRequestInFlight = false;
                deliverLocationWithGeocode(
                        olderCachedBackup.getLatitude(),
                        olderCachedBackup.getLongitude(),
                        olderCachedBackup.getAccuracy());
            } else {
                resolveViaIpFallback();
            }
        };
        mainHandler.postDelayed(locationTimeoutRunnable, 5000L);
    }

    private void clearActiveLocationWait(LocationManager lm) {
        if (locationTimeoutRunnable != null) {
            mainHandler.removeCallbacks(locationTimeoutRunnable);
            locationTimeoutRunnable = null;
        }
        if (activeLocationListener != null) {
            if (lm != null) {
                try {
                    lm.removeUpdates(activeLocationListener);
                } catch (Exception ignored) {
                }
            }
            activeLocationListener = null;
        }
    }

    private void deliverLocationWithGeocode(double lat, double lon, float accuracy) {
        geoExecutor.execute(() -> {
            String province = "";
            String city = "";
            try {
                if (Geocoder.isPresent()) {
                    Geocoder geocoder = new Geocoder(MainActivity.this, Locale.SIMPLIFIED_CHINESE);
                    @SuppressWarnings("deprecation")
                    List<Address> addresses = geocoder.getFromLocation(lat, lon, 1);
                    if (addresses != null && !addresses.isEmpty()) {
                        Address addr = addresses.get(0);
                        if (addr.getAdminArea() != null) province = addr.getAdminArea().trim();
                        if (addr.getLocality() != null && !addr.getLocality().trim().isEmpty()) {
                            city = addr.getLocality().trim();
                        } else if (addr.getSubAdminArea() != null && !addr.getSubAdminArea().trim().isEmpty()) {
                            city = addr.getSubAdminArea().trim();
                        } else if (!province.isEmpty()) {
                            city = province;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
            deliverLocationResultToJs(lat, lon, accuracy > 0f ? accuracy : 100f, province, city);
        });
    }

    /**
     * Post-permission indoor fallback for devices without Google Play Services NLP
     * when GPS cannot obtain a satellite lock inside a building.
     */
    private void resolveViaIpFallback() {
        geoExecutor.execute(() -> {
            String[][] endpoints = new String[][]{
                    {"https://ipwho.is/?lang=zh-CN", "latitude", "longitude", "region", "city"},
                    {"https://get.geojs.io/v1/ip/geo.json", "latitude", "longitude", "region", "city"},
                    {"https://api.ip.sb/geoip", "latitude", "longitude", "region", "city"}
            };
            for (String[] ep : endpoints) {
                HttpURLConnection conn = null;
                try {
                    URL url = new URL(ep[0]);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setConnectTimeout(4500);
                    conn.setReadTimeout(4500);
                    conn.setRequestProperty("User-Agent", "MCDevManager-Android/2.0");
                    if (conn.getResponseCode() != 200) continue;
                    byte[] raw;
                    try (InputStream is = new BufferedInputStream(conn.getInputStream())) {
                        ByteArrayOutputStream bos = new ByteArrayOutputStream();
                        byte[] buf = new byte[4096];
                        int n;
                        while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
                        raw = bos.toByteArray();
                    }
                    JSONObject obj = new JSONObject(new String(raw, StandardCharsets.UTF_8));
                    if (obj.has("success") && !obj.optBoolean("success", true)) continue;
                    double lat = parseDoubleField(obj, ep[1]);
                    double lon = parseDoubleField(obj, ep[2]);
                    if (Double.isFinite(lat) && Double.isFinite(lon) && (lat != 0.0 || lon != 0.0)) {
                        String province = obj.optString(ep[3], "").trim();
                        String city = obj.optString(ep[4], "").trim();
                        locationRequestInFlight = false;
                        deliverLocationResultToJs(lat, lon, 5000f, province, city);
                        return;
                    }
                } catch (Exception ignored) {
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }
            locationRequestInFlight = false;
            deliverLocationErrorToJs(2, "暂时无法获取当前位置，请开启系统定位或检查网络");
        });
    }

    private static double parseDoubleField(JSONObject obj, String key) {
        if (!obj.has(key) || obj.isNull(key)) return Double.NaN;
        Object v = obj.opt(key);
        if (v instanceof Number) return ((Number) v).doubleValue();
        try {
            return Double.parseDouble(String.valueOf(v).trim());
        } catch (Exception e) {
            return Double.NaN;
        }
    }

    private void deliverLocationResultToJs(double lat, double lon, float accuracy, String province, String city) {
        mainHandler.post(() -> {
            if (webView == null) return;
            try {
                JSONObject json = new JSONObject();
                json.put("lat", lat);
                json.put("lon", lon);
                json.put("accuracy", accuracy);
                json.put("province", province == null ? "" : province);
                json.put("city", city == null ? "" : city);
                String js = "window.__onAndroidLocationResult && window.__onAndroidLocationResult("
                        + JSONObject.quote(json.toString()) + ");";
                webView.evaluateJavascript(js, null);
            } catch (Exception ignored) {
            }
        });
    }

    private void deliverLocationErrorToJs(int code, String message) {
        mainHandler.post(() -> {
            if (webView == null) return;
            String js = "window.__onAndroidLocationError && window.__onAndroidLocationError("
                    + code + "," + JSONObject.quote(message == null ? "定位失败" : message) + ");";
            webView.evaluateJavascript(js, null);
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION_PERMISSION) {
            boolean granted = hasLocationPermission();
            if (!granted && grantResults != null) {
                for (int r : grantResults) {
                    if (r == PackageManager.PERMISSION_GRANTED) {
                        granted = true;
                        break;
                    }
                }
            }
            if (pendingWebGeoCallback != null) {
                pendingWebGeoCallback.invoke(pendingWebGeoOrigin, granted, false);
                pendingWebGeoCallback = null;
                pendingWebGeoOrigin = null;
            }
            if (pendingJsLocationRequest) {
                pendingJsLocationRequest = false;
                if (granted) {
                    locateWithBestProvider();
                } else {
                    deliverLocationErrorToJs(1, "用户拒绝了定位权限");
                }
            }
        }
    }

    private void setupWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setTextZoom(100);
        settings.setMediaPlaybackRequiresUserGesture(false);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        bridge = new NetEaseHttpBridge(this);
        webView.addJavascriptInterface(bridge, "AndroidBridge");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                } else {
                    pendingWebGeoOrigin = origin;
                    pendingWebGeoCallback = callback;
                    requestRuntimeLocationPermissions();
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            if (chunkerServer != null && chunkerServer.exportJobToDownloadsByUrl(url)) {
                return;
            }
            Toast.makeText(this, "开始处理文件导出…", Toast.LENGTH_SHORT).show();
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoaded = true;
                pushSafeInsetsToJs();
            }
        });
    }

    public void launchOfficialLogin(boolean fresh) {
        Intent intent = new Intent(this, OfficialLoginActivity.class);
        intent.putExtra(OfficialLoginActivity.EXTRA_FRESH, fresh);
        startActivityForResult(intent, REQ_OFFICIAL_LOGIN);
    }

    /**
     * Opens Android SAF document picker and streams the selected file directly
     * to app cache so large worlds / JRE archives never exhaust WebView RAM.
     */
    public PickedFileResult pickChunkerFileBlocking(String mode) {
        synchronized (pickLock) {
            if (pendingPickLatch != null) {
                PickedFileResult busy = new PickedFileResult();
                busy.error = "已有文件选择器正在打开，请先完成当前选择";
                return busy;
            }
            CountDownLatch latch = new CountDownLatch(1);
            pendingPickLatch = latch;
            pendingPickResult = null;

            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
                    String title = "jre".equalsIgnoreCase(mode)
                            ? "选择 Android ARM64 Java 17 (.tar.xz)"
                            : "jar".equalsIgnoreCase(mode)
                            ? "选择 chunker-cli-*.jar"
                            : "选择 Minecraft 世界压缩包 (.zip / .mcworld)";
                    startActivityForResult(Intent.createChooser(intent, title), REQ_CHUNKER_PICK);
                } catch (Exception e) {
                    PickedFileResult err = new PickedFileResult();
                    err.error = "无法打开系统文件选择器：" + e.getMessage();
                    pendingPickResult = err;
                    latch.countDown();
                }
            });

            try {
                boolean ok = latch.await(4, TimeUnit.MINUTES);
                if (!ok) {
                    PickedFileResult timeout = new PickedFileResult();
                    timeout.cancelled = true;
                    return timeout;
                }
                return pendingPickResult != null ? pendingPickResult : new PickedFileResult();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                PickedFileResult cancelled = new PickedFileResult();
                cancelled.cancelled = true;
                return cancelled;
            } finally {
                pendingPickLatch = null;
                pendingPickResult = null;
            }
        }
    }

    private String queryDisplayName(Uri uri) {
        String name = null;
        try (Cursor c = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = c.getString(idx);
            }
        } catch (Exception ignored) {
        }
        if (name == null || name.trim().isEmpty()) {
            String seg = uri.getLastPathSegment();
            if (seg != null) {
                int slash = Math.max(seg.lastIndexOf('/'), seg.lastIndexOf(':'));
                name = slash >= 0 ? seg.substring(slash + 1) : seg;
            }
        }
        return (name == null || name.trim().isEmpty()) ? "selected-file.bin" : name.trim();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_CHUNKER_PICK) {
            CountDownLatch latch = pendingPickLatch;
            if (latch == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                PickedFileResult res = new PickedFileResult();
                res.cancelled = true;
                pendingPickResult = res;
                latch.countDown();
                return;
            }
            Uri uri = data.getData();
            pickIoExecutor.execute(() -> {
                PickedFileResult res = new PickedFileResult();
                try {
                    String displayName = queryDisplayName(uri);
                    String safeName = ChunkerRuntimeManager.sanitizeFileName(displayName);
                    File picksDir = new File(getCacheDir(), "chunker-picks");
                    picksDir.mkdirs();
                    File outFile = new File(picksDir, UUID.randomUUID().toString().substring(0, 8) + "_" + safeName);
                    try (InputStream is = getContentResolver().openInputStream(uri);
                         OutputStream os = new BufferedOutputStream(new FileOutputStream(outFile), 65536)) {
                        if (is == null) throw new Exception("无法读取所选文件内容");
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = is.read(buf)) != -1) {
                            os.write(buf, 0, n);
                        }
                        os.flush();
                    }
                    res.cancelled = false;
                    res.path = outFile.getAbsolutePath();
                    res.displayName = displayName;
                } catch (Exception e) {
                    res.error = "读取文件失败：" + e.getMessage();
                }
                pendingPickResult = res;
                latch.countDown();
            });
            return;
        }
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback != null) {
                Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        if (requestCode == REQ_OFFICIAL_LOGIN) {
            if (resultCode == RESULT_OK && data != null) {
                String token = data.getStringExtra(OfficialLoginActivity.RESULT_TOKEN);
                if (token != null && !token.isEmpty()) {
                    bridge.saveToken(token);
                    String js = "window.__onOfficialLoginResult && window.__onOfficialLoginResult("
                            + JSONObject.quote(token) + ");";
                    webView.evaluateJavascript(js, null);
                    return;
                }
            }
            webView.evaluateJavascript(
                    "window.__onOfficialLoginCancelled && window.__onOfficialLoginCancelled();", null);
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && pageLoaded) {
            webView.evaluateJavascript(
                    "window.__handleAndroidBack ? window.__handleAndroidBack() : false",
                    value -> {
                        if ("true".equals(value)) return;
                        long now = System.currentTimeMillis();
                        if (now - lastBackPressMs < 1800) {
                            finish();
                        } else {
                            lastBackPressMs = now;
                            Toast.makeText(this, "再按一次返回键退出应用", Toast.LENGTH_SHORT).show();
                        }
                    });
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        clearActiveLocationWait(lm);
        geoExecutor.shutdownNow();
        pickIoExecutor.shutdownNow();
        if (pendingPickLatch != null) {
            PickedFileResult c = new PickedFileResult();
            c.cancelled = true;
            pendingPickResult = c;
            pendingPickLatch.countDown();
        }
        if (chunkerServer != null) chunkerServer.shutdown();
        if (localServer != null) localServer.stop();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
