package com.luoyue.mcdevmanager;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.Process;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Isolated Android subprocess (android:process=":chunker") that hosts the
 * runtime-downloaded OpenJDK 17 HotSpot VM via dlopen() + JLI_Launch().
 *
 * Isolating into :chunker guarantees:
 *   - Dedicated native memory heap for world conversion
 *   - Zero ART/HotSpot signal interference with MainActivity WebView
 *   - Immediate 100% RAM reclamation on completion or cancellation via _exit()
 */
public class ChunkerWorkerService extends Service {
    public static final String EXTRA_JOB_DIR = "jobDir";
    public static final String EXTRA_JRE_DIR = "jreDir";
    public static final String EXTRA_JAR_PATH = "jarPath";
    public static final String EXTRA_INITIAL_REQ = "initialReqJson";
    public static final String EXTRA_KILL_JSON = "killJson";
    public static final String EXTRA_MAX_HEAP_MB = "maxHeapMb";
    public static final String EXTRA_LIGHTWEIGHT = "lightweight";
    public static final String EXTRA_LABEL = "label";

    private static final String CHANNEL_ID = "luoyue_chunker_worker";
    private static final int NOTIF_ID = 2048;

    private volatile boolean launched = false;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String label = intent.getStringExtra(EXTRA_LABEL);
        if (label == null || label.isEmpty()) label = "正在运行 Chunker 存档引擎…";
        startAsForeground(label);

        if (launched) {
            return START_NOT_STICKY;
        }
        launched = true;

        final String jobDir = intent.getStringExtra(EXTRA_JOB_DIR);
        final String jreDir = intent.getStringExtra(EXTRA_JRE_DIR);
        final String jarPath = intent.getStringExtra(EXTRA_JAR_PATH);
        final String initialReq = intent.getStringExtra(EXTRA_INITIAL_REQ);
        final String killJson = intent.getStringExtra(EXTRA_KILL_JSON);
        final int maxHeapMb = Math.max(384, Math.min(1280, intent.getIntExtra(EXTRA_MAX_HEAP_MB, 768)));
        final boolean lightweight = intent.getBooleanExtra(EXTRA_LIGHTWEIGHT, false);

        // Write worker PID immediately so main process can monitor liveness & kill on cancel
        if (jobDir != null && !jobDir.isEmpty()) {
            writeTextQuiet(new File(jobDir, "worker.pid"), String.valueOf(Process.myPid()));
        }

