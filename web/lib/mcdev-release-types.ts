import type { SelfTestBuildResult, SelfTestPackageKind } from "./selftest-types";

export type WorkItemStatus =
  | "draft"
  | "preparing"
  | "testing"
  | "test_passed"
  | "test_failed"
  | "reviewing"
  | "rejected"
  | "approved"
  | "online_preparing"
  | "online"
  | "offline"
  | "system_offline"
  | "updating"
  | "deleted"
  | "unknown";

export type WorkItemAction =
  | "edit"
  | "apply_self_test"
  | "cancel_self_test"
  | "apply_review"
  | "cancel_review"
  | "urge_review"
  | "online"
  | "appoint_online"
  | "change_price"
  | "view_feedback"
  | "delete";

export interface WorkStatusMeta {
  key: WorkItemStatus;
  label: string;
  tone: "neutral" | "info" | "warning" | "success" | "danger";
}

export const WORK_STATUS_META: Record<WorkItemStatus, WorkStatusMeta> = {
  draft: { key: "draft", label: "待提交审核", tone: "neutral" },
  preparing: { key: "preparing", label: "系统准备中", tone: "info" },
  testing: { key: "testing", label: "自测中", tone: "info" },
  test_passed: { key: "test_passed", label: "自测通过", tone: "success" },
  test_failed: { key: "test_failed", label: "自测未通过", tone: "danger" },
  reviewing: { key: "reviewing", label: "审核中", tone: "warning" },
  rejected: { key: "rejected", label: "审核未通过", tone: "danger" },
  approved: { key: "approved", label: "待上架", tone: "info" },
  online_preparing: { key: "online_preparing", label: "定时上架中", tone: "info" },
  online: { key: "online", label: "已上架", tone: "success" },
  offline: { key: "offline", label: "已下架", tone: "neutral" },
  system_offline: { key: "system_offline", label: "系统下架", tone: "danger" },
  updating: { key: "updating", label: "更新审核中", tone: "warning" },
  deleted: { key: "deleted", label: "已删除", tone: "neutral" },
  unknown: { key: "unknown", label: "其他状态", tone: "neutral" },
};

export interface PeCommonOption {
  id: number;
  title: string;
}

export interface PeModSecondTypeOption {
  id: number;
  title: string;
  fileType: string;
  fpType: string;
  modVersion: boolean;
}

export interface PeChannelDef {
  id: number;
  title: string;
  width: number;
  height: number;
  version: number;
  vipOnly: boolean;
}

export interface PeRecommendTagGroup {
  gameplay: PeCommonOption[];
  theme: PeCommonOption[];
}

export const PE_PRI_TYPE_FALLBACK: PeCommonOption[] = [
  { id: 1, title: "地图" },
  { id: 2, title: "模组 (add_ons)" },
  { id: 3, title: "材质光影" },
  { id: 4, title: "皮肤" },
  { id: 5, title: "礼包" },
  { id: 6, title: "联机大厅" },
  { id: 7, title: "个性化" },
  { id: 9, title: "前置模组" },
];

export const PE_PRI_TYPE_LOBBY = 6;
export const PE_PRI_TYPE_ADDON = 2;
export const PE_PRI_TYPE_PREREQUISITE = 9;
export const PE_VIDEO_COVER_CHANNEL_ID = 7;
export const PE_RECOMMEND_TAG_MAX = 3;

export const EMERALD_PRICE_REJECTED_MESSAGE =
  "该作品当前为绿宝石定价，已停止提交，请先修改定价类型再保存。";

export type NetEasePriceType = "free" | "diamond" | "point";

export interface DiamondTierOption {
  rank: number;
  price: number;
  label: string;
}

