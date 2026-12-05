import {
  extractData,
  json,
  mcDevGet,
  normalizeNtesSess,
  setSessionCookie,
} from "../../mcdev/_lib";

export async function POST(request: Request) {
  let payload: { cookie?: unknown };

  try {
    payload = (await request.json()) as { cookie?: unknown };
  } catch {
    return json({ ok: false, error: "请求体不是有效 JSON" }, { status: 400 });
  }

  const token = normalizeNtesSess(payload.cookie);
  if (!token) {
    return json({ ok: false, error: "请粘贴自己的 NTES_SESS 或完整 Cookie" }, { status: 400 });
  }

  const userResult = await mcDevGet(token, "users/me");
  if (!userResult.ok) {
    return json(
      {
        ok: false,
        error: userResult.error ?? "Cookie 校验失败，请确认登录态没有过期",
      },
      { status: userResult.status === 401 ? 401 : 400 },
    );
  }

  return json(
    {
      ok: true,
      user: extractData(userResult.data),
    },
    {
      headers: {
        "Set-Cookie": setSessionCookie(token, new URL(request.url).protocol === "https:"),
      },
    },
  );
}
