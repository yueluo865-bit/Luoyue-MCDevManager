import { createWriteStream, existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rm } from "node:fs/promises";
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
import { getSelfTestStatus } from "../_engine";

export const dynamic = "force-dynamic";

export type SelfTestInstallState = {
  status: "idle" | "running" | "done" | "error";
  phase: "idle" | "checking" | "downloading" | "extracting" | "verifying" | "done" | "error";
  message: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  startedAt: number | null;
  finishedAt: number | null;
  error?: string;
};

type GlobalSelfTestInstallStore = {
  state: SelfTestInstallState;
  promise: Promise<void> | null;
};

const STORE_KEY = "__luoyue_selftest_7zip_installer__";

function getStore(): GlobalSelfTestInstallStore {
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
      } satisfies SelfTestInstallState,
      promise: null,
    };
  }
  return g[STORE_KEY] as GlobalSelfTestInstallStore;
}

function updateState(patch: Partial<SelfTestInstallState>) {
  const store = getStore();
  store.state = { ...store.state, ...patch };
}

function formatMiB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function downloadWithProgress(
  urls: string[],
  destPath: string,
  onProgress: (downloaded: number, total: number) => void,
): Promise<void> {
  let lastError: Error | null = null;
  for (const url of urls) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      const res = await fetch(url, {
        redirect: "follow",
        headers: {
          "User-Agent": "Luoyue-MCDevManager/1.0 (7Zip-Installer)",
          Accept: "application/octet-stream, */*",
        },
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (!res.ok || !res.body) {
        throw new Error(`HTTP ${res.status}`);
      }

      const totalHeader = Number(res.headers.get("content-length") || "0");
      const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : 0;
      let downloaded = 0;
      let lastEmit = 0;

      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const nodeStream = new Readable({
        async read() {
          try {
            const { done, value } = await reader.read();
            if (done) {
              this.push(null);
              return;
            }
            downloaded += value.byteLength;
            const now = Date.now();
            if (now - lastEmit >= 120) {
              lastEmit = now;
              onProgress(downloaded, total);
            }
            this.push(Buffer.from(value));
          } catch (err) {
            this.destroy(err instanceof Error ? err : new Error(String(err)));
          }
        },
      });

      await mkdir(path.dirname(destPath), { recursive: true });
      await pipeline(nodeStream, createWriteStream(destPath));
      onProgress(downloaded, total || downloaded);
      return;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error("下载 7-Zip 失败，请检查网络连接");
}

async function fetchLatest7ZipAssets(): Promise<Array<{ name: string; url: string }>> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch("https://api.github.com/repos/ip7z/7zip/releases/latest", {
      headers: {
        "User-Agent": "Luoyue-MCDevManager/1.0",
        Accept: "application/vnd.github+json",
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return [];
    const data = (await res.json()) as {
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };
    return (data.assets ?? [])
      .filter((a): a is { name: string; browser_download_url: string } =>
        Boolean(a?.name && a?.browser_download_url),
      )
      .map((a) => ({ name: a.name, url: a.browser_download_url }));
  } catch {
    return [];
  }
}

async function findFileRecursive(rootDir: string, predicate: (rel: string, name: string) => boolean): Promise<string | null> {
  const walk = async (dir: string, prefix: string): Promise<string | null> => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isFile() && predicate(rel, entry.name)) {
        return full;
      }
      if (entry.isDirectory()) {
        const hit = await walk(full, rel);
        if (hit) return hit;
      }
    }
    return null;
  };
  return walk(rootDir, "");
}

