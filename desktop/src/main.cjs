"use strict";

const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  session,
  shell,
} = require("electron");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const zlib = require("node:zlib");

const isMac = process.platform === "darwin";
const isWin = process.platform === "win32";
const PREFERRED_PORT_START = 39127;
const PREFERRED_PORT_END = 39145;
const OFFICIAL_LOGIN_URL = "https://mcdev.webapp.163.com/#/login/";
const OFFICIAL_USER_ME_URL = "https://mc-launcher.webapp.163.com/users/me";
const OFFICIAL_PARTITION = "persist:mcdev-official";
const DESKTOP_CHROME_UA = isMac
  ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
  : "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

// Windows VM / Parallels / VMware compatibility switches MUST run before app.whenReady()
if (isWin) {
  // Prevent Chromium GPU sandbox crashes in Parallels / VMware / Hyper-V / VirtualBox VMs
  app.commandLine.appendSwitch("disable-gpu-sandbox");
  // Parallels / VMware shared folders (\\Mac\Home\...) crash Chromium sandbox unless --no-sandbox is set
  if (process.execPath.startsWith("\\\\") || process.cwd().startsWith("\\\\")) {
    app.commandLine.appendSwitch("no-sandbox");
  }
  // If a prior launch experienced GPU crashes inside a VM, automatically fall back to software rendering
  try {
    const gpuFlagPath = path.join(app.getPath("userData"), ".disable-gpu");
    if (fs.existsSync(gpuFlagPath)) {
      app.disableHardwareAcceleration();
    }
  } catch {}
}

let mainWindow = null;
let embeddedServer = null;
let serverPort = PREFERRED_PORT_START;
let userWorkspace = "";
let activeLoginWin = null;
let activeLoginResolve = null;
let cachedGeoResult = null;
let cachedGeoAt = 0;
let gpuCrashCount = 0;

function writeStartupLog(level, message) {
  try {
    const logDir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    fs.appendFileSync(path.join(logDir, "desktop-startup.log"), line, "utf8");
  } catch {}
}

process.on("uncaughtException", (err) => {
  const msg = err instanceof Error ? err.stack || err.message : String(err);
  writeStartupLog("FATAL", msg);
  try {
    dialog.showErrorBox("Luoyue MCDevManager 启动异常", msg);
  } catch {}
});

process.on("unhandledRejection", (reason) => {
  const msg = reason instanceof Error ? reason.stack || reason.message : String(reason);
  writeStartupLog("REJECT", msg);
});

// Single-instance lock (focus existing window on second launch)
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.setName("Luoyue MCDevManager");

function getResourcesRoot() {
  if (app.isPackaged) {
    return process.resourcesPath;
  }
  return path.resolve(__dirname, "..");
}

function getServerDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "server");
  }
  return process.env.LUOYUE_WEB_DIR || path.resolve(__dirname, "../../web");
}

function getBundledRuntimeDir() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "runtime");
  }
  return path.join(getServerDir(), ".runtime");
}

