package com.luoyue.mcdevmanager;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.Process;
import android.os.RemoteException;
import android.provider.MediaStore;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * Local loopback HTTP handler for all /api/chunker/* routes on Android,
 * mirroring the desktop Next.js API contract 1:1.
 */
public final class ChunkerEngineServer {
    private static final Pattern UUID_RE = Pattern.compile("^[a-f0-9-]{36}$", Pattern.CASE_INSENSITIVE);
    private static final Pattern TILE_RE = Pattern.compile("^([A-Za-z0-9_:-]+)\\.(-?\\d+)\\.(-?\\d+)\\.png$");
    private static final long MAX_ENTRY_AGE_MS = 2L * 60L * 60L * 1000L;

    private static final List<String> VANILLA_DIMS = Arrays.asList(
            "minecraft:overworld",
            "minecraft:the_nether",
            "minecraft:the_end"
    );

    private final MainActivity activity;
    private final Context appContext;
    private final ChunkerRuntimeManager runtime;
    private final File workRoot;
    private final ExecutorService jobExecutor = Executors.newCachedThreadPool();
    private final Object workerLock = new Object();

    private final Map<String, SessionRecord> sessions = new ConcurrentHashMap<>();
    private final Map<String, JobRecord> jobs = new ConcurrentHashMap<>();

    public ChunkerEngineServer(MainActivity activity) {
        this.activity = activity;
        this.appContext = activity.getApplicationContext();
        this.runtime = new ChunkerRuntimeManager(appContext);
        this.workRoot = new File(appContext.getCacheDir(), "luoyue-chunker");
        this.workRoot.mkdirs();
    }

    public ChunkerRuntimeManager getRuntime() {
        return runtime;
    }

    public void shutdown() {
        jobExecutor.shutdownNow();
        try {
            appContext.stopService(new Intent(appContext, ChunkerWorkerService.class));
        } catch (Throwable ignored) {
        }
    }

    /**
     * Streams a large multipart upload directly from socket to disk when handling
     * POST /api/chunker/inspect; otherwise caller may pass small buffered body bytes.
     */
    public boolean handleStreamingRoute(
            String method,
            String pathOnly,
            Map<String, String> reqHeaders,
            InputStream socketIn,
            long contentLength,
            OutputStream out) throws IOException {
        if ("POST".equals(method) && "/api/chunker/inspect".equals(pathOnly)) {
            String ct = reqHeaders.get("content-type");
            if (ct != null && ct.toLowerCase(Locale.ROOT).contains("multipart/form-data")) {
                handleInspectMultipart(ct, socketIn, contentLength, out);
                return true;
            }
        }
        return false;
    }

    public void handleRoute(
            String method,
            String pathOnly,
            String queryStr,
            byte[] reqBody,
            OutputStream out) throws IOException {
        try {
            if ("GET".equals(method) && "/api/chunker/status".equals(pathOnly)) {
                JSONObject resp = new JSONObject();
                resp.put("ok", true);
                resp.put("engine", runtime.buildEngineStatusJson());
                resp.put("writers", new JSONArray()); // Frontend falls back to DEFAULT_CHUNKER_WRITERS
                resp.put("localWorlds", new JSONArray());
                resp.put("installState", runtime.getInstallStateJson());
                writeJson(out, 200, resp);
                return;
            }

            if ("/api/chunker/install-env".equals(pathOnly)) {
                if ("GET".equals(method)) {
                    JSONObject resp = new JSONObject();
                    resp.put("ok", true);
                    resp.put("state", runtime.getInstallStateJson());
                    resp.put("engine", runtime.buildEngineStatusJson());
                    writeJson(out, 200, resp);
                    return;
                }
                if ("POST".equals(method)) {
                    String bodyStr = new String(reqBody, StandardCharsets.UTF_8).trim();
                    JSONObject body = bodyStr.startsWith("{") ? new JSONObject(bodyStr) : new JSONObject();
                    String action = body.optString("action", "download");
                    if ("import".equals(action)) {
                        String kind = body.optString("kind", "");
                        String filePath = body.optString("path", "").trim();
                        String displayName = body.optString("displayName", "");
                        if (filePath.isEmpty()) {
                            writeError(out, 400, "未指定要导入的本地文件");
                            return;
                        }
                        File src = new File(filePath);
                        if (!src.isFile()) {
                            writeError(out, 400, "找不到导入文件：" + filePath);
                            return;
                        }
                        JSONObject resp = new JSONObject();
                        resp.put("ok", true);
                        resp.put("state", runtime.startLocalImport(kind, src, displayName));
                        writeJson(out, 200, resp);
                        return;
                    }
                    JSONObject resp = new JSONObject();
                    resp.put("ok", true);
                    resp.put("state", runtime.startAutoInstall());
                    writeJson(out, 200, resp);
                    return;
                }
                if ("DELETE".equals(method)) {
                    boolean removed = runtime.uninstall();
                    if (!removed) {
                        writeError(out, 409, "当前正在下载或解压，请稍后再卸载");
                        return;
                    }
                    JSONObject resp = new JSONObject();
                    resp.put("ok", true);
                    resp.put("engine", runtime.buildEngineStatusJson());
                    writeJson(out, 200, resp);
                    return;
                }
            }

            if ("POST".equals(method) && "/api/chunker/pick-local".equals(pathOnly)) {
                String bodyStr = new String(reqBody, StandardCharsets.UTF_8).trim();
                JSONObject body = bodyStr.startsWith("{") ? new JSONObject(bodyStr) : new JSONObject();
                String mode = body.optString("mode", "archive");
                if ("folder".equals(mode)) {
                    writeError(out, 400, "Android 系统沙盒限制直接读取外部目录，请先将存档打包为 .zip 或 .mcworld，再点击「选择世界压缩包」。");
                    return;
                }
                if ("outputDir".equals(mode)) {
                    writeError(out, 400, "Android 版转换完成后会自动提供一键保存到「下载/Luoyue MCDevManager/」，无需手动选择输出目录。");
                    return;
                }
                MainActivity.PickedFileResult picked = activity.pickChunkerFileBlocking(mode);
                JSONObject resp = new JSONObject();
                if (picked == null || picked.cancelled) {
                    resp.put("ok", true);
                    resp.put("cancelled", true);
                } else if (picked.error != null) {
                    resp.put("ok", false);
                    resp.put("error", picked.error);
                } else {
                    resp.put("ok", true);
                    resp.put("cancelled", false);
                    resp.put("path", picked.path);
                    resp.put("displayName", picked.displayName);
                }
                writeJson(out, 200, resp);
                return;
            }

            if ("POST".equals(method) && "/api/chunker/inspect".equals(pathOnly)) {
                String bodyStr = new String(reqBody, StandardCharsets.UTF_8).trim();
                JSONObject body = bodyStr.startsWith("{") ? new JSONObject(bodyStr) : new JSONObject();
                String inputPath = body.optString("inputPath", "").trim();
                String displayName = body.optString("displayName", "").trim();
                if (inputPath.isEmpty()) {
                    writeError(out, 400, "请先选择或输入存档压缩包路径");
                    return;
                }
                File f = new File(inputPath);
                if (!f.exists()) {
                    writeError(out, 400, "找不到指定文件：" + inputPath);
                    return;
                }
                String label = !displayName.isEmpty() ? displayName : f.getName();
                JSONObject result = inspectWorldFile(f, label, "local", isInsideCachePicks(f));
                JSONObject resp = new JSONObject();
                resp.put("ok", true);
                resp.put("result", result);
                writeJson(out, 200, resp);
                return;
            }

            if ("POST".equals(method) && "/api/chunker/preview".equals(pathOnly)) {
                JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                String sessionId = body.optString("sessionId", "").trim();
                JSONObject dimMap = body.optJSONObject("dimensionMapping");
                JSONObject pruning = body.optJSONObject("pruning");
                JSONObject preview = generatePreview(sessionId, dimMap, pruning);
                JSONObject resp = new JSONObject();
                resp.put("ok", true);
                resp.put("preview", preview);
                writeJson(out, 200, resp);
                return;
            }

            if ("GET".equals(method) && pathOnly.startsWith("/api/chunker/preview/")) {
                String rest = pathOnly.substring("/api/chunker/preview/".length());
                int slash = rest.indexOf('/');
                if (slash <= 0) {
                    writeError(out, 404, "Not found");
                    return;
                }
                String sessionId = URLDecoder.decode(rest.substring(0, slash), "UTF-8");
                String tileName = URLDecoder.decode(rest.substring(slash + 1), "UTF-8");
                SessionRecord s = getSession(sessionId);
                if (s == null || !TILE_RE.matcher(tileName).matches()) {
                    writeError(out, 404, "Tile not found");
                    return;
                }
                File tileFile = new File(s.previewDir, tileName);
                if (!tileFile.getCanonicalPath().startsWith(s.previewDir.getCanonicalPath() + File.separator)
                        || !tileFile.isFile()) {
                    writeError(out, 404, "Tile not found");
                    return;
                }
                writeFileStream(out, tileFile, "image/png", null);
                return;
            }

            if ("POST".equals(method) && "/api/chunker/convert".equals(pathOnly)) {
                JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                JSONObject jobStatus = startConversion(body);
                JSONObject resp = new JSONObject();
                resp.put("ok", true);
                resp.put("job", jobStatus);
                writeJson(out, 200, resp);
                return;
            }

            if (pathOnly.startsWith("/api/chunker/job/")) {
                String rest = pathOnly.substring("/api/chunker/job/".length());
                if ("POST".equals(method) && rest.endsWith("/cancel")) {
                    String jobId = URLDecoder.decode(rest.substring(0, rest.length() - "/cancel".length()), "UTF-8");
                    JobRecord rec = getJob(jobId);
                    if (rec == null) {
                        writeError(out, 404, "任务不存在");
                        return;
                    }
                    cancelJobRecord(rec);
                    JSONObject resp = new JSONObject();
                    resp.put("ok", true);
                    resp.put("job", rec.toJson());
                    writeJson(out, 200, resp);
                    return;
                }
                if ("GET".equals(method) && rest.endsWith("/download")) {
                    String jobId = URLDecoder.decode(rest.substring(0, rest.length() - "/download".length()), "UTF-8");
                    JobRecord rec = getJob(jobId);
                    if (rec == null || !"done".equals(rec.status) || rec.archiveFile == null || !rec.archiveFile.isFile()) {
                        writeError(out, 404, "转换产物不存在或尚未完成");
                        return;
                    }
                    if (queryStr != null && queryStr.contains("save=1")) {
                        String saved = saveArchiveToPublicDownloads(rec.archiveFile, rec.archiveName);
                        JSONObject resp = new JSONObject();
                        resp.put("ok", true);
                        resp.put("path", saved);
                        writeJson(out, 200, resp);
                        return;
                    }
                    String mime = rec.archiveName.endsWith(".mcworld")
                            ? "application/octet-stream"
                            : "application/zip";
                    writeFileStream(out, rec.archiveFile, mime, rec.archiveName);
                    return;
                }
                if ("GET".equals(method) && !rest.contains("/")) {
                    String jobId = URLDecoder.decode(rest, "UTF-8");
                    JobRecord rec = getJob(jobId);
                    if (rec == null) {
                        writeError(out, 404, "任务不存在");
                        return;
                    }
                    JSONObject resp = new JSONObject();
                    resp.put("ok", true);
                    resp.put("job", rec.toJson());
                    writeJson(out, 200, resp);
                    return;
                }
            }

            if ("POST".equals(method) && "/api/chunker/open".equals(pathOnly)) {
                JSONObject body = new JSONObject(new String(reqBody, StandardCharsets.UTF_8));
                String jobId = body.optString("jobId", "").trim();
                JobRecord rec = getJob(jobId);
                if (rec == null || !"done".equals(rec.status) || rec.archiveFile == null || !rec.archiveFile.isFile()) {
                    writeError(out, 400, "任务尚未完成或找不到输出文件");
                    return;
                }
                String savedPath = saveArchiveToPublicDownloads(rec.archiveFile, rec.archiveName);
                JSONObject resp = new JSONObject();
                resp.put("ok", true);
                resp.put("path", savedPath);
                writeJson(out, 200, resp);
                return;
            }

            writeError(out, 404, "未知的 Chunker 接口：" + pathOnly);
        } catch (Exception e) {
            String msg = e.getMessage() != null && !e.getMessage().trim().isEmpty()
                    ? e.getMessage().trim()
                    : e.getClass().getSimpleName();
            writeError(out, 400, msg);
        }
    }

