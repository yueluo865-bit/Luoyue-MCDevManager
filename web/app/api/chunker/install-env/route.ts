import { createWriteStream, existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { hasLocalToolAccess, json, unauthorized } from "../../mcdev/_lib";
import {
  resolveProjectRoot,
  resolveSevenZipBinary,
  runProcess,
} from "../../../../lib/platform-runtime";
import { resolveChunkerEnvironment } from "../_engine";

export const dynamic = "force-dynamic";

export type ChunkerInstallState = {
  status: "idle" | "running" | "done" | "error";
  phase: "idle" | "checking" | "downloading-java" | "extracting-java" | "downloading-jar" | "verifying" | "done" | "error";
  message: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  startedAt: number | null;
  finishedAt: number | null;
  error?: string;
};

type GlobalInstallStore = {
  state: ChunkerInstallState;
  promise: Promise<void> | null;
};

const STORE_KEY = "__luoyue_chunker_env_installer__";

function getStore(): GlobalInstallStore {
  const g = globalThis as Record<string, unknown>;
  if (!g[STORE_KEY]) {
    g[STORE_KEY] = {
      state: {
        status: "idle",
        phase: "idle",
        message: "",
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        startedAt: null,
        finishedAt: null,
      } satisfies ChunkerInstallState,
      promise: null,
    };
  }
  return g[STORE_KEY] as GlobalInstallStore;
}

export function resolveAdoptiumJreDownloadSpec(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): { url: string; fallbackUrl: string; archiveExt: ".zip" | ".tar.gz"; osName: string; archName: string } {
  const osName = platform === "win32" ? "windows" : platform === "darwin" ? "mac" : "linux";
  const archName = arch === "arm64" ? "aarch64" : "x64";
  const archiveExt: ".zip" | ".tar.gz" = platform === "win32" ? ".zip" : ".tar.gz";
  const url = `https://api.adoptium.net/v3/binary/latest/17/ga/${osName}/${archName}/jre/hotspot/normal/eclipse?project=jdk`;
  // Tsinghua / Adoptium direct mirror fallback if API rate-limits
  const fallbackUrl = `https://api.adoptium.net/v3/binary/latest/17/ga/${osName}/${archName}/jre/hotspot/normal/eclipse`;
  return { url, fallbackUrl, archiveExt, osName, archName };
}

async function downloadFileWithProgress(
  urls: string[],
  destPath: string,
  onProgress: (downloaded: number, total: number) => void,
): Promise<void> {
  let lastError: Error | null = null;
  for (const url of urls) {
    try {
      const controller = new AbortController();
      const connectTimer = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(url, {
        redirect: "follow",
        headers: {
          "User-Agent": "MCDevManager-Web/1.0 (Chunker-Env-Installer)",
          Accept: "application/octet-stream, */*",
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(connectTimer));

      if (!res.ok || !res.body) {
        throw new Error(`下载响应异常（HTTP ${res.status}）`);
      }

      const totalHeader = Number(res.headers.get("content-length") || "0");
      const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;
      let downloaded = 0;
      let lastReportAt = 0;

      const reader = res.body.getReader();
      const outStream = createWriteStream(destPath);

      const nodeReadable = new Readable({
        async read() {
          try {
            const { done, value } = await reader.read();
            if (done) {
              this.push(null);
              return;
            }
            downloaded += value.byteLength;
            const now = Date.now();
            if (now - lastReportAt >= 180) {
              lastReportAt = now;
              onProgress(downloaded, total);
            }
            this.push(Buffer.from(value));
          } catch (err) {
            this.destroy(err instanceof Error ? err : new Error(String(err)));
          }
        },
      });

      await pipeline(nodeReadable, outStream);
      onProgress(downloaded, total || downloaded);

      const info = await stat(destPath);
      if (info.size < 1024 * 100) {
        throw new Error(`下载的文件体积异常（仅 ${info.size} 字节）`);
      }
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      await rm(destPath, { force: true }).catch(() => {});
    }
  }
  throw lastError || new Error("下载失败，请检查网络连接后重试");
}

async function findJavaHomeInside(dir: string, javaBin: string, depth = 0): Promise<string | null> {
  if (depth > 4) return null;
  if (existsSync(path.join(dir, "bin", javaBin))) {
    return dir;
  }
  const macHome = path.join(dir, "Contents", "Home");
  if (existsSync(path.join(macHome, "bin", javaBin))) {
    return macHome;
  }
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const found = await findJavaHomeInside(path.join(dir, entry.name), javaBin, depth + 1);
      if (found) return found;
    }
  } catch {
    // ignore
  }
  return null;
}

async function extractArchive(archivePath: string, extractDir: string, archiveExt: ".zip" | ".tar.gz"): Promise<void> {
  await mkdir(extractDir, { recursive: true });
  if (archiveExt === ".tar.gz") {
    const tarBin = process.platform === "darwin" ? "/usr/bin/tar" : "tar";
    const res = await runProcess(tarBin, ["-xzf", archivePath, "-C", extractDir], { timeoutMs: 180_000 });
    if (res.code !== 0) {
      throw new Error(`解压 Java 压缩包失败：${res.stderr.trim() || `exit ${res.code}`}`);
    }
    return;
  }

  // .zip on Windows: prefer bundled 7-Zip (fast & handles long paths), fallback to PowerShell Expand-Archive
  const sevenZip = await resolveSevenZipBinary();
  if (sevenZip.available && sevenZip.path) {
    const res = await runProcess(sevenZip.path, ["x", "-y", `-o${extractDir}`, archivePath], {
      timeoutMs: 180_000,
    });
    if (res.code === 0) return;
  }

  if (process.platform === "win32") {
    const escapedSrc = archivePath.replace(/'/g, "''");
    const escapedDst = extractDir.replace(/'/g, "''");
    const res = await runProcess(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${escapedSrc}' -DestinationPath '${escapedDst}' -Force`,
      ],
      { timeoutMs: 180_000 },
    );
    if (res.code === 0) return;
    throw new Error(`解压 Java 压缩包失败：${res.stderr.trim() || `exit ${res.code}`}`);
  }

  const unzipRes = await runProcess("unzip", ["-q", "-o", archivePath, "-d", extractDir], { timeoutMs: 180_000 });
  if (unzipRes.code !== 0) {
    throw new Error(`解压 Java 压缩包失败：${unzipRes.stderr.trim() || `exit ${unzipRes.code}`}`);
  }
}

async function resolveChunkerJarUrls(): Promise<{ urls: string[]; fileName: string }> {
  const fallbackName = "chunker-cli-1.21.0.jar";
  const fallbackUrl = "https://github.com/HiveGamesOSS/Chunker/releases/download/1.21.0/chunker-cli-1.21.0.jar";
  try {
    const res = await fetch("https://api.github.com/repos/HiveGamesOSS/Chunker/releases/latest", {
      headers: {
        "User-Agent": "MCDevManager-Web/1.0",
        Accept: "application/vnd.github+json",
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      };
      const jarAsset = data.assets?.find(
        (asset) => asset.name && /^chunker-cli-.*\.jar$/i.test(asset.name) && asset.browser_download_url,
      );
      if (jarAsset?.name && jarAsset.browser_download_url) {
        return {
          fileName: jarAsset.name,
          urls: [jarAsset.browser_download_url, fallbackUrl],
        };
      }
    }
  } catch {
    // fallback below
  }
  return { fileName: fallbackName, urls: [fallbackUrl] };
}

async function runInstallJob(): Promise<void> {
  const store = getStore();
  const root = resolveProjectRoot();
  const workDir = path.join(os.tmpdir(), `luoyue-chunker-env-${Date.now()}`);

  const update = (patch: Partial<ChunkerInstallState>) => {
    store.state = { ...store.state, ...patch };
  };

  try {
    update({
      status: "running",
      phase: "checking",
      message: "正在检查缺失的 Chunker 运行环境组件…",
      percent: 4,
      downloadedBytes: 0,
      totalBytes: 0,
      startedAt: Date.now(),
      finishedAt: null,
      error: undefined,
    });

    const current = await resolveChunkerEnvironment(true);
    const needJava = !current.javaPath;
    const needJar = !current.jarPath;

    if (!needJava && !needJar && current.available) {
      update({
        status: "done",
        phase: "done",
        message: "Chunker 运行环境已就绪，无需重复下载。",
        percent: 100,
        finishedAt: Date.now(),
      });
      return;
    }

    await mkdir(workDir, { recursive: true });

    // 1. Download & install portable JRE 17 if Java 17+ is missing
    if (needJava) {
      const spec = resolveAdoptiumJreDownloadSpec();
      const archivePath = path.join(workDir, `temurin-jre-17${spec.archiveExt}`);
      update({
        phase: "downloading-java",
        message: `正在下载官方便携版 Java 17 运行时（Eclipse Temurin ${spec.osName}/${spec.archName}）…`,
        percent: 8,
        downloadedBytes: 0,
        totalBytes: 0,
      });

      const progressSpan = needJar ? 55 : 72;
      await downloadFileWithProgress([spec.url, spec.fallbackUrl], archivePath, (downloaded, total) => {
        const ratio = total > 0 ? Math.min(1, downloaded / total) : 0.35;
        update({
          downloadedBytes: downloaded,
          totalBytes: total,
          percent: Math.round(8 + ratio * progressSpan),
          message:
            total > 0
              ? `正在下载便携版 Java 17 运行时（${(downloaded / 1048576).toFixed(1)} MB / ${(total / 1048576).toFixed(1)} MB）…`
              : `正在下载便携版 Java 17 运行时（已下载 ${(downloaded / 1048576).toFixed(1)} MB）…`,
        });
      });

      update({
        phase: "extracting-java",
        message: "下载完成，正在解压便携版 Java 17 到 .runtime/jre …",
        percent: needJar ? 68 : 84,
      });

      const extractDir = path.join(workDir, "jre-extract");
      await extractArchive(archivePath, extractDir, spec.archiveExt);

      const javaBin = process.platform === "win32" ? "java.exe" : "java";
      const foundHome = await findJavaHomeInside(extractDir, javaBin);
      if (!foundHome) {
        throw new Error("解压后的 Java 目录中未找到 bin/java，请重试下载。");
      }

      const jreDest = path.join(root, ".runtime", "jre");
      await mkdir(path.join(root, ".runtime"), { recursive: true });
      await rm(jreDest, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });

      try {
        await rename(foundHome, jreDest);
      } catch {
        // Cross-device rename (e.g., /tmp -> another drive on Windows/Linux): copy recursively
        await cp(foundHome, jreDest, { recursive: true, verbatimSymlinks: true });
      }

      if (process.platform !== "win32") {
        await chmod(path.join(jreDest, "bin", "java"), 0o755).catch(() => {});
      }
    }

    // 2. Download Chunker CLI JAR if missing
    if (needJar) {
      const { fileName, urls } = await resolveChunkerJarUrls();
      const chunkerDir = path.join(root, ".runtime", "chunker");
      await mkdir(chunkerDir, { recursive: true });
      const tmpJar = path.join(workDir, fileName);
      const finalJar = path.join(chunkerDir, fileName);

      update({
        phase: "downloading-jar",
        message: `正在下载 Chunker 引擎核心（${fileName}）…`,
        percent: needJava ? 74 : 15,
        downloadedBytes: 0,
        totalBytes: 0,
      });

      const basePct = needJava ? 74 : 15;
      const spanPct = needJava ? 18 : 75;
      await downloadFileWithProgress(urls, tmpJar, (downloaded, total) => {
        const ratio = total > 0 ? Math.min(1, downloaded / total) : 0.4;
        update({
          downloadedBytes: downloaded,
          totalBytes: total,
          percent: Math.round(basePct + ratio * spanPct),
          message:
            total > 0
              ? `正在下载 Chunker 引擎核心（${(downloaded / 1048576).toFixed(1)} MB / ${(total / 1048576).toFixed(1)} MB）…`
              : `正在下载 Chunker 引擎核心（已下载 ${(downloaded / 1048576).toFixed(1)} MB）…`,
        });
      });

      await rm(finalJar, { force: true });
      try {
        await rename(tmpJar, finalJar);
      } catch {
        await cp(tmpJar, finalJar);
      }
    }

    // 3. Re-probe Chunker environment to verify everything works end-to-end
    update({
      phase: "verifying",
      message: "正在校验已安装的 Java 17 与 Chunker 引擎…",
      percent: 95,
    });

    const verified = await resolveChunkerEnvironment(true);
    if (!verified.available) {
      throw new Error(verified.error || "环境安装后仍未通过校验，请查看日志或稍后重试。");
    }

    update({
      status: "done",
      phase: "done",
      message: `环境引擎安装完成（${verified.javaArch} · Chunker v${verified.version}），现已可直接使用存档转换。`,
      percent: 100,
      finishedAt: Date.now(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "自动下载环境引擎失败";
    update({
      status: "error",
      phase: "error",
      message: msg,
      error: msg,
      finishedAt: Date.now(),
    });
  } finally {
    store.promise = null;
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function GET(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();
  const store = getStore();
  return json({
    ok: true,
    state: store.state,
  });
}

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();
  const store = getStore();
  if (!store.promise && store.state.status !== "running") {
    store.promise = runInstallJob();
  }
  return json({
    ok: true,
    state: store.state,
  });
}