function getAppIconPath() {
  const candidates = isWin
    ? [
        path.join(getResourcesRoot(), "assets", "app.ico"),
        path.join(__dirname, "assets", "app.ico"),
      ]
    : [
        path.join(getResourcesRoot(), "assets", "icon-mac-1024.png"),
        path.join(__dirname, "assets", "icon-mac-1024.png"),
      ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

/**
 * Prepare a clean writable workspace in userData without copying 110+ MB of binaries
 * or creating brittle Windows directory junctions! Point bundled tools directly via env vars
 * while keeping .runtime/ writable for one-click JRE/7-Zip/Chunker downloads.
 */
function ensureWritableWorkspace() {
  const baseDir = path.join(app.getPath("userData"), "workspace");
  const runtimeDir = path.join(baseDir, ".runtime");
  fs.mkdirSync(runtimeDir, { recursive: true });
  fs.mkdirSync(path.join(baseDir, "logs"), { recursive: true });
  fs.mkdirSync(path.join(baseDir, "outputs"), { recursive: true });
  fs.mkdirSync(path.join(baseDir, "tmp"), { recursive: true });

  // Auto-clean any broken legacy junctions left by older versions
  for (const sub of ["7zip", "ffmpeg"]) {
    const legacyPath = path.join(runtimeDir, sub);
    try {
      const st = fs.lstatSync(legacyPath);
      if (st.isSymbolicLink()) {
        if (isWin) {
          try {
            fs.rmdirSync(legacyPath);
          } catch {
            fs.unlinkSync(legacyPath);
          }
        } else {
          fs.unlinkSync(legacyPath);
        }
      }
    } catch {}
  }

  const bundledRuntime = getBundledRuntimeDir();

  // Wire bundled 7-Zip, FFmpeg, and Chunker JAR directly via env vars (zero startup copy lag!)
  const sevenZipBin = path.join(bundledRuntime, "7zip", isWin ? "7za.exe" : "7zz");
  if (fs.existsSync(sevenZipBin)) {
    if (!isWin) {
      try {
        fs.chmodSync(sevenZipBin, 0o755);
      } catch {}
    }
    if (!process.env.LUOYUE_7Z) process.env.LUOYUE_7Z = sevenZipBin;
  }

  const ffmpegBin = path.join(bundledRuntime, "ffmpeg", isWin ? "ffmpeg.exe" : "ffmpeg");
  if (fs.existsSync(ffmpegBin)) {
    if (!isWin) {
      try {
        fs.chmodSync(ffmpegBin, 0o755);
      } catch {}
    }
    if (!process.env.LUOYUE_FFMPEG) process.env.LUOYUE_FFMPEG = ffmpegBin;
  }

  const bundledChunkerDir = path.join(bundledRuntime, "chunker");
  if (fs.existsSync(bundledChunkerDir) && !process.env.CHUNKER_JAR) {
    try {
      const jarFile = fs.readdirSync(bundledChunkerDir).find((f) => f.endsWith(".jar"));
      if (jarFile) {
        process.env.CHUNKER_JAR = path.join(bundledChunkerDir, jarFile);
      }
    } catch {}
  }

  // Point process.cwd() to writable workspace so Chunker/SelfTest/Media/Cache write safely
  try {
    process.chdir(baseDir);
  } catch (err) {
    writeStartupLog("WARN", `process.chdir(${baseDir}) failed: ${err?.message || err}`);
  }

  return baseDir;
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, "127.0.0.1");
  });
}

async function findDesktopPort() {
  for (let p = PREFERRED_PORT_START; p <= PREFERRED_PORT_END; p++) {
    if (await isPortFree(p)) return p;
  }
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : PREFERRED_PORT_START;
      srv.close(() => resolve(port));
    });
  });
}

const MIME_TYPES = new Map([
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".otf", "font/otf"],
  [".ttf", "font/ttf"],
  [".woff", "font/woff"],
  [".woff2", "font/woff2"],
  [".txt", "text/plain; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
]);

/**
 * Run our production vinext/Next.js server DIRECTLY IN-PROCESS inside Electron's
 * Node.js main process. Zero second-EXE spawn, zero ELECTRON_RUN_AS_NODE Defender/VM
 * delays, instant <100ms startup, and zero orphan processes on quit!
 */
