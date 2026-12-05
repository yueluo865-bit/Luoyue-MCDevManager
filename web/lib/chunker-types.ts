export type ChunkerPlatform = "JAVA" | "BEDROCK";
export type ChunkerDimension = string;

export const VANILLA_DIMENSIONS = [
  "minecraft:overworld",
  "minecraft:the_nether",
  "minecraft:the_end",
] as const;

export const LEGACY_DIMENSIONS = ["OVERWORLD", "NETHER", "THE_END"] as const;

export const CHUNKER_DIMENSIONS: string[] = [...VANILLA_DIMENSIONS];

const LEGACY_TO_MODERN_DIM: Record<string, string> = {
  OVERWORLD: "minecraft:overworld",
  NETHER: "minecraft:the_nether",
  THE_END: "minecraft:the_end",
  "0": "minecraft:overworld",
  "1": "minecraft:the_nether",
  "2": "minecraft:the_end",
  "minecraft:overworld": "minecraft:overworld",
  "minecraft:the_nether": "minecraft:the_nether",
  "minecraft:the_end": "minecraft:the_end",
  overworld: "minecraft:overworld",
  the_nether: "minecraft:the_nether",
  nether: "minecraft:the_nether",
  the_end: "minecraft:the_end",
};

const MODERN_TO_LEGACY_DIM: Record<string, string> = {
  "minecraft:overworld": "OVERWORLD",
  "minecraft:the_nether": "NETHER",
  "minecraft:the_end": "THE_END",
  OVERWORLD: "OVERWORLD",
  NETHER: "NETHER",
  THE_END: "THE_END",
};

export function toModernDimensionId(dim: string): string {
  const trimmed = dim.trim();
  return LEGACY_TO_MODERN_DIM[trimmed] ?? LEGACY_TO_MODERN_DIM[trimmed.toUpperCase()] ?? trimmed;
}

export function toLegacyDimensionEnum(dim: string): string | null {
  const modern = toModernDimensionId(dim);
  return MODERN_TO_LEGACY_DIM[modern] ?? null;
}

export function formatDimensionLabel(dim: string): string {
  const modern = toModernDimensionId(dim);
  if (modern === "minecraft:overworld") return "主世界";
  if (modern === "minecraft:the_nether") return "下界";
  if (modern === "minecraft:the_end") return "末地";
  return modern.replace(/^minecraft:/, "");
}

export function isModernChunkerVersion(version: string): boolean {
  const match = version.match(/^(\d+)\.(\d+)/);
  if (!match) return true;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 17);
}

export interface ChunkerWriterOption {
  id: string;
  version: string;
  type: ChunkerPlatform;
}

export interface ChunkerEngineStatus {
  available: boolean;
  version: string;
  jarPath: string;
  jarSource?: string;
  javaPath: string;
  javaArch: string;
  mode: "jar" | "cli" | "unavailable";
  platform: string;
  osLabel: string;
  fileManagerLabel: string;
  canPickNative: boolean;
  supportsModernSchema: boolean;
  jreInstalled?: boolean;
  jarInstalled?: boolean;
  installedBytes?: number;
  abiSupported?: boolean;
  maxHeapMb?: number;
  error?: string;
}

export interface LocalMinecraftWorld {
  name: string;
  path: string;
  source: string;
  modifiedAt: string;
  editionHint: "JAVA" | "BEDROCK" | "UNKNOWN";
}

export interface ChunkerPruningRegion {
  minChunkX: number;
  minChunkZ: number;
  maxChunkX: number;
  maxChunkZ: number;
}

export interface ChunkerPruningConfig {
  include: boolean;
  regions: ChunkerPruningRegion[];
}

export type ChunkerDimensionMapping = Record<string, string | null | undefined>;
export type ChunkerPruningByDimension = Record<string, ChunkerPruningConfig | undefined>;

export interface ChunkerConverterSettings {
  copyNbt: boolean;
  skipMaps: boolean;
  skipLootTables: boolean;
  skipItemConversion: boolean;
  skipBlockConnections: boolean;
  enableCompact: boolean;
  discardEmptyChunks: boolean;
  preventYBiomeBlending: boolean;
  customIdentifiers: boolean;
}