    /**
     * Called by MainActivity's WebView DownloadListener when user clicks the download button.
     */
    public boolean exportJobToDownloadsByUrl(String url) {
        if (url == null) return false;
        Matcher m = Pattern.compile("/api/chunker/job/([a-f0-9-]{36})/download", Pattern.CASE_INSENSITIVE).matcher(url);
        if (!m.find()) return false;
        String jobId = m.group(1);
        JobRecord rec = getJob(jobId);
        if (rec == null || !"done".equals(rec.status) || rec.archiveFile == null || !rec.archiveFile.isFile()) {
            activity.runOnUiThread(() -> Toast.makeText(activity, "转换文件不存在或已过期", Toast.LENGTH_SHORT).show());
            return true;
        }
        jobExecutor.execute(() -> {
            try {
                String saved = saveArchiveToPublicDownloads(rec.archiveFile, rec.archiveName);
                activity.runOnUiThread(() ->
                        Toast.makeText(activity, "已保存到 " + saved, Toast.LENGTH_LONG).show());
            } catch (Exception e) {
                activity.runOnUiThread(() ->
                        Toast.makeText(activity, "保存失败：" + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        });
        return true;
    }

    public String saveArchiveToPublicDownloads(File srcFile, String fileName) throws IOException {
        String safeName = ChunkerRuntimeManager.sanitizeFileName(fileName);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
            values.put(MediaStore.Downloads.MIME_TYPE,
                    safeName.endsWith(".zip") ? "application/zip" : "application/octet-stream");
            values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Luoyue MCDevManager");
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            ContentResolver resolver = appContext.getContentResolver();
            Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                throw new IOException("无法写入系统下载目录");
            }
            try (InputStream is = new BufferedInputStream(new FileInputStream(srcFile), 65536);
                 OutputStream os = resolver.openOutputStream(uri)) {
                if (os == null) throw new IOException("无法打开目标输出流");
                byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) != -1) {
                    os.write(buf, 0, n);
                }
                os.flush();
            } catch (IOException e) {
                resolver.delete(uri, null, null);
                throw e;
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(uri, values, null, null);
            return "下载/Luoyue MCDevManager/" + safeName;
        } else {
            File ext = appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (ext == null) ext = new File(appContext.getFilesDir(), "exports");
            ext.mkdirs();
            File dst = new File(ext, safeName);
            ChunkerRuntimeManager.copyFile(srcFile, dst);
            return dst.getAbsolutePath();
        }
    }

    private void handleInspectMultipart(String contentType, InputStream socketIn, long contentLength, OutputStream out) throws IOException {
        File tmpUpload = new File(workRoot, "upload-" + UUID.randomUUID() + ".tmp");
        try {
            if (!runtime.isReady()) {
                drainQuiet(socketIn, contentLength);
                writeError(out, 400, runtime.buildEngineStatusJson().optString("error", "Chunker 引擎尚未安装"));
                return;
            }
            String boundary = extractBoundary(contentType);
            if (boundary == null || boundary.isEmpty()) {
                drainQuiet(socketIn, contentLength);
                writeError(out, 400, "无效的 multipart 上传请求");
                return;
            }
            String fileName = streamMultipartFileToDisk(socketIn, contentLength, boundary, tmpUpload);
            if (fileName == null || tmpUpload.length() == 0) {
                writeError(out, 400, "未收到有效的存档文件");
                return;
            }
            JSONObject result = inspectWorldFile(tmpUpload, fileName, "upload", true);
            JSONObject resp = new JSONObject();
            resp.put("ok", true);
            resp.put("result", result);
            writeJson(out, 200, resp);
        } catch (Exception e) {
            String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            writeError(out, 400, msg);
        } finally {
            tmpUpload.delete();
        }
    }

