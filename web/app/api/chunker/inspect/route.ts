import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { inspectWorldInput } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return json(
          { ok: false, error: "请选择要上传的 .zip / .mcworld / .mctemplate / .tar 存档文件" },
          { status: 400 },
        );
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const result = await inspectWorldInput({
        mode: "upload",
        uploadedFileName: file.name,
        uploadedBuffer: buffer,
      });
      return json({ ok: true, result });
    }

    const body = (await request.json()) as { inputPath?: string };
    const result = await inspectWorldInput({
      mode: "local",
      localPath: body.inputPath,
    });
    return json({ ok: true, result });
  } catch (error) {
    return json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "存档识别失败，请检查文件格式",
      },
      { status: 400 },
    );
  }
}
