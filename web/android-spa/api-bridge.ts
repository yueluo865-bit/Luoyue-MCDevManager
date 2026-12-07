import {
  extractData,
  json,
  mcDevGet,
  normalizeNtesSess,
  SESSION_COOKIE,
  setSessionCookie,
} from "../app/api/mcdev/_lib";
import * as sessionMe from "../app/api/session/me/route";
import * as sessionCookie from "../app/api/session/cookie/route";
import * as sessionLogout from "../app/api/session/logout/route";
import * as sessionAccounts from "../app/api/session/accounts/route";
import {
  getSavedAccountById as getAndroidSavedAccountById,
  recordSavedAccountSafe as recordAndroidSavedAccountSafe,
  STORAGE_ACCOUNTS_FALLBACK_KEY,
} from "./saved-accounts-android";
import * as mcdevSync from "../app/api/mcdev/sync/route";
import * as mcdevRealtime from "../app/api/mcdev/realtime-income/route";
import * as mcdevPeriod from "../app/api/mcdev/period-profit/route";
import * as mcdevAnalysis from "../app/api/mcdev/module-analysis/route";
import * as mcdevLobbyGoods from "../app/api/mcdev/lobby-goods/route";
import * as mcdevMailbox from "../app/api/mcdev/mailbox/route";
import * as mcdevResourceDetail from "../app/api/mcdev/resource-detail/route";
import * as mcdevRelease from "../app/api/mcdev/release/route";
import * as mcdevSquareRank from "../app/api/mcdev/square-rank/route";
import * as mcdevWorkActivity from "../app/api/mcdev/work-activity/route";
import * as mcdevCommunityReply from "../app/api/mcdev/community-reply/route";
import * as mcdevAccount from "../app/api/mcdev/account/route";

type AndroidBridgeApi = {
  getSavedToken?: () => string;
  saveToken?: (token: string) => void;
  clearToken?: () => void;
  getSavedAccountsJson?: () => string;
  saveSavedAccountsJson?: (json: string) => void;
  getWebPrefsJson?: () => string;
  saveWebPrefsJson?: (json: string) => void;
  readOfficialCookie?: () => string;
  openOfficialLogin?: (fresh: boolean) => void;
  cancelOfficialLogin?: () => void;
  setSystemTheme?: (isDark: boolean) => void;
  requestLocation?: () => void;
  showToast?: (msg: string) => void;
  saveFileBase64?: (fileName: string, mimeType: string, base64Data: string) => boolean;
  shareText?: (title: string, text: string) => void;
};

declare global {
  interface Window {
    AndroidBridge?: AndroidBridgeApi;
    __onOfficialLoginResult?: (token: string) => void;
    __onOfficialLoginCancelled?: () => void;
    __onAndroidLocationResult?: (payloadJson: string) => void;
    __onAndroidLocationError?: (code: number, message: string) => void;
    __handleAndroidBack?: () => boolean;
  }
}

const STORAGE_FALLBACK_KEY = "mcdev_android_ntes_sess_v1";

const PERSISTED_PREF_KEYS = new Set<string>([
  "luoyue-color-theme",
  "luoyue-ui-style",
  "luoyue-apple-palette",
  "luoyue-income-display-ratio",
  "luoyue-include-lobby-stats",
  "luoyue_festival_decor_v1",
  "luoyue_christmas_decor_v1",
  "luoyue_community_replies_v1",
  "luoyue-platform-name",
]);

function isPersistedPrefKey(key: string): boolean {
  if (!key) return false;
  return PERSISTED_PREF_KEYS.has(key) || key.startsWith("luoyue-platform-name");
}

function getBridge(): AndroidBridgeApi | null {
  return typeof window !== "undefined" && window.AndroidBridge ? window.AndroidBridge : null;
}

/**
 * Mirror all user preferences (appearance style, palette, light/dark theme,
 * display ratio, include-lobby toggle, festival decor, custom workspace name,
 * and quick reply presets) into Android native SharedPreferences so settings
 * survive restarts, port fallback changes, APK upgrades, and WebView cache clears.
 */