export const DIAMOND_PRICE_TIERS: DiamondTierOption[] = [
  { rank: 0, price: 300, label: "300 钻石" },
  { rank: 1, price: 600, label: "600 钻石" },
  { rank: 2, price: 1000, label: "1000 钻石" },
  { rank: 3, price: 2000, label: "2000 钻石" },
  { rank: 4, price: 5000, label: "5000 钻石" },
  { rank: 5, price: 10000, label: "10000 钻石" },
  { rank: 6, price: 20000, label: "20000 钻石" },
];

export const VALID_DIAMOND_RANKS = new Set(DIAMOND_PRICE_TIERS.map((t) => t.rank));

export interface NetEaseFileInfoDTO {
  body: string;
  file_type: string;
  sign: string;
}

export interface UploadedNetEaseFile {
  fileInfo: NetEaseFileInfoDTO;
  url: string;
  fileName: string;
  size: number;
}

export interface ReleaseResourceItem {
  itemId: string;
  itemName: string;
  status: WorkItemStatus;
  rawStatus: string;
  itemRealStatus: number;
  priType: number;
  subType: number;
  priceType: string;
  price: number;
  priceRank: number;
  createTime: string;
  applyReviewTime: string;
  applyReviewTimestampMs: number | null;
  onlineTime: string;
  weakOffline: boolean;
  weakOfflineReason: string;
  isOriginal: boolean;
  syncPcFlag: boolean;
  isSync: boolean;
  syncItemStatus: string;
  modCode: string;
  itemVersion: string;
  coverUrl: string;
}

export interface ReleaseSyncItemInfo {
  itemId: string;
  itemName: string;
  status: WorkItemStatus;
  rawStatus: string;
  priType: number;
  subType: number;
  availableScope: string;
  includeMap: boolean;
  brief: string;
  info: string;
  tags: number[];
  channels: ReleaseResourceChannel[];
  weakOffline: boolean;
  weakOfflineReason: string;
}

export interface PcScopeOption {
  id: string;
  title: string;
}

export interface ReleaseResourceFile {
  resId: string;
  resName: string;
  resUrl: string;
  cdnUrl: string;
  resSize: number;
  resMd5: string;
  resTime: string;
  addVersion?: boolean;
  fileInfo?: NetEaseFileInfoDTO;
}

export interface ReleaseResourceChannel {
  channelId: number;
  channelUrl: string;
  version: number;
  fileInfo?: NetEaseFileInfoDTO;
}

export interface ReleaseVideoItem {
  url: string;
  cover: string;
  size: number;
  fileInfo?: NetEaseFileInfoDTO;
  coverFileInfo?: NetEaseFileInfoDTO;
}

export interface ReleaseDiscountConfig {
  percent: number;
  beginDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isActivityDiscount?: boolean;
}

export interface ReleaseModOption {
  itemId: string;
  itemName: string;
  priType?: number;
  status?: string;
}

export interface ReleaseLobbySettings {
  lobbyMinNum: number;
  lobbyMaxNum: number;
  lobbyForceMaxNum: number;
  lobbyTags: number[];
  isLobbyCompetitive: boolean;
  isAsymmetric: boolean;
  lobbyCamps: string[];
  lobbyPlayerNum: number;
  lobbyNormalMode: boolean;
  lobbyReconnectTime: number;
}

export interface ReleaseResourceDetail {
  itemId: string;
  itemName: string;
  modCode: string;
  itemVersion: string;
  status: WorkItemStatus;
  rawStatus: string;
  applyReviewTime: string;
  applyReviewTimestampMs: number | null;
  priType: number;
  subType: number;
  modSecondType: number;
  modVersion: string;
  recommendTags: number[];
  tags: string[];
  brief: string;
  info: string;
  peGameIntroduction: string;
  updateSummary: string;
  currentChangeLog: string;
  activityDesc: string;
  isOriginal: boolean;
  corpProofImages: string[];
  isDomainServerItem: boolean;
  syncPcFlag: boolean;
  isSync: boolean;
  isSuitablePc: boolean;
  canSynchronizePcOld: boolean;
  syncItemInfo: ReleaseSyncItemInfo | null;
  peIsAddPlayPlan: boolean;
  mountCallEnabled: boolean;
  weakOffline: boolean;
  weakOfflineReason: string;
  priceType: NetEasePriceType;
  price: number;
  priceRank: number;
  discounts: ReleaseDiscountConfig[];
  isRelatedMod: boolean;
  relatedIsMaster: boolean;
  relatedItemId: string;
  relatedItemName: string;
  prerequisiteItems: ReleaseModOption[];
  lobby: ReleaseLobbySettings;
  resList: ReleaseResourceFile[];
  channels: ReleaseResourceChannel[];
  videos: ReleaseVideoItem[];
  raw: Record<string, unknown>;
}

