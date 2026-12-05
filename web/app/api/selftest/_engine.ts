import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  expandUserPath,
  getOsRuntimeInfo,
  pickLocalPathCrossPlatform,
  resolveSevenZipBinary,
  revealPathCrossPlatform,
  runProcess,
} from "../../../lib/platform-runtime";
import {
  createStudioUuid,
  createUuidV4,
  formatShanghaiIso,
  friendlySelfTestError,
  getSelfTestPrefix,
  HEX32_RE,
  normalizeUuid32,
  stripJsonComments,
  validateWindowsPart,
  type SelfTestBuildResult,
  type SelfTestEngineStatus,
  type SelfTestPackageKind,
  type SelfTestPackageKindInput,
  type SelfTestUuidMode,
} from "../../../lib/selftest-types";

const WORK_ROOT = path.join(os.tmpdir(), "luoyue-selftest");
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
const UUID_RE = /^[a-f0-9-]{36}$/i;
const NTFS_TIME_HEADER = Buffer.from("0a0020000000000001001800", "hex");
const FILETIME_EPOCH_OFFSET = BigInt("116444736000000000");
const ALLOWED_ARCHIVE_EXTS = new Set([".zip", ".mcworld", ".mcpack", ".mcaddon"]);
const WORLD_PACK_LIST_FILES = ["world_behavior_packs.json", "world_resource_packs.json"] as const;
const WORLD_PACK_HISTORY_FILES = [
  "world_behavior_pack_history.json",
  "world_resource_pack_history.json",
] as const;

interface ParsedZipEntry {
  filename: string;
  isDir: boolean;
  createVersion: number;
  createSystem: number;
  extractVersion: number;
  flagBits: number;
  method: number;
  dosTime: number;
  dosDate: number;
  crc32: number;
  compressSize: number;
  uncompressedSize: number;
  externalAttr: number;
  headerOffset: number;
  extra: Buffer;
  cdRecord: Buffer;
}

interface SelfTestBuildRecord {
  result: SelfTestBuildResult;
  workDir: string;
  outputPath: string;
  createdAt: number;
}

interface SelfTestGlobalStore {
  builds: Map<string, SelfTestBuildRecord>;
}

function getStore(): SelfTestGlobalStore {
  const g = globalThis as typeof globalThis & { __luoyueSelfTestStore?: SelfTestGlobalStore };
  if (!g.__luoyueSelfTestStore) {
    g.__luoyueSelfTestStore = { builds: new Map() };
  }
  return g.__luoyueSelfTestStore;
}

async function cleanupStaleBuilds(): Promise<void> {
  const store = getStore();
  const now = Date.now();
  for (const [id, rec] of store.builds.entries()) {
    if (now - rec.createdAt > MAX_AGE_MS) {
      store.builds.delete(id);
      await rm(rec.workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

export async function getSelfTestStatus(): Promise<SelfTestEngineStatus> {
  const osInfo = getOsRuntimeInfo();
  const sevenZip = await resolveSevenZipBinary();
  return {
    available: sevenZip.available,
    sevenZipPath: sevenZip.path,
    sevenZipVersion: sevenZip.version,
    sevenZipSource: sevenZip.source,
    platform: osInfo.platform,
    osLabel: osInfo.osLabel,
    fileManagerLabel: osInfo.fileManagerLabel,
    canPickNative: osInfo.canPickNative,
    error: sevenZip.available
      ? undefined
      : "未找到 7-Zip 可执行文件（Windows 需 7za.exe / 7z.exe，macOS 需 7zz）。",
  };
}

export async function pickSelfTestPath(mode: "zip" | "outputDir") {
  return pickLocalPathCrossPlatform(mode, {
    prompt:
      mode === "zip"
        ? "选择地图 / 模组 / 材质压缩包（.zip / .mcworld / .mcaddon / .mcpack）"
        : "选择自测包保存目录",
    extensions: ["zip", "mcworld", "mcaddon", "mcpack"],
  });
}

function findEocdOffset(buf: Buffer): number {
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) return i;
    }
  }
  return -1;
}

function parseZipArchive(buf: Buffer): { entries: ParsedZipEntry[]; cdOffset: number; eocdOffset: number } {
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error("File is not a zip file");
  }
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error("Expected a single, non-ZIP64 archive.");
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error("File is not a zip file");
  }

  const entries: ParsedZipEntry[] = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (pos < cdEnd) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error("Unexpected ZIP central directory record.");
    }
    const createVersion = buf[pos + 4];
    const createSystem = buf[pos + 5];
    const extractVersion = buf.readUInt16LE(pos + 6);
    const flagBits = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const dosTime = buf.readUInt16LE(pos + 12);
    const dosDate = buf.readUInt16LE(pos + 14);
    const crc32 = buf.readUInt32LE(pos + 16);
    const compressSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const externalAttr = buf.readUInt32LE(pos + 38);
    const headerOffset = buf.readUInt32LE(pos + 42);
    const end = pos + 46 + nameLen + extraLen + commentLen;
    if (end > buf.length) {
      throw new Error("Unexpected ZIP central directory record.");
    }

    const filename = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
    const extra = Buffer.from(buf.subarray(pos + 46 + nameLen, pos + 46 + nameLen + extraLen));
    const cdRecord = Buffer.from(buf.subarray(pos, end));

    entries.push({
      filename,
      isDir: filename.endsWith("/"),
      createVersion,
      createSystem,
      extractVersion,
      flagBits,
      method,
      dosTime,
      dosDate,
      crc32,
      compressSize,
      uncompressedSize,
      externalAttr,
      headerOffset,
      extra,
      cdRecord,
    });
    pos = end;
  }

  if (entries.length !== totalEntries) {
    throw new Error("Unexpected ZIP central directory record.");
  }

  return { entries, cdOffset, eocdOffset };
}

