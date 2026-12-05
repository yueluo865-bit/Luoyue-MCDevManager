import type { MediaAdjustOptions } from "../../../../lib/media-studio-types";
import { hasLocalToolAccess, json } from "../../mcdev/_lib";
import { runMediaAdjustJob } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) {
    return json({ ok: false, error: "仅允许本机访问素材调整接口" }, { status: 403 });
  }

  try {
    const form = await request.formData();
    const fileEntry = form.get("file");
    const rawOptions = form.get("options");

    if (!(fileEntry instanceof File)) {
      return json({ ok: false, error: "请先选择要处理的图片或视频文件" }, { status: 400 });
    }
    if (typeof rawOptions !== "string" || !rawOptions.trim()) {
      return json({ ok: false, error: "缺少素材调整参数" }, { status: 400 });
    }

    let options: MediaAdjustOptions;
    try {
      options = JSON.parse(rawOptions) as MediaAdjustOptions;
    } catch {
      return json({ ok: false, error: "素材调整参数 JSON 无效" }, { status: 400 });
    }

    const buffer = Buffer.from(await fileEntry.arrayBuffer());
    const result = await runMediaAdjustJob({
      fileName: fileEntry.name || "media",
      mimeType: fileEntry.type || "",
      buffer,
      options,
    });

    return json({ ok: true, result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "素材处理失败，请重试";
    return json({ ok: false, error: message }, { status: 500 });
  }
}