export interface ReleaseFeedbackItem {
  feedback: string;
  richFeedback: string;
  opTime: string;
}

export interface ReleaseConstsData {
  priTypes: PeCommonOption[];
  subTypesByPriType: Record<number, PeCommonOption[]>;
  modSecondTypes: PeModSecondTypeOption[];
  modVersions: string[];
  recommendTags: PeRecommendTagGroup;
  lobbyTags: PeCommonOption[];
  peImageChannels: PeChannelDef[];
  itemTagLimit: number;
  tags: Array<{ id: string; name: string }>;
  // PC sync constants (for sync_pc_flag === true)
  pcPriTypes: PeCommonOption[];
  pcSubTypesByPriType: Record<number, PeCommonOption[]>;
  pcAvailableScopes: PcScopeOption[];
  pcTags: PeCommonOption[];
  pcImageChannels: PeChannelDef[];
}

export interface SelfTestUploadHandoff {
  build: SelfTestBuildResult;
  mode: "update" | "create";
  nonce: number;
}

export interface PeWorkValidationInput {
  itemName: string;
  priType: number;
  subType: number;
  modSecondType: number;
  modVersion: string;
  requiresModVersion: boolean;
  availableSubTypesCount: number;
  availableModSecondTypesCount: number;
  tags: string[];
  recommendTags: number[];
  gameplayTagIds: number[];
  themeTagIds: number[];
  peDetail: string;
  hasResource: boolean;
  priceType: NetEasePriceType;
  priceRank: number;
  requiredChannelIds: number[];
  filledChannelIds: number[];
  skipUntouchedChannels: boolean;
  hasVideo: boolean;
  lobby: ReleaseLobbySettings;
}

export function normalizeWorkStatus(raw: unknown): WorkItemStatus {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!s) return "unknown";
  if (s === "draft" || s === "unpublish" || s === "init" || s === "new" || s === "saved" || s === "wait_review") {
    return "draft";
  }
  if (
    s === "online_preparing" ||
    s === "appoint_online" ||
    s === "appoint" ||
    s === "appointed" ||
    s === "scheduled" ||
    s === "pre_online" ||
    s === "timing_online" ||
    s.includes("appoint")
  ) {
    return "online_preparing";
  }
  if (s === "preparing" || s === "prepare") {
    return "preparing";
  }
  if (s.includes("self_test") || s.includes("selftest") || s === "testing" || s === "test_ing" || s === "in_test") {
    if (s.includes("fail") || s.includes("reject")) return "test_failed";
    if (s.includes("pass") || s.includes("success")) return "test_passed";
    return "testing";
  }
  if (s === "test_passed" || s === "self_tested" || s === "tested") return "test_passed";
  if (s === "test_failed") return "test_failed";
  if (
    s === "reviewing" ||
    s === "in_review" ||
    s === "auditing" ||
    s === "pending" ||
    s === "wait_audit" ||
    s === "review" ||
    s === "checking" ||
    s === "apply_review" ||
    s.includes("review")
  ) {
    return "reviewing";
  }
  if (
    s === "reject" ||
    s === "rejected" ||
    s === "refused" ||
    s === "failed" ||
    s === "audit_fail" ||
    s === "review_failed" ||
    s === "not_pass"
  ) {
    return "rejected";
  }
  if (
    s === "accept" ||
    s === "accepted" ||
    s === "approved" ||
    s === "passed" ||
    s === "pass" ||
    s === "wait_online" ||
    s === "ready_online" ||
    s === "audit_pass"
  ) {
    return "approved";
  }
  if (s === "online" || s === "published" || s === "on_shelf") return "online";
  if (s === "system_offline" || s === "sys_offline" || s === "force_offline") return "system_offline";
  if (s === "offline" || s === "off_shelf" || s === "removed" || s === "down") return "offline";
  if (s === "updating" || s === "update_reviewing") return "updating";
  if (s === "deleted") return "deleted";
  return "unknown";
}

