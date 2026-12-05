import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface OfficialLoginRunResult {
  ok: boolean;
  ntesSess?: string;
  cookieHeader?: string;
  source?: "webview" | "cached_webview" | string;
  cancelled?: boolean;
  empty?: boolean;
  error?: string;
}

export interface OfficialLoginCapability {
  supported: boolean;
  platform: string;
  label: string;
  engine?: "macos-webview" | "chromium-cdp";
  browserPath?: string;
  reason?: string;
}

export interface NetEaseCookieRecord {
  name: string;
  value: string;
  domain: string;
}

const APP_BUNDLE_NAME = "LuoyueOfficialLogin.app";
const BINARY_NAME = "luoyue-official-login";
const OFFICIAL_LOGIN_URL = "https://mcdev.webapp.163.com/#/login/";
const NETEASE_VERIFY_URL = "https://mc-launcher.webapp.163.com/users/me";

const INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>${BINARY_NAME}</string>
  <key>CFBundleIdentifier</key>
  <string>com.luoyue.mcdevmanager.official-login</string>
  <key>CFBundleName</key>
  <string>Luoyue Official Login</string>
  <key>CFBundleDisplayName</key>
  <string>网易官方登录</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0</string>
  <key>LSMinimumSystemVersion</key>
  <string>12.0</string>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = String(hostname || "").trim().toLowerCase();
  return LOOPBACK_HOSTS.has(normalized) || normalized.endsWith(".localhost");
}

export function isLoopbackRequest(request: Request): boolean {
  try {
    const reqUrl = new URL(request.url);
    if (!isLoopbackHostname(reqUrl.hostname)) return false;
  } catch {
    return false;
  }

  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (!isLoopbackHostname(originUrl.hostname)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function isNetEaseCookieDomain(domain: string): boolean {
  const normalized = String(domain || "")
    .trim()
    .toLowerCase()
    .replace(/^\.+/, "");
  return normalized === "163.com" || normalized.endsWith(".163.com");
}

export function extractNetEaseCookies(cookies: NetEaseCookieRecord[]): {
  ntesSess: string;
  cookieHeader: string;
} {
  let bestSess = "";
  const map = new Map<string, string>();
  for (const cookie of cookies) {
    if (!cookie || !cookie.name || !cookie.value) continue;
    if (!isNetEaseCookieDomain(cookie.domain)) continue;
    map.set(cookie.name, cookie.value);
    if (cookie.name === "NTES_SESS" && cookie.value.length >= bestSess.length) {
      bestSess = cookie.value;
    }
  }
  const cookieHeader = Array.from(map.entries())
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  return { ntesSess: bestSess, cookieHeader };
}

export function parseOfficialLoginHelperOutput(stdout: string): OfficialLoginRunResult {
  const lines = String(stdout || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line) as OfficialLoginRunResult;
      if (typeof parsed.ok === "boolean") {
        return parsed;
      }
    } catch {
      // keep scanning earlier lines
    }
  }
  return {
    ok: false,
    error: "官方登录助手未返回有效结果",
  };
}

function getHelperPaths(cwd = process.cwd()) {
  const swiftSource = path.join(cwd, "scripts", "macos-official-login.swift");
  const appDir = path.join(cwd, ".runtime", "bin", APP_BUNDLE_NAME);
  const macOsDir = path.join(appDir, "Contents", "MacOS");
  const plistPath = path.join(appDir, "Contents", "Info.plist");
  const binaryPath = path.join(macOsDir, BINARY_NAME);
  return { swiftSource, appDir, macOsDir, plistPath, binaryPath };
}