export function resolveSevenZipDownloadPlan(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  githubAssets: Array<{ name: string; url: string }> = [],
): {
  mode: "win-extra" | "unix-tar-xz";
  bootstrapUrls?: string[];
  archiveUrls: string[];
  preferredRelativeNames: string[];
} {
  if (platform === "win32") {
    const gh7zr = githubAssets.find((a) => /^7zr\.exe$/i.test(a.name))?.url;
    const ghExtra = githubAssets.find((a) => /^7z\d+-extra\.7z$/i.test(a.name))?.url;
    return {
      mode: "win-extra",
      bootstrapUrls: [
        ...(gh7zr ? [gh7zr] : []),
        "https://www.7-zip.org/a/7zr.exe",
        "https://github.com/ip7z/7zip/releases/download/24.09/7zr.exe",
      ],
      archiveUrls: [
        ...(ghExtra ? [ghExtra] : []),
        "https://www.7-zip.org/a/7z2409-extra.7z",
        "https://github.com/ip7z/7zip/releases/download/24.09/7z2409-extra.7z",
      ],
      preferredRelativeNames:
        arch === "arm64"
          ? ["arm64/7za.exe", "x64/7za.exe", "7za.exe"]
          : ["x64/7za.exe", "7za.exe"],
    };
  }

  if (platform === "darwin") {
    const ghMac = githubAssets.find((a) => /^7z\d+-mac\.tar\.xz$/i.test(a.name))?.url;
    return {
      mode: "unix-tar-xz",
      archiveUrls: [
        ...(ghMac ? [ghMac] : []),
        "https://www.7-zip.org/a/7z2409-mac.tar.xz",
        "https://github.com/ip7z/7zip/releases/download/24.09/7z2409-mac.tar.xz",
      ],
      preferredRelativeNames: ["7zz"],
    };
  }

  const linuxArch = arch === "arm64" ? "arm64" : "x64";
  const ghLinux = githubAssets.find((a) => new RegExp(`^7z\\d+-linux-${linuxArch}\\.tar\\.xz$`, "i").test(a.name))?.url;
  return {
    mode: "unix-tar-xz",
    archiveUrls: [
      ...(ghLinux ? [ghLinux] : []),
      `https://www.7-zip.org/a/7z2409-linux-${linuxArch}.tar.xz`,
      `https://github.com/ip7z/7zip/releases/download/24.09/7z2409-linux-${linuxArch}.tar.xz`,
    ],
    preferredRelativeNames: ["7zz"],
  };
}

