import type {
  ChunkerDimensionMapping,
  ChunkerPruningByDimension,
} from "../../../../lib/chunker-types";
import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { generateWorldPreview } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  try {
    const body = (await request.json()) as {
      sessionId?: string;
      dimensionMapping?: ChunkerDimensionMapping;
      pruning?: ChunkerPruningByDimension;
    };
    if (!body.sessionId) {
      return json({ ok: false, error: "缺少 sessionId" }, { status: 400 });
    }
    const preview = await generateWorldPreview(body.sessionId, {
      dimensionMapping: body.dimensionMapping,
      pruning: body.pruning,
    });
    return json({ ok: true, preview });
  } catch (error) {
    return json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "生成 2D 世界预览失败",
      },
      { status: 400 },
    );
  }
}
