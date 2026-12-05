import type {
  ChunkerConverterSettings,
  ChunkerDimensionMapping,
  ChunkerPruningByDimension,
} from "../../../../lib/chunker-types";
import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { startConversionJob } from "../_engine";

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  try {
    const body = (await request.json()) as {
      sessionId?: string;
      outputType?: string;
      localOutputDir?: string;
      dimensionMapping?: ChunkerDimensionMapping;
      pruning?: ChunkerPruningByDimension;
      nbtSettings?: Record<string, unknown>;
      converterSettings?: Partial<ChunkerConverterSettings>;
      mappingsJson?: string;
      biomeMappingsJson?: string;
      customDimensionsJson?: string;
    };

    if (!body.sessionId || !body.outputType) {
      return json({ ok: false, error: "缺少存档会话 ID 或目标版本格式" }, { status: 400 });
    }

    const job = await startConversionJob({
      sessionId: body.sessionId,
      outputType: body.outputType,
      localOutputDir: body.localOutputDir,
      dimensionMapping: body.dimensionMapping,
      pruning: body.pruning,
      nbtSettings: body.nbtSettings,
      converterSettings: body.converterSettings,
      mappingsJson: body.mappingsJson,
      biomeMappingsJson: body.biomeMappingsJson,
      customDimensionsJson: body.customDimensionsJson,
    });

    return json({ ok: true, job });
  } catch (error) {
    return json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "启动世界转换失败",
      },
      { status: 400 },
    );
  }
}
