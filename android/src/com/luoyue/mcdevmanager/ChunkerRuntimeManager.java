package com.luoyue.mcdevmanager;

import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.system.Os;

import org.json.JSONObject;
import org.tukaani.xz.XZInputStream;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/**
 * Manages optional on-demand download, cryptographic verification, streaming pure-Java
 * extraction, local manual import, and clean uninstallation of:
 *   1. OpenJDK 17 Android ARM64 (PojavLauncherTeam/android-openjdk-build-multiarch, 36.3 MB)
 *   2. Chunker CLI 1.21.0 (HiveGamesOSS/Chunker, 30.4 MB)
 *
 * Neither payload is bundled inside the APK, keeping the APK size ~3.2 MB.
 */
public final class ChunkerRuntimeManager {
    private static final String JRE_ORIGIN_URL =
            "https://github.com/PojavLauncherTeam/android-openjdk-build-multiarch/releases/download/jre17-ec28559/jre17-arm64-20210825-release.tar.xz";
    private static final String[] JRE_DOWNLOAD_URLS = new String[]{
            JRE_ORIGIN_URL,
            "https://ghfast.top/" + JRE_ORIGIN_URL,
            "https://gh-proxy.com/" + JRE_ORIGIN_URL
    };
    private static final String JRE_EXPECTED_SHA256 =
            "c64583ac2e0ec8857e43456fa9adcf482c6a8e454a7133173bf15692d2478b8d";

    public static final String DEFAULT_JAR_NAME = "chunker-cli-1.21.0.jar";
    private static final String JAR_ORIGIN_URL =
            "https://github.com/HiveGamesOSS/Chunker/releases/download/1.21.0/chunker-cli-1.21.0.jar";
    private static final String[] JAR_DOWNLOAD_URLS = new String[]{
            JAR_ORIGIN_URL,
            "https://ghfast.top/" + JAR_ORIGIN_URL,
            "https://gh-proxy.com/" + JAR_ORIGIN_URL
    };
    private static final String JAR_EXPECTED_SHA256 =
            "63148e587f5ee5a2ca7ebae1079b235c82ae4d1eff8f7a8a8a3398332513dda6";

    private static final Pattern JAR_VER_PATTERN =
            Pattern.compile("chunker-cli-([\\d.]+)\\.jar", Pattern.CASE_INSENSITIVE);

    private final Context appContext;
    private final File runtimeRoot;
    private final File jreDir;
    private final File jarDir;

    private final Object stateLock = new Object();
    private String status = "idle";
    private String phase = "idle";
    private String message = "";
    private int percent = 0;
    private long downloadedBytes = 0L;
    private long totalBytes = 0L;
    private Long startedAt = null;
    private Long finishedAt = null;
    private String error = null;
    private volatile boolean installRunning = false;

    public ChunkerRuntimeManager(Context context) {
        this.appContext = context.getApplicationContext();
        this.runtimeRoot = new File(appContext.getFilesDir(), "chunker-runtime");
        this.jreDir = new File(runtimeRoot, "jre17");
        this.jarDir = new File(runtimeRoot, "chunker");
    }

    public File getRuntimeRoot() {
        return runtimeRoot;
    }

    public File getJreDir() {
        return jreDir;
    }

    public boolean isArm64Supported() {
        String[] abis = Build.SUPPORTED_ABIS;
        if (abis == null) return false;
        for (String abi : abis) {
            if ("arm64-v8a".equalsIgnoreCase(abi)) return true;
        }
        return false;
    }

