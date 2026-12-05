export type FestivalThemeId =
  | "christmas"
  | "halloween"
  | "spring_festival"
  | "mid_autumn";

export type FestivalDensity = "light" | "medium" | "heavy";

export interface FestivalDecorSettings {
  enabled: boolean;
  theme: FestivalThemeId;
  particles: boolean;
  density: FestivalDensity;
  topDecor: boolean;
  bottomDecor: boolean;
  cornerDecor: boolean;
  flyby: boolean;
  music: boolean;
}

export interface FestivalThemeMeta {
  id: FestivalThemeId;
  name: string;
  shortName: string;
  tagline: string;
  swatch: string;
  toggleLabels: {
    particles: string;
    topDecor: string;
    bottomDecor: string;
    cornerDecor: string;
    flyby: string;
    music: string;
  };
  densityTitle: string;
  densityLabels: Record<FestivalDensity, string>;
  summonLabel: string;
}

export const FESTIVAL_DECOR_KEY = "luoyue_festival_decor_v1";
export const LEGACY_CHRISTMAS_DECOR_KEY = "luoyue_christmas_decor_v1";
export const FESTIVAL_CHANGE_EVENT = "luoyue:festival-decor-change";
export const FESTIVAL_SUMMON_EVENT = "luoyue:festival-summon";

export const DEFAULT_FESTIVAL_DECOR: FestivalDecorSettings = {
  enabled: false,
  theme: "christmas",
  particles: true,
  density: "medium",
  topDecor: true,
  bottomDecor: true,
  cornerDecor: true,
  flyby: true,
  music: false,
};

export const FESTIVAL_DENSITY_COUNTS: Record<FestivalDensity, number> = {
  light: 48,
  medium: 98,
  heavy: 165,
};

export const FESTIVAL_THEMES: FestivalThemeMeta[] = [
  {
    id: "christmas",
    name: "圣诞节",
    shortName: "圣诞",
    tagline: "飘雪彩灯 · 雪人圣诞树 · 驯鹿雪橇",
    swatch: "#dc2626",
    toggleLabels: {
      particles: "飘雪与微风",
      topDecor: "顶部松枝彩灯",
      bottomDecor: "积雪与小雪人",
      cornerDecor: "角落圣诞树",
      flyby: "驯鹿雪橇空投",
      music: "八音盒旋律",
    },
    densityTitle: "降雪强度",
    densityLabels: { light: "微雪", medium: "中雪", heavy: "大雪" },
    summonLabel: "立即召唤圣诞老人飞过",
  },
  {
    id: "halloween",
    name: "万圣节",
    shortName: "万圣",
    tagline: "幽灵灯串 · 巫师南瓜 · 扫帚女巫",
    swatch: "#f97316",
    toggleLabels: {
      particles: "秋叶与小蝙蝠",
      topDecor: "蛛网幽灵灯串",
      bottomDecor: "紫雾与南瓜灯",
      cornerDecor: "枯树灯笼糖果",
      flyby: "扫帚女巫撒糖",
      music: "诡趣八音盒",
    },
    densityTitle: "漫飞密度",
    densityLabels: { light: "微飘", medium: "适中", heavy: "狂欢" },
    summonLabel: "立即召唤小女巫飞过",
  },
  {
    id: "spring_festival",
    name: "春节",
    shortName: "春节",
    tagline: "宫灯流苏 · 喜庆小瑞狮 · 祥龙烟花",
    swatch: "#e11d48",
    toggleLabels: {
      particles: "梅花瓣与金箔",
      topDecor: "大红宫灯流苏",
      bottomDecor: "祥云与小瑞狮",
      cornerDecor: "红梅盆景红包",
      flyby: "祥龙腾云烟花",
      music: "喜庆五声曲",
    },
    densityTitle: "气氛密度",
    densityLabels: { light: "淡雅", medium: "热闹", heavy: "盛典" },
    summonLabel: "立即放烟花与召唤祥龙",
  },
  {
    id: "mid_autumn",
    name: "中秋节",
    shortName: "中秋",
    tagline: "桂花花灯 · 云海小玉兔 · 皓月天灯",
    swatch: "#d97706",
    toggleLabels: {
      particles: "金桂与萤火",
      topDecor: "国风花灯桂枝",
      bottomDecor: "云海与小玉兔",
      cornerDecor: "满月月饼花灯",
      flyby: "放飞发光天灯",
      music: "雅致古风曲",
    },
    densityTitle: "花萤密度",
    densityLabels: { light: "轻拂", medium: "雅致", heavy: "漫天" },
    summonLabel: "立即放飞祈愿孔明灯",
  },
];