    private JSONObject inspectWorldFile(File sourceFile, String sourceLabel, String sourceMode, boolean deleteSourceAfter) throws Exception {
        cleanupStale();
        if (!runtime.isReady()) {
            throw new IOException(runtime.buildEngineStatusJson().optString("error", "请先下载或导入 Chunker 运行环境"));
        }

        String sessionId = UUID.randomUUID().toString();
        String anonymousId = UUID.randomUUID().toString();
        File sessionDir = new File(workRoot, "sessions/" + sessionId);
        File settingsDir = new File(sessionDir, "settings");
        File previewDir = new File(sessionDir, "preview");
        File workerDir = new File(sessionDir, "inspect-worker");
        settingsDir.mkdirs();
        previewDir.mkdirs();
        workerDir.mkdirs();

        try {
            File worldDir;
            if (sourceFile.isDirectory()) {
                worldDir = findWorldRoot(sourceFile, 2);
                if (worldDir == null) {
                    throw new IOException("该目录下未找到 level.dat");
                }
            } else {
                String lower = sourceLabel.toLowerCase(Locale.ROOT);
                if (!isSupportedArchive(lower)) {
                    throw new IOException("仅支持 .zip / .mcworld / .mctemplate / .tar / .tar.gz / .tgz 存档包");
                }
                File extractDir = new File(sessionDir, "extracted");
                extractDir.mkdirs();
                extractWorldArchive(sourceFile, lower, extractDir);
                worldDir = findWorldRoot(extractDir, 4);
                if (worldDir == null) {
                    throw new IOException("压缩包中未找到 level.dat，请确认它是有效的 Minecraft Java 或基岩版世界存档");
                }
            }

            if (deleteSourceAfter && sourceFile.isFile()) {
                sourceFile.delete();
            }

            // Run detect_version and settings sequentially inside ONE isolated :chunker JVM launch
            String detectReqId = UUID.randomUUID().toString();
            JSONObject detectReq = new JSONObject();
            detectReq.put("type", "detect_version");
            detectReq.put("requestId", detectReqId);
            detectReq.put("anonymousId", anonymousId);
            detectReq.put("inputPath", worldDir.getAbsolutePath());

            String settingsReqId = UUID.randomUUID().toString();
            JSONObject settingsReq = new JSONObject();
            settingsReq.put("type", "settings");
            settingsReq.put("requestId", settingsReqId);
            settingsReq.put("anonymousId", anonymousId);
            settingsReq.put("inputPath", worldDir.getAbsolutePath());
            settingsReq.put("outputPath", settingsDir.getAbsolutePath());

            List<JSONObject> responses = runWorkerRequests(
                    workerDir,
                    "正在解析存档版本与世界设置…",
                    Arrays.asList(detectReq, settingsReq),
                    150_000L,
                    true,
                    null,
                    null);

            JSONObject detectOut = responses.get(0);
            JSONObject inputObj = detectOut.optJSONObject("input");
            if (inputObj == null) inputObj = new JSONObject();
            String detectedType = "BEDROCK".equalsIgnoreCase(inputObj.optString("type", "")) ? "BEDROCK" : "JAVA";
            JSONObject detected = new JSONObject();
            detected.put("id", inputObj.optString("id", "UNKNOWN"));
            detected.put("version", inputObj.optString("version", "未知版本"));
            detected.put("type", detectedType);

            String warnings = detectOut.optString("warnings", "").trim();
            JSONArray writers = normalizeWriters(detectOut.optJSONArray("writers"));

            ParsedSettings parsed = new ParsedSettings();
            File dataJson = new File(settingsDir, "data.json");
            if (dataJson.isFile()) {
                String rawText = readFileText(dataJson);
                if (!rawText.trim().isEmpty()) {
                    parsed = parseSettingsDataJson(new JSONObject(rawText));
                }
            }

            String worldName = !parsed.worldName.isEmpty()
                    ? parsed.worldName
                    : sourceLabel.replaceAll("(?i)\\.(zip|mcworld|mctemplate|tar\\.gz|tgz|tar)$", "");

            SessionRecord rec = new SessionRecord();
            rec.sessionId = sessionId;
            rec.anonymousId = anonymousId;
            rec.sessionDir = sessionDir;
            rec.worldDir = worldDir;
            rec.settingsDir = settingsDir;
            rec.previewDir = previewDir;
            rec.sourceLabel = sourceLabel;
            rec.sourceMode = sourceMode;
            rec.detected = detected;
            rec.warnings = warnings.isEmpty() ? null : warnings;
            rec.writers = writers;
            rec.worldName = worldName;
            rec.createdAt = System.currentTimeMillis();
            rec.lastAccessAt = rec.createdAt;
            sessions.put(sessionId, rec);

            JSONObject result = new JSONObject();
            result.put("sessionId", sessionId);
            result.put("sourceLabel", sourceLabel);
            result.put("sourceMode", sourceMode);
            result.put("inputPath", worldDir.getAbsolutePath());
            result.put("detected", detected);
            if (rec.warnings != null) result.put("warnings", rec.warnings);
            result.put("writers", writers);
            result.put("worldName", worldName);
            result.put("dimensions", parsed.dimensions);
            result.put("settingsValues", parsed.settingsValues);
            result.put("settingsCatalog", parsed.settingsCatalog);
            result.put("mapCount", parsed.mapCount);
            return result;
        } catch (Exception e) {
            ChunkerRuntimeManager.deleteRecursive(sessionDir);
            throw e;
        }
    }

