"use strict";

const { ipcRenderer } = require("electron");

const isMac = process.platform === "darwin";

// Note: contextIsolation is false ONLY for our trusted 127.0.0.1 local app window
// so we can seamlessly bridge official-login, OS geolocation, and native theme sync
// without modifying a single line of the web frontend bundle.

let lastDesktopGeo = null;

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function installDesktopBridges() {
  if (typeof window === "undefined") return;

  // 1. Tag document for native macOS traffic-light bar chrome
  const applyPlatformClass = () => {
    const root = document.documentElement;
    if (!root) return;
    root.classList.add("mcdev-desktop-app");
    if (isMac) root.classList.add("mcdev-desktop-mac");
    else root.classList.add("mcdev-desktop-win");
  };

  if (document.documentElement) applyPlatformClass();
  window.addEventListener("DOMContentLoaded", applyPlatformClass);

  // 2. Sync Light / Dark theme with native OS titlebar & menus
  const syncNativeTheme = () => {
    const isDark = document.documentElement?.getAttribute("data-theme") === "dark";
    ipcRenderer.send("mcdev:set-theme", isDark);
  };
  window.addEventListener("DOMContentLoaded", () => {
    syncNativeTheme();
    const obs = new MutationObserver(syncNativeTheme);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  });

  // 3. Bridge navigator.geolocation.getCurrentPosition -> Main process OS/IP locator
  //    (Stock Electron breaks Chromium geolocation because Google API key returns 403!)
  const desktopGetCurrentPosition = (success, error) => {
    ipcRenderer
      .invoke("mcdev:get-location")
      .then((res) => {
        if (!res || !res.ok || !Number.isFinite(res.lat) || !Number.isFinite(res.lon)) {
          error?.({
            code: res?.code || 2,
            message: res?.error || "定位暂不可用",
            PERMISSION_DENIED: 1,
            POSITION_UNAVAILABLE: 2,
            TIMEOUT: 3,
          });
          return;
        }
        lastDesktopGeo = {
          lat: res.lat,
          lon: res.lon,
          accuracy: res.accuracy || 1000,
          province: res.province || "",
          city: res.city || "",
        };
        success({
          coords: {
            latitude: res.lat,
            longitude: res.lon,
            accuracy: res.accuracy || 1000,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
            toJSON() {
              return { latitude: res.lat, longitude: res.lon, accuracy: res.accuracy || 1000 };
            },
          },
          timestamp: Date.now(),
          toJSON() {
            return { coords: this.coords, timestamp: this.timestamp };
          },
        });
      })
      .catch((err) => {
        error?.({
          code: 2,
          message: err?.message || "定位失败",
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        });
      });
  };

  try {
    if (navigator.geolocation) {
      Object.defineProperty(navigator.geolocation, "getCurrentPosition", {
        configurable: true,
        writable: true,
        value: desktopGetCurrentPosition,
      });
    } else {
      Object.defineProperty(navigator, "geolocation", {
        configurable: true,
        value: {
          getCurrentPosition: desktopGetCurrentPosition,
          watchPosition: (s, e) => {
            desktopGetCurrentPosition(s, e);
            return 1;
          },
          clearWatch: () => {},
        },
      });
    }
  } catch (err) {
    console.warn("[mcdev-desktop] geolocation bridge warning:", err);
  }

  // 4. Bridge /api/session/official-login -> Built-in native Electron NetEase login window
  //    AND short-circuit bigdatacloud reverse-geocode when main process already resolved Chinese city
  const originalFetch = window.fetch.bind(window);
  window.fetch = async function desktopPatchedFetch(input, init) {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    let absUrl;
    try {
      absUrl = new URL(rawUrl, window.location.origin);
    } catch {
      return originalFetch(input, init);
    }

    // Fast Chinese reverse-geocode when desktop locator already resolved province/city
    if (
      absUrl.hostname.toLowerCase() === "api.bigdatacloud.net" &&
      lastDesktopGeo &&
      (lastDesktopGeo.city || lastDesktopGeo.province)
    ) {
      return makeJsonResponse({
        principalSubdivision: lastDesktopGeo.province,
        city: lastDesktopGeo.city,
        locality: lastDesktopGeo.city || lastDesktopGeo.province,
        countryName: "中国",
      });
    }

    // Official NetEase Login Window routed natively inside Electron (works identically on Windows & macOS!)
    if (absUrl.origin === window.location.origin && absUrl.pathname === "/api/session/official-login") {
      const method = (init?.method || (input instanceof Request ? input.method : "GET") || "GET").toUpperCase();

      if (method === "GET") {
        return makeJsonResponse({
          ok: true,
          supported: true,
          platform: process.platform,
          mode: "electron-webview",
        });
      }

      if (method === "DELETE") {
        const res = await ipcRenderer.invoke("mcdev:official-login", { action: "cancel" });
        return makeJsonResponse({ ok: true, cancelled: Boolean(res?.cancelled) });
      }

      if (method === "POST") {
        let body = {};
        try {
          if (typeof init?.body === "string") body = JSON.parse(init.body);
        } catch {}
        const action = String(body.action || "login").trim();

        if (action === "cancel") {
          const res = await ipcRenderer.invoke("mcdev:official-login", { action: "cancel" });
          return makeJsonResponse({ ok: true, cancelled: Boolean(res?.cancelled) });
        }

        if (action === "quick_login") {
          const res = await ipcRenderer.invoke("mcdev:official-login", { action: "read" });
          if (!res?.ok || !res?.ntesSess) {
            return makeJsonResponse(
              {
                ok: false,
                empty: true,
                error: res?.error || "暂未检测到上次官方窗口登录会话，请点击打开官方登录窗口",
              },
              404,
            );
          }
          const verifyRes = await originalFetch("/api/session/cookie", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ cookie: `NTES_SESS=${res.ntesSess}`, source: "cached_webview" }),
          });
          const verifyData = await verifyRes.json().catch(() => ({}));
          if (!verifyRes.ok || !verifyData?.ok) {
            return makeJsonResponse(
              { ok: false, empty: true, error: "上次官方窗口会话已失效，请重新打开官方窗口登录" },
              401,
            );
          }
          return makeJsonResponse({
            ok: true,
            user: verifyData.user,
            source: "cached_webview",
          });
        }

        if (action === "read_cookie") {
          // Step 1: Try cached official session
          const silent = await ipcRenderer.invoke("mcdev:official-login", { action: "read" });
          if (silent?.ok && silent?.ntesSess) {
            const check = await ipcRenderer.invoke("mcdev:verify-ntes-sess", silent.ntesSess);
            if (check?.ok) {
              return makeJsonResponse({
                ok: true,
                cookie: `NTES_SESS=${silent.ntesSess}`,
                user: check.user,
                source: "cached_webview",
              });
            }
          }
          if (body.openIfNeeded === false) {
            return makeJsonResponse(
              { ok: false, empty: true, error: "未读取到有效的官方平台 Cookie，请先在官方窗口登录" },
              404,
            );
          }
          const interactive = await ipcRenderer.invoke("mcdev:official-login", {
            action: "login",
            fresh: false,
          });
          if (!interactive?.ok || !interactive?.ntesSess) {
            return makeJsonResponse(
              {
                ok: false,
                cancelled: Boolean(interactive?.cancelled),
                error: interactive?.error || "未读取到官方平台 Cookie",
              },
              interactive?.cancelled ? 200 : 400,
            );
          }
          const check = await ipcRenderer.invoke("mcdev:verify-ntes-sess", interactive.ntesSess);
          if (!check?.ok) {
            return makeJsonResponse(
              { ok: false, error: check?.error || "官方 Cookie 校验失败，请确认账号已开通开发者权限" },
              400,
            );
          }
          return makeJsonResponse({
            ok: true,
            cookie: `NTES_SESS=${interactive.ntesSess}`,
            user: check.user,
            source: "webview",
          });
        }

        if (action === "login") {
          const fresh = body.fresh !== false;
          const res = await ipcRenderer.invoke("mcdev:official-login", {
            action: "login",
            fresh,
          });
          if (!res?.ok || !res?.ntesSess) {
            return makeJsonResponse(
              {
                ok: false,
                cancelled: Boolean(res?.cancelled),
                error: res?.error || "官方窗口登录未完成",
              },
              res?.cancelled ? 200 : 400,
            );
          }
          // Verify & persist real HttpOnly session cookie via local backend
          const verifyRes = await originalFetch("/api/session/cookie", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ cookie: `NTES_SESS=${res.ntesSess}`, source: "official" }),
          });
          const verifyData = await verifyRes.json().catch(() => ({}));
          if (!verifyRes.ok || !verifyData?.ok) {
            return makeJsonResponse(
              {
                ok: false,
                error: verifyData?.error || "登录态校验失败，请确认账号有网易我的世界开发者后台权限",
              },
              verifyRes.status === 401 ? 401 : 400,
            );
          }
          return makeJsonResponse({
            ok: true,
            user: verifyData.user,
            source: "webview",
          });
        }
      }
    }

    return originalFetch(input, init);
  };
}

installDesktopBridges();
