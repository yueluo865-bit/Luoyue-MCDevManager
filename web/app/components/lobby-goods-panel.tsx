"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CalendarClock,
  Check,
  Copy,
  Eye,
  FlaskConical,
  FolderCog,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShoppingBag,
  Store,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Panel } from "./dashboard-widgets";
import { ImageCropperModal } from "./image-cropper-modal";
import {
  formatLobbyChargeType,
  formatLobbyPriceType,
  formatLobbyPurchaseLimit,
  formatLobbyPurchaseScenes,
  getLobbyGoodRowActions,
  getLobbyGoodStatusMeta,
  isActiveLobbySummaryWork,
  LOBBY_DEFAULT_CHARGE_TYPES,
  LOBBY_DEFAULT_PRICE_TYPES,
  LOBBY_PURCHASE_SCENES,
  sortLobbySummaryByDateDesc,
  validateLobbyGoodForm,
  type LobbyGoodFormInput,
  type LobbyGoodGroup,
  type LobbyGoodImageUploadInput,
  type LobbyGoodItem,
  type LobbyGoodPriceType,
  type LobbyGoodsConsts,
  type LobbyGoodsSummaryItem,
  type LobbyGoodsWorkspaceData,
} from "../../lib/mcdev-lobby-goods";
import { getWorkStatusMeta, type UploadedNetEaseFile } from "../../lib/mcdev-release-types";

interface LobbyGoodsPanelProps {
  active: boolean;
}

type WorkspaceTab = "stock" | "show";

type StockStatusFilter =
  | "all"
  | "online"
  | "accept"
  | "reviewing"
  | "init"
  | "reject"
  | "self_test"
  | "preparing"
  | "other";

const STOCK_STATUS_FILTERS: Array<{ key: StockStatusFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "online", label: "已上架" },
  { key: "accept", label: "过审待上架" },
  { key: "reviewing", label: "审核中" },
  { key: "init", label: "待提交审核" },
  { key: "reject", label: "未通过" },
  { key: "self_test", label: "自测中" },
  { key: "preparing", label: "处理中" },
  { key: "other", label: "其他状态" },
];

interface GoodImageSlotState {
  existingUrl: string;
  existingTitle: string;
  uploaded: LobbyGoodImageUploadInput | null;
  previewUrl: string;
  uploading: boolean;
}

interface EditorFormState {
  mode: "create" | "edit";
  goodId: string;
  loading: boolean;
  submitting: boolean;
  error: string;
  name: string;
  brief: string;
  priceType: LobbyGoodPriceType;
  price: number;
  purchaseLimit: number;
  purchaseScene: number[];
  groupId: string;
  chargeType: string;
  chargeDesc: string;
  command: string;
  info: string;
  mallImage: GoodImageSlotState;
  slider1: GoodImageSlotState;
  slider2: GoodImageSlotState;
  slider3: GoodImageSlotState;
}

function emptyImageSlot(existing?: { url: string; title: string } | null): GoodImageSlotState {
  return {
    existingUrl: existing?.url || "",
    existingTitle: existing?.title || "",
    uploaded: null,
    previewUrl: existing?.url || "",
    uploading: false,
  };
}

async function uploadGoodImageFile(file: File): Promise<UploadedNetEaseFile> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("fileType", "image");
  formData.append("secure", "false");

  const res = await fetch("/api/mcdev/release/upload", {
    method: "POST",
    body: formData,
    credentials: "same-origin",
  });
  const rawText = await res.text();
  let payload: {
    ok?: boolean;
    file?: UploadedNetEaseFile;
    uploaded?: UploadedNetEaseFile;
    error?: string;
  } = {};
  if (rawText) {
    try {
      payload = JSON.parse(rawText) as typeof payload;
    } catch {
      payload = {
        error:
          res.status === 413
            ? "图片体积超过上传限制，请压缩后再试"
            : `上传服务返回异常（HTTP ${res.status}）`,
      };
    }
  }
  const uploadedFile = payload.file || payload.uploaded;
  if (!res.ok || !payload.ok || !uploadedFile) {
    throw new Error(payload.error || `图片上传失败（HTTP ${res.status}）`);
  }
  return uploadedFile;
}

function normalizeStatusFilterBucket(status: string): StockStatusFilter {
  const s = String(status || "")
    .trim()
    .toLowerCase();
  if (s === "online" || s === "submitted" || s === "published" || s === "on_shelf") {
    return "online";
  }
  if (s === "accept" || s === "accepted" || s === "approved") return "accept";
  if (s === "reviewing" || s === "in_review" || s === "auditing") return "reviewing";
  if (s === "init" || s === "draft") return "init";
  if (s === "reject" || s === "rejected") return "reject";
  if (s === "self_test" || s === "self_test_prepare") return "self_test";
  if (s === "preparing" || s === "online_preparing" || s === "appoint_online") {
    return "preparing";
  }
  return "other";
}

function formatAppointDatetimeLocal(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  // datetime-local gives "YYYY-MM-DDTHH:mm"
  const normalized = trimmed.replace("T", " ");
  return normalized.length === 16 ? `${normalized}:00` : normalized;
}

function createInitialConsts(): LobbyGoodsConsts {
  return {
    chargeTypes: LOBBY_DEFAULT_CHARGE_TYPES.map((id) => ({
      id,
      label: formatLobbyChargeType(id),
    })),
    priceTypes: LOBBY_DEFAULT_PRICE_TYPES,
  };
}

