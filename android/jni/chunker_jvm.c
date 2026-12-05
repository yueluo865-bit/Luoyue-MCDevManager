/*
 * Direct JNI_CreateJavaVM launcher for runtime-downloaded OpenJDK 17 (Android ARM64)
 * inside an isolated :chunker worker process.
 *
 * Bypasses libjli.so / JLI_Launch() completely to avoid OpenJDK mobile ec28559's
 * SetExecname("/proc/self/exe") -> execve("/system/bin/app_process64") re-exec bug
 * under Android 10-15+ SELinux.
 *
 * Compiled with -Wl,-z,max-page-size=16384 for Android 15+ 16 KB page alignment.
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
#include <ucontext.h>
#include <unistd.h>

#define LOG_TAG "ChunkerJvm"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, LOG_TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, LOG_TAG, __VA_ARGS__)

typedef void (*android_update_LD_LIBRARY_PATH_t)(const char *);
typedef jint (*JNI_CreateJavaVM_fn)(JavaVM **pvm, void **penv, void *args);

/* Standard HotSpot JavaVMOption / JavaVMInitArgs ABI (matches OpenJDK 17 jni.h) */
typedef struct {
    char *optionString;
    void *extraInfo;
} HsJavaVMOption;

typedef struct {
    jint version;
    jint nOptions;
    HsJavaVMOption *options;
    jboolean ignoreUnrecognized;
} HsJavaVMInitArgs;

static char g_exit_path[640] = {0};
static char g_stage_path[640] = {0};
static volatile const char *g_stage = "init";
static volatile sig_atomic_t g_exit_written = 0;
static volatile pid_t g_jvm_tid = 0;
static struct sigaction g_prev_segv_sa;
static bool g_has_prev_segv = false;
static uint8_t g_alt_stack_mem[64 * 1024];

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

static size_t cstr_len_safe(const char *s) {
    size_t n = 0;
    if (!s) return 0;
    while (s[n] && n < 512) n++;
    return n;
}

