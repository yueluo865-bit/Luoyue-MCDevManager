import { lstat, readdir, rm, stat, truncate } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hasLocalToolAccess, json } from "../../mcdev/_lib";

export type CacheBucketSummary = {
  id: string;
  label: string;
  desc: string;
  pathHint: string;
  bytes: number;
  fileCount: number;
  exists: boolean;
};

type CacheEntryTarget = {
  absPath: string;
  mode: "remove" | "truncate";
};

type CacheBucketDefinition = {
  id: string;
  label: string;
  desc: string;
  pathHint: string;
  targets: (rootDir: string) => CacheEntryTarget[];
};

const CACHE_BUCKETS: CacheBucketDefinition[] = [
  {
    id: "root-build-cache",
    label: "根目录框架与构建缓存",
    desc: "清理 .vinext、.wrangler、.pnpm-store、.cache、tmp、tsconfig.tsbuildinfo 等可重建缓存（不影响运行与作品文件）。",
    pathHint: ".vinext / .wrangler / .cache / tmp / tsconfig.tsbuildinfo",
    targets: (rootDir) => [
      { absPath: path.join(rootDir, ".vinext"), mode: "remove" },
      { absPath: path.join(rootDir, ".wrangler"), mode: "remove" },
      { absPath: path.join(rootDir, ".pnpm-store"), mode: "remove" },
      { absPath: path.join(rootDir, ".next"), mode: "remove" },
      { absPath: path.join(rootDir, ".cache"), mode: "remove" },
      { absPath: path.join(rootDir, ".tmp"), mode: "remove" },
      { absPath: path.join(rootDir, "tmp"), mode: "remove" },
      { absPath: path.join(rootDir, "tsconfig.tsbuildinfo"), mode: "remove" },
      { absPath: path.join(rootDir, ".DS_Store"), mode: "remove" },
    ],
  },
  {
    id: "root-logs",
    label: "本机服务运行日志",
    desc: "安全清空服务运行日志与错误日志内容（保留文件句柄，不影响后台服务继续写入）。",
    pathHint: "logs/server.log · AUTO-Luoyue.log",
    targets: (rootDir) => [
      { absPath: path.join(rootDir, "logs", "server.log"), mode: "truncate" },
      { absPath: path.join(rootDir, "logs", "server-error.log"), mode: "truncate" },
      { absPath: path.join(rootDir, "logs", "launcher.log"), mode: "truncate" },
      { absPath: path.join(rootDir, "AUTO-Luoyue.log"), mode: "truncate" },
      { absPath: path.join(rootDir, "AUTO-Luoyue-error.log"), mode: "truncate" },
    ],
  },
  {
    id: "tool-temp-cache",
    label: "本地工具临时工作区",
    desc: "清理存档转换（Chunker）、自测打包、素材调整产生的临时解压与转码文件，释放系统临时目录空间。",
    pathHint: "临时目录 / luoyue-chunker · luoyue-selftest · luoyue-media",
    targets: () => [
      { absPath: path.join(os.tmpdir(), "luoyue-chunker"), mode: "remove" },
      { absPath: path.join(os.tmpdir(), "luoyue-selftest"), mode: "remove" },
      { absPath: path.join(os.tmpdir(), "luoyue-media"), mode: "remove" },
      { absPath: "/tmp/luoyue-package-cache", mode: "remove" },
    ],
  },
];

async function measurePath(targetPath: string): Promise<{ bytes: number; fileCount: number; exists: boolean }> {
  try {
    const info = await lstat(targetPath);
    if (info.isSymbolicLink()) {
      return { bytes: info.size, fileCount: 1, exists: true };
    }
    if (info.isFile()) {
      return { bytes: info.size, fileCount: info.size > 0 ? 1 : 0, exists: true };
    }
    if (info.isDirectory()) {
      let bytes = 0;
      let fileCount = 0;
      const entries = await readdir(targetPath, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        const child = await measurePath(path.join(targetPath, entry.name));
        bytes += child.bytes;
        fileCount += child.fileCount;
      }
      return { bytes, fileCount, exists: true };
    }
    return { bytes: 0, fileCount: 0, exists: true };
  } catch {
    return { bytes: 0, fileCount: 0, exists: false };
  }
}

export async function scanCacheBuckets(rootDir = process.cwd()): Promise<{
  totalBytes: number;
  totalFiles: number;
  items: CacheBucketSummary[];
}> {
  const items: CacheBucketSummary[] = [];
  for (const bucket of CACHE_BUCKETS) {
    let bytes = 0;
    let fileCount = 0;
    let exists = false;
    for (const target of bucket.targets(rootDir)) {
      const m = await measurePath(target.absPath);
      if (m.exists) exists = true;
      bytes += m.bytes;
      fileCount += m.fileCount;
    }
    items.push({
      id: bucket.id,
      label: bucket.label,
      desc: bucket.desc,
      pathHint: bucket.pathHint,
      bytes,
      fileCount,
      exists,
    });
  }
  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0);
  const totalFiles = items.reduce((sum, item) => sum + item.fileCount, 0);
  return { totalBytes, totalFiles, items };
}

export async function clearCacheBuckets(
  rootDir = process.cwd(),
  selectedIds?: string[],
): Promise<{
  freedBytes: number;
  freedFiles: number;
  clearedIds: string[];
  after: Awaited<ReturnType<typeof scanCacheBuckets>>;
}> {
  const before = await scanCacheBuckets(rootDir);
  const allowSet = selectedIds && selectedIds.length > 0 ? new Set(selectedIds) : null;
  const clearedIds: string[] = [];

  for (const bucket of CACHE_BUCKETS) {
    if (allowSet && !allowSet.has(bucket.id)) continue;
    clearedIds.push(bucket.id);
    for (const target of bucket.targets(rootDir)) {
      try {
        await stat(target.absPath);
      } catch {
        continue;
      }
      if (target.mode === "truncate") {
        await truncate(target.absPath, 0).catch(() => {});
      } else {
        await rm(target.absPath, { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  const after = await scanCacheBuckets(rootDir);
  return {
    freedBytes: Math.max(0, before.totalBytes - after.totalBytes),
    freedFiles: Math.max(0, before.totalFiles - after.totalFiles),
    clearedIds,
    after,
  };
}

export async function GET(request: Request) {
  if (!hasLocalToolAccess(request)) {
    return json({ ok: false, error: "仅允许本机访问缓存管理接口" }, { status: 403 });
  }
  const summary = await scanCacheBuckets(process.cwd());
  return json({ ok: true, ...summary });
}

export async function POST(request: Request) {
  if (!hasLocalToolAccess(request)) {
    return json({ ok: false, error: "仅允许本机访问缓存清理接口" }, { status: 403 });
  }
  let targets: string[] | undefined;
  try {
    const body = (await request.json().catch(() => null)) as { targets?: unknown } | null;
    if (Array.isArray(body?.targets)) {
      targets = body.targets.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
    }
  } catch {
    targets = undefined;
  }

  const result = await clearCacheBuckets(process.cwd(), targets);
  return json({
    ok: true,
    freedBytes: result.freedBytes,
    freedFiles: result.freedFiles,
    clearedIds: result.clearedIds,
    totalBytes: result.after.totalBytes,
    totalFiles: result.after.totalFiles,
    items: result.after.items,
  });
}