function readZipEntryData(zipBuf: Buffer, entry: ParsedZipEntry): Buffer {
  const off = entry.headerOffset;
  if (off + 30 > zipBuf.length || zipBuf.readUInt32LE(off) !== 0x04034b50) {
    throw new Error(`Unexpected ZIP local header for ${entry.filename}.`);
  }
  const nameLen = zipBuf.readUInt16LE(off + 26);
  const extraLen = zipBuf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressSize;
  if (dataEnd > zipBuf.length) {
    throw new Error(`Unexpected ZIP local header for ${entry.filename}.`);
  }
  const rawSlice = zipBuf.subarray(dataStart, dataEnd);
  if (entry.method === 0) return Buffer.from(rawSlice);
  if (entry.method === 8) return inflateRawSync(rawSlice);
  throw new Error(`Unsupported ZIP compression method (${entry.method}) for ${entry.filename}.`);
}

function dosDateTimeToShanghaiDate(dosDate: number, dosTime: number): Date {
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const month = Math.max(1, Math.min(12, (dosDate >> 5) & 0x0f));
  const day = Math.max(1, Math.min(31, dosDate & 0x1f));
  const hour = (dosTime >> 11) & 0x1f;
  const minute = (dosTime >> 5) & 0x3f;
  const second = (dosTime & 0x1f) * 2;
  const utcMs = Date.UTC(year, month - 1, day, hour - 8, minute, second);
  return new Date(utcMs);
}

function parseJsonLenientBuffer(data: Buffer): {
  source: string;
  hasBom: boolean;
  obj: unknown;
} {
  const hasBom = data.length >= 3 && data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  const source = (hasBom ? data.subarray(3) : data).toString("utf8");
  try {
    return { source, hasBom, obj: JSON.parse(source) };
  } catch {
    return { source, hasBom, obj: JSON.parse(stripJsonComments(source)) };
  }
}