function installAndroidPrefsPersistenceBridge() {
  const bridge = getBridge();
  if (!bridge?.getWebPrefsJson || !bridge?.saveWebPrefsJson || typeof window === "undefined") return;

  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }

  const storageProto = Object.getPrototypeOf(storage) as Storage | null;
  const origSetItem = (storageProto?.setItem || storage.setItem).bind(storage);
  const origRemoveItem = (storageProto?.removeItem || storage.removeItem).bind(storage);
  const origClear = (storageProto?.clear || storage.clear).bind(storage);

  const collectLocalPrefs = (): Record<string, string> => {
    const data: Record<string, string> = {};
    try {
      for (let i = 0; i < storage.length; i += 1) {
        const k = storage.key(i);
        if (!k || !isPersistedPrefKey(k)) continue;
        const v = storage.getItem(k);
        if (typeof v === "string") data[k] = v;
      }
    } catch {}
    return data;
  };

  const flushToNative = () => {
    try {
      const payload = JSON.stringify({
        _v: 1,
        updatedAt: Date.now(),
        data: collectLocalPrefs(),
      });
      bridge.saveWebPrefsJson?.(payload);
    } catch {
      // Non-fatal
    }
  };

  // Hydrate from native SharedPreferences (authoritative when snapshot exists)
  try {
    const raw = (bridge.getWebPrefsJson() || "").trim();
    if (raw) {
      const parsed = JSON.parse(raw) as { _v?: unknown; data?: unknown } | Record<string, unknown>;
      const isVersioned = Boolean(parsed && typeof parsed === "object" && "_v" in parsed && parsed.data && typeof parsed.data === "object");
      const dataObj = isVersioned
        ? ((parsed as { data: Record<string, unknown> }).data)
        : (parsed as Record<string, unknown>);
      if (dataObj && typeof dataObj === "object" && !Array.isArray(dataObj)) {
        const nativeKeys = new Set<string>();
        for (const [k, v] of Object.entries(dataObj)) {
          if (isPersistedPrefKey(k) && typeof v === "string") {
            nativeKeys.add(k);
            if (storage.getItem(k) !== v) {
              origSetItem(k, v);
            }
          }
        }
        // If user explicitly cleared a key (e.g. switched theme back to "system"), remove stale origin copy.
        if (isVersioned) {
          const stale: string[] = [];
          for (let i = 0; i < storage.length; i += 1) {
            const k = storage.key(i);
            if (k && isPersistedPrefKey(k) && !nativeKeys.has(k)) {
              stale.push(k);
            }
          }
          for (const k of stale) origRemoveItem(k);
        }
      }
    } else {
      // First launch after upgrading: migrate any existing localStorage preferences into SharedPreferences.
      const existing = collectLocalPrefs();
      if (Object.keys(existing).length > 0) {
        flushToNative();
      }
    }
  } catch {
    // Ignore malformed snapshot and overwrite on next preference save
  }

  // Intercept subsequent localStorage mutations on the active window.localStorage
  if (storageProto) {
    const rawProtoSet = storageProto.setItem;
    const rawProtoRemove = storageProto.removeItem;
    const rawProtoClear = storageProto.clear;

    try {
      storageProto.setItem = function patchedSetItem(this: Storage, key: string, value: string) {
        rawProtoSet.call(this, key, value);
        if (this === storage && isPersistedPrefKey(String(key))) {
          flushToNative();
        }
      };
      storageProto.removeItem = function patchedRemoveItem(this: Storage, key: string) {
        rawProtoRemove.call(this, key);
        if (this === storage && isPersistedPrefKey(String(key))) {
          flushToNative();
        }
      };
      storageProto.clear = function patchedClear(this: Storage) {
        rawProtoClear.call(this);
        if (this === storage) {
          flushToNative();
        }
      };
    } catch {
      // Fallback: ignore if WebView freezes Storage.prototype
      void origClear;
    }
  }
}

function readStoredToken(): string {
  const b = getBridge();
  if (b?.getSavedToken) {
    const t = b.getSavedToken();
    if (t && t.trim()) return t.trim();
  }
  try {
    return (window.localStorage.getItem(STORAGE_FALLBACK_KEY) || "").trim();
  } catch {
    return "";
  }
}

function writeStoredToken(token: string) {
  const clean = token.trim();
  const b = getBridge();
  if (clean) {
    b?.saveToken?.(clean);
    try {
      window.localStorage.setItem(STORAGE_FALLBACK_KEY, clean);
    } catch {}
  } else {
    b?.clearToken?.();
    try {
      window.localStorage.removeItem(STORAGE_FALLBACK_KEY);
    } catch {}
  }
}

function isProxyHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "163.com" ||
    h.endsWith(".163.com") ||
    h === "126.net" ||
    h.endsWith(".126.net") ||
    h === "127.net" ||
    h.endsWith(".127.net") ||
    h === "netease.com" ||
    h.endsWith(".netease.com") ||
    h === "163yun.com" ||
    h.endsWith(".163yun.com")
  );
}

function isWeatherHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === "api.open-meteo.com" || h === "api.bigdatacloud.net";
}

type NativeGeoPlace = {
  lat: number;
  lon: number;
  accuracy: number;
  province: string;
  city: string;
};

let lastNativeGeo: NativeGeoPlace | null = null;

function installNativeGeolocationBridge() {
  const b = getBridge();
  if (!b?.requestLocation || typeof navigator === "undefined") return;

  type GeoWaiter = {
    success: PositionCallback;
    error?: PositionErrorCallback | null;
  };
  const waiters: GeoWaiter[] = [];

  window.__onAndroidLocationResult = (payloadJson: string) => {
    let parsed: Partial<NativeGeoPlace> = {};
    try {
      parsed = JSON.parse(payloadJson || "{}") as Partial<NativeGeoPlace>;
    } catch {}
    const lat = typeof parsed.lat === "number" ? parsed.lat : Number(parsed.lat);
    const lon = typeof parsed.lon === "number" ? parsed.lon : Number(parsed.lon);
    const accuracy = typeof parsed.accuracy === "number" && parsed.accuracy > 0 ? parsed.accuracy : 100;
    const province = typeof parsed.province === "string" ? parsed.province.trim() : "";
    const city = typeof parsed.city === "string" ? parsed.city.trim() : "";

    const batch = waiters.splice(0, waiters.length);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      const errObj = {
        code: 2,
        message: "无效的定位坐标",
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      } as GeolocationPositionError;
      for (const w of batch) w.error?.(errObj);
      return;
    }

    lastNativeGeo = { lat, lon, accuracy, province, city };
    const pos = {
      coords: {
        latitude: lat,
        longitude: lon,
        accuracy,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
        toJSON() {
          return { latitude: lat, longitude: lon, accuracy };
        },
      },
      timestamp: Date.now(),
      toJSON() {
        return { coords: this.coords, timestamp: this.timestamp };
      },
    } as unknown as GeolocationPosition;

    for (const w of batch) {
      try {
        w.success(pos);
      } catch (e) {
        console.error("[android-geo]", e);
      }
    }
  };

  window.__onAndroidLocationError = (code: number, message: string) => {
    const batch = waiters.splice(0, waiters.length);
    const errObj = {
      code: code || 2,
      message: message || "定位失败",
      PERMISSION_DENIED: 1,
      POSITION_UNAVAILABLE: 2,
      TIMEOUT: 3,
    } as GeolocationPositionError;
    for (const w of batch) {
      try {
        w.error?.(errObj);
      } catch (e) {
        console.error("[android-geo]", e);
      }
    }
  };

  const nativeGetCurrentPosition: Geolocation["getCurrentPosition"] = (
    success,
    error,
  ) => {
    waiters.push({ success, error });
    if (waiters.length === 1) {
      try {
        b.requestLocation?.();
      } catch {
        window.__onAndroidLocationError?.(2, "原生定位桥调用失败");
      }
    }
  };

  try {
    if (navigator.geolocation) {
      Object.defineProperty(navigator.geolocation, "getCurrentPosition", {
        configurable: true,
        writable: true,
        value: nativeGetCurrentPosition,
      });
    } else {
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: nativeGetCurrentPosition,
          watchPosition: (s: PositionCallback, e?: PositionErrorCallback | null) => {
            nativeGetCurrentPosition(s, e);
            return 1;
          },
          clearWatch: () => {},
        },
      });
    }
  } catch (e) {
    console.warn("[android-geo] unable to override navigator.geolocation:", e);
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

class CustomHeaders {
  private map = new Map<string, string>();
  constructor(init?: HeadersInit) {
    if (init instanceof Headers) {
      init.forEach((v, k) => this.map.set(k.toLowerCase(), v));
    } else if (Array.isArray(init)) {
      for (const [k, v] of init) this.map.set(k.toLowerCase(), v);
    } else if (init && typeof init === "object") {
      for (const [k, v] of Object.entries(init)) {
        if (v !== undefined) this.map.set(k.toLowerCase(), String(v));
      }
    }
  }
  get(name: string): string | null {
    return this.map.get(name.toLowerCase()) ?? null;
  }
  has(name: string): boolean {
    return this.map.has(name.toLowerCase());
  }
  set(name: string, value: string): void {
    this.map.set(name.toLowerCase(), value);
  }
  delete(name: string): void {
    this.map.delete(name.toLowerCase());
  }
  entries(): IterableIterator<[string, string]> {
    return this.map.entries();
  }
  forEach(cb: (value: string, key: string) => void): void {
    this.map.forEach((v, k) => cb(v, k));
  }
  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.map.entries();
  }
}

