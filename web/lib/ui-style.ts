export type UiStyleId = "apple" | "windows" | "win7" | "material" | "brutalist" | "terminal" | "mc";
export type ApplePaletteId = "default" | "linear" | "warm" | "minecraft" | "nord";

export const UI_STYLE_KEY = "luoyue-ui-style";
export const APPLE_PALETTE_KEY = "luoyue-apple-palette";
export const DEFAULT_UI_STYLE: UiStyleId = "apple";
export const DEFAULT_APPLE_PALETTE: ApplePaletteId = "default";

export type UiStyleOption = {
  id: UiStyleId;
  name: string;
  tagline: string;
};

export type ApplePaletteOption = {
  id: ApplePaletteId;
  name: string;
  swatch: string;
  canvas: string;
};

export const UI_STYLE_OPTIONS: readonly UiStyleOption[] = [
  {
    id: "apple",
    name: "macOS 苹果",
    tagline: "悬浮磨砂 · 20px 圆角 · 胶囊控件",
  },
  {
    id: "windows",
    name: "Windows 11",
    tagline: "贴边 Mica · 左侧竖条 · 矩形控件",
  },
  {
    id: "win7",
    name: "Windows 7 Aero",
    tagline: "经典毛玻璃 · 水晶双层高光边框",
  },
  {
    id: "material",
    name: "Material You",
    tagline: "无边框色调层级 · 24px 大圆角",
  },
  {
    id: "brutalist",
    name: "新粗野主义",
    tagline: "2px 粗黑描边 · 硬偏移阴影",
  },
  {
    id: "terminal",
    name: "专业金融终端",
    tagline: "高密度网格 · 等宽字体 · 零阴影",
  },
  {
    id: "mc",
    name: "Minecraft 方块",
    tagline: "经典 OreUI 立体斜角 · Unifont 像素字 · 绿宝石高亮",
  },
] as const;

export const APPLE_PALETTE_OPTIONS: readonly ApplePaletteOption[] = [
  { id: "default", name: "经典蓝", swatch: "#007aff", canvas: "#f5f5f7" },
  { id: "linear", name: "精工黑白", swatch: "#18181b", canvas: "#fafafa" },
  { id: "warm", name: "暖纸书卷", swatch: "#c85a32", canvas: "#f5f1e8" },
  { id: "minecraft", name: "方块绿宝石", swatch: "#1b9e4b", canvas: "#edf2ec" },
  { id: "nord", name: "北欧极光", swatch: "#4c78a8", canvas: "#eceff4" },
] as const;

const VALID_UI_STYLES = new Set<string>(UI_STYLE_OPTIONS.map((item) => item.id));
const VALID_APPLE_PALETTES = new Set<string>(APPLE_PALETTE_OPTIONS.map((item) => item.id));
const LEGACY_PALETTE_IDS = new Set<string>(["linear", "warm", "minecraft", "nord"]);

export function resolveUiStyle(value: unknown): UiStyleId {
  return typeof value === "string" && VALID_UI_STYLES.has(value)
    ? (value as UiStyleId)
    : DEFAULT_UI_STYLE;
}

export function resolveApplePalette(value: unknown): ApplePaletteId {
  return typeof value === "string" && VALID_APPLE_PALETTES.has(value)
    ? (value as ApplePaletteId)
    : DEFAULT_APPLE_PALETTE;
}

export function applyUiAppearance(style: UiStyleId, applePalette: ApplePaletteId = DEFAULT_APPLE_PALETTE) {
  if (typeof document === "undefined") return;
  const dataset = document.documentElement.dataset;
  if (style === DEFAULT_UI_STYLE) {
    delete dataset.uiStyle;
    if (applePalette === DEFAULT_APPLE_PALETTE) {
      delete dataset.applePalette;
    } else {
      dataset.applePalette = applePalette;
    }
  } else {
    dataset.uiStyle = style;
    delete dataset.applePalette;
  }
}

export function readUiAppearance(storage?: Pick<Storage, "getItem"> | null): {
  style: UiStyleId;
  applePalette: ApplePaletteId;
} {
  try {
    const rawStyle = storage?.getItem(UI_STYLE_KEY);
    const rawPalette = storage?.getItem(APPLE_PALETTE_KEY);
    if (rawStyle && LEGACY_PALETTE_IDS.has(rawStyle)) {
      return { style: "apple", applePalette: resolveApplePalette(rawStyle) };
    }
    return {
      style: resolveUiStyle(rawStyle),
      applePalette: resolveApplePalette(rawPalette),
    };
  } catch {
    return { style: DEFAULT_UI_STYLE, applePalette: DEFAULT_APPLE_PALETTE };
  }
}

export const UI_STYLE_INIT_SCRIPT = `(() => {
  let rawStyle, rawPalette;
  try {
    rawStyle = localStorage.getItem("${UI_STYLE_KEY}");
    rawPalette = localStorage.getItem("${APPLE_PALETTE_KEY}");
  } catch {}
  const validStyles = ${JSON.stringify(UI_STYLE_OPTIONS.map((item) => item.id))};
  const validPalettes = ${JSON.stringify(APPLE_PALETTE_OPTIONS.map((item) => item.id))};
  const legacyPalettes = ["linear", "warm", "minecraft", "nord"];
  const ds = document.documentElement.dataset;
  if (rawStyle && legacyPalettes.includes(rawStyle)) {
    ds.applePalette = rawStyle;
    return;
  }
  const style = rawStyle && validStyles.includes(rawStyle) ? rawStyle : "${DEFAULT_UI_STYLE}";
  if (style !== "${DEFAULT_UI_STYLE}") {
    ds.uiStyle = style;
  } else if (rawPalette && rawPalette !== "${DEFAULT_APPLE_PALETTE}" && validPalettes.includes(rawPalette)) {
    ds.applePalette = rawPalette;
  }
})();`;