function encodeWithBom(text: string, hasBom: boolean): Buffer {
  const body = Buffer.from(text, "utf8");
  if (!hasBom) return body;
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function updateProjectJson(
  file: { source: string; hasBom: boolean; obj: Record<string, unknown> },
  updates: Record<string, string>,
): Buffer {
  const expected: Record<string, unknown> = { ...file.obj, ...updates };
  const allStrings = Object.keys(updates).every((k) => typeof file.obj[k] === "string");
  if (allStrings) {
    let patched = file.source;
    let matchedAll = true;
    for (const [key, value] of Object.entries(updates)) {
      const re = new RegExp(`("${escapeRegExp(key)}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, "g");
      let count = 0;
      patched = patched.replace(re, (_full, prefix: string) => {
        count += 1;
        return `${prefix}${JSON.stringify(value)}`;
      });
      if (count !== 1) {
        matchedAll = false;
        break;
      }
    }
    if (matchedAll) {
      try {
        let parsed: unknown;
        try {
          parsed = JSON.parse(patched);
        } catch {
          parsed = JSON.parse(stripJsonComments(patched));
        }
        if (JSON.stringify(parsed) === JSON.stringify(expected)) {
          return encodeWithBom(patched, file.hasBom);
        }
      } catch {
        // fall through to formatted stringify
      }
    }
  }
  return encodeWithBom(`${JSON.stringify(expected, null, 2)}\n`, file.hasBom);
}

function classifyManifestKind(
  manifest: Record<string, unknown>,
  parts: string[],
): "bp" | "rp" | null {
  if (Array.isArray(manifest.modules)) {
    for (const mod of manifest.modules) {
      if (!mod || typeof mod !== "object") continue;
      const type = String((mod as Record<string, unknown>).type || "").toLowerCase();
      if (type === "data" || type === "script" || type === "javascript") return "bp";
      if (type === "resources" || type === "skin_pack" || type === "world_template") return "rp";
    }
  }
  const joined = parts.join("/").toLowerCase();
  if (joined.includes("behavior_pack") || joined.includes("_bp/") || joined.includes("/bp/")) {
    return "bp";
  }
  if (joined.includes("resource_pack") || joined.includes("_rp/") || joined.includes("/rp/")) {
    return "rp";
  }
  return null;
}

interface DetectedArchiveLayout {
  packageKind: SelfTestPackageKind;
  hasStudioMeta: boolean;
  wrapInProjectIdDir: boolean;
  root: string[];
  relEntries: Map<string, { parts: string[]; entry: ParsedZipEntry }>;
}

function detectArchiveLayout(
  zipBuf: Buffer,
  entries: ParsedZipEntry[],
  requestedKind: SelfTestPackageKindInput = "auto",
): DetectedArchiveLayout {
  const byPartsKey = new Map<string, { parts: string[]; entry: ParsedZipEntry }>();
  for (const entry of entries) {
    const clean = entry.filename.replace(/\/$/, "");
    if (!clean) continue;
    const parts = clean.split("/");
    if (parts[0] === "__MACOSX" || parts[parts.length - 1] === ".DS_Store") continue;
    for (const part of parts) validateWindowsPart(part);
    const key = parts.join("/");
    if (byPartsKey.has(key)) {
      throw new Error(`Duplicate ZIP path: ${entry.filename}`);
    }
    if (entry.createSystem === 3 && ((entry.externalAttr >>> 16) & 0o170000) === 0o120000) {
      throw new Error(`Unexpected symbolic link: ${entry.filename}`);
    }
    byPartsKey.set(key, { parts, entry });
  }

  // 1. Check for Map layout (level.dat)
  const levelRoots = new Set<string>();
  for (const { parts, entry } of byPartsKey.values()) {
    if (!entry.isDir && parts[parts.length - 1] === "level.dat") {
      levelRoots.add(parts.slice(0, -1).join("/"));
    }
  }

  if (levelRoots.size > 0 || requestedKind === "map") {
    if (levelRoots.size !== 1) {
      throw new Error("Expected one map containing level.dat.");
    }
    const [rootStr] = levelRoots;
    const root = rootStr ? rootStr.split("/") : [];
    if (root.length > 1) {
      throw new Error("Put the map directly in the ZIP or inside one top-level directory.");
    }
    for (const { parts } of byPartsKey.values()) {
      if (root.length === 1 && parts[0] !== root[0]) {
        throw new Error("Put the map directly in the ZIP or inside one top-level directory.");
      }
    }

    const relEntries = new Map<string, { parts: string[]; entry: ParsedZipEntry }>();
    for (const { parts, entry } of byPartsKey.values()) {
      const rel = parts.slice(root.length);
      if (!rel.length) continue;
      relEntries.set(rel.join("/"), { parts: rel, entry });
    }

    const hasDb = Array.from(relEntries.values()).some(
      ({ parts, entry }) => !entry.isDir && parts[0] === "db",
    );
    if (!hasDb) {
      throw new Error("Map is missing its LevelDB files in db/.");
    }

    const hasStudio = Boolean(relEntries.get("studio.json") && !relEntries.get("studio.json")!.entry.isDir);
    const hasWorkCfg = Boolean(relEntries.get("work.mcscfg") && !relEntries.get("work.mcscfg")!.entry.isDir);

    return {
      packageKind: "map",
      hasStudioMeta: hasStudio || hasWorkCfg,
      wrapInProjectIdDir: true,
      root,
      relEntries,
    };
  }

  // 2. Non-map package (Mod / Add-on or Texture / Shader)
  // Check if wrapped in a Studio project root (studio.json / work.mcscfg)
  const studioRoots = new Set<string>();
  for (const { parts, entry } of byPartsKey.values()) {
    const leaf = parts[parts.length - 1];
    if (!entry.isDir && (leaf === "studio.json" || leaf === "work.mcscfg")) {
      studioRoots.add(parts.slice(0, -1).join("/"));
    }
  }

  let root: string[] = [];
  let hasStudioMeta = false;
  if (studioRoots.size === 1) {
    const [studioRootStr] = studioRoots;
    const candidate = studioRootStr ? studioRootStr.split("/") : [];
    const allUnderRoot =
      candidate.length <= 1 &&
      Array.from(byPartsKey.values()).every(
        ({ parts }) => candidate.length === 0 || parts[0] === candidate[0],
      );
    if (allUnderRoot) {
      root = candidate;
      hasStudioMeta = true;
    }
  }

  const relEntries = new Map<string, { parts: string[]; entry: ParsedZipEntry }>();
  for (const { parts, entry } of byPartsKey.values()) {
    const rel = parts.slice(root.length);
    if (!rel.length) continue;
    relEntries.set(rel.join("/"), { parts: rel, entry });
  }

  // Classify manifests inside the archive to distinguish mod (BP) vs texture (RP)
  let bpCount = 0;
  let rpCount = 0;
  let hasTextureAssets = false;
  let hasScriptOrBehaviorDir = false;

  for (const { parts, entry } of relEntries.values()) {
    if (entry.isDir) continue;
    const lowerParts = parts.map((p) => p.toLowerCase());
    if (
      lowerParts.includes("textures") ||
      lowerParts.includes("materials") ||
      lowerParts.includes("shaders") ||
      lowerParts.includes("subpacks")
    ) {
      hasTextureAssets = true;
    }
    if (
      lowerParts.includes("behavior_packs") ||
      lowerParts.includes("scripts") ||
      lowerParts.includes("entities") ||
      lowerParts.includes("recipes")
    ) {
      hasScriptOrBehaviorDir = true;
    }
    if (lowerParts[lowerParts.length - 1] === "manifest.json") {
      try {
        const parsed = parseJsonLenientBuffer(readZipEntryData(zipBuf, entry));
        if (parsed.obj && typeof parsed.obj === "object" && !Array.isArray(parsed.obj)) {
          const kind = classifyManifestKind(parsed.obj as Record<string, unknown>, parts);
          if (kind === "bp") bpCount += 1;
          else if (kind === "rp") rpCount += 1;
        }
      } catch {
        // ignore malformed manifest
      }
    }
  }

  let detectedKind: SelfTestPackageKind;
  if (requestedKind === "mod" || requestedKind === "texture") {
    detectedKind = requestedKind;
  } else if (bpCount > 0 || hasScriptOrBehaviorDir) {
    detectedKind = "mod";
  } else if (rpCount > 0 || hasTextureAssets) {
    detectedKind = "texture";
  } else {
    throw new Error("Could not detect a valid map, mod, or texture pack in this archive.");
  }

  return {
    packageKind: detectedKind,
    hasStudioMeta,
    wrapInProjectIdDir: hasStudioMeta,
    root,
    relEntries,
  };
}

function randomizePackUuids(
  zipBuf: Buffer,
  relEntries: Map<string, { parts: string[]; entry: ParsedZipEntry }>,
  randomizeBp: boolean,
  randomizeRp: boolean,
): { updates: Map<string, Buffer>; bpCount: number; rpCount: number } {
  const updates = new Map<string, Buffer>();
  if (!randomizeBp && !randomizeRp) return { updates, bpCount: 0, rpCount: 0 };

  const allManifests: Array<{
    key: string;
    hasBom: boolean;
    manifest: Record<string, unknown>;
    oldKey: string | null;
    shouldRandomize: boolean;
  }> = [];
  const uuidMap = new Map<string, string>();
  let bpCount = 0;
  let rpCount = 0;

  const sortedKeys = Array.from(relEntries.keys()).sort();
  for (const key of sortedKeys) {
    const { parts, entry } = relEntries.get(key)!;
    if (entry.isDir || parts[parts.length - 1].toLowerCase() !== "manifest.json") {
      continue;
    }
    let parsed: { source: string; hasBom: boolean; obj: unknown };
    try {
      parsed = parseJsonLenientBuffer(readZipEntryData(zipBuf, entry));
    } catch {
      continue;
    }
    if (!parsed.obj || typeof parsed.obj !== "object" || Array.isArray(parsed.obj)) continue;
    const manifest = parsed.obj as Record<string, unknown>;
    const header =
      manifest.header && typeof manifest.header === "object"
        ? (manifest.header as Record<string, unknown>)
        : null;
    const oldUuid = header && typeof header.uuid === "string" ? header.uuid.trim() || null : null;
    const packKind = classifyManifestKind(manifest, parts);
    const shouldRandomize =
      oldUuid !== null &&
      ((packKind === "bp" && randomizeBp) || (packKind === "rp" && randomizeRp));

    if (shouldRandomize && oldUuid) {
      let nextUuid = createUuidV4();
      while (nextUuid === oldUuid.toLowerCase()) nextUuid = createUuidV4();
      uuidMap.set(oldUuid.toLowerCase(), nextUuid);
      if (packKind === "bp") bpCount += 1;
      else rpCount += 1;
    }
    allManifests.push({
      key,
      hasBom: parsed.hasBom,
      manifest,
      oldKey: oldUuid ? oldUuid.toLowerCase() : null,
      shouldRandomize,
    });
  }

  if (!uuidMap.size) return { updates, bpCount: 0, rpCount: 0 };

  for (const item of allManifests) {
    let changed = false;
    if (item.shouldRandomize && item.oldKey && uuidMap.has(item.oldKey)) {
      const header = item.manifest.header as Record<string, unknown>;
      header.uuid = uuidMap.get(item.oldKey)!;
      if (Array.isArray(item.manifest.modules)) {
        for (const mod of item.manifest.modules) {
          if (mod && typeof mod === "object" && typeof (mod as Record<string, unknown>).uuid === "string") {
            (mod as Record<string, unknown>).uuid = createUuidV4();
          }
        }
      }
      changed = true;
    }
    if (Array.isArray(item.manifest.dependencies)) {
      for (const dep of item.manifest.dependencies) {
        if (dep && typeof dep === "object" && typeof (dep as Record<string, unknown>).uuid === "string") {
          const rec = dep as Record<string, unknown>;
          const mapped = uuidMap.get(String(rec.uuid).trim().toLowerCase());
          if (mapped && mapped !== rec.uuid) {
            rec.uuid = mapped;
            changed = true;
          }
        }
      }
    }
    if (changed) {
      updates.set(item.key, encodeWithBom(`${JSON.stringify(item.manifest, null, 2)}\n`, item.hasBom));
    }
  }

  for (const filename of WORLD_PACK_LIST_FILES) {
    const item = relEntries.get(filename);
    if (!item || item.entry.isDir) continue;
    try {
      const parsed = parseJsonLenientBuffer(readZipEntryData(zipBuf, item.entry));
      if (!Array.isArray(parsed.obj)) continue;
      let changed = false;
      for (const row of parsed.obj) {
        if (row && typeof row === "object" && typeof (row as Record<string, unknown>).pack_id === "string") {
          const rec = row as Record<string, unknown>;
          const mapped = uuidMap.get(String(rec.pack_id).trim().toLowerCase());
          if (mapped) {
            rec.pack_id = mapped;
            changed = true;
          }
        }
      }
      if (changed) {
        updates.set(filename, encodeWithBom(`${JSON.stringify(parsed.obj, null, 2)}\n`, parsed.hasBom));
      }
    } catch {
      // ignore invalid optional file
    }
  }

  for (const filename of WORLD_PACK_HISTORY_FILES) {
    const item = relEntries.get(filename);
    if (!item || item.entry.isDir) continue;
    try {
      const parsed = parseJsonLenientBuffer(readZipEntryData(zipBuf, item.entry));
      if (!parsed.obj || typeof parsed.obj !== "object" || Array.isArray(parsed.obj)) continue;
      const obj = parsed.obj as Record<string, unknown>;
      if (!Array.isArray(obj.packs)) continue;
      let changed = false;
      for (const pack of obj.packs) {
        if (pack && typeof pack === "object" && typeof (pack as Record<string, unknown>).uuid === "string") {
          const rec = pack as Record<string, unknown>;
          const mapped = uuidMap.get(String(rec.uuid).trim().toLowerCase());
          if (mapped) {
            rec.uuid = mapped;
            changed = true;
          }
        }
      }
      if (changed) {
        updates.set(filename, encodeWithBom(`${JSON.stringify(obj, null, 2)}\n`, parsed.hasBom));
      }
    } catch {
      // ignore invalid optional file
    }
  }

  return { updates, bpCount, rpCount };
}

export function windowsOrderKey(name: string): string {
  return name.replace(/\/$/, "").toUpperCase().replaceAll("/", "\\");
}

function compareWindowsOrder(a: string, b: string): number {
  const ka = windowsOrderKey(a);
  const kb = windowsOrderKey(b);
  if (ka < kb) return -1;
  if (ka > kb) return 1;
  return 0;
}

async function rewriteAsWindowsZip(compressedPath: string, outputPath: string, now: Date): Promise<void> {
  const raw = await readFile(compressedPath);
  const { entries } = parseZipArchive(raw);

  const sorted = [...entries].sort((a, b) => compareWindowsOrder(a.filename, b.filename));
  const windowsFileTime = BigInt(Math.floor(now.getTime() * 1000)) * BigInt(10) + FILETIME_EPOCH_OFFSET;

  const outputParts: Buffer[] = [];
  const orderedRecords: Buffer[] = [];
  let cursor = 0;

  for (const info of sorted) {
    const record = Buffer.from(info.cdRecord);
    const nameSize = record.readUInt16LE(28);
    const extraOffset = 46 + nameSize;
    if (info.extra.length !== 36 || !info.extra.subarray(0, 12).equals(NTFS_TIME_HEADER)) {
      throw new Error(`Expected a 7-Zip NTFS timestamp field for ${info.filename}.`);
    }

    record[5] = 0;
    const windowsAttr = info.isDir ? 0x10 : 0x20;
    record.writeUInt32LE(windowsAttr, 38);
    record.writeUInt32LE(cursor, 42);
    record.writeBigUInt64LE(windowsFileTime, extraOffset + 20);
    record.writeBigUInt64LE(windowsFileTime, extraOffset + 28);
    orderedRecords.push(record);

    const off = info.headerOffset;
    if (raw.readUInt32LE(off) !== 0x04034b50 || (info.flagBits & ~0x800) !== 0) {
      throw new Error(`Unexpected ZIP local header for ${info.filename}.`);
    }
    const localNameSize = raw.readUInt16LE(off + 26);
    const localExtraSize = raw.readUInt16LE(off + 28);
    const localEnd = off + 30 + localNameSize + localExtraSize + info.compressSize;
    const localChunk = raw.subarray(off, localEnd);
    outputParts.push(localChunk);
    cursor += localChunk.length;
  }

  const centralOffset = cursor;
  let centralSize = 0;
  for (const rec of orderedRecords) {
    outputParts.push(rec);
    centralSize += rec.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.write("PK\x05\x06", 0, "latin1");
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);
  outputParts.push(eocd);

  await writeFile(outputPath, Buffer.concat(outputParts));
}

async function collectStagedEntries(
  stageRoot: string,
  topNames: string[],
): Promise<Map<string, { fullPath: string; isDir: boolean }>> {
  const expected = new Map<string, { fullPath: string; isDir: boolean }>();

  async function walk(dir: string) {
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(dir, item.name);
      const relPosix = path.relative(stageRoot, fullPath).split(path.sep).join("/");
      if (item.isDirectory()) {
        expected.set(`${relPosix}/`, { fullPath, isDir: true });
        await walk(fullPath);
      } else {
        expected.set(relPosix, { fullPath, isDir: false });
      }
    }
  }

  for (const name of topNames) {
    const fullPath = path.join(stageRoot, name);
    const info = await stat(fullPath);
    if (info.isDirectory()) {
      expected.set(`${name}/`, { fullPath, isDir: true });
      await walk(fullPath);
    } else {
      expected.set(name, { fullPath, isDir: false });
    }
  }
  return expected;
}

async function verifyWindowsZip(
  packagePath: string,
  stageRoot: string,
  topNames: string[],
): Promise<{ files: number; entries: number; stored: number; deflated: number }> {
  const expected = await collectStagedEntries(stageRoot, topNames);
  const expectedNames = Array.from(expected.keys()).sort(compareWindowsOrder);

  const raw = await readFile(packagePath);
  const { entries } = parseZipArchive(raw);
  const actualNames = entries.map((e) => e.filename);

  if (
    actualNames.length !== expectedNames.length ||
    actualNames.some((name, idx) => name !== expectedNames[idx])
  ) {
    throw new Error("Exported directory or file list differs from the source.");
  }

  let stored = 0;
  let deflated = 0;
  let dirCount = 0;

  for (const info of entries) {
    if (info.method === 0) stored += 1;
    else if (info.method === 8) deflated += 1;
    else throw new Error(`Unexpected ZIP metadata for ${info.filename}.`);

    const expectedVersion = info.isDir || info.method === 8 ? 20 : 10;
    const expectedAttr = info.isDir ? 0x10 : 0x20;
    const off = info.headerOffset;
    const localSig = raw.readUInt32LE(off);
    const localVersion = raw.readUInt16LE(off + 4);
    const localFlags = raw.readUInt16LE(off + 6);
    const localMethod = raw.readUInt16LE(off + 8);

    if (
      info.createVersion !== 63 ||
      info.createSystem !== 0 ||
      info.externalAttr !== expectedAttr ||
      info.extractVersion !== expectedVersion ||
      localSig !== 0x04034b50 ||
      localVersion !== expectedVersion ||
      localFlags !== info.flagBits ||
      localMethod !== info.method
    ) {
      throw new Error(`Unexpected ZIP metadata for ${info.filename}.`);
    }

    if (info.isDir) {
      dirCount += 1;
      continue;
    }

    const expectedEntry = expected.get(info.filename)!;
    const actualBytes = readZipEntryData(raw, info);
    const expectedBytes = await readFile(expectedEntry.fullPath);
    if (!actualBytes.equals(expectedBytes)) {
      throw new Error(`File changed during export: ${info.filename}`);
    }
  }

  return {
    files: expected.size - dirCount,
    entries: expected.size,
    stored,
    deflated,
  };
}

export interface ConvertSelfTestInput {
  sourceBuffer?: Buffer;
  sourceFileName?: string;
  localZipPath?: string;
  packageKind?: SelfTestPackageKindInput;
  projectName?: string;
  uuidMode?: SelfTestUuidMode;
  projectId?: string;
  randomizeBp?: boolean;
  randomizeRp?: boolean;
  localOutputDir?: string;
}

export async function runSelfTestPackage(input: ConvertSelfTestInput): Promise<SelfTestBuildResult> {
  await cleanupStaleBuilds();
  const sevenZip = await resolveSevenZipBinary();
  if (!sevenZip.available) {
    throw new Error("7-Zip is unavailable. Please bundle 7zz (macOS) or 7za.exe (Windows) in .runtime/7zip/.");
  }

  let zipBuffer: Buffer;
  let sourceFileName: string;

  if (input.sourceBuffer && input.sourceBuffer.length > 0) {
    zipBuffer = input.sourceBuffer;
    sourceFileName = input.sourceFileName || "package.zip";
  } else if (input.localZipPath?.trim()) {
    const resolved = path.resolve(expandUserPath(input.localZipPath));
    const info = await stat(resolved).catch(() => null);
    if (!info || !info.isFile()) {
      throw new Error(`找不到本地压缩包文件：${resolved}`);
    }
    if (!ALLOWED_ARCHIVE_EXTS.has(path.extname(resolved).toLowerCase())) {
      throw new Error("请选择 .zip / .mcworld / .mcaddon / .mcpack 资源压缩包。");
    }
    zipBuffer = await readFile(resolved);
    sourceFileName = path.basename(resolved);
  } else {
    throw new Error("请先上传或选择一个地图 / 模组 / 材质压缩包。");
  }

  const { entries } = parseZipArchive(zipBuffer);
  const layout = detectArchiveLayout(zipBuffer, entries, input.packageKind ?? "auto");
  const { packageKind, hasStudioMeta, wrapInProjectIdDir, root, relEntries } = layout;

  const studioEntry = relEntries.get("studio.json");
  const workEntry = relEntries.get("work.mcscfg");
  const studioParsed =
    studioEntry && !studioEntry.entry.isDir
      ? parseJsonLenientBuffer(readZipEntryData(zipBuffer, studioEntry.entry))
      : null;
  const workParsed =
    workEntry && !workEntry.entry.isDir
      ? parseJsonLenientBuffer(readZipEntryData(zipBuffer, workEntry.entry))
      : null;
  const studioObj = (studioParsed?.obj ?? {}) as Record<string, unknown>;
  const workObj = (workParsed?.obj ?? {}) as Record<string, unknown>;

  const matchingId =
    root.length === 1 &&
    HEX32_RE.test(root[0]) &&
    (!studioParsed || root[0] === studioObj.Id) &&
    (!workParsed || root[0] === workObj.UID)
      ? root[0]
      : null;

  let originalProjectId: string | null = matchingId;
  if (!originalProjectId) {
    for (const candidate of [studioObj.Id, workObj.UID]) {
      if (typeof candidate === "string" && HEX32_RE.test(candidate)) {
        originalProjectId = candidate;
        break;
      }
    }
  }

  const uuidMode: SelfTestUuidMode = input.uuidMode ?? "random";
  let projectId: string;
  if (uuidMode === "custom") {
    const normalized = normalizeUuid32(input.projectId || "");
    if (!HEX32_RE.test(normalized)) {
      throw new Error("The project ID must be 32 hexadecimal characters (or a standard UUID).");
    }
    projectId = normalized;
  } else if (uuidMode === "random") {
    const provided = normalizeUuid32(input.projectId || "");
    if (provided && HEX32_RE.test(provided)) {
      projectId = provided;
    } else {
      projectId = createStudioUuid();
      while (projectId === originalProjectId) projectId = createStudioUuid();
    }
  } else {
    projectId = matchingId || originalProjectId || createStudioUuid();
  }

  const prefix = getSelfTestPrefix(packageKind);
  const defaultStem = sourceFileName
    .replace(/\.(zip|mcworld|mcaddon|mcpack)$/i, "")
    .replace(/^Cpp_(Map|Mod|Texture)_/i, "");
  const fallbackStem = packageKind === "map" ? "Map" : packageKind === "mod" ? "Mod" : "Texture";
  const projectName = (input.projectName?.trim() || defaultStem || fallbackStem).trim();
  validateWindowsPart(projectName);
  const outputName = `${prefix}${projectName}.zip`;
  if (Buffer.byteLength(outputName, "utf8") > 255) {
    throw new Error("工程名过长，请缩短工程名后重试。");
  }

  let resolvedLocalOutDir = "";
  if (input.localOutputDir?.trim()) {
    resolvedLocalOutDir = path.resolve(expandUserPath(input.localOutputDir));
    const dirStat = await stat(resolvedLocalOutDir).catch(() => null);
    if (!dirStat || !dirStat.isDirectory()) {
      throw new Error(`本地输出目录不存在或不是文件夹：${resolvedLocalOutDir}`);
    }
  }

  const now = new Date();
  const updateTime = formatShanghaiIso(now);

  const updates = new Map<string, Buffer>();
  if (studioParsed) {
    updates.set(
      "studio.json",
      updateProjectJson({ source: studioParsed.source, hasBom: studioParsed.hasBom, obj: studioObj }, { Id: projectId }),
    );
  } else if (packageKind === "map") {
    updates.set("studio.json", encodeWithBom(`${JSON.stringify({ Id: projectId }, null, 2)}\n`, false));
  }

  if (workParsed) {
    updates.set(
      "work.mcscfg",
      updateProjectJson(
        { source: workParsed.source, hasBom: workParsed.hasBom, obj: workObj },
        { UID: projectId, Name: projectName, UpdateTime: updateTime },
      ),
    );
  } else if (packageKind === "map") {
    updates.set(
      "work.mcscfg",
      encodeWithBom(
        `${JSON.stringify({ UID: projectId, Name: projectName, UpdateTime: updateTime }, null, 2)}\n`,
        false,
      ),
    );
  }

  const packResult = randomizePackUuids(
    zipBuffer,
    relEntries,
    Boolean(input.randomizeBp),
    Boolean(input.randomizeRp),
  );
  for (const [k, v] of packResult.updates.entries()) {
    updates.set(k, v);
  }

  const buildId = randomUUID();
  const workDir = path.join(WORK_ROOT, buildId);
  const stageRoot = path.join(workDir, "stage");
  const targetStageBase = wrapInProjectIdDir ? path.join(stageRoot, projectId) : stageRoot;
  const intermediateZip = path.join(workDir, "7zip.zip");
  const verifiedZip = path.join(workDir, outputName);

  try {
    await mkdir(targetStageBase, { recursive: true });

    for (const [relKey, { parts, entry }] of relEntries.entries()) {
      const targetPath = path.join(targetStageBase, ...parts);
      if (entry.isDir) {
        await mkdir(targetPath, { recursive: true });
        continue;
      }
      await mkdir(path.dirname(targetPath), { recursive: true });
      const override = updates.get(relKey);
      if (override) {
        await writeFile(targetPath, override);
      } else {
        const content = readZipEntryData(zipBuffer, entry);
        await writeFile(targetPath, content);
        const mtime = dosDateTimeToShanghaiDate(entry.dosDate, entry.dosTime);
        await utimes(targetPath, mtime, mtime).catch(() => {});
      }
    }

    // Write any synthesized studio.json / work.mcscfg for raw maps
    for (const [relKey, buf] of updates.entries()) {
      if (!relEntries.has(relKey)) {
        await writeFile(path.join(targetStageBase, relKey), buf);
      }
    }

    const topNames = wrapInProjectIdDir ? [projectId] : (await readdir(stageRoot)).sort();
    if (!topNames.length) {
      throw new Error("打包目录为空，请检查源压缩包。");
    }

    const runEnv: NodeJS.ProcessEnv = { ...process.env };
    if (process.platform !== "win32") {
      runEnv.TZ = "Asia/Shanghai";
    }

    const sevenRes = await runProcess(
      sevenZip.path,
      ["a", "-tzip", "-mx=3", "-mmt=2", "-mtc=on", "-mcu=on", intermediateZip, ...topNames],
      {
        cwd: stageRoot,
        env: runEnv,
        timeoutMs: 10 * 60 * 1000,
      },
    );
    if (sevenRes.code !== 0) {
      throw new Error(`7-Zip failed:\n${sevenRes.stdout}${sevenRes.stderr}`);
    }

    await rewriteAsWindowsZip(intermediateZip, verifiedZip, now);
    const counts = await verifyWindowsZip(verifiedZip, stageRoot, topNames);
    const finalStat = await stat(verifiedZip);

    await rm(stageRoot, { recursive: true, force: true }).catch(() => {});
    await rm(intermediateZip, { force: true }).catch(() => {});

    let localOutputPath: string | undefined;
    if (resolvedLocalOutDir) {
      let destPath = path.join(resolvedLocalOutDir, outputName);
      let suffix = 2;
      while (existsSync(destPath) && suffix < 100) {
        destPath = path.join(resolvedLocalOutDir, `${prefix}${projectName}_${suffix}.zip`);
        suffix += 1;
      }
      await cp(verifiedZip, destPath);
      localOutputPath = destPath;
    }

    const osInfo = getOsRuntimeInfo();
    const result: SelfTestBuildResult = {
      buildId,
      packageKind,
      hasStudioMeta: hasStudioMeta || packageKind === "map",
      outputName,
      size: finalStat.size,
      files: counts.files,
      entries: counts.entries,
      stored: counts.stored,
      deflated: counts.deflated,
      projectId,
      originalProjectId,
      projectName,
      bpUuidsUpdated: packResult.bpCount,
      rpUuidsUpdated: packResult.rpCount,
      packUuidsUpdated: packResult.bpCount + packResult.rpCount,
      updateTime,
      downloadUrl: `/api/selftest/download/${encodeURIComponent(buildId)}`,
      localOutputPath,
      canReveal: osInfo.canPickNative,
      fileManagerLabel: osInfo.fileManagerLabel,
      createdAt: Date.now(),
    };

    getStore().builds.set(buildId, {
      result,
      workDir,
      outputPath: verifiedZip,
      createdAt: Date.now(),
    });

    return result;
  } catch (error) {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    const rawDetail = error instanceof Error ? error.message : String(error);
    const wrapped = new Error(friendlySelfTestError(rawDetail)) as Error & { detail?: string };
    wrapped.detail = rawDetail;
    throw wrapped;
  }
}

export function getSelfTestDownloadInfo(
  buildId: string,
): { outputPath: string; outputName: string; packageKind: SelfTestPackageKind; size: number } | null {
  if (!UUID_RE.test(buildId)) return null;
  const record = getStore().builds.get(buildId);
  if (!record || !existsSync(record.outputPath)) return null;
  return {
    outputPath: record.outputPath,
    outputName: record.result.outputName,
    packageKind: record.result.packageKind,
    size: record.result.size,
  };
}

export async function revealSelfTestBuild(buildId: string) {
  if (!UUID_RE.test(buildId)) {
    return { ok: false, error: "无效的打包记录 ID" };
  }
  const record = getStore().builds.get(buildId);
  if (!record) {
    return { ok: false, error: "打包记录不存在或已过期" };
  }
  const target = record.result.localOutputPath || record.outputPath;
  return revealPathCrossPlatform(target);
}