export function getWorkStatusMeta(status: WorkItemStatus, rawStatus?: string): WorkStatusMeta {
  const base = WORK_STATUS_META[status] || WORK_STATUS_META.unknown;
  if (status === "unknown" && rawStatus && rawStatus.trim()) {
    return { ...base, label: rawStatus.trim() };
  }
  return base;
}

export function getPriTypeLabel(priType: number, consts?: ReleaseConstsData | null): string {
  const fromConsts = consts?.priTypes.find((p) => p.id === priType);
  if (fromConsts) return fromConsts.title;
  const fallback = PE_PRI_TYPE_FALLBACK.find((p) => p.id === priType);
  return fallback ? fallback.title : priType ? `类别 #${priType}` : "未分类";
}

export function defaultPriTypeForPackageKind(kind: SelfTestPackageKind): number {
  if (kind === "mod") return 2;
  if (kind === "texture") return 3;
  return 1;
}

export function formatWorkPrice(priceType: string, price: number): string {
  const pt = (priceType || "").toLowerCase();
  if (pt === "free" || !price) return "免费";
  if (pt === "diamond") return `${price} 钻石`;
  if (pt === "point" || pt === "emerald") return `${price} 绿宝石`;
  return `${price}`;
}

export function formatDiscountFold(percent: number): string {
  const clamped = Math.min(99, Math.max(10, Math.round(percent)));
  const fold = (clamped / 10).toFixed(1).replace(/\.0$/, "");
  return `${fold}折`;
}

/**
 * Parses NetEase timestamp strings / numbers (ISO-8601 UTC with microseconds,
 * Unix seconds/ms, or bare Beijing `YYYY-MM-DD HH:mm:ss`) into UTC epoch ms.
 */
export function parseShanghaiTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    if (raw > 1e12) return Math.round(raw);
    if (raw > 1e9) return Math.round(raw * 1000);
    return null;
  }
  const text = String(raw).trim();
  if (!text || text.toUpperCase() === "UNKNOWN") return null;

  if (/^\d{10,13}$/.test(text)) {
    const num = Number(text);
    return num > 1e12 ? num : num * 1000;
  }

  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const normalized = text.replace(/(\.\d{3})\d+/, "$1");
    const ms = Date.parse(normalized);
    return Number.isFinite(ms) ? ms : null;
  }

  const bare = text.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?)?$/,
  );
  if (bare) {
    const y = Number(bare[1]);
    const mo = Number(bare[2]) - 1;
    const d = Number(bare[3]);
    const hh = bare[4] !== undefined ? Number(bare[4]) : 0;
    const mm = bare[5] !== undefined ? Number(bare[5]) : 0;
    const ss = bare[6] !== undefined ? Number(bare[6]) : 0;
    return Date.UTC(y, mo, d, hh - 8, mm, ss);
  }

  const parsed = Date.parse(text.replace(/(\.\d{3})\d+/, "$1"));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Formats elapsed review duration precise to the minute (e.g. `已审核 1天 4小时 23分钟`).
 */