async function startInProcessServer() {
  userWorkspace = ensureWritableWorkspace();
  serverPort = await findDesktopPort();

  const serverDir = getServerDir();
  const clientDir = path.join(serverDir, "dist", "client");
  const serverEntry = path.join(serverDir, "dist", "server", "index.js");
  if (!fs.existsSync(serverEntry)) {
    throw new Error(`找不到内置服务端文件：${serverEntry}`);
  }

  process.env.NODE_ENV = "production";
  process.env.LUOYUE_DESKTOP_APP = "1";
  process.env.LUOYUE_DATA_DIR = app.getPath("userData");

  const startedAt = new Date().toISOString();
  const buildId = "luoyue-desktop-inprocess";
  const workerMod = await import(pathToFileURL(serverEntry).href);
  const worker = workerMod.default;
  if (!worker || typeof worker.fetch !== "function") {
    throw new Error("内置服务模块缺少 default.fetch 处理器");
  }

  let cachedInlineCss = null;
  const resolvedClientDir = path.resolve(clientDir);

  function normalizeAssetPath(urlPath) {
    let decoded;
    try {
      decoded = decodeURIComponent(urlPath);
    } catch {
      return null;
    }
    const trimmed = decoded === "/" ? "/index.html" : decoded;
    const relative = trimmed.replace(/^\/+/, "");
    const absolute = path.resolve(resolvedClientDir, relative);
    if (!absolute.startsWith(resolvedClientDir + path.sep) && absolute !== resolvedClientDir) {
      return null;
    }
    return absolute;
  }

  function getContentType(filePath) {
    return MIME_TYPES.get(path.extname(filePath).toLowerCase()) || "application/octet-stream";
  }

  function getAssetCacheControl(urlPath) {
    if (urlPath.startsWith("/assets/")) return "public, max-age=31536000, immutable";
    if (/\.(svg|png|jpe?g|webp|ico|woff2?|ttf|otf)$/i.test(urlPath)) return "public, max-age=86400";
    return "no-store, max-age=0";
  }

  function isCompressible(ct) {
    return /^(text\/|application\/javascript|application\/json|image\/svg\+xml)/i.test(ct);
  }

  function acceptsGzip(headers) {
    const enc = headers["accept-encoding"];
    return typeof enc === "string" && /\bgzip\b/i.test(enc);
  }

  async function sendStaticFile(filePath, urlPath, reqHeaders, res) {
    try {
      const info = await fsp.stat(filePath);
      if (!info.isFile()) return false;
      const contentType = getContentType(filePath);
      const cacheControl = getAssetCacheControl(urlPath);
      if (info.size > 1024 && isCompressible(contentType) && acceptsGzip(reqHeaders)) {
        res.writeHead(200, {
          "cache-control": cacheControl,
          "content-encoding": "gzip",
          "content-type": contentType,
          vary: "Accept-Encoding",
        });
        fs.createReadStream(filePath).pipe(zlib.createGzip()).pipe(res);
        return true;
      }
      res.writeHead(200, {
        "cache-control": cacheControl,
        "content-length": String(info.size),
        "content-type": contentType,
      });
      fs.createReadStream(filePath).pipe(res);
      return true;
    } catch {
      return false;
    }
  }

  async function staticAssetFetch(request) {
    const urlPath = new URL(request.url).pathname;
    const filePath = normalizeAssetPath(urlPath);
    if (!filePath) return new Response("Not found", { status: 404 });
    try {
      const file = await fsp.readFile(filePath);
      return new Response(file, {
        headers: {
          "cache-control": getAssetCacheControl(urlPath),
          "content-type": getContentType(filePath),
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }

  async function getInlineCss() {
    if (cachedInlineCss !== null) return cachedInlineCss;
    try {
      const assetsDir = path.join(clientDir, "assets");
      const cssFile = (await fsp.readdir(assetsDir)).find((f) => /^index-.*\.css$/.test(f));
      cachedInlineCss = cssFile ? await fsp.readFile(path.join(assetsDir, cssFile), "utf8") : "";
    } catch {
      cachedInlineCss = "";
    }
    return cachedInlineCss;
  }

  async function withInlineCssFallback(response) {
    const ct = response.headers.get("content-type") || "";
    if (!ct.includes("text/html") || !response.body) return response;
    const html = await response.text();
    if (html.includes("data-luoyue-inline-css") || /<link[^>]+rel=["']stylesheet["']/i.test(html)) {
      return new Response(html, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
    const css = await getInlineCss();
    if (!css) {
      return new Response(html, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    }
    const inlined = html.replace("</head>", `<style data-luoyue-inline-css>${css}</style></head>`);
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.set("content-type", "text/html; charset=utf-8");
    return new Response(inlined, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  function copyReqHeaders(headers) {
    const out = {};
    for (const [k, v] of Object.entries(headers)) {
      if (Array.isArray(v)) out[k] = v.join(", ");
      else if (typeof v === "string") out[k] = v;
    }
    return out;
  }

  function writeWorkerHeaders(nodeRes, status, responseHeaders, extraHeaders = {}) {
    const out = {};
    const setCookies =
      typeof responseHeaders.getSetCookie === "function" ? responseHeaders.getSetCookie() : [];
    for (const [k, v] of responseHeaders.entries()) {
      if (k.toLowerCase() === "set-cookie") continue;
      out[k] = v;
    }
    Object.assign(out, extraHeaders);
    if (setCookies.length > 0) {
      out["set-cookie"] = setCookies;
    } else {
      const single = responseHeaders.get("set-cookie");
      if (single) out["set-cookie"] = single;
    }
    nodeRes.writeHead(status, out);
  }

  const server = http.createServer(async (nodeReq, nodeRes) => {
    try {
      const url = new URL(nodeReq.url || "/", `http://${nodeReq.headers.host || `127.0.0.1:${serverPort}`}`);
      if (url.pathname === "/__luoyue_health") {
        nodeRes.writeHead(200, {
          "cache-control": "no-store, max-age=0",
          "content-type": "application/json; charset=utf-8",
        });
        nodeRes.end(
          JSON.stringify({
            ok: true,
            buildId,
            pid: process.pid,
            root: serverDir,
            workspace: userWorkspace,
            startedAt,
          }),
        );
        return;
      }

      const assetPath = normalizeAssetPath(url.pathname);
      if (assetPath && (await sendStaticFile(assetPath, url.pathname, nodeReq.headers, nodeRes))) {
        return;
      }

      let body;
      if (!["GET", "HEAD"].includes(nodeReq.method || "GET")) {
        const chunks = [];
        for await (const c of nodeReq) chunks.push(c);
        if (chunks.length) body = Buffer.concat(chunks);
      }

      const request = new Request(url, {
        method: nodeReq.method,
        headers: copyReqHeaders(nodeReq.headers),
        body,
        duplex: body ? "half" : undefined,
      });

      const workerResponse = await worker.fetch(
        request,
        { ASSETS: { fetch: staticAssetFetch } },
        { waitUntil() {}, passThroughOnException() {} },
      );
      const response = await withInlineCssFallback(workerResponse);
      response.headers.set("cache-control", "no-store, max-age=0");

      if (nodeReq.method === "HEAD" || !response.body) {
        writeWorkerHeaders(nodeRes, response.status, response.headers);
        nodeRes.end();
        return;
      }

      const rawBuffer = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get("content-type") || "";
      if (
        rawBuffer.length > 1024 &&
        !response.headers.get("content-encoding") &&
        isCompressible(contentType) &&
        acceptsGzip(nodeReq.headers)
      ) {
        const zipped = zlib.gzipSync(rawBuffer);
        writeWorkerHeaders(nodeRes, response.status, response.headers, {
          "content-encoding": "gzip",
          "content-length": String(zipped.length),
          vary: "Accept-Encoding",
        });
        nodeRes.end(zipped);
        return;
      }

      writeWorkerHeaders(nodeRes, response.status, response.headers, {
        "content-length": String(rawBuffer.length),
      });
      nodeRes.end(rawBuffer);
    } catch (err) {
      writeStartupLog("HTTP_ERR", err instanceof Error ? err.stack || err.message : String(err));
      try {
        nodeRes.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        nodeRes.end(err instanceof Error ? err.message : String(err));
      } catch {}
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(serverPort, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  embeddedServer = server;
  writeStartupLog("INFO", `In-process server listening on http://127.0.0.1:${serverPort} (cwd=${userWorkspace})`);
  return serverPort;
}

function stopEmbeddedServer() {
  if (!embeddedServer) return;
  const srv = embeddedServer;
  embeddedServer = null;
  try {
    srv.close();
  } catch {}
}

function loadWindowState() {
  const statePath = path.join(app.getPath("userData"), "window-state.json");
  const fallback = { width: 1360, height: 860, maximized: false };
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const width = Math.max(900, Math.min(2800, Number(raw.width) || fallback.width));
    const height = Math.max(640, Math.min(1800, Number(raw.height) || fallback.height));
    const state = { width, height, maximized: Boolean(raw.maximized) };
    if (typeof raw.x === "number" && typeof raw.y === "number") {
      const visible = screen.getAllDisplays().some((d) => {
        const b = d.workArea;
        return raw.x >= b.x - 80 && raw.x < b.x + b.width - 80 && raw.y >= b.y - 40 && raw.y < b.y + b.height - 80;
      });
      if (visible) {
        state.x = raw.x;
        state.y = raw.y;
      }
    }
    return state;
  } catch {
    return fallback;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  const statePath = path.join(app.getPath("userData"), "window-state.json");
  try {
    const maximized = win.isMaximized();
    const bounds = maximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      statePath,
      JSON.stringify({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, maximized }),
      "utf8",
    );
  } catch {}
}

function fetchJsonHttps(targetUrl, headers = {}, timeoutMs = 5500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      const req = https.get(
        targetUrl,
        {
          timeout: timeoutMs,
          headers: {
            "User-Agent": DESKTOP_CHROME_UA,
            Accept: "application/json, text/plain, */*",
            "Accept-Encoding": "identity",
            ...headers,
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            try {
              const text = Buffer.concat(chunks).toString("utf8");
              done({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(text) });
            } catch {
              done({ ok: false, status: res.statusCode || 0, data: null });
            }
          });
        },
      );
      req.on("error", () => done({ ok: false, status: 0, data: null }));
      req.on("timeout", () => {
        req.destroy();
        done({ ok: false, status: 0, data: null });
      });
    } catch {
      done({ ok: false, status: 0, data: null });
    }
  });
}

async function verifyNtesSessToken(ntesSess) {
  const token = String(ntesSess || "").trim().replace(/^NTES_SESS=/i, "");
  if (!token || token.length < 16) return { ok: false, error: "Cookie 格式无效" };
  const res = await fetchJsonHttps(
    OFFICIAL_USER_ME_URL,
    {
      Cookie: `NTES_SESS=${token}`,
      Referer: "https://mcdev.webapp.163.com/",
      Origin: "https://mcdev.webapp.163.com",
    },
    8000,
  );
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return { ok: false, error: "网易开发者会话校验未通过" };
  }
  const body = res.data;
  const statusStr = String(body.status ?? "").trim().toLowerCase();
  if (statusStr === "no_login" || statusStr === "401") {
    return { ok: false, error: "登录会话未生效或已过期" };
  }
  const user = body?.data ?? body;
  const okStatus = statusStr === "ok" || statusStr === "200" || statusStr === "201" || body.code === 0;
  const hasUser = Boolean(user && typeof user === "object" && Object.keys(user).length > 0);
  if (!okStatus || !hasUser) {
    return { ok: false, error: body?.message || "未检测到有效的网易开发者账号权限" };
  }
  return { ok: true, user };
}

async function readOfficialSessionToken() {
  const ses = session.fromPartition(OFFICIAL_PARTITION);
  const cookies = await ses.cookies.get({ name: "NTES_SESS" });
  let best = "";
  for (const c of cookies) {
    const dom = String(c.domain || "").toLowerCase();
    if (!dom.includes("163.com")) continue;
    const val = String(c.value || "").trim();
    if (val.length > best.length) best = val;
  }
  return best;
}

function cancelOfficialLoginWindow() {
  if (!activeLoginWin || activeLoginWin.isDestroyed()) {
    activeLoginWin = null;
    if (activeLoginResolve) {
      const r = activeLoginResolve;
      activeLoginResolve = null;
      r({ ok: false, cancelled: true, error: "已取消官方登录" });
      return true;
    }
    return false;
  }
  const win = activeLoginWin;
  activeLoginWin = null;
  if (activeLoginResolve) {
    const r = activeLoginResolve;
    activeLoginResolve = null;
    r({ ok: false, cancelled: true, error: "已取消官方登录" });
  }
  try {
    win.close();
  } catch {}
  return true;
}

async function openOfficialLoginWindow(fresh) {
  cancelOfficialLoginWindow();

  const ses = session.fromPartition(OFFICIAL_PARTITION);
  if (fresh) {
    try {
      await ses.clearStorageData({ storages: ["cookies", "localstorage", "sessionstorage"] });
    } catch {}
  }

  return new Promise((resolve) => {
    let settled = false;
    let verifying = false;
    let pollTimer = null;

    const onCookieChanged = (_event, cookie, _cause, removed) => {
      if (!removed && cookie && cookie.name === "NTES_SESS") {
        void checkSession();
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (pollTimer) clearInterval(pollTimer);
      try {
        ses.cookies.removeListener("changed", onCookieChanged);
      } catch {}
      activeLoginResolve = null;
      const win = activeLoginWin;
      activeLoginWin = null;
      if (win && !win.isDestroyed()) {
        try {
          win.close();
        } catch {}
      }
      if (result.ok && mainWindow && !mainWindow.isDestroyed()) {
        try {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        } catch {}
      }
      resolve(result);
    };

    ses.cookies.on("changed", onCookieChanged);
    activeLoginResolve = finish;

    const iconPath = getAppIconPath();
    const loginWin = new BrowserWindow({
      width: 980,
      height: 720,
      minWidth: 720,
      minHeight: 560,
      title: "Luoyue MCDevManager — 网易官方登录",
      parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
      modal: false,
      autoHideMenuBar: true,
      icon: iconPath,
      backgroundColor: "#ffffff",
      webPreferences: {
        partition: OFFICIAL_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: !isWin,
      },
    });
    activeLoginWin = loginWin;
    loginWin.webContents.setUserAgent(DESKTOP_CHROME_UA);

    const checkSession = async () => {
      if (settled || verifying) return;
      const token = await readOfficialSessionToken();
      if (!token || token.length < 20) return;
      verifying = true;
      try {
        const verified = await verifyNtesSessToken(token);
        if (verified.ok) {
          finish({ ok: true, ntesSess: token, source: "webview" });
        }
      } finally {
        verifying = false;
      }
    };

    loginWin.webContents.on("did-navigate", () => void checkSession());
    loginWin.webContents.on("did-navigate-in-page", () => void checkSession());
    loginWin.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        loginWin.loadURL(url);
      }
      return { action: "deny" };
    });

    loginWin.on("closed", () => {
      finish({ ok: false, cancelled: true, error: "已关闭官方登录窗口" });
    });

    pollTimer = setInterval(() => void checkSession(), 700);
    loginWin.loadURL(OFFICIAL_LOGIN_URL);
  });
}

function tryWindowsNativeGeo() {
  return new Promise((resolve) => {
    if (!isWin) return resolve(null);
    const ps = [
      "Add-Type -AssemblyName System.Device",
      "$w = New-Object System.Device.Location.GeoCoordinateWatcher",
      "$w.TryStart($false, [TimeSpan]::FromMilliseconds(3000)) | Out-Null",
      "$c = $w.Position.Location",
      "if ($c -and -not $c.IsUnknown) { Write-Output \"$($c.Latitude),$($c.Longitude),$($c.HorizontalAccuracy)\" }",
      "$w.Stop()",
    ].join("; ");
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps],
      { timeout: 4200, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        const parts = stdout.trim().split(",");
        if (parts.length < 2) return resolve(null);
        const lat = Number(parts[0]);
        const lon = Number(parts[1]);
        const accuracy = Number(parts[2]) || 500;
        if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
          return resolve({ ok: true, lat, lon, accuracy, province: "", city: "" });
        }
        resolve(null);
      },
    );
  });
}

async function resolveDesktopLocation() {
  if (cachedGeoResult && Date.now() - cachedGeoAt < 15 * 60 * 1000) {
    return cachedGeoResult;
  }

  if (isWin) {
    const winLoc = await tryWindowsNativeGeo();
    if (winLoc) {
      cachedGeoResult = winLoc;
      cachedGeoAt = Date.now();
      return winLoc;
    }
  }

  const endpoints = [
    { url: "https://ipwho.is/?lang=zh-CN", lat: "latitude", lon: "longitude", region: "region", city: "city" },
    { url: "https://get.geojs.io/v1/ip/geo.json", lat: "latitude", lon: "longitude", region: "region", city: "city" },
    { url: "https://api.ip.sb/geoip", lat: "latitude", lon: "longitude", region: "region", city: "city" },
  ];

  for (const ep of endpoints) {
    const res = await fetchJsonHttps(ep.url, {}, 5000);
    if (!res.ok || !res.data) continue;
    if (res.data.success === false) continue;
    const lat = Number(res.data[ep.lat]);
    const lon = Number(res.data[ep.lon]);
    if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
      const geo = {
        ok: true,
        lat,
        lon,
        accuracy: 3000,
        province: String(res.data[ep.region] || "").trim(),
        city: String(res.data[ep.city] || "").trim(),
      };
      cachedGeoResult = geo;
      cachedGeoAt = Date.now();
      return geo;
    }
  }

  return { ok: false, code: 2, error: "暂无法获取当前位置" };
}

function buildAppMenu() {
  if (!isMac) {
    Menu.setApplicationMenu(null);
    return;
  }
  const template = [
    {
      label: "Luoyue MCDevManager",
      submenu: [
        { role: "about", label: "关于 Luoyue MCDevManager" },
        { type: "separator" },
        {
          label: "打开应用数据目录",
          click: () => {
            if (userWorkspace) shell.openPath(userWorkspace);
          },
        },
        { type: "separator" },
        { role: "services", label: "服务" },
        { type: "separator" },
        { role: "hide", label: "隐藏 Luoyue MCDevManager" },
        { role: "hideOthers", label: "隐藏其他" },
        { role: "unhide", label: "全部显示" },
        { type: "separator" },
        { role: "quit", label: "退出 Luoyue MCDevManager" },
      ],
    },
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "拷贝" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
    {
      label: "视图",
      submenu: [
        { role: "reload", label: "刷新页面" },
        { role: "forceReload", label: "强制刷新" },
        { type: "separator" },
        { role: "resetZoom", label: "实际大小" },
        { role: "zoomIn", label: "放大" },
        { role: "zoomOut", label: "缩小" },
        { type: "separator" },
        { role: "togglefullscreen", label: "进入全屏" },
        { type: "separator" },
        { role: "toggleDevTools", label: "开发者工具" },
      ],
    },
    {
      label: "窗口",
      submenu: [
        { role: "minimize", label: "最小化" },
        { role: "zoom", label: "缩放" },
        { type: "separator" },
        { role: "front", label: "前置全部窗口" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function buildSplashDataUrl(isDark) {
  const bg = isDark ? "#0c0c0e" : "#f5f5f7";
  const fg = isDark ? "#f5f5f7" : "#1d1d1f";
  const sub = isDark ? "#8e8e93" : "#6e6e73";
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;height:100vh;display:grid;place-items:center;background:${bg};color:${fg};font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei UI",sans-serif;-webkit-app-region:drag}
    .box{text-align:center}.t{font-size:20px;font-weight:700;letter-spacing:-.02em}.s{margin-top:8px;font-size:13px;color:${sub}}
  </style></head><body><div class="box"><div class="t">Luoyue MCDevManager</div><div class="s">正在启动本地工作台…</div></div></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function createMainWindow() {
  const state = loadWindowState();
  const iconPath = getAppIconPath();
  const isDarkInit = nativeTheme.shouldUseDarkColors;

  const winOpts = {
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 900,
    minHeight: 640,
    title: "Luoyue MCDevManager",
    icon: iconPath,
    show: true,
    backgroundColor: isDarkInit ? "#0c0c0e" : "#f5f5f7",
    autoHideMenuBar: !isMac,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: false,
      sandbox: false,
      spellcheck: false,
      webSecurity: true,
    },
  };

  if (isMac) {
    winOpts.titleBarStyle = "hiddenInset";
    winOpts.trafficLightPosition = { x: 16, y: 19 };
  }

  mainWindow = new BrowserWindow(winOpts);
  if (state.maximized) mainWindow.maximize();

  if (isMac && iconPath && app.dock) {
    try {
      app.dock.setIcon(nativeImage.createFromPath(iconPath));
    } catch {}
  }

  let chromeCss = "";
  try {
    chromeCss = fs.readFileSync(path.join(__dirname, "desktop-chrome.css"), "utf8");
  } catch {}

  mainWindow.webContents.on("did-finish-load", () => {
    if (chromeCss) {
      mainWindow.webContents.insertCSS(chromeCss).catch(() => {});
    }
    const autoShot = process.env.MCDEV_AUTO_CAPTURE_PATH;
    if (autoShot && mainWindow && mainWindow.webContents.getURL().startsWith(`http://127.0.0.1:${serverPort}`)) {
      setTimeout(async () => {
        try {
          if (mainWindow && !mainWindow.isDestroyed()) {
            const img = await mainWindow.webContents.capturePage();
            fs.writeFileSync(autoShot, img.toPNG());
          }
        } catch (err) {
          writeStartupLog("ERR", `auto capture failed: ${err?.message || err}`);
        } finally {
          app.quit();
        }
      }, 2200);
    }
  });

  mainWindow.webContents.on("did-fail-load", (_ev, errorCode, errorDescription, validatedURL) => {
    if (errorCode === -3) return; // ABORTED during navigation
    writeStartupLog("LOAD_FAIL", `${errorCode} ${errorDescription} url=${validatedURL}`);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(`http://127.0.0.1:${serverPort}`)) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (
      !url.startsWith(`http://127.0.0.1:${serverPort}`) &&
      !url.startsWith(`http://localhost:${serverPort}`) &&
      !url.startsWith("data:")
    ) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) {
        shell.openExternal(url);
      }
    }
  });

  mainWindow.webContents.session.on("will-download", (_event, item) => {
    const fileName = item.getFilename() || "mcdev-export";
    const defaultPath = path.join(app.getPath("downloads"), fileName);
    item.setSaveDialogOptions({
      title: "保存导出文件",
      defaultPath,
    });
  });

  let saveTimer = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWindowState(mainWindow), 300);
  };
  mainWindow.on("resize", scheduleSave);
  mainWindow.on("move", scheduleSave);
  mainWindow.on("maximize", scheduleSave);
  mainWindow.on("unmaximize", scheduleSave);

  mainWindow.on("close", () => saveWindowState(mainWindow));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.loadURL(buildSplashDataUrl(isDarkInit));
}

function setupIpcHandlers() {
  ipcMain.on("mcdev:set-theme", (_event, isDark) => {
    // Keep nativeTheme.themeSource = "system" so window.matchMedia("(prefers-color-scheme: dark)")
    // stays truthful and never triggers a feedback loop that resets unsaved Settings preview!
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(isDark ? "#0c0c0e" : "#f5f5f7");
    }
  });

  ipcMain.handle("mcdev:get-location", async () => {
    return resolveDesktopLocation();
  });

  ipcMain.handle("mcdev:verify-ntes-sess", async (_event, token) => {
    return verifyNtesSessToken(token);
  });

  ipcMain.handle("mcdev:official-login", async (_event, payload = {}) => {
    const action = String(payload.action || "login");
    if (action === "cancel") {
      return { ok: true, cancelled: cancelOfficialLoginWindow() };
    }
    if (action === "read") {
      const token = await readOfficialSessionToken();
      if (!token) {
        return { ok: false, empty: true, error: "暂未读取到缓存的官方平台登录会话" };
      }
      return { ok: true, ntesSess: token };
    }
    return openOfficialLoginWindow(payload.fresh !== false);
  });
}

// Auto-recover from GPU process crashes in Windows VMs
app.on("child-process-gone", (_event, details) => {
  writeStartupLog("CHILD_GONE", JSON.stringify(details));
  if (isWin && details?.type === "GPU") {
    gpuCrashCount += 1;
    if (gpuCrashCount >= 2) {
      try {
        const gpuFlagPath = path.join(app.getPath("userData"), ".disable-gpu");
        if (!fs.existsSync(gpuFlagPath)) {
          fs.writeFileSync(gpuFlagPath, "1", "utf8");
          app.relaunch();
          app.exit(0);
        }
      } catch {}
    }
  }
});

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  buildAppMenu();
  setupIpcHandlers();
  createMainWindow();

  try {
    await startInProcessServer();
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(`http://127.0.0.1:${serverPort}/`);
      mainWindow.focus();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    writeStartupLog("BOOT_FAIL", msg);
    dialog.showErrorBox(
      "Luoyue MCDevManager 启动失败",
      `${err instanceof Error ? err.message : String(err)}\n\n日志位置：${path.join(app.getPath("userData"), "logs", "desktop-startup.log")}`,
    );
    app.quit();
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
      if (embeddedServer && mainWindow) {
        mainWindow.loadURL(`http://127.0.0.1:${serverPort}/`);
      }
    }
  });
});

app.on("window-all-closed", () => {
  if (!isMac) {
    app.quit();
  }
});

app.on("before-quit", () => {
  cancelOfficialLoginWindow();
  stopEmbeddedServer();
});

app.on("will-quit", () => {
  stopEmbeddedServer();
});