        Thread jvmThread = new Thread(null, () -> runJvm(jobDir, jreDir, jarPath, initialReq, killJson, maxHeapMb, lightweight),
                "chunker-jvm-boot", 2L * 1024L * 1024L);
        jvmThread.start();
        return START_NOT_STICKY;
    }

    private void startAsForeground(String contentText) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
                NotificationChannel ch = new NotificationChannel(
                        CHANNEL_ID,
                        "Chunker 存档转换任务",
                        NotificationManager.IMPORTANCE_LOW);
                ch.setDescription("在后台执行 Minecraft 存档解析与跨版本转换");
                nm.createNotificationChannel(ch);
            }
            Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(this, CHANNEL_ID)
                    : new Notification.Builder(this);
            Notification notif = b
                    .setContentTitle("Luoyue MCDevManager · 存档转换")
                    .setContentText(contentText)
                    .setSmallIcon(android.R.drawable.stat_notify_sync)
                    .setOngoing(true)
                    .build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (Throwable ignored) {
            // Continue even if notification permission was denied on Android 13+
        }
    }

    private void runJvm(
            String jobDir,
            String jreDir,
            String jarPath,
            String initialReq,
            String killJson,
            int maxHeapMb,
            boolean lightweight) {
        File jobFolder = new File(jobDir);
        File stderrFile = new File(jobFolder, "stderr.log");
        File exitFile = new File(jobFolder, "exit.json");
        StringBuilder diag = new StringBuilder();

        try {
            if (!ChunkerJvmBridge.isLoaded()) {
                failAndExit(exitFile, stderrFile, diag, "libchunker_jvm.so 未加载：" + ChunkerJvmBridge.getLoadError(), 11);
                return;
            }

            File tmpDir = new File(jobFolder, "tmp");
            tmpDir.mkdirs();

            File libDir = new File(jreDir, "lib");
            File serverDir = new File(libDir, "server");
            if (!new File(serverDir, "libjvm.so").isFile()) {
                serverDir = new File(libDir, "client");
            }
            String nativeLibDir = getApplicationInfo().nativeLibraryDir;
            // Match PojavLauncher JREUtils.relocateLibPath exactly (keep serverDir FIRST so libjli avoids re-execve!)
            String ldPath = serverDir.getAbsolutePath()
                    + ":" + new File(libDir, "jli").getAbsolutePath()
                    + ":" + libDir.getAbsolutePath()
                    + ":/system/lib64:/vendor/lib64:/vendor/lib64/hw"
                    + (nativeLibDir != null && !nativeLibDir.isEmpty() ? (":" + nativeLibDir) : "");

            String oldPath = System.getenv("PATH");
            String newPath = new File(jreDir, "bin").getAbsolutePath()
                    + (oldPath != null && !oldPath.isEmpty() ? (":" + oldPath) : ":/system/bin");

            ChunkerJvmBridge.nativeSetEnv("JAVA_HOME", jreDir);
            ChunkerJvmBridge.nativeSetEnv("HOME", getFilesDir().getAbsolutePath());
            ChunkerJvmBridge.nativeSetEnv("TMPDIR", tmpDir.getAbsolutePath());
            ChunkerJvmBridge.nativeSetEnv("PATH", newPath);
            ChunkerJvmBridge.nativeSetEnv("LANG", "C.UTF-8");
            ChunkerJvmBridge.nativeSetEnv("LC_ALL", "C.UTF-8");
            ChunkerJvmBridge.nativeChdir(jobFolder.getAbsolutePath());

            String ldStatus = ChunkerJvmBridge.nativeSetLdLibraryPath(ldPath);
            diag.append("[boot] ldPath=").append(ldStatus).append("\n");

            // Preload OpenJDK 17 shared libraries in dependency order (PojavLauncher pattern)
            File jliFile = new File(libDir, "libjli.so");
            File jvmFile = new File(serverDir, "libjvm.so");
            File javaFile = new File(libDir, "libjava.so");

            String[] required = new String[]{
                    jliFile.getAbsolutePath(),
                    jvmFile.getAbsolutePath()
            };
            for (String p : required) {
                String err = ChunkerJvmBridge.nativeDlopen(p);
                if (err != null) {
                    diag.append("[dlopen:FAIL] ").append(p).append(" -> ").append(err).append("\n");
                    failAndExit(exitFile, stderrFile, diag, "加载 " + new File(p).getName() + " 失败：" + err, 12);
                    return;
                }
                diag.append("[dlopen:ok] ").append(new File(p).getName()).append("\n");
            }

            String[] orderedOptional = new String[]{
                    "libjimage.so",
                    "libverify.so",
                    "libjava.so",
                    "libzip.so",
                    "libnet.so",
                    "libnio.so",
                    "libawt.so",
                    "libawt_headless.so",
                    "libfreetype.so",
                    "libmlib_image.so",
                    "libjavajpeg.so",
                    "liblcms.so",
                    "libfontmanager.so",
                    "libmanagement.so",
                    "libmanagement_ext.so",
                    "libprefs.so"
            };
            Set<String> loadedNames = new HashSet<>(Arrays.asList("libjli.so", "libjvm.so", "libjsig.so", "libawt_xawt.so"));
            for (String name : orderedOptional) {
                File f = new File(libDir, name);
                loadedNames.add(name);
                if (!f.isFile()) continue;
                String err = ChunkerJvmBridge.nativeDlopen(f.getAbsolutePath());
                if (err != null) {
                    diag.append("[dlopen:warn] ").append(name).append(" -> ").append(err).append("\n");
                    if ("libjava.so".equals(name)) {
                        failAndExit(exitFile, stderrFile, diag, "加载 libjava.so 失败：" + err, 13);
                        return;
                    }
                }
            }

            // Preload any remaining helper libs inside jre/lib (matching PojavLauncher locateLibs)
            File[] allLibFiles = libDir.listFiles();
            if (allLibFiles != null) {
                for (File f : allLibFiles) {
                    String n = f.getName();
                    if (!f.isFile() || !n.endsWith(".so") || loadedNames.contains(n)) continue;
                    if (n.equals("libattach.so") || n.equals("libjdwp.so") || n.equals("libdt_socket.so")
                            || n.equals("libsaproc.so") || n.equals("libsyslookup.so") || n.equals("libjawt.so")) {
                        continue;
                    }
                    ChunkerJvmBridge.nativeDlopen(f.getAbsolutePath());
                }
            }

            // Persist boot diagnostics before handing over stdout/stderr to JLI_Launch
            writeTextQuiet(stderrFile, diag.toString());

            int cores = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors()));
            File hsErrFile = new File(jobFolder, "hs_err.log");
            List<String> args = new ArrayList<>();
            args.add("java"); // PojavLauncher convention: argv[0] = "java" (NOT absolute bin/java)
            args.add("-XX:+IgnoreUnrecognizedVMOptions");
            args.add("-XX:-UsePerfData"); // Android forbids writing /tmp/hsperfdata_*
            args.add("-XX:ErrorFile=" + hsErrFile.getAbsolutePath());
            args.add("-Djava.awt.headless=true");
            args.add("-Dfile.encoding=UTF-8");
            args.add("-Djava.home=" + jreDir);
            args.add("-Djava.io.tmpdir=" + tmpDir.getAbsolutePath());
            args.add("-Duser.home=" + getFilesDir().getAbsolutePath());
            args.add("-Dos.name=Linux");
            args.add("-Dos.version=Android-" + Build.VERSION.RELEASE);
            args.add("-Djdk.lang.Process.launchMechanism=FORK");
            args.add("-XX:ReservedCodeCacheSize=64m");
            args.add("-XX:CompressedClassSpaceSize=64m");
            if (lightweight) {
                args.add("-Xms64m");
                args.add("-Xmx512m");
                args.add("-XX:+UseSerialGC");
                args.add("-XX:TieredStopAtLevel=1");
            } else {
                args.add("-Xms128m");
                args.add("-Xmx" + maxHeapMb + "m");
                args.add("-XX:+UseG1GC");
                args.add("-XX:MaxGCPauseMillis=200");
            }
            args.add("-XX:ActiveProcessorCount=" + cores);
            args.add("-cp");
            args.add(jarPath);
            args.add("com.hivemc.chunker.cli.messenger.Messenger");

            ChunkerJvmBridge.nativeRunMessengerAndExit(
                    jliFile.getAbsolutePath(),
                    args.toArray(new String[0]),
                    jobFolder.getAbsolutePath(),
                    initialReq != null ? initialReq : "",
                    killJson != null ? killJson : "");
        } catch (Throwable t) {
            String msg = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
            failAndExit(exitFile, stderrFile, diag, "启动 Chunker JVM 异常：" + msg, 19);
        }
    }

    private void failAndExit(File exitFile, File stderrFile, StringBuilder diag, String msg, int code) {
        try {
            diag.append("[fatal] ").append(msg).append("\n");
            writeTextQuiet(stderrFile, diag.toString());
            JSONObject obj = new JSONObject();
            obj.put("exitCode", code);
            obj.put("error", msg);
            writeTextQuiet(exitFile, obj.toString() + "\n");
        } catch (Exception ignored) {
        }
        try {
            stopForeground(true);
            stopSelf();
        } catch (Throwable ignored) {
        }
        Process.killProcess(Process.myPid());
    }

    private static void writeTextQuiet(File file, String content) {
        try (FileOutputStream fos = new FileOutputStream(file, false)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        } catch (Exception ignored) {
        }
    }
}