export const DEFAULT_CONVERTER_SETTINGS: ChunkerConverterSettings = {
  copyNbt: false,
  skipMaps: false,
  skipLootTables: false,
  skipItemConversion: false,
  skipBlockConnections: false,
  enableCompact: true,
  discardEmptyChunks: false,
  preventYBiomeBlending: false,
  customIdentifiers: true,
};

export interface ChunkerSettingField {
  name: string;
  type: string;
  value: unknown;
  description?: string;
  category?: string;
  options?: string[];
}

export interface ChunkerDimensionSummary {
  dimension: string;
  regionCount: number;
  minRegionX?: number;
  maxRegionX?: number;
  minRegionZ?: number;
  maxRegionZ?: number;
}

export interface ChunkerInspectResult {
  sessionId: string;
  sourceLabel: string;
  sourceMode: "upload" | "local";
  inputPath: string;
  detected: ChunkerWriterOption;
  warnings?: string;
  writers: ChunkerWriterOption[];
  worldName: string;
  dimensions: ChunkerDimensionSummary[];
  settingsValues: Record<string, unknown>;
  settingsCatalog: Record<string, ChunkerSettingField[]>;
  mapCount: number;
}

export interface ChunkerPreviewTile {
  dimension: string;
  rx: number;
  rz: number;
  url: string;
}

export interface ChunkerPreviewResult {
  sessionId: string;
  dimensions: Array<{
    dimension: string;
    tileCount: number;
    minRx: number;
    maxRx: number;
    minRz: number;
    maxRz: number;
  }>;
  tiles: ChunkerPreviewTile[];
}

