"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  FileArchive,
  FolderOpen,
  Layers,
  Loader2,
  Map as MapIcon,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Settings2,
  SlidersHorizontal,
  SquareCode,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  DEFAULT_CHUNKER_WRITERS,
  DEFAULT_CONVERTER_SETTINGS,
  formatByteSize,
  formatDimensionLabel,
  formatWriterLabel,
  isBedrockWriterId,
  parseBiomeMappingsJson,
  parseBlockMappingsJson,
  parseCustomDimensionsJson,
  pickSuggestedTargetWriter,
  POPULAR_BEDROCK_IDS,
  POPULAR_JAVA_IDS,
  SAMPLE_BIOME_MAPPINGS_JSON,
  SAMPLE_BLOCK_MAPPINGS_JSON,
  SAMPLE_CUSTOM_DIMENSIONS_JSON,
  VANILLA_DIMENSIONS,
  type ChunkerConverterSettings,
  type ChunkerDimension,
  type ChunkerDimensionMapping,
  type ChunkerEngineStatus,
  type ChunkerInspectResult,
  type ChunkerJobStatus,
  type ChunkerPlatform,
  type ChunkerPreviewResult,
  type ChunkerPruningByDimension,
  type ChunkerPruningRegion,
  type ChunkerWriterOption,
  type LocalMinecraftWorld,
} from "../../lib/chunker-types";
import { Panel } from "./dashboard-widgets";

type AdvancedTab = "world" | "preview" | "converter" | "mappings";

const GAME_MODE_OPTIONS = [
  { value: 0, label: "生存模式 (Survival)" },
  { value: 1, label: "创造模式 (Creative)" },
  { value: 2, label: "冒险模式 (Adventure)" },
  { value: 3, label: "旁观模式 (Spectator)" },
];

const DIFFICULTY_OPTIONS = [
  { value: 0, label: "和平 (Peaceful)" },
  { value: 1, label: "简单 (Easy)" },
  { value: 2, label: "普通 (Normal)" },
  { value: 3, label: "困难 (Hard)" },
];

const PLAYER_PERMISSIONS_OPTIONS = [
  { value: 0, label: "访客 (Visitor)" },
  { value: 1, label: "成员 (Member)" },
  { value: 2, label: "管理员 (Operator)" },
];

const WORLD_BOOL_SWITCHES: Array<{ key: string; label: string; desc: string }> = [
  { key: "commandsEnabled", label: "允许作弊 / 命令", desc: "开启游戏内指令执行权限" },
  { key: "keepinventory", label: "死亡不掉落", desc: "玩家死亡后保留背包物品与经验" },
  { key: "dodaylightcycle", label: "昼夜更替", desc: "关闭后时间将保持静止" },
  { key: "doweathercycle", label: "天气变化", desc: "关闭后不会自然下雨或雷暴" },
  { key: "mobgriefing", label: "生物破坏地形", desc: "控制苦力怕、末影人等是否破坏方块" },
  { key: "domobspawning", label: "自然生成生物", desc: "控制生物是否自然刷出" },
  { key: "showcoordinates", label: "显示坐标（基岩版）", desc: "在基岩版左上角直接显示坐标" },
  { key: "tntexplodes", label: "允许 TNT 爆炸", desc: "基岩版 TNT 爆炸规则" },
  { key: "hardcore", label: "极限模式", desc: "锁定困难难度且死亡无法重生" },
  { key: "ForceGameType", label: "强制默认游戏模式", desc: "玩家加入世界时重置为默认模式" },
];

const CONVERTER_SWITCH_ITEMS: Array<{
  key: keyof ChunkerConverterSettings;
  label: string;
  desc: string;
}> = [
  {
    key: "enableCompact",
    label: "基岩版 LevelDB 压缩优化",
    desc: "转换完成后压缩 LevelDB 存储，显著减小基岩版存档体积（推荐开启）",
  },
  {
    key: "customIdentifiers",
    label: "保留自定义命名空间标识符",
    desc: "保留模组/附加包中的非 minecraft: 自定义方块与物品 ID",
  },
  {
    key: "discardEmptyChunks",
    label: "丢弃全空区块",
    desc: "自动剔除只包含空气的空白区块，减少地图体积",
  },
  {
    key: "copyNbt",
    label: "保留原始 NBT（同平台）",
    desc: "同版本族转换（如 Java→Java / Bedrock→Bedrock）时保留额外 NBT 字段",
  },
  {
    key: "preventYBiomeBlending",
    label: "禁用 Y 轴 3D 生物群系混合",
    desc: "将垂直方向生物群系统一为地表群系，避免旧版兼容异常",
  },
  {
    key: "skipMaps",
    label: "跳过地图画物品",
    desc: "不转换世界中的自定义地图画（可加快大存档转换速度）",
  },
  {
    key: "skipLootTables",
    label: "跳过战利品表",
    desc: "不转换箱子与容器中的战利品表引用",
  },
  {
    key: "skipItemConversion",
    label: "跳过物品转换",
    desc: "不转换箱子、玩家背包与实体的物品栏内容",
  },
  {
    key: "skipBlockConnections",
    label: "跳过方块连接修复",
    desc: "跳过栅栏、玻璃板、楼梯、红石线等朝向连接重算（大幅提速）",
  },
];

