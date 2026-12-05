import type { NetEaseFileInfoDTO, WorkItemStatus } from "./mcdev-release-types";

export interface LobbyGoodsSummaryItem {
  itemId: string;
  itemName: string;
  onlineCount: number;
  totalCount: number;
  stockCount: number;
  isTop: boolean;
  workStatus: WorkItemStatus;
  rawWorkStatus: string;
  weakOffline: boolean;
  priType: number;
  sortTimestampMs: number;
}

function compareNumericIdDesc(a: string, b: string): number {
  const sa = String(a || "").trim();
  const sb = String(b || "").trim();
  if (/^\d+$/.test(sa) && /^\d+$/.test(sb)) {
    if (sa.length !== sb.length) return sb.length - sa.length;
    return sb.localeCompare(sa);
  }
  return sb.localeCompare(sa);
}

export function sortLobbySummaryByDateDesc<
  T extends Pick<LobbyGoodsSummaryItem, "itemId" | "sortTimestampMs">,
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const dt = (b.sortTimestampMs || 0) - (a.sortTimestampMs || 0);
    if (dt !== 0) return dt;
    return compareNumericIdDesc(a.itemId, b.itemId);
  });
}

export function isActiveLobbySummaryWork(
  item: Pick<LobbyGoodsSummaryItem, "workStatus" | "weakOffline" | "totalCount">,
): boolean {
  if (item.weakOffline || item.totalCount <= 0) return false;
  return (
    item.workStatus === "online" ||
    item.workStatus === "reviewing" ||
    item.workStatus === "updating" ||
    item.workStatus === "online_preparing" ||
    item.workStatus === "testing" ||
    item.workStatus === "test_passed" ||
    item.workStatus === "approved" ||
    item.workStatus === "preparing"
  );
}

export interface LobbyGoodGroup {
  groupId: string;
  name: string;
  deletable: boolean;
}

export interface LobbyGoodImageRef {
  url: string;
  title: string;
}

export type LobbyGoodPriceType = "diamond" | "free" | "nosale" | "point" | "gift";

export type LobbyGoodStatus =
  | "init"
  | "preparing"
  | "reviewing"
  | "accept"
  | "reject"
  | "online"
  | "self_test"
  | "self_test_prepare"
  | "online_preparing"
  | "appoint_online"
  | "submitted"
  | string;

export interface LobbyGoodItem {
  goodsId: string;
  name: string;
  brief: string;
  price: number;
  priceType: LobbyGoodPriceType;
  status: LobbyGoodStatus;
  groupId: string;
  order: number;
  purchaseLimit: number;
  purchaseScene: number[];
  chargeType: string;
  chargeDesc: string;
  command: string;
  info: string;
  rejectMsg: string;
  mallImage: LobbyGoodImageRef | null;
  slider1: LobbyGoodImageRef | null;
  slider2: LobbyGoodImageRef | null;
  slider3: LobbyGoodImageRef | null;
}

export interface LobbyGoodPriceTypeOption {
  id: string;
  title: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}

export interface LobbyGoodsConsts {
  chargeTypes: Array<{ id: string; label: string }>;
  priceTypes: LobbyGoodPriceTypeOption[];
}

export interface LobbyGoodsWorkspaceData {
  itemId: string;
  groups: LobbyGoodGroup[];
  stockGoods: LobbyGoodItem[];
  showWindowGoods: LobbyGoodItem[];
  appointOnlineTime: string | null;
}

export interface LobbyGoodImageUploadInput {
  fileInfo: NetEaseFileInfoDTO;
  title: string;
}

export interface LobbyGoodFormInput {
  name: string;
  brief: string;
  command: string;
  price: number;
  priceType: LobbyGoodPriceType;
  purchaseLimit: number;
  purchaseScene: number[];
  groupId: string;
  chargeType: string;
  chargeDesc: string;
  info: string;
  mallImage?: LobbyGoodImageUploadInput | null;
  slider1?: LobbyGoodImageUploadInput | null;
  slider2?: LobbyGoodImageUploadInput | null;
  slider3?: LobbyGoodImageUploadInput | null;
}

export const LOBBY_PURCHASE_SCENES: Array<{ value: number; label: string; shortLabel: string }> = [
  { value: 2, label: "游戏内道具橱窗可见", shortLabel: "游戏内橱窗" },
  { value: 1, label: "资源中心联机大厅道具橱窗可见", shortLabel: "大厅橱窗" },
];