export function formatReviewElapsed(startInput: unknown, nowMs = Date.now()): string {
  const startMs =
    typeof startInput === "number" && Number.isFinite(startInput) && startInput > 1e12
      ? startInput
      : parseShanghaiTimestampMs(startInput);
  if (!startMs || startMs <= 0) return "";
  const diffMs = Math.max(0, nowMs - startMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return "已审核 <1分钟";
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `已审核 ${days}天 ${hours}小时 ${minutes}分钟`;
  }
  if (hours > 0) {
    return `已审核 ${hours}小时 ${minutes}分钟`;
  }
  return `已审核 ${minutes}分钟`;
}

/**
 * Extracts PE recommend tag IDs (玩法 / 主题) from NetEase detail payloads across
 * all known & fallback shapes (number[], string[], nested arrays, group maps,
 * object arrays, CSV/JSON strings, and Chinese title matching against consts).
 */
export function extractRecommendTagIds(
  raw: Record<string, unknown>,
  consts?: Pick<ReleaseConstsData, "recommendTags"> | null,
): number[] {
  const titleToId = new Map<string, number>();
  const validIds = new Set<number>();
  if (consts?.recommendTags) {
    for (const opt of [
      ...(consts.recommendTags.gameplay || []),
      ...(consts.recommendTags.theme || []),
    ]) {
      validIds.add(opt.id);
      if (opt.title) titleToId.set(opt.title.trim(), opt.id);
    }
  }

  const out: number[] = [];
  const seen = new Set<number>();
  const pushId = (id: number) => {
    if (!Number.isFinite(id)) return;
    if (id < 0) return;
    if (id === 0 && !validIds.has(0)) return;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };

  const visit = (val: unknown, depth = 0): void => {
    if (val === null || val === undefined || depth > 4) return;
    if (typeof val === "number") {
      pushId(val);
      return;
    }
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (!trimmed) return;
      if ((trimmed.startsWith("[") && trimmed.endsWith("]")) || (trimmed.startsWith("{") && trimmed.endsWith("}"))) {
        try {
          visit(JSON.parse(trimmed), depth + 1);
          return;
        } catch {
          // fall through
        }
      }
      if (/^[\d,\s;|]+$/.test(trimmed)) {
        for (const part of trimmed.split(/[,\s;|]+/)) {
          if (!part) continue;
          const n = Number(part);
          if (Number.isFinite(n)) pushId(n);
        }
        return;
      }
      const mapped = titleToId.get(trimmed);
      if (mapped !== undefined) {
        pushId(mapped);
        return;
      }
      if (/[,\s，、|]+/.test(trimmed)) {
        for (const token of trimmed.split(/[,\s，、|]+/)) {
          const hit = titleToId.get(token.trim());
          if (hit !== undefined) pushId(hit);
        }
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) visit(item, depth + 1);
      return;
    }
    if (typeof val === "object") {
      const rec = val as Record<string, unknown>;
      let matchedDirect = false;
      for (const idKey of ["id", "label_id", "label_type_id", "type_id", "tag_id", "value"]) {
        if (idKey in rec && rec[idKey] !== null && rec[idKey] !== undefined && rec[idKey] !== "") {
          const n = Number(rec[idKey]);
          if (Number.isFinite(n)) {
            pushId(n);
            matchedDirect = true;
            break;
          }
        }
      }
      if (!matchedDirect) {
        for (const titleKey of ["title", "name", "label", "label_name"]) {
          const rawTitle = rec[titleKey];
          if (typeof rawTitle === "string" && rawTitle.trim()) {
            const hit = titleToId.get(rawTitle.trim());
            if (hit !== undefined) {
              pushId(hit);
              matchedDirect = true;
              break;
            }
          }
        }
      }
      if (!matchedDirect) {
        for (const v of Object.values(rec)) {
          visit(v, depth + 1);
        }
      }
    }
  };

  const candidateKeys = [
    "label_type_list",
    "label_type",
    "label_types",
    "label_list",
    "labels",
    "pe_label_type_list",
    "item_label_list",
    "item_label_type_list",
    "recommend_tags",
    "recommend_tag_list",
    "gameplay_tags",
    "theme_tags",
  ];
  for (const key of candidateKeys) {
    if (key in raw && raw[key] !== null && raw[key] !== undefined) {
      visit(raw[key], 0);
    }
  }

  // Fallback: check sync_item_info.label_type_list if PE top-level is empty
  if (!out.length && raw.sync_item_info && typeof raw.sync_item_info === "object") {
    const syncInfo = raw.sync_item_info as Record<string, unknown>;
    if ("label_type_list" in syncInfo) {
      visit(syncInfo.label_type_list, 0);
    }
  }

  // Fallback: check if gameplay/theme titles appear in raw.tags (some legacy works store label titles in tags with source != 0)
  if (!out.length && titleToId.size > 0 && Array.isArray(raw.tags)) {
    for (const entry of raw.tags) {
      if (entry && typeof entry === "object") {
        const rec = entry as Record<string, unknown>;
        const src = Number(rec.source ?? 0);
        const name = typeof rec.name === "string" ? rec.name.trim() : "";
        if (src > 0 && name && titleToId.has(name)) {
          pushId(titleToId.get(name)!);
        }
      }
    }
  }

  return out;
}

