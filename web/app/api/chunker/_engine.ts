import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildPruningListPayload,
  DEFAULT_CHUNKER_WRITERS,
  DEFAULT_CONVERTER_SETTINGS,
  formatWriterLabel,
  isBedrockWriterId,
  isModernChunkerVersion,
  normalizeDimensionMapping,
  parseBiomeMappingsJson,
  parseBlockMappingsJson,
  parseCustomDimensionsJson,
  toModernDimensionId,
  translateChunkerState,
  VANILLA_DIMENSIONS,
  type ChunkerConverterSettings,
  type ChunkerDimensionMapping,
  type ChunkerDimensionSummary,
  type ChunkerEngineStatus,
  type ChunkerInspectResult,
  type ChunkerJobStatus,
  type ChunkerPlatform,
  type ChunkerPreviewResult,
  type ChunkerPreviewTile,
  type ChunkerPruningByDimension,
  type ChunkerSettingField,
  type ChunkerWriterOption,
  type LocalMinecraftWorld,
} from "../../../lib/chunker-types";
import {
  createZipArchiveCrossPlatform,
  expandUserPath,
  extractArchiveCrossPlatform,
  getOsRuntimeInfo,
  pickLocalPathCrossPlatform,
  resolveProjectRoot,
  revealPathCrossPlatform,
  runProcess,
} from "../../../lib/platform-runtime";

const WORK_ROOT = path.join(os.tmpdir(), "luoyue-chunker");
const MAX_ENTRY_AGE_MS = 2 * 60 * 60 * 1000;
const UUID_RE = /^[a-f0-9-]{36}$/i;
const TILE_RE = /^([A-Za-z0-9_:-]+)\.(-?\d+)\.(-?\d+)\.png$/;

const SUPPORTED_ARCHIVE_SUFFIXES = [".zip", ".mcworld", ".mctemplate", ".tar", ".tgz", ".tar.gz"];

function isSupportedArchiveName(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return SUPPORTED_ARCHIVE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface ChunkerSessionRecord {
  sessionId: string;
  anonymousId: string;
  workDir: string;
  worldDir: string;
  settingsDir: string;
  previewDir: string;
  sourceLabel: string;
  sourceMode: "upload" | "local";
  detected: ChunkerWriterOption;
  warnings?: string;
  writers: ChunkerWriterOption[];
  worldName: string;
  dimensions: ChunkerDimensionSummary[];
  settingsValues: Record<string, unknown>;
  settingsCatalog: Record<string, ChunkerSettingField[]>;
  mapCount: number;
  createdAt: number;
  lastAccessAt: number;
}

interface ChunkerJobRecord {
  status: ChunkerJobStatus;
  workDir: string;
  outputDir: string;
  archivePath?: string;
  cancelFn?: () => void;
  createdAt: number;
}

interface ChunkerGlobalStore {
  sessions: Map<string, ChunkerSessionRecord>;
  jobs: Map<string, ChunkerJobRecord>;
  cachedEnv?: { checkedAt: number; value: ChunkerEngineStatus };
}

function getStore(): ChunkerGlobalStore {
  const g = globalThis as typeof globalThis & { __luoyueChunkerStore?: ChunkerGlobalStore };
  if (!g.__luoyueChunkerStore) {
    g.__luoyueChunkerStore = {
      sessions: new Map(),
      jobs: new Map(),
    };
  }
  return g.__luoyueChunkerStore;
}

export { expandUserPath };

export function sanitizeFileName(name: string, fallback = "world"): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64);
  return cleaned || fallback;
}

async function findChunkerJar(): Promise<{ jarPath: string; version: string; source: string } | null> {
  const envJar = process.env.CHUNKER_JAR?.trim();
  if (envJar && existsSync(envJar)) {
    const verMatch = path.basename(envJar).match(/chunker-cli-([\d.]+)\.jar/i);
    return { jarPath: envJar, version: verMatch?.[1] ?? "custom", source: "环境变量" };
  }

  const root = resolveProjectRoot();
  const isWin = process.platform === "win32";
  const candidateDirs: Array<{ dir: string; source: string }> = [
    { dir: path.join(root, ".runtime", "chunker"), source: "内置引擎" },
  ];

  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    candidateDirs.push(
      { dir: path.join(localAppData, "Programs", "Chunker", "resources", "chunker-cli", "app"), source: "本机 Chunker" },
      { dir: path.join(programFiles, "Chunker", "resources", "chunker-cli", "app"), source: "本机 Chunker" },
      { dir: path.join(localAppData, "Chunker", "resources", "chunker-cli", "app"), source: "本机 Chunker" },
    );
  } else {
    candidateDirs.push(
      {
        dir: "/Applications/Chunker.app/Contents/Resources/chunker-cli.app/Contents/app",
        source: "Chunker.app",
      },
      {
        dir: path.join(
          os.homedir(),
          "Applications/Chunker.app/Contents/Resources/chunker-cli.app/Contents/app",
        ),
        source: "Chunker.app",
      },
    );
  }

  let best: { jarPath: string; version: string; source: string } | null = null;
  for (const candidate of candidateDirs) {
    if (!existsSync(candidate.dir)) continue;
    try {
      const entries = await readdir(candidate.dir);
      const jars = entries.filter((file) => /^chunker-cli-.*\.jar$/i.test(file));
      for (const jar of jars) {
        const verMatch = jar.match(/chunker-cli-([\d.]+)\.jar/i);
        const version = verMatch?.[1] ?? "1.0.0";
        if (!best || compareSemver(version, best.version) > 0) {
          best = {
            jarPath: path.join(candidate.dir, jar),
            version,
            source: candidate.source,
          };
        }
      }
    } catch {
      // Ignore unreadable dirs
    }
  }
  return best;
}

