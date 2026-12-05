import { hasLocalToolAccess, json } from "../../mcdev/_lib";
import { getMediaEngineStatus } from "../_engine";

export async function GET(request: Request) {
  if (!hasLocalToolAccess(request)) {
    return json({ ok: false, error: "仅允许本机访问素材调整引擎" }, { status: 403 });
  }
  const url = new URL(request.url);
  const force = url.searchParams.get("refresh") === "1";
  const status = await getMediaEngineStatus(force);
  return json({ ok: true, ...status });
}
