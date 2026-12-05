import { hasLocalToolAccess, json, unauthorized } from "../../../mcdev/_lib";
import { getJobStatus } from "../../_engine";

export async function GET(
  request: Request,
  context: { params: Promise<{ jobId: string }> | { jobId: string } },
) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const { jobId } = await Promise.resolve(context.params);
  const job = getJobStatus(jobId);
  if (!job) {
    return json({ ok: false, error: "未找到该转换任务（可能已过期）" }, { status: 404 });
  }
  return json({ ok: true, job });
}
