"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Flame,
  Loader2,
  Minus,
  RefreshCw,
  Trophy,
} from "lucide-react";
import { Panel } from "./dashboard-widgets";
import {
  getDefaultCategoryForBoard,
  getSquareRankCategories,
  SQUARE_RANK_BOARDS,
  type SquareRankBoardId,
  type SquareRankEntry,
} from "../../lib/mcdev-square-rank";

interface SquareRankPanelProps {
  active: boolean;
  ownItemIds?: Set<string>;
  ownItemNames?: Set<string>;
}

const DEFAULT_COLLAPSED_COUNT = 20;

export function SquareRankPanel({
  active,
  ownItemIds,
  ownItemNames,
}: SquareRankPanelProps) {
  const [board, setBoard] = useState<SquareRankBoardId>("pe_sell");
  const [firstType, setFirstType] = useState<number>(() => getDefaultCategoryForBoard("pe_sell"));
  const [canUsRank, setCanUsRank] = useState<boolean>(false);
  const [items, setItems] = useState<SquareRankEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [expanded, setExpanded] = useState<boolean>(false);

  const clientCacheRef = useRef<Map<string, SquareRankEntry[]>>(new Map());
  const hasLoadedRef = useRef<boolean>(false);
  const requestSeqRef = useRef<number>(0);

  const visibleBoards = useMemo(
    () => SQUARE_RANK_BOARDS.filter((b) => !b.requiresUsRank || canUsRank),
    [canUsRank],
  );

  const currentBoardDef = useMemo(
    () => SQUARE_RANK_BOARDS.find((b) => b.id === board) || SQUARE_RANK_BOARDS[2],
    [board],
  );

  const categories = useMemo(() => getSquareRankCategories(board), [board]);

  const fetchBoard = useCallback(
    async (nextBoard: SquareRankBoardId, nextFirstType: number, forceRefresh = false) => {
      const cacheKey = `${nextBoard}:${nextFirstType}`;
      if (!forceRefresh && clientCacheRef.current.has(cacheKey)) {
        setItems(clientCacheRef.current.get(cacheKey) || []);
        setErrorMsg("");
        return;
      }

      const seq = ++requestSeqRef.current;
      setLoading(true);
      setErrorMsg("");
      try {
        const res = await fetch(
          `/api/mcdev/square-rank?board=${encodeURIComponent(
            nextBoard,
          )}&firstType=${nextFirstType}${forceRefresh ? "&refresh=1" : ""}`,
          { credentials: "same-origin" },
        );
        const payload = (await res.json()) as {
          ok?: boolean;
          canUsRank?: boolean;
          items?: SquareRankEntry[];
          error?: string;
        };
        if (seq !== requestSeqRef.current) return;
        if (typeof payload.canUsRank === "boolean") {
          setCanUsRank(payload.canUsRank);
        }
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || "获取广场作品榜单失败");
        }
        const list = Array.isArray(payload.items) ? payload.items : [];
        clientCacheRef.current.set(cacheKey, list);
        setItems(list);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : "获取广场作品榜单失败");
      } finally {
        if (seq === requestSeqRef.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!active || hasLoadedRef.current) return;
    hasLoadedRef.current = true;
    void fetchBoard(board, firstType, false);
  }, [active, board, firstType, fetchBoard]);

  function handleSelectBoard(nextBoard: SquareRankBoardId) {
    if (nextBoard === board) return;
    const nextCats = getSquareRankCategories(nextBoard);
    const currentCatLabel = categories.find((c) => c.id === firstType)?.label;
    const matchedCat = currentCatLabel
      ? nextCats.find((c) => c.label === currentCatLabel)
      : undefined;
    const nextFirstType = matchedCat?.id ?? getDefaultCategoryForBoard(nextBoard);
    setBoard(nextBoard);
    setFirstType(nextFirstType);
    setExpanded(false);
    void fetchBoard(nextBoard, nextFirstType, false);
  }

  function handleSelectCategory(nextFirstType: number) {
    if (nextFirstType === firstType) return;
    setFirstType(nextFirstType);
    setExpanded(false);
    void fetchBoard(board, nextFirstType, false);
  }

  function isOwnWork(entry: SquareRankEntry): boolean {
    if (entry.itemId && ownItemIds?.has(entry.itemId)) return true;
    if (board !== "hot_search" && entry.title && ownItemNames?.has(entry.title.trim())) {
      return true;
    }
    return false;
  }

  const displayedItems = expanded ? items : items.slice(0, DEFAULT_COLLAPSED_COUNT);
  const ownHitCount = useMemo(
    () => (board === "hot_search" ? 0 : items.filter((entry) => isOwnWork(entry)).length),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, board, ownItemIds, ownItemNames],
  );

  return (
    <Panel
      className="analysis-panel square-rank-panel"
      hidden={!active}
      eyebrow="Square Rank"
      title="广场作品榜单"
      titleNote={
        ownHitCount > 0
          ? `${currentBoardDef.title} · 有 ${ownHitCount} 个你的作品上榜`
          : `${currentBoardDef.title} · ${currentBoardDef.metricLabel}`
      }
      action={
        <div className="square-rank-head-actions">
          {items.length > DEFAULT_COLLAPSED_COUNT ? (
            <button
              type="button"
              className="panel-tool"
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? (
                <>
                  <ChevronUp size={14} aria-hidden="true" />
                  收起至 Top {DEFAULT_COLLAPSED_COUNT}
                </>
              ) : (
                <>
                  <ChevronDown size={14} aria-hidden="true" />
                  展开全部 Top {items.length}
                </>
              )}
            </button>
          ) : null}
          <button
            type="button"
            className="panel-tool"
            disabled={loading}
            onClick={() => void fetchBoard(board, firstType, true)}
          >
            <RefreshCw size={14} className={loading ? "is-spinning" : ""} aria-hidden="true" />
            刷新榜单
          </button>
        </div>
      }
    >
      <div className="square-rank-toolbar">
        <div className="release-type-bar" role="tablist" aria-label="广场榜单类型">
          {visibleBoards.map((b) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={board === b.id}
              className={`release-type-pill ${board === b.id ? "is-active" : ""}`}
              onClick={() => handleSelectBoard(b.id)}
            >
              <span>{b.title}</span>
            </button>
          ))}
        </div>

        {categories.length > 0 ? (
          <div className="release-seg-inline" role="tablist" aria-label="作品类别筛选">
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={firstType === cat.id}
                className={firstType === cat.id ? "is-active" : ""}
                onClick={() => handleSelectCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {errorMsg ? (
        <div className="release-error-box">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>读取广场榜单失败</strong>
            <p>{errorMsg}</p>
          </div>
          <button
            type="button"
            className="panel-tool"
            onClick={() => void fetchBoard(board, firstType, true)}
          >
            重试
          </button>
        </div>
      ) : loading && items.length === 0 ? (
        <div className="square-rank-empty">
          <Loader2 size={20} className="is-spinning" aria-hidden="true" />
          <span>正在加载{currentBoardDef.title}…</span>
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="square-rank-empty">
          <Trophy size={20} aria-hidden="true" />
          <span>当前榜单暂无数据</span>
        </div>
      ) : (
        <ol className={`square-rank-grid ${loading ? "is-loading" : ""}`}>
          {displayedItems.map((entry) => {
            const own = isOwnWork(entry);
            const medalClass =
              entry.rank === 1
                ? "is-gold"
                : entry.rank === 2
                  ? "is-silver"
                  : entry.rank === 3
                    ? "is-bronze"
                    : "";

            return (
              <li
                key={`${board}-${firstType}-${entry.rank}-${entry.itemId || entry.title}`}
                className={`square-rank-row ${own ? "is-own" : ""}`}
              >
                <span className={`square-rank-num ${medalClass}`}>{entry.rank}</span>
                {entry.iconUrl ? (
                  <img
                    className="square-rank-icon"
                    src={entry.iconUrl}
                    alt={entry.title}
                    loading="lazy"
                  />
                ) : null}
                <span className="square-rank-title" title={entry.title}>
                  {entry.title}
                </span>
                {own ? <span className="square-rank-own-tag">我的作品</span> : null}
                {board === "hot_search" ? (
                  <span className="square-rank-hot">
                    <Flame size={13} aria-hidden="true" />
                    {entry.hotScore}
                  </span>
                ) : entry.change === "up" ? (
                  <span
                    className="square-rank-trend is-up"
                    title={entry.changeDelta ? `上升 ${entry.changeDelta} 名` : "排名上升"}
                  >
                    <ArrowUpRight size={13} aria-hidden="true" />
                    {entry.changeDelta > 0 ? entry.changeDelta : null}
                  </span>
                ) : entry.change === "down" ? (
                  <span
                    className="square-rank-trend is-down"
                    title={entry.changeDelta ? `下降 ${entry.changeDelta} 名` : "排名下降"}
                  >
                    <ArrowDownRight size={13} aria-hidden="true" />
                    {entry.changeDelta > 0 ? entry.changeDelta : null}
                  </span>
                ) : entry.change === "same" ? (
                  <span className="square-rank-trend is-same" title="排名持平">
                    <Minus size={12} aria-hidden="true" />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}