export interface ChunkerJobStatus {
  jobId: string;
  sessionId: string;
  status: "queued" | "running" | "packaging" | "done" | "error" | "cancelled";
  percentage: number;
  stateName: string;
  sourceLabel: string;
  sourceVersion: string;
  outputType: string;
  outputLabel: string;
  archiveName?: string;
  archiveSize?: number;
  downloadUrl?: string;
  localOutputPath?: string;
  canRevealInFinder?: boolean;
  fileManagerLabel?: string;
  warnings?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

export const POPULAR_BEDROCK_IDS = [
  "BEDROCK_R26_60",
  "BEDROCK_R26_30",
  "BEDROCK_R26",
  "BEDROCK_R21_130",
  "BEDROCK_R21_100",
  "BEDROCK_R21_70",
  "BEDROCK_R20_80",
  "BEDROCK_R19_80",
];

export const POPULAR_JAVA_IDS = [
  "JAVA_26_3",
  "JAVA_26_2",
  "JAVA_26_1",
  "JAVA_1_21_11",
  "JAVA_1_21_4",
  "JAVA_1_20_4",
  "JAVA_1_16_5",
  "JAVA_1_12_2",
];

export const DEFAULT_CHUNKER_WRITERS: ChunkerWriterOption[] = [
  { id: "JAVA_1_8_8", version: "1.8.8", type: "JAVA" },
  { id: "JAVA_1_9", version: "1.9.0", type: "JAVA" },
  { id: "JAVA_1_9_1", version: "1.9.1", type: "JAVA" },
  { id: "JAVA_1_9_2", version: "1.9.2", type: "JAVA" },
  { id: "JAVA_1_9_3", version: "1.9.3", type: "JAVA" },
  { id: "JAVA_1_9_4", version: "1.9.4", type: "JAVA" },
  { id: "JAVA_1_10", version: "1.10.0", type: "JAVA" },
  { id: "JAVA_1_10_1", version: "1.10.1", type: "JAVA" },
  { id: "JAVA_1_10_2", version: "1.10.2", type: "JAVA" },
  { id: "JAVA_1_11", version: "1.11.0", type: "JAVA" },
  { id: "JAVA_1_11_1", version: "1.11.1", type: "JAVA" },
  { id: "JAVA_1_11_2", version: "1.11.2", type: "JAVA" },
  { id: "JAVA_1_12", version: "1.12.0", type: "JAVA" },
  { id: "JAVA_1_12_1", version: "1.12.1", type: "JAVA" },
  { id: "JAVA_1_12_2", version: "1.12.2", type: "JAVA" },
  { id: "JAVA_1_13", version: "1.13.0", type: "JAVA" },
  { id: "JAVA_1_13_1", version: "1.13.1", type: "JAVA" },
  { id: "JAVA_1_13_2", version: "1.13.2", type: "JAVA" },
  { id: "JAVA_1_14", version: "1.14.0", type: "JAVA" },
  { id: "JAVA_1_14_1", version: "1.14.1", type: "JAVA" },
  { id: "JAVA_1_14_2", version: "1.14.2", type: "JAVA" },
  { id: "JAVA_1_14_3", version: "1.14.3", type: "JAVA" },
  { id: "JAVA_1_14_4", version: "1.14.4", type: "JAVA" },
  { id: "JAVA_1_15", version: "1.15.0", type: "JAVA" },
  { id: "JAVA_1_15_1", version: "1.15.1", type: "JAVA" },
  { id: "JAVA_1_15_2", version: "1.15.2", type: "JAVA" },
  { id: "JAVA_1_16", version: "1.16.0", type: "JAVA" },
  { id: "JAVA_1_16_1", version: "1.16.1", type: "JAVA" },
  { id: "JAVA_1_16_2", version: "1.16.2", type: "JAVA" },
  { id: "JAVA_1_16_3", version: "1.16.3", type: "JAVA" },
  { id: "JAVA_1_16_4", version: "1.16.4", type: "JAVA" },
  { id: "JAVA_1_16_5", version: "1.16.5", type: "JAVA" },
  { id: "JAVA_1_17", version: "1.17.0", type: "JAVA" },
  { id: "JAVA_1_17_1", version: "1.17.1", type: "JAVA" },
  { id: "JAVA_1_18", version: "1.18.0", type: "JAVA" },
  { id: "JAVA_1_18_1", version: "1.18.1", type: "JAVA" },
  { id: "JAVA_1_18_2", version: "1.18.2", type: "JAVA" },
  { id: "JAVA_1_19", version: "1.19.0", type: "JAVA" },
  { id: "JAVA_1_19_1", version: "1.19.1", type: "JAVA" },
  { id: "JAVA_1_19_2", version: "1.19.2", type: "JAVA" },
  { id: "JAVA_1_19_3", version: "1.19.3", type: "JAVA" },
  { id: "JAVA_1_19_4", version: "1.19.4", type: "JAVA" },
  { id: "JAVA_1_20", version: "1.20.0", type: "JAVA" },
  { id: "JAVA_1_20_1", version: "1.20.1", type: "JAVA" },
  { id: "JAVA_1_20_2", version: "1.20.2", type: "JAVA" },
  { id: "JAVA_1_20_3", version: "1.20.3", type: "JAVA" },
  { id: "JAVA_1_20_4", version: "1.20.4", type: "JAVA" },
  { id: "JAVA_1_20_5", version: "1.20.5", type: "JAVA" },
  { id: "JAVA_1_20_6", version: "1.20.6", type: "JAVA" },
  { id: "JAVA_1_21", version: "1.21.0", type: "JAVA" },
  { id: "JAVA_1_21_1", version: "1.21.1", type: "JAVA" },
  { id: "JAVA_1_21_2", version: "1.21.2", type: "JAVA" },
  { id: "JAVA_1_21_3", version: "1.21.3", type: "JAVA" },
  { id: "JAVA_1_21_4", version: "1.21.4", type: "JAVA" },
  { id: "JAVA_1_21_5", version: "1.21.5", type: "JAVA" },
  { id: "JAVA_1_21_6", version: "1.21.6", type: "JAVA" },
  { id: "JAVA_1_21_7", version: "1.21.7", type: "JAVA" },
  { id: "JAVA_1_21_8", version: "1.21.8", type: "JAVA" },
  { id: "JAVA_1_21_9", version: "1.21.9", type: "JAVA" },
  { id: "JAVA_1_21_10", version: "1.21.10", type: "JAVA" },
  { id: "JAVA_1_21_11", version: "1.21.11", type: "JAVA" },
  { id: "JAVA_26_1", version: "26.1.0", type: "JAVA" },
  { id: "JAVA_26_1_1", version: "26.1.1", type: "JAVA" },
  { id: "JAVA_26_1_2", version: "26.1.2", type: "JAVA" },
  { id: "JAVA_26_2", version: "26.2.0", type: "JAVA" },
  { id: "JAVA_26_3", version: "26.3.0", type: "JAVA" },
  { id: "BEDROCK_R12", version: "1.12.0", type: "BEDROCK" },
  { id: "BEDROCK_R13", version: "1.13.0", type: "BEDROCK" },
  { id: "BEDROCK_R14", version: "1.14.0", type: "BEDROCK" },
  { id: "BEDROCK_R14_20", version: "1.14.20", type: "BEDROCK" },
  { id: "BEDROCK_R14_30", version: "1.14.30", type: "BEDROCK" },
  { id: "BEDROCK_R14_60", version: "1.14.60", type: "BEDROCK" },
  { id: "BEDROCK_R16", version: "1.16.0", type: "BEDROCK" },
  { id: "BEDROCK_R16_20", version: "1.16.20", type: "BEDROCK" },
  { id: "BEDROCK_R16_40", version: "1.16.40", type: "BEDROCK" },
  { id: "BEDROCK_R16_100", version: "1.16.100", type: "BEDROCK" },
  { id: "BEDROCK_R16_200", version: "1.16.200", type: "BEDROCK" },
  { id: "BEDROCK_R16_210", version: "1.16.210", type: "BEDROCK" },
  { id: "BEDROCK_R16_220", version: "1.16.220", type: "BEDROCK" },
  { id: "BEDROCK_R17", version: "1.17.0", type: "BEDROCK" },
  { id: "BEDROCK_R17_10", version: "1.17.10", type: "BEDROCK" },
  { id: "BEDROCK_R17_30", version: "1.17.30", type: "BEDROCK" },
  { id: "BEDROCK_R17_40", version: "1.17.40", type: "BEDROCK" },
  { id: "BEDROCK_R18", version: "1.18.0", type: "BEDROCK" },
  { id: "BEDROCK_R18_10", version: "1.18.10", type: "BEDROCK" },
  { id: "BEDROCK_R18_30", version: "1.18.30", type: "BEDROCK" },
  { id: "BEDROCK_R19", version: "1.19.0", type: "BEDROCK" },
  { id: "BEDROCK_R19_10", version: "1.19.10", type: "BEDROCK" },
  { id: "BEDROCK_R19_20", version: "1.19.20", type: "BEDROCK" },
  { id: "BEDROCK_R19_30", version: "1.19.30", type: "BEDROCK" },
  { id: "BEDROCK_R19_40", version: "1.19.40", type: "BEDROCK" },
  { id: "BEDROCK_R19_50", version: "1.19.50", type: "BEDROCK" },
  { id: "BEDROCK_R19_60", version: "1.19.60", type: "BEDROCK" },
  { id: "BEDROCK_R19_70", version: "1.19.70", type: "BEDROCK" },
  { id: "BEDROCK_R19_80", version: "1.19.80", type: "BEDROCK" },
  { id: "BEDROCK_R20", version: "1.20.0", type: "BEDROCK" },
  { id: "BEDROCK_R20_10", version: "1.20.10", type: "BEDROCK" },
  { id: "BEDROCK_R20_30", version: "1.20.30", type: "BEDROCK" },
  { id: "BEDROCK_R20_40", version: "1.20.40", type: "BEDROCK" },
  { id: "BEDROCK_R20_50", version: "1.20.50", type: "BEDROCK" },
  { id: "BEDROCK_R20_60", version: "1.20.60", type: "BEDROCK" },
  { id: "BEDROCK_R20_70", version: "1.20.70", type: "BEDROCK" },
  { id: "BEDROCK_R20_80", version: "1.20.80", type: "BEDROCK" },
  { id: "BEDROCK_R21", version: "1.21.0", type: "BEDROCK" },
  { id: "BEDROCK_R21_20", version: "1.21.20", type: "BEDROCK" },
  { id: "BEDROCK_R21_30", version: "1.21.30", type: "BEDROCK" },
  { id: "BEDROCK_R21_40", version: "1.21.40", type: "BEDROCK" },
  { id: "BEDROCK_R21_50", version: "1.21.50", type: "BEDROCK" },
  { id: "BEDROCK_R21_60", version: "1.21.60", type: "BEDROCK" },
  { id: "BEDROCK_R21_70", version: "1.21.70", type: "BEDROCK" },
  { id: "BEDROCK_R21_80", version: "1.21.80", type: "BEDROCK" },
  { id: "BEDROCK_R21_90", version: "1.21.90", type: "BEDROCK" },
  { id: "BEDROCK_R21_93", version: "1.21.93", type: "BEDROCK" },
  { id: "BEDROCK_R21_100", version: "1.21.100", type: "BEDROCK" },
  { id: "BEDROCK_R21_110", version: "1.21.110", type: "BEDROCK" },
  { id: "BEDROCK_R21_120", version: "1.21.120", type: "BEDROCK" },
  { id: "BEDROCK_R21_130", version: "1.21.130", type: "BEDROCK" },
  { id: "BEDROCK_R26", version: "1.26.0", type: "BEDROCK" },
  { id: "BEDROCK_R26_10", version: "1.26.10", type: "BEDROCK" },
  { id: "BEDROCK_R26_20", version: "1.26.20", type: "BEDROCK" },
  { id: "BEDROCK_R26_30", version: "1.26.30", type: "BEDROCK" },
  { id: "BEDROCK_R26_40", version: "1.26.40", type: "BEDROCK" },
  { id: "BEDROCK_R26_50", version: "1.26.50", type: "BEDROCK" },
  { id: "BEDROCK_R26_60", version: "1.26.60", type: "BEDROCK" },
];

export function isBedrockWriterId(outputType: string): boolean {
  return outputType.toUpperCase().startsWith("BEDROCK");
}

export function formatWriterLabel(writer: Pick<ChunkerWriterOption, "type" | "version">): string {
  return `${writer.type === "BEDROCK" ? "基岩版 Bedrock" : "Java 版"} ${writer.version}`;
}

export function formatByteSize(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "--";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function pickSuggestedTargetWriter(
  detected: ChunkerWriterOption,
  writers: ChunkerWriterOption[],
): ChunkerWriterOption {
  const targetPlatform: ChunkerPlatform = detected.type === "JAVA" ? "BEDROCK" : "JAVA";
  const samePlatformList = writers.filter((writer) => writer.type === targetPlatform);
  if (samePlatformList.length) {
    return samePlatformList[samePlatformList.length - 1];
  }
  return writers[writers.length - 1] ?? DEFAULT_CHUNKER_WRITERS[DEFAULT_CHUNKER_WRITERS.length - 1];
}

function sanitizeRegions(regions?: ChunkerPruningRegion[]): ChunkerPruningRegion[] {
  return (regions ?? [])
    .filter(
      (r) =>
        Number.isFinite(r.minChunkX) &&
        Number.isFinite(r.minChunkZ) &&
        Number.isFinite(r.maxChunkX) &&
        Number.isFinite(r.maxChunkZ),
    )
    .map((r) => ({
      minChunkX: Math.trunc(Math.min(r.minChunkX, r.maxChunkX)),
      minChunkZ: Math.trunc(Math.min(r.minChunkZ, r.maxChunkZ)),
      maxChunkX: Math.trunc(Math.max(r.minChunkX, r.maxChunkX)),
      maxChunkZ: Math.trunc(Math.max(r.minChunkZ, r.maxChunkZ)),
    }));
}

export function buildPruningListPayload(
  pruning?: ChunkerPruningByDimension,
  modernSchema = true,
): { configs: Record<string, ChunkerPruningConfig> | ChunkerPruningConfig[] } | undefined {
  if (!pruning) return undefined;
  const entries = Object.entries(pruning).filter(([, cfg]) => (cfg?.regions?.length ?? 0) > 0);
  if (!entries.length) return undefined;

  if (modernSchema) {
    const configs: Record<string, ChunkerPruningConfig> = {};
    for (const [dim, cfg] of entries) {
      const regions = sanitizeRegions(cfg?.regions);
      if (regions.length) {
        configs[toModernDimensionId(dim)] = {
          include: Boolean(cfg?.include),
          regions,
        };
      }
    }
    return Object.keys(configs).length ? { configs } : undefined;
  }

  // Legacy Chunker <= 1.16 positional array [OVERWORLD, NETHER, THE_END]
  const byModern = new Map<string, ChunkerPruningConfig>();
  for (const [dim, cfg] of entries) {
    const regions = sanitizeRegions(cfg?.regions);
    if (regions.length) {
      byModern.set(toModernDimensionId(dim), {
        include: Boolean(cfg?.include),
        regions,
      });
    }
  }
  return {
    configs: VANILLA_DIMENSIONS.map((dim) => byModern.get(dim) ?? { include: false, regions: [] }),
  };
}

export function normalizeDimensionMapping(
  mapping?: ChunkerDimensionMapping,
  modernSchema = true,
): Record<string, string> | undefined {
  if (!mapping) return undefined;
  const out: Record<string, string> = {};
  for (const [sourceDim, targetDim] of Object.entries(mapping)) {
    if (!targetDim) continue;
    if (modernSchema) {
      out[toModernDimensionId(sourceDim)] = toModernDimensionId(targetDim);
    } else {
      const src = toLegacyDimensionEnum(sourceDim);
      const dst = toLegacyDimensionEnum(targetDim);
      if (src && dst) out[src] = dst;
    }
  }
  return out;
}

export function parseBlockMappingsJson(raw: string):
  | { ok: true; value?: Record<string, unknown> }
  | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: '自定义方块映射必须是 JSON 对象（例如 {"identifiers": [...]}）' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (error) {
    return {
      ok: false,
      error: `方块映射 JSON 语法错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export function parseBiomeMappingsJson(raw: string):
  | { ok: true; value?: Record<string, string> }
  | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: '生物群系映射必须是键值对象（例如 {"minecraft:plains": "minecraft:cherry_grove"}）' };
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v !== "string" || !k.trim() || !v.trim()) {
        return { ok: false, error: "生物群系映射的键与值都必须为非空字符串" };
      }
      out[k.trim()] = v.trim();
    }
    return { ok: true, value: Object.keys(out).length ? out : undefined };
  } catch (error) {
    return {
      ok: false,
      error: `生物群系映射 JSON 语法错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export function parseCustomDimensionsJson(raw: string):
  | { ok: true; value?: Record<string, unknown> }
  | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: '自定义维度必须是 JSON 对象（例如 {"dimensions": [...]}）' };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch (error) {
    return {
      ok: false,
      error: `自定义维度 JSON 语法错误：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export function translateChunkerState(stateName?: string): string {
  const raw = (stateName || "").trim();
  if (!raw) return "正在处理世界数据…";
  const lower = raw.toLowerCase();
  if (lower.includes("reading level")) return `读取世界元数据（${raw}）`;
  if (lower.includes("reading world")) return `读取维度区块（${raw}）`;
  if (lower.includes("converting")) return `转换方块与实体（${raw}）`;
  if (lower.includes("writing")) return `写入目标存档（${raw}）`;
  if (lower.includes("compacting")) return `压缩 LevelDB 数据库（${raw}）`;
  if (lower.includes("flushing") || lower.includes("saving")) return `刷盘与封存存档（${raw}）`;
  if (lower.includes("preview")) return `渲染 2D 区块预览（${raw}）`;
  return raw;
}

export const SAMPLE_BLOCK_MAPPINGS_JSON = `{
  "identifiers": [
    {
      "old_identifier": "minecraft:stone",
      "new_identifier": "minecraft:cobblestone"
    }
  ]
}`;

export const SAMPLE_BIOME_MAPPINGS_JSON = `{
  "minecraft:plains": "minecraft:cherry_grove"
}`;

export const SAMPLE_CUSTOM_DIMENSIONS_JSON = `{
  "dimensions": [
    {
      "identifier": "custom:sky_island",
      "biomeHeight": 384,
      "fallbackBiome": "minecraft:plains"
    }
  ]
}`;
