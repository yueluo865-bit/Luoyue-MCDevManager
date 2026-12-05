package com.luoyue.mcdevmanager;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public class OfficialLoginActivity extends Activity {
    public static final String EXTRA_FRESH = "fresh";
    public static final String RESULT_TOKEN = "ntes_sess";

    private static final String LOGIN_URL = "https://mcdev.webapp.163.com/#/login/";
    private static final String VERIFY_URL = "https://mc-launcher.webapp.163.com/users/me";
    private static final String DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    private static final String MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    private WebView webView;
    private TextView statusText;
    private ProgressBar progressBar;
    private Button uaButton;
    private boolean desktopMode = true;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService verifyPool = Executors.newSingleThreadExecutor();
    private final AtomicBoolean verifying = new AtomicBoolean(false);
    private final AtomicBoolean completed = new AtomicBoolean(false);
    private String lastCheckedSess = "";

    private final Runnable pollTask = new Runnable() {
        @Override
        public void run() {
            if (completed.get() || isFinishing()) return;
            checkCookiesForSession();
            handler.postDelayed(this, 1000);
        }
    };

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Default to desktop layout on tablets & modern phones so NetEase login renders completely.
        desktopMode = true;

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#FFFFFF"));
        root.setFitsSystemWindows(true);

        // Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#F8FAFC"));
        topBar.setPadding(dp(10), dp(8), dp(10), dp(8));

        Button backBtn = createBarButton("返回");
        backBtn.setOnClickListener(v -> finish());

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        titleCol.setPadding(dp(10), 0, dp(8), 0);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        titleCol.setLayoutParams(titleParams);

        TextView titleView = new TextView(this);
        titleView.setText("网易官方账号登录");
        titleView.setTextColor(Color.parseColor("#0F172A"));
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        titleView.setSingleLine(true);

        statusText = new TextView(this);
        statusText.setText("登录后自动获取 NTES_SESS 并返回工作台");
        statusText.setTextColor(Color.parseColor("#64748B"));
        statusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        statusText.setSingleLine(true);

        titleCol.addView(titleView);
        titleCol.addView(statusText);

        uaButton = createBarButton("手机版");
        uaButton.setOnClickListener(v -> {
            desktopMode = !desktopMode;
            uaButton.setText(desktopMode ? "手机版" : "电脑版");
            applyUserAgent();
            webView.loadUrl(LOGIN_URL);
        });

        Button reloadBtn = createBarButton("刷新");
        reloadBtn.setOnClickListener(v -> webView.reload());

        topBar.addView(backBtn);
        topBar.addView(titleCol);
        topBar.addView(uaButton);
        topBar.addView(reloadBtn);

        progressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progressBar.setMax(100);
        progressBar.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        webView = new WebView(this);
        webView.setLayoutParams(new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        root.addView(topBar);
        root.addView(progressBar);
        root.addView(webView);
        setContentView(root);

        getWindow().setStatusBarColor(Color.parseColor("#FFFFFF"));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController ctrl = getWindow().getInsetsController();
            if (ctrl != null) {
                ctrl.setSystemBarsAppearance(
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        }

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });

        setupWebView();

        boolean fresh = getIntent().getBooleanExtra(EXTRA_FRESH, true);
        if (fresh) {
            CookieManager cm = CookieManager.getInstance();
            cm.removeAllCookies(ignored -> {
                cm.flush();
                webView.loadUrl(LOGIN_URL);
                handler.postDelayed(pollTask, 1200);
            });
        } else {
            webView.loadUrl(LOGIN_URL);
            handler.postDelayed(pollTask, 800);
        }
    }

    private Button createBarButton(String label) {
        Button btn = new Button(this);
        btn.setText(label);
        btn.setAllCaps(false);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        btn.setTextColor(Color.parseColor("#007AFF"));
        btn.setBackgroundColor(Color.TRANSPARENT);
        btn.setMinWidth(0);
        btn.setMinimumWidth(0);
        btn.setMinHeight(dp(34));
        btn.setMinimumHeight(dp(34));
        btn.setPadding(dp(10), dp(4), dp(10), dp(4));
        return btn;
    }

    private void applyUserAgent() {
        WebSettings settings = webView.getSettings();
        settings.setUserAgentString(desktopMode ? DESKTOP_UA : MOBILE_UA);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
    }

    private void setupWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        applyUserAgent();

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                progressBar.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                checkCookiesForSession();
            }
        });
    }

    private void checkCookiesForSession() {
        if (completed.get() || verifying.get()) return;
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
        if (bestSess.isEmpty() || bestSess.equals(lastCheckedSess)) return;
        lastCheckedSess = bestSess;
        final String candidate = bestSess;
        verifying.set(true);
        statusText.setText("检测到登录态，正在向网易校验开发者权限…");

        verifyPool.execute(() -> {
            boolean valid = verifyNetEaseSession(candidate);
            verifying.set(false);
            if (valid && completed.compareAndSet(false, true)) {
                runOnUiThread(() -> {
                    CookieManager.getInstance().flush();
                    Intent data = new Intent();
                    data.putExtra(RESULT_TOKEN, "NTES_SESS=" + candidate);
                    setResult(RESULT_OK, data);
                    finish();
                });
            } else {
                runOnUiThread(() -> {
                    if (!completed.get()) {
                        statusText.setText("请继续在页面完成登录与安全验证…");
                    }
                });
            }
        });
    }

    private boolean verifyNetEaseSession(String ntesSess) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(VERIFY_URL);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Cookie", "NTES_SESS=" + ntesSess);
            conn.setRequestProperty("Accept", "application/json, text/plain, */*");
            conn.setRequestProperty("Referer", "https://mcdev.webapp.163.com/");
            conn.setRequestProperty("Origin", "https://mcdev.webapp.163.com");
            conn.setRequestProperty("User-Agent", DESKTOP_UA);

            if (conn.getResponseCode() != 200) return false;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) sb.append(line);
            }
            JSONObject obj = new JSONObject(sb.toString());
            String status = obj.optString("status", "").toLowerCase();
            boolean okStatus = "ok".equals(status) || "200".equals(status) || "201".equals(status);
            JSONObject data = obj.optJSONObject("data");
            return okStatus && data != null && data.length() > 0;
        } catch (Exception e) {
            return false;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(pollTask);
        verifyPool.shutdownNow();
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
