import { json, setSessionCookie } from "../../mcdev/_lib";
import { loginWithPassword } from "../../mcdev/_netease-login";
import { recordSavedAccountSafe } from "../../../../lib/saved-accounts-store";

export async function POST(request: Request) {
  let payload: { email?: unknown; password?: unknown };

  try {
    payload = (await request.json()) as { email?: unknown; password?: unknown };
  } catch {
    return json({ ok: false, error: "请求体不是有效 JSON" }, { status: 400 });
  }

  const email = typeof payload.email === "string" ? payload.email.trim() : "";
  const password = typeof payload.password === "string" ? payload.password : "";
  if (!email || !password) {
    return json({ ok: false, error: "请输入网易邮箱和密码" }, { status: 400 });
  }

  try {
    const login = await loginWithPassword(email, password);
    const accounts = await recordSavedAccountSafe({
      token: login.token,
      userRaw: login.user,
      source: "password",
    });
    return json(
      {
        ok: true,
        user: login.user,
        accounts,
      },
      {
        headers: {
          "Set-Cookie": setSessionCookie(login.token, new URL(request.url).protocol === "https:"),
        },
      },
    );
  } catch (error) {
    return json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "账号密码登录失败",
      },
      { status: 400 },
    );
  }
}