export function getChromiumBrowserCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const candidates: string[] = [];
  const custom = env.LUOYUE_LOGIN_BROWSER?.trim();
  if (custom) candidates.push(custom);

  if (platform === "win32") {
    const pf86 = env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const pf = env.ProgramFiles || "C:\\Program Files";
    const localAppData = env.LOCALAPPDATA || "";
    candidates.push(
      path.win32.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.win32.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      ...(localAppData ? [path.win32.join(localAppData, "Microsoft", "Edge", "Application", "msedge.exe")] : []),
      path.win32.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      path.win32.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      ...(localAppData ? [path.win32.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")] : []),
      path.win32.join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      ...(localAppData
        ? [path.win32.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")]
        : []),
    );
  } else if (platform === "darwin") {
    candidates.push(
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    );
  } else {
    candidates.push(
      "/usr/bin/microsoft-edge",
      "/usr/bin/microsoft-edge-stable",
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
    );
  }

  return Array.from(new Set(candidates.filter(Boolean)));
}

export function findChromiumBrowser(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  fileExists: (target: string) => boolean = existsSync,
): string | null {
  for (const candidate of getChromiumBrowserCandidates(platform, env)) {
    if (fileExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function getOfficialBrowserProfileDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || os.tmpdir();
    return path.join(base, "MCDevManager-Web", "official-login-profile");
  }
  return path.join(os.homedir(), ".cache", "mcdevmanager-official-login-profile");
}

export function getOfficialLoginCapability(
  cwd = process.cwd(),
  options?: {
    platform?: NodeJS.Platform;
    arch?: string;
    env?: NodeJS.ProcessEnv;
    fileExists?: (target: string) => boolean;
  },
): OfficialLoginCapability {
  const platform = options?.platform ?? process.platform;
  const arch = options?.arch ?? process.arch;
  const env = options?.env ?? process.env;
  const fileExists = options?.fileExists ?? existsSync;

  if (platform === "darwin") {
    const { swiftSource, binaryPath } = getHelperPaths(cwd);
    const hasUsableSwiftHelper =
      (arch === "arm64" && fileExists(binaryPath)) ||
      (fileExists(swiftSource) && fileExists("/usr/bin/swiftc"));
    if (hasUsableSwiftHelper) {
      return {
        supported: true,
        platform: "darwin",
        label: "macOS 原生官方登录窗口",
        engine: "macos-webview",
      };
    }

    const macChromium = findChromiumBrowser("darwin", env, fileExists);
    if (macChromium) {
      return {
        supported: true,
        platform: "darwin",
        label: "macOS 官方独立登录窗口",
        engine: "chromium-cdp",
        browserPath: macChromium,
      };
    }

    return {
      supported: false,
      platform: "darwin",
      label: "macOS 原生官方登录窗口",
      reason: "缺少官方登录窗口组件，请安装 Edge/Chrome 或使用 Cookie 登录",
    };
  }

  const chromiumPath = findChromiumBrowser(platform, env, fileExists);
  if (chromiumPath) {
    return {
      supported: true,
      platform,
      label: platform === "win32" ? "Windows 官方独立登录窗口 (Edge / Chrome)" : "官方独立登录窗口",
      engine: "chromium-cdp",
      browserPath: chromiumPath,
    };
  }

  return {
    supported: false,
    platform,
    label: platform === "win32" ? "Windows 官方独立登录窗口" : "本机官方登录窗口",
    reason:
      platform === "win32"
        ? "未检测到 Microsoft Edge 或 Google Chrome 浏览器，请安装 Edge/Chrome 或使用 Cookie 登录"
        : "未检测到可用的 Chromium 内核浏览器（Edge / Chrome），请使用 Cookie 登录方式",
  };
}

let compilePromise: Promise<string> | null = null;

async function ensureMacHelperBinary(cwd = process.cwd()): Promise<string> {
  const { swiftSource, macOsDir, plistPath, binaryPath } = getHelperPaths(cwd);

  const needsBuild = (() => {
    if (!existsSync(binaryPath)) return true;
    if (process.arch !== "arm64" && existsSync("/usr/bin/swiftc") && existsSync(swiftSource)) {
      return true;
    }
    if (!existsSync(swiftSource)) return false;
    try {
      return statSync(swiftSource).mtimeMs > statSync(binaryPath).mtimeMs;
    } catch {
      return false;
    }
  })();

  if (!needsBuild) return binaryPath;
  if (!existsSync(swiftSource)) {
    throw new Error("未找到官方登录窗口源码 scripts/macos-official-login.swift");
  }
  if (!existsSync("/usr/bin/swiftc")) {
    throw new Error("当前 Mac 未安装 Command Line Tools（/usr/bin/swiftc），无法构建官方登录窗口");
  }

  if (!compilePromise) {
    compilePromise = (async () => {
      mkdirSync(macOsDir, { recursive: true });
      writeFileSync(plistPath, INFO_PLIST, "utf8");
      await execFileAsync(
        "/usr/bin/swiftc",
        ["-O", "-framework", "AppKit", "-framework", "WebKit", swiftSource, "-o", binaryPath],
        { timeout: 60_000 },
      );
      return binaryPath;
    })().finally(() => {
      compilePromise = null;
    });
  }

  return compilePromise;
}

let activeCancelFn: (() => void) | null = null;

export function cancelActiveOfficialLoginWindow(): boolean {
  if (!activeCancelFn) return false;
  const cancel = activeCancelFn;
  activeCancelFn = null;
  try {
    cancel();
  } catch {
    // ignore
  }
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      if (!address || typeof address === "string") {
        srv.close(() => reject(new Error("无法分配本机临时调试端口")));
        return;
      }
      const { port } = address;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function verifySessionWithNetEase(ntesSess: string): Promise<boolean> {
  if (!ntesSess) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const res = await fetch(NETEASE_VERIFY_URL, {
      method: "GET",
      headers: {
        Cookie: `NTES_SESS=${ntesSess}`,
        Accept: "application/json, text/plain, */*",
        Referer: "https://mcdev.webapp.163.com/",
        Origin: "https://mcdev.webapp.163.com",
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const obj = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!obj || typeof obj !== "object") return false;
    const status = String(obj.status ?? "").toLowerCase();
    const okStatus = status === "ok" || status === "200" || status === "201";
    const inner = obj.data;
    return Boolean(okStatus && inner && typeof inner === "object" && Object.keys(inner as object).length > 0);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

class MinimalCdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (value: Record<string, unknown>) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private closed = false;
  private onCloseCallbacks: Array<() => void> = [];

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      try {
        const text = typeof event.data === "string" ? event.data : String(event.data);
        const msg = JSON.parse(text) as {
          id?: number;
          result?: Record<string, unknown>;
          error?: { message?: string };
        };
        if (typeof msg.id === "number") {
          const entry = this.pending.get(msg.id);
          if (entry) {
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            if (msg.error) {
              entry.reject(new Error(msg.error.message || "CDP 调用失败"));
            } else {
              entry.resolve(msg.result || {});
            }
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    });
    ws.addEventListener("close", () => {
      this.closed = true;
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error("CDP 连接已关闭"));
      }
      this.pending.clear();
      for (const cb of this.onCloseCallbacks) {
        try {
          cb();
        } catch {
          // ignore
        }
      }
    });
  }

  static connect(wsUrl: string, timeoutMs = 6_000): Promise<MinimalCdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error("连接官方登录窗口调试接口超时"));
      }, timeoutMs);

      ws.addEventListener(
        "open",
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(new MinimalCdpClient(ws));
        },
        { once: true },
      );

      ws.addEventListener(
        "error",
        () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new Error("连接官方登录窗口调试接口失败"));
        },
        { once: true },
      );
    });
  }

  isClosed(): boolean {
    return this.closed;
  }

  onClose(cb: () => void): void {
    if (this.closed) {
      cb();
      return;
    }
    this.onCloseCallbacks.push(cb);
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 5_000): Promise<Record<string, unknown>> {
    if (this.closed) {
      return Promise.reject(new Error("CDP 连接已关闭"));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} 超时`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  close(): void {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function clearProfileCookiesOnDisk(profileDir: string): boolean {
  const defaultDir = path.join(profileDir, "Default");
  if (!existsSync(defaultDir)) return true;
  const targets = [
    path.join(defaultDir, "Cookies"),
    path.join(defaultDir, "Cookies-journal"),
    path.join(defaultDir, "Network", "Cookies"),
    path.join(defaultDir, "Network", "Cookies-journal"),
    path.join(defaultDir, "Session Storage"),
    path.join(defaultDir, "Local Storage"),
  ];
  let allOk = true;
  for (const target of targets) {
    if (!existsSync(target)) continue;
    try {
      rmSync(target, { recursive: true, force: true });
    } catch {
      allOk = false;
    }
  }
  return allOk;
}

async function waitForCdpWsUrl(
  port: number,
  isAborted: () => boolean,
  timeoutMs = 10_000,
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !isAborted()) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
        cache: "no-store",
        signal: AbortSignal.timeout(1_200),
      });
      if (res.ok) {
        const data = (await res.json()) as { webSocketDebuggerUrl?: string };
        if (data?.webSocketDebuggerUrl) {
          return data.webSocketDebuggerUrl;
        }
      }
    } catch {
      // keep waiting for Chromium to bind debug port
    }
    await sleep(180);
  }
  return null;
}

async function fetchCdpCookies(cdp: MinimalCdpClient, port: number): Promise<NetEaseCookieRecord[]> {
  try {
    const res = await cdp.send("Storage.getCookies", {}, 4_000);
    if (Array.isArray(res.cookies)) {
      return res.cookies as NetEaseCookieRecord[];
    }
  } catch {
    // fallback to page-level Network.getAllCookies below
  }

  try {
    const listRes = await fetch(`http://127.0.0.1:${port}/json/list`, {
      cache: "no-store",
      signal: AbortSignal.timeout(1_500),
    });
    if (listRes.ok) {
      const targets = (await listRes.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
      const pageTarget = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (pageTarget?.webSocketDebuggerUrl) {
        const pageCdp = await MinimalCdpClient.connect(pageTarget.webSocketDebuggerUrl, 3_000);
        try {
          const res = await pageCdp.send("Network.getAllCookies", {}, 4_000);
          if (Array.isArray(res.cookies)) {
            return res.cookies as NetEaseCookieRecord[];
          }
        } finally {
          pageCdp.close();
        }
      }
    }
  } catch {
    // ignore fallback errors
  }
  return [];
}

