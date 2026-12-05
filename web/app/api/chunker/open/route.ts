import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { revealJobInFinder } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const body = (await request.json().catch(() => ({}))) as { jobId?: string };
  if (!body.jobId) {
    return json({ ok: false, error: "缺少 jobId" }, { status: 400 });
  }
  const result = await revealJobInFinder(body.jobId);
  if (!result.ok) {
    return json({ ok: false, error: result.error ?? "打开访达失败" }, { status: 400 });
  }
  return json({ ok: true, path: result.path });
}