export const LOBBY_PRICE_TYPE_LABELS: Record<string, string> = {
  diamond: "钻石",
  free: "免费",
  nosale: "非卖品",
  point: "绿宝石",
  gift: "承接礼包",
};

export const LOBBY_CHARGE_TYPE_LABELS: Record<string, string> = {
  mods: "功能模组",
  "texture packs": "材质模组",
  "skin packs": "皮肤模组",
  "mash-up packs": "玩法包",
  "gift packs": "礼包",
  worlds: "地图模组",
  "shader packs": "光影模组",
  "add on": "功能玩法",
  plugins: "插件",
  "server rent": "租赁服",
  "multiplayer world": "多人游戏",
  "multiplayer world commodity": "多人玩法商品",
  "server commodity": "网络游戏商品",
  "live broadcast": "直播内容",
};

export const LOBBY_DEFAULT_CHARGE_TYPES: string[] = [
  "multiplayer world commodity",
  "mods",
  "worlds",
  "skin packs",
  "texture packs",
  "mash-up packs",
  "gift packs",
  "add on",
  "plugins",
];

export const LOBBY_DEFAULT_PRICE_TYPES: LobbyGoodPriceTypeOption[] = [
  { id: "diamond", title: "钻石", min: 0, max: 99999, step: 10 },
  { id: "free", title: "免费", min: 0, max: 0, step: 10 },
  { id: "nosale", title: "非卖品", min: 0, max: 0, step: 10 },
];

export function formatLobbyChargeType(chargeType: string): string {
  const key = String(chargeType || "").trim();
  if (!key) return "未设置";
  return LOBBY_CHARGE_TYPE_LABELS[key] || key;
}

export function formatLobbyPriceType(priceType: string): string {
  const key = String(priceType || "").trim();
  return LOBBY_PRICE_TYPE_LABELS[key] || key || "钻石";
}

export function formatLobbyPurchaseScenes(scenes: number[]): string {
  if (!Array.isArray(scenes) || scenes.length === 0) return "未配置";
  return scenes
    .map((val) => LOBBY_PURCHASE_SCENES.find((s) => s.value === val)?.label || `场景 ${val}`)
    .join("、");
}

export function formatLobbyPurchaseLimit(limit: number): string {
  if (!Number.isFinite(limit) || limit < 0) return "不限次数";
  return `限购 ${Math.trunc(limit)} 次`;
}

export function normalizeLobbyGoodStatus(raw: unknown, inShowWindow = false): string {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!s) return inShowWindow ? "online" : "unknown";
  if (s === "online" || s === "published" || s === "on_shelf") return "online";
  if (s === "submitted") return "submitted";
  if (s === "accept" || s === "accepted" || s === "approved" || s === "pass" || s === "passed") {
    return "accept";
  }
  if (s === "reviewing" || s === "in_review" || s === "auditing") return "reviewing";
  if (s === "reject" || s === "rejected") return "reject";
  if (s === "init" || s === "draft" || s === "unpublish") return "init";
  if (s === "self_test" || s === "self_test_prepare") return s;
  if (s === "preparing" || s === "online_preparing" || s === "appoint_online") return s;
  return s;
}

export function getLobbyGoodStatusMeta(status: string): {
  label: string;
  tone: "ok" | "info" | "warn" | "danger" | "muted";
} {
  switch (normalizeLobbyGoodStatus(status)) {
    case "online":
    case "submitted":
      return { label: "已上架", tone: "ok" };
    case "accept":
      return { label: "已审核-通过", tone: "ok" };
    case "reviewing":
      return { label: "审核中", tone: "info" };
    case "self_test":
      return { label: "已发布自测环境", tone: "info" };
    case "appoint_online":
      return { label: "定时上架中", tone: "info" };
    case "preparing":
    case "self_test_prepare":
    case "online_preparing":
      return { label: "系统处理中", tone: "warn" };
    case "reject":
      return { label: "已审核-未通过", tone: "danger" };
    case "init":
      return { label: "待提交审核", tone: "muted" };
    case "unknown":
      return { label: "未知状态", tone: "muted" };
    default:
      return { label: status || "未知状态", tone: "muted" };
  }
}

export type LobbyGoodRowAction =
  | "edit"
  | "re_edit"
  | "update"
  | "view"
  | "feedback"
  | "reviewing"
  | "cancel_review"
  | "self_test"
  | "cancel_self_test"
  | "online"
  | "offline";