export function LobbyGoodsPanel({ active }: LobbyGoodsPanelProps) {
  // Level 1: Summary of works with Lobby Goods
  const [summaryItems, setSummaryItems] = useState<LobbyGoodsSummaryItem[]>([]);
  const [hasWorkStatus, setHasWorkStatus] = useState(true);
  const [summaryScope, setSummaryScope] = useState<"active" | "all">("active");
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState("");
  const [summarySearch, setSummarySearch] = useState("");
  const [consts, setConsts] = useState<LobbyGoodsConsts>(createInitialConsts);

  // Level 2: Selected work workspace
  const [selectedWork, setSelectedWork] = useState<LobbyGoodsSummaryItem | null>(null);
  const [workspace, setWorkspace] = useState<LobbyGoodsWorkspaceData | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState("");
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("stock");

  // Stock filters & selection
  const [stockSearch, setStockSearch] = useState("");
  const [stockStatusFilter, setStockStatusFilter] = useState<StockStatusFilter>("all");
  const [stockGroupFilter, setStockGroupFilter] = useState<string>("all");
  const [selectedStockIds, setSelectedStockIds] = useState<string[]>([]);

  // Show-window editable state & selection
  const [showDraftGoods, setShowDraftGoods] = useState<LobbyGoodItem[]>([]);
  const [showDirty, setShowDirty] = useState(false);
  const [showGroupFilter, setShowGroupFilter] = useState<string>("all");
  const [selectedShowIds, setSelectedShowIds] = useState<string[]>([]);
  const [savingShowWindow, setSavingShowWindow] = useState(false);

  // Busy & feedback states
  const [busyActionId, setBusyActionId] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<string>("");
  const [toastMsg, setToastMsg] = useState<string>("");

  // Modals
  const [editor, setEditor] = useState<EditorFormState | null>(null);
  const [cropTask, setCropTask] = useState<{
    slotKey: "mallImage" | "slider1" | "slider2" | "slider3";
    file: File;
    title: string;
    width: number;
    height: number;
  } | null>(null);
  const [detailModal, setDetailModal] = useState<{
    loading: boolean;
    good: LobbyGoodItem | null;
    error: string;
  } | null>(null);
  const [groupModal, setGroupModal] = useState<{
    rows: Array<{ localKey: string; groupId: string; name: string; deletable: boolean }>;
    submitting: boolean;
    error: string;
  } | null>(null);
  const [appointModal, setAppointModal] = useState<{
    mode: "now" | "schedule";
    appointTime: string;
    submitting: boolean;
    error: string;
  } | null>(null);
  const [feedbackModal, setFeedbackModal] = useState<{ name: string; message: string } | null>(null);

  const hasLoadedSummaryRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(""), 3400);
  }, []);

  const copyText = useCallback(
    (text: string, key: string) => {
      if (!text) return;
      void navigator.clipboard?.writeText(text).then(() => {
        setCopiedKey(key);
        window.setTimeout(() => {
          setCopiedKey((prev) => (prev === key ? "" : prev));
        }, 1600);
      });
    },
    [],
  );

  const loadSummary = useCallback(async (forceRefresh = false) => {
    setLoadingSummary(true);
    setSummaryError("");
    try {
      const res = await fetch(
        `/api/mcdev/lobby-goods?action=summary${forceRefresh ? "&refresh=1" : ""}`,
        { credentials: "same-origin" },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        items?: LobbyGoodsSummaryItem[];
        hasWorkStatus?: boolean;
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "获取联大商品作品列表失败");
      }
      setSummaryItems(payload.items || []);
      setHasWorkStatus(payload.hasWorkStatus !== false);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : "获取联大商品作品列表失败");
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  const loadConsts = useCallback(async () => {
    try {
      const res = await fetch("/api/mcdev/lobby-goods?action=consts", {
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; consts?: LobbyGoodsConsts };
      if (res.ok && payload.ok && payload.consts) {
        setConsts(payload.consts);
      }
    } catch {
      // Keep default fallback constants
    }
  }, []);

  const loadWorkspace = useCallback(async (work: LobbyGoodsSummaryItem) => {
    setLoadingWorkspace(true);
    setWorkspaceError("");
    try {
      const res = await fetch(
        `/api/mcdev/lobby-goods?action=workspace&itemId=${encodeURIComponent(work.itemId)}`,
        { credentials: "same-origin" },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        workspace?: LobbyGoodsWorkspaceData;
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.workspace) {
        throw new Error(payload.error || "加载联大商品配置失败");
      }
      setWorkspace(payload.workspace);
      setShowDraftGoods(payload.workspace.showWindowGoods);
      setShowDirty(false);
      setSelectedStockIds([]);
      setSelectedShowIds([]);
      if (
        payload.workspace.groups.length > 0 &&
        showGroupFilter !== "all" &&
        !payload.workspace.groups.some((g) => g.groupId === showGroupFilter)
      ) {
        setShowGroupFilter("all");
      }
    } catch (err) {
      setWorkspaceError(err instanceof Error ? err.message : "加载联大商品配置失败");
    } finally {
      setLoadingWorkspace(false);
    }
  }, [showGroupFilter]);

  useEffect(() => {
    if (!active || hasLoadedSummaryRef.current) return;
    hasLoadedSummaryRef.current = true;
    void loadSummary(false);
    void loadConsts();
  }, [active, loadConsts, loadSummary]);

  const openWork = useCallback(
    (work: LobbyGoodsSummaryItem) => {
      setSelectedWork(work);
      setWorkspace(null);
      setActiveTab("stock");
      setStockSearch("");
      setStockStatusFilter("all");
      setStockGroupFilter("all");
      setShowGroupFilter("all");
      setSelectedStockIds([]);
      setSelectedShowIds([]);
      void loadWorkspace(work);
    },
    [loadWorkspace],
  );

  // Derived summary filters
  const activeSummaryCount = useMemo(
    () =>
      summaryItems.filter((item) =>
        hasWorkStatus ? isActiveLobbySummaryWork(item) : item.totalCount > 0,
      ).length,
    [summaryItems, hasWorkStatus],
  );

  const filteredSummaryItems = useMemo(() => {
    const q = summarySearch.trim().toLowerCase();
    const matched = summaryItems.filter((item) => {
      if (summaryScope === "active") {
        if (item.totalCount <= 0) return false;
        if (hasWorkStatus && !isActiveLobbySummaryWork(item)) return false;
      }
      if (q) {
        return (
          item.itemName.toLowerCase().includes(q) || item.itemId.toLowerCase().includes(q)
        );
      }
      return true;
    });
    return sortLobbySummaryByDateDesc(matched);
  }, [summaryItems, summaryScope, hasWorkStatus, summarySearch]);

  // Derived workspace lookups
  const groupNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of workspace?.groups || []) {
      map.set(g.groupId, g.name);
    }
    return map;
  }, [workspace?.groups]);

  const stockStatusCounts = useMemo(() => {
    const counts: Record<StockStatusFilter, number> = {
      all: 0,
      online: 0,
      accept: 0,
      reviewing: 0,
      init: 0,
      reject: 0,
      self_test: 0,
      preparing: 0,
      other: 0,
    };
    for (const good of workspace?.stockGoods || []) {
      counts.all += 1;
      counts[normalizeStatusFilterBucket(good.status)] += 1;
    }
    return counts;
  }, [workspace?.stockGoods]);

  const filteredStockGoods = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return (workspace?.stockGoods || []).filter((g) => {
      if (stockGroupFilter === "__ungrouped__") {
        if (g.groupId) return false;
      } else if (stockGroupFilter !== "all" && g.groupId !== stockGroupFilter) {
        return false;
      }
      if (stockStatusFilter !== "all" && normalizeStatusFilterBucket(g.status) !== stockStatusFilter) {
        return false;
      }
      if (q) {
        const hay = `${g.name} ${g.goodsId} ${g.brief} ${g.command}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workspace?.stockGoods, stockGroupFilter, stockStatusFilter, stockSearch]);

  const filteredShowGoods = useMemo(() => {
    const list =
      showGroupFilter === "all"
        ? showDraftGoods
        : showDraftGoods.filter((g) => g.groupId === showGroupFilter);
    return [...list].sort((a, b) => {
      if (a.groupId !== b.groupId) return a.groupId.localeCompare(b.groupId);
      if (a.order !== b.order) return a.order - b.order;
      return a.goodsId.localeCompare(b.goodsId);
    });
  }, [showDraftGoods, showGroupFilter]);

  const ungroupedStockCount = useMemo(
    () => (workspace?.stockGoods || []).filter((g) => !g.groupId).length,
    [workspace?.stockGoods],
  );

  // Actions: single / batch status transitions & delete
  async function runGoodAction(params: {
    action:
      | "reviewing"
      | "cancel_review"
      | "self_test"
      | "cancel_self_test"
      | "online"
      | "offline"
      | "delete_goods";
    goodsIds: string[];
    confirmMessage?: string;
    successMessage: string;
    busyKey: string;
  }) {
    if (!selectedWork || !params.goodsIds.length) return;
    if (params.confirmMessage && !window.confirm(params.confirmMessage)) return;

    setBusyActionId(params.busyKey);
    try {
      const res = await fetch("/api/mcdev/lobby-goods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: params.action,
          itemId: selectedWork.itemId,
          goodsIds: params.goodsIds,
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "操作失败");
      }
      showToast(params.successMessage);
      await loadWorkspace(selectedWork);
      void loadSummary(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusyActionId("");
    }
  }

  function handleBatchStockAction(kind: "online" | "delete_goods") {
    if (!selectedStockIds.length) {
      showToast("请先勾选需要操作的商品");
      return;
    }
    const goods = (workspace?.stockGoods || []).filter((g) =>
      selectedStockIds.includes(g.goodsId),
    );
    if (kind === "delete_goods") {
      const giftHit = goods.find((g) => g.priceType === "gift");
      if (giftHit) {
        showToast(`承接礼包类型商品「${giftHit.name}」不能进行删除操作`);
        return;
      }
      const onlineOnly = goods.every((g) => g.status === "online");
      if (onlineOnly) {
        showToast("已上架商品无法直接删除，请先下架");
        return;
      }
    }
    const names = goods
      .slice(0, 5)
      .map((g) => `· ${g.name}`)
      .join("\n");
    const extra = goods.length > 5 ? `\n…等共 ${goods.length} 个商品` : "";
    const confirmMessage =
      kind === "online"
        ? `确认将以下 ${goods.length} 个商品更新到橱窗吗？\n${names}${extra}`
        : `确认永久删除以下 ${goods.length} 个商品吗？（已上架商品不会被删除）\n${names}${extra}`;

    void runGoodAction({
      action: kind,
      goodsIds: selectedStockIds,
      confirmMessage,
      successMessage: kind === "online" ? "已更新至橱窗" : "选中商品删除成功",
      busyKey: `batch:${kind}`,
    });
  }

  function handleBatchShowTakeoff() {
    if (!selectedShowIds.length) {
      showToast("请先勾选需要下架的橱窗商品");
      return;
    }
    const goods = showDraftGoods.filter((g) => selectedShowIds.includes(g.goodsId));
    const giftHit = goods.find((g) => g.priceType === "gift");
    if (giftHit) {
      showToast(`承接礼包类型商品「${giftHit.name}」不能进行下架操作`);
      return;
    }
    const names = goods
      .slice(0, 5)
      .map((g) => `· ${g.name}`)
      .join("\n");
    const extra = goods.length > 5 ? `\n…等共 ${goods.length} 个商品` : "";
    void runGoodAction({
      action: "offline",
      goodsIds: selectedShowIds,
      confirmMessage: `确认下架以下 ${goods.length} 个橱窗商品吗？\n${names}${extra}`,
      successMessage: "选中商品已下架",
      busyKey: "batch:show-offline",
    });
  }

  // Show-window reorder & group reassignment
  function moveShowGoodOrder(good: LobbyGoodItem, nextOrder: number) {
    setShowDraftGoods((prev) => {
      const sameGroup = prev
        .filter((g) => g.groupId === good.groupId)
        .sort((a, b) => a.order - b.order);
      const clamped = Math.max(1, Math.min(sameGroup.length, nextOrder));
      const without = sameGroup.filter((g) => g.goodsId !== good.goodsId);
      without.splice(clamped - 1, 0, good);
      const orderById = new Map<string, number>();
      without.forEach((g, idx) => orderById.set(g.goodsId, idx + 1));
      return prev.map((g) =>
        orderById.has(g.goodsId) ? { ...g, order: orderById.get(g.goodsId)! } : g,
      );
    });
    setShowDirty(true);
  }

  function reassignShowGoodGroup(good: LobbyGoodItem, nextGroupId: string) {
    if (good.groupId === nextGroupId) return;
    setShowDraftGoods((prev) => {
      const oldGroupRest = prev
        .filter((g) => g.groupId === good.groupId && g.goodsId !== good.goodsId)
        .sort((a, b) => a.order - b.order);
      const newGroupList = prev
        .filter((g) => g.groupId === nextGroupId)
        .sort((a, b) => a.order - b.order);
      const orderById = new Map<string, number>();
      oldGroupRest.forEach((g, idx) => orderById.set(g.goodsId, idx + 1));
      newGroupList.forEach((g, idx) => orderById.set(g.goodsId, idx + 1));
      orderById.set(good.goodsId, newGroupList.length + 1);
      return prev.map((g) => {
        if (g.goodsId === good.goodsId) {
          return { ...g, groupId: nextGroupId, order: orderById.get(g.goodsId)! };
        }
        return orderById.has(g.goodsId) ? { ...g, order: orderById.get(g.goodsId)! } : g;
      });
    });
    setShowDirty(true);
  }

  function buildShowWindowEdits() {
    if (showDraftGoods.some((g) => !g.groupId)) {
      return null;
    }
    return showDraftGoods.map((g) => ({
      goods_id: g.goodsId,
      group_id: g.groupId,
      order: Math.max(1, Math.trunc(g.order || 1)),
    }));
  }

  async function saveOrSubmitShowWindow(op: "show_window_save" | "show_window_submit") {
    if (!selectedWork) return false;
    const edits = buildShowWindowEdits();
    if (!edits || edits.length === 0) {
      showToast(showDraftGoods.length === 0 ? "当前橱窗暂无商品" : "存在未分类商品，请先指定分类");
      return false;
    }
    setSavingShowWindow(true);
    try {
      const res = await fetch("/api/mcdev/lobby-goods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: op,
          itemId: selectedWork.itemId,
          edits,
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "保存橱窗配置失败");
      }
      setShowDirty(false);
      showToast(op === "show_window_submit" ? "橱窗列表已提交上架" : "橱窗排序与分类已保存");
      await loadWorkspace(selectedWork);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "提交失败";
      showToast(msg);
      return false;
    } finally {
      setSavingShowWindow(false);
    }
  }

  async function handleConfirmAppointModal() {
    if (!selectedWork || !appointModal || appointModal.submitting) return;
    if (appointModal.mode === "now") {
      setAppointModal((p) => (p ? { ...p, submitting: true, error: "" } : null));
      const ok = await saveOrSubmitShowWindow("show_window_submit");
      if (ok) {
        setAppointModal(null);
      } else {
        setAppointModal((p) => (p ? { ...p, submitting: false, error: "更新橱窗失败，请检查分类是否完整" } : null));
      }
      return;
    }

    const formatted = formatAppointDatetimeLocal(appointModal.appointTime);
    if (!formatted) {
      setAppointModal((p) => (p ? { ...p, error: "请选择定时上架时间" } : null));
      return;
    }

    setAppointModal((p) => (p ? { ...p, submitting: true, error: "" } : null));
    try {
      const res = await fetch("/api/mcdev/lobby-goods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "show_window_appoint",
          itemId: selectedWork.itemId,
          appointOnlineTime: formatted,
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "设置定时上架失败");
      }
      setAppointModal(null);
      showToast(`已预约定时更新橱窗：${formatted}`);
      await loadWorkspace(selectedWork);
    } catch (err) {
      setAppointModal((p) =>
        p
          ? {
              ...p,
              submitting: false,
              error: err instanceof Error ? err.message : "设置定时上架失败",
            }
          : null,
      );
    }
  }

  async function handleCancelAppoint() {
    if (!selectedWork || !workspace?.appointOnlineTime) return;
    if (
      !window.confirm(
        `当前预约定时上架时间：${workspace.appointOnlineTime}\n确认取消定时更新吗？取消后可重新设置。`,
      )
    ) {
      return;
    }
    setSavingShowWindow(true);
    try {
      const res = await fetch("/api/mcdev/lobby-goods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "show_window_appoint",
          itemId: selectedWork.itemId,
          appointOnlineTime: null,
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) throw new Error(payload.error || "取消定时上架失败");
      showToast("已取消定时上架预约");
      await loadWorkspace(selectedWork);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "取消定时上架失败");
    } finally {
      setSavingShowWindow(false);
    }
  }

  // Group Editor Modal
  function openGroupModal() {
    const groups = workspace?.groups || [];
    setGroupModal({
      rows: groups.map((g, i) => ({
        localKey: g.groupId || `new-${i}`,
        groupId: g.groupId,
        name: g.name,
        deletable: g.deletable,
      })),
      submitting: false,
      error: "",
    });
  }

  async function submitGroupModal() {
    if (!selectedWork || !groupModal || groupModal.submitting) return;
    const cleaned = groupModal.rows.map((r) => ({ ...r, name: r.name.trim() }));
    if (cleaned.length === 0) {
      setGroupModal((p) => (p ? { ...p, error: "至少需要保留一个商品分类" } : null));
      return;
    }
    if (cleaned.some((r) => !r.name)) {
      setGroupModal((p) => (p ? { ...p, error: "分类名称不能为空" } : null));
      return;
    }

    setGroupModal((p) => (p ? { ...p, submitting: true, error: "" } : null));
    try {
      const res = await fetch("/api/mcdev/lobby-goods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "save_groups",
          itemId: selectedWork.itemId,
          groups: cleaned.map((r) => ({ groupId: r.groupId, name: r.name })),
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        groups?: LobbyGoodGroup[];
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "保存商品分类失败");
      }
      setGroupModal(null);
      showToast("商品分类已保存");
      await loadWorkspace(selectedWork);
    } catch (err) {
      setGroupModal((p) =>
        p
          ? {
              ...p,
              submitting: false,
              error: err instanceof Error ? err.message : "保存商品分类失败",
            }
          : null,
      );
    }
  }

  // Create / Edit Good Modal
  function openCreateGoodModal() {
    const defaultGroupId = workspace?.groups?.[0]?.groupId || "";
    const defaultChargeType =
      consts.chargeTypes.find((c) => c.id === "multiplayer world commodity")?.id ||
      consts.chargeTypes[0]?.id ||
      "";
    setEditor({
      mode: "create",
      goodId: "",
      loading: false,
      submitting: false,
      error: "",
      name: "",
      brief: "",
      priceType: "diamond",
      price: 100,
      purchaseLimit: -1,
      purchaseScene: [2, 1],
      groupId: defaultGroupId,
      chargeType: defaultChargeType,
      chargeDesc: "",
      command: "",
      info: "",
      mallImage: emptyImageSlot(null),
      slider1: emptyImageSlot(null),
      slider2: emptyImageSlot(null),
      slider3: emptyImageSlot(null),
    });
  }

  async function openEditGoodModal(row: LobbyGoodItem) {
    if (!selectedWork) return;
    setEditor({
      mode: "edit",
      goodId: row.goodsId,
      loading: true,
      submitting: false,
      error: "",
      name: row.name,
      brief: row.brief,
      priceType: row.priceType,
      price: row.price,
      purchaseLimit: row.purchaseLimit,
      purchaseScene: row.purchaseScene,
      groupId: row.groupId,
      chargeType: row.chargeType,
      chargeDesc: row.chargeDesc,
      command: row.command,
      info: row.info,
      mallImage: emptyImageSlot(row.mallImage),
      slider1: emptyImageSlot(row.slider1),
      slider2: emptyImageSlot(row.slider2),
      slider3: emptyImageSlot(row.slider3),
    });

    try {
      const res = await fetch(
        `/api/mcdev/lobby-goods?action=detail&itemId=${encodeURIComponent(
          selectedWork.itemId,
        )}&goodId=${encodeURIComponent(row.goodsId)}`,
        { credentials: "same-origin" },
      );
      const payload = (await res.json()) as { ok?: boolean; good?: LobbyGoodItem; error?: string };
      if (!res.ok || !payload.ok || !payload.good) {
        throw new Error(payload.error || "加载商品详情失败");
      }
      const g = payload.good;
      setEditor((prev) =>
        prev && prev.goodId === row.goodsId
          ? {
              ...prev,
              loading: false,
              name: g.name,
              brief: g.brief,
              priceType: g.priceType,
              price: g.price,
              purchaseLimit: g.purchaseLimit,
              purchaseScene: g.purchaseScene,
              groupId: g.groupId,
              chargeType: g.chargeType,
              chargeDesc: g.chargeDesc,
              command: g.command,
              info: g.info,
              mallImage: emptyImageSlot(g.mallImage),
              slider1: emptyImageSlot(g.slider1),
              slider2: emptyImageSlot(g.slider2),
              slider3: emptyImageSlot(g.slider3),
            }
          : prev,
      );
    } catch (err) {
      setEditor((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: err instanceof Error ? err.message : "加载商品详情失败",
            }
          : null,
      );
    }
  }

  async function openDetailGoodModal(row: LobbyGoodItem) {
    if (!selectedWork) return;
    setDetailModal({ loading: true, good: row, error: "" });
    try {
      const res = await fetch(
        `/api/mcdev/lobby-goods?action=detail&itemId=${encodeURIComponent(
          selectedWork.itemId,
        )}&goodId=${encodeURIComponent(row.goodsId)}`,
        { credentials: "same-origin" },
      );
      const payload = (await res.json()) as { ok?: boolean; good?: LobbyGoodItem; error?: string };
      if (!res.ok || !payload.ok || !payload.good) {
        throw new Error(payload.error || "加载商品详情失败");
      }
      setDetailModal({ loading: false, good: payload.good, error: "" });
    } catch (err) {
      setDetailModal({
        loading: false,
        good: row,
        error: err instanceof Error ? err.message : "加载商品详情失败",
      });
    }
  }

  async function handleEditorImageUpload(
    slotKey: "mallImage" | "slider1" | "slider2" | "slider3",
    file: File | undefined,
  ) {
    if (!file) return;
    setEditor((prev) =>
      prev
        ? {
            ...prev,
            error: "",
            [slotKey]: { ...prev[slotKey], uploading: true },
          }
        : null,
    );
    try {
      const uploaded = await uploadGoodImageFile(file);
      const localPreview = URL.createObjectURL(file);
      setEditor((prev) =>
        prev
          ? {
              ...prev,
              [slotKey]: {
                ...prev[slotKey],
                uploading: false,
                uploaded: { fileInfo: uploaded.fileInfo, title: uploaded.fileName || file.name },
                previewUrl: uploaded.url || localPreview,
              },
            }
          : null,
      );
    } catch (err) {
      setEditor((prev) =>
        prev
          ? {
              ...prev,
              error: err instanceof Error ? err.message : "图片上传失败",
              [slotKey]: { ...prev[slotKey], uploading: false },
            }
          : null,
      );
    }
  }

  async function handleSubmitEditor() {
    if (!selectedWork || !editor || editor.submitting || editor.loading) return;
    const formInput: LobbyGoodFormInput = {
      name: editor.name,
      brief: editor.brief,
      command: editor.command,
      price: editor.price,
      priceType: editor.priceType,
      purchaseLimit: editor.purchaseLimit,
      purchaseScene: editor.purchaseScene,
      groupId: editor.groupId,
      chargeType: editor.chargeType,
      chargeDesc: editor.chargeDesc,
      info: editor.info,
      mallImage: editor.mallImage.uploaded,
      slider1: editor.slider1.uploaded,
      slider2: editor.slider2.uploaded,
      slider3: editor.slider3.uploaded,
    };

    const validationError = validateLobbyGoodForm(formInput, {
      isCreate: editor.mode === "create",
      hasExistingMallImage: Boolean(editor.mallImage.existingUrl),
    });
    if (validationError) {
      setEditor((p) => (p ? { ...p, error: validationError } : null));
      return;
    }

    setEditor((p) => (p ? { ...p, submitting: true, error: "" } : null));
    try {
      const res = await fetch("/api/mcdev/lobby-goods", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: editor.mode === "create" ? "create_good" : "update_good",
          itemId: selectedWork.itemId,
          goodId: editor.mode === "edit" ? editor.goodId : undefined,
          form: formInput,
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || (editor.mode === "create" ? "新建商品失败" : "更新商品失败"));
      }
      const doneMsg =
        editor.mode === "create" ? `商品「${editor.name.trim()}」创建成功` : `商品「${editor.name.trim()}」已保存`;
      setEditor(null);
      showToast(doneMsg);
      await loadWorkspace(selectedWork);
      void loadSummary(true);
    } catch (err) {
      setEditor((p) =>
        p
          ? {
              ...p,
              submitting: false,
              error: err instanceof Error ? err.message : "保存商品失败",
            }
          : null,
      );
    }
  }

  function renderPricePill(priceType: LobbyGoodPriceType, price: number) {
    const label = formatLobbyPriceType(priceType);
    if (priceType === "free" || priceType === "nosale") {
      return <span className="release-meta-chip">{label}</span>;
    }
    return (
      <span className={`release-meta-chip ${priceType === "diamond" ? "is-diamond" : ""}`}>
        {label} {price}
      </span>
    );
  }

  function toggleStockSelect(id: string) {
    setSelectedStockIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleShowSelect(id: string) {
    setSelectedShowIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  const allFilteredStockSelected =
    filteredStockGoods.length > 0 &&
    filteredStockGoods.every((g) => selectedStockIds.includes(g.goodsId));

  return (
    <Panel
      className="release-panel lobby-goods-panel"
      hidden={!active}
      eyebrow="Lobby Goods"
      title={selectedWork ? `联大商品 · ${selectedWork.itemName}` : "联大商品管理"}
      titleNote={
        selectedWork
          ? `作品 ID ${selectedWork.itemId} · 共 ${workspace?.stockGoods.length ?? selectedWork.totalCount} 件商品`
          : hasWorkStatus
            ? `上架/审核/自测中 ${activeSummaryCount} 个 · 共 ${summaryItems.length} 个联大作品`
            : `共 ${summaryItems.length} 个联大作品`
      }
      action={
        <div className="release-head-tools">
          {selectedWork ? (
            <>
              <button
                type="button"
                className="panel-tool"
                onClick={() => {
                  if (showDirty && !window.confirm("橱窗排序有未保存修改，确定返回作品列表吗？")) {
                    return;
                  }
                  setSelectedWork(null);
                  setWorkspace(null);
                }}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                返回作品列表
              </button>
              <button
                type="button"
                className="panel-tool"
                disabled={loadingWorkspace}
                onClick={() => void loadWorkspace(selectedWork)}
              >
                <RefreshCw
                  size={14}
                  className={loadingWorkspace ? "is-spinning" : ""}
                  aria-hidden="true"
                />
                刷新
              </button>
              <button
                type="button"
                className="panel-tool"
                disabled={loadingWorkspace || !workspace}
                onClick={openGroupModal}
              >
                <FolderCog size={14} aria-hidden="true" />
                分类编辑
              </button>
              <button
                type="button"
                className="panel-tool primary-tool"
                disabled={loadingWorkspace || !workspace}
                onClick={openCreateGoodModal}
              >
                <Plus size={15} aria-hidden="true" />
                添加商品
              </button>
            </>
          ) : (
            <button
              type="button"
              className="panel-tool"
              disabled={loadingSummary}
              onClick={() => void loadSummary(true)}
            >
              <RefreshCw
                size={14}
                className={loadingSummary ? "is-spinning" : ""}
                aria-hidden="true"
              />
              刷新列表
            </button>
          )}
        </div>
      }
    >
      {/* LEVEL 1: SUMMARY OF WORKS */}
      {!selectedWork ? (
        <>
          <div className="release-toolbar-stack">
            <div className="release-toolbar-row">
              <div className="release-status-pills" role="tablist" aria-label="联大地图状态筛选">
                <span className="release-filter-label">作品状态</span>
                <button
                  type="button"
                  role="tab"
                  aria-selected={summaryScope === "active"}
                  className={`release-status-pill ${summaryScope === "active" ? "is-active" : ""}`}
                  onClick={() => setSummaryScope("active")}
                >
                  <span>上架 / 审核 / 自测中</span>
                  <em>{activeSummaryCount}</em>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={summaryScope === "all"}
                  className={`release-status-pill ${summaryScope === "all" ? "is-active" : ""}`}
                  onClick={() => setSummaryScope("all")}
                >
                  <span>全部联大地图</span>
                  <em>{summaryItems.length}</em>
                </button>
              </div>
              <div className="release-search-box">
                <Search size={14} aria-hidden="true" />
                <input
                  type="text"
                  placeholder="搜索作品名称 / 作品 ID…"
                  value={summarySearch}
                  onChange={(e) => setSummarySearch(e.target.value)}
                />
                {summarySearch ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSummarySearch("")}
                  >
                    <X size={13} />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {summaryError ? (
            <div className="release-error-box">
              <AlertTriangle size={18} aria-hidden="true" />
              <div>
                <strong>读取联大商品作品列表失败</strong>
                <p>{summaryError}</p>
              </div>
              <button type="button" className="panel-tool" onClick={() => void loadSummary(true)}>
                重试
              </button>
            </div>
          ) : loadingSummary && summaryItems.length === 0 ? (
            <div className="release-empty-state">
              <Loader2 size={24} className="is-spinning" aria-hidden="true" />
              <p>正在读取联机大厅商品配置…</p>
            </div>
          ) : filteredSummaryItems.length === 0 ? (
            <div className="release-empty-state">
              <ShoppingBag size={28} aria-hidden="true" />
              <p>
                {summarySearch
                  ? "未找到匹配的联大商品作品"
                  : summaryScope === "active" && summaryItems.length > 0
                    ? "当前暂无上架中、审核中或自测中的联大地图"
                    : "当前账号下暂无配置联机大厅内购商品的作品"}
              </p>
              {!summarySearch && summaryScope === "active" && summaryItems.length > 0 ? (
                <button
                  type="button"
                  className="panel-tool"
                  onClick={() => setSummaryScope("all")}
                >
                  查看全部 {summaryItems.length} 个联大地图
                </button>
              ) : null}
            </div>
          ) : (
            <div className="lobby-summary-grid">
              {filteredSummaryItems.map((work) => {
                const workMeta = getWorkStatusMeta(work.workStatus, work.rawWorkStatus);
                return (
                  <article key={work.itemId} className="release-item-card lobby-summary-card">
                    <div className="lobby-summary-main">
                      <div className="lobby-summary-title-row">
                        <h3 title={work.itemName}>{work.itemName}</h3>
                        {work.workStatus !== "unknown" ? (
                          <span className={`release-status-badge is-${workMeta.tone}`}>
                            {workMeta.label}
                          </span>
                        ) : null}
                        {work.weakOffline ? (
                          <span className="release-status-badge is-warn">弱下架</span>
                        ) : null}
                        {work.isTop ? (
                          <span className="release-status-badge is-info">置顶</span>
                        ) : null}
                      </div>
                      <div className="lobby-summary-meta">
                        <span className="lobby-id-pill">ID: {work.itemId}</span>
                      </div>
                    </div>
                    <div className="lobby-summary-footer">
                      <div className="lobby-summary-counts">
                        <span>
                          上架 <strong>{work.onlineCount}</strong>
                        </span>
                        <span>
                          库存 <strong>{work.stockCount}</strong>
                        </span>
                        <span>
                          总计 <strong>{work.totalCount}</strong>
                        </span>
                      </div>
                      <div className="lobby-summary-actions">
                        <button
                          type="button"
                          className="panel-tool primary-tool"
                          onClick={() => openWork(work)}
                        >
                          <Store size={14} aria-hidden="true" />
                          管理商品
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* LEVEL 2: WORKSPACE FOR SELECTED WORK */
        <>
          <div className="lobby-workspace-bar">
            <div className="release-seg-inline" role="tablist" aria-label="商品视图切换">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "stock"}
                className={activeTab === "stock" ? "is-active" : ""}
                onClick={() => setActiveTab("stock")}
              >
                <Package size={13} aria-hidden="true" />
                仓库商品 ({workspace?.stockGoods.length ?? 0})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "show"}
                className={activeTab === "show" ? "is-active" : ""}
                onClick={() => setActiveTab("show")}
              >
                <LayoutGrid size={13} aria-hidden="true" />
                橱窗商品 ({showDraftGoods.length})
              </button>
            </div>

            <div className="lobby-workspace-meta">
              <span className="release-meta-chip">
                <Tag size={11} aria-hidden="true" />
                {workspace?.groups.length ?? 0} 个商品分类
              </span>
              {workspace?.appointOnlineTime ? (
                <span className="release-status-badge is-info">
                  <CalendarClock size={12} aria-hidden="true" />
                  定时更新：{workspace.appointOnlineTime}
                </span>
              ) : null}
            </div>
          </div>

          {workspaceError ? (
            <div className="release-error-box">
              <AlertTriangle size={18} aria-hidden="true" />
              <div>
                <strong>加载联大商品配置失败</strong>
                <p>{workspaceError}</p>
              </div>
              <button
                type="button"
                className="panel-tool"
                onClick={() => void loadWorkspace(selectedWork)}
              >
                重试
              </button>
            </div>
          ) : loadingWorkspace && !workspace ? (
            <div className="release-empty-state">
              <Loader2 size={24} className="is-spinning" aria-hidden="true" />
              <p>正在读取该作品的分类、仓库与橱窗商品配置…</p>
            </div>
          ) : activeTab === "stock" ? (
            /* STOCK GOODS TAB */
            <>
              <div className="release-toolbar-stack">
                <div className="release-toolbar-row">
                  <div className="release-type-bar" role="tablist" aria-label="按商品分类筛选">
                    <span className="release-filter-label">商品分类</span>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={stockGroupFilter === "all"}
                      className={`release-type-pill ${stockGroupFilter === "all" ? "is-active" : ""}`}
                      onClick={() => setStockGroupFilter("all")}
                    >
                      <span>全部</span>
                      <em>{workspace?.stockGoods.length ?? 0}</em>
                    </button>
                    {(workspace?.groups || []).map((g) => {
                      const cnt = (workspace?.stockGoods || []).filter(
                        (item) => item.groupId === g.groupId,
                      ).length;
                      return (
                        <button
                          key={g.groupId}
                          type="button"
                          role="tab"
                          aria-selected={stockGroupFilter === g.groupId}
                          className={`release-type-pill ${
                            stockGroupFilter === g.groupId ? "is-active" : ""
                          }`}
                          onClick={() => setStockGroupFilter(g.groupId)}
                        >
                          <span>{g.name}</span>
                          <em>{cnt}</em>
                        </button>
                      );
                    })}
                    {ungroupedStockCount > 0 ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={stockGroupFilter === "__ungrouped__"}
                        className={`release-type-pill ${
                          stockGroupFilter === "__ungrouped__" ? "is-active" : ""
                        }`}
                        onClick={() => setStockGroupFilter("__ungrouped__")}
                      >
                        <span>未分类</span>
                        <em>{ungroupedStockCount}</em>
                      </button>
                    ) : null}
                  </div>

                  <div className="release-search-box">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="text"
                      placeholder="搜索商品名称 / ID / 实现指令…"
                      value={stockSearch}
                      onChange={(e) => setStockSearch(e.target.value)}
                    />
                    {stockSearch ? (
                      <button
                        type="button"
                        aria-label="清空搜索"
                        onClick={() => setStockSearch("")}
                      >
                        <X size={13} />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="release-toolbar-row is-secondary">
                  <div className="release-status-pills" role="tablist" aria-label="商品状态筛选">
                    <span className="release-filter-label">商品状态</span>
                    {STOCK_STATUS_FILTERS.map((pill) => {
                      const cnt = stockStatusCounts[pill.key] || 0;
                      if (pill.key !== "all" && cnt === 0 && stockStatusFilter !== pill.key) {
                        return null;
                      }
                      return (
                        <button
                          key={pill.key}
                          type="button"
                          role="tab"
                          aria-selected={stockStatusFilter === pill.key}
                          className={`release-status-pill ${
                            stockStatusFilter === pill.key ? "is-active" : ""
                          }`}
                          onClick={() => setStockStatusFilter(pill.key)}
                        >
                          <span>{pill.label}</span>
                          <em>{cnt}</em>
                        </button>
                      );
                    })}
                  </div>

                  <div className="lobby-batch-actions">
                    <label className="lobby-select-all">
                      <input
                        type="checkbox"
                        checked={allFilteredStockSelected}
                        onChange={(e) =>
                          setSelectedStockIds(
                            e.target.checked ? filteredStockGoods.map((g) => g.goodsId) : [],
                          )
                        }
                      />
                      <span>全选 ({selectedStockIds.length})</span>
                    </label>
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={selectedStockIds.length === 0 || Boolean(busyActionId)}
                      onClick={() => handleBatchStockAction("online")}
                    >
                      更新到橱窗
                    </button>
                    <button
                      type="button"
                      className="panel-tool release-act-btn is-danger"
                      disabled={selectedStockIds.length === 0 || Boolean(busyActionId)}
                      onClick={() => handleBatchStockAction("delete_goods")}
                    >
                      <Trash2 size={13} />
                      删除选中
                    </button>
                  </div>
                </div>
              </div>

              {filteredStockGoods.length === 0 ? (
                <div className="release-empty-state">
                  <Package size={26} aria-hidden="true" />
                  <p>当前筛选条件下暂无仓库商品</p>
                </div>
              ) : (
                <div className="lobby-goods-list">
                  {filteredStockGoods.map((good) => {
                    const statusMeta = getLobbyGoodStatusMeta(good.status);
                    const actions = getLobbyGoodRowActions(good);
                    const isBusy = busyActionId === good.goodsId;
                    const groupName = good.groupId ? groupNameMap.get(good.groupId) || good.groupId : "未分类";

                    return (
                      <article key={good.goodsId} className="release-item-card lobby-good-card">
                        <div className="lobby-good-left">
                          <input
                            type="checkbox"
                            className="lobby-good-check"
                            aria-label={`选择商品 ${good.name}`}
                            checked={selectedStockIds.includes(good.goodsId)}
                            onChange={() => toggleStockSelect(good.goodsId)}
                          />
                          <div className="lobby-good-thumb">
                            {good.mallImage?.url ? (
                              <img src={good.mallImage.url} alt={good.name} loading="lazy" />
                            ) : (
                              <ImageIcon size={20} aria-hidden="true" />
                            )}
                          </div>
                          <div className="lobby-good-info">
                            <div className="lobby-good-title-row">
                              <h4>{good.name}</h4>
                              <span className={`release-status-badge is-${statusMeta.tone}`}>
                                {statusMeta.label}
                              </span>
                              {renderPricePill(good.priceType, good.price)}
                              <span className="release-meta-chip">{groupName}</span>
                            </div>

                            <div className="lobby-good-meta-row">
                              <span className="lobby-id-pill">
                                商品 ID: {good.goodsId}
                                <button
                                  type="button"
                                  className="release-copy-btn"
                                  title="复制商品 ID"
                                  onClick={() => copyText(good.goodsId, `gid-${good.goodsId}`)}
                                >
                                  {copiedKey === `gid-${good.goodsId}` ? (
                                    <Check size={11} />
                                  ) : (
                                    <Copy size={11} />
                                  )}
                                </button>
                              </span>
                              <span>{formatLobbyPurchaseLimit(good.purchaseLimit)}</span>
                              {good.purchaseScene.length > 0 ? (
                                <span>{formatLobbyPurchaseScenes(good.purchaseScene)}</span>
                              ) : null}
                            </div>

                            {good.brief ? <p className="lobby-good-brief">{good.brief}</p> : null}

                            {good.command ? (
                              <div className="lobby-good-cmd">
                                <code>{good.command}</code>
                                <button
                                  type="button"
                                  className="release-copy-btn"
                                  title="复制实现指令"
                                  onClick={() => copyText(good.command, `cmd-${good.goodsId}`)}
                                >
                                  {copiedKey === `cmd-${good.goodsId}` ? (
                                    <Check size={11} />
                                  ) : (
                                    <Copy size={11} />
                                  )}
                                </button>
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="lobby-good-actions">
                          {actions.includes("edit") || actions.includes("re_edit") || actions.includes("update") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn"
                              disabled={isBusy}
                              onClick={() => void openEditGoodModal(good)}
                            >
                              <Pencil size={13} />
                              {actions.includes("re_edit")
                                ? "再次编辑"
                                : actions.includes("update")
                                  ? "更新"
                                  : "编辑"}
                            </button>
                          ) : null}

                          {actions.includes("view") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn"
                              disabled={isBusy}
                              onClick={() => void openDetailGoodModal(good)}
                            >
                              <Eye size={13} />
                              查看
                            </button>
                          ) : null}

                          {actions.includes("feedback") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn"
                              disabled={isBusy}
                              onClick={() =>
                                setFeedbackModal({ name: good.name, message: good.rejectMsg })
                              }
                            >
                              <AlertTriangle size={13} />
                              查看反馈
                            </button>
                          ) : null}

                          {actions.includes("self_test") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn"
                              disabled={isBusy}
                              onClick={() =>
                                void runGoodAction({
                                  action: "self_test",
                                  goodsIds: [good.goodsId],
                                  confirmMessage: `确认将商品「${good.name}」提交打包自测吗？`,
                                  successMessage: `「${good.name}」已提交自测`,
                                  busyKey: good.goodsId,
                                })
                              }
                            >
                              <FlaskConical size={13} />
                              自测
                            </button>
                          ) : null}

                          {actions.includes("cancel_self_test") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn"
                              disabled={isBusy}
                              onClick={() =>
                                void runGoodAction({
                                  action: "cancel_self_test",
                                  goodsIds: [good.goodsId],
                                  confirmMessage: `确认取消商品「${good.name}」的打包自测吗？`,
                                  successMessage: `已取消「${good.name}」自测`,
                                  busyKey: good.goodsId,
                                })
                              }
                            >
                              <RotateCcw size={13} />
                              取消自测
                            </button>
                          ) : null}

                          {actions.includes("reviewing") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn is-accent"
                              disabled={isBusy}
                              onClick={() =>
                                void runGoodAction({
                                  action: "reviewing",
                                  goodsIds: [good.goodsId],
                                  confirmMessage: `确认提交审核商品「${good.name}」吗？`,
                                  successMessage: `「${good.name}」已提交审核`,
                                  busyKey: good.goodsId,
                                })
                              }
                            >
                              <Send size={13} />
                              提交审核
                            </button>
                          ) : null}

                          {actions.includes("cancel_review") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn"
                              disabled={isBusy}
                              onClick={() =>
                                void runGoodAction({
                                  action: "cancel_review",
                                  goodsIds: [good.goodsId],
                                  confirmMessage: `确认撤销商品「${good.name}」的审核申请吗？`,
                                  successMessage: `已撤销「${good.name}」的审核`,
                                  busyKey: good.goodsId,
                                })
                              }
                            >
                              <RotateCcw size={13} />
                              撤销审核
                            </button>
                          ) : null}

                          {actions.includes("online") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn is-accent"
                              disabled={isBusy}
                              onClick={() =>
                                void runGoodAction({
                                  action: "online",
                                  goodsIds: [good.goodsId],
                                  confirmMessage: `确认将商品「${good.name}」更新到橱窗吗？`,
                                  successMessage: `「${good.name}」已更新到橱窗`,
                                  busyKey: good.goodsId,
                                })
                              }
                            >
                              <Store size={13} />
                              更新到橱窗
                            </button>
                          ) : null}

                          {actions.includes("offline") ? (
                            <button
                              type="button"
                              className="panel-tool release-act-btn is-danger"
                              disabled={isBusy || good.priceType === "gift"}
                              title={good.priceType === "gift" ? "承接礼包商品不支持下架" : undefined}
                              onClick={() =>
                                void runGoodAction({
                                  action: "offline",
                                  goodsIds: [good.goodsId],
                                  confirmMessage: `确认下架商品「${good.name}」吗？`,
                                  successMessage: `「${good.name}」已下架`,
                                  busyKey: good.goodsId,
                                })
                              }
                            >
                              下架
                            </button>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            /* SHOW-WINDOW TAB */
            <>
              <div className="release-toolbar-stack">
                <div className="release-toolbar-row">
                  <div className="release-type-bar" role="tablist" aria-label="橱窗分类筛选">
                    <span className="release-filter-label">橱窗分类</span>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={showGroupFilter === "all"}
                      className={`release-type-pill ${showGroupFilter === "all" ? "is-active" : ""}`}
                      onClick={() => setShowGroupFilter("all")}
                    >
                      <span>全部分类</span>
                      <em>{showDraftGoods.length}</em>
                    </button>
                    {(workspace?.groups || []).map((g) => {
                      const cnt = showDraftGoods.filter((item) => item.groupId === g.groupId).length;
                      return (
                        <button
                          key={g.groupId}
                          type="button"
                          role="tab"
                          aria-selected={showGroupFilter === g.groupId}
                          className={`release-type-pill ${
                            showGroupFilter === g.groupId ? "is-active" : ""
                          }`}
                          onClick={() => setShowGroupFilter(g.groupId)}
                        >
                          <span>{g.name}</span>
                          <em>{cnt}</em>
                        </button>
                      );
                    })}
                  </div>

                  <div className="lobby-batch-actions">
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={selectedShowIds.length === 0 || Boolean(busyActionId)}
                      onClick={handleBatchShowTakeoff}
                    >
                      下架选中 ({selectedShowIds.length})
                    </button>
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={savingShowWindow || showDraftGoods.length === 0}
                      onClick={() => void saveOrSubmitShowWindow("show_window_save")}
                    >
                      {savingShowWindow ? (
                        <Loader2 size={14} className="is-spinning" />
                      ) : (
                        <Save size={14} />
                      )}
                      {showDirty ? "保存修改*" : "保存排序"}
                    </button>
                    {workspace?.appointOnlineTime ? (
                      <button
                        type="button"
                        className="panel-tool primary-tool"
                        disabled={savingShowWindow}
                        onClick={() => void handleCancelAppoint()}
                      >
                        <CalendarClock size={14} />
                        取消定时更新
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="panel-tool primary-tool"
                        disabled={savingShowWindow || showDraftGoods.length === 0}
                        onClick={() =>
                          setAppointModal({
                            mode: "now",
                            appointTime: "",
                            submitting: false,
                            error: "",
                          })
                        }
                      >
                        <Store size={14} />
                        更新橱窗列表
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {filteredShowGoods.length === 0 ? (
                <div className="release-empty-state">
                  <LayoutGrid size={26} aria-hidden="true" />
                  <p>当前分类下暂无已上架的橱窗商品</p>
                </div>
              ) : (
                <div className="lobby-goods-list">
                  {filteredShowGoods.map((good) => {
                    const groupGoods = showDraftGoods
                      .filter((g) => g.groupId === good.groupId)
                      .sort((a, b) => a.order - b.order);
                    const idxInGroup = groupGoods.findIndex((g) => g.goodsId === good.goodsId);

                    return (
                      <article key={good.goodsId} className="release-item-card lobby-good-card">
                        <div className="lobby-good-left">
                          <input
                            type="checkbox"
                            className="lobby-good-check"
                            aria-label={`选择橱窗商品 ${good.name}`}
                            checked={selectedShowIds.includes(good.goodsId)}
                            onChange={() => toggleShowSelect(good.goodsId)}
                          />
                          <div className="lobby-order-box">
                            <button
                              type="button"
                              className="icon-button"
                              title="同分类上移"
                              disabled={idxInGroup <= 0}
                              onClick={() => moveShowGoodOrder(good, good.order - 1)}
                            >
                              <ArrowUp size={13} />
                            </button>
                            <span>#{good.order || idxInGroup + 1}</span>
                            <button
                              type="button"
                              className="icon-button"
                              title="同分类下移"
                              disabled={idxInGroup < 0 || idxInGroup >= groupGoods.length - 1}
                              onClick={() => moveShowGoodOrder(good, good.order + 1)}
                            >
                              <ArrowDown size={13} />
                            </button>
                          </div>
                          <div className="lobby-good-thumb">
                            {good.mallImage?.url ? (
                              <img src={good.mallImage.url} alt={good.name} loading="lazy" />
                            ) : (
                              <ImageIcon size={20} aria-hidden="true" />
                            )}
                          </div>
                          <div className="lobby-good-info">
                            <div className="lobby-good-title-row">
                              <h4>{good.name}</h4>
                              {renderPricePill(good.priceType, good.price)}
                            </div>
                            <div className="lobby-good-meta-row">
                              <span className="lobby-id-pill">商品 ID: {good.goodsId}</span>
                            </div>
                          </div>
                        </div>

                        <div className="lobby-good-actions">
                          <select
                            className="lobby-inline-select"
                            aria-label={`调整 ${good.name} 所属分类`}
                            value={good.groupId}
                            onChange={(e) => reassignShowGoodGroup(good, e.target.value)}
                          >
                            {!good.groupId ? <option value="">未分类</option> : null}
                            {(workspace?.groups || []).map((g) => (
                              <option key={g.groupId} value={g.groupId}>
                                {g.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="panel-tool release-act-btn"
                            onClick={() => void openDetailGoodModal(good)}
                          >
                            <Eye size={13} />
                            查看
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* CREATE / EDIT GOOD MODAL */}
      {editor ? (
        <div
          className="mailbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={editor.mode === "create" ? "添加联大商品" : "编辑联大商品"}
          onClick={(e) => {
            if (e.target === e.currentTarget && !editor.submitting) setEditor(null);
          }}
        >
          <div className="release-dialog lobby-editor-dialog">
            <header className="release-dialog-head">
              <h3>
                {editor.mode === "create"
                  ? "添加联大商品"
                  : `编辑联大商品 · ${editor.name || editor.goodId}`}
              </h3>
              <button
                type="button"
                className="icon-button"
                disabled={editor.submitting}
                onClick={() => setEditor(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              {editor.loading ? (
                <div className="release-empty-state">
                  <Loader2 size={22} className="is-spinning" />
                  <p>正在加载商品详情…</p>
                </div>
              ) : (
                <>
                  {editor.mode === "edit" ? (
                    <p className="release-hint-note">商品 ID：{editor.goodId}</p>
                  ) : null}

                  <div className="release-grid-2">
                    <label className="release-field">
                      <span>商品名称 *（{editor.name.length}/16）</span>
                      <input
                        type="text"
                        maxLength={16}
                        value={editor.name}
                        onChange={(e) =>
                          setEditor((p) => (p ? { ...p, name: e.target.value } : null))
                        }
                        placeholder="请输入商品名称，不超过 16 字"
                      />
                    </label>

                    <label className="release-field">
                      <span>商品分类 *</span>
                      <select
                        value={editor.groupId}
                        onChange={(e) =>
                          setEditor((p) => (p ? { ...p, groupId: e.target.value } : null))
                        }
                      >
                        <option value="">请选择商品分类</option>
                        {(workspace?.groups || []).map((g) => (
                          <option key={g.groupId} value={g.groupId}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <label className="release-field">
                    <span>商品简介 *（{editor.brief.length}/30）</span>
                    <input
                      type="text"
                      maxLength={30}
                      value={editor.brief}
                      onChange={(e) =>
                        setEditor((p) => (p ? { ...p, brief: e.target.value } : null))
                      }
                      placeholder="简短说明商品用途，不超过 30 字"
                    />
                  </label>

                  <div className="release-grid-2">
                    <div className="release-field">
                      <span>商品定价 *</span>
                      <div className="lobby-price-row">
                        <div className="release-seg-inline">
                          {consts.priceTypes.map((pt) => (
                            <button
                              key={pt.id}
                              type="button"
                              className={editor.priceType === pt.id ? "is-active" : ""}
                              onClick={() =>
                                setEditor((p) =>
                                  p
                                    ? {
                                        ...p,
                                        priceType: pt.id as LobbyGoodPriceType,
                                        price:
                                          pt.id === "free" || pt.id === "nosale"
                                            ? 0
                                            : p.price || 100,
                                      }
                                    : null,
                                )
                              }
                            >
                              {pt.title}
                            </button>
                          ))}
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={99999}
                          disabled={editor.priceType === "free" || editor.priceType === "nosale"}
                          value={editor.price}
                          onChange={(e) =>
                            setEditor((p) =>
                              p ? { ...p, price: Number(e.target.value) || 0 } : null,
                            )
                          }
                        />
                      </div>
                    </div>

                    <label className="release-field">
                      <span>
                        购买次数 *（-1 为不限次数{editor.mode === "edit" ? " · 编辑不可改" : ""}）
                      </span>
                      <input
                        type="number"
                        min={-1}
                        disabled={editor.mode === "edit"}
                        value={editor.purchaseLimit}
                        onChange={(e) =>
                          setEditor((p) =>
                            p ? { ...p, purchaseLimit: Math.trunc(Number(e.target.value)) } : null,
                          )
                        }
                      />
                    </label>
                  </div>

                  <div className="release-field">
                    <span>购买场景 *</span>
                    <div className="lobby-scene-checks">
                      {LOBBY_PURCHASE_SCENES.map((scene) => {
                        const checked = editor.purchaseScene.includes(scene.value);
                        return (
                          <label key={scene.value} className="lobby-scene-check">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setEditor((p) => {
                                  if (!p) return null;
                                  const next = e.target.checked
                                    ? [...p.purchaseScene, scene.value]
                                    : p.purchaseScene.filter((v) => v !== scene.value);
                                  return { ...p, purchaseScene: next };
                                })
                              }
                            />
                            <span>{scene.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="release-grid-2">
                    <label className="release-field">
                      <span>付费类型 *</span>
                      <select
                        value={editor.chargeType}
                        onChange={(e) =>
                          setEditor((p) => (p ? { ...p, chargeType: e.target.value } : null))
                        }
                      >
                        <option value="">请选择付费类型</option>
                        {consts.chargeTypes.map((ct) => (
                          <option key={ct.id} value={ct.id}>
                            {ct.id}（{ct.label}）
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="release-field">
                      <span>付费备注 *</span>
                      <input
                        type="text"
                        value={editor.chargeDesc}
                        onChange={(e) =>
                          setEditor((p) => (p ? { ...p, chargeDesc: e.target.value } : null))
                        }
                        placeholder="请输入付费备注说明"
                      />
                    </label>
                  </div>

                  <label className="release-field">
                    <span>实现指令 *（{editor.command.length}/500）</span>
                    <textarea
                      rows={4}
                      maxLength={500}
                      className="lobby-mono-textarea"
                      value={editor.command}
                      onChange={(e) =>
                        setEditor((p) => (p ? { ...p, command: e.target.value } : null))
                      }
                      placeholder="请输入玩家购买后执行的发货指令或参数配置"
                    />
                  </label>

                  <label className="release-field">
                    <span>详情信息 *</span>
                    <textarea
                      rows={4}
                      value={editor.info}
                      onChange={(e) =>
                        setEditor((p) => (p ? { ...p, info: e.target.value } : null))
                      }
                      placeholder="请输入商品详细说明"
                    />
                  </label>

                  <div className="release-field">
                    <span>商品图片（封面 250×250 必填，轮播图 400×225 选填）</span>
                    <div className="lobby-image-grid">
                      {(
                        [
                          { key: "mallImage", label: "商品封面 *", spec: "250×250", width: 250, height: 250 },
                          { key: "slider1", label: "轮播图 1", spec: "400×225", width: 400, height: 225 },
                          { key: "slider2", label: "轮播图 2", spec: "400×225", width: 400, height: 225 },
                          { key: "slider3", label: "轮播图 3", spec: "400×225", width: 400, height: 225 },
                        ] as const
                      ).map((slotDef) => {
                        const slot = editor[slotDef.key];
                        return (
                          <div key={slotDef.key} className="lobby-image-slot">
                            <div className="lobby-image-preview">
                              {slot.uploading ? (
                                <Loader2 size={20} className="is-spinning" />
                              ) : slot.previewUrl ? (
                                <img src={slot.previewUrl} alt={slotDef.label} />
                              ) : (
                                <ImageIcon size={20} aria-hidden="true" />
                              )}
                            </div>
                            <div className="lobby-image-meta">
                              <strong>{slotDef.label}</strong>
                              <small>{slotDef.spec}</small>
                            </div>
                            <label className="panel-tool lobby-upload-btn">
                              <Upload size={12} />
                              {slot.previewUrl ? "更换 / 裁剪" : "上传 / 裁剪"}
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                hidden
                                disabled={slot.uploading || editor.submitting}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = "";
                                  if (!f) return;
                                  setCropTask({
                                    slotKey: slotDef.key,
                                    file: f,
                                    title: `裁剪${slotDef.label.replace(/\s*\*/, "")}`,
                                    width: slotDef.width,
                                    height: slotDef.height,
                                  });
                                }}
                              />
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {editor.error ? <p className="release-form-error">{editor.error}</p> : null}

                  <div className="release-dialog-foot">
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={editor.submitting}
                      onClick={() => setEditor(null)}
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      className="panel-tool primary-tool"
                      disabled={editor.submitting}
                      onClick={() => void handleSubmitEditor()}
                    >
                      {editor.submitting ? (
                        <Loader2 size={14} className="is-spinning" />
                      ) : (
                        <Save size={14} />
                      )}
                      {editor.mode === "create" ? "保存并创建" : "保存修改"}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* GOOD READ-ONLY DETAIL MODAL */}
      {detailModal ? (
        <div
          className="mailbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="联大商品详情"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailModal(null);
          }}
        >
          <div className="release-dialog lobby-editor-dialog">
            <header className="release-dialog-head">
              <h3>商品详情 · {detailModal.good?.name || "加载中"}</h3>
              <button
                type="button"
                className="icon-button"
                onClick={() => setDetailModal(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              {detailModal.loading ? (
                <div className="release-empty-state">
                  <Loader2 size={22} className="is-spinning" />
                  <p>正在加载商品详情…</p>
                </div>
              ) : detailModal.good ? (
                <>
                  {detailModal.error ? (
                    <p className="release-form-error">{detailModal.error}</p>
                  ) : null}
                  <dl className="lobby-detail-grid">
                    <div>
                      <dt>商品 ID</dt>
                      <dd>{detailModal.good.goodsId}</dd>
                    </div>
                    <div>
                      <dt>商品定价</dt>
                      <dd>
                        {formatLobbyPriceType(detailModal.good.priceType)} {detailModal.good.price}
                      </dd>
                    </div>
                    <div>
                      <dt>商品分类</dt>
                      <dd>
                        {groupNameMap.get(detailModal.good.groupId) ||
                          detailModal.good.groupId ||
                          "未分类"}
                      </dd>
                    </div>
                    <div>
                      <dt>购买次数</dt>
                      <dd>{formatLobbyPurchaseLimit(detailModal.good.purchaseLimit)}</dd>
                    </div>
                    <div>
                      <dt>购买场景</dt>
                      <dd>{formatLobbyPurchaseScenes(detailModal.good.purchaseScene)}</dd>
                    </div>
                    <div>
                      <dt>付费类型</dt>
                      <dd>{formatLobbyChargeType(detailModal.good.chargeType)}</dd>
                    </div>
                  </dl>

                  {detailModal.good.brief ? (
                    <div className="release-field">
                      <span>商品简介</span>
                      <p className="lobby-detail-text">{detailModal.good.brief}</p>
                    </div>
                  ) : null}

                  {detailModal.good.chargeDesc ? (
                    <div className="release-field">
                      <span>付费备注</span>
                      <p className="lobby-detail-text">{detailModal.good.chargeDesc}</p>
                    </div>
                  ) : null}

                  <div className="release-field">
                    <span>实现指令</span>
                    <pre className="lobby-detail-code">{detailModal.good.command || "（空）"}</pre>
                  </div>

                  <div className="release-field">
                    <span>详情信息</span>
                    <p className="lobby-detail-text">{detailModal.good.info || "（空）"}</p>
                  </div>

                  <div className="lobby-image-grid">
                    {[
                      { label: "商品封面", img: detailModal.good.mallImage },
                      { label: "轮播图 1", img: detailModal.good.slider1 },
                      { label: "轮播图 2", img: detailModal.good.slider2 },
                      { label: "轮播图 3", img: detailModal.good.slider3 },
                    ]
                      .filter((x) => Boolean(x.img?.url))
                      .map((item) => (
                        <div key={item.label} className="lobby-image-slot">
                          <div className="lobby-image-preview">
                            <img src={item.img!.url} alt={item.label} />
                          </div>
                          <div className="lobby-image-meta">
                            <strong>{item.label}</strong>
                          </div>
                        </div>
                      ))}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* GROUP EDITOR MODAL */}
      {groupModal ? (
        <div
          className="mailbox-backdrop is-nested"
          role="dialog"
          aria-modal="true"
          aria-label="编辑联大商品分类"
          onClick={(e) => {
            if (e.target === e.currentTarget && !groupModal.submitting) setGroupModal(null);
          }}
        >
          <div className="release-dialog">
            <header className="release-dialog-head">
              <h3>商品分类编辑</h3>
              <button
                type="button"
                className="icon-button"
                disabled={groupModal.submitting}
                onClick={() => setGroupModal(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              <p className="release-hint-note">支持新增、重命名、调整排序与删除空分类。</p>
              <div className="lobby-group-editor-list">
                {groupModal.rows.map((row, index) => (
                  <div key={row.localKey} className="lobby-group-editor-row">
                    <button
                      type="button"
                      className="icon-button"
                      disabled={index === 0 || groupModal.submitting}
                      title="上移"
                      onClick={() =>
                        setGroupModal((p) => {
                          if (!p || index === 0) return p;
                          const rows = [...p.rows];
                          [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]];
                          return { ...p, rows };
                        })
                      }
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      disabled={index === groupModal.rows.length - 1 || groupModal.submitting}
                      title="下移"
                      onClick={() =>
                        setGroupModal((p) => {
                          if (!p || index >= p.rows.length - 1) return p;
                          const rows = [...p.rows];
                          [rows[index + 1], rows[index]] = [rows[index], rows[index + 1]];
                          return { ...p, rows };
                        })
                      }
                    >
                      <ArrowDown size={13} />
                    </button>
                    <input
                      type="text"
                      maxLength={16}
                      value={row.name}
                      disabled={groupModal.submitting}
                      placeholder="输入分类名称（不超过 16 字）"
                      onChange={(e) =>
                        setGroupModal((p) =>
                          p
                            ? {
                                ...p,
                                rows: p.rows.map((item, i) =>
                                  i === index ? { ...item, name: e.target.value } : item,
                                ),
                              }
                            : null,
                        )
                      }
                    />
                    <button
                      type="button"
                      className="icon-button"
                      disabled={!row.deletable || groupModal.submitting}
                      title={row.deletable ? "删除分类" : "该分类下仍有商品，暂不可删除"}
                      onClick={() =>
                        setGroupModal((p) =>
                          p ? { ...p, rows: p.rows.filter((_, i) => i !== index) } : null,
                        )
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="panel-tool"
                disabled={groupModal.submitting}
                onClick={() =>
                  setGroupModal((p) =>
                    p
                      ? {
                          ...p,
                          rows: [
                            ...p.rows,
                            {
                              localKey: `new-${Date.now()}-${p.rows.length}`,
                              groupId: "",
                              name: "",
                              deletable: true,
                            },
                          ],
                        }
                      : null,
                  )
                }
              >
                <Plus size={14} />
                新增分类
              </button>
              {groupModal.error ? <p className="release-form-error">{groupModal.error}</p> : null}
              <div className="release-dialog-foot">
                <button
                  type="button"
                  className="panel-tool"
                  disabled={groupModal.submitting}
                  onClick={() => setGroupModal(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="panel-tool primary-tool"
                  disabled={groupModal.submitting}
                  onClick={() => void submitGroupModal()}
                >
                  {groupModal.submitting ? <Loader2 size={14} className="is-spinning" /> : null}
                  保存分类
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* UPDATE / APPOINT SHOW-WINDOW MODAL */}
      {appointModal ? (
        <div
          className="mailbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="更新橱窗列表"
          onClick={(e) => {
            if (e.target === e.currentTarget && !appointModal.submitting) setAppointModal(null);
          }}
        >
          <div className="release-dialog">
            <header className="release-dialog-head">
              <h3>更新橱窗列表</h3>
              <button
                type="button"
                className="icon-button"
                disabled={appointModal.submitting}
                onClick={() => setAppointModal(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              <div className="release-field">
                <span>上架方式</span>
                <div className="release-seg-inline">
                  <button
                    type="button"
                    className={appointModal.mode === "now" ? "is-active" : ""}
                    onClick={() =>
                      setAppointModal((p) => (p ? { ...p, mode: "now", error: "" } : null))
                    }
                  >
                    现在上架
                  </button>
                  <button
                    type="button"
                    className={appointModal.mode === "schedule" ? "is-active" : ""}
                    onClick={() =>
                      setAppointModal((p) => (p ? { ...p, mode: "schedule", error: "" } : null))
                    }
                  >
                    定时上架
                  </button>
                </div>
              </div>

              {appointModal.mode === "now" ? (
                <p className="release-hint-note">
                  提交后将立即按当前分类与排序更新线上客户端橱窗商品，请确认商品配置无误。
                </p>
              ) : (
                <label className="release-field">
                  <span>定时上架时间（北京时间）</span>
                  <input
                    type="datetime-local"
                    value={appointModal.appointTime}
                    onChange={(e) =>
                      setAppointModal((p) => (p ? { ...p, appointTime: e.target.value } : null))
                    }
                  />
                </label>
              )}

              {appointModal.error ? (
                <p className="release-form-error">{appointModal.error}</p>
              ) : null}

              <div className="release-dialog-foot">
                <button
                  type="button"
                  className="panel-tool"
                  disabled={appointModal.submitting}
                  onClick={() => setAppointModal(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="panel-tool primary-tool"
                  disabled={appointModal.submitting}
                  onClick={() => void handleConfirmAppointModal()}
                >
                  {appointModal.submitting ? <Loader2 size={14} className="is-spinning" /> : null}
                  {appointModal.mode === "schedule" ? "确认定时上架" : "确认现在上架"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* REJECT FEEDBACK MODAL */}
      {feedbackModal ? (
        <div
          className="mailbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="商品审核意见"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFeedbackModal(null);
          }}
        >
          <div className="release-dialog">
            <header className="release-dialog-head">
              <h3>审核意见 · {feedbackModal.name}</h3>
              <button
                type="button"
                className="icon-button"
                onClick={() => setFeedbackModal(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              <p className="lobby-detail-text">{feedbackModal.message}</p>
              <div className="release-dialog-foot">
                <button
                  type="button"
                  className="panel-tool primary-tool"
                  onClick={() => setFeedbackModal(null)}
                >
                  我知道了
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {cropTask ? (
        <ImageCropperModal
          file={cropTask.file}
          title={cropTask.title}
          targetWidth={cropTask.width}
          targetHeight={cropTask.height}
          onCancel={() => setCropTask(null)}
          onConfirm={(croppedFile) => {
            const slotKey = cropTask.slotKey;
            setCropTask(null);
            void handleEditorImageUpload(slotKey, croppedFile);
          }}
        />
      ) : null}

      {toastMsg ? (
        <div className="selftest-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      ) : null}
    </Panel>
  );
}
