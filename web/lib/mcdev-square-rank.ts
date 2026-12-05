export type SquareRankBoardId =
  | "pe_hot"
  | "hot_search"
  | "pe_sell"
  | "pe_download"
  | "pc_download"
  | "pc_like";

export interface SquareRankBoardDef {
  id: SquareRankBoardId;
  title: string;
  metricLabel: string;
  requiresUsRank: boolean;
  hasCategories: boolean;
  platform: "pe" | "pc" | "search";
}

export interface SquareRankCategoryOption {
  id: number;
  label: string;
}

export interface SquareRankEntry {
  rank: number;
  title: string;
  itemId: string;
  iconUrl: string;
  change: "up" | "down" | "same" | "none";
  changeDelta: number;
  hotScore: string;
}

export const SQUARE_RANK_BOARDS: SquareRankBoardDef[] = [
  {
    id: "pe_hot",
    title: "手游热门飙升",
    metricLabel: "飙升榜",
    requiresUsRank: true,
    hasCategories: true,
    platform: "pe",
  },
  {
    id: "hot_search",
    title: "热搜榜",
    metricLabel: "搜索指数",
    requiresUsRank: true,
    hasCategories: false,
    platform: "search",
  },
  {
    id: "pe_sell",
    title: "手游畅销榜",
    metricLabel: "周钻石收入",
    requiresUsRank: false,
    hasCategories: true,
    platform: "pe",
  },
  {
    id: "pe_download",
    title: "手游免费榜",
    metricLabel: "七天下载",
    requiresUsRank: false,
    hasCategories: true,
    platform: "pe",
  },
  {
    id: "pc_download",
    title: "端游下载榜",
    metricLabel: "七天下载",
    requiresUsRank: false,
    hasCategories: true,
    platform: "pc",
  },
  {
    id: "pc_like",
    title: "端游点赞榜",
    metricLabel: "七天点赞",
    requiresUsRank: false,
    hasCategories: true,
    platform: "pc",
  },
];

export const PE_SQUARE_RANK_CATEGORIES: SquareRankCategoryOption[] = [
  { id: 2, label: "模组" },
  { id: 1, label: "地图" },
  { id: 3, label: "材质光影" },
  { id: 6, label: "联机大厅" },
];

export const PC_SQUARE_RANK_CATEGORIES: SquareRankCategoryOption[] = [
  { id: 3, label: "模组" },
  { id: 5, label: "地图" },
  { id: 4, label: "材质光影" },
  { id: 11, label: "联机大厅" },
];

export function isValidSquareRankBoard(value: string): value is SquareRankBoardId {
  return SQUARE_RANK_BOARDS.some((b) => b.id === value);
}

export function isUsRankBoard(board: SquareRankBoardId): boolean {
  return board === "pe_hot" || board === "hot_search";
}

export function getSquareRankCategories(board: SquareRankBoardId): SquareRankCategoryOption[] {
  if (board === "hot_search") return [];
  if (board.startsWith("pe")) return PE_SQUARE_RANK_CATEGORIES;
  return PC_SQUARE_RANK_CATEGORIES;
}

export function getDefaultCategoryForBoard(board: SquareRankBoardId): number {
  const cats = getSquareRankCategories(board);
  return cats[0]?.id ?? 0;
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(rec: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
  }
  return "";
}

function num(rec: Record<string, unknown>, keys: string[]): number {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim() && Number.isFinite(Number(val))) {
      return Number(val);
    }
  }
  return 0;
}

/**
 * Normalizes NetEase `square/rank_list/` and `square/us_rank_list/` entries
 * mirroring mcdev.webapp.163.com `RankTable` (`listDataGet`).
 */
export function parseSquareRankItems(
  board: SquareRankBoardId,
  rawList: unknown[],
): SquareRankEntry[] {
  return rawList
    .map((entry, idx): SquareRankEntry | null => {
      const rec = asObj(entry);
      if (board === "pe_hot") {
        const title = str(rec, ["res_name", "item_name", "name"]);
        if (!title) return null;
        const rank = Math.trunc(num(rec, ["score_rank", "rank"])) || idx + 1;
        return {
          rank,
          title,
          itemId: str(rec, ["item_id", "res_id", "iid", "id"]),
          iconUrl: str(rec, ["icon_url", "cover", "cover_url"]),
          change: "none",
          changeDelta: 0,
          hotScore: "",
        };
      }

      if (board === "hot_search") {
        const title = str(rec, ["content", "keyword", "word", "name"]);
        if (!title) return null;
        const rank = Math.trunc(num(rec, ["rank"])) || idx + 1;
        const rawHot = num(rec, ["hot_search_value"]);
        return {
          rank,
          title,
          itemId: "",
          iconUrl: "",
          change: "none",
          changeDelta: 0,
          hotScore: rawHot > 0 ? (100 * rawHot).toFixed(1) : "0",
        };
      }

      const title = str(rec, ["item_name", "res_name", "name"]);
      if (!title) return null;
      const rank = Math.trunc(num(rec, ["rank"])) || idx + 1;
      const rawChange = Math.trunc(num(rec, ["rank_change"]));
      // NetEase convention in 4.square.js: rank_change > 0 => down, rank_change < 0 => up
      const change: SquareRankEntry["change"] =
        rawChange > 0 ? "down" : rawChange < 0 ? "up" : "same";
      return {
        rank,
        title,
        itemId: str(rec, ["item_id", "iid", "id"]),
        iconUrl: str(rec, ["icon_url", "cover", "cover_url"]),
        change,
        changeDelta: Math.abs(rawChange),
        hotScore: "",
      };
    })
    .filter((item): item is SquareRankEntry => Boolean(item));
}
