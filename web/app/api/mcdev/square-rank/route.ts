import {
  asRecord,
  extractData,
  getSessionToken,
  json,
  mcDevGet,
  unauthorized,
} from "../_lib";
import {
  getDefaultCategoryForBoard,
  isUsRankBoard,
  isValidSquareRankBoard,
  parseSquareRankItems,
  type SquareRankBoardId,
  type SquareRankEntry,
} from "../../../../lib/mcdev-square-rank";

export const dynamic = "force-dynamic";

const RANK_CACHE_TTL_MS = 5 * 60 * 1000;
const PERM_CACHE_TTL_MS = 10 * 60 * 1000;

const rankCache = new Map<string, { expiresAt: number; items: SquareRankEntry[] }>();
const usRankPermCache = new Map<string, { expiresAt: number; canUsRank: boolean }>();

function hashTokenShort(token: string): string {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

async function resolveCanUsRank(token: string, forceRefresh = false): Promise<boolean> {
  const key = hashTokenShort(token);
  const now = Date.now();
  const cached = usRankPermCache.get(key);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    return cached.canUsRank;
  }

  const devRes = await mcDevGet(token, "developer", {}, { timeoutMs: 10_000 });
  if (!devRes.ok) {
    return cached?.canUsRank ?? false;
  }
  const data = asRecord(extractData(devRes.data));
  const canUsRank = Boolean(data.can_us_rank);
  usRankPermCache.set(key, { expiresAt: now + PERM_CACHE_TTL_MS, canUsRank });
  return canUsRank;
}

function extractRankArray(raw: unknown): unknown[] {
  const data = extractData(raw);
  if (Array.isArray(data)) return data;
  const rec = asRecord(data);
  for (const key of ["data", "items", "item", "list", "rank_list"]) {
    if (Array.isArray(rec[key])) return rec[key] as unknown[];
  }
  return [];
}

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const url = new URL(request.url);
  const rawBoard = (url.searchParams.get("board") || "pe_sell").trim();
  const board: SquareRankBoardId = isValidSquareRankBoard(rawBoard) ? rawBoard : "pe_sell";
  const refresh = url.searchParams.get("refresh") === "1";

  const rawFirstType = Number(url.searchParams.get("firstType"));
  const firstType =
    board === "hot_search"
      ? 0
      : Number.isInteger(rawFirstType) && rawFirstType > 0
        ? rawFirstType
        : getDefaultCategoryForBoard(board);

  const canUsRank = await resolveCanUsRank(token, refresh);
  if (isUsRankBoard(board) && !canUsRank) {
    return json({
      ok: true,
      board,
      firstType,
      canUsRank: false,
      restricted: true,
      items: [],
    });
  }

  const cacheKey = `${hashTokenShort(token)}|${board}|${firstType}`;
  const now = Date.now();
  const cached = rankCache.get(cacheKey);
  if (!refresh && cached && cached.expiresAt > now) {
    return json({
      ok: true,
      board,
      firstType,
      canUsRank,
      restricted: false,
      items: cached.items,
      cached: true,
    });
  }

  const upstreamPath = isUsRankBoard(board) ? "square/us_rank_list/" : "square/rank_list/";
  const res = await mcDevGet(token, upstreamPath, {
    type: board,
    start: 0,
    span: 50,
    first_type: firstType,
  });

  if (!res.ok) {
    return json(
      {
        ok: false,
        board,
        firstType,
        canUsRank,
        error: res.error || "获取广场作品榜单失败",
      },
      { status: res.status === 401 ? 401 : 502 },
    );
  }

  const items = parseSquareRankItems(board, extractRankArray(res.data));
  rankCache.set(cacheKey, { expiresAt: now + RANK_CACHE_TTL_MS, items });

  return json({
    ok: true,
    board,
    firstType,
    canUsRank,
    restricted: false,
    items,
    cached: false,
  });
}
