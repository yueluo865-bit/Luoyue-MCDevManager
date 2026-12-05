import { DEFAULT_CHUNKER_WRITERS } from "../../../../lib/chunker-types";
import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import { resolveChunkerEnvironment, scanLocalMinecraftSaves } from "../_engine";

export async function GET(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();

  const url = new URL(request.url);
  const force = url.searchParams.get("refresh") === "1";

  const [engine, localWorlds] = await Promise.all([
    resolveChunkerEnvironment(force),
    scanLocalMinecraftSaves(),
  ]);

  return json({
    ok: true,
    engine,
    writers: DEFAULT_CHUNKER_WRITERS,
    localWorlds,
  });
}
