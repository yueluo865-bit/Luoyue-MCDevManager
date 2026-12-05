import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { pickLocalPathWithFinder } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  let mode: "folder" | "archive" | "outputDir" = "folder";
  try {
    const body = (await request.json()) as { mode?: string };
    if (body.mode === "archive" || body.mode === "outputDir" || body.mode === "folder") {
      mode = body.mode;
    }
  } catch {
    // default to folder
  }

  const result = await pickLocalPathWithFinder(mode);
  if (result.error) {
    return json({ ok: false, error: result.error }, { status: 400 });
  }
  return json({
    ok: true,
    cancelled: result.cancelled,
    path: result.path ?? "",
  });
}