export function getFestivalThemeMeta(theme: FestivalThemeId): FestivalThemeMeta {
  return FESTIVAL_THEMES.find((t) => t.id === theme) ?? FESTIVAL_THEMES[0];
}

export function isFestivalThemeId(value: unknown): value is FestivalThemeId {
  return (
    value === "christmas" ||
    value === "halloween" ||
    value === "spring_festival" ||
    value === "mid_autumn"
  );
}

export function parseFestivalDecor(raw: string | null | undefined): FestivalDecorSettings {
  if (!raw) return { ...DEFAULT_FESTIVAL_DECOR };
  try {
    const obj = JSON.parse(raw) as Record<string, unknown> | null;
    if (!obj || typeof obj !== "object") return { ...DEFAULT_FESTIVAL_DECOR };
    const theme: FestivalThemeId = isFestivalThemeId(obj.theme)
      ? obj.theme
      : DEFAULT_FESTIVAL_DECOR.theme;
    const density: FestivalDensity =
      obj.density === "light" || obj.density === "medium" || obj.density === "heavy"
        ? obj.density
        : DEFAULT_FESTIVAL_DECOR.density;

    // Gracefully accept legacy Christmas-only field names too
    const readBool = (key: string, legacyKey: string, fallback: boolean) => {
      if (typeof obj[key] === "boolean") return obj[key] as boolean;
      if (typeof obj[legacyKey] === "boolean") return obj[legacyKey] as boolean;
      return fallback;
    };

    return {
      enabled: Boolean(obj.enabled),
      theme,
      particles: readBool("particles", "snowfall", DEFAULT_FESTIVAL_DECOR.particles),
      density,
      topDecor: readBool("topDecor", "garland", DEFAULT_FESTIVAL_DECOR.topDecor),
      bottomDecor: readBool("bottomDecor", "snowPile", DEFAULT_FESTIVAL_DECOR.bottomDecor),
      cornerDecor: readBool("cornerDecor", "tree", DEFAULT_FESTIVAL_DECOR.cornerDecor),
      flyby: readBool("flyby", "santa", DEFAULT_FESTIVAL_DECOR.flyby),
      music: typeof obj.music === "boolean" ? obj.music : DEFAULT_FESTIVAL_DECOR.music,
    };
  } catch {
    return { ...DEFAULT_FESTIVAL_DECOR };
  }
}

export function readFestivalDecor(
  storage?: Pick<Storage, "getItem"> | null,
): FestivalDecorSettings {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    const primary = store?.getItem(FESTIVAL_DECOR_KEY);
    if (primary) return parseFestivalDecor(primary);
    const legacy = store?.getItem(LEGACY_CHRISTMAS_DECOR_KEY);
    if (legacy) return parseFestivalDecor(legacy);
    return { ...DEFAULT_FESTIVAL_DECOR };
  } catch {
    return { ...DEFAULT_FESTIVAL_DECOR };
  }
}

export function saveFestivalDecor(
  next: FestivalDecorSettings,
  storage?: Pick<Storage, "setItem"> | null,
): FestivalDecorSettings {
  const normalized = parseFestivalDecor(JSON.stringify(next));
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    store?.setItem(FESTIVAL_DECOR_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage errors in privacy mode
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(FESTIVAL_CHANGE_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function summonFestivalFlyby(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(FESTIVAL_SUMMON_EVENT));
  }
}
