import { open, stat } from "node:fs/promises";
import path from "node:path";

export const DEFAULT_MAX_LOG_BYTES = 2 * 1024 * 1024;
export const DEFAULT_KEEP_LOG_BYTES = 256 * 1024;
export const MANAGED_LOG_FILES = [
  "logs/server.log",
  "logs/server-error.log",
  "logs/launcher.log",
  "AUTO-Luoyue.log",
  "AUTO-Luoyue-error.log",
  "START-Luoyue-server.log",
  "START-Luoyue-server-error.log",
];

/**
 * In-place tail-preserving log trim. Preserves the inode so long-lived
 * launchd / nohup file descriptors (opened with O_APPEND) keep writing cleanly.
 */
export async function trimLogFileIfNeeded(
  filePath,
  { maxBytes = DEFAULT_MAX_LOG_BYTES, keepBytes = DEFAULT_KEEP_LOG_BYTES } = {},
) {
  let info;
  try {
    info = await stat(filePath);
  } catch (error) {
    if (error && error.code === "ENOENT") return { trimmed: false, size: 0 };
    throw error;
  }

  if (!info.isFile() || info.size <= maxBytes) {
    return { trimmed: false, size: info.size };
  }

  const safeKeepBytes = Math.max(0, Math.min(keepBytes, maxBytes));
  const handle = await open(filePath, "r+");
  try {
    const latest = await handle.stat();
    if (latest.size <= maxBytes) {
      return { trimmed: false, size: latest.size };
    }

    let tail = Buffer.alloc(0);
    if (safeKeepBytes > 0) {
      const readLength = Math.min(safeKeepBytes, latest.size);
      const buffer = Buffer.alloc(readLength);
      const { bytesRead } = await handle.read(buffer, 0, readLength, latest.size - readLength);
      tail = buffer.subarray(0, bytesRead);
      const firstNewline = tail.indexOf(0x0a);
      if (firstNewline !== -1 && firstNewline + 1 < tail.length) {
        tail = tail.subarray(firstNewline + 1);
      }
    }

    const header = Buffer.from(
      `[luoyue-log-rotate] trimmed ${filePath} from ${latest.size} bytes at ${new Date().toISOString()}\n`,
      "utf8",
    );
    const nextContent = Buffer.concat([header, tail]);
    await handle.write(nextContent, 0, nextContent.length, 0);
    await handle.truncate(nextContent.length);
    return { trimmed: true, previousSize: latest.size, size: nextContent.length };
  } finally {
    await handle.close();
  }
}

export async function trimProjectLogs(rootDir, options = {}) {
  const results = [];
  for (const name of MANAGED_LOG_FILES) {
    const filePath = path.join(rootDir, name);
    try {
      const result = await trimLogFileIfNeeded(filePath, options);
      results.push({ name, ...result });
    } catch {
      // Never block server startup or request handling on log maintenance.
    }
  }
  return results;
}
