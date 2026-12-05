import type { SelfTestPackageKindInput, SelfTestUuidMode } from "../../../../lib/selftest-types";
import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { runSelfTestPackage } from "../_engine";

function parseUuidMode(raw?: string | null): SelfTestUuidMode {
  const lower = (raw || "random").trim().toLowerCase();
  if (lower === "keep" || lower === "custom" || lower === "random") return lower;
  return "random";
}

function parsePackageKind(raw?: string | null): SelfTestPackageKindInput {
  const lower = (raw || "auto").trim().toLowerCase();
  if (lower === "map" || lower === "mod" || lower === "texture") return lower;
  return "auto";
}

function parseBool(raw?: unknown): boolean {
  if (typeof raw === "boolean") return raw;
  const text = String(raw || "").trim().toLowerCase();
  return text === "1" || text === "true" || text === "yes";
}

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return json({ ok: false, error: "请选择地图 / 模组 / 材质压缩包。" }, { status: 400 });
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const build = await runSelfTestPackage({
        sourceBuffer: buffer,
        sourceFileName: file.name,
        packageKind: parsePackageKind(String(formData.get("packageKind") || "auto")),
        projectName: String(formData.get("projectName") || ""),
        uuidMode: parseUuidMode(String(formData.get("uuidMode") || "random")),
        projectId: String(formData.get("projectId") || ""),
        randomizeBp: parseBool(formData.get("randomizeBp")),
        randomizeRp: parseBool(formData.get("randomizeRp")),
        localOutputDir: String(formData.get("localOutputDir") || ""),
      });
      return json({ ok: true, build });
    }

    const body = (await request.json()) as {
      localZipPath?: string;
      packageKind?: string;
      projectName?: string;
      uuidMode?: string;
      projectId?: string;
      randomizeBp?: boolean;
      randomizeRp?: boolean;
      localOutputDir?: string;
    };

    const build = await runSelfTestPackage({
      localZipPath: body.localZipPath,
      packageKind: parsePackageKind(body.packageKind),
      projectName: body.projectName,
      uuidMode: parseUuidMode(body.uuidMode),
      projectId: body.projectId,
      randomizeBp: parseBool(body.randomizeBp),
      randomizeRp: parseBool(body.randomizeRp),
      localOutputDir: body.localOutputDir,
    });

    return json({ ok: true, build });
  } catch (error) {
    const err = error as Error & { detail?: string };
    return json(
      {
        ok: false,
        error: err.message || "打包失败，请检查压缩包结构。",
        detail: err.detail,
      },
      { status: 422 },
    );
  }
}
