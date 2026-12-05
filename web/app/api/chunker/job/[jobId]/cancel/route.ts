import { hasLocalToolAccess, json, unauthorized } from "../../../../mcdev/_lib";
import { cancelJob, getJobStatus } from "../../../_engine";

export async function POST(
  request: Request,
  context: { params: Promise<{ jobId: string }> | { jobId: string } },
) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const { jobId } = await Promise.resolve(context.params);
  const cancelled = cancelJob(jobId);
  const job = getJobStatus(jobId);
  if (!job) {
    return json({ ok: false, error: "未找到该转换任务" }, { status: 404 });
  }
  return json({ ok: true, cancelled, job });
}