function formatDuration(startedAt: number, finishedAt?: number): string {
  const ms = Math.max(0, (finishedAt ?? Date.now()) - startedAt);
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${mins} 分 ${rem} 秒`;
}

function PreviewCanvas({
  preview,
  dimension,
  pruning,
  onAddRegion,
}: {
  preview: ChunkerPreviewResult;
  dimension: ChunkerDimension;
  pruning: ChunkerPruningByDimension;
  onAddRegion: (dim: ChunkerDimension, region: ChunkerPruningRegion) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const [loadedTick, setLoadedTick] = useState(0);
  const [zoom, setZoom] = useState(0.5);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [tool, setTool] = useState<"pan" | "select">("pan");
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [selectionBox, setSelectionBox] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  const dimTiles = useMemo(
    () => preview.tiles.filter((tile) => tile.dimension === dimension),
    [preview.tiles, dimension],
  );

  const dimBounds = useMemo(
    () => preview.dimensions.find((item) => item.dimension === dimension),
    [preview.dimensions, dimension],
  );

  // Load region PNG tiles
  useEffect(() => {
    let alive = true;
    for (const tile of dimTiles) {
      if (imagesRef.current.has(tile.url)) continue;
      const img = new Image();
      img.onload = () => {
        if (!alive) return;
        imagesRef.current.set(tile.url, img);
        setLoadedTick((tick) => tick + 1);
      };
      img.src = tile.url;
    }
    return () => {
      alive = false;
    };
  }, [dimTiles]);

  // Fit viewport when dimension changes
  useEffect(() => {
    if (!dimBounds) return;
    const cols = Math.max(1, dimBounds.maxRx - dimBounds.minRx + 1);
    const rows = Math.max(1, dimBounds.maxRz - dimBounds.minRz + 1);
    const worldW = cols * 512;
    const worldH = rows * 512;
    const fit = Math.max(0.12, Math.min(1.5, Math.min(680 / worldW, 380 / worldH)));
    const centerBlockX = ((dimBounds.minRx + dimBounds.maxRx + 1) / 2) * 512;
    const centerBlockZ = ((dimBounds.minRz + dimBounds.maxRz + 1) / 2) * 512;
    setZoom(fit);
    setPan({ x: -centerBlockX * fit, y: -centerBlockZ * fit });
  }, [dimension, dimBounds]);

  // Draw canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#10141b";
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(width / 2 + pan.x, height / 2 + pan.y);
    ctx.scale(zoom, zoom);
    ctx.imageSmoothingEnabled = false;

    for (const tile of dimTiles) {
      const img = imagesRef.current.get(tile.url);
      if (img) {
        ctx.drawImage(img, tile.rx * 512, tile.rz * 512, 512, 512);
      } else {
        ctx.strokeStyle = "rgba(148, 163, 184, 0.25)";
        ctx.lineWidth = 2 / zoom;
        ctx.strokeRect(tile.rx * 512, tile.rz * 512, 512, 512);
      }
    }

    // Origin crosshair (0, 0)
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1.5 / zoom;
    ctx.beginPath();
    ctx.moveTo(-48 / zoom, 0);
    ctx.lineTo(48 / zoom, 0);
    ctx.moveTo(0, -48 / zoom);
    ctx.lineTo(0, 48 / zoom);
    ctx.stroke();

    // Draw saved pruning regions for this dimension
    const dimPruning = pruning[dimension];
    if (dimPruning?.regions?.length) {
      const fill = dimPruning.include ? "rgba(34, 197, 94, 0.24)" : "rgba(239, 68, 68, 0.24)";
      const stroke = dimPruning.include ? "#22c55e" : "#ef4444";
      ctx.fillStyle = fill;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2 / zoom;
      for (const region of dimPruning.regions) {
        const bx = region.minChunkX * 16;
        const bz = region.minChunkZ * 16;
        const bw = (region.maxChunkX - region.minChunkX + 1) * 16;
        const bh = (region.maxChunkZ - region.minChunkZ + 1) * 16;
        ctx.fillRect(bx, bz, bw, bh);
        ctx.strokeRect(bx, bz, bw, bh);
      }
    }

    // Active drag selection box
    if (selectionBox) {
      const rx = Math.min(selectionBox.x1, selectionBox.x2);
      const ry = Math.min(selectionBox.y1, selectionBox.y2);
      const rw = Math.abs(selectionBox.x2 - selectionBox.x1);
      const rh = Math.abs(selectionBox.y2 - selectionBox.y1);
      ctx.fillStyle = "rgba(59, 130, 246, 0.26)";
      ctx.strokeStyle = "#3b82f6";
      ctx.lineWidth = 2 / zoom;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    }

    ctx.restore();
  }, [dimTiles, loadedTick, pan, zoom, pruning, dimension, selectionBox]);

  function clientToWorld(clientX: number, clientY: number) {
    const canvas = canvasRef.current;
    if (!canvas) return { wx: 0, wz: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const cx = (clientX - rect.left) * scaleX;
    const cy = (clientY - rect.top) * scaleY;
    return {
      wx: (cx - canvas.width / 2 - pan.x) / zoom,
      wz: (cy - canvas.height / 2 - pan.y) / zoom,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "pan") {
      setDragStart({ x: e.clientX, y: e.clientY });
    } else {
      const pt = clientToWorld(e.clientX, e.clientY);
      setSelectionBox({ x1: pt.wx, y1: pt.wz, x2: pt.wx, y2: pt.wz });
    }
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (tool === "pan" && dragStart) {
      const canvas = canvasRef.current;
      const ratio = canvas ? canvas.width / Math.max(1, canvas.getBoundingClientRect().width) : 1;
      const dx = (e.clientX - dragStart.x) * ratio;
      const dy = (e.clientY - dragStart.y) * ratio;
      setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
      setDragStart({ x: e.clientX, y: e.clientY });
    } else if (tool === "select" && selectionBox) {
      const pt = clientToWorld(e.clientX, e.clientY);
      setSelectionBox((prev) => (prev ? { ...prev, x2: pt.wx, y2: pt.wz } : null));
    }
  }

  function handlePointerUp() {
    setDragStart(null);
    if (tool === "select" && selectionBox) {
      const minChunkX = Math.floor(Math.min(selectionBox.x1, selectionBox.x2) / 16);
      const maxChunkX = Math.floor(Math.max(selectionBox.x1, selectionBox.x2) / 16);
      const minChunkZ = Math.floor(Math.min(selectionBox.y1, selectionBox.y2) / 16);
      const maxChunkZ = Math.floor(Math.max(selectionBox.y1, selectionBox.y2) / 16);
      if (Math.abs(maxChunkX - minChunkX) >= 0 && Math.abs(maxChunkZ - minChunkZ) >= 0) {
        onAddRegion(dimension, { minChunkX, minChunkZ, maxChunkX, maxChunkZ });
      }
      setSelectionBox(null);
    }
  }

  return (
    <div className="chunker-preview-stage">
      <div className="chunker-preview-toolbar">
        <div className="chunker-segmented is-compact" role="group" aria-label="画布操作模式">
          <button
            type="button"
            className={tool === "pan" ? "is-active" : ""}
            onClick={() => setTool("pan")}
          >
            拖拽平移
          </button>
          <button
            type="button"
            className={tool === "select" ? "is-active" : ""}
            onClick={() => setTool("select")}
          >
            <Scissors size={14} aria-hidden="true" />
            框选裁剪区块
          </button>
        </div>
        <div className="chunker-preview-zoom">
          <button
            type="button"
            className="panel-tool"
            title="缩小"
            onClick={() => setZoom((z) => Math.max(0.1, Number((z * 0.8).toFixed(3))))}
          >
            <ZoomOut size={15} aria-hidden="true" />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="panel-tool"
            title="放大"
            onClick={() => setZoom((z) => Math.min(3, Number((z * 1.25).toFixed(3))))}
          >
            <ZoomIn size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        width={760}
        height={380}
        className={`chunker-preview-canvas ${tool === "select" ? "is-selecting" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
      <p className="chunker-preview-hint">
        当前维度共 {dimTiles.length} 个区域瓦片（每瓦片 512×512 方块）；切换“框选裁剪区块”后可直接拖拽添加裁剪区域。
      </p>
    </div>
  );
}

