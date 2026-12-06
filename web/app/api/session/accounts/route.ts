import {
  extractData,
  getSessionToken,
  hasLocalToolAccess,
  json,
  mcDevGet,
  normalizeNtesSess,
  setSessionCookie,
} from "../../mcdev/_lib";
import {
  clearSavedAccounts,
  deleteSavedAccount,
  getSavedAccountById,
  listSavedAccounts,
  markSavedAccountExpiredById,
  recordSavedAccount,
} from "../../../../lib/saved-accounts-store";

export const dynamic = "force-dynamic";

function isSameOriginLoopback(request: Request): boolean {
  const isLoopback = (hostname: string) => {
    const host = hostname.trim().toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host.endsWith(".localhost")
    );
  };
  try {
    const reqUrl = new URL(request.url);
    if (!isLoopback(reqUrl.hostname)) return false;
  } catch {
    return false;
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (!isLoopback(new URL(origin).hostname)) return false;
    } catch {
      return false;
    }
  }
  return hasLocalToolAccess(request);
}

export async function GET(request: Request) {
  if (!isSameOriginLoopback(request)) {
    return json(
      { ok: false, accounts: [], error: "历史账号列表仅支持本机访问（localhost）" },
      { status: 403 },
    );
  }
  const currentToken = getSessionToken(request);
  const accounts = await listSavedAccounts(currentToken);
  return json({ ok: true, accounts });
}

export async function POST(request: Request) {
  if (!isSameOriginLoopback(request)) {
    return json(
      { ok: false, error: "切换历史账号仅支持本机访问（localhost）" },
      { status: 403 },
    );
  }

  let body: { action?: unknown; id?: unknown };
  try {
    body = (await request.json()) as { action?: unknown; id?: unknown };
  } catch {
    return json({ ok: false, error: "请求体不是有效 JSON" }, { status: 400 });
  }

  const action = String(body.action || "switch").trim();
  if (action !== "switch") {
    return json({ ok: false, error: `不支持的账号操作：${action}` }, { status: 400 });
  }

  const id = typeof body.id === "string" ? body.id.trim() : "";
  if (!id) {
    return json({ ok: false, error: "缺少要切换的账号 ID" }, { status: 400 });
  }

  const currentToken = getSessionToken(request);
  const record = await getSavedAccountById(id);
  if (!record) {
    const accounts = await listSavedAccounts(currentToken);
    return json(
      { ok: false, code: "NOT_FOUND", error: "未找到该历史账号记录，可能已被移除", accounts },
      { status: 404 },
    );
  }

  const token = normalizeNtesSess(record.token);
  if (!token) {
    const accounts = await markSavedAccountExpiredById(record.id, currentToken);
    return json(
      {
        ok: false,
        code: "SESSION_EXPIRED",
        expiredId: record.id,
        error: `账号「${record.nickname}」的本地登录态无效，请重新登录`,
        accounts,
      },
      { status: 401 },
    );
  }

  const userResult = await mcDevGet(token, "users/me");
  if (!userResult.ok) {
    if (userResult.status === 401) {
      const accounts = await markSavedAccountExpiredById(record.id, currentToken);
      return json(
        {
          ok: false,
          code: "SESSION_EXPIRED",
          expiredId: record.id,
          error: `账号「${record.nickname}」的登录态已过期，请使用官方窗口或 Cookie 重新登录`,
          accounts,
        },
        { status: 401 },
      );
    }
    const accounts = await listSavedAccounts(currentToken);
    return json(
      {
        ok: false,
        code: "UPSTREAM_ERROR",
        error: userResult.error ?? `切换账号「${record.nickname}」失败，请稍后重试`,
        accounts,
      },
      { status: userResult.status >= 500 || userResult.status === 0 ? 502 : 400 },
    );
  }

  const user = extractData(userResult.data);
  const saved = await recordSavedAccount({
    token,
    userRaw: user,
    source: record.loginSource,
  });

  return json(
    {
      ok: true,
      user,
      activeId: saved.active?.id ?? record.id,
      accounts: saved.accounts,
    },
    {
      headers: {
        "Set-Cookie": setSessionCookie(token, new URL(request.url).protocol === "https:"),
      },
    },
  );
}

export async function DELETE(request: Request) {
  if (!isSameOriginLoopback(request)) {
    return json(
      { ok: false, error: "管理历史账号仅支持本机访问（localhost）" },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const clearAll = url.searchParams.get("all") === "1" || url.searchParams.get("all") === "true";
  const currentToken = getSessionToken(request);

  if (clearAll) {
    const accounts = await clearSavedAccounts();
    return json({ ok: true, cleared: true, accounts });
  }

  const id = (url.searchParams.get("id") || "").trim();
  if (!id) {
    return json({ ok: false, error: "缺少要移除的账号 ID" }, { status: 400 });
  }

  const result = await deleteSavedAccount(id, currentToken);
  return json({ ok: true, removed: result.removed, accounts: result.accounts });
}
