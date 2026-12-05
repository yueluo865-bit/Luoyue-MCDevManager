import {
  extractData,
  getSessionToken,
  json,
  mcDevGet,
  unauthorized,
} from "../../mcdev/_lib";

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const userResult = await mcDevGet(token, "users/me");
  if (!userResult.ok) {
    return json(
      {
        ok: false,
        error: userResult.error ?? "登录态已过期，请重新登录",
      },
      { status: 401 },
    );
  }

  return json({
    ok: true,
    user: extractData(userResult.data),
  });
}
