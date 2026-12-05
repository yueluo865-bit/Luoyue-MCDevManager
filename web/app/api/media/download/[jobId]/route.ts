import { readFile, stat } from "node:fs/promises";
import { hasLocalToolAccess, json } from "../../../mcdev/_lib";
import { getStoredMediaJob } from "../../_engine";

export async function GET(
  request: Request,
  context: { params: Promise<{ jobId: string }> },
) {
  if (!hasLocalToolAccess(request)) {
    return json({ ok: false, error: "仅允许本机下载处理结果" }, { status: 403 });
  }

  const { jobId } = await context.params;
  const job = await getStoredMediaJob(jobId);
  if (!job) {
    return json({ ok: false, error: "产物文件已过期或已被清理，请重新生成" }, { status: 404 });
  }

  const url = new URL(request.url);
  const inlinePreview = url.searchParams.get("preview") === "1";
  const fileStat = await stat(job.outputPath);
  const total = fileStat.size;
  const buffer = await readFile(job.outputPath);
  const encodedName = encodeURIComponent(job.outputName);
  const disposition = inlinePreview
    ? `inline; filename*=UTF-8''${encodedName}`
    : `attachment; filename*=UTF-8''${encodedName}`;

  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const match = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < total) {
        const chunk = buffer.subarray(start, end + 1);
        return new Response(chunk, {
          status: 206,
          headers: {
            "Content-Type": job.mimeType,
            "Content-Disposition": disposition,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${total}`,
            "Content-Length": String(chunk.length),
            "Cache-Control": "no-store",
          },
        });
      }
    }
  }

  return new Response(buffer, {
    status: 200,
    headers: {
      "Content-Type": job.mimeType,
      "Content-Disposition": disposition,
      "Accept-Ranges": "bytes",
      "Content-Length": String(total),
      "Cache-Control": "no-store",
    },
  });
}
