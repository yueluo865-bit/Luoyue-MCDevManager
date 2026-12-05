export type SnowfallDensity = "light" | "medium" | "heavy";

export interface ChristmasDecorSettings {
  enabled: boolean;
  snowfall: boolean;
  density: SnowfallDensity;
  garland: boolean;
  snowPile: boolean;
  tree: boolean;
  santa: boolean;
  music: boolean;
}

export const CHRISTMAS_DECOR_KEY = "luoyue_christmas_decor_v1";
export const CHRISTMAS_CHANGE_EVENT = "luoyue:christmas-decor-change";
export const CHRISTMAS_SUMMON_SANTA_EVENT = "luoyue:christmas-summon-santa";

export const DEFAULT_CHRISTMAS_DECOR: ChristmasDecorSettings = {
  enabled: false,
  snowfall: true,
  density: "medium",
  garland: true,
  snowPile: true,
  tree: true,
  santa: true,
  music: false,
};

export const SNOWFALL_DENSITY_OPTIONS: Array<{
  id: SnowfallDensity;
  label: string;
  flakeCount: number;
}> = [
  { id: "light", label: "微雪", flakeCount: 52 },
  { id: "medium", label: "中雪", flakeCount: 105 },
  { id: "heavy", label: "大雪", flakeCount: 175 },
];

export function parseChristmasDecor(raw: string | null | undefined): ChristmasDecorSettings {
  if (!raw) return { ...DEFAULT_CHRISTMAS_DECOR };
  try {
    const obj = JSON.parse(raw) as Partial<ChristmasDecorSettings> | null;
    if (!obj || typeof obj !== "object") return { ...DEFAULT_CHRISTMAS_DECOR };
    const density: SnowfallDensity =
      obj.density === "light" || obj.density === "medium" || obj.density === "heavy"
        ? obj.density
        : DEFAULT_CHRISTMAS_DECOR.density;
    return {
      enabled: Boolean(obj.enabled),
      snowfall: typeof obj.snowfall === "boolean" ? obj.snowfall : DEFAULT_CHRISTMAS_DECOR.snowfall,
      density,
      garland: typeof obj.garland === "boolean" ? obj.garland : DEFAULT_CHRISTMAS_DECOR.garland,
      snowPile: typeof obj.snowPile === "boolean" ? obj.snowPile : DEFAULT_CHRISTMAS_DECOR.snowPile,
      tree: typeof obj.tree === "boolean" ? obj.tree : DEFAULT_CHRISTMAS_DECOR.tree,
      santa: typeof obj.santa === "boolean" ? obj.santa : DEFAULT_CHRISTMAS_DECOR.santa,
      music: typeof obj.music === "boolean" ? obj.music : DEFAULT_CHRISTMAS_DECOR.music,
    };
  } catch {
    return { ...DEFAULT_CHRISTMAS_DECOR };
  }
}

export function readChristmasDecor(
  storage?: Pick<Storage, "getItem"> | null,
): ChristmasDecorSettings {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    return parseChristmasDecor(store?.getItem(CHRISTMAS_DECOR_KEY));
  } catch {
    return { ...DEFAULT_CHRISTMAS_DECOR };
  }
}

export function saveChristmasDecor(
  next: ChristmasDecorSettings,
  storage?: Pick<Storage, "setItem"> | null,
): ChristmasDecorSettings {
  const normalized = parseChristmasDecor(JSON.stringify(next));
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    store?.setItem(CHRISTMAS_DECOR_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage errors in privacy mode
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CHRISTMAS_CHANGE_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function summonChristmasSanta(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CHRISTMAS_SUMMON_SANTA_EVENT));
  }
}
