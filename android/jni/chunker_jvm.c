/*
 * Minimal JNI helper to launch a runtime-downloaded OpenJDK 17 (Android ARM64)
 * via dlopen() + JLI_Launch() inside an isolated :chunker worker process.
 *
 * Compatible with Android 10-15+ (targetSdk 34, SELinux app_data_file execve
 * restriction) and 16 KB ELF page alignment.
 */
#define _GNU_SOURCE
#include <android/log.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <jni.h>
#include <pthread.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#define LOG_TAG "ChunkerJvm"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

typedef void (*android_update_LD_LIBRARY_PATH_t)(const char *);

typedef jint (*JLI_Launch_func)(
    int argc, char **argv,
    int jargc, const char **jargv,
    int appclassc, const char **appclassv,
    const char *fullversion,
    const char *dotversion,
    const char *pname,
    const char *lname,
    jboolean javaargs,
    jboolean cpwildcard,
    jboolean javaw,
    jint ergo
);

static void write_all_fd(int fd, const char *buf, size_t len) {
    size_t off = 0;
    while (off < len) {
        ssize_t n = write(fd, buf + off, len - off);
        if (n < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (n == 0) break;
        off += (size_t)n;
    }
}

static char *read_file_text(const char *path, size_t *out_len) {
    int fd = open(path, O_RDONLY);
    if (fd < 0) return NULL;
    struct stat st;
    if (fstat(fd, &st) != 0 || st.st_size <= 0 || st.st_size > 16 * 1024 * 1024) {
        close(fd);
        return NULL;
    }
    size_t sz = (size_t)st.st_size;
    char *buf = (char *)malloc(sz + 2);
    if (!buf) {
        close(fd);
        return NULL;
    }
    size_t off = 0;
    while (off < sz) {
        ssize_t n = read(fd, buf + off, sz - off);
        if (n < 0) {
            if (errno == EINTR) continue;
            free(buf);
            close(fd);
            return NULL;
        }
        if (n == 0) break;
        off += (size_t)n;
    }
    buf[off] = '\0';
    close(fd);
    if (out_len) *out_len = off;
    return buf;
}

static void write_exit_json(const char *exit_path, int exit_code, const char *err_msg) {
    if (!exit_path || !exit_path[0]) return;
    int fd = open(exit_path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return;
    char tmp[1024];
    char safe_err[512];
    size_t j = 0;
    if (err_msg) {
        for (size_t i = 0; err_msg[i] && j + 2 < sizeof(safe_err); i++) {
            unsigned char c = (unsigned char)err_msg[i];
            if (c == '"' || c == '\\') {
                safe_err[j++] = '\\';
                safe_err[j++] = (char)c;
            } else if (c == '\n' || c == '\r') {
                safe_err[j++] = ' ';
            } else if (c >= 0x20) {
                safe_err[j++] = (char)c;
            }
        }
    }
    safe_err[j] = '\0';
    int n = snprintf(tmp, sizeof(tmp), "{\"exitCode\":%d,\"error\":\"%s\"}\n", exit_code, safe_err);
    if (n > 0) write_all_fd(fd, tmp, (size_t)n);
    close(fd);
}

typedef struct {
    int stdin_write_fd;
    char job_dir[512];
    char kill_json[1024];
    char exit_path[512];
    volatile int finished;
} WatcherCtx;

static void *stdin_watcher_thread(void *arg) {
    WatcherCtx *ctx = (WatcherCtx *)arg;
    int next_seq = 2;
    bool sent_kill = false;
    char path_buf[640];

    while (!ctx->finished) {
        /* Deliver any queued follow-up Messenger JSON requests (req_2.json, req_3.json, ...) */
        snprintf(path_buf, sizeof(path_buf), "%s/req_%d.json", ctx->job_dir, next_seq);
        if (access(path_buf, F_OK) == 0) {
            size_t len = 0;
            char *data = read_file_text(path_buf, &len);
            if (data && len > 0) {
                write_all_fd(ctx->stdin_write_fd, data, len);
                if (data[len - 1] != '\n') {
                    write_all_fd(ctx->stdin_write_fd, "\n", 1);
                }
                free(data);
                unlink(path_buf);
                next_seq++;
                continue;
            }
            if (data) free(data);
        }

        /* Graceful cancel request */
        if (!sent_kill) {
            snprintf(path_buf, sizeof(path_buf), "%s/cancel.flag", ctx->job_dir);
            if (access(path_buf, F_OK) == 0) {
                sent_kill = true;
                if (ctx->kill_json[0]) {
                    write_all_fd(ctx->stdin_write_fd, ctx->kill_json, strlen(ctx->kill_json));
                    write_all_fd(ctx->stdin_write_fd, "\n", 1);
                }
            }
        }

        /* Done signal written by main process after reading response/error from stdout.jsonl */
        snprintf(path_buf, sizeof(path_buf), "%s/done.flag", ctx->job_dir);
        if (access(path_buf, F_OK) == 0) {
            if (ctx->stdin_write_fd >= 0) {
                close(ctx->stdin_write_fd);
                ctx->stdin_write_fd = -1;
            }
            /* Give Messenger a brief moment to unwind cleanly, then hard-exit :chunker to reclaim RAM */
            for (int i = 0; i < 10 && !ctx->finished; i++) {
                usleep(100000);
            }
            if (!ctx->finished) {
                write_exit_json(ctx->exit_path, 0, "");
                _exit(0);
            }
            break;
        }

        usleep(120000);
    }

    if (ctx->stdin_write_fd >= 0) {
        close(ctx->stdin_write_fd);
        ctx->stdin_write_fd = -1;
    }
    return NULL;
}

JNIEXPORT jint JNICALL
Java_com_luoyue_mcdevmanager_ChunkerJvmBridge_nativeSetEnv(
    JNIEnv *env, jclass clazz, jstring jKey, jstring jVal) {
    (void)clazz;
    if (!jKey || !jVal) return -1;
    const char *key = (*env)->GetStringUTFChars(env, jKey, NULL);
    const char *val = (*env)->GetStringUTFChars(env, jVal, NULL);
    int rc = setenv(key, val, 1);
    (*env)->ReleaseStringUTFChars(env, jKey, key);
    (*env)->ReleaseStringUTFChars(env, jVal, val);
    return (jint)rc;
}

JNIEXPORT jint JNICALL
Java_com_luoyue_mcdevmanager_ChunkerJvmBridge_nativeChdir(
    JNIEnv *env, jclass clazz, jstring jPath) {
    (void)clazz;
    if (!jPath) return -1;
    const char *path = (*env)->GetStringUTFChars(env, jPath, NULL);
    int rc = chdir(path);
    (*env)->ReleaseStringUTFChars(env, jPath, path);
    return (jint)rc;
}

JNIEXPORT jstring JNICALL
Java_com_luoyue_mcdevmanager_ChunkerJvmBridge_nativeSetLdLibraryPath(
    JNIEnv *env, jclass clazz, jstring jLdPath) {
    (void)clazz;
    if (!jLdPath) return (*env)->NewStringUTF(env, "err:null");
    const char *ldPath = (*env)->GetStringUTFChars(env, jLdPath, NULL);
    setenv("LD_LIBRARY_PATH", ldPath, 1);

    void *libdl = dlopen("libdl.so", RTLD_LAZY);
    void *sym = NULL;
    const char *symName = "android_update_LD_LIBRARY_PATH";
    if (libdl) {
        sym = dlsym(libdl, "android_update_LD_LIBRARY_PATH");
        if (!sym) {
            symName = "__loader_android_update_LD_LIBRARY_PATH";
            sym = dlsym(libdl, "__loader_android_update_LD_LIBRARY_PATH");
        }
    }
    char status[256];
    if (sym) {
        android_update_LD_LIBRARY_PATH_t fn = (android_update_LD_LIBRARY_PATH_t)sym;
        fn(ldPath);
        snprintf(status, sizeof(status), "ok:%s", symName);
        LOGI("Updated linker LD_LIBRARY_PATH via %s", symName);
    } else {
        const char *err = dlerror();
        snprintf(status, sizeof(status), "warn:missing:%s", err ? err : "unknown");
        LOGE("android_update_LD_LIBRARY_PATH unavailable: %s", err ? err : "unknown");
    }
    (*env)->ReleaseStringUTFChars(env, jLdPath, ldPath);
    return (*env)->NewStringUTF(env, status);
}

JNIEXPORT jstring JNICALL
Java_com_luoyue_mcdevmanager_ChunkerJvmBridge_nativeDlopen(
    JNIEnv *env, jclass clazz, jstring jPath) {
    (void)clazz;
    if (!jPath) return (*env)->NewStringUTF(env, "null path");
    const char *path = (*env)->GetStringUTFChars(env, jPath, NULL);
    dlerror(); /* clear */
    void *handle = dlopen(path, RTLD_LAZY | RTLD_GLOBAL);
    const char *err = handle ? NULL : dlerror();
    (*env)->ReleaseStringUTFChars(env, jPath, path);
    if (handle) return NULL;
    return (*env)->NewStringUTF(env, err ? err : "dlopen failed");
}

/*
 * Redirects stdio, writes initial Messenger JSON request into stdin pipe,
 * starts a pure-POSIX watcher thread for follow-up requests / cancel / done,
 * resets conflicting ART signal handlers, executes JLI_Launch(), writes
 * exit.json, and terminates the isolated :chunker process via _exit().
 */
JNIEXPORT jint JNICALL
Java_com_luoyue_mcdevmanager_ChunkerJvmBridge_nativeRunMessengerAndExit(
    JNIEnv *env,
    jclass clazz,
    jstring jJliPath,
    jobjectArray jArgs,
    jstring jJobDir,
    jstring jInitialReqJson,
    jstring jKillJson) {
    (void)clazz;

    const char *jliPath = (*env)->GetStringUTFChars(env, jJliPath, NULL);
    const char *jobDir = (*env)->GetStringUTFChars(env, jJobDir, NULL);
    const char *initReq = (*env)->GetStringUTFChars(env, jInitialReqJson, NULL);
    const char *killJson = jKillJson ? (*env)->GetStringUTFChars(env, jKillJson, NULL) : "";

    char stdoutPath[640];
    char stderrPath[640];
    char exitPath[640];
    snprintf(stdoutPath, sizeof(stdoutPath), "%s/stdout.jsonl", jobDir);
    snprintf(stderrPath, sizeof(stderrPath), "%s/stderr.log", jobDir);
    snprintf(exitPath, sizeof(exitPath), "%s/exit.json", jobDir);

    int argc = (*env)->GetArrayLength(env, jArgs);
    char **argv = (char **)calloc((size_t)argc + 1, sizeof(char *));
    for (int i = 0; i < argc; i++) {
        jstring s = (jstring)(*env)->GetObjectArrayElement(env, jArgs, i);
        const char *utf = (*env)->GetStringUTFChars(env, s, NULL);
        argv[i] = strdup(utf ? utf : "");
        (*env)->ReleaseStringUTFChars(env, s, utf);
        (*env)->DeleteLocalRef(env, s);
    }

    char *jliPathCopy = strdup(jliPath);
    char *jobDirCopy = strdup(jobDir);
    char *initReqCopy = strdup(initReq);
    char *killJsonCopy = strdup(killJson ? killJson : "");

    (*env)->ReleaseStringUTFChars(env, jJliPath, jliPath);
    (*env)->ReleaseStringUTFChars(env, jJobDir, jobDir);
    (*env)->ReleaseStringUTFChars(env, jInitialReqJson, initReq);
    if (jKillJson) (*env)->ReleaseStringUTFChars(env, jKillJson, killJson);

    dlerror();
    void *libjli = dlopen(jliPathCopy, RTLD_LAZY | RTLD_GLOBAL);
    if (!libjli) {
        libjli = dlopen("libjli.so", RTLD_LAZY | RTLD_GLOBAL);
    }
    if (!libjli) {
        const char *err = dlerror();
        char msg[512];
        snprintf(msg, sizeof(msg), "dlopen(libjli.so) failed: %s", err ? err : "unknown");
        LOGE("%s", msg);
        write_exit_json(exitPath, -2, msg);
        _exit(2);
    }

    dlerror();
    JLI_Launch_func pJLI_Launch = (JLI_Launch_func)dlsym(libjli, "JLI_Launch");
    if (!pJLI_Launch) {
        const char *err = dlerror();
        char msg[512];
        snprintf(msg, sizeof(msg), "dlsym(JLI_Launch) failed: %s", err ? err : "unknown");
        LOGE("%s", msg);
        write_exit_json(exitPath, -3, msg);
        _exit(3);
    }

    int stdinPipe[2] = {-1, -1};
    if (pipe(stdinPipe) != 0) {
        char msg[256];
        snprintf(msg, sizeof(msg), "pipe() failed: %s", strerror(errno));
        write_exit_json(exitPath, -4, msg);
        _exit(4);
    }

    int outFd = open(stdoutPath, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    int errFd = open(stderrPath, O_WRONLY | O_CREAT | O_APPEND, 0644);
    if (outFd < 0 || errFd < 0) {
        char msg[256];
        snprintf(msg, sizeof(msg), "open stdio failed: %s", strerror(errno));
        write_exit_json(exitPath, -5, msg);
        _exit(5);
    }

    dup2(stdinPipe[0], STDIN_FILENO);
    close(stdinPipe[0]);
    dup2(outFd, STDOUT_FILENO);
    close(outFd);
    dup2(errFd, STDERR_FILENO);
    close(errFd);

    setvbuf(stdout, NULL, _IONBF, 0);
    setvbuf(stderr, NULL, _IONBF, 0);

    /* Write initial request immediately so Messenger receives it on startup */
    size_t initLen = strlen(initReqCopy);
    if (initLen > 0) {
        write_all_fd(stdinPipe[1], initReqCopy, initLen);
        if (initReqCopy[initLen - 1] != '\n') {
            write_all_fd(stdinPipe[1], "\n", 1);
        }
    }

    WatcherCtx *wctx = (WatcherCtx *)calloc(1, sizeof(WatcherCtx));
    wctx->stdin_write_fd = stdinPipe[1];
    snprintf(wctx->job_dir, sizeof(wctx->job_dir), "%s", jobDirCopy);
    snprintf(wctx->kill_json, sizeof(wctx->kill_json), "%s", killJsonCopy);
    snprintf(wctx->exit_path, sizeof(wctx->exit_path), "%s", exitPath);
    wctx->finished = 0;

    pthread_t watcherTid;
    pthread_create(&watcherTid, NULL, stdin_watcher_thread, wctx);
    pthread_detach(watcherTid);

    /* Clear ART signal handlers before HotSpot installs its own (PojavLauncher pattern) */
    struct sigaction clean_sa;
    memset(&clean_sa, 0, sizeof(clean_sa));
    for (int sigid = SIGHUP; sigid < NSIG; sigid++) {
        if (sigid == SIGKILL || sigid == SIGSTOP) continue;
        if (sigid == SIGSEGV || sigid == SIGPIPE) {
            clean_sa.sa_handler = SIG_IGN;
        } else {
            clean_sa.sa_handler = SIG_DFL;
        }
        sigaction(sigid, &clean_sa, NULL);
    }

    LOGI("Invoking JLI_Launch with %d args...", argc);
    jint rc = pJLI_Launch(
        argc, argv,
        0, NULL,
        0, NULL,
        "17.0.0-internal",
        "17",
        argv[0],
        argv[0],
        JNI_FALSE,
        JNI_TRUE,
        JNI_FALSE,
        0
    );

    wctx->finished = 1;
    fflush(stdout);
    fflush(stderr);
    write_exit_json(exitPath, (int)rc, rc == 0 ? "" : "JVM exited with non-zero code");
    _exit(rc == 0 ? 0 : (rc & 0xFF));
    return rc;
}