    private JSONObject generatePreview(String sessionId, JSONObject rawDimMap, JSONObject rawPruning) throws Exception {
        SessionRecord s = getSession(sessionId);
        if (s == null) throw new IOException("存档会话已过期或不存在，请重新选择存档。");
        if (!runtime.isReady()) throw new IOException("Chunker 引擎未就绪");

        ChunkerRuntimeManager.deleteRecursive(s.previewDir);
        s.previewDir.mkdirs();

        File workerDir = new File(s.sessionDir, "preview-worker-" + System.currentTimeMillis());
        workerDir.mkdirs();
        try {
            JSONObject req = new JSONObject();
            req.put("type", "preview");
            req.put("requestId", UUID.randomUUID().toString());
            req.put("anonymousId", s.anonymousId);
            req.put("inputPath", s.worldDir.getAbsolutePath());
            req.put("outputPath", s.previewDir.getAbsolutePath());

            JSONObject dimMap = normalizeDimensionMapping(rawDimMap);
            if (dimMap != null && dimMap.length() > 0) req.put("inputToOutputDimension", dimMap);
            JSONObject pruningList = buildPruningListPayload(rawPruning);
            if (pruningList != null) req.put("pruningList", pruningList);

            runWorkerRequests(workerDir, "正在渲染 2D 区块预览…", Collections.singletonList(req), 5 * 60_000L, false, null, null);
        } finally {
            ChunkerRuntimeManager.deleteRecursive(workerDir);
        }

        JSONArray tiles = new JSONArray();
        Map<String, int[]> bounds = new LinkedHashMap<>(); // [count, minRx, maxRx, minRz, maxRz]
        File[] files = s.previewDir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (!f.isFile()) continue;
                Matcher m = TILE_RE.matcher(f.getName());
                if (!m.matches()) continue;
                String dim = toModernDim(m.group(1));
                int rx = Integer.parseInt(m.group(2));
                int rz = Integer.parseInt(m.group(3));

                JSONObject tile = new JSONObject();
                tile.put("dimension", dim);
                tile.put("rx", rx);
                tile.put("rz", rz);
                tile.put("url", "/api/chunker/preview/"
                        + URLEncoder.encode(sessionId, "UTF-8") + "/"
                        + URLEncoder.encode(f.getName(), "UTF-8"));
                tiles.put(tile);

                int[] b = bounds.get(dim);
                if (b == null) {
                    bounds.put(dim, new int[]{1, rx, rx, rz, rz});
                } else {
                    b[0]++;
                    if (rx < b[1]) b[1] = rx;
                    if (rx > b[2]) b[2] = rx;
                    if (rz < b[3]) b[3] = rz;
                    if (rz > b[4]) b[4] = rz;
                }
            }
        }

        List<String> sortedDims = new ArrayList<>(bounds.keySet());
        sortedDims.sort((a, b) -> {
            int oa = dimOrder(a);
            int ob = dimOrder(b);
            return oa != ob ? Integer.compare(oa, ob) : a.compareTo(b);
        });
        JSONArray dimsArr = new JSONArray();
        for (String d : sortedDims) {
            int[] b = bounds.get(d);
            JSONObject obj = new JSONObject();
            obj.put("dimension", d);
            obj.put("tileCount", b[0]);
            obj.put("minRx", b[1]);
            obj.put("maxRx", b[2]);
            obj.put("minRz", b[3]);
            obj.put("maxRz", b[4]);
            dimsArr.put(obj);
        }

        JSONObject out = new JSONObject();
        out.put("sessionId", sessionId);
        out.put("dimensions", dimsArr);
        out.put("tiles", tiles);
        return out;
    }

    private JSONObject startConversion(JSONObject body) throws Exception {
        cleanupStale();
        String sessionId = body.optString("sessionId", "").trim();
        String outputType = body.optString("outputType", "").trim();
        SessionRecord s = getSession(sessionId);
        if (s == null) throw new IOException("存档会话已过期或不存在，请重新选择存档。");
        if (!runtime.isReady()) throw new IOException("Chunker 引擎未就绪");
        if (outputType.isEmpty()) throw new IOException("请选择目标版本格式");

        // Validate optional JSON mappings before launching worker
        JSONObject blockMappings = parseOptionalJsonObject(body.optString("mappingsJson", ""), "自定义方块映射");
        JSONObject biomeMappings = parseOptionalJsonObject(body.optString("biomeMappingsJson", ""), "生物群系映射");
        JSONObject customDims = parseOptionalJsonObject(body.optString("customDimensionsJson", ""), "自定义维度");

        String outputLabel = findWriterLabel(s.writers, outputType);
        boolean isBedrock = outputType.toUpperCase(Locale.ROOT).startsWith("BEDROCK");
        String archiveExt = isBedrock ? ".mcworld" : ".zip";

        JSONObject nbtSettings = body.optJSONObject("nbtSettings");
        String levelName = (nbtSettings != null && !nbtSettings.optString("LevelName", "").trim().isEmpty())
                ? nbtSettings.optString("LevelName", "").trim()
                : s.worldName;
        String safeBase = ChunkerRuntimeManager.sanitizeFileName(levelName);
        String archiveName = safeBase + "_" + outputType.toLowerCase(Locale.ROOT) + archiveExt;

        String jobId = UUID.randomUUID().toString();
        File jobDir = new File(workRoot, "jobs/" + jobId);
        File outputDir = new File(jobDir, "world");
        File workerDir = new File(jobDir, "worker");
        outputDir.mkdirs();
        workerDir.mkdirs();
        File archiveFile = new File(jobDir, archiveName);

        JSONObject flags = body.optJSONObject("converterSettings");
        JSONObject req = new JSONObject();
        req.put("type", "convert");
        req.put("requestId", jobId);
        req.put("anonymousId", s.anonymousId);
        req.put("inputPath", s.worldDir.getAbsolutePath());
        req.put("outputPath", outputDir.getAbsolutePath());
        req.put("outputType", outputType);
        req.put("copyNbt", flags != null && flags.optBoolean("copyNbt", false));
        req.put("skipMaps", flags != null && flags.optBoolean("skipMaps", false));
        req.put("skipLootTables", flags != null && flags.optBoolean("skipLootTables", false));
        req.put("skipItemConversion", flags != null && flags.optBoolean("skipItemConversion", false));
        req.put("skipBlockConnections", flags != null && flags.optBoolean("skipBlockConnections", false));
        req.put("enableCompact", flags == null || flags.optBoolean("enableCompact", true));
        req.put("discardEmptyChunks", flags != null && flags.optBoolean("discardEmptyChunks", false));
        req.put("preventYBiomeBlending", flags != null && flags.optBoolean("preventYBiomeBlending", false));
        req.put("customIdentifiers", flags == null || flags.optBoolean("customIdentifiers", true));

        JSONObject dimMap = normalizeDimensionMapping(body.optJSONObject("dimensionMapping"));
        if (dimMap != null && dimMap.length() > 0) req.put("inputToOutputDimension", dimMap);
        JSONObject pruningList = buildPruningListPayload(body.optJSONObject("pruning"));
        if (pruningList != null) req.put("pruningList", pruningList);
        if (nbtSettings != null && nbtSettings.length() > 0) req.put("nbtSettings", nbtSettings);
        if (blockMappings != null) req.put("mappings", blockMappings);
        if (biomeMappings != null) req.put("biomeMappings", biomeMappings);
        if (customDims != null) req.put("customDimensions", customDims);

        File jar = runtime.findInstalledJar();
        String ver = runtime.getInstalledJarVersion(jar);

        JobRecord job = new JobRecord();
        job.jobId = jobId;
        job.sessionId = sessionId;
        job.status = "running";
        job.percentage = 0.0;
        job.stateName = "正在启动 Chunker " + ver + " 转换引擎（独立进程）…";
        job.sourceLabel = s.sourceLabel;
        job.sourceVersion = formatWriterLabel(s.detected);
        job.outputType = outputType;
        job.outputLabel = outputLabel;
        job.warnings = s.warnings;
        job.startedAt = System.currentTimeMillis();
        job.jobDir = jobDir;
        job.workerDir = workerDir;
        job.outputDir = outputDir;
        job.archiveFile = archiveFile;
        job.archiveName = archiveName;
        jobs.put(jobId, job);

        jobExecutor.execute(() -> {
            try {
                runWorkerRequests(
                        workerDir,
                        "正在转换：" + safeBase + " → " + outputLabel,
                        Collections.singletonList(req),
                        30L * 60L * 1000L,
                        false,
                        (pct, stateRaw) -> {
                            if (!"running".equals(job.status)) return;
                            if (pct != null) {
                                job.percentage = Math.min(95.0, Math.round(pct * 10.0) / 10.0);
                            }
                            if (stateRaw != null && !stateRaw.isEmpty()) {
                                job.stateName = translateState(stateRaw);
                            }
                        },
                        job);

                if (job.cancelled || "cancelled".equals(job.status)) {
                    job.status = "cancelled";
                    job.stateName = "转换已取消";
                    job.finishedAt = System.currentTimeMillis();
                    return;
                }

                job.status = "packaging";
                job.percentage = 96.0;
                job.stateName = "正在打包为 " + archiveExt + " 文件…";
                long archiveSize = zipDirectory(outputDir, archiveFile);

                // Clean up raw uncompressed output folder to save phone storage
                ChunkerRuntimeManager.deleteRecursive(outputDir);

                job.status = "done";
                job.percentage = 100.0;
                job.stateName = "转换完成（可保存到系统下载目录）";
                job.archiveSize = archiveSize;
                job.downloadUrl = "/api/chunker/job/" + URLEncoder.encode(jobId, "UTF-8") + "/download";
                job.finishedAt = System.currentTimeMillis();
            } catch (Exception e) {
                if (job.cancelled || "cancelled".equals(job.status)) {
                    job.status = "cancelled";
                    job.stateName = "转换已取消";
                    job.error = null;
                } else {
                    job.status = "error";
                    job.stateName = "转换失败";
                    job.error = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                }
                job.finishedAt = System.currentTimeMillis();
            }
        });

        return job.toJson();
    }

    private interface ProgressCallback {
        void onUpdate(Double pct, String state);
    }

    private List<JSONObject> runWorkerRequests(
            File workerDir,
            String notifLabel,
            List<JSONObject> requests,
            long timeoutMs,
            boolean lightweight,
            ProgressCallback progressCb,
            JobRecord jobRef) throws Exception {
        synchronized (workerLock) {
            File jar = runtime.findInstalledJar();
            if (jar == null || !runtime.isJreInstalled()) {
                throw new IOException("Chunker 运行环境不完整，请重新安装");
            }
            workerDir.mkdirs();
            File stdoutFile = new File(workerDir, "stdout.jsonl");
            File stderrFile = new File(workerDir, "stderr.log");
            File exitFile = new File(workerDir, "exit.json");
            File stageFile = new File(workerDir, "stage.txt");
            File hsErrFile = new File(workerDir, "hs_err.log");
            File pidFile = new File(workerDir, "worker.pid");
            File doneFlag = new File(workerDir, "done.flag");
            stdoutFile.delete();
            stderrFile.delete();
            exitFile.delete();
            stageFile.delete();
            hsErrFile.delete();
            pidFile.delete();
            doneFlag.delete();

            JSONObject firstReq = requests.get(0);
            JSONObject killObj = new JSONObject();
            killObj.put("type", "kill");
            killObj.put("requestId", firstReq.optString("requestId", ""));
            killObj.put("anonymousId", firstReq.optString("anonymousId", ""));

            Intent svc = new Intent(appContext, ChunkerWorkerService.class);
            svc.setData(Uri.parse("chunker://job/" + System.nanoTime()));
            svc.putExtra(ChunkerWorkerService.EXTRA_JOB_DIR, workerDir.getAbsolutePath());
            svc.putExtra(ChunkerWorkerService.EXTRA_JRE_DIR, runtime.getJreDir().getAbsolutePath());
            svc.putExtra(ChunkerWorkerService.EXTRA_JAR_PATH, jar.getAbsolutePath());
            svc.putExtra(ChunkerWorkerService.EXTRA_INITIAL_REQ, firstReq.toString());
            svc.putExtra(ChunkerWorkerService.EXTRA_KILL_JSON, killObj.toString());
            svc.putExtra(ChunkerWorkerService.EXTRA_MAX_HEAP_MB, runtime.computeSafeMaxHeapMb());
            svc.putExtra(ChunkerWorkerService.EXTRA_LIGHTWEIGHT, lightweight);
            svc.putExtra(ChunkerWorkerService.EXTRA_LABEL, notifLabel);

            // Bind directly to foreground MainActivity so :chunker inherits TOP_APP priority (oom_adj=0)
            // and track real process death via kernel Binder DeathRecipient (NOT /proc/<pid>, which
            // MagicOS/EMUI hides across processes and causes false-positive kills after ~840ms!).
            final AtomicBoolean binderConnected = new AtomicBoolean(false);
            final AtomicBoolean binderDead = new AtomicBoolean(false);
            final ServiceConnection conn = new ServiceConnection() {
                @Override
                public void onServiceConnected(ComponentName name, IBinder service) {
                    binderConnected.set(true);
                    if (service != null) {
                        try {
                            service.linkToDeath(() -> binderDead.set(true), 0);
                        } catch (RemoteException e) {
                            binderDead.set(true);
                        }
                    }
                }
                @Override
                public void onServiceDisconnected(ComponentName name) {
                    binderDead.set(true);
                }
                @Override
                public void onBindingDied(ComponentName name) {
                    binderDead.set(true);
                }
            };
            boolean bound = false;
            try {
                int bindFlags = Context.BIND_AUTO_CREATE | Context.BIND_IMPORTANT | Context.BIND_ABOVE_CLIENT;
                bound = activity.bindService(svc, conn, bindFlags);
            } catch (Throwable ignored) {
                bound = false;
            }
            if (!bound) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appContext.startForegroundService(svc);
                } else {
                    appContext.startService(svc);
                }
            } else if (!lightweight) {
                // Best-effort foreground notification for long-running world conversion
                try {
                    appContext.startService(svc);
                } catch (Throwable ignored) {
                }
            }
            final boolean wasBound = bound;

            long startMs = System.currentTimeMillis();
            long fileOffset = 0L;
            StringBuilder lineBuf = new StringBuilder();
            List<JSONObject> results = new ArrayList<>();
            int nextIndexToQueue = 1;
            Integer workerPid = null;
            long workerDisappearedAt = 0L;

            try {
                while (results.size() < requests.size()) {
                    if (jobRef != null && jobRef.cancelled) {
                        new File(workerDir, "cancel.flag").createNewFile();
                        throw new IOException("任务已取消");
                    }
                    if (System.currentTimeMillis() - startMs > timeoutMs) {
                        throw new IOException("Chunker 任务执行超时");
                    }

                    if (workerPid == null && pidFile.isFile()) {
                        try {
                            workerPid = Integer.parseInt(readFileText(pidFile).trim());
                        } catch (Exception ignored) {
                        }
                    }

                    if (stdoutFile.isFile() && stdoutFile.length() > fileOffset) {
                        try (RandomAccessFile raf = new RandomAccessFile(stdoutFile, "r")) {
                            raf.seek(fileOffset);
                            byte[] chunk = new byte[16384];
                            int n;
                            while ((n = raf.read(chunk)) > 0) {
                                fileOffset += n;
                                lineBuf.append(new String(chunk, 0, n, StandardCharsets.UTF_8));
                            }
                        }
                        int nl;
                        while ((nl = lineBuf.indexOf("\n")) != -1) {
                            String line = lineBuf.substring(0, nl).trim();
                            lineBuf.delete(0, nl + 1);
                            if (!line.startsWith("{")) continue;
                            JSONObject msg;
                            try {
                                msg = new JSONObject(line);
                            } catch (Exception ignored) {
                                continue;
                            }
                            String type = msg.optString("type", "").toLowerCase(Locale.ROOT);
                            if ("progress".equals(type)) {
                                if (progressCb != null && msg.has("percentage")) {
                                    double pct = msg.optDouble("percentage", Double.NaN);
                                    if (Double.isFinite(pct)) {
                                        progressCb.onUpdate(Math.max(0.0, Math.min(100.0, pct)), null);
                                    }
                                }
                            } else if ("progress_state".equals(type)) {
                                if (progressCb != null) {
                                    progressCb.onUpdate(null, msg.optString("name", ""));
                                }
                            } else if ("response".equals(type)) {
                                JSONObject outObj = msg.optJSONObject("output");
                                results.add(outObj != null ? outObj : new JSONObject());
                                if (nextIndexToQueue < requests.size()) {
                                    int seqNum = nextIndexToQueue + 1; // req_2.json, req_3.json
                                    File tmpReq = new File(workerDir, "req_" + seqNum + ".tmp");
                                    File finalReq = new File(workerDir, "req_" + seqNum + ".json");
                                    writeText(tmpReq, requests.get(nextIndexToQueue).toString() + "\n");
                                    tmpReq.renameTo(finalReq);
                                    nextIndexToQueue++;
                                }
                            } else if ("error".equals(type)) {
                                boolean wasCancelled = msg.optBoolean("cancelled", false)
                                        || (jobRef != null && jobRef.cancelled);
                                String errText = msg.optString("error", "").trim();
                                if (errText.isEmpty()) errText = msg.optString("internalError", "").trim();
                                if (errText.isEmpty()) errText = wasCancelled ? "转换已取消" : "Chunker 处理失败";
                                throw new IOException(errText);
                            }
                        }
                        if (results.size() >= requests.size()) {
                            break;
                        }
                    }

                    if (exitFile.isFile()) {
                        // Re-drain stdout once in case Messenger emitted response right before exiting
                        if (stdoutFile.isFile() && stdoutFile.length() > fileOffset) {
                            continue;
                        }
                        String exitRaw = readFileText(exitFile).trim();
                        String err = "";
                        String stage = "";
                        int code = -1;
                        try {
                            JSONObject ex = new JSONObject(exitRaw);
                            code = ex.optInt("exitCode", -1);
                            err = ex.optString("error", "").trim();
                            stage = ex.optString("stage", "").trim();
                        } catch (Exception ignored) {
                        }
                        String diagText = buildCrashDiagnostics(stage, stageFile, hsErrFile, stdoutFile, stderrFile);
                        String logTail = workerPid != null ? readLogcatTail(workerPid) : "";
                        StringBuilder sb = new StringBuilder();
                        sb.append("Chunker 引擎进程退出（code ").append(code).append("）");
                        if (!err.isEmpty()) sb.append("：").append(err);
                        if (!diagText.isEmpty()) sb.append(" | ").append(diagText);
                        if (!logTail.isEmpty()) sb.append(" | logcat=[").append(logTail).append("]");
                        throw new IOException(sb.toString());
                    }

                    boolean confirmedDead = wasBound
                            ? binderDead.get()
                            : (workerPid != null && !new File("/proc/" + workerPid).exists());

                    if (confirmedDead) {
                        if (workerDisappearedAt == 0L) {
                            workerDisappearedAt = System.currentTimeMillis();
                        } else if (System.currentTimeMillis() - workerDisappearedAt > 500L) {
                            if (stdoutFile.isFile() && stdoutFile.length() > fileOffset) continue;
                            if (exitFile.isFile()) continue;
                            long elapsedMs = System.currentTimeMillis() - startMs;
                            String exitReason = workerPid != null ? queryHistoricalExitReason(appContext, workerPid) : "";
                            String logTail = workerPid != null ? readLogcatTail(workerPid) : "";
                            String diagText = buildCrashDiagnostics("", stageFile, hsErrFile, stdoutFile, stderrFile);
                            StringBuilder sb = new StringBuilder("Chunker 独立进程异常终止");
                            sb.append(" (").append(elapsedMs).append("ms, curPid=").append(workerPid).append(")");
                            if (!exitReason.isEmpty()) sb.append(" [").append(exitReason).append("]");
                            if (!diagText.isEmpty()) sb.append("：").append(diagText);
                            if (!logTail.isEmpty()) sb.append(" | logcat=[").append(logTail).append("]");
                            throw new IOException(sb.toString());
                        }
                    } else if (workerPid == null && !binderConnected.get() && System.currentTimeMillis() - startMs > 18_000L) {
                        throw new IOException("无法拉起 Chunker 后台进程，请在系统「应用启动管理」中允许本应用关联启动与后台活动");
                    }

                    Thread.sleep(140L);
                }
                return results;
            } finally {
                try {
                    doneFlag.createNewFile();
                } catch (Exception ignored) {
                }
                if (wasBound) {
                    try {
                        activity.unbindService(conn);
                    } catch (Throwable ignored) {
                    }
                }
                try {
                    appContext.stopService(new Intent(appContext, ChunkerWorkerService.class));
                } catch (Throwable ignored) {
                }
                if (workerPid != null) {
                    final int pidToClean = workerPid;
                    jobExecutor.execute(() -> {
                        try {
                            Thread.sleep(1200L);
                            if (!binderDead.get()) {
                                Process.killProcess(pidToClean);
                            }
                        } catch (Throwable ignored) {
                        }
                    });
                }
            }
        }
    }

    private void cancelJobRecord(JobRecord rec) {
        if ("running".equals(rec.status) || "queued".equals(rec.status)) {
            rec.cancelled = true;
            rec.status = "cancelled";
            rec.stateName = "正在取消转换…";
            try {
                if (rec.workerDir != null) {
                    new File(rec.workerDir, "cancel.flag").createNewFile();
                    File pidFile = new File(rec.workerDir, "worker.pid");
                    if (pidFile.isFile()) {
                        int pid = Integer.parseInt(readFileText(pidFile).trim());
                        jobExecutor.execute(() -> {
                            try {
                                Thread.sleep(1000L);
                                if (new File("/proc/" + pid).exists()) {
                                    Process.killProcess(pid);
                                }
                            } catch (Throwable ignored) {
                            }
                        });
                    }
                }
                appContext.stopService(new Intent(appContext, ChunkerWorkerService.class));
            } catch (Throwable ignored) {
            }
        }
    }

    private SessionRecord getSession(String id) {
        if (id == null || !UUID_RE.matcher(id).matches()) return null;
        SessionRecord s = sessions.get(id);
        if (s != null) s.lastAccessAt = System.currentTimeMillis();
        return s;
    }

    private JobRecord getJob(String id) {
        if (id == null || !UUID_RE.matcher(id).matches()) return null;
        return jobs.get(id);
    }

    private boolean isInsideCachePicks(File f) {
        try {
            File picksDir = new File(appContext.getCacheDir(), "chunker-picks");
            return f.getCanonicalPath().startsWith(picksDir.getCanonicalPath() + File.separator);
        } catch (Exception e) {
            return false;
        }
    }

    private void cleanupStale() {
        long now = System.currentTimeMillis();
        Iterator<Map.Entry<String, SessionRecord>> sit = sessions.entrySet().iterator();
        while (sit.hasNext()) {
            SessionRecord s = sit.next().getValue();
            if (now - s.lastAccessAt > MAX_ENTRY_AGE_MS) {
                sit.remove();
                ChunkerRuntimeManager.deleteRecursive(s.sessionDir);
            }
        }
        Iterator<Map.Entry<String, JobRecord>> jit = jobs.entrySet().iterator();
        while (jit.hasNext()) {
            JobRecord j = jit.next().getValue();
            if (!"running".equals(j.status) && !"packaging".equals(j.status)
                    && now - j.startedAt > MAX_ENTRY_AGE_MS) {
                jit.remove();
                ChunkerRuntimeManager.deleteRecursive(j.jobDir);
            }
        }
    }

    private static boolean isSupportedArchive(String lowerName) {
        return lowerName.endsWith(".zip")
                || lowerName.endsWith(".mcworld")
                || lowerName.endsWith(".mctemplate")
                || lowerName.endsWith(".tar")
                || lowerName.endsWith(".tgz")
                || lowerName.endsWith(".tar.gz");
    }

    private static void extractWorldArchive(File archive, String lowerName, File destDir) throws IOException {
        if (lowerName.endsWith(".tar.gz") || lowerName.endsWith(".tgz")) {
            try (InputStream is = new GZIPInputStream(new BufferedInputStream(new FileInputStream(archive), 65536), 65536)) {
                ChunkerRuntimeManager.extractTarStream(is, destDir, null);
            }
            return;
        }
        if (lowerName.endsWith(".tar")) {
            try (InputStream is = new BufferedInputStream(new FileInputStream(archive), 65536)) {
                ChunkerRuntimeManager.extractTarStream(is, destDir, null);
            }
            return;
        }
        String canonicalDest = destDir.getCanonicalPath() + File.separator;
        byte[] buf = new byte[32768];
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(archive), 65536))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName().replace('\\', '/');
                while (name.startsWith("/")) name = name.substring(1);
                if (name.isEmpty() || name.contains("..") || name.startsWith("__MACOSX/")) {
                    zis.closeEntry();
                    continue;
                }
                File out = new File(destDir, name);
                if (!out.getCanonicalPath().startsWith(canonicalDest)) {
                    zis.closeEntry();
                    continue;
                }
                if (entry.isDirectory()) {
                    out.mkdirs();
                } else {
                    File parent = out.getParentFile();
                    if (parent != null) parent.mkdirs();
                    try (OutputStream os = new BufferedOutputStream(new FileOutputStream(out), 32768)) {
                        int n;
                        while ((n = zis.read(buf)) != -1) {
                            os.write(buf, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private static long zipDirectory(File sourceDir, File outZip) throws IOException {
        byte[] buf = new byte[65536];
        try (ZipOutputStream zos = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(outZip), 65536))) {
            zos.setLevel(5);
            zipFolderRecursive(sourceDir, sourceDir, zos, buf);
        }
        return outZip.length();
    }

    private static void zipFolderRecursive(File root, File current, ZipOutputStream zos, byte[] buf) throws IOException {
        File[] children = current.listFiles();
        if (children == null) return;
        String rootPath = root.getAbsolutePath();
        for (File f : children) {
            String rel = f.getAbsolutePath().substring(rootPath.length()).replace('\\', '/');
            while (rel.startsWith("/")) rel = rel.substring(1);
            if (rel.isEmpty()) continue;
            if (f.isDirectory()) {
                ZipEntry ze = new ZipEntry(rel + "/");
                zos.putNextEntry(ze);
                zos.closeEntry();
                zipFolderRecursive(root, f, zos, buf);
            } else if (f.isFile()) {
                ZipEntry ze = new ZipEntry(rel);
                ze.setTime(f.lastModified());
                zos.putNextEntry(ze);
                try (InputStream is = new BufferedInputStream(new FileInputStream(f), 65536)) {
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        zos.write(buf, 0, n);
                    }
                }
                zos.closeEntry();
            }
        }
    }

    private static File findWorldRoot(File dir, int maxDepth) {
        if (dir == null || !dir.isDirectory() || maxDepth < 0) return null;
        if (new File(dir, "level.dat").isFile()) return dir;
        File[] children = dir.listFiles();
        if (children == null) return null;
        for (File c : children) {
            if (!c.isDirectory() || "__MACOSX".equals(c.getName()) || c.getName().startsWith(".")) continue;
            File found = findWorldRoot(c, maxDepth - 1);
            if (found != null) return found;
        }
        return null;
    }

    private static JSONArray normalizeWriters(JSONArray raw) {
        JSONArray out = new JSONArray();
        if (raw == null) return out;
        for (int i = 0; i < raw.length(); i++) {
            JSONObject item = raw.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "").trim();
            String ver = item.optString("version", "").trim();
            String type = item.optString("type", "").trim().toUpperCase(Locale.ROOT);
            if (!id.isEmpty() && !ver.isEmpty() && ("JAVA".equals(type) || "BEDROCK".equals(type))) {
                try {
                    JSONObject w = new JSONObject();
                    w.put("id", id);
                    w.put("version", ver);
                    w.put("type", type);
                    out.put(w);
                } catch (Exception ignored) {
                }
            }
        }
        return out;
    }

    private static ParsedSettings parseSettingsDataJson(JSONObject raw) {
        ParsedSettings ps = new ParsedSettings();
        try {
            JSONObject rawSettings = raw.optJSONObject("settings");
            if (rawSettings != null) {
                Iterator<String> keys = rawSettings.keys();
                while (keys.hasNext()) {
                    String category = keys.next();
                    Object val = rawSettings.opt(category);
                    if (val instanceof JSONArray) {
                        JSONArray arr = (JSONArray) val;
                        JSONArray fields = new JSONArray();
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject item = arr.optJSONObject(i);
                            if (item == null) continue;
                            String name = item.optString("name", "").trim();
                            if (name.isEmpty()) continue;
                            Object fv = item.opt("value");
                            ps.settingsValues.put(name, fv == null ? JSONObject.NULL : fv);

                            JSONObject field = new JSONObject();
                            field.put("name", name);
                            field.put("type", item.optString("type", fv instanceof Boolean ? "boolean" : fv instanceof Number ? "number" : "string"));
                            field.put("value", fv == null ? JSONObject.NULL : fv);
                            if (item.has("description") && !item.isNull("description")) {
                                field.put("description", item.optString("description", ""));
                            }
                            field.put("category", category);
                            JSONArray opts = item.optJSONArray("options");
                            if (opts != null) {
                                JSONArray strOpts = new JSONArray();
                                for (int j = 0; j < opts.length(); j++) {
                                    strOpts.put(String.valueOf(opts.opt(j)));
                                }
                                field.put("options", strOpts);
                            }
                            fields.put(field);
                        }
                        if (fields.length() > 0) ps.settingsCatalog.put(category, fields);
                    } else if (val != null) {
                        ps.settingsValues.put(category, val);
                    }
                }
            }

            JSONObject rawDims = raw.optJSONObject("dimensions");
            if (rawDims != null) {
                List<String> keys = new ArrayList<>();
                Iterator<String> it = rawDims.keys();
                while (it.hasNext()) keys.add(it.next());
                keys.sort((a, b) -> {
                    String ma = toModernDim(a);
                    String mb = toModernDim(b);
                    int oa = dimOrder(ma);
                    int ob = dimOrder(mb);
                    return oa != ob ? Integer.compare(oa, ob) : ma.compareTo(mb);
                });
                for (String k : keys) {
                    JSONArray regions = rawDims.optJSONArray(k);
                    if (regions == null) continue;
                    int minRx = Integer.MAX_VALUE, maxRx = Integer.MIN_VALUE;
                    int minRz = Integer.MAX_VALUE, maxRz = Integer.MIN_VALUE;
                    boolean hasBounds = false;
                    for (int i = 0; i < regions.length(); i++) {
                        JSONArray pair = regions.optJSONArray(i);
                        if (pair != null && pair.length() >= 2) {
                            int rx = pair.optInt(0, 0);
                            int rz = pair.optInt(1, 0);
                            hasBounds = true;
                            if (rx < minRx) minRx = rx;
                            if (rx > maxRx) maxRx = rx;
                            if (rz < minRz) minRz = rz;
                            if (rz > maxRz) maxRz = rz;
                        }
                    }
                    JSONObject d = new JSONObject();
                    d.put("dimension", toModernDim(k));
                    d.put("regionCount", regions.length());
                    if (hasBounds) {
                        d.put("minRegionX", minRx);
                        d.put("maxRegionX", maxRx);
                        d.put("minRegionZ", minRz);
                        d.put("maxRegionZ", maxRz);
                    }
                    ps.dimensions.put(d);
                }
            }

            JSONArray rawMaps = raw.optJSONArray("maps");
            ps.mapCount = rawMaps != null ? rawMaps.length() : 0;
            String ln = ps.settingsValues.optString("LevelName", "").trim();
            ps.worldName = ln;
        } catch (Exception ignored) {
        }
        return ps;
    }

    private static String toModernDim(String raw) {
        if (raw == null) return "minecraft:overworld";
        String t = raw.trim();
        String u = t.toUpperCase(Locale.ROOT);
        if ("OVERWORLD".equals(u) || "0".equals(u) || "MINECRAFT:OVERWORLD".equals(u)) return "minecraft:overworld";
        if ("NETHER".equals(u) || "THE_NETHER".equals(u) || "1".equals(u) || "MINECRAFT:THE_NETHER".equals(u)) return "minecraft:the_nether";
        if ("THE_END".equals(u) || "END".equals(u) || "2".equals(u) || "MINECRAFT:THE_END".equals(u)) return "minecraft:the_end";
        return t;
    }

    private static int dimOrder(String modern) {
        int idx = VANILLA_DIMS.indexOf(modern);
        return idx >= 0 ? idx : 99;
    }

    private static JSONObject normalizeDimensionMapping(JSONObject raw) {
        if (raw == null) return null;
        JSONObject out = new JSONObject();
        Iterator<String> keys = raw.keys();
        while (keys.hasNext()) {
            String k = keys.next();
            if (raw.isNull(k)) continue;
            String v = raw.optString(k, "").trim();
            if (v.isEmpty()) continue;
            try {
                out.put(toModernDim(k), toModernDim(v));
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    private static JSONObject buildPruningListPayload(JSONObject raw) {
        if (raw == null) return null;
        JSONObject configs = new JSONObject();
        Iterator<String> keys = raw.keys();
        while (keys.hasNext()) {
            String dim = keys.next();
            JSONObject cfg = raw.optJSONObject(dim);
            if (cfg == null) continue;
            JSONArray regs = cfg.optJSONArray("regions");
            if (regs == null || regs.length() == 0) continue;
            JSONArray cleanRegs = new JSONArray();
            for (int i = 0; i < regs.length(); i++) {
                JSONObject r = regs.optJSONObject(i);
                if (r == null) continue;
                int x1 = r.optInt("minChunkX", 0);
                int x2 = r.optInt("maxChunkX", 0);
                int z1 = r.optInt("minChunkZ", 0);
                int z2 = r.optInt("maxChunkZ", 0);
                try {
                    JSONObject cr = new JSONObject();
                    cr.put("minChunkX", Math.min(x1, x2));
                    cr.put("minChunkZ", Math.min(z1, z2));
                    cr.put("maxChunkX", Math.max(x1, x2));
                    cr.put("maxChunkZ", Math.max(z1, z2));
                    cleanRegs.put(cr);
                } catch (Exception ignored) {
                }
            }
            if (cleanRegs.length() > 0) {
                try {
                    JSONObject entry = new JSONObject();
                    entry.put("include", cfg.optBoolean("include", false));
                    entry.put("regions", cleanRegs);
                    configs.put(toModernDim(dim), entry);
                } catch (Exception ignored) {
                }
            }
        }
        if (configs.length() == 0) return null;
        try {
            JSONObject wrapper = new JSONObject();
            wrapper.put("configs", configs);
            return wrapper;
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject parseOptionalJsonObject(String raw, String label) throws IOException {
        if (raw == null || raw.trim().isEmpty()) return null;
        String t = raw.trim();
        if (!t.startsWith("{")) {
            throw new IOException(label + " 必须是有效的 JSON 对象");
        }
        try {
            return new JSONObject(t);
        } catch (Exception e) {
            throw new IOException(label + " JSON 语法错误：" + e.getMessage());
        }
    }

    private static String formatWriterLabel(JSONObject w) {
        if (w == null) return "未知版本";
        String type = "BEDROCK".equalsIgnoreCase(w.optString("type", "")) ? "基岩版 Bedrock" : "Java 版";
        return type + " " + w.optString("version", w.optString("id", ""));
    }

    private static String findWriterLabel(JSONArray writers, String outputType) {
        if (writers != null) {
            for (int i = 0; i < writers.length(); i++) {
                JSONObject w = writers.optJSONObject(i);
                if (w != null && outputType.equals(w.optString("id", ""))) {
                    return formatWriterLabel(w);
                }
            }
        }
        boolean isBedrock = outputType.toUpperCase(Locale.ROOT).startsWith("BEDROCK");
        String cleaned = outputType
                .replaceFirst("(?i)^BEDROCK_R?", "")
                .replaceFirst("(?i)^JAVA_", "")
                .replace('_', '.');
        return (isBedrock ? "基岩版 Bedrock " : "Java 版 ") + cleaned;
    }

    private static String translateState(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (s.isEmpty()) return "正在处理世界数据…";
        String lower = s.toLowerCase(Locale.ROOT);
        if (lower.contains("reading level")) return "读取世界元数据（" + s + "）";
        if (lower.contains("reading world")) return "读取维度区块（" + s + "）";
        if (lower.contains("converting")) return "转换方块与实体（" + s + "）";
        if (lower.contains("writing")) return "写入目标存档（" + s + "）";
        if (lower.contains("compacting")) return "压缩 LevelDB 数据库（" + s + "）";
        if (lower.contains("flushing") || lower.contains("saving")) return "刷盘与封存存档（" + s + "）";
        if (lower.contains("preview")) return "渲染 2D 区块预览（" + s + "）";
        return s;
    }

    private static String extractBoundary(String contentType) {
        for (String part : contentType.split(";")) {
            String t = part.trim();
            if (t.toLowerCase(Locale.ROOT).startsWith("boundary=")) {
                String b = t.substring("boundary=".length()).trim();
                if (b.startsWith("\"") && b.endsWith("\"") && b.length() >= 2) {
                    b = b.substring(1, b.length() - 1);
                }
                return b;
            }
        }
        return null;
    }

    /**
     * Streams a single uploaded file from multipart/form-data straight to disk
     * using bounded memory (64 KB sliding buffer) so 200+ MB worlds never OOM.
     */
    private static String streamMultipartFileToDisk(
            InputStream rawIn, long contentLength, String boundary, File outFile) throws IOException {
        LimitedInputStream in = new LimitedInputStream(rawIn, contentLength);
        String delimLine = "--" + boundary;
        String line;
        while ((line = readAsciiLine(in)) != null) {
            if (line.equals(delimLine)) break;
        }
        if (line == null) return null;

        String fileName = "world.zip";
        while (true) {
            String h = readAsciiLine(in);
            if (h == null || h.isEmpty()) break;
            if (h.toLowerCase(Locale.ROOT).startsWith("content-disposition:")) {
                Matcher mStar = Pattern.compile("filename\\*=(?:UTF-8''|utf-8'')([^;\\s]+)").matcher(h);
                if (mStar.find()) {
                    fileName = URLDecoder.decode(mStar.group(1), "UTF-8");
                } else {
                    Matcher m = Pattern.compile("filename=\"([^\"]+)\"").matcher(h);
                    if (m.find()) fileName = m.group(1);
                }
            }
        }

        byte[] needle = ("\r\n--" + boundary).getBytes(StandardCharsets.US_ASCII);
        int needleLen = needle.length;
        byte[] buf = new byte[65536 + needleLen];
        int buffered = 0;
        boolean found = false;

        try (OutputStream os = new BufferedOutputStream(new FileOutputStream(outFile), 65536)) {
            while (!found) {
                int n = in.read(buf, buffered, buf.length - buffered);
                if (n == -1) {
                    if (buffered > 0) os.write(buf, 0, buffered);
                    break;
                }
                buffered += n;
                int hit = indexOfBytes(buf, buffered, needle);
                if (hit >= 0) {
                    if (hit > 0) os.write(buf, 0, hit);
                    found = true;
                } else if (buffered > needleLen) {
                    int safeWrite = buffered - needleLen;
                    os.write(buf, 0, safeWrite);
                    System.arraycopy(buf, safeWrite, buf, 0, needleLen);
                    buffered = needleLen;
                }
            }
        }
        // Drain any remaining multipart epilogue bytes cleanly
        byte[] sink = new byte[4096];
        while (in.read(sink) != -1) {
            // drain
        }
        return fileName;
    }

    private static int indexOfBytes(byte[] haystack, int len, byte[] needle) {
        int nLen = needle.length;
        if (nLen == 0 || len < nLen) return -1;
        byte first = needle[0];
        int max = len - nLen;
        for (int i = 0; i <= max; i++) {
            if (haystack[i] != first) continue;
            boolean ok = true;
            for (int j = 1; j < nLen; j++) {
                if (haystack[i + j] != needle[j]) {
                    ok = false;
                    break;
                }
            }
            if (ok) return i;
        }
        return -1;
    }

    private static String readAsciiLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int prev = -1;
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') {
                byte[] arr = bos.toByteArray();
                int len = (arr.length > 0 && prev == '\r') ? arr.length - 1 : arr.length;
                return new String(arr, 0, len, StandardCharsets.UTF_8);
            }
            bos.write(b);
            prev = b;
        }
        return bos.size() > 0 ? new String(bos.toByteArray(), StandardCharsets.UTF_8) : null;
    }

    private static void drainQuiet(InputStream in, long count) {
        if (count <= 0) return;
        byte[] buf = new byte[8192];
        long rem = count;
        try {
            while (rem > 0) {
                int n = in.read(buf, 0, (int) Math.min(buf.length, rem));
                if (n == -1) break;
                rem -= n;
            }
        } catch (Exception ignored) {
        }
    }

    private static String readFileText(File file) throws IOException {
        if (!file.isFile()) return "";
        try (InputStream is = new FileInputStream(file)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = is.read(buf)) != -1) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static String queryHistoricalExitReason(Context ctx, int pid) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "";
        try {
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return "";
            List<ApplicationExitInfo> list = am.getHistoricalProcessExitReasons(ctx.getPackageName(), pid, 4);
            if (list == null || list.isEmpty()) return "";
            for (ApplicationExitInfo info : list) {
                if (info.getPid() == pid) {
                    String r;
                    switch (info.getReason()) {
                        case ApplicationExitInfo.REASON_EXIT_SELF: r = "EXIT_SELF"; break;
                        case ApplicationExitInfo.REASON_SIGNALED: r = "SIGNALED"; break;
                        case ApplicationExitInfo.REASON_LOW_MEMORY: r = "LOW_MEMORY"; break;
                        case ApplicationExitInfo.REASON_CRASH: r = "CRASH"; break;
                        case ApplicationExitInfo.REASON_CRASH_NATIVE: r = "CRASH_NATIVE"; break;
                        case ApplicationExitInfo.REASON_ANR: r = "ANR"; break;
                        case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: r = "EXCESSIVE_RES"; break;
                        case ApplicationExitInfo.REASON_USER_REQUESTED: r = "USER_REQ"; break;
                        case ApplicationExitInfo.REASON_PERMISSION_CHANGE: r = "PERM_CHG"; break;
                        case ApplicationExitInfo.REASON_OTHER: r = "OTHER"; break;
                        default: r = "REASON_" + info.getReason(); break;
                    }
                    String desc = info.getDescription();
                    long pssMb = info.getPss() / 1024L;
                    long rssMb = info.getRss() / 1024L;
                    String full = info.toString();
                    String sub = "";
                    Matcher sm = Pattern.compile("subreason=([^\\s]+(?:\\s*\\([^)]*\\))?)").matcher(full);
                    if (sm.find()) sub = " sub=" + sm.group(1);
                    return r + " sig=" + info.getStatus() + sub
                            + " imp=" + info.getImportance()
                            + " rss=" + rssMb + "M pss=" + pssMb + "M"
                            + " pid=" + info.getPid()
                            + (desc != null && !desc.trim().isEmpty() ? (" desc=" + desc.trim()) : "");
                }
            }
        } catch (Throwable ignored) {
        }
        return "";
    }

    private static String readLogcatTail(int pid) {
        java.lang.Process p = null;
        try {
            p = Runtime.getRuntime().exec(new String[]{"logcat", "-d", "-t", "60", "-v", "tag", "--pid=" + pid});
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            try (InputStream is = p.getInputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                    if (bos.size() > 16384) break;
                }
            }
            String raw = new String(bos.toByteArray(), StandardCharsets.UTF_8);
            List<String> lines = new ArrayList<>();
            for (String l : raw.split("\n")) {
                String t = l.trim();
                if (t.isEmpty() || t.startsWith("---------")) continue;
                if (t.contains("avc: granted")) continue;
                if (t.startsWith("E/") || t.startsWith("F/") || t.startsWith("A/")
                        || t.contains("DEBUG") || t.contains("libc") || t.contains("ChunkerJvm")
                        || t.contains("Fatal") || t.contains("SIG")) {
                    lines.add(t);
                }
            }
            if (lines.isEmpty()) return "";
            int from = Math.max(0, lines.size() - 5);
            String joined = String.join(" ; ", lines.subList(from, lines.size()));
            return joined.length() > 380 ? joined.substring(joined.length() - 380) : joined;
        } catch (Throwable ignored) {
            return "";
        } finally {
            if (p != null) {
                try { p.destroy(); } catch (Throwable ignored) {}
            }
        }
    }

    private static String buildCrashDiagnostics(
            String exitStage, File stageFile, File hsErrFile, File stdoutFile, File stderrFile) {
        List<String> parts = new ArrayList<>();
        try {
            String st = exitStage != null ? exitStage.trim() : "";
            if (st.isEmpty() && stageFile.isFile()) st = readFileText(stageFile).trim();
            if (!st.isEmpty()) parts.add("stage=" + st);
        } catch (Exception ignored) {
        }
        try {
            if (hsErrFile.isFile() && hsErrFile.length() > 0) {
                String hs = readFileText(hsErrFile);
                List<String> hsLines = new ArrayList<>();
                for (String rawLine : hs.split("\n")) {
                    String l = rawLine.trim();
                    if (l.startsWith("#") && l.length() > 2 && !l.startsWith("# If you would")
                            && !l.startsWith("#   http") && !l.startsWith("# The crash happened")) {
                        hsLines.add(l.substring(1).trim());
                        if (hsLines.size() >= 5) break;
                    }
                }
                if (!hsLines.isEmpty()) parts.add("hs_err=[" + String.join(" ; ", hsLines) + "]");
            }
        } catch (Exception ignored) {
        }
        try {
            if (stdoutFile.isFile() && stdoutFile.length() > 0) {
                String outTxt = readFileText(stdoutFile);
                List<String> nonJson = new ArrayList<>();
                for (String rawLine : outTxt.split("\n")) {
                    String l = rawLine.trim();
                    if (!l.isEmpty() && !l.startsWith("{")) nonJson.add(l);
                }
                if (!nonJson.isEmpty()) {
                    int from = Math.max(0, nonJson.size() - 5);
                    parts.add("stdout=[" + String.join(" ; ", nonJson.subList(from, nonJson.size())) + "]");
                }
            }
        } catch (Exception ignored) {
        }
        String errTail = readStderrTail(stderrFile);
        if (!errTail.isEmpty()) parts.add("stderr=[" + errTail + "]");
        String joined = String.join(" | ", parts);
        return joined.length() > 800 ? joined.substring(0, 800) : joined;
    }

    private static String readStderrTail(File stderrFile) {
        if (!stderrFile.isFile() || stderrFile.length() == 0) return "";
        try {
            String text = readFileText(stderrFile).trim();
            if (text.isEmpty()) return "";
            String[] lines = text.split("\n");
            List<String> tail = new ArrayList<>();
            for (int i = Math.max(0, lines.length - 6); i < lines.length; i++) {
                String l = lines[i].trim();
                if (!l.isEmpty()) tail.add(l);
            }
            String joined = String.join(" ; ", tail);
            return joined.length() > 420 ? joined.substring(joined.length() - 420) : joined;
        } catch (Exception e) {
            return "";
        }
    }

    private static void writeText(File file, String content) throws IOException {
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static void writeJson(OutputStream out, int status, JSONObject obj) throws IOException {
        byte[] body = obj.toString().getBytes(StandardCharsets.UTF_8);
        String reason = status == 200 ? "OK" : status == 400 ? "Bad Request" : status == 404 ? "Not Found" : "Error";
        String header = "HTTP/1.1 " + status + " " + reason + "\r\n"
                + "Content-Type: application/json; charset=utf-8\r\n"
                + "Content-Length: " + body.length + "\r\n"
                + "Access-Control-Allow-Origin: *\r\n"
                + "Cache-Control: no-store\r\n"
                + "Connection: close\r\n\r\n";
        out.write(header.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }

    private static void writeError(OutputStream out, int status, String message) throws IOException {
        JSONObject obj = new JSONObject();
        try {
            obj.put("ok", false);
            obj.put("error", message == null ? "操作失败" : message);
        } catch (Exception ignored) {
        }
        writeJson(out, status, obj);
    }

    private static void writeFileStream(OutputStream out, File file, String mime, String attachmentName) throws IOException {
        StringBuilder h = new StringBuilder();
        h.append("HTTP/1.1 200 OK\r\n");
        h.append("Content-Type: ").append(mime).append("\r\n");
        h.append("Content-Length: ").append(file.length()).append("\r\n");
        if (attachmentName != null && !attachmentName.isEmpty()) {
            String ascii = attachmentName.replaceAll("[^A-Za-z0-9._-]", "_");
            String encoded = URLEncoder.encode(attachmentName, "UTF-8").replace("+", "%20");
            h.append("Content-Disposition: attachment; filename=\"").append(ascii)
                    .append("\"; filename*=UTF-8''").append(encoded).append("\r\n");
        }
        h.append("Access-Control-Allow-Origin: *\r\n");
        h.append("Cache-Control: no-store\r\n");
        h.append("Connection: close\r\n\r\n");
        out.write(h.toString().getBytes(StandardCharsets.US_ASCII));
        byte[] buf = new byte[65536];
        try (InputStream is = new BufferedInputStream(new FileInputStream(file), 65536)) {
            int n;
            while ((n = is.read(buf)) != -1) {
                out.write(buf, 0, n);
            }
        }
        out.flush();
    }

    private static final class LimitedInputStream extends InputStream {
        private final InputStream in;
        private long remaining;

        LimitedInputStream(InputStream in, long limit) {
            this.in = in;
            this.remaining = Math.max(0L, limit);
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = in.read();
            if (b != -1) remaining--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int want = (int) Math.min(len, remaining);
            int n = in.read(b, off, want);
            if (n > 0) remaining -= n;
            return n;
        }
    }

    private static final class ParsedSettings {
        String worldName = "";
        JSONArray dimensions = new JSONArray();
        JSONObject settingsValues = new JSONObject();
        JSONObject settingsCatalog = new JSONObject();
        int mapCount = 0;
    }

    private static final class SessionRecord {
        String sessionId;
        String anonymousId;
        File sessionDir;
        File worldDir;
        File settingsDir;
        File previewDir;
        String sourceLabel;
        String sourceMode;
        JSONObject detected;
        String warnings;
        JSONArray writers;
        String worldName;
        long createdAt;
        volatile long lastAccessAt;
    }

    private static final class JobRecord {
        String jobId;
        String sessionId;
        volatile String status;
        volatile double percentage;
        volatile String stateName;
        String sourceLabel;
        String sourceVersion;
        String outputType;
        String outputLabel;
        String archiveName;
        volatile Long archiveSize;
        volatile String downloadUrl;
        String warnings;
        volatile String error;
        long startedAt;
        volatile Long finishedAt;
        volatile boolean cancelled = false;
        File jobDir;
        File workerDir;
        File outputDir;
        File archiveFile;

        JSONObject toJson() {
            JSONObject obj = new JSONObject();
            try {
                obj.put("jobId", jobId);
                obj.put("sessionId", sessionId);
                obj.put("status", status);
                obj.put("percentage", percentage);
                obj.put("stateName", stateName);
                obj.put("sourceLabel", sourceLabel);
                obj.put("sourceVersion", sourceVersion);
                obj.put("outputType", outputType);
                obj.put("outputLabel", outputLabel);
                if (archiveName != null && "done".equals(status)) obj.put("archiveName", archiveName);
                if (archiveSize != null) obj.put("archiveSize", archiveSize);
                if (downloadUrl != null) obj.put("downloadUrl", downloadUrl);
                obj.put("canRevealInFinder", "done".equals(status));
                obj.put("fileManagerLabel", "系统下载目录");
                if (warnings != null) obj.put("warnings", warnings);
                if (error != null) obj.put("error", error);
                obj.put("startedAt", startedAt);
                if (finishedAt != null) obj.put("finishedAt", finishedAt);
            } catch (Exception ignored) {
            }
            return obj;
        }
    }
}
