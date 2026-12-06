import {
  extractData,
  getSessionToken,
  json,
  mcDevGet,
  unauthorized,
} from "../../mcdev/_lib";
import {
  markSavedAccountExpiredByTokenSafe,
  recordSavedAccountSafe,
} from "../../../../lib/saved-accounts-store";

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const userResult = await mcDevGet(token, "users/me");
  if (!userResult.ok) {
    if (userResult.status === 401) {
      await markSavedAccountExpiredByTokenSafe(token);
    }
    return json(
      {
        ok: false,
        error: userResult.error ?? "登录态已过期，请重新登录",
      },
      { status: 401 },
    );
  }

  const user = extractData(userResult.data);
  // Keep already-signed-in users automatically captured into local account history on upgrade.
  await recordSavedAccountSafe({
    token,
    userRaw: user,
    source: "restored",
    refreshOnly: true,
  });

  return json({
    ok: true,
    user,
  });
}
