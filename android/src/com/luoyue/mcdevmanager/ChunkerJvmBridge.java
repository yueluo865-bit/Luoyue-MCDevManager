package com.luoyue.mcdevmanager;

public final class ChunkerJvmBridge {
    private static volatile boolean loaded = false;
    private static volatile String loadError = null;

    static {
        try {
            System.loadLibrary("chunker_jvm");
            loaded = true;
        } catch (Throwable t) {
            loaded = false;
            loadError = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
        }
    }

    private ChunkerJvmBridge() {}

    public static boolean isLoaded() {
        return loaded;
    }

    public static String getLoadError() {
        return loadError;
    }

    public static native int nativeSetEnv(String key, String value);
    public static native int nativeChdir(String path);
    public static native String nativeSetLdLibraryPath(String ldLibraryPath);
    public static native String nativeDlopen(String libPath);
    public static native int nativeRunMessengerAndExit(
            String jliPath,
            String[] args,
            String jobDir,
            String initialReqJson,
            String killJson);
}
