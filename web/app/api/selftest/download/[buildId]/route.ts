import { readFile } from "node:fs/promises";
import { hasLocalToolAccess, json, unauthorized } from "../../../mcdev/_lib";
import { getSelfTestDownloadInfo } from "../../_engine";

export async function GET(
  request: Request,
  context: { params: Promise<{ buildId: string }> | { buildId: string } },
) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const { buildId } = await Promise.resolve(context.params);
  const info = getSelfTestDownloadInfo(buildId);
  if (!info) {
    return json({ ok: false, error: "自测包不存在或已过期" }, { status: 404 });
  }

  try {
    const buffer = await readFile(info.outputPath);
    const asciiFallback = info.outputName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    const encodedName = encodeURIComponent(info.outputName);
    return new Response(buffer, {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`,
        "content-length": String(buffer.length),
        "cache-control": "no-store",
      },
    });
  } catch {
    return json({ ok: false, error: "读取自测包文件失败" }, { status: 500 });
  }
}
