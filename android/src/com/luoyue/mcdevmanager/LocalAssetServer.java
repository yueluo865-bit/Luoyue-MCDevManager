package com.luoyue.mcdevmanager;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.AssetManager;
import android.net.Uri;
import android.util.Base64;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;

public class LocalAssetServer {
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

    private final AssetManager assets;
    private final SharedPreferences prefs;
    private final ChunkerEngineServer chunkerServer;
    private final ExecutorService workers = Executors.newFixedThreadPool(24);
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private volatile boolean running = false;
    private int port = 0;

    public LocalAssetServer(Context context, ChunkerEngineServer chunkerServer) {
        this.assets = context.getAssets();
        this.prefs = context.getSharedPreferences(NetEaseHttpBridge.PREFS_NAME, Context.MODE_PRIVATE);
        this.chunkerServer = chunkerServer;
    }

    // Keep a deterministic loopback port across restarts so WebView localStorage
    // keeps the exact same origin (http://127.0.0.1:<port>) instead of resetting preferences.
    private static final int PREFERRED_PORT_START = 47281;
    private static final int PREFERRED_PORT_END = 47300;

    public int start() throws IOException {
        if (running && port > 0) return port;
        InetAddress loopback = InetAddress.getByName("127.0.0.1");
        ServerSocket bound = null;
        for (int candidate = PREFERRED_PORT_START; candidate <= PREFERRED_PORT_END; candidate++) {
            ServerSocket attempt = new ServerSocket();
            try {
                attempt.setReuseAddress(true);
                attempt.bind(new InetSocketAddress(loopback, candidate), 64);
                bound = attempt;
                break;
            } catch (IOException ignored) {
                try {
                    attempt.close();
                } catch (IOException ignoredClose) {
                }
            }
        }
        if (bound == null) {
            bound = new ServerSocket(0, 64, loopback);
        }
        serverSocket = bound;
        port = serverSocket.getLocalPort();
        running = true;
        acceptThread = new Thread(() -> {
            while (running) {
                try {
                    Socket client = serverSocket.accept();
                    workers.execute(() -> handleClient(client));
                } catch (IOException ignored) {
                    if (!running) break;
                }
            }
        }, "mcdev-local-http");
        acceptThread.setDaemon(true);
        acceptThread.start();
        return port;
    }

    public int getPort() {
        return port;
    }

