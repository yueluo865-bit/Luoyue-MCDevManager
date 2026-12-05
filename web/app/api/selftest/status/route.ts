import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { getSelfTestStatus } from "../_engine";

export async function GET(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const status = await getSelfTestStatus();
  return json({ ok: true, status });
}
