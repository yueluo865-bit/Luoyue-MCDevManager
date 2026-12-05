import { readFile } from "node:fs/promises";
import { hasLocalToolAccess, json, unauthorized } from "../../../../mcdev/_lib";
import { getJobDownloadInfo } from "../../../_engine";

export async function GET(
  request: Request,
  context: { params: Promise<{ jobId: string }> | { jobId: string } },
) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const { jobId } = await Promise.resolve(context.params);
  const info = getJobDownloadInfo(jobId);
  if (!info) {
    return json({ ok: false, error: "输出文件不存在或尚未完成" }, { status: 404 });
  }

  try {
    const buffer = await readFile(info.archivePath);
    const asciiFallback = info.archiveName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    const encodedName = encodeURIComponent(info.archiveName);
    const isMcworld = info.archiveName.toLowerCase().endsWith(".mcworld");

    return new Response(buffer, {
      status: 200,
      headers: {
        "content-type": isMcworld ? "application/octet-stream" : "application/zip",
        "content-disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
        "content-length": String(buffer.length),
        "cache-control": "no-store",
      },
    });
  } catch {
    return json({ ok: false, error: "读取输出压缩包失败" }, { status: 500 });
  }
}