async function probeJava(javaPath: string): Promise<{ ok: boolean; versionLine: string; arch: string }> {
  if (!javaPath) return { ok: false, versionLine: "", arch: "" };
  if ((javaPath.includes("/") || javaPath.includes("\\")) && !existsSync(javaPath)) {
    return { ok: false, versionLine: "", arch: "" };
  }
  try {
    const res = await runProcess(javaPath, ["-version"], { timeoutMs: 4500 });
    const combined = `${res.stderr}\n${res.stdout}`.trim();
    if (res.code !== 0 || !combined) return { ok: false, versionLine: "", arch: "" };
    const versionMatch = combined.match(/version\s+"([^"]+)"/i);
    const isArm = /aarch64|arm64/i.test(combined);
    const majorMatch = versionMatch?.[1]?.match(/^(\d+)/);
    const major = majorMatch ? Number(majorMatch[1]) : 0;
    if (major > 0 && major < 17) {
      return { ok: false, versionLine: combined, arch: "" };
    }
    const arch = isArm ? "arm64" : process.arch;
    return { ok: true, versionLine: versionMatch?.[1] ?? "17+", arch };
  } catch {
    return { ok: false, versionLine: "", arch: "" };
  }
}

async function findJavaRuntime(): Promise<{ javaPath: string; javaArch: string } | null> {
  const root = resolveProjectRoot();
  const isWin = process.platform === "win32";
  const javaBin = isWin ? "java.exe" : "java";
  const candidates: string[] = [];

  if (process.env.CHUNKER_JAVA?.trim()) candidates.push(process.env.CHUNKER_JAVA.trim());
  if (process.env.JAVA_HOME?.trim()) {
    candidates.push(path.join(process.env.JAVA_HOME.trim(), "bin", javaBin));
  }

  // Optional portable JRE bundled in .runtime
  candidates.push(
    path.join(root, ".runtime", "jre", "bin", javaBin),
    path.join(root, ".runtime", "java", "bin", javaBin),
  );

  if (isWin) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const programFiles = process.env.ProgramFiles || "C:\\Program Files";
    // Chunker Desktop bundled runtime on Windows (if user installed Chunker on Windows)
    candidates.push(
      path.join(localAppData, "Programs", "Chunker", "resources", "chunker-cli", "runtime", "bin", "java.exe"),
      path.join(programFiles, "Chunker", "resources", "chunker-cli", "runtime", "bin", "java.exe"),
    );

    const winJdkRoots = [
      path.join(programFiles, "Java"),
      path.join(programFiles, "Eclipse Adoptium"),
      path.join(programFiles, "Microsoft"),
      path.join(programFiles, "Zulu"),
      path.join(programFiles, "BellSoft"),
      path.join(programFiles, "Amazon Corretto"),
    ];
    for (const jdkRoot of winJdkRoots) {
      if (!existsSync(jdkRoot)) continue;
      try {
        const dirs = (await readdir(jdkRoot)).sort().reverse();
        for (const dir of dirs) {
          candidates.push(path.join(jdkRoot, dir, "bin", "java.exe"));
        }
      } catch {
        // ignore
      }
    }
    candidates.push("java.exe", "java");
  } else {
    candidates.push("/Library/Java/JavaVirtualMachines/jdk-17.jdk/Contents/Home/bin/java");
    const jvmRoot = "/Library/Java/JavaVirtualMachines";
    if (existsSync(jvmRoot)) {
      try {
        const dirs = (await readdir(jvmRoot)).sort().reverse();
        for (const dir of dirs) {
          const bin = path.join(jvmRoot, dir, "Contents/Home/bin/java");
          if (!candidates.includes(bin)) candidates.push(bin);
        }
      } catch {
        // ignore
      }
    }
    candidates.push(
      "/opt/homebrew/opt/openjdk@17/bin/java",
      "/opt/homebrew/opt/openjdk@21/bin/java",
      "/opt/homebrew/opt/openjdk/bin/java",
      "/usr/local/opt/openjdk@17/bin/java",
      "/usr/bin/java",
      "java",
    );
  }

  for (const candidate of candidates) {
    const probed = await probeJava(candidate);
    if (probed.ok) {
      return {
        javaPath: candidate,
        javaArch: `Java ${probed.versionLine} (${probed.arch})`,
      };
    }
  }
  return null;
}

export async function resolveChunkerEnvironment(force = false): Promise<ChunkerEngineStatus> {
  const store = getStore();
  if (!force && store.cachedEnv && Date.now() - store.cachedEnv.checkedAt < 30_000) {
    return store.cachedEnv.value;
  }

  const osInfo = getOsRuntimeInfo();
  const [jar, java] = await Promise.all([findChunkerJar(), findJavaRuntime()]);

  let status: ChunkerEngineStatus;
  if (jar && java) {
    status = {
      available: true,
      version: jar.version,
      jarPath: jar.jarPath,
      jarSource: jar.source,
      javaPath: java.javaPath,
      javaArch: java.javaArch,
      mode: "jar",
      platform: osInfo.platform,
      osLabel: osInfo.osLabel,
      fileManagerLabel: osInfo.fileManagerLabel,
      canPickNative: osInfo.canPickNative,
      supportsModernSchema: isModernChunkerVersion(jar.version),
    };
  } else {
    const missingJar = !jar;
    const missingJava = !java;
    const error = missingJar
      ? "未找到 Chunker 引擎 JAR。请将 chunker-cli-*.jar 放入 .runtime/chunker/ 或配置 CHUNKER_JAR。"
      : missingJava
        ? "未找到可用的 Java 17+ 运行时。请安装 JDK 17+（Windows / macOS 均支持）或配置 CHUNKER_JAVA。"
        : "Chunker 引擎不可用。";
    status = {
      available: false,
      version: jar?.version ?? "--",
      jarPath: jar?.jarPath ?? "",
      jarSource: jar?.source,
      javaPath: java?.javaPath ?? "",
      javaArch: java?.javaArch ?? "",
      mode: "unavailable",
      platform: osInfo.platform,
      osLabel: osInfo.osLabel,
      fileManagerLabel: osInfo.fileManagerLabel,
      canPickNative: osInfo.canPickNative,
      supportsModernSchema: true,
      error,
    };
  }

  store.cachedEnv = { checkedAt: Date.now(), value: status };
  return status;
}

