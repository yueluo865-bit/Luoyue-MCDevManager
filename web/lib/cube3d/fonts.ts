import { Font, FontLoader } from "three/examples/jsm/loaders/FontLoader.js";
import { convertTTFtoFaceTypeJson } from "./ttfConverter";

export interface BuiltinFontEntry {
  id: string;
  label: string;
  url: string;
  note: string;
  textureYOffset?: number;
}

export const BUILTIN_FONTS: BuiltinFontEntry[] = [
  {
    id: "汉仪力量黑(简)",
    label: "汉仪力量黑（中文标题）",
    url: "/cube3d/font/HYLiLiangHeiJ_Regular.json",
    note: "粗体中文",
    textureYOffset: 0,
  },
  {
    id: "锐字太空历险像素简",
    label: "锐字太空历险像素",
    url: "/cube3d/font/REEJI-TaikoMagicGB-Flash_Regular.json",
    note: "像素中文",
    textureYOffset: 0,
  },
  {
    id: "Minecraft Ten",
    label: "Minecraft Ten",
    url: "/cube3d/font/Minecraft_Ten_Regular.json",
    note: "英文/数字经典",
  },
  {
    id: "Fusion Pixel 10px",
    label: "Fusion Pixel 10px",
    url: "/cube3d/font/Fusion_Pixel_10px_Proportional_zh_hans_Regular.json",
    note: "像素中英",
    textureYOffset: 0,
  },
  {
    id: "Fusion Pixel 8px",
    label: "Fusion Pixel 8px",
    url: "/cube3d/font/Fusion_Pixel_8px_Proportional_zh_hans_Regular.json",
    note: "小号像素",
    textureYOffset: 0,
  },
  {
    id: "得意黑",
    label: "得意黑 (Smiley Sans)",
    url: "/cube3d/font/Smiley_Sans_Oblique_Regular.json",
    note: "斜体现代",
  },
  {
    id: "Unifont ASCII",
    label: "Unifont ASCII",
    url: "/cube3d/font/Unifont_ASCII_Regular.json",
    note: "等宽像素",
  },
];

const fontCache = new Map<string, Font>();
const customFonts = new Map<string, Font>();
const inflightLoads = new Map<string, Promise<Font>>();
const loader = new FontLoader();

export function getBuiltinFontMeta(fontId: string): BuiltinFontEntry | undefined {
  return BUILTIN_FONTS.find((f) => f.id === fontId);
}

export async function loadCubeFont(fontId: string): Promise<Font> {
  const custom = customFonts.get(fontId);
  if (custom) return custom;

  const cached = fontCache.get(fontId);
  if (cached) return cached;

  const inflight = inflightLoads.get(fontId);
  if (inflight) return inflight;

  const entry = getBuiltinFontMeta(fontId) ?? BUILTIN_FONTS[0];
  const promise = fetch(entry.url)
    .then(async (res) => {
      if (!res.ok) throw new Error(`加载字体失败：${entry.label} (${res.status})`);
      const json = await res.json();
      const parsed = loader.parse(json);
      fontCache.set(entry.id, parsed);
      return parsed;
    })
    .finally(() => {
      inflightLoads.delete(fontId);
    });

  inflightLoads.set(fontId, promise);
  return promise;
}

export async function registerCustomTtfFont(file: File): Promise<{ id: string; label: string; font: Font }> {
  const buffer = await file.arrayBuffer();
  const converted = await convertTTFtoFaceTypeJson(buffer);
  const parsed = loader.parse(JSON.parse(converted.data));
  const cleanName = converted.fullName?.trim() || file.name.replace(/\.(ttf|otf|woff)$/i, "");
  const id = `custom:${cleanName}`;
  customFonts.set(id, parsed);
  return { id, label: `${cleanName}（本地字体）`, font: parsed };
}