function buildRouteRequest(
  absUrl: string,
  method: string,
  headersInit: HeadersInit | undefined,
  body: BodyInit | null | undefined,
  signal: AbortSignal | undefined,
): Request {
  const customHeaders = new CustomHeaders(headersInit);
  const token = readStoredToken();
  if (token) {
    const existing = customHeaders.get("cookie") || "";
    const sessionPair = `${SESSION_COOKIE}=${encodeURIComponent(token)}`;
    customHeaders.set("cookie", existing ? `${existing}; ${sessionPair}` : sessionPair);
  }

  const req = new Request(absUrl, {
    method,
    body: method === "GET" || method === "HEAD" ? undefined : body,
    signal,
  });

  // Override req.headers so forbidden headers like "cookie" remain readable by getSessionToken(request)
  Object.defineProperty(req, "headers", {
    value: customHeaders,
    configurable: true,
  });
  return req;
}

function syncSessionCookieFromResponse(res: Response) {
  const setCookie = res.headers.get("set-cookie") || "";
  if (!setCookie) return;
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE}=([^;]*)`));
  if (!match) return;
  const rawVal = match[1] || "";
  if (!rawVal || /Max-Age=0/i.test(setCookie)) {
    writeStoredToken("");
  } else {
    try {
      writeStoredToken(decodeURIComponent(rawVal));
    } catch {
      writeStoredToken(rawVal);
    }
  }
}

// Pending interactive official login promise for Android OfficialLoginActivity
let pendingOfficialLogin: {
  resolve: (token: string | null) => void;
} | null = null;

function openNativeOfficialLogin(fresh: boolean): Promise<string | null> {
  const b = getBridge();
  if (!b?.openOfficialLogin) {
    return Promise.resolve(null);
  }
  if (pendingOfficialLogin) {
    pendingOfficialLogin.resolve(null);
    pendingOfficialLogin = null;
  }
  return new Promise((resolve) => {
    pendingOfficialLogin = { resolve };
    window.__onOfficialLoginResult = (token: string) => {
      const p = pendingOfficialLogin;
      pendingOfficialLogin = null;
      p?.resolve(token || null);
    };
    window.__onOfficialLoginCancelled = () => {
      const p = pendingOfficialLogin;
      pendingOfficialLogin = null;
      p?.resolve(null);
    };
    b.openOfficialLogin!(fresh);
  });
}

async function handleAndroidOfficialLogin(request: Request, method: string): Promise<Response> {
  if (method === "GET") {
    return json({
      ok: true,
      supported: Boolean(getBridge()?.openOfficialLogin),
      platform: "android",
      label: "安卓原生官方登录窗口",
    });
  }
  if (method === "DELETE") {
    if (pendingOfficialLogin) {
      pendingOfficialLogin.resolve(null);
      pendingOfficialLogin = null;
    }
    return json({ ok: true, cancelled: true });
  }
  if (method !== "POST") {
    return json({ ok: false, error: "Method Not Allowed" }, { status: 405 });
  }

  let body: { action?: string; fresh?: boolean; openIfNeeded?: boolean } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {}
  const action = String(body.action || "login").trim();

  if (action === "cancel") {
    if (pendingOfficialLogin) {
      pendingOfficialLogin.resolve(null);
      pendingOfficialLogin = null;
    }
    return json({ ok: true, cancelled: true });
  }

  const readCached = (): string => {
    const raw = getBridge()?.readOfficialCookie?.() || "";
    return normalizeNtesSess(raw);
  };

  if (action === "quick_login") {
    const cached = readCached();
    if (!cached) {
      return json(
        { ok: false, empty: true, error: "暂未检测到上次官方窗口登录会话，请点击打开官方登录窗口" },
        { status: 404 },
      );
    }
    const userRes = await mcDevGet(cached, "users/me");
    if (!userRes.ok) {
      return json(
        { ok: false, empty: true, error: "上次官方窗口会话已失效，请重新打开官方窗口登录" },
        { status: 401 },
      );
    }
    writeStoredToken(cached);
    const user = extractData(userRes.data);
    const accounts = await recordAndroidSavedAccountSafe({
      token: cached,
      userRaw: user,
      source: "cached_webview",
    });
    return json(
      { ok: true, user, accounts, source: "cached_webview" },
      { headers: { "Set-Cookie": setSessionCookie(cached, false) } },
    );
  }

  if (action === "read_cookie") {
    const cached = readCached();
    if (cached) {
      const userRes = await mcDevGet(cached, "users/me");
      if (userRes.ok) {
        return json({
          ok: true,
          cookie: cached,
          user: extractData(userRes.data),
          source: "cached_webview",
        });
      }
    }
    if (body.openIfNeeded === false) {
      return json(
        { ok: false, empty: true, error: "未读取到有效的官方平台 Cookie，请先在官方窗口登录" },
        { status: 404 },
      );
    }
    const rawToken = await openNativeOfficialLogin(false);
    if (!rawToken) {
      return json({ ok: false, cancelled: true, error: "已取消官方窗口登录" }, { status: 200 });
    }
    const token = normalizeNtesSess(rawToken);
    const userRes = await mcDevGet(token, "users/me");
    if (!userRes.ok) {
      return json(
        { ok: false, error: userRes.error || "官方 Cookie 校验失败，请确认账号已开通开发者权限" },
        { status: 400 },
      );
    }
    return json({
      ok: true,
      cookie: token,
      user: extractData(userRes.data),
      source: "webview",
    });
  }

  // Default: action === "login"
  const rawToken = await openNativeOfficialLogin(body.fresh !== false);
  if (!rawToken) {
    return json({ ok: false, cancelled: true, error: "已取消官方窗口登录" }, { status: 200 });
  }
  const token = normalizeNtesSess(rawToken);
  const userRes = await mcDevGet(token, "users/me");
  if (!userRes.ok) {
    return json(
      { ok: false, error: userRes.error || "登录态校验失败，请确认账号有网易我的世界开发者后台权限" },
      { status: userRes.status === 401 ? 401 : 400 },
    );
  }
  writeStoredToken(token);
  const user = extractData(userRes.data);
  const accounts = await recordAndroidSavedAccountSafe({
    token,
    userRaw: user,
    source: "official",
  });
  return json(
    { ok: true, user, accounts, source: "webview" },
    { headers: { "Set-Cookie": setSessionCookie(token, false) } },
  );
}

async function handleAndroidReleaseUpload(request: Request): Promise<Response> {
  const token = readStoredToken();
  if (!token) {
    return json({ ok: false, error: "请先登录开发者账号" }, { status: 401 });
  }
  try {
    const form = await request.formData();
    const fileEntry = form.get("file");
    const targetType = String(form.get("targetType") || "image");
    if (!(fileEntry instanceof File)) {
      return json({ ok: false, error: "请选择要上传的文件" }, { status: 400 });
    }
    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    const tokenRes = await mcDevGet(token, "filepicker/file_token", {
      file_type: targetType === "zip" ? "zip" : "image",
      file_name: fileEntry.name,
    });
    if (!tokenRes.ok) {
      return json({ ok: false, error: tokenRes.error || "获取上传凭证失败" }, { status: 502 });
    }
    const d = extractData(tokenRes.data) as Record<string, unknown>;
    const uploadUrl = String(d?.upload_url || d?.url || "");
    if (!uploadUrl) {
      return json({ ok: false, error: "上传凭证缺少 upload_url" }, { status: 502 });
    }
    const upRes = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        "Content-Type": fileEntry.type || "application/octet-stream",
        Referer: "https://mcdev.webapp.163.com/",
      },
      body: bytes,
    });
    const upData = await upRes.json().catch(() => null);
    if (!upRes.ok) {
      return json({ ok: false, error: `上传文件失败（HTTP ${upRes.status}）` }, { status: 502 });
    }
    return json({ ok: true, data: upData, fileUrl: (upData as Record<string, unknown>)?.url || d?.file_url || "" });
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : "上传失败" },
      { status: 500 },
    );
  }
}

async function handleAndroidCacheRoute(method: string): Promise<Response> {
  let bytes = 0;
  let keys = 0;
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k || k === STORAGE_FALLBACK_KEY || k === STORAGE_ACCOUNTS_FALLBACK_KEY) continue;
      const v = window.localStorage.getItem(k) || "";
      bytes += (k.length + v.length) * 2;
      keys += 1;
    }
  } catch {}

  if (method === "POST") {
    const keepPrefixes = [
      STORAGE_FALLBACK_KEY,
      STORAGE_ACCOUNTS_FALLBACK_KEY,
      "luoyue-platform-name",
      "luoyue-color-theme",
      "luoyue-ui-style",
      "luoyue-apple-palette",
      "luoyue-income-display-ratio",
      "luoyue-include-lobby-stats",
      "luoyue_festival_decor",
      "luoyue_christmas_decor",
      "luoyue_community_replies",
      "luoyue_mcdevmanager_had_session",
    ];
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && !keepPrefixes.some((p) => k.startsWith(p))) {
          toRemove.push(k);
        }
      }
      for (const k of toRemove) window.localStorage.removeItem(k);
    } catch {}
    return json({
      ok: true,
      freedBytes: bytes,
      clearedFiles: keys,
      totalBytes: 0,
      totalFiles: 0,
      items: [
        {
          id: "android-local-cache",
          label: "安卓端本地缓存数据",
          desc: "清理客户端本地临时缓存与状态快照（不影响登录态与偏好设置）。",
          pathHint: "Android WebView / localStorage",
          bytes: 0,
          fileCount: 0,
          exists: false,
        },
      ],
    });
  }

  return json({
    ok: true,
    totalBytes: bytes,
    totalFiles: keys,
    items: [
      {
        id: "android-local-cache",
        label: "安卓端本地缓存数据",
        desc: "清理客户端本地临时缓存与状态快照（不影响登录态与偏好设置）。",
        pathHint: "Android WebView / localStorage",
        bytes,
        fileCount: keys,
        exists: keys > 0,
      },
    ],
  });
}

type RouteModule = {
  GET?: (req: Request) => Promise<Response>;
  POST?: (req: Request) => Promise<Response>;
  PUT?: (req: Request) => Promise<Response>;
  DELETE?: (req: Request) => Promise<Response>;
};

const ROUTE_TABLE: Record<string, RouteModule> = {
  "/api/session/me": sessionMe,
  "/api/session/cookie": sessionCookie,
  "/api/session/logout": sessionLogout,
  "/api/session/accounts": sessionAccounts,
  "/api/mcdev/sync": mcdevSync,
  "/api/mcdev/realtime-income": mcdevRealtime,
  "/api/mcdev/period-profit": mcdevPeriod,
  "/api/mcdev/module-analysis": mcdevAnalysis,
  "/api/mcdev/lobby-goods": mcdevLobbyGoods,
  "/api/mcdev/mailbox": mcdevMailbox,
  "/api/mcdev/resource-detail": mcdevResourceDetail,
  "/api/mcdev/release": mcdevRelease,
  "/api/mcdev/square-rank": mcdevSquareRank,
  "/api/mcdev/work-activity": mcdevWorkActivity,
  "/api/mcdev/community-reply": mcdevCommunityReply,
  "/api/mcdev/account": mcdevAccount,
};

let installed = false;

export function installAndroidApiBridge() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  installAndroidPrefsPersistenceBridge();
  installNativeGeolocationBridge();

  const originalFetch = window.fetch.bind(window);

  window.fetch = async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const method = (
      init?.method ||
      (input instanceof Request ? input.method : "GET") ||
      "GET"
    ).toUpperCase();

    const absUrl = new URL(rawUrl, window.location.origin);

    // 0. Fast native reverse-geocode result when Android Geocoder / IP geo already resolved city/province
    if (
      absUrl.hostname.toLowerCase() === "api.bigdatacloud.net" &&
      lastNativeGeo &&
      (lastNativeGeo.city || lastNativeGeo.province)
    ) {
      return json({
        principalSubdivision: lastNativeGeo.province,
        city: lastNativeGeo.city,
        locality: lastNativeGeo.city || lastNativeGeo.province,
        countryName: "中国",
      });
    }

    // 1. Outbound NetEase / CDN / Weather requests -> Java loopback HTTPS proxy
    if (
      absUrl.origin !== window.location.origin &&
      (isProxyHost(absUrl.hostname) || isWeatherHost(absUrl.hostname))
    ) {
      const headersObj: Record<string, string> = {};
      const srcHeaders = init?.headers || (input instanceof Request ? input.headers : undefined);
      const stripCreds = !isProxyHost(absUrl.hostname);
      if (srcHeaders instanceof Headers) {
        srcHeaders.forEach((v, k) => {
          if (stripCreds && (k.toLowerCase() === "cookie" || k.toLowerCase() === "authorization")) return;
          headersObj[k] = v;
        });
      } else if (Array.isArray(srcHeaders)) {
        for (const [k, v] of srcHeaders) {
          if (stripCreds && (k.toLowerCase() === "cookie" || k.toLowerCase() === "authorization")) continue;
          headersObj[k] = v;
        }
      } else if (srcHeaders && typeof srcHeaders === "object") {
        for (const [k, v] of Object.entries(srcHeaders)) {
          if (v !== undefined) {
            if (stripCreds && (k.toLowerCase() === "cookie" || k.toLowerCase() === "authorization")) continue;
            headersObj[k] = String(v);
          }
        }
      }

      let bodyStr: string | undefined;
      let bodyBase64: string | undefined;
      const rawBody = init?.body;
      if (typeof rawBody === "string") {
        bodyStr = rawBody;
      } else if (rawBody instanceof Uint8Array) {
        bodyBase64 = uint8ToBase64(rawBody);
      } else if (rawBody instanceof ArrayBuffer) {
        bodyBase64 = uint8ToBase64(new Uint8Array(rawBody));
      } else if (rawBody instanceof Blob) {
        bodyBase64 = uint8ToBase64(new Uint8Array(await rawBody.arrayBuffer()));
      }

      const proxyRes = await originalFetch("/__netease_proxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: absUrl.toString(),
          method,
          headers: headersObj,
          body: bodyStr,
          bodyBase64,
        }),
        signal: init?.signal,
      });

      if (!proxyRes.ok) {
        throw new Error(`本地代理异常（HTTP ${proxyRes.status}）`);
      }

      const payload = (await proxyRes.json()) as {
        ok?: boolean;
        status?: number;
        statusText?: string;
        headers?: Record<string, string>;
        bodyBase64?: string;
        error?: string;
      };

      if (payload.status === 0 && payload.error) {
        throw new Error(payload.error);
      }

      const respBytes = base64ToUint8(payload.bodyBase64 || "");
      const respHeaders = new Headers();
      if (payload.headers) {
        for (const [k, v] of Object.entries(payload.headers)) {
          if (!k || k.toLowerCase() === "content-encoding" || k.toLowerCase() === "content-length" || k.toLowerCase() === "transfer-encoding") {
            continue;
          }
          try {
            respHeaders.set(k, v);
          } catch {}
        }
      }

      const status = payload.status || 200;
      return new Response(status === 204 || status === 304 ? null : respBytes, {
        status,
        statusText: payload.statusText || "",
        headers: respHeaders,
      });
    }

    // 2. Internal /api/* requests from our real React UI -> real TypeScript route handlers
    if (absUrl.origin === window.location.origin && absUrl.pathname.startsWith("/api/")) {
      const pathname = absUrl.pathname.replace(/\/+$/, "");

      if (pathname === "/api/session/official-login") {
        const req = buildRouteRequest(absUrl.toString(), method, init?.headers, init?.body, init?.signal ?? undefined);
        const res = await handleAndroidOfficialLogin(req, method);
        syncSessionCookieFromResponse(res);
        return res;
      }

      if (pathname === "/api/mcdev/release/upload") {
        const req = buildRouteRequest(absUrl.toString(), method, init?.headers, init?.body, init?.signal ?? undefined);
        return handleAndroidReleaseUpload(req);
      }

      if (pathname === "/api/system/cache") {
        return handleAndroidCacheRoute(method);
      }

      if (pathname.startsWith("/api/chunker/")) {
        // Real Android native ChunkerEngineServer running on LocalAssetServer (127.0.0.1)
        if (typeof window !== "undefined" && (window as unknown as { AndroidBridge?: unknown }).AndroidBridge) {
          return originalFetch(input, init);
        }
        try {
          const nativeRes = await originalFetch(input, init);
          const ct = nativeRes.headers.get("content-type") || "";
          if (nativeRes.ok || ct.includes("application/json")) {
            return nativeRes;
          }
        } catch {
          // Fall through to static preview stub when inspecting assets/www outside Android WebView
        }
        if (pathname === "/api/chunker/status") {
          return json({
            ok: true,
            engine: {
              available: false,
              version: "--",
              jarPath: "",
              javaPath: "",
              javaArch: "aarch64",
              mode: "unavailable",
              platform: "android",
              osLabel: "Android ARM64",
              fileManagerLabel: "系统文件",
              canPickNative: true,
              supportsModernSchema: true,
              jreInstalled: false,
              jarInstalled: false,
              installedBytes: 0,
              abiSupported: true,
              maxHeapMb: 1536,
              error: "为保持安装包精简，Chunker 引擎（Java 17 ARM64 约 36 MB + Chunker CLI 约 30 MB）采用按需下载；点击下方按钮或从手机本地导入后即可使用。",
            },
            writers: [],
            localWorlds: [],
          });
        }
        return json({ ok: false, error: "请在 Android 客户端内使用按需下载的 Chunker 引擎" }, { status: 400 });
      }

      if (pathname.startsWith("/api/selftest/")) {
        if (pathname === "/api/selftest/status") {
          return json({
            ok: true,
            status: {
              available: false,
              sevenZipPath: "",
              sevenZipVersion: "",
              sevenZipSource: "",
              platform: "android",
              osLabel: "Android",
              fileManagerLabel: "文件管理",
              canPickNative: false,
              error: "自测打包依赖电脑端 7-Zip 本地引擎，请在 Windows / macOS 桌面版中使用。",
            },
          });
        }
        return json({ ok: false, error: "该工具仅支持 Windows / macOS 桌面版" }, { status: 400 });
      }

      if (pathname.startsWith("/api/media/")) {
        if (pathname === "/api/media/status") {
          return json({
            ok: true,
            available: false,
            ffmpegPath: null,
            version: "",
            source: "missing",
            maxUploadBytes: 0,
            error: "素材调整依赖电脑端 FFmpeg 转码引擎，请在 Windows / macOS 桌面版中使用。",
          });
        }
        return json({ ok: false, error: "该工具仅支持 Windows / macOS 桌面版" }, { status: 400 });
      }

      const routeMod = ROUTE_TABLE[pathname];
      if (routeMod) {
        const handler = routeMod[method as keyof RouteModule];
        if (!handler) {
          return json({ ok: false, error: `Method ${method} Not Allowed` }, { status: 405 });
        }
        const req = buildRouteRequest(
          absUrl.toString(),
          method,
          init?.headers || (input instanceof Request ? input.headers : undefined),
          init?.body,
          init?.signal ?? undefined,
        );
        try {
          let cookieCandidate = "";
          let switchAccountId = "";
          if (pathname === "/api/session/cookie" && method === "POST" && typeof init?.body === "string") {
            try {
              const parsed = JSON.parse(init.body) as { cookie?: unknown };
              cookieCandidate = normalizeNtesSess(parsed?.cookie);
            } catch {}
          } else if (pathname === "/api/session/accounts" && method === "POST" && typeof init?.body === "string") {
            try {
              const parsed = JSON.parse(init.body) as { id?: unknown };
              switchAccountId = typeof parsed?.id === "string" ? parsed.id.trim() : "";
            } catch {}
          }
          const res = await handler(req);
          syncSessionCookieFromResponse(res);
          if (pathname === "/api/session/cookie" && method === "POST" && res.ok && cookieCandidate) {
            writeStoredToken(cookieCandidate);
          } else if (pathname === "/api/session/accounts" && method === "POST" && res.ok && switchAccountId) {
            const switched = await getAndroidSavedAccountById(switchAccountId);
            if (switched?.token) {
              writeStoredToken(switched.token);
            }
          } else if (pathname === "/api/session/logout" && method === "POST") {
            writeStoredToken("");
          }
          return res;
        } catch (err) {
          console.error("[android-api-bridge]", pathname, err);
          return json(
            { ok: false, error: err instanceof Error ? err.message : "接口执行异常" },
            { status: 500 },
          );
        }
      }
    }

    // 3. Static assets & other public CORS endpoints (e.g. weather API)
    return originalFetch(input, init);
  };

  // Intercept Blob / Data URL file downloads (PDF, Excel, HTML report, Cube 3D exports) -> Android Downloads!
  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function patchedAnchorClick(this: HTMLAnchorElement) {
    const b = getBridge();
    const href = this.getAttribute("href") || this.href || "";
    const downloadName = this.getAttribute("download") || this.download || "";
    if (b?.saveFileBase64 && downloadName && (href.startsWith("blob:") || href.startsWith("data:"))) {
      void (async () => {
        try {
          const res = await originalFetch(href);
          const blob = await res.blob();
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const b64 = uint8ToBase64(bytes);
          b.saveFileBase64!(downloadName, blob.type || "application/octet-stream", b64);
        } catch (err) {
          b.showToast?.(`导出文件失败：${err instanceof Error ? err.message : "未知错误"}`);
        }
      })();
      return;
    }
    return origAnchorClick.call(this);
  };

  // Keep Android system status bar & nav bar icons synced with app Light / Dark theme
  const syncThemeToAndroid = () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    getBridge()?.setSystemTheme?.(isDark);
  };
  syncThemeToAndroid();
  const observer = new MutationObserver(syncThemeToAndroid);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}
