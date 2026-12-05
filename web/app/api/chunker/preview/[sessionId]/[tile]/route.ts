import { readFile } from "node:fs/promises";
import { hasLocalToolAccess, unauthorized } from "../../../../mcdev/_lib";
import { resolvePreviewTilePath } from "../../../_engine";

export async function GET(
  request: Request,
  context: { params: Promise<{ sessionId: string; tile: string }> | { sessionId: string; tile: string } },
) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const { sessionId, tile } = await Promise.resolve(context.params);
  const filePath = resolvePreviewTilePath(sessionId, tile);
  if (!filePath) {
    return new Response("Not found", { status: 404 });
  }

  try {
    const buffer = await readFile(filePath);
    return new Response(buffer, {
      status: 200,
      headers: {
        "content-type": "image/png",
        "cache-control": "private, max-age=300",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