async function hasOpenPageTarget(cdp: MinimalCdpClient): Promise<boolean> {
  try {
    const res = await cdp.send("Target.getTargets", {}, 2_500);
    const infos = Array.isArray(res.targetInfos)
      ? (res.targetInfos as Array<{ type?: string }>)
      : [];
    return infos.some((info) => info.type === "page");
  } catch {
    return false;
  }
}

export async function runChromiumOfficialLoginHelper(options: {
  browserPath: string;
  mode: "login" | "read";
  fresh?: boolean;
  signal?: AbortSignal;
  profileDir?: string;
  verifySession?: (ntesSess: string) => Promise<boolean>;
}): Promise<OfficialLoginRunResult> {
  const profileDir = options.profileDir || getOfficialBrowserProfileDir();
  const verifyFn = options.verifySession || verifySessionWithNetEase;

  if (options.mode === "read" && !existsSync(profileDir)) {
    return {
      ok: false,
      empty: true,
      error: "本地官方登录窗口暂无已保存的会话",
    };
  }

  if (options.mode === "login") {
    cancelActiveOfficialLoginWindow();
    await sleep(150);
  }

  mkdirSync(profileDir, { recursive: true });

  let clearedOnDisk = true;
  if (options.mode === "login" && options.fresh) {
    clearedOnDisk = clearProfileCookiesOnDisk(profileDir);
  }

  let debugPort: number;
  try {
    debugPort = await allocateLoopbackPort();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "无法分配本地端口",
    };
  }

  const commonArgs = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${debugPort}`,
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-default-apps",
    "--disable-extensions",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-features=msEdgeAccountConsistency,msEdgeFirstRunExperience,msEdgeWelcomeExperience",
    "--no-service-autorun",
  ];

  const args =
    options.mode === "read"
      ? [...commonArgs, "--headless=new", "--disable-gpu", "about:blank"]
      : [...commonArgs, `--app=${OFFICIAL_LOGIN_URL}`, "--window-size=1080,760"];

  const child = spawn(options.browserPath, args, {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: options.mode === "read",
    env: { ...process.env },
  });

  let exited = false;
  let aborted = false;
  let cdp: MinimalCdpClient | null = null;
  let stderr = "";

  child.stderr?.on("data", (chunk: Buffer | string) => {
    if (stderr.length < 4096) stderr += String(chunk);
  });

  const childClosePromise = new Promise<void>((resolve) => {
    child.once("close", () => {
      exited = true;
      resolve();
    });
    child.once("error", () => {
      exited = true;
      resolve();
    });
  });

  const closeBrowserCleanly = async () => {
    if (cdp && !cdp.isClosed()) {
      try {
        await cdp.send("Browser.close", {}, 1_500);
      } catch {
        // ignore
      }
      cdp.close();
    }
    if (!exited) {
      await Promise.race([childClosePromise, sleep(900)]);
    }
    if (!exited) {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
      await Promise.race([childClosePromise, sleep(500)]);
    }
    if (!exited) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
  };

  const triggerCancel = () => {
    aborted = true;
    void closeBrowserCleanly();
  };

  if (options.mode === "login") {
    activeCancelFn = triggerCancel;
  }

  const onSignalAbort = () => {
    triggerCancel();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      triggerCancel();
    } else {
      options.signal.addEventListener("abort", onSignalAbort, { once: true });
    }
  }

  try {
    const wsUrl = await waitForCdpWsUrl(
      debugPort,
      () => aborted || exited,
      options.mode === "read" ? 8_000 : 12_000,
    );

    if (aborted) {
      return { ok: false, cancelled: true, error: "已取消官方窗口登录" };
    }
    if (!wsUrl) {
      if (exited && options.mode === "login") {
        return { ok: false, cancelled: true, error: "已关闭网易官方登录窗口" };
      }
      const errLine = stderr.trim().split(/\r?\n/).slice(-1)[0] || "";
      return {
        ok: false,
        empty: options.mode === "read",
        error:
          errLine ||
          (options.mode === "read"
            ? "读取本机官方会话超时"
            : "无法连接官方独立登录窗口，请确认 Edge / Chrome 未被安全软件拦截"),
      };
    }

    cdp = await MinimalCdpClient.connect(wsUrl, 5_000);

    if (options.mode === "read") {
      const cookies = await fetchCdpCookies(cdp, debugPort);
      const extracted = extractNetEaseCookies(cookies);
      if (!extracted.ntesSess) {
        return { ok: false, empty: true, error: "本地官方登录窗口暂无已保存的会话" };
      }
      const valid = await verifyFn(extracted.ntesSess);
      if (!valid) {
        return { ok: false, empty: true, error: "已保存的官方登录态已过期" };
      }
      return {
        ok: true,
        ntesSess: extracted.ntesSess,
        cookieHeader: extracted.cookieHeader,
        source: "cached_webview",
      };
    }

    // If disk cookie clearing failed due to a transient Windows lock, clear via CDP immediately.
    if (options.fresh && !clearedOnDisk) {
      try {
        await cdp.send("Storage.clearCookies", {}, 3_000);
      } catch {
        // ignore
      }
    }

    const deadline = Date.now() + 300_000;
    let lastInvalidSess = "";
    let lastInvalidAt = 0;
    let emptyTargetStreak = 0;

    while (Date.now() < deadline && !aborted && !exited && !cdp.isClosed()) {
      const cookies = await fetchCdpCookies(cdp, debugPort);
      const extracted = extractNetEaseCookies(cookies);
      if (extracted.ntesSess) {
        const shouldVerify =
          extracted.ntesSess !== lastInvalidSess || Date.now() - lastInvalidAt > 4_000;
        if (shouldVerify) {
          const valid = await verifyFn(extracted.ntesSess);
          if (valid) {
            return {
              ok: true,
              ntesSess: extracted.ntesSess,
              cookieHeader: extracted.cookieHeader,
              source: "webview",
            };
          }
          lastInvalidSess = extracted.ntesSess;
          lastInvalidAt = Date.now();
        }
      }

      const hasPage = await hasOpenPageTarget(cdp);
      if (!hasPage) {
        emptyTargetStreak += 1;
        if (emptyTargetStreak >= 2) {
          return { ok: false, cancelled: true, error: "已关闭网易官方登录窗口" };
        }
      } else {
        emptyTargetStreak = 0;
      }

      await sleep(900);
    }

    if (aborted) {
      return { ok: false, cancelled: true, error: "已取消官方窗口登录" };
    }
    if (exited || cdp.isClosed()) {
      return { ok: false, cancelled: true, error: "已关闭网易官方登录窗口" };
    }
    return {
      ok: false,
      cancelled: true,
      error: "官方登录窗口等待超时，请重新点击打开",
    };
  } catch (err) {
    if (aborted) {
      return { ok: false, cancelled: true, error: "已取消官方窗口登录" };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : "官方登录窗口运行异常",
    };
  } finally {
    if (options.signal) {
      options.signal.removeEventListener("abort", onSignalAbort);
    }
    if (activeCancelFn === triggerCancel) {
      activeCancelFn = null;
    }
    await closeBrowserCleanly();
  }
}

async function runMacSwiftOfficialLoginHelper(options: {
  mode: "login" | "read";
  fresh?: boolean;
  signal?: AbortSignal;
  cwd?: string;
}): Promise<OfficialLoginRunResult> {
  const binaryPath = await ensureMacHelperBinary(options.cwd);
  const args = ["--mode", options.mode, "--url", OFFICIAL_LOGIN_URL];
  if (options.mode === "login" && options.fresh) {
    args.push("--fresh");
  }

  if (options.mode === "login") {
    cancelActiveOfficialLoginWindow();
  }

  return new Promise<OfficialLoginRunResult>((resolve) => {
    const child: ChildProcess = spawn(binaryPath, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env },
    });

    const killChild = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
    };

    if (options.mode === "login") {
      activeCancelFn = killChild;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;

    const finish = (result: OfficialLoginRunResult) => {
      if (settled) return;
      settled = true;
      if (activeCancelFn === killChild) {
        activeCancelFn = null;
      }
      if (options.signal) {
        options.signal.removeEventListener("abort", onAbort);
      }
      clearTimeout(timer);
      resolve(result);
    };

    const onAbort = () => {
      killChild();
      finish({ ok: false, cancelled: true, error: "已取消官方窗口登录" });
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener("abort", onAbort, { once: true });
    }

    const timeoutMs = options.mode === "read" ? 12_000 : 310_000;
    const timer = setTimeout(() => {
      killChild();
      finish({
        ok: false,
        cancelled: true,
        error:
          options.mode === "read"
            ? "读取本机官方会话超时"
            : "官方登录窗口等待超时，请重新点击打开",
      });
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });

    child.on("error", (err) => {
      finish({
        ok: false,
        error: `无法启动官方登录窗口：${err.message}`,
      });
    });

    child.on("close", (code, signal) => {
      if (settled) return;
      const parsed = parseOfficialLoginHelperOutput(stdout);
      if (parsed.ok || parsed.cancelled || parsed.empty) {
        finish(parsed);
        return;
      }
      if (signal === "SIGTERM" || signal === "SIGINT") {
        finish({ ok: false, cancelled: true, error: "已取消官方窗口登录" });
        return;
      }
      const errDetail = stderr.trim().split(/\r?\n/).slice(-1)[0] || "";
      finish({
        ok: false,
        error: parsed.error || errDetail || `官方登录窗口异常退出（code ${code ?? -1}）`,
      });
    });
  });
}

export async function runOfficialLoginHelper(options: {
  mode: "login" | "read";
  fresh?: boolean;
  signal?: AbortSignal;
  cwd?: string;
}): Promise<OfficialLoginRunResult> {
  const capability = getOfficialLoginCapability(options.cwd);
  if (!capability.supported) {
    return {
      ok: false,
      error: capability.reason || "当前环境暂不支持本机官方登录窗口",
    };
  }

  if (capability.engine === "macos-webview") {
    return runMacSwiftOfficialLoginHelper(options);
  }

  if (capability.engine === "chromium-cdp" && capability.browserPath) {
    return runChromiumOfficialLoginHelper({
      browserPath: capability.browserPath,
      mode: options.mode,
      fresh: options.fresh,
      signal: options.signal,
    });
  }

  return {
    ok: false,
    error: "未找到可用的官方登录窗口引擎",
  };
}