async function runSevenZipInstall(): Promise<void> {
  const root = resolveProjectRoot();
  const targetDir = path.join(root, ".runtime", "7zip");
  const tempDir = path.join(os.tmpdir(), `luoyue-7zip-install-${Date.now()}`);

  try {
    updateState({
      status: "running",
      phase: "checking",
      message: "正在检查本机 7-Zip 封装引擎状态…",
      percent: 6,
      downloadedBytes: 0,
      totalBytes: 0,
      startedAt: Date.now(),
      finishedAt: null,
      error: undefined,
    });

    const current = await resolveSevenZipBinary();
    if (current.available) {
      updateState({
        status: "done",
        phase: "done",
        message: `已检测到可用 7-Zip ${current.version}（${current.source}），无需重复下载。`,
        percent: 100,
        finishedAt: Date.now(),
      });
      return;
    }

    await mkdir(tempDir, { recursive: true });
    await mkdir(targetDir, { recursive: true });

    updateState({
      phase: "downloading",
      message: "正在获取官方 7-Zip 最新发行包地址…",
      percent: 12,
    });

    const ghAssets = await fetchLatest7ZipAssets();
    const plan = resolveSevenZipDownloadPlan(process.platform, process.arch, ghAssets);

    if (plan.mode === "win-extra") {
      const bootstrapPath = path.join(tempDir, "7zr.exe");
      updateState({
        phase: "downloading",
        message: "正在下载官方 7-Zip 解压引导工具（7zr.exe）…",
        percent: 20,
      });
      await downloadWithProgress(plan.bootstrapUrls ?? [], bootstrapPath, (dl, total) => {
        const pct = total > 0 ? Math.min(42, 20 + Math.round((dl / total) * 22)) : 30;
        updateState({
          downloadedBytes: dl,
          totalBytes: total,
          percent: pct,
          message: `正在下载 7zr.exe（${formatMiB(dl)}${total > 0 ? ` / ${formatMiB(total)}` : ""}）…`,
        });
      });

      const archivePath = path.join(tempDir, "7z-extra.7z");
      updateState({
        phase: "downloading",
        message: "正在下载官方 7-Zip 便携引擎包（7z-extra.7z）…",
        percent: 45,
      });
      await downloadWithProgress(plan.archiveUrls, archivePath, (dl, total) => {
        const pct = total > 0 ? Math.min(78, 45 + Math.round((dl / total) * 33)) : 60;
        updateState({
          downloadedBytes: dl,
          totalBytes: total,
          percent: pct,
          message: `正在下载 7-Zip 引擎包（${formatMiB(dl)}${total > 0 ? ` / ${formatMiB(total)}` : ""}）…`,
        });
      });

      const extractDir = path.join(tempDir, "extracted");
      await mkdir(extractDir, { recursive: true });
      updateState({
        phase: "extracting",
        message: "正在解压 7za.exe 到 .runtime/7zip/…",
        percent: 82,
      });
      const extRes = await runProcess(bootstrapPath, ["x", archivePath, `-o${extractDir}`, "-y"], {
        timeoutMs: 30_000,
      });
      if (extRes.code !== 0) {
        throw new Error(`解压 7-Zip 引擎包失败：${extRes.stderr || extRes.stdout || `exit ${extRes.code}`}`);
      }

      let foundExe: string | null = null;
      for (const rel of plan.preferredRelativeNames) {
        const candidate = path.join(extractDir, ...rel.split("/"));
        if (existsSync(candidate)) {
          foundExe = candidate;
          break;
        }
      }
      if (!foundExe) {
        foundExe = await findFileRecursive(extractDir, (_rel, name) => name.toLowerCase() === "7za.exe");
      }
      if (!foundExe) {
        throw new Error("解压后的 7-Zip 安装包中未找到 7za.exe");
      }

      const foundDir = path.dirname(foundExe);
      await copyFile(foundExe, path.join(targetDir, "7za.exe"));
      for (const sidecar of ["7za.dll", "7zxa.dll", "License.txt"]) {
        const scSrc = path.join(foundDir, sidecar);
        if (existsSync(scSrc)) {
          await copyFile(scSrc, path.join(targetDir, sidecar === "License.txt" ? "7zip-License.txt" : sidecar)).catch(() => {});
        }
      }
    } else {
      const archivePath = path.join(tempDir, "7z-unix.tar.xz");
      updateState({
        phase: "downloading",
        message: `正在下载官方 ${process.platform === "darwin" ? "macOS" : "Linux"} 7-Zip 引擎（7zz）…`,
        percent: 22,
      });
      await downloadWithProgress(plan.archiveUrls, archivePath, (dl, total) => {
        const pct = total > 0 ? Math.min(76, 22 + Math.round((dl / total) * 54)) : 48;
        updateState({
          downloadedBytes: dl,
          totalBytes: total,
          percent: pct,
          message: `正在下载 7-Zip 引擎（${formatMiB(dl)}${total > 0 ? ` / ${formatMiB(total)}` : ""}）…`,
        });
      });

      const extractDir = path.join(tempDir, "extracted");
      await mkdir(extractDir, { recursive: true });
      updateState({
        phase: "extracting",
        message: "正在解压 7zz 到 .runtime/7zip/…",
        percent: 82,
      });
      const tarBin = process.platform === "darwin" ? "/usr/bin/tar" : "tar";
      const tarRes = await runProcess(tarBin, ["-xJf", archivePath, "-C", extractDir], {
        timeoutMs: 30_000,
      });
      if (tarRes.code !== 0) {
        throw new Error(`解压 7zz 失败：${tarRes.stderr || tarRes.stdout || `exit ${tarRes.code}`}`);
      }

      const foundBin = await findFileRecursive(extractDir, (_rel, name) => name === "7zz");
      if (!foundBin) {
        throw new Error("解压后的官方归档中未找到 7zz 可执行文件");
      }
      const destBin = path.join(targetDir, "7zz");
      await copyFile(foundBin, destBin);
      await chmod(destBin, 0o755);
      if (process.platform === "darwin") {
        await runProcess("/usr/bin/xattr", ["-d", "com.apple.quarantine", destBin], { timeoutMs: 3000 }).catch(() => {});
      }
    }

    updateState({
      phase: "verifying",
      message: "正在校验新安装的 7-Zip 引擎…",
      percent: 94,
    });

    const verified = await resolveSevenZipBinary();
    if (!verified.available) {
      throw new Error("已下载 7-Zip 文件，但自检未通过，请确认目录读写与执行权限正常");
    }

    updateState({
      status: "done",
      phase: "done",
      message: `7-Zip ${verified.version}（${verified.source}）已部署就绪，可立即打包！`,
      percent: 100,
      finishedAt: Date.now(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "自动部署 7-Zip 引擎失败";
    updateState({
      status: "error",
      phase: "error",
      message,
      error: message,
      finishedAt: Date.now(),
    });
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function GET(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();
  const store = getStore();
  const status = await getSelfTestStatus();
  return json({ ok: true, install: store.state, status });
}

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) return unauthorized();
  const store = getStore();
  if (store.state.status !== "running") {
    store.promise = runSevenZipInstall().finally(() => {
      store.promise = null;
    });
  }
  return json({ ok: true, install: store.state });
}
