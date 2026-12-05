import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { revealSelfTestBuild } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const body = (await request.json().catch(() => ({}))) as { buildId?: string };
  if (!body.buildId) {
    return json({ ok: false, error: "缺少 buildId" }, { status: 400 });
  }
  const result = await revealSelfTestBuild(body.buildId);
  if (!result.ok) {
    return json({ ok: false, error: result.error || "无法打开文件管理器" }, { status: 400 });
  }
  return json({ ok: true, path: result.path });
}