    public int computeSafeMaxHeapMb() {
        try {
            ActivityManager am = (ActivityManager) appContext.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                long totalMb = mi.totalMem / (1024L * 1024L);
                // Reserve comfortable headroom for Android OS + ART + WebView inside 39-bit VA space
                long target = totalMb / 6L;
                if (target < 512L) target = 512L;
                if (target > 1280L) target = 1280L;
                return (int) target;
            }
        } catch (Exception ignored) {
        }
        return 1024;
    }

    public boolean isJreInstalled() {
        File libJli = new File(jreDir, "lib/libjli.so");
        File libJvmServer = new File(jreDir, "lib/server/libjvm.so");
        File libJvmClient = new File(jreDir, "lib/client/libjvm.so");
        File libJava = new File(jreDir, "lib/libjava.so");
        File modules = new File(jreDir, "lib/modules");
        return libJli.isFile() && (libJvmServer.isFile() || libJvmClient.isFile())
                && libJava.isFile() && modules.isFile() && modules.length() > 1024L * 1024L;
    }

    public File findInstalledJar() {
        if (!jarDir.isDirectory()) return null;
        File[] files = jarDir.listFiles();
        if (files == null) return null;
        File best = null;
        String bestVer = "";
        for (File f : files) {
            if (!f.isFile() || f.length() < 1024L * 1024L) continue;
            String name = f.getName();
            if (!name.toLowerCase(Locale.ROOT).endsWith(".jar")) continue;
            Matcher m = JAR_VER_PATTERN.matcher(name);
            String ver = m.matches() ? m.group(1) : "1.0.0";
            if (best == null || compareSemver(ver, bestVer) > 0) {
                best = f;
                bestVer = ver;
            }
        }
        return best;
    }

    public String getInstalledJarVersion(File jar) {
        if (jar == null) return "--";
        Matcher m = JAR_VER_PATTERN.matcher(jar.getName());
        return m.matches() ? m.group(1) : "1.21.0";
    }

    public boolean isReady() {
        return isArm64Supported() && ChunkerJvmBridge.isLoaded() && isJreInstalled() && findInstalledJar() != null;
    }

    public long computeInstalledBytes() {
        return folderSize(runtimeRoot);
    }

    public JSONObject buildEngineStatusJson() {
        JSONObject engine = new JSONObject();
        boolean arm64 = isArm64Supported();
        boolean jniOk = ChunkerJvmBridge.isLoaded();
        boolean jreOk = isJreInstalled();
        File jar = findInstalledJar();
        boolean jarOk = jar != null;
        boolean available = arm64 && jniOk && jreOk && jarOk;
        int maxHeap = computeSafeMaxHeapMb();
        long installedBytes = (jreOk || jarOk) ? computeInstalledBytes() : 0L;

        try {
            engine.put("available", available);
            engine.put("version", jarOk ? getInstalledJarVersion(jar) : "--");
            engine.put("jarPath", jarOk ? jar.getAbsolutePath() : "");
            engine.put("jarSource", jarOk ? "按需扩展引擎" : "");
            engine.put("javaPath", jreOk ? new File(jreDir, "lib/libjli.so").getAbsolutePath() : "");
            engine.put("javaArch", arm64 ? "aarch64" : (Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown"));
            engine.put("mode", available ? "jar" : "unavailable");
            engine.put("platform", "android");
            engine.put("osLabel", "Android ARM64");
            engine.put("fileManagerLabel", "系统文件");
            engine.put("canPickNative", true);
            engine.put("supportsModernSchema", true);
            engine.put("jreInstalled", jreOk);
            engine.put("jarInstalled", jarOk);
            engine.put("installedBytes", installedBytes);
            engine.put("abiSupported", arm64);
            engine.put("maxHeapMb", maxHeap);

            if (!arm64) {
                engine.put("error", "当前设备非 64 位 ARM64 架构，暂不支持在手机端运行 OpenJDK 17 转换引擎。");
            } else if (!jniOk) {
                engine.put("error", "原生 JVM 启动库加载失败：" + ChunkerJvmBridge.getLoadError());
            } else if (!jreOk && !jarOk) {
                engine.put("error", "为保持安装包精简，Chunker 引擎（Java 17 ARM64 约 36 MB + Chunker CLI 约 30 MB）采用按需下载；点击右侧按钮或从手机本地导入后即可使用。");
            } else if (!jreOk) {
                engine.put("error", "已就绪 Chunker CLI，还缺少 Android ARM64 Java 17 运行时（约 36 MB）。");
            } else if (!jarOk) {
                engine.put("error", "已就绪 Java 17 运行时，还缺少 Chunker CLI 1.21.0 核心引擎（约 30 MB）。");
            }
        } catch (Exception ignored) {
        }
        return engine;
    }

    public JSONObject getInstallStateJson() {
        JSONObject obj = new JSONObject();
        synchronized (stateLock) {
            try {
                obj.put("status", status);
                obj.put("phase", phase);
                obj.put("message", message);
                obj.put("percent", percent);
                obj.put("downloadedBytes", downloadedBytes);
                obj.put("totalBytes", totalBytes);
                obj.put("startedAt", startedAt == null ? JSONObject.NULL : startedAt);
                obj.put("finishedAt", finishedAt == null ? JSONObject.NULL : finishedAt);
                if (error != null && !error.isEmpty()) {
                    obj.put("error", error);
                }
            } catch (Exception ignored) {
            }
        }
        return obj;
    }

    private void updateState(String st, String ph, String msg, int pct, long dl, long tot, String err) {
        synchronized (stateLock) {
            this.status = st;
            this.phase = ph;
            this.message = msg;
            this.percent = Math.max(0, Math.min(100, pct));
            this.downloadedBytes = dl;
            this.totalBytes = tot;
            this.error = err;
            if ("done".equals(st) || "error".equals(st)) {
                this.finishedAt = System.currentTimeMillis();
            }
        }
    }

    public JSONObject startAutoInstall() {
        synchronized (stateLock) {
            if (installRunning) {
                return getInstallStateJson();
            }
            if (!isArm64Supported()) {
                this.startedAt = System.currentTimeMillis();
                updateState("error", "error", "当前设备不是 ARM64 架构，无法安装 Java 17 运行时", 0, 0, 0, "不支持的 CPU 架构");
                return getInstallStateJson();
            }
            if (isReady()) {
                long now = System.currentTimeMillis();
                this.startedAt = now;
                this.finishedAt = now;
                updateState("done", "done", "Chunker 引擎已安装并就绪", 100, 0, 0, null);
                return getInstallStateJson();
            }
            installRunning = true;
            this.startedAt = System.currentTimeMillis();
            this.finishedAt = null;
            updateState("running", "checking", "正在检查缺失的 Chunker 组件…", 3, 0, 0, null);
        }

        Thread t = new Thread(() -> {
            File tmpDir = new File(appContext.getCacheDir(), "chunker-install-" + System.currentTimeMillis());
            try {
                mkdirsStrict(runtimeRoot);
                mkdirsStrict(tmpDir);

                boolean needJre = !isJreInstalled();
                boolean needJar = findInstalledJar() == null;

                if (needJre) {
                    File jreArchive = new File(tmpDir, "jre17-arm64.tar.xz");
                    downloadWithFallback(
                            JRE_DOWNLOAD_URLS,
                            jreArchive,
                            JRE_EXPECTED_SHA256,
                            new byte[]{(byte) 0xFD, 0x37, 0x7A, 0x58, 0x5A, 0x00},
                            "downloading-java",
                            "Java 17 (ARM64)",
                            5,
                            needJar ? 45 : 70);

                    updateState("running", "extracting-java", "正在校验并解压 Java 17 运行时（约需 15–30 秒）…", needJar ? 48 : 74, 0, 0, null);
                    installJreFromArchive(jreArchive, needJar ? 48 : 74, needJar ? 62 : 95);
                    jreArchive.delete();
                }

                if (needJar) {
                    mkdirsStrict(jarDir);
                    File jarTmp = new File(tmpDir, DEFAULT_JAR_NAME + ".tmp");
                    downloadWithFallback(
                            JAR_DOWNLOAD_URLS,
                            jarTmp,
                            JAR_EXPECTED_SHA256,
                            new byte[]{0x50, 0x4B, 0x03, 0x04},
                            "downloading-jar",
                            "Chunker CLI 1.21.0",
                            needJre ? 64 : 8,
                            95);
                    installJarFile(jarTmp, DEFAULT_JAR_NAME);
                }

                updateState("running", "verifying", "正在验证 Chunker 运行环境…", 97, 0, 0, null);
                if (!isReady()) {
                    throw new IOException("组件安装后校验未通过，请重试或尝试本地导入");
                }
                updateState("done", "done", "Java 17 与 Chunker 1.21.0 已就绪，可开始转换存档", 100, 0, 0, null);
            } catch (Exception e) {
                String msg = e.getMessage() != null && !e.getMessage().trim().isEmpty()
                        ? e.getMessage().trim()
                        : e.getClass().getSimpleName();
                updateState("error", "error", "安装失败：" + msg, 0, 0, 0, msg);
            } finally {
                deleteRecursive(tmpDir);
                installRunning = false;
            }
        }, "chunker-env-installer");
        t.start();
        return getInstallStateJson();
    }

    public JSONObject startLocalImport(String kind, File sourceFile, String displayName) {
        synchronized (stateLock) {
            if (installRunning) {
                return getInstallStateJson();
            }
            installRunning = true;
            this.startedAt = System.currentTimeMillis();
            this.finishedAt = null;
            updateState("running", "checking", "正在读取本地导入文件…", 8, 0, 0, null);
        }

        Thread t = new Thread(() -> {
            try {
                if (sourceFile == null || !sourceFile.isFile() || sourceFile.length() < 1024L * 100L) {
                    throw new IOException("所选文件不存在或体积过小");
                }
                mkdirsStrict(runtimeRoot);
                if ("jre".equalsIgnoreCase(kind)) {
                    updateState("running", "extracting-java", "正在解压本地 Java 17 压缩包…", 18, 0, sourceFile.length(), null);
                    installJreFromArchive(sourceFile, 18, 94);
                    if (!isJreInstalled()) {
                        throw new IOException("压缩包中未检测到 Android ARM64 lib/server/libjvm.so 与 lib/libjli.so");
                    }
                    String doneMsg = findInstalledJar() != null
                            ? "Java 17 导入成功，Chunker 引擎已全部就绪"
                            : "Java 17 导入成功！接下来请下载或导入 chunker-cli-1.21.0.jar";
                    updateState("done", "done", doneMsg, 100, 0, 0, null);
                } else if ("jar".equalsIgnoreCase(kind)) {
                    updateState("running", "verifying", "正在校验并导入 Chunker JAR…", 45, 0, sourceFile.length(), null);
                    verifyMagic(sourceFile, new byte[]{0x50, 0x4B, 0x03, 0x04}, "JAR 文件格式无效（不是有效的 ZIP/JAR 归档）");
                    String targetName = (displayName != null && displayName.toLowerCase(Locale.ROOT).endsWith(".jar"))
                            ? sanitizeFileName(displayName)
                            : DEFAULT_JAR_NAME;
                    if (!targetName.toLowerCase(Locale.ROOT).contains("chunker")) {
                        targetName = DEFAULT_JAR_NAME;
                    }
                    installJarFile(sourceFile, targetName);
                    String doneMsg = isJreInstalled()
                            ? "Chunker CLI 导入成功，引擎已全部就绪"
                            : "Chunker CLI 导入成功！接下来请下载或导入 Android ARM64 Java 17 (.tar.xz)";
                    updateState("done", "done", doneMsg, 100, 0, 0, null);
                } else {
                    throw new IOException("不支持的导入类型：" + kind);
                }
            } catch (Exception e) {
                String msg = e.getMessage() != null && !e.getMessage().trim().isEmpty()
                        ? e.getMessage().trim()
                        : e.getClass().getSimpleName();
                updateState("error", "error", "本地导入失败：" + msg, 0, 0, 0, msg);
            } finally {
                if (sourceFile != null && sourceFile.getAbsolutePath().startsWith(appContext.getCacheDir().getAbsolutePath())) {
                    sourceFile.delete();
                }
                installRunning = false;
            }
        }, "chunker-local-import");
        t.start();
        return getInstallStateJson();
    }

    public boolean uninstall() {
        synchronized (stateLock) {
            if (installRunning) return false;
        }
        deleteRecursive(runtimeRoot);
        synchronized (stateLock) {
            this.status = "idle";
            this.phase = "idle";
            this.message = "";
            this.percent = 0;
            this.downloadedBytes = 0L;
            this.totalBytes = 0L;
            this.error = null;
            this.startedAt = null;
            this.finishedAt = null;
        }
        return true;
    }

    private void installJarFile(File src, String targetName) throws IOException {
        mkdirsStrict(jarDir);
        File[] existing = jarDir.listFiles();
        if (existing != null) {
            for (File f : existing) {
                if (f.getName().toLowerCase(Locale.ROOT).endsWith(".jar")) f.delete();
            }
        }
        File dest = new File(jarDir, targetName);
        if (!src.renameTo(dest)) {
            copyFile(src, dest);
            src.delete();
        }
        chmodQuiet(dest, 0444);
    }

    private void installJreFromArchive(File archive, int pctStart, int pctEnd) throws IOException {
        File staging = new File(runtimeRoot, "jre17-staging-" + System.currentTimeMillis());
        deleteRecursive(staging);
        mkdirsStrict(staging);

        try {
            long archiveLen = Math.max(1L, archive.length());
            CountingInputStream counter = new CountingInputStream(new BufferedInputStream(new FileInputStream(archive), 65536));
            InputStream tarStream;
            byte[] head = peekMagic(archive, 6);
            if (head.length >= 6
                    && head[0] == (byte) 0xFD && head[1] == 0x37 && head[2] == 0x7A
                    && head[3] == 0x58 && head[4] == 0x5A && head[5] == 0x00) {
                tarStream = new BufferedInputStream(new XZInputStream(counter), 65536);
            } else if (head.length >= 2 && head[0] == 0x1F && head[1] == (byte) 0x8B) {
                tarStream = new BufferedInputStream(new GZIPInputStream(counter, 65536), 65536);
            } else {
                tarStream = counter;
            }

            try (InputStream in = tarStream) {
                extractTarStream(in, staging, () -> {
                    double frac = Math.min(1.0, (double) counter.bytesRead / (double) archiveLen);
                    int p = pctStart + (int) Math.round(frac * (pctEnd - pctStart));
                    updateState("running", "extracting-java",
                            String.format(Locale.US, "正在解压 Java 17 运行时（%d%%）…", (int) Math.round(frac * 100)),
                            p, counter.bytesRead, archiveLen, null);
                });
            }

            File foundRoot = findJreRoot(staging, 0);
            if (foundRoot == null) {
                // Check if user accidentally selected an iOS (.dylib) JRE archive
                if (new File(staging, "lib/server/libjvm.dylib").exists()
                        || new File(staging, "lib/libjli.dylib").exists()) {
                    throw new IOException("检测到该压缩包为 iOS/macOS 版本（.dylib），请使用 Android ARM64 版本（含 .so）");
                }
                throw new IOException("未在压缩包中找到 Android Java 17（lib/server/libjvm.so 与 lib/libjli.so）");
            }

            // Normalize libfreetype.so.6 -> libfreetype.so if present
            File ft = new File(foundRoot, "lib/libfreetype.so");
            File ft6 = new File(foundRoot, "lib/libfreetype.so.6");
            if (!ft.exists() && ft6.isFile()) {
                if (!ft6.renameTo(ft)) {
                    copyFile(ft6, ft);
                }
            }

            // Apply Android 14+ friendly permissions (read+exec only for .so/bin, read-only for modules)
            applyJrePermissions(foundRoot);

            File backup = new File(runtimeRoot, "jre17-old-" + System.currentTimeMillis());
            if (jreDir.exists()) {
                jreDir.renameTo(backup);
            }
            if (!foundRoot.renameTo(jreDir)) {
                throw new IOException("无法移动解压后的 Java 17 目录到应用运行区");
            }
            deleteRecursive(backup);
            if (staging.exists()) {
                deleteRecursive(staging);
            }
        } catch (IOException e) {
            deleteRecursive(staging);
            throw e;
        }
    }

    private File findJreRoot(File dir, int depth) {
        if (depth > 3 || dir == null || !dir.isDirectory()) return null;
        if (new File(dir, "lib/libjli.so").isFile()
                && (new File(dir, "lib/server/libjvm.so").isFile() || new File(dir, "lib/client/libjvm.so").isFile())
                && new File(dir, "lib/modules").isFile()) {
            return dir;
        }
        File[] children = dir.listFiles();
        if (children != null) {
            for (File c : children) {
                if (c.isDirectory()) {
                    File found = findJreRoot(c, depth + 1);
                    if (found != null) return found;
                }
            }
        }
        return null;
    }

    private void applyJrePermissions(File root) {
        File libDir = new File(root, "lib");
        chmodTreeLibs(libDir);
        File binDir = new File(root, "bin");
        if (binDir.isDirectory()) {
            File[] bins = binDir.listFiles();
            if (bins != null) {
                for (File b : bins) {
                    if (b.isFile()) chmodQuiet(b, 0555);
                }
            }
        }
        File modules = new File(libDir, "modules");
        if (modules.isFile()) chmodQuiet(modules, 0444);
    }

    private void chmodTreeLibs(File dir) {
        if (dir == null || !dir.isDirectory()) return;
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isDirectory()) {
                chmodTreeLibs(f);
            } else if (f.getName().contains(".so")) {
                chmodQuiet(f, 0555);
            }
        }
    }

    private void downloadWithFallback(
            String[] urls,
            File dest,
            String expectedSha256,
            byte[] expectedMagic,
            String phaseName,
            String label,
            int pctStart,
            int pctEnd) throws IOException {
        IOException lastErr = null;
        for (int i = 0; i < urls.length; i++) {
            String urlStr = urls[i];
            String sourceTag = i == 0 ? "GitHub 官方源" : ("加速镜像 " + i);
            dest.delete();
            HttpURLConnection conn = null;
            try {
                updateState("running", phaseName, "正在连接 " + sourceTag + " 下载 " + label + "…", pctStart, 0, 0, null);
                conn = openFollowingRedirects(urlStr, 20000, 45000);
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new IOException(sourceTag + " HTTP " + code);
                }
                long total = conn.getContentLengthLong();
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                byte[] buf = new byte[32768];
                long readTotal = 0L;
                long lastReport = 0L;
                boolean checkedMagic = false;

                try (InputStream is = new BufferedInputStream(conn.getInputStream(), 65536);
                     OutputStream os = new FileOutputStream(dest)) {
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        if (!checkedMagic && readTotal == 0 && expectedMagic != null) {
                            if (n < expectedMagic.length || !startsWith(buf, expectedMagic)) {
                                throw new IOException(sourceTag + " 返回了非预期的文件内容（可能被限流或返回 HTML 页面）");
                            }
                            checkedMagic = true;
                        }
                        os.write(buf, 0, n);
                        md.update(buf, 0, n);
                        readTotal += n;
                        long now = System.currentTimeMillis();
                        if (now - lastReport >= 220L) {
                            lastReport = now;
                            int p = total > 0
                                    ? pctStart + (int) Math.round(((double) readTotal / (double) total) * (pctEnd - pctStart))
                                    : Math.min(pctEnd - 1, pctStart + 5);
                            String sizeText = total > 0
                                    ? String.format(Locale.US, "%.1f / %.1f MB", readTotal / 1048576.0, total / 1048576.0)
                                    : String.format(Locale.US, "%.1f MB", readTotal / 1048576.0);
                            updateState("running", phaseName,
                                    "正在下载 " + label + "（" + sourceTag + " · " + sizeText + "）",
                                    p, readTotal, Math.max(0L, total), null);
                        }
                    }
                }

                if (readTotal < 1024L * 1024L) {
                    throw new IOException(sourceTag + " 下载文件不完整（仅 " + readTotal + " 字节）");
                }
                if (expectedSha256 != null && !expectedSha256.isEmpty()) {
                    String actual = toHex(md.digest());
                    if (!expectedSha256.equalsIgnoreCase(actual)) {
                        throw new IOException(sourceTag + " SHA-256 校验不一致，已自动拒绝该文件");
                    }
                }
                updateState("running", phaseName, label + " 下载并校验完成", pctEnd, readTotal, readTotal, null);
                return;
            } catch (Exception e) {
                dest.delete();
                lastErr = (e instanceof IOException) ? (IOException) e : new IOException(e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        throw new IOException("所有下载线路均失败（" + (lastErr != null ? lastErr.getMessage() : "网络异常")
                + "）。建议检查网络，或使用下方「本地导入」手动选择文件。");
    }

    private static HttpURLConnection openFollowingRedirects(String urlStr, int connectMs, int readMs) throws IOException {
        String current = urlStr;
        for (int hops = 0; hops < 8; hops++) {
            URL u = new URL(current);
            HttpURLConnection conn = (HttpURLConnection) u.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(connectMs);
            conn.setReadTimeout(readMs);
            conn.setRequestProperty("User-Agent", "Luoyue-MCDevManager-Android/2.0.5");
            conn.setRequestProperty("Accept", "application/octet-stream, */*");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new IOException("重定向缺少 Location 头");
                }
                current = new URL(u, loc).toString();
                continue;
            }
            return conn;
        }
        throw new IOException("重定向次数过多");
    }

    /**
     * Streaming POSIX / USTAR / GNU / PAX tar extractor safe against path traversal.
     */
    public static void extractTarStream(InputStream in, File destDir, Runnable onProgress) throws IOException {
        String canonicalDest = destDir.getCanonicalPath() + File.separator;
        byte[] header = new byte[512];
        byte[] copyBuf = new byte[32768];
        String pendingLongName = null;
        String pendingLongLink = null;
        String pendingPaxPath = null;
        String pendingPaxLink = null;
        long pendingPaxSize = -1L;
        long lastProgress = 0L;

        while (true) {
            int r = readFully(in, header, 0, 512);
            if (r < 512 || isAllZero(header)) {
                break;
            }
            byte typeFlag = header[156];
            long size = parseTarSize(header, 124, 12);
            if (pendingPaxSize >= 0 && typeFlag != 'x' && typeFlag != 'g') {
                size = pendingPaxSize;
            }

            if (typeFlag == 'L' || typeFlag == 'K') {
                byte[] meta = readTarEntryBytes(in, size);
                String text = new String(meta, StandardCharsets.UTF_8);
                int nul = text.indexOf('\0');
                if (nul >= 0) text = text.substring(0, nul);
                if (typeFlag == 'L') pendingLongName = text;
                else pendingLongLink = text;
                continue;
            }

            if (typeFlag == 'x' || typeFlag == 'g') {
                byte[] meta = readTarEntryBytes(in, size);
                if (typeFlag == 'x') {
                    String pax = new String(meta, StandardCharsets.UTF_8);
                    for (String line : pax.split("\n")) {
                        int sp = line.indexOf(' ');
                        if (sp <= 0) continue;
                        String kv = line.substring(sp + 1);
                        int eq = kv.indexOf('=');
                        if (eq <= 0) continue;
                        String k = kv.substring(0, eq);
                        String v = kv.substring(eq + 1);
                        if ("path".equals(k)) pendingPaxPath = v;
                        else if ("linkpath".equals(k)) pendingPaxLink = v;
                        else if ("size".equals(k)) {
                            try {
                                pendingPaxSize = Long.parseLong(v.trim());
                            } catch (NumberFormatException ignored) {
                            }
                        }
                    }
                }
                continue;
            }

            String name = parseTarString(header, 0, 100);
            String prefix = parseTarString(header, 345, 155);
            if (!prefix.isEmpty()) {
                name = prefix + "/" + name;
            }
            if (pendingLongName != null) {
                name = pendingLongName;
                pendingLongName = null;
            }
            if (pendingPaxPath != null) {
                name = pendingPaxPath;
                pendingPaxPath = null;
            }
            String linkName = parseTarString(header, 157, 100);
            if (pendingLongLink != null) {
                linkName = pendingLongLink;
                pendingLongLink = null;
            }
            if (pendingPaxLink != null) {
                linkName = pendingPaxLink;
                pendingPaxLink = null;
            }
            pendingPaxSize = -1L;

            while (name.startsWith("./")) name = name.substring(2);
            while (name.startsWith("/")) name = name.substring(1);

            if (name.isEmpty() || ".".equals(name) || name.contains("..")) {
                skipTarEntryData(in, size);
                continue;
            }

            File outFile = new File(destDir, name);
            String outCanonical = outFile.getCanonicalPath();
            if (!outCanonical.startsWith(canonicalDest) && !outCanonical.equals(destDir.getCanonicalPath())) {
                skipTarEntryData(in, size);
                continue;
            }

            if (typeFlag == '5' || name.endsWith("/")) {
                outFile.mkdirs();
                skipTarEntryData(in, size);
            } else if (typeFlag == '2') {
                // Symbolic link
                File parent = outFile.getParentFile();
                if (parent != null) parent.mkdirs();
                outFile.delete();
                try {
                    Os.symlink(linkName, outFile.getAbsolutePath());
                } catch (Throwable ignored) {
                }
                skipTarEntryData(in, size);
            } else if (typeFlag == '0' || typeFlag == 0) {
                File parent = outFile.getParentFile();
                if (parent != null) parent.mkdirs();
                outFile.delete();
                try (OutputStream os = new FileOutputStream(outFile)) {
                    long rem = size;
                    while (rem > 0) {
                        int want = (int) Math.min(copyBuf.length, rem);
                        int n = in.read(copyBuf, 0, want);
                        if (n == -1) throw new IOException("TAR 数据意外截断：" + name);
                        os.write(copyBuf, 0, n);
                        rem -= n;
                    }
                }
                long pad = (512L - (size % 512L)) % 512L;
                skipExact(in, pad);
            } else {
                skipTarEntryData(in, size);
            }

            if (onProgress != null) {
                long now = System.currentTimeMillis();
                if (now - lastProgress >= 350L) {
                    lastProgress = now;
                    onProgress.run();
                }
            }
        }
    }

    private static byte[] readTarEntryBytes(InputStream in, long size) throws IOException {
        if (size <= 0 || size > 1024L * 1024L) {
            skipTarEntryData(in, size);
            return new byte[0];
        }
        ByteArrayOutputStream bos = new ByteArrayOutputStream((int) size);
        byte[] buf = new byte[4096];
        long rem = size;
        while (rem > 0) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, rem));
            if (n == -1) break;
            bos.write(buf, 0, n);
            rem -= n;
        }
        long pad = (512L - (size % 512L)) % 512L;
        skipExact(in, pad);
        return bos.toByteArray();
    }

    private static void skipTarEntryData(InputStream in, long size) throws IOException {
        if (size <= 0) return;
        long pad = (512L - (size % 512L)) % 512L;
        skipExact(in, size + pad);
    }

    private static void skipExact(InputStream in, long count) throws IOException {
        long rem = count;
        byte[] sink = new byte[4096];
        while (rem > 0) {
            long skipped = in.skip(rem);
            if (skipped > 0) {
                rem -= skipped;
            } else {
                int n = in.read(sink, 0, (int) Math.min(sink.length, rem));
                if (n == -1) break;
                rem -= n;
            }
        }
    }

    private static int readFully(InputStream in, byte[] buf, int off, int len) throws IOException {
        int total = 0;
        while (total < len) {
            int n = in.read(buf, off + total, len - total);
            if (n == -1) break;
            total += n;
        }
        return total;
    }

    private static boolean isAllZero(byte[] buf) {
        for (byte b : buf) {
            if (b != 0) return false;
        }
        return true;
    }

    private static String parseTarString(byte[] header, int off, int len) {
        int end = off;
        int limit = off + len;
        while (end < limit && header[end] != 0) end++;
        return new String(header, off, end - off, StandardCharsets.UTF_8).trim();
    }

    private static long parseTarSize(byte[] header, int off, int len) {
        if ((header[off] & 0x80) != 0) {
            // GNU base-256 big-endian size
            long val = 0;
            for (int i = 1; i < len; i++) {
                val = (val << 8) | (header[off + i] & 0xFFL);
            }
            return val;
        }
        String s = parseTarString(header, off, len);
        if (s.isEmpty()) return 0L;
        try {
            return Long.parseLong(s, 8);
        } catch (NumberFormatException e) {
            return 0L;
        }
    }

    private static byte[] peekMagic(File file, int count) throws IOException {
        byte[] buf = new byte[count];
        try (InputStream is = new FileInputStream(file)) {
            int n = is.read(buf);
            if (n <= 0) return new byte[0];
            if (n == count) return buf;
            byte[] trimmed = new byte[n];
            System.arraycopy(buf, 0, trimmed, 0, n);
            return trimmed;
        }
    }

    private static void verifyMagic(File file, byte[] expected, String errMsg) throws IOException {
        byte[] got = peekMagic(file, expected.length);
        if (got.length < expected.length || !startsWith(got, expected)) {
            throw new IOException(errMsg);
        }
    }

    private static boolean startsWith(byte[] data, byte[] prefix) {
        if (data.length < prefix.length) return false;
        for (int i = 0; i < prefix.length; i++) {
            if (data[i] != prefix[i]) return false;
        }
        return true;
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(String.format(Locale.US, "%02x", b & 0xFF));
        }
        return sb.toString();
    }

    private static void chmodQuiet(File f, int mode) {
        try {
            Os.chmod(f.getAbsolutePath(), mode);
        } catch (Throwable ignored) {
        }
    }

    private static void mkdirsStrict(File dir) throws IOException {
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("无法创建目录：" + dir.getAbsolutePath());
        }
    }

    public static void copyFile(File src, File dst) throws IOException {
        try (InputStream is = new BufferedInputStream(new FileInputStream(src), 65536);
             OutputStream os = new FileOutputStream(dst)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = is.read(buf)) != -1) {
                os.write(buf, 0, n);
            }
        }
    }

    public static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        try {
            // Do not follow symlinks when deleting recursively
            android.system.StructStat st = Os.lstat(f.getAbsolutePath());
            if ((st.st_mode & 0170000) == 0120000) {
                f.delete();
                return;
            }
        } catch (Throwable ignored) {
        }
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File c : children) deleteRecursive(c);
            }
        }
        f.delete();
    }

    public static long folderSize(File f) {
        if (f == null || !f.exists()) return 0L;
        if (f.isFile()) return f.length();
        long sum = 0L;
        File[] children = f.listFiles();
        if (children != null) {
            for (File c : children) {
                try {
                    android.system.StructStat st = Os.lstat(c.getAbsolutePath());
                    if ((st.st_mode & 0170000) == 0120000) continue;
                } catch (Throwable ignored) {
                }
                sum += folderSize(c);
            }
        }
        return sum;
    }

    public static String sanitizeFileName(String name) {
        if (name == null) return "world";
        String cleaned = name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]+", "_")
                .replaceAll("\\s+", "_")
                .replaceAll("^_+|_+$", "");
        if (cleaned.length() > 72) cleaned = cleaned.substring(0, 72);
        return cleaned.isEmpty() ? "world" : cleaned;
    }

    private static int compareSemver(String a, String b) {
        String[] pa = a.split("\\.");
        String[] pb = b.split("\\.");
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i++) {
            int va = i < pa.length ? parseIntSafe(pa[i]) : 0;
            int vb = i < pb.length ? parseIntSafe(pb[i]) : 0;
            if (va != vb) return Integer.compare(va, vb);
        }
        return 0;
    }

    private static int parseIntSafe(String s) {
        try {
            return Integer.parseInt(s.replaceAll("[^0-9]", ""));
        } catch (Exception e) {
            return 0;
        }
    }

    private static final class CountingInputStream extends InputStream {
        private final InputStream delegate;
        volatile long bytesRead = 0L;

        CountingInputStream(InputStream delegate) {
            this.delegate = delegate;
        }

        @Override
        public int read() throws IOException {
            int b = delegate.read();
            if (b != -1) bytesRead++;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            int n = delegate.read(b, off, len);
            if (n > 0) bytesRead += n;
            return n;
        }

        @Override
        public void close() throws IOException {
            delegate.close();
        }
    }
}
