import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { pickSelfTestPath } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  let mode: "zip" | "outputDir" = "zip";
  try {
    const body = (await request.json()) as { mode?: string };
    if (body.mode === "outputDir" || body.mode === "zip") mode = body.mode;
  } catch {
    // default
  }

  const result = await pickSelfTestPath(mode);
  if (result.error) {
    return json({ ok: false, error: result.error }, { status: 400 });
  }
  return json({ ok: true, cancelled: result.cancelled, path: result.path ?? "" });
}
