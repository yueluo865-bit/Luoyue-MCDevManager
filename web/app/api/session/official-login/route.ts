import {
  extractData,
  json,
  mcDevGet,
  normalizeNtesSess,
  setSessionCookie,
} from "../../mcdev/_lib";
import {
  cancelActiveOfficialLoginWindow,
  getOfficialLoginCapability,
  isLoopbackRequest,
  runOfficialLoginHelper,
} from "../../../../lib/official-login-helper";
import { recordSavedAccountSafe } from "../../../../lib/saved-accounts-store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isLoopbackRequest(request)) {
    return json(
      { ok: false, supported: false, error: "官方登录窗口仅支持本机访问（localhost）" },
      { status: 403 },
    );
  }
  const capability = getOfficialLoginCapability();
  return json({ ok: true, ...capability });
}

export async function DELETE(request: Request) {
  if (!isLoopbackRequest(request)) {
    return json({ ok: false, error: "仅支持本机访问" }, { status: 403 });
  }
  const cancelled = cancelActiveOfficialLoginWindow();
  return json({ ok: true, cancelled });
}

export async function POST(request: Request) {
  if (!isLoopbackRequest(request)) {
    return json(
      { ok: false, error: "官方登录窗口仅支持本机访问（localhost）" },
      { status: 403 },
    );
  }

  let body: {
    action?: unknown;
    fresh?: unknown;
    openIfNeeded?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    body = {};
  }

  const action = String(body.action || "login").trim();

  if (action === "cancel") {
    const cancelled = cancelActiveOfficialLoginWindow();
    return json({ ok: true, cancelled });
  }

  if (action === "quick_login") {
    const readRes = await runOfficialLoginHelper({
      mode: "read",
      signal: request.signal,
    });
    if (!readRes.ok || !readRes.ntesSess) {
      return json(
        {
          ok: false,
          empty: Boolean(readRes.empty),
          error: readRes.error || "暂未检测到上次官方窗口登录会话，请点击打开官方登录窗口",
        },
        { status: 404 },
      );
    }

    const token = normalizeNtesSess(`NTES_SESS=${readRes.ntesSess}`);
    if (!token) {
      return json({ ok: false, error: "读取到的 NTES_SESS 格式无效" }, { status: 400 });
    }
    const userResult = await mcDevGet(token, "users/me");
    if (!userResult.ok) {
      return json(
        { ok: false, empty: true, error: "上次官方窗口会话已失效，请重新打开官方窗口登录" },
        { status: 401 },
      );
    }

    const user = extractData(userResult.data);
    const accounts = await recordSavedAccountSafe({
      token,
      userRaw: user,
      source: "cached_webview",
    });

    return json(
      {
        ok: true,
        user,
        accounts,
        source: "cached_webview",
      },
      {
        headers: {
          "Set-Cookie": setSessionCookie(token, new URL(request.url).protocol === "https:"),
        },
      },
    );
  }

  if (action === "read_cookie") {
    // Step 1: Try silent read from our app's persistent official WebView session
    const silent = await runOfficialLoginHelper({
      mode: "read",
      signal: request.signal,
    });

    if (silent.ok && silent.ntesSess) {
      const token = normalizeNtesSess(`NTES_SESS=${silent.ntesSess}`);
      if (token) {
        const userResult = await mcDevGet(token, "users/me");
        if (userResult.ok) {
          return json({
            ok: true,
            cookie: token,
            user: extractData(userResult.data),
            source: "cached_webview",
          });
        }
      }
    }

    const openIfNeeded = body.openIfNeeded !== false;
    if (!openIfNeeded) {
      return json(
        {
          ok: false,
          empty: true,
          error: silent.error || "未读取到有效的官方平台 Cookie，请先在官方窗口登录",
        },
        { status: 404 },
      );
    }

    // Step 2: Open official NetEase WebView window so the user can sign in once, then auto-read NTES_SESS
    const interactive = await runOfficialLoginHelper({
      mode: "login",
      fresh: false,
      signal: request.signal,
    });
    if (!interactive.ok || !interactive.ntesSess) {
      return json(
        {
          ok: false,
          cancelled: Boolean(interactive.cancelled),
          error: interactive.error || "未读取到官方平台 Cookie",
        },
        { status: interactive.cancelled ? 200 : 400 },
      );
    }

    const token = normalizeNtesSess(`NTES_SESS=${interactive.ntesSess}`);
    if (!token) {
      return json({ ok: false, error: "读取到的 NTES_SESS 格式无效" }, { status: 400 });
    }
    const userResult = await mcDevGet(token, "users/me");
    if (!userResult.ok) {
      return json(
        { ok: false, error: userResult.error || "官方 Cookie 校验失败，请确认账号已开通开发者权限" },
        { status: 400 },
      );
    }

    return json({
      ok: true,
      cookie: token,
      user: extractData(userResult.data),
      source: "webview",
    });
  }

  if (action === "login") {
    const fresh = body.fresh !== false;
    const result = await runOfficialLoginHelper({
      mode: "login",
      fresh,
      signal: request.signal,
    });

    if (!result.ok || !result.ntesSess) {
      return json(
        {
          ok: false,
          cancelled: Boolean(result.cancelled),
          error: result.error || "官方窗口登录未完成",
        },
        { status: result.cancelled ? 200 : 400 },
      );
    }

    const token = normalizeNtesSess(`NTES_SESS=${result.ntesSess}`);
    if (!token) {
      return json({ ok: false, error: "官方窗口返回的 NTES_SESS 格式无效" }, { status: 400 });
    }

    const userResult = await mcDevGet(token, "users/me");
    if (!userResult.ok) {
      return json(
        {
          ok: false,
          error: userResult.error ?? "登录态校验失败，请确认账号有网易我的世界开发者后台权限",
        },
        { status: userResult.status === 401 ? 401 : 400 },
      );
    }

    const user = extractData(userResult.data);
    const accounts = await recordSavedAccountSafe({
      token,
      userRaw: user,
      source: "official",
    });

    return json(
      {
        ok: true,
        user,
        accounts,
        source: result.source || "webview",
      },
      {
        headers: {
          "Set-Cookie": setSessionCookie(token, new URL(request.url).protocol === "https:"),
        },
      },
    );
  }

  return json({ ok: false, error: `不支持的登录操作：${action}` }, { status: 400 });
}