export function ChunkerPanel({ active }: { active: boolean }) {
  const [engine, setEngine] = useState<ChunkerEngineStatus | null>(null);
  const [defaultWriters, setDefaultWriters] = useState<ChunkerWriterOption[]>(DEFAULT_CHUNKER_WRITERS);
  const [localWorlds, setLocalWorlds] = useState<LocalMinecraftWorld[]>([]);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);

  const [localPathInput, setLocalPathInput] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [isInspecting, setIsInspecting] = useState(false);
  const [inspectError, setInspectError] = useState("");
  const [inspectResult, setInspectResult] = useState<ChunkerInspectResult | null>(null);

  // Target selection
  const [targetPlatform, setTargetPlatform] = useState<ChunkerPlatform>("BEDROCK");
  const [targetWriterId, setTargetWriterId] = useState<string>("BEDROCK_R26_60");
  const [isVersionMenuOpen, setIsVersionMenuOpen] = useState(false);
  const [localOutputDir, setLocalOutputDir] = useState("");
  const versionMenuRef = useRef<HTMLDivElement | null>(null);

  // Advanced settings
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [activeTab, setActiveTab] = useState<AdvancedTab>("world");
  const [worldSettings, setWorldSettings] = useState<Record<string, unknown>>({});
  const [initialWorldSettings, setInitialWorldSettings] = useState<Record<string, unknown>>({});
  const [dimensionMapping, setDimensionMapping] = useState<ChunkerDimensionMapping>({
    "minecraft:overworld": "minecraft:overworld",
    "minecraft:the_nether": "minecraft:the_nether",
    "minecraft:the_end": "minecraft:the_end",
  });
  const [pruning, setPruning] = useState<ChunkerPruningByDimension>({});
  const [pruningDimension, setPruningDimension] = useState<ChunkerDimension>("minecraft:overworld");
  const [newRegionForm, setNewRegionForm] = useState({
    minChunkX: "-16",
    minChunkZ: "-16",
    maxChunkX: "16",
    maxChunkZ: "16",
  });
  const [converterSettings, setConverterSettings] = useState<ChunkerConverterSettings>(
    DEFAULT_CONVERTER_SETTINGS,
  );
  const [mappingsJson, setMappingsJson] = useState("");
  const [biomeMappingsJson, setBiomeMappingsJson] = useState("");
  const [customDimensionsJson, setCustomDimensionsJson] = useState("");

  // 2D Preview state
  const [previewData, setPreviewData] = useState<ChunkerPreviewResult | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [previewDimension, setPreviewDimension] = useState<ChunkerDimension>("minecraft:overworld");

  // Conversion job state
  const [job, setJob] = useState<ChunkerJobStatus | null>(null);
  const [convertError, setConvertError] = useState("");
  const [isStartingConvert, setIsStartingConvert] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());
  const [finderMessage, setFinderMessage] = useState("");

  // Auto-download environment installer state
  const [envInstallState, setEnvInstallState] = useState<{
    status: "idle" | "running" | "done" | "error";
    phase: string;
    message: string;
    percent: number;
    downloadedBytes: number;
    totalBytes: number;
    error?: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hasLoadedStatusRef = useRef(false);

  async function loadStatus(refresh = false) {
    setIsLoadingStatus(true);
    try {
      const response = await fetch(`/api/chunker/status${refresh ? "?refresh=1" : ""}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        engine?: ChunkerEngineStatus;
        writers?: ChunkerWriterOption[];
        localWorlds?: LocalMinecraftWorld[];
        installState?: {
          status: "idle" | "running" | "done" | "error";
          phase: string;
          message: string;
          percent: number;
          downloadedBytes: number;
          totalBytes: number;
          error?: string;
        };
        error?: string;
      };
      if (payload.ok && payload.engine) {
        setEngine(payload.engine);
        if (payload.writers?.length) setDefaultWriters(payload.writers);
        if (payload.localWorlds) setLocalWorlds(payload.localWorlds);
        if (payload.installState && payload.installState.status === "running") {
          setEnvInstallState(payload.installState);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      setIsLoadingStatus(false);
    }
  }

  useEffect(() => {
    if (!active || hasLoadedStatusRef.current) return;
    hasLoadedStatusRef.current = true;
    void loadStatus(false);
  }, [active]);

  // Poll conversion job while active
  useEffect(() => {
    if (!job || !["queued", "running", "packaging"].includes(job.status)) return;
    let cancelled = false;
    const poll = setInterval(async () => {
      try {
        const res = await fetch(`/api/chunker/job/${encodeURIComponent(job.jobId)}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        const data = (await res.json()) as { ok?: boolean; job?: ChunkerJobStatus };
        if (!cancelled && data.ok && data.job) {
          setJob(data.job);
        }
      } catch {
        // retry on next tick
      }
    }, 650);
    const clock = setInterval(() => setNowTick(Date.now()), 1000);
    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(clock);
    };
  }, [job?.jobId, job?.status]);

  const writers = inspectResult?.writers?.length ? inspectResult.writers : defaultWriters;

  const platformWriters = useMemo(() => {
    return writers
      .filter((w) => w.type === targetPlatform)
      .slice()
      .reverse();
  }, [writers, targetPlatform]);

  const popularWriters = useMemo(() => {
    const ids = targetPlatform === "BEDROCK" ? POPULAR_BEDROCK_IDS : POPULAR_JAVA_IDS;
    return ids
      .map((id) => writers.find((w) => w.id === id))
      .filter((item): item is ChunkerWriterOption => Boolean(item));
  }, [writers, targetPlatform]);

  const selectedWriter = useMemo(
    () => platformWriters.find((w) => w.id === targetWriterId) ?? platformWriters[0],
    [platformWriters, targetWriterId],
  );

  useEffect(() => {
    if (!isVersionMenuOpen) return;
    function handlePointerDown(event: PointerEvent) {
      if (versionMenuRef.current && !versionMenuRef.current.contains(event.target as Node)) {
        setIsVersionMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setIsVersionMenuOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isVersionMenuOpen]);

  const allDimensions = useMemo(() => {
    const list: string[] = [...VANILLA_DIMENSIONS];
    for (const item of inspectResult?.dimensions ?? []) {
      if (!list.includes(item.dimension)) list.push(item.dimension);
    }
    return list;
  }, [inspectResult]);

  const mappingsValidation = useMemo(() => parseBlockMappingsJson(mappingsJson), [mappingsJson]);
  const biomeMappingsValidation = useMemo(
    () => parseBiomeMappingsJson(biomeMappingsJson),
    [biomeMappingsJson],
  );
  const customDimensionsValidation = useMemo(
    () => parseCustomDimensionsJson(customDimensionsJson),
    [customDimensionsJson],
  );

  const activeOverridesCount = useMemo(() => {
    let count = 0;
    for (const [k, v] of Object.entries(worldSettings)) {
      if (initialWorldSettings[k] !== v) count += 1;
    }
    for (const dim of allDimensions) {
      if (dimensionMapping[dim] !== dim) count += 1;
      if ((pruning[dim]?.regions?.length ?? 0) > 0) count += 1;
    }
    for (const key of Object.keys(DEFAULT_CONVERTER_SETTINGS) as Array<keyof ChunkerConverterSettings>) {
      if (converterSettings[key] !== DEFAULT_CONVERTER_SETTINGS[key]) count += 1;
    }
    if (mappingsJson.trim()) count += 1;
    if (biomeMappingsJson.trim()) count += 1;
    if (customDimensionsJson.trim()) count += 1;
    return count;
  }, [
    worldSettings,
    initialWorldSettings,
    allDimensions,
    dimensionMapping,
    pruning,
    converterSettings,
    mappingsJson,
    biomeMappingsJson,
    customDimensionsJson,
  ]);

  function applyInspectResult(result: ChunkerInspectResult) {
    setInspectResult(result);
    setInspectError("");
    setConvertError("");
    setPreviewData(null);
    setPreviewError("");
    setJob(null);
    setFinderMessage("");

    const suggested = pickSuggestedTargetWriter(result.detected, result.writers);
    setTargetPlatform(suggested.type);
    setTargetWriterId(suggested.id);

    setWorldSettings({ ...result.settingsValues });
    setInitialWorldSettings({ ...result.settingsValues });

    const knownDims: string[] = [...VANILLA_DIMENSIONS];
    for (const item of result.dimensions) {
      if (!knownDims.includes(item.dimension)) knownDims.push(item.dimension);
    }
    const nextDimMap: ChunkerDimensionMapping = {};
    for (const dim of knownDims) {
      const exists = result.dimensions.length === 0 || result.dimensions.some((d) => d.dimension === dim);
      nextDimMap[dim] = exists ? dim : null;
    }
    setDimensionMapping(nextDimMap);
    setPruning({});
    setConverterSettings(DEFAULT_CONVERTER_SETTINGS);
    setMappingsJson("");
    setBiomeMappingsJson("");
    setCustomDimensionsJson("");
    const firstDim = result.dimensions[0]?.dimension ?? "minecraft:overworld";
    setPreviewDimension(firstDim);
    setPruningDimension(firstDim);
  }

  async function inspectUploadedFile(file: File) {
    setIsInspecting(true);
    setInspectError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/chunker/inspect", {
        method: "POST",
        body: formData,
        credentials: "same-origin",
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        result?: ChunkerInspectResult;
        error?: string;
      };
      if (!response.ok || !payload.ok || !payload.result) {
        throw new Error(payload.error || "识别存档失败");
      }
      applyInspectResult(payload.result);
    } catch (error) {
      setInspectError(error instanceof Error ? error.message : "上传或识别存档失败");
    } finally {
      setIsInspecting(false);
    }
  }

  async function inspectLocalPath(pathToInspect?: string, displayName?: string) {
    const targetPath = (pathToInspect ?? localPathInput).trim();
    if (!targetPath) {
      setInspectError("请先输入或选择本地存档路径");
      return;
    }
    setLocalPathInput(displayName || targetPath);
    setIsInspecting(true);
    setInspectError("");
    try {
      const response = await fetch("/api/chunker/inspect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ inputPath: targetPath, displayName: displayName || undefined }),
        credentials: "same-origin",
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        result?: ChunkerInspectResult;
        error?: string;
      };
      if (!response.ok || !payload.ok || !payload.result) {
        throw new Error(payload.error || "识别本地存档失败");
      }
      applyInspectResult(payload.result);
    } catch (error) {
      setInspectError(error instanceof Error ? error.message : "识别本地存档失败");
    } finally {
      setIsInspecting(false);
    }
  }

  async function handlePickNative(mode: "folder" | "archive" | "outputDir") {
    try {
      const res = await fetch("/api/chunker/pick-local", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode }),
        credentials: "same-origin",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        cancelled?: boolean;
        path?: string;
        displayName?: string;
        error?: string;
      };
      if (!data.ok) {
        if (mode === "outputDir") setConvertError(data.error || "无法打开目录选择器");
        else setInspectError(data.error || "无法打开文件选择器");
        return;
      }
      if (data.cancelled || !data.path) return;
      if (mode === "outputDir") {
        setLocalOutputDir(data.path);
      } else {
        setLocalPathInput(data.displayName || data.path);
        await inspectLocalPath(data.path, data.displayName);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : "打开选择器失败";
      if (mode === "outputDir") setConvertError(msg);
      else setInspectError(msg);
    }
  }

  async function handleGeneratePreview() {
    if (!inspectResult) return;
    setIsPreviewLoading(true);
    setPreviewError("");
    try {
      const response = await fetch("/api/chunker/preview", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: inspectResult.sessionId,
          dimensionMapping,
          pruning,
        }),
        credentials: "same-origin",
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        preview?: ChunkerPreviewResult;
        error?: string;
      };
      if (!response.ok || !payload.ok || !payload.preview) {
        throw new Error(payload.error || "生成 2D 预览失败");
      }
      setPreviewData(payload.preview);
      if (payload.preview.dimensions.length) {
        setPreviewDimension(payload.preview.dimensions[0].dimension);
      }
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : "生成 2D 预览失败");
    } finally {
      setIsPreviewLoading(false);
    }
  }

  function addPruningRegion(dim: ChunkerDimension, region: ChunkerPruningRegion) {
    setPruning((prev) => {
      const existing = prev[dim] ?? { include: true, regions: [] };
      return {
        ...prev,
        [dim]: {
          ...existing,
          regions: [...existing.regions, region],
        },
      };
    });
  }

  function handleAddManualRegion() {
    const minChunkX = Number(newRegionForm.minChunkX);
    const minChunkZ = Number(newRegionForm.minChunkZ);
    const maxChunkX = Number(newRegionForm.maxChunkX);
    const maxChunkZ = Number(newRegionForm.maxChunkZ);
    if (
      !Number.isFinite(minChunkX) ||
      !Number.isFinite(minChunkZ) ||
      !Number.isFinite(maxChunkX) ||
      !Number.isFinite(maxChunkZ)
    ) {
      return;
    }
    addPruningRegion(pruningDimension, {
      minChunkX: Math.trunc(Math.min(minChunkX, maxChunkX)),
      minChunkZ: Math.trunc(Math.min(minChunkZ, maxChunkZ)),
      maxChunkX: Math.trunc(Math.max(minChunkX, maxChunkX)),
      maxChunkZ: Math.trunc(Math.max(minChunkZ, maxChunkZ)),
    });
  }

  function removePruningRegion(dim: ChunkerDimension, index: number) {
    setPruning((prev) => {
      const existing = prev[dim];
      if (!existing) return prev;
      return {
        ...prev,
        [dim]: {
          ...existing,
          regions: existing.regions.filter((_, idx) => idx !== index),
        },
      };
    });
  }

  function togglePruningMode(dim: ChunkerDimension, include: boolean) {
    setPruning((prev) => ({
      ...prev,
      [dim]: {
        include,
        regions: prev[dim]?.regions ?? [],
      },
    }));
  }

  async function handleAutoInstallEnv() {
    setEnvInstallState({
      status: "running",
      phase: "checking",
      message: "正在启动自动下载并安装 Chunker 环境引擎…",
      percent: 3,
      downloadedBytes: 0,
      totalBytes: 0,
    });
    try {
      const response = await fetch("/api/chunker/install-env", {
        method: "POST",
        credentials: "same-origin",
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        state?: {
          status: "idle" | "running" | "done" | "error";
          phase: string;
          message: string;
          percent: number;
          downloadedBytes: number;
          totalBytes: number;
          error?: string;
        };
        error?: string;
      };
      if (!response.ok || !payload.ok || !payload.state) {
        throw new Error(payload.error || "无法启动自动安装任务");
      }
      setEnvInstallState(payload.state);
      if (payload.state.status === "done") {
        await loadStatus(true);
      }
    } catch (error) {
      setEnvInstallState({
        status: "error",
        phase: "error",
        message: error instanceof Error ? error.message : "自动下载环境失败",
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: error instanceof Error ? error.message : "自动下载环境失败",
      });
    }
  }

  useEffect(() => {
    if (!active || envInstallState?.status !== "running") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/chunker/install-env", {
          cache: "no-store",
          credentials: "same-origin",
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          state?: {
            status: "idle" | "running" | "done" | "error";
            phase: string;
            message: string;
            percent: number;
            downloadedBytes: number;
            totalBytes: number;
            error?: string;
          };
        };
        if (cancelled || !payload.ok || !payload.state) return;
        setEnvInstallState(payload.state);
        if (payload.state.status === "done") {
          await loadStatus(true);
        }
      } catch {
        // ignore transient poll errors
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 650);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, envInstallState?.status]);

  async function handleStartConversion() {
    if (!inspectResult || !selectedWriter) return;
    if (!mappingsValidation.ok) {
      setConvertError(mappingsValidation.error);
      setShowAdvanced(true);
      setActiveTab("mappings");
      return;
    }
    if (!biomeMappingsValidation.ok) {
      setConvertError(biomeMappingsValidation.error);
      setShowAdvanced(true);
      setActiveTab("mappings");
      return;
    }
    if (!customDimensionsValidation.ok) {
      setConvertError(customDimensionsValidation.error);
      setShowAdvanced(true);
      setActiveTab("mappings");
      return;
    }

    setIsStartingConvert(true);
    setConvertError("");
    setFinderMessage("");

    // Send only modified world settings (or LevelName if changed) so defaults remain intact
    const modifiedSettings: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(worldSettings)) {
      if (initialWorldSettings[key] !== value) {
        modifiedSettings[key] = value;
      }
    }

    try {
      const response = await fetch("/api/chunker/convert", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: inspectResult.sessionId,
          outputType: selectedWriter.id,
          localOutputDir: localOutputDir.trim() || undefined,
          dimensionMapping,
          pruning,
          nbtSettings: Object.keys(modifiedSettings).length ? modifiedSettings : undefined,
          converterSettings,
          mappingsJson: mappingsJson.trim() || undefined,
          biomeMappingsJson: biomeMappingsJson.trim() || undefined,
          customDimensionsJson: customDimensionsJson.trim() || undefined,
        }),
        credentials: "same-origin",
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        job?: ChunkerJobStatus;
        error?: string;
      };
      if (!response.ok || !payload.ok || !payload.job) {
        throw new Error(payload.error || "启动世界转换失败");
      }
      setJob(payload.job);
    } catch (error) {
      setConvertError(error instanceof Error ? error.message : "启动转换失败");
    } finally {
      setIsStartingConvert(false);
    }
  }

  async function handleCancelConversion() {
    if (!job) return;
    try {
      const res = await fetch(`/api/chunker/job/${encodeURIComponent(job.jobId)}/cancel`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = (await res.json()) as { ok?: boolean; job?: ChunkerJobStatus };
      if (data.ok && data.job) setJob(data.job);
    } catch {
      // ignore
    }
  }

  async function handleRevealInFinder() {
    if (!job) return;
    setFinderMessage("");
    const fm = job.fileManagerLabel || engine?.fileManagerLabel || "文件管理器";
    try {
      const res = await fetch("/api/chunker/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jobId: job.jobId }),
        credentials: "same-origin",
      });
      const data = (await res.json()) as { ok?: boolean; path?: string; error?: string };
      if (data.ok) {
        setFinderMessage(`已在${fm}中定位：${data.path ?? ""}`);
      } else {
        setFinderMessage(data.error || `无法打开${fm}`);
      }
    } catch {
      setFinderMessage(`打开${fm}失败`);
    }
  }

  function handleSwitchPlatform(nextPlatform: ChunkerPlatform) {
    setTargetPlatform(nextPlatform);
    setIsVersionMenuOpen(false);
    const list = writers.filter((w) => w.type === nextPlatform);
    if (list.length) {
      setTargetWriterId(list[list.length - 1].id);
    }
  }

  function handleResetWorld() {
    setInspectResult(null);
    setInspectError("");
    setPreviewData(null);
    setPreviewError("");
    setJob(null);
    setConvertError("");
    setShowAdvanced(false);
    setFinderMessage("");
  }

  async function handleAndroidLocalImport(kind: "jre" | "jar") {
    try {
      const pickRes = await fetch("/api/chunker/pick-local", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: kind }),
        credentials: "same-origin",
      });
      const pickData = (await pickRes.json()) as {
        ok?: boolean;
        cancelled?: boolean;
        path?: string;
        displayName?: string;
        error?: string;
      };
      if (!pickData.ok) {
        throw new Error(pickData.error || "无法打开系统文件选择器");
      }
      if (pickData.cancelled || !pickData.path) return;

      setEnvInstallState({
        status: "running",
        phase: kind === "jre" ? "extracting-java" : "verifying",
        message: kind === "jre" ? "正在导入并解压本地 Java 17 压缩包…" : "正在导入本地 Chunker JAR…",
        percent: 12,
        downloadedBytes: 0,
        totalBytes: 0,
      });

      const res = await fetch("/api/chunker/install-env", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "import",
          kind,
          path: pickData.path,
          displayName: pickData.displayName || "",
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        state?: {
          status: "idle" | "running" | "done" | "error";
          phase: string;
          message: string;
          percent: number;
          downloadedBytes: number;
          totalBytes: number;
          error?: string;
        };
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.state) {
        throw new Error(payload.error || "启动本地导入失败");
      }
      setEnvInstallState(payload.state);
      if (payload.state.status === "done") {
        await loadStatus(true);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : "本地导入失败";
      setEnvInstallState({
        status: "error",
        phase: "error",
        message: msg,
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: msg,
      });
    }
  }

  async function handleAndroidSaveDownload() {
    if (!job) return;
    setFinderMessage("正在保存到系统下载目录…");
    try {
      const res = await fetch(`/api/chunker/job/${encodeURIComponent(job.jobId)}/download?save=1`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = (await res.json()) as { ok?: boolean; path?: string; error?: string };
      if (data.ok) {
        setFinderMessage(`已保存到：${data.path ?? "下载/Luoyue MCDevManager/"}`);
      } else {
        setFinderMessage(data.error || "保存失败");
      }
    } catch {
      setFinderMessage("保存到系统下载目录失败");
    }
  }

  const isAndroid = engine?.platform === "android";
  const isJobActive = Boolean(job && ["queued", "running", "packaging"].includes(job.status));
  const currentStep = !inspectResult ? 1 : job ? 3 : 2;
  const isSamePlatform = Boolean(inspectResult && inspectResult.detected.type === targetPlatform);
  const fileManagerLabel = engine?.fileManagerLabel || "文件管理器";

  return (
    <Panel
      className="chunker-panel"
      hidden={!active}
      id="chunker"
      eyebrow="源自 Chunker 开源项目 · 跨版本与跨平台转换"
      title="存档转换"
      titleNote={
        <a
          href="https://github.com/HiveGamesOSS/Chunker"
          target="_blank"
          rel="noreferrer"
        >
          源自 Chunker 开源项目
        </a>
      }
      action={
        inspectResult ? (
          <div className="panel-action-group">
            <button
              className="panel-tool"
              type="button"
              disabled={isJobActive}
              onClick={handleResetWorld}
            >
              <RotateCcw size={14} aria-hidden="true" />
              更换存档
            </button>
          </div>
        ) : undefined
      }
    >
      {/* Step indicator strip */}
      <div className="chunker-stepper" aria-label="转换步骤">
        <div className={`chunker-step ${currentStep >= 1 ? "is-reached" : ""} ${currentStep === 1 ? "is-current" : ""}`}>
          <span>1</span>
          <strong>导入存档</strong>
        </div>
        <div className="chunker-step-line" aria-hidden="true" />
        <div className={`chunker-step ${currentStep >= 2 ? "is-reached" : ""} ${currentStep === 2 ? "is-current" : ""}`}>
          <span>2</span>
          <strong>版本与配置</strong>
        </div>
        <div className="chunker-step-line" aria-hidden="true" />
        <div className={`chunker-step ${currentStep >= 3 ? "is-reached" : ""} ${currentStep === 3 ? "is-current" : ""}`}>
          <span>3</span>
          <strong>转换导出</strong>
        </div>
      </div>

      {engine && !engine.available ? (
        <div
          className={`chunker-alert ${isAndroid ? "is-android-optional" : "is-error"} chunker-env-alert`}
          role="alert"
        >
          {isAndroid ? (
            <Download size={18} aria-hidden="true" />
          ) : (
            <AlertTriangle size={18} aria-hidden="true" />
          )}
          <div className="chunker-alert-body">
            <div className="chunker-env-alert-row">
              <div>
                <strong>
                  {isAndroid ? "按需下载 Chunker 引擎（可选 · 不占安装包体积）" : "未检测到本地 Chunker 引擎"}
                </strong>
                <p>{engine.error}</p>
                {isAndroid && engine.abiSupported !== false ? (
                  <div className="chunker-android-deps">
                    <span className={engine.jreInstalled ? "is-ready" : ""}>
                      {engine.jreInstalled ? "✓ " : ""}Java 17 ARM64（约 36 MB）
                    </span>
                    <span className={engine.jarInstalled ? "is-ready" : ""}>
                      {engine.jarInstalled ? "✓ " : ""}Chunker CLI 1.21.0（约 30 MB）
                    </span>
                  </div>
                ) : null}
              </div>
              {!isAndroid || engine.abiSupported !== false ? (
                <button
                  type="button"
                  className="chunker-install-btn"
                  disabled={envInstallState?.status === "running"}
                  onClick={() => void handleAutoInstallEnv()}
                >
                  {envInstallState?.status === "running" ? (
                    <>
                      <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                      正在安装（{envInstallState.percent}%）
                    </>
                  ) : (
                    <>
                      <Download size={14} aria-hidden="true" />
                      {envInstallState?.status === "error"
                        ? "重试自动下载引擎"
                        : isAndroid
                          ? "一键下载所需组件（约 66 MB）"
                          : "一键自动下载环境引擎"}
                    </>
                  )}
                </button>
              ) : null}
            </div>
            {isAndroid && engine.abiSupported !== false ? (
              <div className="chunker-android-import-row">
                <button
                  type="button"
                  className="panel-tool"
                  disabled={envInstallState?.status === "running"}
                  onClick={() => void handleAndroidLocalImport("jre")}
                >
                  <FileArchive size={13} aria-hidden="true" />
                  {engine.jreInstalled ? "重导 JRE (.tar.xz)" : "导入 JRE (.tar.xz)"}
                </button>
                <button
                  type="button"
                  className="panel-tool"
                  disabled={envInstallState?.status === "running"}
                  onClick={() => void handleAndroidLocalImport("jar")}
                >
                  <FileArchive size={13} aria-hidden="true" />
                  {engine.jarInstalled ? "重导 Chunker JAR" : "导入 Chunker JAR"}
                </button>
              </div>
            ) : null}
            {envInstallState && envInstallState.status !== "idle" ? (
              <div className="chunker-install-status">
                <div className="chunker-install-meta">
                  <span>{envInstallState.message}</span>
                  <span>{envInstallState.percent}%</span>
                </div>
                <div className="chunker-install-track" role="progressbar" aria-valuenow={envInstallState.percent} aria-valuemin={0} aria-valuemax={100}>
                  <div
                    className={`chunker-install-fill ${envInstallState.status === "error" ? "is-error" : envInstallState.status === "done" ? "is-done" : ""}`}
                    style={{ width: `${Math.max(4, Math.min(100, envInstallState.percent))}%` }}
                  />
                </div>
              </div>
            ) : (
              <p className="chunker-install-hint">
                {isAndroid ? (
                  <>
                    自动下载已开启 <strong>GitHub 官方源 + 镜像回退 + SHA-256 校验</strong>；若网络受限，也可手动导入 PojavLauncher Android ARM64 JRE 17 <code>.tar.xz</code> 与 <code>chunker-cli-1.21.0.jar</code>。
                  </>
                ) : (
                  <>
                    点击按钮将自动下载官方便携版 Java 17 运行时（约 40 MB）及缺失的引擎文件到 <code>.runtime/</code>，不改动系统环境变量。
                  </>
                )}
              </p>
            )}
          </div>
        </div>
      ) : null}

      {/* STAGE 1: World Upload / Local Input */}
      {!inspectResult ? (
        <div className={`chunker-import-layout ${isAndroid ? "is-single" : ""}`}>
          <div
            className={`chunker-dropzone ${isDragOver ? "is-dragover" : ""} ${isInspecting ? "is-busy" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOver(true);
            }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void inspectUploadedFile(file);
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.mcworld,.mctemplate,.tar,.tgz,.gz"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void inspectUploadedFile(file);
              }}
            />
            <div className="chunker-dropzone-icon">
              {isInspecting ? (
                <Loader2 size={28} className="is-spinning" aria-hidden="true" />
              ) : (
                <Upload size={28} aria-hidden="true" />
              )}
            </div>
            <h3>
              {isInspecting
                ? "正在解析世界版本与设置…"
                : isAndroid
                  ? "选择世界压缩包"
                  : "拖放或上传世界压缩包"}
            </h3>
            <p>支持 Java `.zip` / `.tar` 与基岩版 `.mcworld` / `.mctemplate` 存档包，自动识别版本与全部维度</p>
            {isAndroid ? (
              <button
                type="button"
                className="panel-tool primary-tool"
                disabled={isInspecting || !engine?.available}
                onClick={() => void handlePickNative("archive")}
              >
                <FileArchive size={15} aria-hidden="true" />
                从系统文件选择世界压缩包
              </button>
            ) : (
              <button
                type="button"
                className="panel-tool primary-tool"
                disabled={isInspecting || !engine?.available}
                onClick={() => fileInputRef.current?.click()}
              >
                <FileArchive size={15} aria-hidden="true" />
                选择世界压缩包
              </button>
            )}
          </div>

          {!isAndroid ? (
          <div className="chunker-local-card">
            <div className="chunker-card-heading">
              <FolderOpen size={17} aria-hidden="true" />
              <div>
                <h3>本地路径直读（大存档秒开）</h3>
                <p>直接读取本机存档文件夹或压缩包，Windows / macOS 自动适配</p>
              </div>
            </div>

            <div className="chunker-path-row">
              <input
                type="text"
                className="chunker-input"
                placeholder="粘贴存档文件夹路径（含 level.dat）或 .zip / .mcworld / .mctemplate 路径"
                value={localPathInput}
                disabled={isInspecting}
                onChange={(e) => setLocalPathInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void inspectLocalPath();
                }}
              />
              <button
                type="button"
                className="panel-tool primary-tool"
                disabled={isInspecting || !engine?.available || !localPathInput.trim()}
                onClick={() => void inspectLocalPath()}
              >
                {isInspecting ? (
                  <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                ) : (
                  <ArrowRight size={14} aria-hidden="true" />
                )}
                识别存档
              </button>
            </div>

            {engine?.canPickNative ? (
              <div className="chunker-native-picks">
                <button
                  type="button"
                  className="panel-tool"
                  disabled={isInspecting || !engine?.available}
                  onClick={() => void handlePickNative("folder")}
                >
                  <FolderOpen size={14} aria-hidden="true" />
                  在{fileManagerLabel}中选择存档文件夹
                </button>
                <button
                  type="button"
                  className="panel-tool"
                  disabled={isInspecting || !engine?.available}
                  onClick={() => void handlePickNative("archive")}
                >
                  <FileArchive size={14} aria-hidden="true" />
                  在{fileManagerLabel}中选择压缩包
                </button>
              </div>
            ) : null}

            {localWorlds.length > 0 ? (
              <div className="chunker-local-saves">
                <span className="chunker-sub-label">检测到本机 Minecraft 存档（点击一键导入）</span>
                <div className="chunker-save-chips">
                  {localWorlds.map((world) => (
                    <button
                      key={world.path}
                      type="button"
                      className="chunker-save-chip"
                      disabled={isInspecting || !engine?.available}
                      onClick={() => void inspectLocalPath(world.path)}
                      title={world.path}
                    >
                      <strong>{world.name}</strong>
                      <small>{world.source}</small>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          ) : null}
        </div>
      ) : null}

      {inspectError ? (
        <div className="chunker-alert is-error" role="alert">
          <AlertTriangle size={17} aria-hidden="true" />
          <div>
            <strong>存档识别失败</strong>
            <p>{inspectError}</p>
          </div>
        </div>
      ) : null}

      {/* STAGE 2: World Detected + Target Version + Advanced Settings */}
      {inspectResult ? (
        <div className="chunker-workspace-stack">
          {/* Source Summary */}
          <div className="chunker-source-card">
            <div className="chunker-source-main">
              <span className={`chunker-edition-badge is-${inspectResult.detected.type.toLowerCase()}`}>
                {inspectResult.detected.type === "BEDROCK" ? "基岩版 Bedrock" : "Java 版"}
              </span>
              <div className="chunker-source-meta">
                <h3>{inspectResult.worldName}</h3>
                <p>
                  来源：<span>{inspectResult.sourceLabel}</span> · 识别版本：
                  <strong>{formatWriterLabel(inspectResult.detected)}</strong>
                </p>
              </div>
            </div>
            <div className="chunker-dimension-pills">
              {inspectResult.dimensions.length ? (
                inspectResult.dimensions.map((dim) => (
                  <span className="chunker-meta-pill" key={dim.dimension}>
                    <Layers size={13} aria-hidden="true" />
                    {formatDimensionLabel(dim.dimension)} · {dim.regionCount} 区域
                  </span>
                ))
              ) : (
                <span className="chunker-meta-pill">已读取 level.dat</span>
              )}
              {inspectResult.mapCount > 0 ? (
                <span className="chunker-meta-pill">
                  <MapIcon size={13} aria-hidden="true" />
                  地图画 · {inspectResult.mapCount} 张
                </span>
              ) : null}
            </div>
          </div>

          {inspectResult.warnings ? (
            <div className="chunker-alert is-warn">
              <AlertTriangle size={16} aria-hidden="true" />
              <div>
                <strong>兼容性提示</strong>
                <p>{inspectResult.warnings}</p>
              </div>
            </div>
          ) : null}

          {/* Target Format Card */}
          <div className="chunker-target-card">
            <div className="chunker-target-header">
              <div>
                <h3>选择目标平台与版本</h3>
                <p>先选择要输出的目标平台（支持跨平台互转或同平台版本升降级），再选择具体版本号</p>
              </div>
              {selectedWriter ? (
                <span className={`chunker-mode-pill ${isSamePlatform ? "is-same" : "is-cross"}`}>
                  {formatWriterLabel(inspectResult.detected)}
                  <ArrowRight size={13} aria-hidden="true" />
                  {formatWriterLabel(selectedWriter)}
                  <em>{isSamePlatform ? "同平台升降级" : "跨平台转换"}</em>
                </span>
              ) : null}
            </div>

            <div className="chunker-platform-picker" role="radiogroup" aria-label="目标平台">
              <button
                type="button"
                role="radio"
                aria-checked={targetPlatform === "BEDROCK"}
                className={`chunker-platform-option ${targetPlatform === "BEDROCK" ? "is-active" : ""}`}
                disabled={isJobActive}
                onClick={() => handleSwitchPlatform("BEDROCK")}
              >
                <div className="chunker-platform-option-top">
                  <strong>基岩版 (Bedrock / PE)</strong>
                  <span className={`chunker-platform-tag ${inspectResult.detected.type === "BEDROCK" ? "is-same" : "is-cross"}`}>
                    {inspectResult.detected.type === "BEDROCK" ? "同平台升降级" : "跨平台转换"}
                  </span>
                </div>
                <small>支持 1.12.0 ~ 1.26.60 · 输出 .mcworld（适用网易 PE / 国际基岩版）</small>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={targetPlatform === "JAVA"}
                className={`chunker-platform-option ${targetPlatform === "JAVA" ? "is-active" : ""}`}
                disabled={isJobActive}
                onClick={() => handleSwitchPlatform("JAVA")}
              >
                <div className="chunker-platform-option-top">
                  <strong>Java 版 (PC)</strong>
                  <span className={`chunker-platform-tag ${inspectResult.detected.type === "JAVA" ? "is-same" : "is-cross"}`}>
                    {inspectResult.detected.type === "JAVA" ? "同平台升降级" : "跨平台转换"}
                  </span>
                </div>
                <small>支持 1.8.8 ~ 26.3.0 · 输出 .zip（适用 PC Java 版各版本）</small>
              </button>
            </div>

            <div className="chunker-popular-versions">
              <span className="chunker-sub-label">
                {targetPlatform === "BEDROCK" ? "基岩版常用版本" : "Java 版常用版本"}
              </span>
              <div className="chunker-version-chips">
                {popularWriters.map((writer) => (
                  <button
                    key={writer.id}
                    type="button"
                    className={`chunker-version-chip ${targetWriterId === writer.id ? "is-active" : ""}`}
                    disabled={isJobActive}
                    onClick={() => {
                      setTargetWriterId(writer.id);
                      setIsVersionMenuOpen(false);
                    }}
                  >
                    {writer.version}
                  </button>
                ))}
              </div>
            </div>

            <div className="chunker-target-grid">
              <div className="chunker-field" ref={versionMenuRef}>
                <span>
                  {targetPlatform === "BEDROCK" ? "全部基岩版目标版本" : "全部 Java 版目标版本"}（共{" "}
                  {platformWriters.length} 个）
                </span>
                <div className="chunker-version-dropdown">
                  <button
                    type="button"
                    className={`chunker-version-trigger ${isVersionMenuOpen ? "is-open" : ""}`}
                    aria-haspopup="listbox"
                    aria-expanded={isVersionMenuOpen}
                    disabled={isJobActive}
                    onClick={() => setIsVersionMenuOpen((open) => !open)}
                  >
                    <span>{selectedWriter?.version ?? "--"}</span>
                    <ChevronDown
                      size={15}
                      className={isVersionMenuOpen ? "is-rotated" : ""}
                      aria-hidden="true"
                    />
                  </button>

                  {isVersionMenuOpen ? (
                    <div
                      className="chunker-version-popover"
                      role="listbox"
                      aria-label="选择目标版本号"
                    >
                      {platformWriters.map((writer) => {
                        const isSelected = selectedWriter?.id === writer.id;
                        return (
                          <button
                            key={writer.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            className={`chunker-version-option ${isSelected ? "is-active" : ""}`}
                            onClick={() => {
                              setTargetWriterId(writer.id);
                              setIsVersionMenuOpen(false);
                            }}
                          >
                            {writer.version}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="chunker-field">
                <span>本地输出目录（可选，留空则仅浏览器下载）</span>
                <div className="chunker-path-row">
                  <input
                    type="text"
                    className="chunker-input"
                    placeholder="留空直接下载 .mcworld / .zip，或选择本地保存目录"
                    value={localOutputDir}
                    disabled={isJobActive}
                    onChange={(e) => setLocalOutputDir(e.target.value)}
                  />
                  {engine?.canPickNative ? (
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={isJobActive}
                      onClick={() => void handlePickNative("outputDir")}
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                      选目录
                    </button>
                  ) : null}
                  {localOutputDir ? (
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={isJobActive}
                      onClick={() => setLocalOutputDir("")}
                      title="清空本地目录"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {isSamePlatform ? (
              <label className="chunker-inline-nbt">
                <input
                  type="checkbox"
                  checked={converterSettings.copyNbt}
                  disabled={isJobActive}
                  onChange={(e) =>
                    setConverterSettings((prev) => ({ ...prev, copyNbt: e.target.checked }))
                  }
                />
                <span>
                  <strong>同平台保留原始 NBT（Keep Original NBT）</strong>
                  <small>适合同平台升降级，尽可能保留原存档的自定义实体与方块 NBT 标签</small>
                </span>
              </label>
            ) : null}

            <div className="chunker-action-bar">
              <button
                type="button"
                className="panel-tool"
                onClick={() => setShowAdvanced((open) => !open)}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                高级配置（世界设置 / 2D 预览裁剪 / 转换器 / 方块映射）
                {activeOverridesCount > 0 ? (
                  <em className="chunker-count-badge">{activeOverridesCount}</em>
                ) : null}
                {showAdvanced ? (
                  <ChevronUp size={15} aria-hidden="true" />
                ) : (
                  <ChevronDown size={15} aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                className="panel-tool primary-tool chunker-convert-cta"
                disabled={isJobActive || isStartingConvert || !selectedWriter}
                onClick={() => void handleStartConversion()}
              >
                {isStartingConvert || isJobActive ? (
                  <Loader2 size={16} className="is-spinning" aria-hidden="true" />
                ) : (
                  <ArrowLeftRight size={16} aria-hidden="true" />
                )}
                {isJobActive
                  ? "转换进行中…"
                  : selectedWriter
                    ? `开始转换为 ${formatWriterLabel(selectedWriter)}`
                    : "开始转换"}
              </button>
            </div>
          </div>

          {/* Advanced Settings Drawer */}
          {showAdvanced ? (
            <div className="chunker-advanced-card">
              <div className="chunker-tabs" role="tablist" aria-label="高级转换设置">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "world"}
                  className={activeTab === "world" ? "is-active" : ""}
                  onClick={() => setActiveTab("world")}
                >
                  <Settings2 size={14} aria-hidden="true" />
                  世界设置
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "preview"}
                  className={activeTab === "preview" ? "is-active" : ""}
                  onClick={() => setActiveTab("preview")}
                >
                  <MapIcon size={14} aria-hidden="true" />
                  2D 预览与裁剪
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "converter"}
                  className={activeTab === "converter" ? "is-active" : ""}
                  onClick={() => setActiveTab("converter")}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  转换器选项
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "mappings"}
                  className={activeTab === "mappings" ? "is-active" : ""}
                  onClick={() => setActiveTab("mappings")}
                >
                  <SquareCode size={14} aria-hidden="true" />
                  映射与自定义维度
                </button>
              </div>

              {/* TAB 1: World Settings */}
              {activeTab === "world" ? (
                <div className="chunker-tab-body">
                  <div className="chunker-form-grid">
                    <label className="chunker-field">
                      <span>世界名称 (LevelName)</span>
                      <input
                        type="text"
                        className="chunker-input"
                        value={String(worldSettings.LevelName ?? inspectResult.worldName ?? "")}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({ ...prev, LevelName: e.target.value }))
                        }
                      />
                    </label>
                    <label className="chunker-field">
                      <span>默认游戏模式 (GameType)</span>
                      <select
                        className="chunker-select"
                        value={Number(worldSettings.GameType ?? 0)}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({ ...prev, GameType: Number(e.target.value) }))
                        }
                      >
                        {GAME_MODE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="chunker-field">
                      <span>世界难度 (Difficulty)</span>
                      <select
                        className="chunker-select"
                        value={Number(worldSettings.Difficulty ?? 2)}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({ ...prev, Difficulty: Number(e.target.value) }))
                        }
                      >
                        {DIFFICULTY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="chunker-field">
                      <span>默认玩家权限 (PlayerPermissions)</span>
                      <select
                        className="chunker-select"
                        value={Number(worldSettings.playerPermissionsLevel ?? 1)}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({
                            ...prev,
                            playerPermissionsLevel: Number(e.target.value),
                          }))
                        }
                      >
                        {PLAYER_PERMISSIONS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="chunker-field">
                      <span>世界种子 (RandomSeed)</span>
                      <input
                        type="text"
                        className="chunker-input"
                        value={String(worldSettings.RandomSeed ?? "")}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({ ...prev, RandomSeed: e.target.value }))
                        }
                      />
                    </label>
                    <label className="chunker-field">
                      <span>出生点 X</span>
                      <input
                        type="number"
                        className="chunker-input"
                        value={Number(worldSettings.SpawnX ?? 0)}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({ ...prev, SpawnX: Math.trunc(Number(e.target.value) || 0) }))
                        }
                      />
                    </label>
                    <label className="chunker-field">
                      <span>出生点 Y</span>
                      <input
                        type="number"
                        className="chunker-input"
                        value={Number(worldSettings.SpawnY ?? 64)}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({ ...prev, SpawnY: Math.trunc(Number(e.target.value) || 0) }))
                        }
                      />
                    </label>
                    <label className="chunker-field">
                      <span>出生点 Z</span>
                      <input
                        type="number"
                        className="chunker-input"
                        value={Number(worldSettings.SpawnZ ?? 0)}
                        disabled={isJobActive}
                        onChange={(e) =>
                          setWorldSettings((prev) => ({ ...prev, SpawnZ: Math.trunc(Number(e.target.value) || 0) }))
                        }
                      />
                    </label>
                  </div>

                  <div className="chunker-switch-grid">
                    {WORLD_BOOL_SWITCHES.map((item) => (
                      <label className="chunker-switch-card" key={item.key}>
                        <input
                          type="checkbox"
                          checked={Boolean(worldSettings[item.key])}
                          disabled={isJobActive}
                          onChange={(e) =>
                            setWorldSettings((prev) => ({ ...prev, [item.key]: e.target.checked }))
                          }
                        />
                        <span>
                          <strong>{item.label}</strong>
                          <small>{item.desc}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* TAB 2: 2D Preview, Dimension Remapping & Chunk Pruning */}
              {activeTab === "preview" ? (
                <div className="chunker-tab-body">
                  <div className="chunker-dim-map-section">
                    <span className="chunker-sub-label">维度映射（可保留、丢弃或重映射维度，含自定义维度）</span>
                    <div className="chunker-dim-map-grid">
                      {allDimensions.map((dim) => {
                        const dimInfo = inspectResult.dimensions.find((d) => d.dimension === dim);
                        return (
                          <div className="chunker-dim-row" key={dim}>
                            <div>
                              <strong>{formatDimensionLabel(dim)}</strong>
                              <small>
                                {dimInfo ? `${dimInfo.regionCount} 个区域文件` : "源存档中未检测到或为空"}
                              </small>
                            </div>
                            <ArrowRight size={14} aria-hidden="true" />
                            <select
                              className="chunker-select"
                              value={dimensionMapping[dim] ?? "SKIP"}
                              disabled={isJobActive}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDimensionMapping((prev) => ({
                                  ...prev,
                                  [dim]: val === "SKIP" ? null : val,
                                }));
                              }}
                            >
                              {allDimensions.map((targetDim) => (
                                <option key={targetDim} value={targetDim}>
                                  输出为 {formatDimensionLabel(targetDim)} ({targetDim})
                                </option>
                              ))}
                              <option value="SKIP">跳过 / 不导出该维度</option>
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="chunker-preview-box">
                    <div className="chunker-preview-header">
                      <div>
                        <strong>2D 俯视世界预览与可视裁剪</strong>
                        <p>调用 Chunker 渲染实际地形瓦片，可在地图上直接框选要保留或剔除的区块范围</p>
                      </div>
                      <button
                        type="button"
                        className="panel-tool primary-tool"
                        disabled={isPreviewLoading || isJobActive}
                        onClick={() => void handleGeneratePreview()}
                      >
                        {isPreviewLoading ? (
                          <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                        ) : (
                          <MapIcon size={14} aria-hidden="true" />
                        )}
                        {previewData ? "刷新 2D 预览" : "生成 2D 预览"}
                      </button>
                    </div>

                    {previewError ? (
                      <div className="chunker-alert is-error">
                        <AlertTriangle size={15} aria-hidden="true" />
                        <p>{previewError}</p>
                      </div>
                    ) : null}

                    {previewData && previewData.dimensions.length > 0 ? (
                      <>
                        <div className="chunker-segmented is-compact">
                          {previewData.dimensions.map((d) => (
                            <button
                              key={d.dimension}
                              type="button"
                              className={previewDimension === d.dimension ? "is-active" : ""}
                              onClick={() => {
                                setPreviewDimension(d.dimension);
                                setPruningDimension(d.dimension);
                              }}
                            >
                              {formatDimensionLabel(d.dimension)} ({d.tileCount})
                            </button>
                          ))}
                        </div>
                        <PreviewCanvas
                          preview={previewData}
                          dimension={previewDimension}
                          pruning={pruning}
                          onAddRegion={addPruningRegion}
                        />
                      </>
                    ) : previewData ? (
                      <p className="chunker-muted-note">当前存档未渲染出可见区块瓦片。</p>
                    ) : null}
                  </div>

                  {/* Manual Pruning Controls */}
                  <div className="chunker-pruning-box">
                    <div className="chunker-pruning-head">
                      <span className="chunker-sub-label">按区块坐标裁剪（Chunk X / Z）</span>
                      <div className="chunker-pruning-controls">
                        <select
                          className="chunker-select is-compact"
                          value={pruningDimension}
                          onChange={(e) => setPruningDimension(e.target.value)}
                        >
                          {allDimensions.map((dim) => (
                            <option key={dim} value={dim}>
                              {formatDimensionLabel(dim)}
                            </option>
                          ))}
                        </select>
                        <select
                          className="chunker-select is-compact"
                          value={(pruning[pruningDimension]?.include ?? true) ? "include" : "exclude"}
                          onChange={(e) => togglePruningMode(pruningDimension, e.target.value === "include")}
                        >
                          <option value="include">仅保留选区内区块</option>
                          <option value="exclude">删除选区内区块</option>
                        </select>
                      </div>
                    </div>

                    <div className="chunker-region-inputs">
                      <label>
                        <span>Min Chunk X</span>
                        <input
                          type="number"
                          className="chunker-input"
                          value={newRegionForm.minChunkX}
                          onChange={(e) => setNewRegionForm((p) => ({ ...p, minChunkX: e.target.value }))}
                        />
                      </label>
                      <label>
                        <span>Min Chunk Z</span>
                        <input
                          type="number"
                          className="chunker-input"
                          value={newRegionForm.minChunkZ}
                          onChange={(e) => setNewRegionForm((p) => ({ ...p, minChunkZ: e.target.value }))}
                        />
                      </label>
                      <label>
                        <span>Max Chunk X</span>
                        <input
                          type="number"
                          className="chunker-input"
                          value={newRegionForm.maxChunkX}
                          onChange={(e) => setNewRegionForm((p) => ({ ...p, maxChunkX: e.target.value }))}
                        />
                      </label>
                      <label>
                        <span>Max Chunk Z</span>
                        <input
                          type="number"
                          className="chunker-input"
                          value={newRegionForm.maxChunkZ}
                          onChange={(e) => setNewRegionForm((p) => ({ ...p, maxChunkZ: e.target.value }))}
                        />
                      </label>
                      <button
                        type="button"
                        className="panel-tool"
                        disabled={isJobActive}
                        onClick={handleAddManualRegion}
                      >
                        <Plus size={14} aria-hidden="true" />
                        添加区域
                      </button>
                    </div>

                    {allDimensions.some((dim) => (pruning[dim]?.regions?.length ?? 0) > 0) ? (
                      <div className="chunker-region-list">
                        {allDimensions.map((dim) =>
                          (pruning[dim]?.regions ?? []).map((region, idx) => (
                            <div className="chunker-region-pill" key={`${dim}-${idx}`}>
                              <span>
                                <strong>{formatDimensionLabel(dim)}</strong> ·{" "}
                                {pruning[dim]?.include ? "保留" : "剔除"} · ({region.minChunkX},{" "}
                                {region.minChunkZ}) → ({region.maxChunkX}, {region.maxChunkZ})
                              </span>
                              <button
                                type="button"
                                aria-label="删除裁剪区域"
                                onClick={() => removePruningRegion(dim, idx)}
                              >
                                <Trash2 size={13} aria-hidden="true" />
                              </button>
                            </div>
                          )),
                        )}
                      </div>
                    ) : (
                      <p className="chunker-muted-note">未添加裁剪范围，默认完整转换所选维度的全部区块。</p>
                    )}
                  </div>
                </div>
              ) : null}

              {/* TAB 3: Converter Settings */}
              {activeTab === "converter" ? (
                <div className="chunker-tab-body">
                  <div className="chunker-switch-grid">
                    {CONVERTER_SWITCH_ITEMS.map((item) => (
                      <label className="chunker-switch-card" key={item.key}>
                        <input
                          type="checkbox"
                          checked={converterSettings[item.key]}
                          disabled={isJobActive}
                          onChange={(e) =>
                            setConverterSettings((prev) => ({
                              ...prev,
                              [item.key]: e.target.checked,
                            }))
                          }
                        />
                        <span>
                          <strong>{item.label}</strong>
                          <small>{item.desc}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* TAB 4: Block Mappings, Biome Mappings & Custom Dimensions (Chunker 1.21) */}
              {activeTab === "mappings" ? (
                <div className="chunker-tab-body">
                  <div className="chunker-mappings-head">
                    <div>
                      <strong>自定义方块 / 物品映射 JSON</strong>
                      <p>遵循 HiveGamesOSS Chunker Mappings 规范，可将旧方块 ID 映射到指定目标 ID</p>
                    </div>
                    <div className="chunker-mappings-actions">
                      <button
                        type="button"
                        className="panel-tool"
                        disabled={isJobActive}
                        onClick={() => setMappingsJson(SAMPLE_BLOCK_MAPPINGS_JSON)}
                      >
                        填入示例模板
                      </button>
                      {mappingsJson ? (
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={isJobActive}
                          onClick={() => setMappingsJson("")}
                        >
                          清空
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <textarea
                    className="chunker-code-area"
                    rows={5}
                    spellCheck={false}
                    placeholder="留空则使用 Chunker 官方内置全量方块与物品映射表…"
                    value={mappingsJson}
                    disabled={isJobActive}
                    onChange={(e) => setMappingsJson(e.target.value)}
                  />
                  {!mappingsValidation.ok ? (
                    <p className="chunker-validation-err">{mappingsValidation.error}</p>
                  ) : mappingsJson.trim() ? (
                    <p className="chunker-validation-ok">方块映射 JSON 有效。</p>
                  ) : null}

                  <div className="chunker-mappings-head">
                    <div>
                      <strong>自定义生物群系映射 JSON（Chunker 1.17+）</strong>
                      <p>将源生物群系重映射到目标群系，例如 plains → cherry_grove</p>
                    </div>
                    <div className="chunker-mappings-actions">
                      <button
                        type="button"
                        className="panel-tool"
                        disabled={isJobActive}
                        onClick={() => setBiomeMappingsJson(SAMPLE_BIOME_MAPPINGS_JSON)}
                      >
                        填入示例模板
                      </button>
                      {biomeMappingsJson ? (
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={isJobActive}
                          onClick={() => setBiomeMappingsJson("")}
                        >
                          清空
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <textarea
                    className="chunker-code-area"
                    rows={3}
                    spellCheck={false}
                    placeholder='留空则保持默认群系映射，例如 {"minecraft:plains": "minecraft:cherry_grove"}'
                    value={biomeMappingsJson}
                    disabled={isJobActive}
                    onChange={(e) => setBiomeMappingsJson(e.target.value)}
                  />
                  {!biomeMappingsValidation.ok ? (
                    <p className="chunker-validation-err">{biomeMappingsValidation.error}</p>
                  ) : biomeMappingsJson.trim() ? (
                    <p className="chunker-validation-ok">生物群系映射 JSON 有效。</p>
                  ) : null}

                  <div className="chunker-mappings-head">
                    <div>
                      <strong>自定义维度注册表 JSON（Chunker 1.17+）</strong>
                      <p>为模组/数据包自定义维度指定 biomeHeight 与 fallbackBiome</p>
                    </div>
                    <div className="chunker-mappings-actions">
                      <button
                        type="button"
                        className="panel-tool"
                        disabled={isJobActive}
                        onClick={() => setCustomDimensionsJson(SAMPLE_CUSTOM_DIMENSIONS_JSON)}
                      >
                        填入示例模板
                      </button>
                      {customDimensionsJson ? (
                        <button
                          type="button"
                          className="panel-tool"
                          disabled={isJobActive}
                          onClick={() => setCustomDimensionsJson("")}
                        >
                          清空
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <textarea
                    className="chunker-code-area"
                    rows={5}
                    spellCheck={false}
                    placeholder="留空则仅使用默认维度与存档内置自定义维度…"
                    value={customDimensionsJson}
                    disabled={isJobActive}
                    onChange={(e) => setCustomDimensionsJson(e.target.value)}
                  />
                  {!customDimensionsValidation.ok ? (
                    <p className="chunker-validation-err">{customDimensionsValidation.error}</p>
                  ) : customDimensionsJson.trim() ? (
                    <p className="chunker-validation-ok">自定义维度 JSON 有效。</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {convertError ? (
            <div className="chunker-alert is-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <div>
                <strong>转换启动失败</strong>
                <p>{convertError}</p>
              </div>
            </div>
          ) : null}

          {/* STAGE 3: Live Progress / Result Card */}
          {job ? (
            <div className={`chunker-job-card is-${job.status}`}>
              <div className="chunker-job-header">
                <div className="chunker-job-title">
                  {job.status === "done" ? (
                    <CheckCircle2 size={20} className="is-success" aria-hidden="true" />
                  ) : job.status === "error" ? (
                    <AlertTriangle size={20} className="is-danger" aria-hidden="true" />
                  ) : job.status === "cancelled" ? (
                    <X size={20} aria-hidden="true" />
                  ) : (
                    <Loader2 size={20} className="is-spinning" aria-hidden="true" />
                  )}
                  <div>
                    <strong>
                      {job.sourceVersion} → {job.outputLabel}
                    </strong>
                    <span>{job.stateName}</span>
                  </div>
                </div>

                <div className="chunker-job-metrics">
                  <b>{job.percentage.toFixed(1)}%</b>
                  <small>已耗时 {formatDuration(job.startedAt, job.finishedAt ?? nowTick)}</small>
                </div>
              </div>

              <div className="chunker-progress-track" role="progressbar" aria-valuenow={Math.round(job.percentage)} aria-valuemin={0} aria-valuemax={100}>
                <span
                  className={`chunker-progress-fill is-${job.status}`}
                  style={{ width: `${Math.max(2, Math.min(100, job.percentage))}%` }}
                />
              </div>

              {job.error ? (
                <p className="chunker-job-error">{job.error}</p>
              ) : null}

              <div className="chunker-job-footer">
                {isJobActive ? (
                  <button
                    type="button"
                    className="panel-tool"
                    onClick={() => void handleCancelConversion()}
                  >
                    <X size={14} aria-hidden="true" />
                    取消转换
                  </button>
                ) : null}

                {job.status === "done" ? (
                  <>
                    {job.downloadUrl ? (
                      isAndroid ? (
                        <button
                          type="button"
                          className="panel-tool primary-tool chunker-download-link"
                          onClick={() => void handleAndroidSaveDownload()}
                        >
                          <Download size={15} aria-hidden="true" />
                          保存到下载目录（{isBedrockWriterId(job.outputType) ? ".mcworld" : ".zip"}
                          {job.archiveSize ? ` · ${formatByteSize(job.archiveSize)}` : ""}）
                        </button>
                      ) : (
                        <a
                          className="panel-tool primary-tool chunker-download-link"
                          href={job.downloadUrl}
                          download={job.archiveName}
                        >
                          <Download size={15} aria-hidden="true" />
                          下载 {isBedrockWriterId(job.outputType) ? ".mcworld" : ".zip"}
                          {job.archiveSize ? `（${formatByteSize(job.archiveSize)}）` : ""}
                        </a>
                      )
                    ) : null}

                    {job.canRevealInFinder && !isAndroid ? (
                      <button
                        type="button"
                        className="panel-tool"
                        onClick={() => void handleRevealInFinder()}
                      >
                        <FolderOpen size={15} aria-hidden="true" />
                        在{job.fileManagerLabel || fileManagerLabel}中显示
                      </button>
                    ) : null}

                    {job.localOutputPath ? (
                      <span className="chunker-local-out-note" title={job.localOutputPath}>
                        已保存至：{job.localOutputPath}
                      </span>
                    ) : null}
                  </>
                ) : null}
              </div>

              {finderMessage ? <p className="chunker-muted-note">{finderMessage}</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}