    public void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (IOException ignored) {
        }
        workers.shutdownNow();
    }

    private void handleClient(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;
            String[] parts = requestLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];

            Map<String, String> reqHeaders = new HashMap<>();
            String headerLine;
            while ((headerLine = readLine(in)) != null && !headerLine.isEmpty()) {
                int colon = headerLine.indexOf(':');
                if (colon > 0) {
                    String k = headerLine.substring(0, colon).trim().toLowerCase(Locale.ROOT);
                    String v = headerLine.substring(colon + 1).trim();
                    reqHeaders.put(k, v);
                }
            }

            long contentLength = 0L;
            String clVal = reqHeaders.get("content-length");
            if (clVal != null) {
                try {
                    contentLength = Math.max(0L, Long.parseLong(clVal));
                } catch (NumberFormatException ignored) {
                }
            }

            String pathOnly = rawTarget;
            String queryStr = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                pathOnly = rawTarget.substring(0, qIdx);
                queryStr = rawTarget.substring(qIdx + 1);
            }

            if (pathOnly.startsWith("/api/chunker/") && chunkerServer != null) {
                s.setSoTimeout(300000);
                if (chunkerServer.handleStreamingRoute(method, pathOnly, reqHeaders, in, contentLength, out)) {
                    return;
                }
                int safeLen = (int) Math.min(contentLength, 16L * 1024L * 1024L);
                byte[] reqBody = safeLen > 0 ? readExact(in, safeLen) : new byte[0];
                chunkerServer.handleRoute(method, pathOnly, queryStr, reqBody, out);
                return;
            }

            int safeLen = (int) Math.min(contentLength, 64L * 1024L * 1024L);
            byte[] reqBody = safeLen > 0 ? readExact(in, safeLen) : new byte[0];

            if ("POST".equals(method) && "/__netease_proxy".equals(pathOnly)) {
                handleNetEaseProxy(reqBody, out);
                return;
            }

            if ("GET".equals(method) && "/api/mcdev/resource-detail".equals(pathOnly) && queryStr.contains("action=image")) {
                handleDirectImageProxy(queryStr, out);
                return;
            }

            if ("GET".equals(method) || "HEAD".equals(method)) {
                handleStaticAsset(pathOnly, "HEAD".equals(method), out);
                return;
            }

            writeResponse(out, 404, "Not Found", "text/plain; charset=utf-8", "Not Found".getBytes(StandardCharsets.UTF_8), false);
        } catch (Exception ignored) {
        }
    }

    private void handleNetEaseProxy(byte[] reqBody, OutputStream out) throws IOException {
        JSONObject result = new JSONObject();
        HttpURLConnection conn = null;
        try {
            JSONObject payload = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
            String targetUrl = payload.optString("url", "").trim();
            String method = payload.optString("method", "GET").trim().toUpperCase(Locale.ROOT);
            JSONObject headersJson = payload.optJSONObject("headers");

            URL url = new URL(targetUrl);
            boolean isNetEase = isAllowedNetEaseHost(url.getHost());
            boolean isWeather = isAllowedWeatherHost(url.getHost());
            if (!"https".equalsIgnoreCase(url.getProtocol()) || (!isNetEase && !isWeather)) {
                result.put("ok", false);
                result.put("status", 403);
                result.put("error", "不允许代理的域名：" + url.getHost());
                writeJson(out, 200, result.toString());
                return;
            }

            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(22000);
            conn.setInstanceFollowRedirects(true);
            conn.setUseCaches(false);
            conn.setRequestProperty("Accept-Encoding", "gzip");
            conn.setRequestProperty("User-Agent", DEFAULT_UA);

            if (headersJson != null) {
                Iterator<String> keys = headersJson.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String lower = k.toLowerCase(Locale.ROOT);
                    if ("host".equals(lower) || "content-length".equals(lower) || "accept-encoding".equals(lower)) {
                        continue;
                    }
                    if (!isNetEase && ("cookie".equals(lower) || "authorization".equals(lower))) {
                        continue;
                    }
                    String v = headersJson.optString(k, "");
                    if (!v.isEmpty()) {
                        conn.setRequestProperty(k, v);
                    }
                }
            }

            byte[] outBytes = null;
            if (payload.has("bodyBase64") && !payload.isNull("bodyBase64")) {
                outBytes = Base64.decode(payload.optString("bodyBase64", ""), Base64.DEFAULT);
            } else if (payload.has("body") && !payload.isNull("body")) {
                outBytes = payload.optString("body", "").getBytes(StandardCharsets.UTF_8);
            }

            if (outBytes != null && ("POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method) || "DELETE".equals(method))) {
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(outBytes.length);
                try (OutputStream cos = conn.getOutputStream()) {
                    cos.write(outBytes);
                }
            }

            int status = conn.getResponseCode();
            String statusText = conn.getResponseMessage();
            InputStream rawStream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            byte[] respBytes = new byte[0];
            if (rawStream != null) {
                String encoding = conn.getContentEncoding();
                InputStream stream = "gzip".equalsIgnoreCase(encoding)
                        ? new GZIPInputStream(new BufferedInputStream(rawStream))
                        : new BufferedInputStream(rawStream);
                try (InputStream is = stream) {
                    respBytes = readAllBytes(is);
                }
            }

            JSONObject respHeaders = new JSONObject();
            Map<String, List<String>> headerFields = conn.getHeaderFields();
            if (headerFields != null) {
                for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                    String k = entry.getKey();
                    if (k == null || entry.getValue() == null || entry.getValue().isEmpty()) continue;
                    String lower = k.toLowerCase(Locale.ROOT);
                    if ("content-encoding".equals(lower) || "transfer-encoding".equals(lower) || "content-length".equals(lower)) {
                        continue;
                    }
                    respHeaders.put(k, String.join(", ", entry.getValue()));
                }
            }

            result.put("ok", status >= 200 && status < 300);
            result.put("status", status);
            result.put("statusText", statusText != null ? statusText : "");
            result.put("headers", respHeaders);
            result.put("bodyBase64", Base64.encodeToString(respBytes, Base64.NO_WRAP));
            writeJson(out, 200, result.toString());
        } catch (Exception e) {
            try {
                result.put("ok", false);
                result.put("status", 0);
                String msg = e.getMessage();
                if (msg == null || msg.trim().isEmpty()) msg = e.getClass().getSimpleName();
                if (msg.toLowerCase(Locale.ROOT).contains("timed out") || msg.toLowerCase(Locale.ROOT).contains("timeout")) {
                    result.put("error", "网易接口响应超时，请稍后重试");
                } else {
                    result.put("error", "网络请求失败：" + msg);
                }
            } catch (Exception ignored) {
            }
            writeJson(out, 200, result.toString());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void handleDirectImageProxy(String queryStr, OutputStream out) throws IOException {
        String imageUrl = "";
        for (String pair : queryStr.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
            String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
            if ("url".equals(k)) {
                imageUrl = v;
                break;
            }
        }
        if (imageUrl.isEmpty()) {
            writeResponse(out, 400, "Bad Request", "text/plain", new byte[0], false);
            return;
        }
        HttpURLConnection conn = null;
        try {
            URL url = new URL(imageUrl);
            if (!isAllowedNetEaseHost(url.getHost())) {
                writeResponse(out, 403, "Forbidden", "text/plain", new byte[0], false);
                return;
            }
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(12000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("Referer", "https://mcdev.webapp.163.com/");
            conn.setRequestProperty("User-Agent", DEFAULT_UA);
            String token = prefs.getString(NetEaseHttpBridge.KEY_NTES_SESS, "");
            if (token != null && !token.isEmpty()) {
                conn.setRequestProperty("Cookie", token.contains("=") ? token : ("NTES_SESS=" + token));
            }
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                writeResponse(out, 502, "Bad Gateway", "text/plain", new byte[0], false);
                return;
            }
            String contentType = conn.getContentType();
            if (contentType == null || contentType.isEmpty()) contentType = "image/png";
            byte[] imgBytes;
            try (InputStream is = new BufferedInputStream(conn.getInputStream())) {
                imgBytes = readAllBytes(is);
            }
            writeResponse(out, 200, "OK", contentType, imgBytes, false);
        } catch (Exception e) {
            writeResponse(out, 502, "Bad Gateway", "text/plain", new byte[0], false);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void handleStaticAsset(String rawPath, boolean headOnly, OutputStream out) throws IOException {
        String decoded = Uri.decode(rawPath);
        if (decoded == null || decoded.isEmpty() || "/".equals(decoded)) {
            decoded = "/index.html";
        }
        if (decoded.contains("..")) {
            writeResponse(out, 403, "Forbidden", "text/plain", new byte[0], headOnly);
            return;
        }
        String rel = decoded.replaceFirst("^/+", "");
        String assetPath = "www/" + rel;

        byte[] data = tryReadAsset(assetPath);
        if (data == null && !rel.contains(".")) {
            assetPath = "www/index.html";
            data = tryReadAsset(assetPath);
        }
        if (data == null) {
            writeResponse(out, 404, "Not Found", "text/plain; charset=utf-8", "Not Found".getBytes(StandardCharsets.UTF_8), headOnly);
            return;
        }
        writeResponse(out, 200, "OK", guessMime(assetPath), data, headOnly);
    }

    private byte[] tryReadAsset(String assetPath) {
        try (InputStream is = assets.open(assetPath)) {
            return readAllBytes(is);
        } catch (IOException e) {
            return null;
        }
    }

    private boolean isAllowedNetEaseHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.equals("163.com") || h.endsWith(".163.com")
                || h.equals("126.net") || h.endsWith(".126.net")
                || h.equals("127.net") || h.endsWith(".127.net")
                || h.equals("netease.com") || h.endsWith(".netease.com")
                || h.equals("163yun.com") || h.endsWith(".163yun.com");
    }

    private boolean isAllowedWeatherHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        return h.equals("api.open-meteo.com")
                || h.equals("api.bigdatacloud.net");
    }

    private String guessMime(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".otf")) return "font/otf";
        if (lower.endsWith(".ttf")) return "font/ttf";
        if (lower.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private void writeJson(OutputStream out, int status, String jsonText) throws IOException {
        writeResponse(out, status, "OK", "application/json; charset=utf-8", jsonText.getBytes(StandardCharsets.UTF_8), false);
    }

    private void writeResponse(OutputStream out, int status, String reason, String contentType, byte[] body, boolean headOnly) throws IOException {
        String header = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: " + contentType + "\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        if (!headOnly && body.length > 0) {
            out.write(body);
        }
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int prev = -1;
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') {
                byte[] arr = baos.toByteArray();
                int len = (arr.length > 0 && prev == '\r') ? arr.length - 1 : arr.length;
                return new String(arr, 0, len, StandardCharsets.US_ASCII);
            }
            baos.write(b);
            prev = b;
        }
        return baos.size() > 0 ? new String(baos.toByteArray(), StandardCharsets.US_ASCII) : null;
    }

    private static byte[] readExact(InputStream in, int length) throws IOException {
        byte[] buf = new byte[length];
        int offset = 0;
        while (offset < length) {
            int n = in.read(buf, offset, length - offset);
            if (n == -1) break;
            offset += n;
        }
        return buf;
    }

    private static byte[] readAllBytes(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        return baos.toByteArray();
    }
}
