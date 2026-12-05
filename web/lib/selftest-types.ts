export type SelfTestUuidMode = "random" | "keep" | "custom";
export type SelfTestPackageKind = "map" | "mod" | "texture";
export type SelfTestPackageKindInput = "auto" | SelfTestPackageKind;

export const SELF_TEST_KIND_META: Record<
  SelfTestPackageKind,
  { label: string; prefix: string; defaultPriType: number; description: string }
> = {
  map: {
    label: "地图存档",
    prefix: "Cpp_Map_",
    defaultPriType: 1,
    description: "含 level.dat / db/ 的地图存档或 Studio 地图工程",
  },
  mod: {
    label: "模组 / 组件",
    prefix: "Cpp_Mod_",
    defaultPriType: 2,
    description: "含行为包（BP / 脚本 / Add-on）的模组组件包",
  },
  texture: {
    label: "材质 / 光影",
    prefix: "Cpp_Texture_",
    defaultPriType: 3,
    description: "含资源包（RP / 贴图 / 光影）的材质资源包",
  },
};

export function getSelfTestPrefix(kind: SelfTestPackageKind): string {
  return SELF_TEST_KIND_META[kind]?.prefix || "Cpp_Map_";
}

export interface SelfTestEngineStatus {
  available: boolean;
  sevenZipPath: string;
  sevenZipVersion: string;
  sevenZipSource: string;
  platform: string;
  osLabel: string;
  fileManagerLabel: string;
  canPickNative: boolean;
  error?: string;
}

export interface SelfTestBuildResult {
  buildId: string;
  packageKind: SelfTestPackageKind;
  hasStudioMeta: boolean;
  outputName: string;
  size: number;
  files: number;
  entries: number;
  stored: number;
  deflated: number;
  projectId: string;
  originalProjectId?: string | null;
  projectName: string;
  bpUuidsUpdated: number;
  rpUuidsUpdated: number;
  packUuidsUpdated: number;
  updateTime: string;
  downloadUrl: string;
  localOutputPath?: string;
  canReveal: boolean;
  fileManagerLabel: string;
  createdAt: number;
}

export interface SelfTestZipInspection {
  invalidZip?: boolean;
  partial?: boolean;
  validLayout?: boolean;
  detectedKind?: SelfTestPackageKind;
  hasStudioMeta?: boolean;
  missing?: string[];
  fileCount?: number;
  behaviorPackCount?: number;
  resourcePackCount?: number;
  originalProjectId?: string | null;
  idsAligned?: boolean;
  workName?: string | null;
}

export const HEX32_RE = /^[0-9a-f]{32}$/;
export const WINDOWS_FORBIDDEN_RE = /[<>:"\\|?*\x00-\x1f]/;

export function createUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID().toLowerCase();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createStudioUuid(): string {
  return createUuidV4().replace(/-/g, "");
}

export function normalizeUuid32(raw: string): string {
  return String(raw || "")
    .trim()
    .replace(/-/g, "")
    .toLowerCase();
}

export function isValidStudioUuid(raw: string): boolean {
  return HEX32_RE.test(normalizeUuid32(raw));
}

export function validateWindowsPart(part: string): void {
  if (!part || part.endsWith(".") || part.endsWith(" ") || WINDOWS_FORBIDDEN_RE.test(part)) {
    throw new Error(`Invalid Windows filename: ${JSON.stringify(part)}`);
  }
}

export function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      i += 2;
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
      i -= 1;
    } else if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i + 1 < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export function formatSelfTestSize(bytes?: number): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatShanghaiIso(date = new Date()): string {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  const yyyy = shifted.getUTCFullYear();
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  const hh = String(shifted.getUTCHours()).padStart(2, "0");
  const mi = String(shifted.getUTCMinutes()).padStart(2, "0");
  const ss = String(shifted.getUTCSeconds()).padStart(2, "0");
  const us = String(shifted.getUTCMilliseconds() * 1000).padStart(6, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}.${us}+08:00`;
}

export function friendlySelfTestError(detail: string): string {
  const table: Array<[string, string]> = [
    ["Expected one map containing level.dat.", "找不到地图存档的 level.dat，请检查压缩包结构或切换打包类型。"],
    ["Could not detect a valid map, mod, or texture pack", "未检测到有效的地图（level.dat）、模组行为包或材质资源包（manifest.json / textures），请检查压缩包内容。"],
    ["Put the map directly in the ZIP", "工程内容应位于压缩包根目录，或只套一层顶层目录。"],
    ["File is not a zip file", "无法读取该压缩包，请确认文件为完整的 .zip / .mcworld / .mcaddon / .mcpack。"],
    ["Map is missing", "地图缺少必要文件（level.dat / db/），请选择完整的存档包。"],
    ["Duplicate ZIP path", "压缩包中存在重复文件路径，请先清理后再试。"],
    ["Unexpected symbolic link", "压缩包中包含符号链接，Windows 自测包不支持此类文件。"],
    ["The project ID must be 32", "工程 UUID 需为 32 位十六进制字符或标准 36 位 UUID。"],
    ["7-Zip failed", "7-Zip 压缩执行失败，请检查磁盘剩余空间后重试。"],
    ["7-Zip is unavailable", "找不到 7-Zip（7zz / 7za.exe），请确认 .runtime/7zip/ 完整。"],
  ];
  for (const [prefix, message] of table) {
    if (detail.includes(prefix)) return message;
  }
  return detail || "无法打包该资源，请检查压缩包结构后重试。";
}