static void set_stage(const char *stage) {
    g_stage = stage;
    if (!g_stage_path[0]) return;
    int fd = open(g_stage_path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd >= 0) {
        write_all_fd(fd, stage, cstr_len_safe(stage));
        write_all_fd(fd, "\n", 1);
        close(fd);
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
    g_exit_written = 1;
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
    const char *st = (const char *)g_stage;
    int n = snprintf(tmp, sizeof(tmp), "{\"exitCode\":%d,\"stage\":\"%s\",\"error\":\"%s\"}\n",
                     exit_code, st ? st : "unknown", safe_err);
    if (n > 0) write_all_fd(fd, tmp, (size_t)n);
    close(fd);
}

static size_t append_str(char *dst, size_t cap, size_t pos, const char *s) {
    if (!s) return pos;
    while (*s && pos + 1 < cap) {
        char c = *s++;
        if (c == '"' || c == '\\' || c == '\n' || c == '\r') c = ' ';
        dst[pos++] = c;
    }
    dst[pos] = '\0';
    return pos;
}

static size_t append_int(char *dst, size_t cap, size_t pos, long v) {
    char tmp[32];
    int n = 0;
    unsigned long uv;
    if (v < 0) {
        if (pos + 1 < cap) dst[pos++] = '-';
        uv = (unsigned long)(-v);
    } else {
        uv = (unsigned long)v;
    }
    if (uv == 0) tmp[n++] = '0';
    while (uv > 0 && n < 30) {
        tmp[n++] = (char)('0' + (uv % 10));
        uv /= 10;
    }
    while (n > 0 && pos + 1 < cap) dst[pos++] = tmp[--n];
    dst[pos] = '\0';
    return pos;
}

static size_t append_hex(char *dst, size_t cap, size_t pos, uintptr_t v) {
    static const char HEX[] = "0123456789abcdef";
    pos = append_str(dst, cap, pos, "0x");
    char tmp[24];
    int n = 0;
    if (v == 0) tmp[n++] = '0';
    while (v > 0 && n < 20) {
        tmp[n++] = HEX[v & 0xF];
        v >>= 4;
    }
    while (n > 0 && pos + 1 < cap) dst[pos++] = tmp[--n];
    dst[pos] = '\0';
    return pos;
}

static const char *sig_name(int sig) {
    switch (sig) {
        case SIGABRT: return "SIGABRT";
        case SIGBUS:  return "SIGBUS";
        case SIGFPE:  return "SIGFPE";
        case SIGILL:  return "SIGILL";
        case SIGSEGV: return "SIGSEGV";
        case SIGSYS:  return "SIGSYS";
        case SIGTERM: return "SIGTERM";
        case SIGTRAP: return "SIGTRAP";
        default:      return "SIG";
    }
}

static void fatal_signal_handler(int sig, siginfo_t *info, void *ucontext) {
    /* Chain non-JVM-thread SIGSEGV back to Android ART's original handler */
    if (sig == SIGSEGV && g_has_prev_segv && g_jvm_tid != 0 && gettid() != g_jvm_tid) {
        if ((g_prev_segv_sa.sa_flags & SA_SIGINFO) && g_prev_segv_sa.sa_sigaction) {
            g_prev_segv_sa.sa_sigaction(sig, info, ucontext);
            return;
        } else if (g_prev_segv_sa.sa_handler && g_prev_segv_sa.sa_handler != SIG_DFL && g_prev_segv_sa.sa_handler != SIG_IGN) {
            g_prev_segv_sa.sa_handler(sig);
            return;
        }
    }

    if (!g_exit_written && g_exit_path[0]) {
        g_exit_written = 1;
        int fd = open(g_exit_path, O_WRONLY | O_CREAT | O_TRUNC, 0644);
        if (fd >= 0) {
            char buf[640];
            size_t pos = 0;
            pos = append_str(buf, sizeof(buf), pos, "{\"exitCode\":-");
            pos = append_int(buf, sizeof(buf), pos, sig);
            pos = append_str(buf, sizeof(buf), pos, ",\"stage\":\"");
            pos = append_str(buf, sizeof(buf), pos, (const char *)g_stage);
            pos = append_str(buf, sizeof(buf), pos, "\",\"error\":\"fatal ");
            pos = append_str(buf, sizeof(buf), pos, sig_name(sig));
            pos = append_str(buf, sizeof(buf), pos, "(");
            pos = append_int(buf, sizeof(buf), pos, sig);
            pos = append_str(buf, sizeof(buf), pos, ")");
            if (info) {
                pos = append_str(buf, sizeof(buf), pos, " code=");
                pos = append_int(buf, sizeof(buf), pos, info->si_code);
                pos = append_str(buf, sizeof(buf), pos, " addr=");
                pos = append_hex(buf, sizeof(buf), pos, (uintptr_t)info->si_addr);
            }
#if defined(__aarch64__)
            uintptr_t pc = 0;
            if (ucontext) {
                ucontext_t *uc = (ucontext_t *)ucontext;
                pc = (uintptr_t)uc->uc_mcontext.pc;
                pos = append_str(buf, sizeof(buf), pos, " pc=");
                pos = append_hex(buf, sizeof(buf), pos, pc);
            }
#endif
            /* Flush async-signal-safe crash record BEFORE calling dladdr() */
            size_t safeEnd = pos;
            pos = append_str(buf, sizeof(buf), pos, "\"}\n");
            write_all_fd(fd, buf, pos);
#if defined(__aarch64__)
            if (pc != 0) {
                Dl_info dli;
                if (dladdr((void *)pc, &dli) && dli.dli_fname) {
                    const char *base = strrchr(dli.dli_fname, '/');
                    base = base ? (base + 1) : dli.dli_fname;
                    pos = safeEnd;
                    pos = append_str(buf, sizeof(buf), pos, " in ");
                    pos = append_str(buf, sizeof(buf), pos, base);
                    pos = append_str(buf, sizeof(buf), pos, "+");
                    pos = append_hex(buf, sizeof(buf), pos, pc - (uintptr_t)dli.dli_fbase);
                    if (dli.dli_sname) {
                        pos = append_str(buf, sizeof(buf), pos, "(");
                        pos = append_str(buf, sizeof(buf), pos, dli.dli_sname);
                        pos = append_str(buf, sizeof(buf), pos, ")");
                    }
                    pos = append_str(buf, sizeof(buf), pos, "\"}\n");
                    lseek(fd, 0, SEEK_SET);
                    write_all_fd(fd, buf, pos);
                }
            }
#endif
            close(fd);
        }
    }
    _exit(128 + (sig & 0x7F));
}

static void on_jvm_atexit(void) {
    fflush(stdout);
    fflush(stderr);
    if (!g_exit_written && g_exit_path[0]) {
        write_exit_json(g_exit_path, 1, "JVM called exit() directly");
    }
}

typedef struct {
    int stdin_write_fd;
    char job_dir[512];
    char kill_json[1024];
    char exit_path[640];
    volatile int finished;
} WatcherCtx;

static void *stdin_watcher_thread(void *arg) {
    WatcherCtx *ctx = (WatcherCtx *)arg;
    int next_seq = 2;
    bool sent_kill = false;
    char path_buf[640];

    while (!ctx->finished) {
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

        snprintf(path_buf, sizeof(path_buf), "%s/done.flag", ctx->job_dir);
        if (access(path_buf, F_OK) == 0) {
            if (ctx->stdin_write_fd >= 0) {
                close(ctx->stdin_write_fd);
                ctx->stdin_write_fd = -1;
            }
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

typedef struct {
    JNI_CreateJavaVM_fn createJvm;
    int optCount;
    char **optStrings;
    char *mainClass;
    WatcherCtx *wctx;
} DirectJvmArgs;

static void describe_java_exception(JNIEnv *jenv, char *outBuf, size_t outCap) {
    jthrowable ex = (*jenv)->ExceptionOccurred(jenv);
    if (!ex) {
        snprintf(outBuf, outCap, "unknown Java exception");
        return;
    }
    (*jenv)->ExceptionDescribe(jenv); /* prints full stack trace to stderr.log */
    (*jenv)->ExceptionClear(jenv);
    jclass cls = (*jenv)->GetObjectClass(jenv, ex);
    jmethodID toStr = cls ? (*jenv)->GetMethodID(jenv, cls, "toString", "()Ljava/lang/String;") : NULL;
    jstring js = toStr ? (jstring)(*jenv)->CallObjectMethod(jenv, ex, toStr) : NULL;
    if (js) {
        const char *utf = (*jenv)->GetStringUTFChars(jenv, js, NULL);
        snprintf(outBuf, outCap, "%s", utf ? utf : "Java exception");
        if (utf) (*jenv)->ReleaseStringUTFChars(jenv, js, utf);
    } else {
        snprintf(outBuf, outCap, "Java exception (see stderr)");
    }
}

static void *direct_jvm_thread(void *arg) {
    DirectJvmArgs *da = (DirectJvmArgs *)arg;
    g_jvm_tid = gettid();

    HsJavaVMOption *opts = (HsJavaVMOption *)calloc((size_t)da->optCount, sizeof(HsJavaVMOption));
    for (int i = 0; i < da->optCount; i++) {
        opts[i].optionString = da->optStrings[i];
        opts[i].extraInfo = NULL;
    }

    HsJavaVMInitArgs vmArgs;
    memset(&vmArgs, 0, sizeof(vmArgs));
    vmArgs.version = 0x00010008; /* JNI_VERSION_1_8, accepted by OpenJDK 17 HotSpot */
    vmArgs.nOptions = da->optCount;
    vmArgs.options = opts;
    vmArgs.ignoreUnrecognized = JNI_TRUE;

    set_stage("calling_JNI_CreateJavaVM");
    JavaVM *hsVm = NULL;
    JNIEnv *hsEnv = NULL;
    jint rc = da->createJvm(&hsVm, (void **)&hsEnv, &vmArgs);
    if (rc != JNI_OK || !hsVm || !hsEnv) {
        char msg[256];
        snprintf(msg, sizeof(msg), "JNI_CreateJavaVM failed (rc=%d)", (int)rc);
        da->wctx->finished = 1;
        fflush(stdout);
        fflush(stderr);
        write_exit_json(g_exit_path, (int)rc, msg);
        _exit(20);
    }

    set_stage("find_java_String");
    jclass strCls = (*hsEnv)->FindClass(hsEnv, "java/lang/String");
    if (!strCls || (*hsEnv)->ExceptionCheck(hsEnv)) {
        char exMsg[420];
        describe_java_exception(hsEnv, exMsg, sizeof(exMsg));
        da->wctx->finished = 1;
        fflush(stdout);
        fflush(stderr);
        write_exit_json(g_exit_path, 21, exMsg);
        _exit(21);
    }

    set_stage("get_sys_classloader");
    jclass clCls = (*hsEnv)->FindClass(hsEnv, "java/lang/ClassLoader");
    jmethodID getSysCl = clCls ? (*hsEnv)->GetStaticMethodID(hsEnv, clCls, "getSystemClassLoader", "()Ljava/lang/ClassLoader;") : NULL;
    jobject sysCl = getSysCl ? (*hsEnv)->CallStaticObjectMethod(hsEnv, clCls, getSysCl) : NULL;
    if (!sysCl || (*hsEnv)->ExceptionCheck(hsEnv)) {
        char exMsg[420];
        describe_java_exception(hsEnv, exMsg, sizeof(exMsg));
        da->wctx->finished = 1;
        fflush(stdout);
        fflush(stderr);
        write_exit_json(g_exit_path, 21, exMsg);
        _exit(21);
    }

    set_stage("load_Messenger_noinit");
    jclass classCls = (*hsEnv)->FindClass(hsEnv, "java/lang/Class");
    jmethodID forNameMid = (*hsEnv)->GetStaticMethodID(
        hsEnv, classCls, "forName", "(Ljava/lang/String;ZLjava/lang/ClassLoader;)Ljava/lang/Class;");
    jstring dotName = (*hsEnv)->NewStringUTF(hsEnv, "com.hivemc.chunker.cli.messenger.Messenger");
    jclass mainCls = (jclass)(*hsEnv)->CallStaticObjectMethod(hsEnv, classCls, forNameMid, dotName, JNI_FALSE, sysCl);
    if (!mainCls || (*hsEnv)->ExceptionCheck(hsEnv)) {
        char exMsg[420];
        describe_java_exception(hsEnv, exMsg, sizeof(exMsg));
        da->wctx->finished = 1;
        fflush(stdout);
        fflush(stderr);
        write_exit_json(g_exit_path, 21, exMsg);
        _exit(21);
    }

    set_stage("init_Messenger_clinit");
    mainCls = (jclass)(*hsEnv)->CallStaticObjectMethod(hsEnv, classCls, forNameMid, dotName, JNI_TRUE, sysCl);
    if (!mainCls || (*hsEnv)->ExceptionCheck(hsEnv)) {
        char exMsg[420];
        describe_java_exception(hsEnv, exMsg, sizeof(exMsg));
        da->wctx->finished = 1;
        fflush(stdout);
        fflush(stderr);
        write_exit_json(g_exit_path, 21, exMsg);
        _exit(21);
    }

    set_stage("find_main_method");
    jmethodID mainMid = (*hsEnv)->GetStaticMethodID(hsEnv, mainCls, "main", "([Ljava/lang/String;)V");
    if (!mainMid || (*hsEnv)->ExceptionCheck(hsEnv)) {
        char exMsg[420];
        describe_java_exception(hsEnv, exMsg, sizeof(exMsg));
        da->wctx->finished = 1;
        fflush(stdout);
        fflush(stderr);
        write_exit_json(g_exit_path, 22, exMsg);
        _exit(22);
    }

    jobjectArray emptyArgs = (*hsEnv)->NewObjectArray(hsEnv, 0, strCls, NULL);

    set_stage("running_Messenger_main");
    (*hsEnv)->CallStaticVoidMethod(hsEnv, mainCls, mainMid, emptyArgs);

    if ((*hsEnv)->ExceptionCheck(hsEnv)) {
        char exMsg[420];
        describe_java_exception(hsEnv, exMsg, sizeof(exMsg));
        da->wctx->finished = 1;
        fflush(stdout);
        fflush(stderr);
        write_exit_json(g_exit_path, 23, exMsg);
        _exit(23);
    }

    set_stage("Messenger_main_returned");
    da->wctx->finished = 1;
    fflush(stdout);
    fflush(stderr);
    write_exit_json(g_exit_path, 0, "");
    _exit(0);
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
    dlerror();
    void *handle = dlopen(path, RTLD_LAZY | RTLD_GLOBAL);
    const char *err = handle ? NULL : dlerror();
    (*env)->ReleaseStringUTFChars(env, jPath, path);
    if (handle) return NULL;
    return (*env)->NewStringUTF(env, err ? err : "dlopen failed");
}

/*
 * Directly invokes libjvm.so's JNI_CreateJavaVM on a fresh pure-POSIX pthread,
 * calls com/hivemc/chunker/cli/messenger/Messenger.main(new String[0]), and exits.
 */
JNIEXPORT jint JNICALL
Java_com_luoyue_mcdevmanager_ChunkerJvmBridge_nativeRunMessengerAndExit(
    JNIEnv *env,
    jclass clazz,
    jstring jJvmPath,
    jobjectArray jVmOptions,
    jstring jJobDir,
    jstring jInitialReqJson,
    jstring jKillJson) {
    (void)clazz;

    const char *jvmPath = (*env)->GetStringUTFChars(env, jJvmPath, NULL);
    const char *jobDir = (*env)->GetStringUTFChars(env, jJobDir, NULL);
    const char *initReq = (*env)->GetStringUTFChars(env, jInitialReqJson, NULL);
    const char *killJson = jKillJson ? (*env)->GetStringUTFChars(env, jKillJson, NULL) : "";

    char stdoutPath[640];
    char stderrPath[640];
    snprintf(stdoutPath, sizeof(stdoutPath), "%s/stdout.jsonl", jobDir);
    snprintf(stderrPath, sizeof(stderrPath), "%s/stderr.log", jobDir);
    snprintf(g_exit_path, sizeof(g_exit_path), "%s/exit.json", jobDir);
    snprintf(g_stage_path, sizeof(g_stage_path), "%s/stage.txt", jobDir);
    set_stage("copy_vm_options");

    int optCount = (*env)->GetArrayLength(env, jVmOptions);
    char **optStrings = (char **)calloc((size_t)optCount + 1, sizeof(char *));
    for (int i = 0; i < optCount; i++) {
        jstring s = (jstring)(*env)->GetObjectArrayElement(env, jVmOptions, i);
        const char *utf = (*env)->GetStringUTFChars(env, s, NULL);
        optStrings[i] = strdup(utf ? utf : "");
        (*env)->ReleaseStringUTFChars(env, s, utf);
        (*env)->DeleteLocalRef(env, s);
    }

    char *jvmPathCopy = strdup(jvmPath);
    char *jobDirCopy = strdup(jobDir);
    char *initReqCopy = strdup(initReq);
    char *killJsonCopy = strdup(killJson ? killJson : "");

    (*env)->ReleaseStringUTFChars(env, jJvmPath, jvmPath);
    (*env)->ReleaseStringUTFChars(env, jJobDir, jobDir);
    (*env)->ReleaseStringUTFChars(env, jInitialReqJson, initReq);
    if (jKillJson) (*env)->ReleaseStringUTFChars(env, jKillJson, killJson);

    set_stage("dlopen_jvm_now");
    dlerror();
    void *libjvm = dlopen(jvmPathCopy, RTLD_NOW | RTLD_GLOBAL);
    if (!libjvm) {
        const char *err = dlerror();
        char msg[512];
        snprintf(msg, sizeof(msg), "dlopen(RTLD_NOW, libjvm.so) failed: %s", err ? err : "unknown");
        write_exit_json(g_exit_path, -2, msg);
        _exit(2);
    }

    set_stage("dlsym_JNI_CreateJavaVM");
    dlerror();
    JNI_CreateJavaVM_fn createJvm = (JNI_CreateJavaVM_fn)dlsym(libjvm, "JNI_CreateJavaVM");
    if (!createJvm) {
        const char *err = dlerror();
        char msg[512];
        snprintf(msg, sizeof(msg), "dlsym(JNI_CreateJavaVM) failed: %s", err ? err : "unknown");
        write_exit_json(g_exit_path, -3, msg);
        _exit(3);
    }

    set_stage("setup_stdio");
    int stdinPipe[2] = {-1, -1};
    if (pipe(stdinPipe) != 0) {
        char msg[256];
        snprintf(msg, sizeof(msg), "pipe() failed: %s", strerror(errno));
        write_exit_json(g_exit_path, -4, msg);
        _exit(4);
    }

    int outFd = open(stdoutPath, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    int errFd = open(stderrPath, O_WRONLY | O_CREAT | O_APPEND, 0644);
    if (outFd < 0 || errFd < 0) {
        char msg[256];
        snprintf(msg, sizeof(msg), "open stdio failed: %s", strerror(errno));
        write_exit_json(g_exit_path, -5, msg);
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
    snprintf(wctx->exit_path, sizeof(wctx->exit_path), "%s", g_exit_path);
    wctx->finished = 0;

    set_stage("start_watcher");
    pthread_t watcherTid;
    pthread_create(&watcherTid, NULL, stdin_watcher_thread, wctx);
    pthread_detach(watcherTid);

    set_stage("install_signals");
    atexit(on_jvm_atexit);

    stack_t ss;
    ss.ss_sp = g_alt_stack_mem;
    ss.ss_size = sizeof(g_alt_stack_mem);
    ss.ss_flags = 0;
    sigaltstack(&ss, NULL);

    struct sigaction ign_sa;
    memset(&ign_sa, 0, sizeof(ign_sa));
    ign_sa.sa_handler = SIG_IGN;
    sigaction(SIGPIPE, &ign_sa, NULL);

    struct sigaction crash_sa;
    memset(&crash_sa, 0, sizeof(crash_sa));
    crash_sa.sa_sigaction = fatal_signal_handler;
    crash_sa.sa_flags = SA_SIGINFO | SA_ONSTACK;

    memset(&g_prev_segv_sa, 0, sizeof(g_prev_segv_sa));
    if (sigaction(SIGSEGV, &crash_sa, &g_prev_segv_sa) == 0) {
        g_has_prev_segv = true;
    }

    const int fatal_sigs[] = {SIGABRT, SIGBUS, SIGFPE, SIGILL, SIGSYS, SIGTRAP, SIGTERM};
    for (size_t i = 0; i < sizeof(fatal_sigs) / sizeof(fatal_sigs[0]); i++) {
        sigaction(fatal_sigs[i], &crash_sa, NULL);
    }

    set_stage("spawn_direct_jvm_pthread");
    DirectJvmArgs *da = (DirectJvmArgs *)calloc(1, sizeof(DirectJvmArgs));
    da->createJvm = createJvm;
    da->optCount = optCount;
    da->optStrings = optStrings;
    da->mainClass = strdup("com/hivemc/chunker/cli/messenger/Messenger");
    da->wctx = wctx;

    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstacksize(&attr, 6 * 1024 * 1024);
    pthread_t jvmTid;
    int perr = pthread_create(&jvmTid, &attr, direct_jvm_thread, da);
    pthread_attr_destroy(&attr);
    if (perr != 0) {
        char msg[256];
        snprintf(msg, sizeof(msg), "pthread_create(jvm) failed: %s", strerror(perr));
        write_exit_json(g_exit_path, -6, msg);
        _exit(6);
    }

    pthread_join(jvmTid, NULL);
    return 0;
}