export function getAvailableWorkActions(status: WorkItemStatus): WorkItemAction[] {
  switch (status) {
    case "draft":
    case "test_failed":
    case "rejected":
      return ["edit", "apply_self_test", "apply_review", "view_feedback", "delete"];
    case "preparing":
      return ["view_feedback"];
    case "testing":
      return ["cancel_self_test", "view_feedback"];
    case "test_passed":
      return ["edit", "apply_review", "cancel_self_test", "view_feedback"];
    case "reviewing":
    case "updating":
      return ["urge_review", "cancel_review", "view_feedback"];
    case "approved":
      return ["online", "appoint_online", "edit", "view_feedback"];
    case "online_preparing":
      return ["online", "appoint_online", "edit", "view_feedback"];
    case "online":
      return ["edit", "change_price", "view_feedback"];
    case "offline":
    case "system_offline":
      return ["edit", "online", "apply_review", "view_feedback"];
    default:
      return ["edit", "view_feedback"];
  }
}

function hasVisibleHtmlText(html: string): boolean {
  const stripped = String(html || "")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .trim();
  return stripped.length > 0;
}

/**
 * 1:1 port of MCDevManager.app's `WorkSaveValidationKt.validateWorkSave` +
 * `WorkDetailViewModelKt.validateLobbySettings` for PE works.
 */