export async function scanLocalMinecraftSaves(): Promise<LocalMinecraftWorld[]> {
  const home = os.homedir();
  const isWin = process.platform === "win32";
  const roots: Array<{ dir: string; source: string; hint: "JAVA" | "BEDROCK" | "UNKNOWN" }> = [];

  if (isWin) {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    roots.push(
      { dir: path.join(appData, ".minecraft", "saves"), source: "Java 官方目录", hint: "JAVA" },
      {
        dir: path.join(
          localAppData,
          "Packages",
          "Microsoft.MinecraftUWP_8wekyb3d8bbwe",
          "LocalState",
          "games",
          "com.mojang",
          "minecraftWorlds",
        ),
        source: "Windows 基岩版",
        hint: "BEDROCK",
      },
      {
        dir: path.join(appData, "Minecraft Bedrock", "Users", "Shared", "games", "com.mojang", "minecraftWorlds"),
        source: "Windows 基岩版",
        hint: "BEDROCK",
      },
    );

    const prismInstances = path.join(appData, "PrismLauncher", "instances");
    if (existsSync(prismInstances)) {
      try {
        const entries = await readdir(prismInstances, { withFileTypes: true });
        for (const entry of entries.slice(0, 12)) {
          if (!entry.isDirectory()) continue;
          const savesDir = path.join(prismInstances, entry.name, ".minecraft", "saves");
          const altSavesDir = path.join(prismInstances, entry.name, "minecraft", "saves");
          if (existsSync(savesDir)) {
            roots.push({ dir: savesDir, source: `Prism · ${entry.name}`, hint: "JAVA" });
          } else if (existsSync(altSavesDir)) {
            roots.push({ dir: altSavesDir, source: `Prism · ${entry.name}`, hint: "JAVA" });
          }
        }
      } catch {
        // ignore
      }
    }
  } else {
    roots.push(
      { dir: path.join(home, "Library/Application Support/minecraft/saves"), source: "Java 官方目录", hint: "JAVA" },
      { dir: path.join(home, "Library/Application Support/com.mojang/minecraftWorlds"), source: "基岩版目录", hint: "BEDROCK" },
    );

    const prismInstances = path.join(home, "Library/Application Support/PrismLauncher/instances");
    if (existsSync(prismInstances)) {
      try {
        const entries = await readdir(prismInstances, { withFileTypes: true });
        for (const entry of entries.slice(0, 12)) {
          if (!entry.isDirectory()) continue;
          const savesDir = path.join(prismInstances, entry.name, ".minecraft/saves");
          const altSavesDir = path.join(prismInstances, entry.name, "minecraft/saves");
          if (existsSync(savesDir)) {
            roots.push({ dir: savesDir, source: `Prism · ${entry.name}`, hint: "JAVA" });
          } else if (existsSync(altSavesDir)) {
            roots.push({ dir: altSavesDir, source: `Prism · ${entry.name}`, hint: "JAVA" });
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const found: LocalMinecraftWorld[] = [];
  for (const root of roots) {
    if (!existsSync(root.dir)) continue;
    try {
      const entries = await readdir(root.dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
        const fullPath = path.join(root.dir, entry.name);
        const levelDat = path.join(fullPath, "level.dat");
        if (!existsSync(levelDat)) continue;
        let displayName = entry.name;
        const levelNameTxt = path.join(fullPath, "levelname.txt");
        if (existsSync(levelNameTxt)) {
          try {
            const text = (await readFile(levelNameTxt, "utf8")).trim();
            if (text) displayName = text;
          } catch {
            // ignore
          }
        }
        const info = await stat(levelDat).catch(() => null);
        const isBedrock = existsSync(path.join(fullPath, "db"));
        found.push({
          name: displayName,
          path: fullPath,
          source: root.source,
          modifiedAt: info ? info.mtime.toISOString() : new Date(0).toISOString(),
          editionHint: isBedrock ? "BEDROCK" : root.hint,
        });
      }
    } catch {
      // ignore
    }
  }

  found.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return found.slice(0, 20);
}

export async function pickLocalPathWithFinder(
  mode: "folder" | "archive" | "outputDir",
): Promise<{ cancelled: boolean; path?: string; error?: string }> {
  return pickLocalPathCrossPlatform(mode, {
    prompt:
      mode === "archive"
        ? "选择 Minecraft 世界压缩包 (.zip / .mcworld / .mctemplate / .tar)"
        : mode === "outputDir"
          ? "选择转换结果保存目录"
          : "选择 Minecraft 存档文件夹（包含 level.dat）",
    extensions: ["zip", "mcworld", "mctemplate", "tar", "tgz", "gz"],
  });
}

export async function cleanupStaleWorkspaces(): Promise<void> {
  const store = getStore();
  const now = Date.now();

  for (const [sessionId, session] of store.sessions.entries()) {
    if (now - session.lastAccessAt > MAX_ENTRY_AGE_MS) {
      store.sessions.delete(sessionId);
      await rm(session.workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  for (const [jobId, job] of store.jobs.entries()) {
    const isFinished = ["done", "error", "cancelled"].includes(job.status.status);
    if (isFinished && now - job.createdAt > MAX_ENTRY_AGE_MS) {
      store.jobs.delete(jobId);
      await rm(job.workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function findWorldRootDirectory(rootDir: string, maxDepth = 4): Promise<string | null> {
  const resolvedRoot = path.resolve(rootDir);

  async function walk(currentDir: string, depth: number): Promise<string | null> {
    if (depth > maxDepth) return null;
    if (existsSync(path.join(currentDir, "level.dat"))) {
      return currentDir;
    }
    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === "__MACOSX" || entry.name.startsWith(".")) continue;
      const next = path.resolve(currentDir, entry.name);
      if (!next.startsWith(resolvedRoot + path.sep)) continue;
      const found = await walk(next, depth + 1);
      if (found) return found;
    }
    return null;
  }

  return walk(resolvedRoot, 0);
}

interface MessengerHandle {
  promise: Promise<unknown>;
  cancel: () => void;
}

function runMessengerRequest(
  env: ChunkerEngineStatus,
  payload: Record<string, unknown>,
  callbacks?: {
    onProgress?: (percentage: number) => void;
    onState?: (stateName: string) => void;
  },
  timeoutMs = 15 * 60 * 1000,
): MessengerHandle {
  if (!env.available || env.mode !== "jar") {
    return {
      promise: Promise.reject(new Error(env.error || "Chunker 引擎不可用")),
      cancel: () => {},
    };
  }

  const requestId = String(payload.requestId || randomUUID());
  const anonymousId = String(payload.anonymousId || randomUUID());
  const message = { ...payload, requestId, anonymousId };
  const xmx = process.env.CHUNKER_XMX?.trim() || "4G";

  let child: ChildProcessWithoutNullStreams | null = null;
  let cancelledByUser = false;
  let settled = false;

  const promise = new Promise<unknown>((resolve, reject) => {
    child = spawn(
      env.javaPath,
      [
        `-Xmx${xmx}`,
        "-Djava.awt.headless=true",
        "-Dfile.encoding=UTF-8",
        "-cp",
        env.jarPath,
        "com.hivemc.chunker.cli.messenger.Messenger",
      ],
      {
        shell: false,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );

    let lineBuffer = "";
    let stderrTail = "";

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child?.kill("SIGTERM");
      reject(new Error("Chunker 任务执行超时"));
    }, timeoutMs);

    const finish = (ok: boolean, value: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.stdin.end();
      } catch {
        // ignore
      }
      setTimeout(() => {
        if (child && child.exitCode === null) {
          child.kill("SIGTERM");
        }
      }, 300);
      if (ok) resolve(value);
      else reject(value);
    };

    const processLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line.startsWith("{")) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      const msgType = String(parsed.type ?? "").toLowerCase();
      if (msgType === "progress") {
        const pct = Number(parsed.percentage);
        if (Number.isFinite(pct)) callbacks?.onProgress?.(Math.max(0, Math.min(100, pct)));
        return;
      }
      if (msgType === "progress_state") {
        const name = typeof parsed.name === "string" ? parsed.name : "";
        if (name) callbacks?.onState?.(name);
        return;
      }
      if (msgType === "response") {
        finish(true, parsed.output ?? {});
        return;
      }
      if (msgType === "error") {
        const cancelled = Boolean(parsed.cancelled) || cancelledByUser;
        const errText =
          typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim()
            : typeof parsed.internalError === "string" && parsed.internalError.trim()
              ? parsed.internalError.trim()
              : cancelled
                ? "转换已取消"
                : "Chunker 处理失败";
        const err = new Error(errText) as Error & { cancelled?: boolean };
        err.cancelled = cancelled;
        finish(false, err);
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      lineBuffer += chunk.toString("utf8");
      let newlineIdx = lineBuffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = lineBuffer.slice(0, newlineIdx);
        lineBuffer = lineBuffer.slice(newlineIdx + 1);
        processLine(line);
        newlineIdx = lineBuffer.indexOf("\n");
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderrTail += chunk.toString("utf8");
      if (stderrTail.length > 8192) stderrTail = stderrTail.slice(-8192);
    });

    child.on("error", (err) => {
      finish(false, new Error(`无法启动 Chunker 进程：${err.message}`));
    });

    child.on("close", (code) => {
      if (lineBuffer.trim()) processLine(lineBuffer);
      if (!settled) {
        const detail = stderrTail.trim().split("\n").slice(-3).join(" | ");
        const err = new Error(
          cancelledByUser
            ? "任务已取消"
            : `Chunker 进程异常退出（退出码 ${code ?? -1}）${detail ? `：${detail}` : ""}`,
        ) as Error & { cancelled?: boolean };
        err.cancelled = cancelledByUser;
        finish(false, err);
      }
    });

    child.stdin.write(`${JSON.stringify(message)}\n`);
  });

  const cancel = () => {
    cancelledByUser = true;
    if (!child || child.exitCode !== null) return;
    try {
      const killMsg = {
        type: "kill",
        requestId,
        anonymousId,
      };
      child.stdin.write(`${JSON.stringify(killMsg)}\n`);
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (child && child.exitCode === null) {
        child.kill("SIGTERM");
      }
    }, 1500);
  };

  return { promise, cancel };
}

function normalizeWriters(rawWriters: unknown): ChunkerWriterOption[] {
  if (!Array.isArray(rawWriters) || !rawWriters.length) return DEFAULT_CHUNKER_WRITERS;
  const result: ChunkerWriterOption[] = [];
  for (const item of rawWriters) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id : "";
    const version = typeof rec.version === "string" ? rec.version : "";
    const typeRaw = String(rec.type ?? "").toUpperCase();
    const type: ChunkerPlatform | null =
      typeRaw === "JAVA" ? "JAVA" : typeRaw === "BEDROCK" ? "BEDROCK" : null;
    if (id && version && type) {
      result.push({ id, version, type });
    }
  }
  return result.length ? result : DEFAULT_CHUNKER_WRITERS;
}

function parseSettingsDataFile(raw: Record<string, unknown>): {
  worldName: string;
  dimensions: ChunkerDimensionSummary[];
  settingsValues: Record<string, unknown>;
  settingsCatalog: Record<string, ChunkerSettingField[]>;
  mapCount: number;
} {
  const settingsValues: Record<string, unknown> = {};
  const settingsCatalog: Record<string, ChunkerSettingField[]> = {};

  const rawSettings = raw.settings;
  if (rawSettings && typeof rawSettings === "object" && !Array.isArray(rawSettings)) {
    for (const [category, entries] of Object.entries(rawSettings as Record<string, unknown>)) {
      if (Array.isArray(entries)) {
        const fields: ChunkerSettingField[] = [];
        for (const item of entries) {
          if (!item || typeof item !== "object") continue;
          const rec = item as Record<string, unknown>;
          const name = typeof rec.name === "string" ? rec.name : "";
          if (!name) continue;
          settingsValues[name] = rec.value;
          fields.push({
            name,
            type: typeof rec.type === "string" ? rec.type : typeof rec.value,
            value: rec.value,
            description: typeof rec.description === "string" ? rec.description : undefined,
            category,
            options: Array.isArray(rec.options) ? rec.options.map((v) => String(v)) : undefined,
          });
        }
        if (fields.length) settingsCatalog[category] = fields;
      } else {
        settingsValues[category] = entries;
      }
    }
  }

  const dimensions: ChunkerDimensionSummary[] = [];
  const rawDimensions = raw.dimensions;
  if (rawDimensions && typeof rawDimensions === "object" && !Array.isArray(rawDimensions)) {
    const entries = Object.entries(rawDimensions as Record<string, unknown>);
    const vanillaOrder = new Map<string, number>(VANILLA_DIMENSIONS.map((d, i) => [d, i]));
    entries.sort(([a], [b]) => {
      const ma = toModernDimensionId(a);
      const mb = toModernDimensionId(b);
      const oa = vanillaOrder.get(ma) ?? 99;
      const ob = vanillaOrder.get(mb) ?? 99;
      if (oa !== ob) return oa - ob;
      return ma.localeCompare(mb);
    });

    for (const [rawDimKey, dimRegions] of entries) {
      if (!Array.isArray(dimRegions)) continue;
      let minRx = Infinity;
      let maxRx = -Infinity;
      let minRz = Infinity;
      let maxRz = -Infinity;
      for (const pair of dimRegions) {
        if (Array.isArray(pair) && pair.length >= 2) {
          const rx = Number(pair[0]);
          const rz = Number(pair[1]);
          if (Number.isFinite(rx) && Number.isFinite(rz)) {
            if (rx < minRx) minRx = rx;
            if (rx > maxRx) maxRx = rx;
            if (rz < minRz) minRz = rz;
            if (rz > maxRz) maxRz = rz;
          }
        }
      }
      dimensions.push({
        dimension: toModernDimensionId(rawDimKey),
        regionCount: dimRegions.length,
        minRegionX: Number.isFinite(minRx) ? minRx : undefined,
        maxRegionX: Number.isFinite(maxRx) ? maxRx : undefined,
        minRegionZ: Number.isFinite(minRz) ? minRz : undefined,
        maxRegionZ: Number.isFinite(maxRz) ? maxRz : undefined,
      });
    }
  }

  const rawMaps = raw.maps;
  const mapCount = Array.isArray(rawMaps) ? rawMaps.length : 0;
  const levelNameRaw = settingsValues.LevelName;
  const worldName =
    typeof levelNameRaw === "string" && levelNameRaw.trim() ? levelNameRaw.trim() : "";

  return {
    worldName,
    dimensions,
    settingsValues,
    settingsCatalog,
    mapCount,
  };
}

export async function inspectWorldInput(input: {
  mode: "upload" | "local";
  localPath?: string;
  uploadedFileName?: string;
  uploadedBuffer?: Buffer;
}): Promise<ChunkerInspectResult> {
  await cleanupStaleWorkspaces();
  const env = await resolveChunkerEnvironment();
  if (!env.available) {
    throw new Error(env.error || "Chunker 引擎不可用");
  }

  const sessionId = randomUUID();
  const anonymousId = randomUUID();
  const workDir = path.join(WORK_ROOT, "sessions", sessionId);
  const settingsDir = path.join(workDir, "settings");
  const previewDir = path.join(workDir, "preview");
  await mkdir(settingsDir, { recursive: true });
  await mkdir(previewDir, { recursive: true });

  let worldDir = "";
  let sourceLabel = "";

  try {
    if (input.mode === "upload") {
      if (!input.uploadedBuffer || !input.uploadedBuffer.length) {
        throw new Error("未收到上传的存档文件");
      }
      const originalName = input.uploadedFileName || "world.zip";
      if (!isSupportedArchiveName(originalName)) {
        throw new Error("仅支持上传 .zip / .mcworld / .mctemplate / .tar / .tar.gz / .tgz 存档包");
      }
      const lower = originalName.toLowerCase();
      const suffix = lower.endsWith(".tar.gz")
        ? ".tar.gz"
        : path.extname(originalName).toLowerCase() || ".zip";
      const archivePath = path.join(workDir, `upload${suffix}`);
      const extractDir = path.join(workDir, "extracted");
      await writeFile(archivePath, input.uploadedBuffer);
      await extractArchiveCrossPlatform(archivePath, extractDir);
      const discovered = await findWorldRootDirectory(extractDir);
      if (!discovered) {
        throw new Error("压缩包中未找到 level.dat，请确认它是有效的 Minecraft Java 或基岩版世界存档");
      }
      worldDir = discovered;
      sourceLabel = originalName;
    } else {
      const expanded = expandUserPath(input.localPath || "");
      if (!expanded) {
        throw new Error("请输入本地存档文件夹或 .zip / .mcworld / .mctemplate / .tar 路径");
      }
      const resolved = path.resolve(expanded);
      const info = await stat(resolved).catch(() => null);
      if (!info) {
        throw new Error(`找不到指定路径：${resolved}`);
      }
      sourceLabel = path.basename(resolved) || resolved;
      if (info.isFile()) {
        if (!isSupportedArchiveName(resolved)) {
          throw new Error(
            "本地文件支持 .zip / .mcworld / .mctemplate / .tar / .tar.gz，或直接选择包含 level.dat 的文件夹",
          );
        }
        const extractDir = path.join(workDir, "extracted");
        await extractArchiveCrossPlatform(resolved, extractDir);
        const discovered = await findWorldRootDirectory(extractDir);
        if (!discovered) {
          throw new Error("压缩包中未找到 level.dat，请确认它是有效的 Minecraft 世界存档");
        }
        worldDir = discovered;
      } else if (info.isDirectory()) {
        const discovered = await findWorldRootDirectory(resolved, 2);
        if (!discovered) {
          throw new Error(`该目录下未找到 level.dat：${resolved}`);
        }
        worldDir = discovered;
        sourceLabel = path.basename(discovered) || sourceLabel;
      } else {
        throw new Error("无效的本地存档路径");
      }
    }

    const detectHandle = runMessengerRequest(
      env,
      {
        type: "detect_version",
        requestId: randomUUID(),
        anonymousId,
        inputPath: worldDir,
      },
      undefined,
      60_000,
    );
    const detectOutput = (await detectHandle.promise) as Record<string, unknown>;
    const inputObj = (detectOutput.input ?? {}) as Record<string, unknown>;
    const detectedTypeRaw = String(inputObj.type ?? "").toUpperCase();
    const detected: ChunkerWriterOption = {
      id: typeof inputObj.id === "string" ? inputObj.id : "UNKNOWN",
      version: typeof inputObj.version === "string" ? inputObj.version : "未知版本",
      type: detectedTypeRaw === "BEDROCK" ? "BEDROCK" : "JAVA",
    };
    const warnings =
      typeof detectOutput.warnings === "string" && detectOutput.warnings.trim()
        ? detectOutput.warnings.trim()
        : undefined;
    const writers = normalizeWriters(detectOutput.writers);

    const settingsHandle = runMessengerRequest(
      env,
      {
        type: "settings",
        requestId: randomUUID(),
        anonymousId,
        inputPath: worldDir,
        outputPath: settingsDir,
      },
      undefined,
      90_000,
    );
    await settingsHandle.promise;

    let parsedSettings: ReturnType<typeof parseSettingsDataFile> = {
      worldName: "",
      dimensions: [],
      settingsValues: {},
      settingsCatalog: {},
      mapCount: 0,
    };

    const dataJsonPath = path.join(settingsDir, "data.json");
    if (existsSync(dataJsonPath)) {
      const rawJson = JSON.parse(await readFile(dataJsonPath, "utf8")) as Record<string, unknown>;
      parsedSettings = parseSettingsDataFile(rawJson);
    }

    const worldName =
      parsedSettings.worldName ||
      sourceLabel.replace(/\.(zip|mcworld|mctemplate|tar\.gz|tgz|tar)$/i, "");
    const now = Date.now();
    const record: ChunkerSessionRecord = {
      sessionId,
      anonymousId,
      workDir,
      worldDir,
      settingsDir,
      previewDir,
      sourceLabel,
      sourceMode: input.mode,
      detected,
      warnings,
      writers,
      worldName,
      dimensions: parsedSettings.dimensions,
      settingsValues: parsedSettings.settingsValues,
      settingsCatalog: parsedSettings.settingsCatalog,
      mapCount: parsedSettings.mapCount,
      createdAt: now,
      lastAccessAt: now,
    };

    getStore().sessions.set(sessionId, record);

    return {
      sessionId,
      sourceLabel,
      sourceMode: input.mode,
      inputPath: worldDir,
      detected,
      warnings,
      writers,
      worldName,
      dimensions: parsedSettings.dimensions,
      settingsValues: parsedSettings.settingsValues,
      settingsCatalog: parsedSettings.settingsCatalog,
      mapCount: parsedSettings.mapCount,
    };
  } catch (error) {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

export function getSessionRecord(sessionId: string): ChunkerSessionRecord | null {
  if (!UUID_RE.test(sessionId)) return null;
  const session = getStore().sessions.get(sessionId);
  if (!session) return null;
  session.lastAccessAt = Date.now();
  return session;
}

export async function generateWorldPreview(
  sessionId: string,
  options?: {
    dimensionMapping?: ChunkerDimensionMapping;
    pruning?: ChunkerPruningByDimension;
  },
): Promise<ChunkerPreviewResult> {
  const session = getSessionRecord(sessionId);
  if (!session) {
    throw new Error("存档会话已过期或不存在，请重新选择存档。");
  }
  const env = await resolveChunkerEnvironment();
  if (!env.available) {
    throw new Error(env.error || "Chunker 引擎不可用");
  }

  await rm(session.previewDir, { recursive: true, force: true }).catch(() => {});
  await mkdir(session.previewDir, { recursive: true });

  const modern = env.supportsModernSchema;
  const requestPayload: Record<string, unknown> = {
    type: "preview",
    requestId: randomUUID(),
    anonymousId: session.anonymousId,
    inputPath: session.worldDir,
    outputPath: session.previewDir,
  };
  const dimMap = normalizeDimensionMapping(options?.dimensionMapping, modern);
  if (dimMap && Object.keys(dimMap).length) {
    requestPayload.inputToOutputDimension = dimMap;
  }
  const pruningList = buildPruningListPayload(options?.pruning, modern);
  if (pruningList) {
    requestPayload.pruningList = pruningList;
  }

  const handle = runMessengerRequest(env, requestPayload, undefined, 5 * 60 * 1000);
  await handle.promise;

  const files = await readdir(session.previewDir).catch(() => []);
  const tiles: ChunkerPreviewTile[] = [];
  const boundsByDim = new Map<
    string,
    { tileCount: number; minRx: number; maxRx: number; minRz: number; maxRz: number }
  >();

  for (const file of files) {
    const match = file.match(TILE_RE);
    if (!match) continue;
    const dim = toModernDimensionId(match[1]);
    const rx = Number(match[2]);
    const rz = Number(match[3]);
    tiles.push({
      dimension: dim,
      rx,
      rz,
      url: `/api/chunker/preview/${encodeURIComponent(sessionId)}/${encodeURIComponent(file)}`,
    });
    const cur = boundsByDim.get(dim) ?? {
      tileCount: 0,
      minRx: rx,
      maxRx: rx,
      minRz: rz,
      maxRz: rz,
    };
    cur.tileCount += 1;
    if (rx < cur.minRx) cur.minRx = rx;
    if (rx > cur.maxRx) cur.maxRx = rx;
    if (rz < cur.minRz) cur.minRz = rz;
    if (rz > cur.maxRz) cur.maxRz = rz;
    boundsByDim.set(dim, cur);
  }

  const vanillaOrder = new Map<string, number>(VANILLA_DIMENSIONS.map((d, i) => [d, i]));
  const dimensions = Array.from(boundsByDim.entries())
    .sort(([a], [b]) => {
      const oa = vanillaOrder.get(a) ?? 99;
      const ob = vanillaOrder.get(b) ?? 99;
      if (oa !== ob) return oa - ob;
      return a.localeCompare(b);
    })
    .map(([dimension, bounds]) => ({ dimension, ...bounds }));

  return {
    sessionId,
    dimensions,
    tiles,
  };
}

export function resolvePreviewTilePath(sessionId: string, tileName: string): string | null {
  const session = getSessionRecord(sessionId);
  if (!session) return null;
  if (!TILE_RE.test(tileName)) return null;
  const resolvedBase = path.resolve(session.previewDir);
  const resolvedFile = path.resolve(session.previewDir, tileName);
  if (!resolvedFile.startsWith(resolvedBase + path.sep)) return null;
  if (!existsSync(resolvedFile)) return null;
  return resolvedFile;
}

async function uniqueDestinationPath(parentDir: string, baseName: string): Promise<string> {
  let candidate = path.join(parentDir, baseName);
  let suffix = 2;
  while (existsSync(candidate) && suffix < 100) {
    candidate = path.join(parentDir, `${baseName}_${suffix}`);
    suffix += 1;
  }
  return candidate;
}

export interface StartConvertInput {
  sessionId: string;
  outputType: string;
  localOutputDir?: string;
  dimensionMapping?: ChunkerDimensionMapping;
  pruning?: ChunkerPruningByDimension;
  nbtSettings?: Record<string, unknown>;
  converterSettings?: Partial<ChunkerConverterSettings>;
  mappingsJson?: string;
  biomeMappingsJson?: string;
  customDimensionsJson?: string;
}

export async function startConversionJob(input: StartConvertInput): Promise<ChunkerJobStatus> {
  await cleanupStaleWorkspaces();
  const session = getSessionRecord(input.sessionId);
  if (!session) {
    throw new Error("存档会话已过期或不存在，请重新选择存档。");
  }
  const env = await resolveChunkerEnvironment();
  if (!env.available) {
    throw new Error(env.error || "Chunker 引擎不可用");
  }

  const writer =
    session.writers.find((w) => w.id === input.outputType) ??
    DEFAULT_CHUNKER_WRITERS.find((w) => w.id === input.outputType);
  if (!writer) {
    throw new Error(`不支持的目标格式：${input.outputType}`);
  }

  const parsedMappings = parseBlockMappingsJson(input.mappingsJson || "");
  if (!parsedMappings.ok) throw new Error(parsedMappings.error);

  const parsedBiomes = parseBiomeMappingsJson(input.biomeMappingsJson || "");
  if (!parsedBiomes.ok) throw new Error(parsedBiomes.error);

  const parsedCustomDims = parseCustomDimensionsJson(input.customDimensionsJson || "");
  if (!parsedCustomDims.ok) throw new Error(parsedCustomDims.error);

  let resolvedLocalOutputDir = "";
  if (input.localOutputDir?.trim()) {
    resolvedLocalOutputDir = path.resolve(expandUserPath(input.localOutputDir));
    const dirInfo = await stat(resolvedLocalOutputDir).catch(() => null);
    if (!dirInfo || !dirInfo.isDirectory()) {
      throw new Error(`本地输出目录不存在或不是文件夹：${resolvedLocalOutputDir}`);
    }
  }

  const jobId = randomUUID();
  const workDir = path.join(WORK_ROOT, "jobs", jobId);
  const outputDir = path.join(workDir, "world");
  await mkdir(outputDir, { recursive: true });

  const converterFlags: ChunkerConverterSettings = {
    ...DEFAULT_CONVERTER_SETTINGS,
    ...(input.converterSettings ?? {}),
  };

  const levelNameForFile =
    (typeof input.nbtSettings?.LevelName === "string" && input.nbtSettings.LevelName.trim()) ||
    session.worldName ||
    "converted_world";
  const safeBase = sanitizeFileName(levelNameForFile, "world");
  const isBedrockOut = isBedrockWriterId(writer.id);
  const archiveExt = isBedrockOut ? ".mcworld" : ".zip";
  const archiveName = `${safeBase}_${writer.id.toLowerCase()}${archiveExt}`;
  const archivePath = path.join(workDir, archiveName);

  const osInfo = getOsRuntimeInfo();
  const initialStatus: ChunkerJobStatus = {
    jobId,
    sessionId: session.sessionId,
    status: "running",
    percentage: 0,
    stateName: `正在启动 Chunker ${env.version} 转换引擎…`,
    sourceLabel: session.sourceLabel,
    sourceVersion: formatWriterLabel(session.detected),
    outputType: writer.id,
    outputLabel: formatWriterLabel(writer),
    warnings: session.warnings,
    fileManagerLabel: osInfo.fileManagerLabel,
    startedAt: Date.now(),
  };

  const jobRecord: ChunkerJobRecord = {
    status: initialStatus,
    workDir,
    outputDir,
    archivePath,
    createdAt: Date.now(),
  };
  getStore().jobs.set(jobId, jobRecord);

  const modern = env.supportsModernSchema;
  const convertPayload: Record<string, unknown> = {
    type: "convert",
    requestId: jobId,
    anonymousId: session.anonymousId,
    inputPath: session.worldDir,
    outputPath: outputDir,
    outputType: writer.id,
    copyNbt: Boolean(converterFlags.copyNbt),
    skipMaps: Boolean(converterFlags.skipMaps),
    skipLootTables: Boolean(converterFlags.skipLootTables),
    skipItemConversion: Boolean(converterFlags.skipItemConversion),
    skipBlockConnections: Boolean(converterFlags.skipBlockConnections),
    enableCompact: Boolean(converterFlags.enableCompact),
    discardEmptyChunks: Boolean(converterFlags.discardEmptyChunks),
    preventYBiomeBlending: Boolean(converterFlags.preventYBiomeBlending),
    customIdentifiers: Boolean(converterFlags.customIdentifiers),
  };

  const dimMap = normalizeDimensionMapping(input.dimensionMapping, modern);
  if (dimMap && Object.keys(dimMap).length) {
    convertPayload.inputToOutputDimension = dimMap;
  }
  const pruningList = buildPruningListPayload(input.pruning, modern);
  if (pruningList) {
    convertPayload.pruningList = pruningList;
  }
  if (input.nbtSettings && Object.keys(input.nbtSettings).length) {
    convertPayload.nbtSettings = input.nbtSettings;
  }
  if (parsedMappings.value) {
    convertPayload.mappings = parsedMappings.value;
  }
  if (modern && parsedBiomes.value) {
    convertPayload.biomeMappings = parsedBiomes.value;
  }
  if (modern && parsedCustomDims.value) {
    convertPayload.customDimensions = parsedCustomDims.value;
  }

  const handle = runMessengerRequest(
    env,
    convertPayload,
    {
      onProgress: (pct) => {
        if (jobRecord.status.status === "running") {
          jobRecord.status.percentage = Math.min(95, Number(pct.toFixed(1)));
        }
      },
      onState: (stateName) => {
        if (jobRecord.status.status === "running") {
          jobRecord.status.stateName = translateChunkerState(stateName);
        }
      },
    },
    30 * 60 * 1000,
  );

  jobRecord.cancelFn = handle.cancel;

  void (async () => {
    try {
      await handle.promise;

      if (jobRecord.status.status === "cancelled") return;
      jobRecord.status.status = "packaging";
      jobRecord.status.percentage = 96;
      jobRecord.status.stateName = `正在打包为 ${archiveExt} 文件…`;

      const archiveSize = await createZipArchiveCrossPlatform(outputDir, archivePath);

      let localOutputPath: string | undefined;
      if (resolvedLocalOutputDir) {
        jobRecord.status.percentage = 98;
        jobRecord.status.stateName = "正在写入本地输出目录…";
        const destFolder = await uniqueDestinationPath(
          resolvedLocalOutputDir,
          `${safeBase}_${writer.id.toLowerCase()}`,
        );
        await cp(outputDir, destFolder, { recursive: true });
        localOutputPath = destFolder;
      }

      jobRecord.status.status = "done";
      jobRecord.status.percentage = 100;
      jobRecord.status.stateName = "转换完成";
      jobRecord.status.archiveName = archiveName;
      jobRecord.status.archiveSize = archiveSize;
      jobRecord.status.downloadUrl = `/api/chunker/job/${encodeURIComponent(jobId)}/download`;
      jobRecord.status.localOutputPath = localOutputPath;
      jobRecord.status.canRevealInFinder = osInfo.canPickNative;
      jobRecord.status.fileManagerLabel = osInfo.fileManagerLabel;
      jobRecord.status.finishedAt = Date.now();
    } catch (error) {
      const errObj = error as Error & { cancelled?: boolean };
      const isCancelled = Boolean(errObj?.cancelled) || jobRecord.status.status === "cancelled";
      jobRecord.status.status = isCancelled ? "cancelled" : "error";
      jobRecord.status.stateName = isCancelled ? "转换已取消" : "转换失败";
      jobRecord.status.error = isCancelled
        ? undefined
        : errObj instanceof Error
          ? errObj.message
          : String(error);
      jobRecord.status.finishedAt = Date.now();
    }
  })();

  return { ...jobRecord.status };
}

export function getJobStatus(jobId: string): ChunkerJobStatus | null {
  if (!UUID_RE.test(jobId)) return null;
  const record = getStore().jobs.get(jobId);
  return record ? { ...record.status } : null;
}

export function cancelJob(jobId: string): boolean {
  if (!UUID_RE.test(jobId)) return false;
  const record = getStore().jobs.get(jobId);
  if (!record) return false;
  if (record.status.status === "running" || record.status.status === "queued") {
    record.status.status = "cancelled";
    record.status.stateName = "正在取消转换…";
    record.cancelFn?.();
    return true;
  }
  return false;
}

export function getJobDownloadInfo(jobId: string): { archivePath: string; archiveName: string } | null {
  if (!UUID_RE.test(jobId)) return null;
  const record = getStore().jobs.get(jobId);
  if (!record || record.status.status !== "done" || !record.archivePath || !record.status.archiveName) {
    return null;
  }
  if (!existsSync(record.archivePath)) return null;
  return {
    archivePath: record.archivePath,
    archiveName: record.status.archiveName,
  };
}

export async function revealJobInFinder(jobId: string): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!UUID_RE.test(jobId)) {
    return { ok: false, error: "无效的任务 ID" };
  }
  const record = getStore().jobs.get(jobId);
  if (!record || record.status.status !== "done") {
    return { ok: false, error: "任务尚未完成或不存在" };
  }
  const target = record.status.localOutputPath || record.archivePath;
  if (!target || !existsSync(target)) {
    return { ok: false, error: "找不到转换输出文件" };
  }
  return revealPathCrossPlatform(target);
}
