"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  CloudUpload,
  Code2,
  Copy,
  Dices,
  Download,
  FileArchive,
  FolderOpen,
  Layers,
  Loader2,
  RefreshCw,
  Rocket,
  Upload,
  X,
} from "lucide-react";
import {
  createStudioUuid,
  createUuidV4,
  formatSelfTestSize,
  getSelfTestPrefix,
  HEX32_RE,
  isValidStudioUuid,
  normalizeUuid32,
  SELF_TEST_KIND_META,
  stripJsonComments,
  type SelfTestBuildResult,
  type SelfTestEngineStatus,
  type SelfTestPackageKind,
  type SelfTestPackageKindInput,
  type SelfTestUuidMode,
  type SelfTestZipInspection,
} from "../../lib/selftest-types";
import { Panel } from "./dashboard-widgets";

const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
const utf8Encoder = new TextEncoder();

function parseJsonLenientBytes(bytes: Uint8Array): unknown {
  let text = utf8Decoder.decode(bytes);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(stripJsonComments(text));
  }
}

async function readZipEntryBytesClient(
  file: File,
  entry: { localHeaderOffset: number; compressedSize: number; method: number },
): Promise<Uint8Array | null> {
  const headerSlice = await file
    .slice(entry.localHeaderOffset, entry.localHeaderOffset + 30)
    .arrayBuffer();
  const view = new DataView(headerSlice);
  if (view.byteLength < 30 || view.getUint32(0, true) !== 0x04034b50) return null;
  const nameLen = view.getUint16(26, true);
  const extraLen = view.getUint16(28, true);
  const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
  const compressedSlice = await file.slice(dataStart, dataStart + entry.compressedSize).arrayBuffer();
  if (entry.method === 0) return new Uint8Array(compressedSlice);
  if (entry.method === 8 && typeof DecompressionStream === "function") {
    const stream = new Blob([compressedSlice])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return null;
}

async function inspectZipClient(file: File): Promise<SelfTestZipInspection> {
  try {
    const tailLen = Math.min(file.size, 65557);
    const tailBuf = await file.slice(file.size - tailLen, file.size).arrayBuffer();
    const tailView = new DataView(tailBuf);

    let eocdOffset = -1;
    for (let i = tailView.byteLength - 22; i >= 0; i -= 1) {
      if (tailView.getUint32(i, true) === 0x06054b50) {
        const commentLen = tailView.getUint16(i + 20, true);
        if (i + 22 + commentLen === tailView.byteLength) {
          eocdOffset = i;
          break;
        }
      }
    }
    if (eocdOffset < 0) return { invalidZip: true };

    const totalEntries = tailView.getUint16(eocdOffset + 10, true);
    const cdSize = tailView.getUint32(eocdOffset + 12, true);
    const cdOffset = tailView.getUint32(eocdOffset + 16, true);
    if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      return { partial: true };
    }
    if (cdOffset + cdSize > file.size) return { invalidZip: true };

    const cdBuf = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
    const cdView = new DataView(cdBuf);
    const cdBytes = new Uint8Array(cdBuf);

    type EntryInfo = {
      parts: string[];
      isDir: boolean;
      method: number;
      compressedSize: number;
      uncompressedSize: number;
      localHeaderOffset: number;
      rel?: string[];
    };

    const entries = new Map<string, EntryInfo>();
    let pos = 0;
    while (pos + 46 <= cdBytes.length) {
      if (cdView.getUint32(pos, true) !== 0x02014b50) break;
      const method = cdView.getUint16(pos + 10, true);
      const compressedSize = cdView.getUint32(pos + 20, true);
      const uncompressedSize = cdView.getUint32(pos + 24, true);
      const nameLen = cdView.getUint16(pos + 28, true);
      const extraLen = cdView.getUint16(pos + 30, true);
      const commentLen = cdView.getUint16(pos + 32, true);
      const localHeaderOffset = cdView.getUint32(pos + 42, true);
      const rawName = utf8Decoder.decode(cdBytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;

      const isDir = rawName.endsWith("/");
      const cleanName = isDir ? rawName.slice(0, -1) : rawName;
      if (!cleanName) continue;
      const parts = cleanName.split("/");
      if (parts[0] === "__MACOSX" || parts[parts.length - 1] === ".DS_Store") continue;
      entries.set(parts.join("/"), {
        parts,
        isDir,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });
    }

    const levelRoots = new Set<string>();
    const studioRoots = new Set<string>();
    for (const entry of entries.values()) {
      if (entry.isDir) continue;
      const leaf = entry.parts[entry.parts.length - 1];
      if (leaf === "level.dat") levelRoots.add(entry.parts.slice(0, -1).join("/"));
      if (leaf === "studio.json" || leaf === "work.mcscfg") {
        studioRoots.add(entry.parts.slice(0, -1).join("/"));
      }
    }

    let rootParts: string[] = [];
    let isMap = false;
    if (levelRoots.size === 1) {
      isMap = true;
      const [rootStr] = levelRoots;
      rootParts = rootStr ? rootStr.split("/") : [];
    } else if (levelRoots.size > 1) {
      return { validLayout: false, missing: ["多地图"] };
    } else if (studioRoots.size === 1) {
      const [rootStr] = studioRoots;
      const candidate = rootStr ? rootStr.split("/") : [];
      if (candidate.length <= 1) rootParts = candidate;
    }

    const relativeEntries = new Map<string, EntryInfo & { rel: string[] }>();
    let outsideRoot = rootParts.length > 1;
    for (const entry of entries.values()) {
      if (rootParts.length === 1 && entry.parts[0] !== rootParts[0]) {
        if (isMap) {
          outsideRoot = true;
          break;
        }
        rootParts = [];
        break;
      }
    }
    for (const entry of entries.values()) {
      const rel = entry.parts.slice(rootParts.length);
      if (rel.length > 0) relativeEntries.set(rel.join("/"), { ...entry, rel });
    }

    const studioEntry = relativeEntries.get("studio.json");
    const workEntry = relativeEntries.get("work.mcscfg");
    const hasStudioMeta = Boolean((studioEntry && !studioEntry.isDir) || (workEntry && !workEntry.isDir));
    const hasDb = Array.from(relativeEntries.values()).some((e) => !e.isDir && e.rel[0] === "db");

    let behaviorPackCount = 0;
    let resourcePackCount = 0;
    let hasTextureAssets = false;
    let hasBehaviorAssets = false;
    let fileCount = 0;

    for (const entry of relativeEntries.values()) {
      if (entry.isDir) continue;
      fileCount += 1;
      const lowerRel = entry.rel.map((p) => p.toLowerCase());
      if (
        lowerRel.includes("textures") ||
        lowerRel.includes("materials") ||
        lowerRel.includes("shaders") ||
        lowerRel.includes("subpacks")
      ) {
        hasTextureAssets = true;
      }
      if (
        lowerRel.includes("behavior_packs") ||
        lowerRel.includes("scripts") ||
        lowerRel.includes("entities") ||
        lowerRel.includes("recipes")
      ) {
        hasBehaviorAssets = true;
      }
      if (lowerRel[lowerRel.length - 1] === "manifest.json") {
        let kind: "bp" | "rp" | null = null;
        if (entry.uncompressedSize < 512 * 1024) {
          try {
            const bytes = await readZipEntryBytesClient(file, entry);
            if (bytes) {
              const obj = parseJsonLenientBytes(bytes) as Record<string, unknown> | null;
              if (obj && Array.isArray(obj.modules)) {
                for (const m of obj.modules) {
                  const t = String((m as Record<string, unknown>)?.type || "").toLowerCase();
                  if (t === "data" || t === "script" || t === "javascript") kind = "bp";
                  else if (t === "resources" || t === "skin_pack" || t === "world_template") kind = "rp";
                }
              }
            }
          } catch {
            // fallback to path
          }
        }
        if (!kind) {
          const joined = lowerRel.join("/");
          if (joined.includes("behavior_pack") || joined.includes("_bp/") || joined.includes("/bp/")) kind = "bp";
          else if (joined.includes("resource_pack") || joined.includes("_rp/") || joined.includes("/rp/")) kind = "rp";
        }
        if (kind === "bp") behaviorPackCount += 1;
        else if (kind === "rp") resourcePackCount += 1;
      }
    }

    let detectedKind: SelfTestPackageKind | undefined;
    const missing: string[] = [];
    if (isMap) {
      detectedKind = "map";
      if (!hasDb) missing.push("db/");
      if (outsideRoot) missing.push("层级错误");
    } else if (behaviorPackCount > 0 || hasBehaviorAssets) {
      detectedKind = "mod";
    } else if (resourcePackCount > 0 || hasTextureAssets) {
      detectedKind = "texture";
    } else {
      missing.push("level.dat / manifest.json");
    }

    let studioId: string | null = null;
    let workUid: string | null = null;
    let workName: string | null = null;
    if (studioEntry && !studioEntry.isDir && studioEntry.uncompressedSize < 512 * 1024) {
      try {
        const bytes = await readZipEntryBytesClient(file, studioEntry);
        if (bytes) {
          const obj = parseJsonLenientBytes(bytes) as Record<string, unknown> | null;
          if (typeof obj?.Id === "string") studioId = obj.Id;
        }
      } catch {
        // ignore
      }
    }
    if (workEntry && !workEntry.isDir && workEntry.uncompressedSize < 512 * 1024) {
      try {
        const bytes = await readZipEntryBytesClient(file, workEntry);
        if (bytes) {
          const obj = parseJsonLenientBytes(bytes) as Record<string, unknown> | null;
          if (typeof obj?.UID === "string") workUid = obj.UID;
          if (typeof obj?.Name === "string" && obj.Name.trim()) workName = obj.Name.trim();
        }
      } catch {
        // ignore
      }
    }

    const rootFolder = rootParts.length === 1 ? rootParts[0] : null;
    let originalProjectId: string | null = null;
    let idsAligned = false;
    if (rootFolder && HEX32_RE.test(rootFolder) && rootFolder === studioId && rootFolder === workUid) {
      originalProjectId = rootFolder;
      idsAligned = true;
    } else if (studioId && HEX32_RE.test(studioId)) {
      originalProjectId = studioId;
    } else if (workUid && HEX32_RE.test(workUid)) {
      originalProjectId = workUid;
    }

    return {
      validLayout: Boolean(detectedKind) && missing.length === 0,
      detectedKind,
      hasStudioMeta,
      missing,
      fileCount,
      behaviorPackCount,
      resourcePackCount,
      originalProjectId,
      idsAligned,
      workName,
    };
  } catch {
    return { partial: true };
  }
}

export function SelfTestPanel({
  active,
  onHandOffToRelease,
}: {
  active: boolean;
  onHandOffToRelease?: (build: SelfTestBuildResult, mode: "update" | "create") => void;
}) {
  const [status, setStatus] = useState<SelfTestEngineStatus | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);

  // Source input: uploaded File OR local archive path
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [localZipPath, setLocalZipPath] = useState("");
  const [inspection, setInspection] = useState<SelfTestZipInspection | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  // Form options
  const [packageKind, setPackageKind] = useState<SelfTestPackageKindInput>("auto");
  const [projectName, setProjectName] = useState("");
  const [uuidMode, setUuidMode] = useState<SelfTestUuidMode>("random");
  const [generatedProjectId, setGeneratedProjectId] = useState(() => createStudioUuid());
  const [customUuid, setCustomUuid] = useState("");
  const [randomizeBp, setRandomizeBp] = useState(false);
  const [randomizeRp, setRandomizeRp] = useState(false);
  const [localOutputDir, setLocalOutputDir] = useState("");

  // Conversion & results
  const [isConverting, setIsConverting] = useState(false);
  const [convertPhase, setConvertPhase] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [errorDetail, setErrorDetail] = useState("");
  const [currentBuild, setCurrentBuild] = useState<SelfTestBuildResult | null>(null);
  const [history, setHistory] = useState<SelfTestBuildResult[]>([]);
  const [toast, setToast] = useState("");
  const [revealMsg, setRevealMsg] = useState("");

  // 7-Zip one-click installer state
  const [sevenZipInstallState, setSevenZipInstallState] = useState<{
    status: "idle" | "running" | "done" | "error";
    message: string;
    percent: number;
    error?: string;
  } | null>(null);
  const installPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Quick UUID generator popover
  const [isUuidToolOpen, setIsUuidToolOpen] = useState(false);
  const [quickStudioUuid, setQuickStudioUuid] = useState(() => createStudioUuid());
  const [quickBpUuids, setQuickBpUuids] = useState(() => [createUuidV4(), createUuidV4()]);
  const [quickRpUuids, setQuickRpUuids] = useState(() => [createUuidV4(), createUuidV4()]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uuidPopoverRef = useRef<HTMLDivElement | null>(null);
  const hasLoadedStatusRef = useRef(false);
  const inspectTokenRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function showToast(message: string) {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(""), 1800);
  }

  async function copyText(text: string, label = "已复制") {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(label);
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
      showToast(label);
    }
  }

  async function loadStatus() {
    setIsLoadingStatus(true);
    try {
      const res = await fetch("/api/selftest/status", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = (await res.json()) as { ok?: boolean; status?: SelfTestEngineStatus };
      if (data.ok && data.status) setStatus(data.status);
    } catch {
      // ignore
    } finally {
      setIsLoadingStatus(false);
    }
  }

  useEffect(() => {
    return () => {
      if (installPollRef.current) clearInterval(installPollRef.current);
    };
  }, []);

  async function handleAutoInstall7Zip() {
    if (sevenZipInstallState?.status === "running") return;
    setSevenZipInstallState({
      status: "running",
      message: "正在启动官方 7-Zip 引擎自动下载…",
      percent: 4,
    });

    const stopPoll = () => {
      if (installPollRef.current) {
        clearInterval(installPollRef.current);
        installPollRef.current = null;
      }
    };

    const pollOnce = async () => {
      try {
        const res = await fetch("/api/selftest/install-env", {
          cache: "no-store",
          credentials: "same-origin",
        });
        const data = (await res.json()) as {
          ok?: boolean;
          install?: {
            status: "idle" | "running" | "done" | "error";
            message: string;
            percent: number;
            error?: string;
          };
          status?: SelfTestEngineStatus;
        };
        if (data.status) setStatus(data.status);
        if (data.install) {
          setSevenZipInstallState(data.install);
          if (data.install.status === "done") {
            stopPoll();
            showToast("7-Zip 引擎部署成功！");
            void loadStatus();
          } else if (data.install.status === "error") {
            stopPoll();
          }
        }
      } catch {
        // retry on next tick
      }
    };

    try {
      const startRes = await fetch("/api/selftest/install-env", {
        method: "POST",
        credentials: "same-origin",
      });
      const startData = (await startRes.json()) as {
        ok?: boolean;
        error?: string;
        install?: {
          status: "idle" | "running" | "done" | "error";
          message: string;
          percent: number;
          error?: string;
        };
      };
      if (!startRes.ok || !startData.ok) {
        setSevenZipInstallState({
          status: "error",
          message: startData.error || "无法启动 7-Zip 自动部署",
          percent: 0,
          error: startData.error,
        });
        return;
      }
      if (startData.install) setSevenZipInstallState(startData.install);
      stopPoll();
      installPollRef.current = setInterval(() => void pollOnce(), 650);
      void pollOnce();
    } catch (err) {
      setSevenZipInstallState({
        status: "error",
        message: err instanceof Error ? err.message : "启动下载失败，请重试",
        percent: 0,
      });
    }
  }

  useEffect(() => {
    if (!active || hasLoadedStatusRef.current) return;
    hasLoadedStatusRef.current = true;
    void loadStatus();
  }, [active]);

  useEffect(() => {
    if (!isUuidToolOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (uuidPopoverRef.current && !uuidPopoverRef.current.contains(event.target as Node)) {
        setIsUuidToolOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setIsUuidToolOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [isUuidToolOpen]);

  const hasSource = Boolean(sourceFile || localZipPath.trim());
  const sourceDisplayName = sourceFile
    ? sourceFile.name
    : localZipPath.trim().split(/[\\/]/).pop() || "";

  const effectiveKind: SelfTestPackageKind =
    packageKind === "auto" ? inspection?.detectedKind || "map" : packageKind;
  const effectivePrefix = getSelfTestPrefix(effectiveKind);

  const plannedBaseName = useMemo(() => {
    const custom = projectName.trim();
    if (custom) return custom;
    if (sourceDisplayName) {
      return sourceDisplayName
        .replace(/\.(zip|mcworld|mcaddon|mcpack)$/i, "")
        .replace(/^Cpp_(Map|Mod|Texture)_/i, "");
    }
    return "工程名";
  }, [projectName, sourceDisplayName]);

  const plannedFilename = `${effectivePrefix}${plannedBaseName}.zip`;

  const activeProjectId = useMemo(() => {
    if (uuidMode === "random") return generatedProjectId;
    if (uuidMode === "keep") {
      return inspection?.originalProjectId && inspection?.idsAligned
        ? inspection.originalProjectId
        : null;
    }
    const clean = normalizeUuid32(customUuid);
    return HEX32_RE.test(clean) ? clean : null;
  }, [uuidMode, generatedProjectId, inspection, customUuid]);

  const customClean = normalizeUuid32(customUuid);
  const customValid = HEX32_RE.test(customClean);
  const customHexOnly = /^[0-9a-f]*$/.test(customClean);
  const canGenerate =
    hasSource &&
    !isConverting &&
    Boolean(status?.available ?? true) &&
    !(uuidMode === "custom" && !customValid);

  const fileManagerLabel = status?.fileManagerLabel || "文件管理器";

  async function handleSelectFile(file: File) {
    if (isConverting) return;
    if (!/\.(zip|mcworld|mcaddon|mcpack)$/i.test(file.name)) {
      setErrorMsg("请选择 .zip / .mcworld / .mcaddon / .mcpack 资源压缩包。");
      setErrorDetail("");
      return;
    }
    if (file.size === 0 || file.size > 0xfffffffe) {
      setErrorMsg("存档应非空且小于 4 GB。");
      setErrorDetail("");
      return;
    }

    setSourceFile(file);
    setLocalZipPath("");
    setInspection(null);
    setCurrentBuild(null);
    setErrorMsg("");
    setErrorDetail("");
    setRevealMsg("");
    if (uuidMode === "random") setGeneratedProjectId(createStudioUuid());

    const token = ++inspectTokenRef.current;
    const parsed = await inspectZipClient(file);
    if (token !== inspectTokenRef.current) return;
    setInspection(parsed);
  }

  function clearSource() {
    if (isConverting) return;
    inspectTokenRef.current += 1;
    setSourceFile(null);
    setLocalZipPath("");
    setInspection(null);
    setCurrentBuild(null);
    setErrorMsg("");
    setErrorDetail("");
    setRevealMsg("");
  }

  async function handlePickNative(mode: "zip" | "outputDir") {
    try {
      const res = await fetch("/api/selftest/pick", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode }),
        credentials: "same-origin",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        cancelled?: boolean;
        path?: string;
        error?: string;
      };
      if (!data.ok) {
        setErrorMsg(data.error || `无法打开${fileManagerLabel}`);
        return;
      }
      if (data.cancelled || !data.path) return;
      if (mode === "outputDir") {
        setLocalOutputDir(data.path);
      } else {
        setSourceFile(null);
        setInspection(null);
        setLocalZipPath(data.path);
        setCurrentBuild(null);
        setErrorMsg("");
        setErrorDetail("");
      }
    } catch {
      setErrorMsg(`打开${fileManagerLabel}失败`);
    }
  }

  async function runConvert(overrideProjectId?: string) {
    if (!hasSource || isConverting) return;

    const customName = projectName.trim();
    if (/[<>:"/\\|?*\u0000-\u001f]/u.test(customName) || customName.endsWith(".")) {
      setErrorMsg("工程名包含非法字符或以句点结尾。");
      setErrorDetail("");
      return;
    }
    if (utf8Encoder.encode(plannedFilename).length > 255) {
      setErrorMsg("工程名过长，请缩短后重试。");
      setErrorDetail("");
      return;
    }

    let requestedId = overrideProjectId || "";
    if (!requestedId) {
      if (uuidMode === "random") {
        requestedId = generatedProjectId;
      } else if (uuidMode === "custom") {
        if (!customValid) {
          setErrorMsg("请输入有效的 32 位或 36 位工程 UUID。");
          setErrorDetail("");
          return;
        }
        requestedId = customClean;
      }
    }

    setErrorMsg("");
    setErrorDetail("");
    setRevealMsg("");
    setCurrentBuild(null);
    setIsConverting(true);
    setConvertPhase("7-Zip 封装与字节校验中…");

    try {
      let response: Response;
      if (sourceFile) {
        const formData = new FormData();
        formData.append("file", sourceFile);
        formData.append("packageKind", packageKind);
        if (customName) formData.append("projectName", customName);
        formData.append("uuidMode", overrideProjectId ? "random" : uuidMode);
        if (requestedId) formData.append("projectId", requestedId);
        formData.append("randomizeBp", randomizeBp ? "1" : "0");
        formData.append("randomizeRp", randomizeRp ? "1" : "0");
        if (localOutputDir.trim()) formData.append("localOutputDir", localOutputDir.trim());
        response = await fetch("/api/selftest/convert", {
          method: "POST",
          body: formData,
          credentials: "same-origin",
        });
      } else {
        response = await fetch("/api/selftest/convert", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            localZipPath: localZipPath.trim(),
            packageKind,
            projectName: customName || undefined,
            uuidMode: overrideProjectId ? "random" : uuidMode,
            projectId: requestedId || undefined,
            randomizeBp,
            randomizeRp,
            localOutputDir: localOutputDir.trim() || undefined,
          }),
          credentials: "same-origin",
        });
      }

      const rawText = await response.text();
      let payload: {
        ok?: boolean;
        build?: SelfTestBuildResult;
        error?: string;
        detail?: string;
      } = {};
      try {
        payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
      } catch {
        if (response.status === 413) {
          setErrorMsg("压缩包体积超过服务端上传限制，请改用「读取本机压缩包路径」打包。");
        } else {
          setErrorMsg(`打包接口返回异常 (${response.status})：${rawText.slice(0, 120) || "空响应"}`);
        }
        return;
      }
      if (!response.ok || !payload.ok || !payload.build) {
        setErrorMsg(payload.error || "打包失败，请检查 ZIP 存档。");
        setErrorDetail(payload.detail || "");
        return;
      }

      setCurrentBuild(payload.build);
      setHistory((prev) => [payload.build!, ...prev].slice(0, 8));
      showToast("自测包已生成并通过字节校验 ✓");
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "打包失败，请重试。");
    } finally {
      setIsConverting(false);
      setConvertPhase("");
    }
  }

  async function handleReveal(buildId: string) {
    setRevealMsg("");
    try {
      const res = await fetch("/api/selftest/open", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ buildId }),
        credentials: "same-origin",
      });
      const data = (await res.json()) as { ok?: boolean; path?: string; error?: string };
      if (data.ok) {
        setRevealMsg(`已在${fileManagerLabel}中定位：${data.path ?? ""}`);
      } else {
        setRevealMsg(data.error || `无法打开${fileManagerLabel}`);
      }
    } catch {
      setRevealMsg(`打开${fileManagerLabel}失败`);
    }
  }

  function plannedPacksText() {
    if (randomizeBp && randomizeRp) return "随机行为包 + 资源包";
    if (randomizeBp) return "仅随机行为包";
    if (randomizeRp) return "仅随机资源包";
    return "保持原样";
  }

  function completedPacksText(build: SelfTestBuildResult) {
    if (!randomizeBp && !randomizeRp) return "保持原样";
    const parts: string[] = [];
    if (randomizeBp) parts.push(build.bpUuidsUpdated > 0 ? `行为包 ×${build.bpUuidsUpdated}` : "无行为包");
    if (randomizeRp) parts.push(build.rpUuidsUpdated > 0 ? `资源包 ×${build.rpUuidsUpdated}` : "无资源包");
    return parts.join(" · ");
  }

  const displayOutputUuid = currentBuild?.projectId || activeProjectId;
  const previewState = isConverting
    ? { key: "working", text: "封装校验中" }
    : currentBuild
      ? { key: "ready", text: "校验通过 ✓" }
      : errorMsg
        ? { key: "error", text: "打包失败" }
        : hasSource
          ? { key: "idle", text: "准备就绪" }
          : { key: "idle", text: "待选存档" };

  return (
    <Panel
      className="selftest-panel"
      hidden={!active}
      id="selftest"
      eyebrow="Studio Cpp_Map · Win / Mac 通用"
      title="自测打包"
      action={
        <div className="panel-action-group">
          <div className="selftest-popover-anchor" ref={uuidPopoverRef}>
            <button
              type="button"
              className="panel-tool"
              aria-expanded={isUuidToolOpen}
              onClick={() => setIsUuidToolOpen((open) => !open)}
            >
              <Dices size={14} aria-hidden="true" />
              UUID 生成器
            </button>

            {isUuidToolOpen ? (
              <div className="selftest-uuid-popover" role="dialog" aria-label="随机 UUID 生成器">
                <div className="selftest-pop-head">
                  <strong>随机 UUID 生成器</strong>
                  <button
                    type="button"
                    className="selftest-text-link"
                    onClick={() => {
                      setQuickStudioUuid(createStudioUuid());
                      setQuickBpUuids([createUuidV4(), createUuidV4()]);
                      setQuickRpUuids([createUuidV4(), createUuidV4()]);
                    }}
                  >
                    全部刷新
                  </button>
                </div>

                <div className="selftest-pop-section">
                  <div className="selftest-pop-label">
                    <span>工程 ID（32 位）</span>
                  </div>
                  <div className="selftest-pop-row">
                    <code>{quickStudioUuid}</code>
                    <button
                      type="button"
                      className="selftest-pop-btn"
                      onClick={() => setQuickStudioUuid(createStudioUuid())}
                      title="刷新"
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="selftest-pop-btn"
                      onClick={() => void copyText(quickStudioUuid, "已复制工程 ID")}
                    >
                      复制
                    </button>
                    <button
                      type="button"
                      className="selftest-pop-btn is-accent"
                      onClick={() => {
                        setUuidMode("random");
                        setGeneratedProjectId(quickStudioUuid);
                        setCurrentBuild(null);
                        setIsUuidToolOpen(false);
                        showToast("已应用到工程 UUID");
                      }}
                    >
                      填入
                    </button>
                  </div>
                </div>

                <div className="selftest-pop-section">
                  <div className="selftest-pop-label">
                    <span>行为包 · Behavior Pack</span>
                    <button
                      type="button"
                      className="selftest-text-link"
                      onClick={() => setQuickBpUuids([createUuidV4(), createUuidV4()])}
                    >
                      刷新
                    </button>
                  </div>
                  {["Header", "Module"].map((role, idx) => (
                    <div className="selftest-pop-row" key={`bp-${role}`}>
                      <span className="selftest-pop-tag">{role}</span>
                      <code>{quickBpUuids[idx]}</code>
                      <button
                        type="button"
                        className="selftest-pop-btn"
                        onClick={() => void copyText(quickBpUuids[idx], `已复制行为包 ${role} UUID`)}
                      >
                        复制
                      </button>
                    </div>
                  ))}
                </div>

                <div className="selftest-pop-section">
                  <div className="selftest-pop-label">
                    <span>资源包 · Resource Pack</span>
                    <button
                      type="button"
                      className="selftest-text-link"
                      onClick={() => setQuickRpUuids([createUuidV4(), createUuidV4()])}
                    >
                      刷新
                    </button>
                  </div>
                  {["Header", "Module"].map((role, idx) => (
                    <div className="selftest-pop-row" key={`rp-${role}`}>
                      <span className="selftest-pop-tag">{role}</span>
                      <code>{quickRpUuids[idx]}</code>
                      <button
                        type="button"
                        className="selftest-pop-btn"
                        onClick={() => void copyText(quickRpUuids[idx], `已复制资源包 ${role} UUID`)}
                      >
                        复制
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      }
    >
      {status && !status.available ? (
        <div className="chunker-alert is-error chunker-env-alert" role="alert">
          <AlertTriangle size={17} aria-hidden="true" />
          <div className="chunker-alert-body">
            <div className="chunker-env-alert-row">
              <div>
                <strong>7-Zip 封装工具未就绪</strong>
                <p>{status.error}</p>
              </div>
              <button
                type="button"
                className="chunker-install-btn"
                disabled={sevenZipInstallState?.status === "running"}
                onClick={() => void handleAutoInstall7Zip()}
              >
                {sevenZipInstallState?.status === "running" ? (
                  <>
                    <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                    正在自动部署（{sevenZipInstallState.percent}%）
                  </>
                ) : (
                  <>
                    <Download size={14} aria-hidden="true" />
                    {sevenZipInstallState?.status === "error" ? "重试自动下载 7-Zip" : "一键自动下载部署 7-Zip"}
                  </>
                )}
              </button>
            </div>
            {sevenZipInstallState && sevenZipInstallState.status !== "idle" ? (
              <div className="chunker-install-status">
                <div className="chunker-install-meta">
                  <span>{sevenZipInstallState.message}</span>
                  <span>{sevenZipInstallState.percent}%</span>
                </div>
                <div
                  className="chunker-install-track"
                  role="progressbar"
                  aria-valuenow={sevenZipInstallState.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`chunker-install-fill ${
                      sevenZipInstallState.status === "error"
                        ? "is-error"
                        : sevenZipInstallState.status === "done"
                          ? "is-done"
                          : ""
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, sevenZipInstallState.percent))}%` }}
                  />
                </div>
              </div>
            ) : (
              <p className="chunker-install-hint">
                点击按钮将自动下载官方绿色便携版 7-Zip（约 1.5 MB）到 <code>.runtime/7zip/</code>，无需手动配置环境变量。
              </p>
            )}
          </div>
        </div>
      ) : null}

      <div className="selftest-split">
        {/* Left Pane: Archive + Project Name + Project UUID */}
        <div className="selftest-main-card">
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.mcworld,.mcaddon,.mcpack,application/zip"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleSelectFile(file);
            }}
          />

          {!sourceFile ? (
            <div
              className={`chunker-dropzone selftest-dropzone ${isDragOver ? "is-dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragOver(true);
              }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragOver(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleSelectFile(file);
              }}
            >
              <div className="chunker-dropzone-icon">
                <Upload size={26} aria-hidden="true" />
              </div>
              <h3>拖入地图 / 模组 / 材质压缩包</h3>
              <p>支持 `.zip` / `.mcworld` / `.mcaddon` / `.mcpack`，自动识别地图、模组组件或材质光影并按 Windows Studio 规范封装校验</p>
              <button
                type="button"
                className="panel-tool primary-tool"
                disabled={isConverting}
                onClick={() => fileInputRef.current?.click()}
              >
                <FileArchive size={15} aria-hidden="true" />
                选择资源压缩包
              </button>
            </div>
          ) : (
            <div className="selftest-loaded-card">
              <div className="selftest-loaded-icon">
                <Box size={20} aria-hidden="true" />
              </div>
              <div className="selftest-loaded-meta">
                <div className="selftest-loaded-title-row">
                  <strong title={sourceFile.name}>{sourceFile.name}</strong>
                  {inspection?.invalidZip ? (
                    <span className="selftest-chip is-warn">压缩包损坏</span>
                  ) : inspection && !inspection.partial && !inspection.validLayout ? (
                    <span className="selftest-chip is-warn">
                      缺 {inspection.missing?.join("/")}
                    </span>
                  ) : inspection?.validLayout ? (
                    <span className="selftest-chip is-ok">
                      {inspection.detectedKind ? SELF_TEST_KIND_META[inspection.detectedKind].label : "结构完整"} ✓
                    </span>
                  ) : null}
                </div>
                <span className="selftest-loaded-sub">
                  {formatSelfTestSize(sourceFile.size)}
                  {inspection?.fileCount ? ` · ${inspection.fileCount.toLocaleString("zh-CN")} 文件` : ""}
                  {inspection?.originalProjectId
                    ? ` · 原 ID ${inspection.originalProjectId.slice(0, 8)}…`
                    : ""}
                </span>
              </div>
              <div className="selftest-loaded-actions">
                <button
                  type="button"
                  className="panel-tool"
                  disabled={isConverting}
                  onClick={() => fileInputRef.current?.click()}
                >
                  更换
                </button>
                <button
                  type="button"
                  className="panel-tool"
                  disabled={isConverting}
                  aria-label="移除资源包"
                  onClick={clearSource}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Local ZIP path (for huge archives on Windows / macOS) */}
          <div className="chunker-field">
            <span>或直接读取本机压缩包路径（大包免上传）</span>
            <div className="chunker-path-row">
              <input
                type="text"
                className="chunker-input"
                placeholder="粘贴本地 .zip / .mcworld / .mcaddon / .mcpack 路径"
                value={localZipPath}
                disabled={isConverting}
                onChange={(e) => {
                  setLocalZipPath(e.target.value);
                  if (e.target.value.trim()) {
                    setSourceFile(null);
                    setInspection(null);
                  }
                  setCurrentBuild(null);
                }}
              />
              {status?.canPickNative ? (
                <button
                  type="button"
                  className="panel-tool"
                  disabled={isConverting}
                  onClick={() => void handlePickNative("zip")}
                >
                  <FolderOpen size={14} aria-hidden="true" />
                  在{fileManagerLabel}中选择
                </button>
              ) : null}
            </div>
          </div>

          {/* Package Kind Switcher: Map / Mod / Texture */}
          <div className="chunker-field">
            <div className="selftest-field-head">
              <span>资源类型（支持地图 / 模组 / 材质光影）</span>
              <div className="chunker-segmented is-compact" role="radiogroup" aria-label="自测资源类型">
                {(
                  [
                    ["auto", "自动识别"],
                    ["map", "地图"],
                    ["mod", "模组"],
                    ["texture", "材质"],
                  ] as const
                ).map(([kindVal, label]) => (
                  <button
                    key={kindVal}
                    type="button"
                    role="radio"
                    aria-checked={packageKind === kindVal}
                    className={packageKind === kindVal ? "is-active" : ""}
                    disabled={isConverting}
                    onClick={() => {
                      setPackageKind(kindVal);
                      setCurrentBuild(null);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Project Name */}
          <div className="chunker-field">
            <div className="selftest-field-head">
              <span>工程名</span>
              {inspection?.workName && inspection.workName !== plannedBaseName ? (
                <button
                  type="button"
                  className="selftest-text-link"
                  onClick={() => {
                    setProjectName(inspection.workName || "");
                    setCurrentBuild(null);
                  }}
                >
                  填入：{inspection.workName}
                </button>
              ) : null}
            </div>
            <div className="selftest-name-box">
              <span className="selftest-affix">{effectivePrefix}</span>
              <input
                type="text"
                placeholder="默认沿用压缩包名"
                maxLength={220}
                value={projectName}
                disabled={isConverting}
                onChange={(e) => {
                  setProjectName(e.target.value);
                  setCurrentBuild(null);
                  setErrorMsg("");
                }}
              />
              <span className="selftest-affix">.zip</span>
            </div>
          </div>

          {/* Project UUID */}
          <div className="chunker-field">
            <div className="selftest-field-head">
              <span>工程 UUID（同步写入目录名 / studio.json / work.mcscfg）</span>
              <div className="chunker-segmented is-compact" role="radiogroup" aria-label="工程 UUID 模式">
                {(
                  [
                    ["random", "随机生成"],
                    ["keep", "保留原 ID"],
                    ["custom", "自定义"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={uuidMode === mode}
                    className={uuidMode === mode ? "is-active" : ""}
                    disabled={isConverting}
                    onClick={() => {
                      setUuidMode(mode);
                      setCurrentBuild(null);
                      setErrorMsg("");
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {uuidMode !== "custom" ? (
              <div className="selftest-uuid-bar">
                <code className={activeProjectId ? "" : "is-muted"}>
                  {uuidMode === "random"
                    ? generatedProjectId
                    : activeProjectId || "沿用原存档 ID（未对齐时自动随机）"}
                </code>
                <div className="selftest-uuid-actions">
                  {uuidMode === "random" ? (
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={isConverting}
                      onClick={() => {
                        setGeneratedProjectId(createStudioUuid());
                        setCurrentBuild(null);
                      }}
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      换一个
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="panel-tool"
                    disabled={!activeProjectId}
                    onClick={() => activeProjectId && void copyText(activeProjectId, "已复制工程 UUID")}
                    title="复制工程 UUID"
                  >
                    <Copy size={13} aria-hidden="true" />
                    复制
                  </button>
                </div>
              </div>
            ) : (
              <div className={`selftest-uuid-bar is-custom ${customUuid && !customValid ? "is-invalid" : ""}`}>
                <input
                  type="text"
                  className="chunker-input"
                  placeholder="粘贴 32 位或 36 位标准 UUID"
                  maxLength={40}
                  value={customUuid}
                  disabled={isConverting}
                  onChange={(e) => {
                    setCustomUuid(e.target.value);
                    setCurrentBuild(null);
                    setErrorMsg("");
                  }}
                  onBlur={() => {
                    if (customValid && customUuid !== customClean) {
                      setCustomUuid(customClean);
                      showToast("已转为 32 位格式");
                    }
                  }}
                />
                <span
                  className={`selftest-uuid-counter ${
                    customValid ? "is-ok" : customUuid && !customValid ? "is-err" : ""
                  }`}
                >
                  {customValid ? "✓" : !customUuid ? "0/32" : customHexOnly ? `${customClean.length}/32` : "无效"}
                </span>
                <button
                  type="button"
                  className="panel-tool"
                  disabled={isConverting}
                  onClick={() => {
                    setCustomUuid(createStudioUuid());
                    setCurrentBuild(null);
                  }}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  随机
                </button>
              </div>
            )}
          </div>

          {/* Optional Local Output Dir */}
          <div className="chunker-field">
            <span>本地输出目录（可选，留空则直接浏览器下载）</span>
            <div className="chunker-path-row">
              <input
                type="text"
                className="chunker-input"
                placeholder="留空直接下载，或选择本机保存目录"
                value={localOutputDir}
                disabled={isConverting}
                onChange={(e) => setLocalOutputDir(e.target.value)}
              />
              {status?.canPickNative ? (
                <button
                  type="button"
                  className="panel-tool"
                  disabled={isConverting}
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
                  disabled={isConverting}
                  onClick={() => setLocalOutputDir("")}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          {errorMsg ? (
            <div className="chunker-alert is-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <div>
                <strong>{errorMsg}</strong>
                {errorDetail && errorDetail !== errorMsg ? <p>{errorDetail}</p> : null}
              </div>
            </div>
          ) : null}
        </div>

        {/* Right Inspector Pane */}
        <div className="selftest-inspector-col">
          <div className="selftest-inspector-card">
            <span className="chunker-sub-label">附加包随机 UUID（自动同步 manifest 与依赖引用）</span>
            <div className="selftest-pack-list">
              <label className="selftest-pack-card">
                <div className="selftest-pack-icon is-bp">
                  <Code2 size={17} aria-hidden="true" />
                </div>
                <div className="selftest-pack-info">
                  <div>
                    <strong>行为包 UUID</strong>
                    {typeof inspection?.behaviorPackCount === "number" ? (
                      <span className="selftest-count-pill">
                        {inspection.behaviorPackCount > 0 ? `×${inspection.behaviorPackCount}` : "0"}
                      </span>
                    ) : null}
                  </div>
                  <small>Behavior Pack · 同步 world_behavior_packs</small>
                </div>
                <input
                  type="checkbox"
                  checked={randomizeBp}
                  disabled={isConverting}
                  onChange={(e) => {
                    setRandomizeBp(e.target.checked);
                    setCurrentBuild(null);
                  }}
                />
              </label>

              <label className="selftest-pack-card">
                <div className="selftest-pack-icon is-rp">
                  <Layers size={17} aria-hidden="true" />
                </div>
                <div className="selftest-pack-info">
                  <div>
                    <strong>资源包 UUID</strong>
                    {typeof inspection?.resourcePackCount === "number" ? (
                      <span className="selftest-count-pill">
                        {inspection.resourcePackCount > 0 ? `×${inspection.resourcePackCount}` : "0"}
                      </span>
                    ) : null}
                  </div>
                  <small>Resource Pack · 同步 world_resource_packs</small>
                </div>
                <input
                  type="checkbox"
                  checked={randomizeRp}
                  disabled={isConverting}
                  onChange={(e) => {
                    setRandomizeRp(e.target.checked);
                    setCurrentBuild(null);
                  }}
                />
              </label>
            </div>
          </div>

          <div className={`selftest-preview-card ${currentBuild ? "is-ready" : ""}`}>
            <div className="selftest-preview-head">
              <span className="chunker-sub-label">输出包预览</span>
              <span className={`selftest-state-badge is-${previewState.key}`}>
                {previewState.key === "ready" ? (
                  <CheckCircle2 size={13} aria-hidden="true" />
                ) : previewState.key === "working" ? (
                  <Loader2 size={13} className="is-spinning" aria-hidden="true" />
                ) : null}
                {previewState.text}
              </span>
            </div>

            <div className="selftest-preview-filename">
              {currentBuild?.outputName || plannedFilename}
            </div>

            <div className="selftest-specs">
              <div className="selftest-spec-row">
                <span>工程 ID</span>
                <button
                  type="button"
                  className="selftest-copy-inline"
                  disabled={!displayOutputUuid}
                  onClick={() =>
                    displayOutputUuid && void copyText(displayOutputUuid, "已复制工程 UUID")
                  }
                  title={displayOutputUuid ? `点击复制：${displayOutputUuid}` : ""}
                >
                  <code>
                    {displayOutputUuid
                      ? `${displayOutputUuid.slice(0, 12)}…${displayOutputUuid.slice(-6)}`
                      : "打包时确定"}
                  </code>
                  {displayOutputUuid ? <Copy size={12} aria-hidden="true" /> : null}
                </button>
              </div>
              <div className="selftest-spec-row">
                <span>附加包</span>
                <strong>{currentBuild ? completedPacksText(currentBuild) : plannedPacksText()}</strong>
              </div>
              <div className="selftest-spec-row">
                <span>包体</span>
                <strong>
                  {currentBuild
                    ? `${formatSelfTestSize(currentBuild.size)} · ${currentBuild.files.toLocaleString("zh-CN")} 文件`
                    : sourceFile
                      ? `${formatSelfTestSize(sourceFile.size)}${
                          inspection?.fileCount ? ` · ${inspection.fileCount.toLocaleString("zh-CN")} 文件` : ""
                        }`
                      : localZipPath.trim()
                        ? "本地路径直读"
                        : "—"}
                </strong>
              </div>
            </div>

            <div className="selftest-actions">
              {!currentBuild ? (
                <button
                  type="button"
                  className="panel-tool primary-tool selftest-primary-btn"
                  disabled={!canGenerate}
                  onClick={() => void runConvert()}
                >
                  {isConverting ? (
                    <Loader2 size={16} className="is-spinning" aria-hidden="true" />
                  ) : (
                    <Box size={16} aria-hidden="true" />
                  )}
                  {isConverting ? convertPhase || "封装校验中…" : "生成自测包"}
                </button>
              ) : (
                <div className="selftest-ready-actions">
                  <a
                    className="panel-tool primary-tool selftest-primary-btn chunker-download-link"
                    href={currentBuild.downloadUrl}
                    download={currentBuild.outputName}
                  >
                    <Download size={16} aria-hidden="true" />
                    下载自测 ZIP
                  </a>
                  {onHandOffToRelease ? (
                    <div className="selftest-upload-pair">
                      <button
                        type="button"
                        className="panel-tool"
                        onClick={() => onHandOffToRelease(currentBuild, "update")}
                      >
                        <CloudUpload size={14} aria-hidden="true" />
                        上传至已有资源
                      </button>
                      <button
                        type="button"
                        className="panel-tool"
                        onClick={() => onHandOffToRelease(currentBuild, "create")}
                      >
                        <Rocket size={14} aria-hidden="true" />
                        发布为新资源
                      </button>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    className="panel-tool"
                    disabled={isConverting}
                    title="换新 UUID 再打包"
                    onClick={() => {
                      const nextId = createStudioUuid();
                      setUuidMode("random");
                      setGeneratedProjectId(nextId);
                      void runConvert(nextId);
                    }}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    换新 UUID 重打
                  </button>
                  {currentBuild.canReveal ? (
                    <button
                      type="button"
                      className="panel-tool"
                      onClick={() => void handleReveal(currentBuild.buildId)}
                    >
                      <FolderOpen size={14} aria-hidden="true" />
                      在{currentBuild.fileManagerLabel || fileManagerLabel}中显示
                    </button>
                  ) : null}
                </div>
              )}
              {currentBuild?.localOutputPath ? (
                <p className="chunker-muted-note">已保存至：{currentBuild.localOutputPath}</p>
              ) : null}
              {revealMsg ? <p className="chunker-muted-note">{revealMsg}</p> : null}
            </div>
          </div>
        </div>
      </div>

      {/* Build History */}
      {history.length > 0 ? (
        <div className="selftest-history-card">
          <div className="selftest-field-head">
            <span className="chunker-sub-label">本次打包记录（{history.length}）</span>
            <button
              type="button"
              className="selftest-text-link"
              onClick={() => setHistory([])}
            >
              清空记录
            </button>
          </div>
          <div className="selftest-history-list">
            {history.map((item) => (
              <div className="selftest-history-row" key={item.buildId}>
                <div className="selftest-history-main">
                  <strong>{item.outputName}</strong>
                  <button
                    type="button"
                    className="selftest-history-uuid"
                    title={`点击复制：${item.projectId}`}
                    onClick={() => void copyText(item.projectId, "已复制工程 UUID")}
                  >
                    ID {item.projectId.slice(0, 8)}…{item.projectId.slice(-4)}
                  </button>
                  <small>
                    {formatSelfTestSize(item.size)}
                    {item.bpUuidsUpdated > 0 ? ` · 行为包 ×${item.bpUuidsUpdated}` : ""}
                    {item.rpUuidsUpdated > 0 ? ` · 资源包 ×${item.rpUuidsUpdated}` : ""}
                  </small>
                </div>
                <div className="selftest-history-actions">
                  {onHandOffToRelease ? (
                    <>
                      <button
                        type="button"
                        className="panel-tool"
                        onClick={() => onHandOffToRelease(item, "update")}
                      >
                        <CloudUpload size={13} aria-hidden="true" />
                        传至已有
                      </button>
                      <button
                        type="button"
                        className="panel-tool"
                        onClick={() => onHandOffToRelease(item, "create")}
                      >
                        <Rocket size={13} aria-hidden="true" />
                        发布新资源
                      </button>
                    </>
                  ) : null}
                  <a
                    className="panel-tool chunker-download-link"
                    href={item.downloadUrl}
                    download={item.outputName}
                  >
                    <Download size={13} aria-hidden="true" />
                    下载 ZIP
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="selftest-toast" role="status" aria-live="polite">
          <Check size={14} aria-hidden="true" />
          {toast}
        </div>
      ) : null}
    </Panel>
  );
}