export function validatePeWorkForm(input: PeWorkValidationInput): string | null {
  if (!input.itemName.trim()) {
    return "请输入资源名称";
  }

  // Prerequisite mod (pri_type === 9) has streamlined rules & is always free
  if (input.priType === PE_PRI_TYPE_PREREQUISITE) {
    if (!hasVisibleHtmlText(input.peDetail)) {
      return "PE 详情至少需要 1 个字符";
    }
    if (!input.hasResource) {
      return "请上传 PE 资源文件";
    }
    return null;
  }

  const validTags = input.tags.map((t) => t.trim()).filter(Boolean);
  if (!validTags.length) {
    return "请至少添加一个模组标签";
  }

  if (input.priceType === "point") {
    return EMERALD_PRICE_REJECTED_MESSAGE;
  }

  if (input.priceType !== "free" && input.priceType !== "diamond") {
    return "请选择定价类型";
  }

  if (input.priceType === "diamond" && !VALID_DIAMOND_RANKS.has(input.priceRank)) {
    return "请选择有效的钻石定价档位";
  }

  if (!input.priType || input.priType <= 0) {
    return "请选择 PE 资源类别";
  }

  if (input.availableSubTypesCount > 0 && (!input.subType || input.subType <= 0)) {
    return "请选择具体类别";
  }

  if (
    input.priType === PE_PRI_TYPE_ADDON &&
    input.availableModSecondTypesCount > 0 &&
    (!input.modSecondType || input.modSecondType <= 0)
  ) {
    return "请选择次级分类";
  }

  if (input.requiresModVersion && !input.modVersion.trim()) {
    return "请选择 modAPI 版本";
  }

  // NetEase official PE editor only shows & validates 推荐标签 (label_type_list) for pri_type === 2 (模组 / add_ons),
  // requiring >= 1 gameplay tag, >= 1 theme tag, and <= 3 tags total.
  if (input.priType === PE_PRI_TYPE_ADDON) {
    if (input.recommendTags.length > PE_RECOMMEND_TAG_MAX) {
      return `推荐标签最多选择 ${PE_RECOMMEND_TAG_MAX} 个`;
    }
    if (input.gameplayTagIds.length > 0) {
      const gameplaySet = new Set(input.gameplayTagIds);
      if (!input.recommendTags.some((id) => gameplaySet.has(id))) {
        return "请至少选择 1 个玩法推荐标签";
      }
    }

    if (input.themeTagIds.length > 0) {
      const themeSet = new Set(input.themeTagIds);
      if (!input.recommendTags.some((id) => themeSet.has(id))) {
        return "请至少选择 1 个主题推荐标签";
      }
    }
  }

  if (!hasVisibleHtmlText(input.peDetail)) {
    return "PE 详情至少需要 1 个字符";
  }

  if (!input.hasResource) {
    return "请上传 PE 资源文件";
  }

  if (!input.skipUntouchedChannels && input.requiredChannelIds.length > 0) {
    const filled = new Set(input.filledChannelIds);
    const missing = input.requiredChannelIds.filter((id) => !filled.has(id));
    if (missing.length > 0) {
      return `请上传全部 PE 展示图片（尚缺 ${missing.length} 张）`;
    }
  }

  if (input.priceType === "diamond" && !input.hasVideo) {
    return "付费资源必须上传宣传视频";
  }

  // Lobby settings validation when pri_type === 6
  if (input.priType === PE_PRI_TYPE_LOBBY) {
    if (!input.lobby.lobbyTags.length) {
      return "请至少选择一个联机大厅专区分类";
    }
    if (input.lobby.lobbyForceMaxNum < 2 || input.lobby.lobbyForceMaxNum > 10) {
      return "房间限制人数应为 2–10";
    }
    if (
      input.lobby.lobbyMinNum !== 0 &&
      (input.lobby.lobbyMinNum < 2 || input.lobby.lobbyMinNum > input.lobby.lobbyForceMaxNum)
    ) {
      return `建议最少人数应为 0 或 2–${input.lobby.lobbyForceMaxNum}`;
    }
    if (
      input.lobby.lobbyMaxNum > 0 &&
      (input.lobby.lobbyMaxNum < input.lobby.lobbyMinNum ||
        input.lobby.lobbyMaxNum > input.lobby.lobbyForceMaxNum)
    ) {
      return `建议最多人数不能小于最少人数且不超过 ${input.lobby.lobbyForceMaxNum}`;
    }
    if (input.lobby.isLobbyCompetitive) {
      if (input.lobby.lobbyPlayerNum < 1 || input.lobby.lobbyPlayerNum > 15) {
        return "游戏开始人数应为 1–15";
      }
      if (input.lobby.lobbyReconnectTime < 1 || input.lobby.lobbyReconnectTime > 99) {
        return "逃跑时间应为 1–99 分钟";
      }
    }
  }

  return null;
}

export function createDefaultLobbySettings(): ReleaseLobbySettings {
  return {
    lobbyMinNum: 0,
    lobbyMaxNum: 0,
    lobbyForceMaxNum: 10,
    lobbyTags: [],
    isLobbyCompetitive: false,
    isAsymmetric: false,
    lobbyCamps: [],
    lobbyPlayerNum: 2,
    lobbyNormalMode: true,
    lobbyReconnectTime: 5,
  };
}