export function getLobbyGoodRowActions(item: Pick<LobbyGoodItem, "status" | "rejectMsg">): LobbyGoodRowAction[] {
  const actions: LobbyGoodRowAction[] = [];
  const s = String(item.status || "").trim();

  if (s === "init") {
    actions.push("edit", "reviewing", "self_test");
  } else if (s === "reject") {
    actions.push("re_edit");
    if (item.rejectMsg.trim()) actions.push("feedback");
  } else if (s === "reviewing") {
    actions.push("cancel_review");
  } else if (s === "self_test" || s === "self_test_prepare") {
    actions.push("cancel_self_test");
  } else if (s === "accept") {
    actions.push("edit", "online");
  } else if (s === "online") {
    actions.push("offline", "update", "view");
  } else if (s === "submitted") {
    actions.push("view");
  }

  return actions;
}

export function validateLobbyGoodForm(
  form: LobbyGoodFormInput,
  options: { isCreate: boolean; hasExistingMallImage?: boolean },
): string {
  const name = form.name.trim();
  if (!name) return "请输入商品名称";
  if (name.length > 16) return "商品名称不能超过 16 个字符";

  const brief = form.brief.trim();
  if (!brief) return "请输入商品简介";
  if (brief.length > 30) return "商品简介不能超过 30 个字符";

  if (!Number.isFinite(form.price) || form.price < 0 || form.price > 99999) {
    return "商品定价须在 0–99999 之间";
  }
  if (form.priceType === "diamond" && form.price <= 0) {
    return "钻石商品定价须大于 0";
  }

  if (!Number.isFinite(form.purchaseLimit) || form.purchaseLimit < -1) {
    return "购买次数须为 -1（不限）或非负整数";
  }

  if (!Array.isArray(form.purchaseScene) || form.purchaseScene.length === 0) {
    return "请选择至少一个购买场景";
  }

  if (!form.groupId.trim()) return "请选择商品分类";
  if (!form.chargeType.trim()) return "请选择付费类型";
  if (!form.chargeDesc.trim()) return "请输入付费备注";

  const command = form.command.trim();
  if (!command) return "请输入实现指令";
  if (command.length > 500) return "实现指令不能超过 500 个字符";

  if (!form.info.trim()) return "请输入详情信息";

  if (options.isCreate && !form.mallImage && !options.hasExistingMallImage) {
    return "请上传商品封面图片（250×250）";
  }

  return "";
}

function serializeUploadedGoodImage(img: LobbyGoodImageUploadInput | null | undefined) {
  if (!img?.fileInfo?.body || !img.fileInfo.sign) return undefined;
  return {
    body: img.fileInfo.body,
    file_type: img.fileInfo.file_type || "image",
    sign: img.fileInfo.sign,
    title: img.title || "image.png",
  };
}

/**
 * Build the exact JSON body expected by NetEase:
 *   - Create: POST goods/pe/{itemId}/
 *   - Update: PUT  goods/pe/{itemId}/gid/{goodId}
 * Mirrors mcdev.webapp.163.com `pe_commodity_lobby_edit` (`postForm`).
 */
export function buildLobbyGoodPayload(form: LobbyGoodFormInput): Record<string, unknown> {
  const isZeroPriceType = form.priceType === "free" || form.priceType === "nosale";
  const normalizedPrice = isZeroPriceType
    ? 0
    : Math.max(0, Math.min(99999, Math.round(Number(form.price) || 0)));

  const normalizedScenes = Array.from(
    new Set(
      (form.purchaseScene || [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  );

  const payload: Record<string, unknown> = {
    name: form.name.trim(),
    brief: form.brief.trim(),
    command: form.command.trim(),
    price: normalizedPrice,
    price_type: form.priceType || "free",
    purchase_limit: Math.max(-1, Math.trunc(Number(form.purchaseLimit ?? -1))),
    purchase_scene: normalizedScenes,
    group_id: form.groupId.trim(),
    charge_type: form.chargeType.trim(),
    charge_desc: form.chargeDesc.trim(),
    info: form.info.trim(),
  };

  const mallImage = serializeUploadedGoodImage(form.mallImage);
  const slider1 = serializeUploadedGoodImage(form.slider1);
  const slider2 = serializeUploadedGoodImage(form.slider2);
  const slider3 = serializeUploadedGoodImage(form.slider3);

  if (mallImage) payload.mall_image = mallImage;
  if (slider1) payload.slider1 = slider1;
  if (slider2) payload.slider2 = slider2;
  if (slider3) payload.slider3 = slider3;

  return payload;
}
