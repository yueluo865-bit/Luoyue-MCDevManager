import { formatShanghaiDateTime } from "./mcdev-mailbox-types";
import {
  createDefaultLobbySettings,
  DIAMOND_PRICE_TIERS,
  PE_PRI_TYPE_ADDON,
  PE_PRI_TYPE_LOBBY,
  PE_PRI_TYPE_PREREQUISITE,
  type NetEaseFileInfoDTO,
  type NetEasePriceType,
  type ReleaseConstsData,
  type ReleaseDiscountConfig,
  type ReleaseLobbySettings,
  type ReleaseModOption,
} from "./mcdev-release-types";

export const DEFAULT_NETEASE_UPLOAD_URL = "https://fp.ps.netease.com/x19/file/new/";

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(rec: Record<string, unknown>, keys: string[], fallback = ""): string {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
  }
  return fallback;
}

function readNumber(rec: Record<string, unknown>, keys: string[], fallback = 0): number {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim().length > 0) {
      const parsed = Number(val.trim());
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function parseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === "string" && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore invalid json
    }
  }
  return {};
}

function parseJsonArray(val: unknown): unknown[] {
  if (Array.isArray(val)) return val;
  if (typeof val === "string" && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fallback single non-empty string element if not valid JSON
      return [val.trim()];
    }
  }
  return [];
}

function parseStringArray(val: unknown): string[] {
  return parseJsonArray(val)
    .map((entry) =>
      typeof entry === "string"
        ? entry.trim()
        : typeof entry === "number" && Number.isFinite(entry)
          ? String(entry)
          : "",
    )
    .filter(Boolean);
}

/**
 * Decode the NetEase FilePicker upload URL from the signed token policy.
 * NetEase `filepicker/file_token` returns tokens shaped `"Policy <sig>:<base64-policy-json>"`
 * where different `file_type`s route to different subdomains (`zip_package` -> `pfp.ps.netease.com`,
 * `image`/`video` -> `fp.ps.netease.com`). Posting to the wrong host triggers `403 Signature Not Match`.
 */
export function resolveNetEaseUploadUrl(
  uploadToken: string,
  fallbackUrl?: string,
): string {
  const defaultFallback =
    fallbackUrl && /^https?:\/\//i.test(fallbackUrl.trim())
      ? fallbackUrl.trim()
      : DEFAULT_NETEASE_UPLOAD_URL;

  const colonIndex = uploadToken.indexOf(":");
  if (colonIndex === -1) return defaultFallback;

  const rawPayload = uploadToken.slice(colonIndex + 1).trim();
  if (!rawPayload) return defaultFallback;

  try {
    // Support standard base64 and URL-safe base64 with or without padding
    const normalized = rawPayload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const decoded = Buffer.from(padded, "base64").toString("utf8");

    try {
      const parsed = JSON.parse(decoded) as Record<string, unknown>;
      const urlField = typeof parsed.url === "string" ? parsed.url.trim() : "";
      if (urlField && /^https?:\/\//i.test(urlField)) {
        return urlField;
      }
    } catch {
      // fall back to regex match below
    }

    const regexMatch = /"url"\s*:\s*"([^"]+)"/.exec(decoded);
    if (regexMatch?.[1] && /^https?:\/\//i.test(regexMatch[1].trim())) {
      return regexMatch[1].trim();
    }
  } catch {
    // fall through to default
  }

  return defaultFallback;
}

/**
 * NetEase FilePicker commonly returns `<textarea>{...json...}</textarea>` (iframe transport).
 * The signed `body` stored inside `FileInfoDTO` MUST be the clean inner JSON string.
 */
export function extractFilePickerBody(rawBody: string): string {
  const match = /<textarea[^>]*>([\s\S]*?)<\/textarea>/i.exec(rawBody);
  if (match && typeof match[1] === "string") {
    return match[1].trim();
  }
  return rawBody.trim();
}

export function parseUploadUrlFromBody(rawOrCleanBody: string): string {
  const clean = extractFilePickerBody(rawOrCleanBody);
  if (!clean) return "";
  try {
    const parsed = JSON.parse(clean) as Record<string, unknown>;
    const directUrl = typeof parsed.url === "string" ? parsed.url.trim() : "";
    if (directUrl) return directUrl;
    const directFilename = typeof parsed.filename === "string" ? parsed.filename.trim() : "";
    if (directFilename) return directFilename;
    const data = asRecord(parsed.data);
    if (typeof data.url === "string" && data.url.trim()) return data.url.trim();
    if (typeof data.filename === "string" && data.filename.trim()) return data.filename.trim();
  } catch {
    // fallback regex
  }
  const urlMatch = /"url"\s*:\s*"([^"]+)"/.exec(clean);
  if (urlMatch?.[1]) return urlMatch[1];
  const fileMatch = /"filename"\s*:\s*"([^"]+)"/.exec(clean);
  return fileMatch?.[1] || "";
}

export interface PeWorkSavePayloadInput {
  itemName: string;
  priType: number;
  subType: number;
  modSecondType: number;
  modVersion: string;
  recommendTags: number[];
  recommendTagsTouched?: boolean;
  tags: string[];
  brief: string;
  info: string;
  peGameIntroduction: string;
  updateSummary: string;
  currentChangeLog: string;
  activityDesc: string;
  isOriginal: boolean;
  corpProofUploads?: NetEaseFileInfoDTO[];
  corpProofUrls?: string[];
  isDomainServerItem: boolean;
  syncPcFlag?: boolean;
  syncItem?: {
    priType: number;
    subType: number;
    availableScope: string;
    includeMap: boolean;
    brief: string;
    info: string;
    tags: number[];
    channels: Array<{ channelId: number; version: number; fileInfo?: NetEaseFileInfoDTO; channelUrl?: string }>;
    weakOffline: boolean;
    weakOfflineReason: string;
  };
  peIsAddPlayPlan: boolean;
  mountCallEnabled: boolean;
  addVersion: boolean;
  weakOffline: boolean;
  weakOfflineReason: string;
  priceType: NetEasePriceType;
  priceRank: number;
  price: number;
  discounts: ReleaseDiscountConfig[];
  isRelatedMod: boolean;
  relatedIsMaster: boolean;
  relatedItemId: string;
  prerequisiteItems: ReleaseModOption[];
  lobby: ReleaseLobbySettings;
  resFile?: { fileInfo?: NetEaseFileInfoDTO; url?: string; fileName: string; addVersion?: boolean };
  channels: Array<{ channelId: number; version: number; fileInfo?: NetEaseFileInfoDTO; channelUrl?: string }>;
  videos: Array<{
    url?: string;
    cover?: string;
    size?: number;
    fileInfo?: NetEaseFileInfoDTO;
    coverFileInfo?: NetEaseFileInfoDTO;
  }>;
  isCheckApply?: boolean;
}

export function resolvePriceFields(input: {
  priType: number;
  priceType: NetEasePriceType;
  priceRank: number;
  price: number;
}) {
  if (input.priType === PE_PRI_TYPE_PREREQUISITE || input.priceType === "free") {
    return { priceType: "free" as const, priceRank: -4, price: 0 };
  }
  if (input.priceType === "diamond") {
    const tier =
      DIAMOND_PRICE_TIERS.find((t) => t.rank === input.priceRank) ||
      DIAMOND_PRICE_TIERS.find((t) => t.price === input.price) ||
      DIAMOND_PRICE_TIERS[0];
    return { priceType: "diamond" as const, priceRank: tier.rank, price: tier.price };
  }
  return { priceType: "point" as const, priceRank: -5, price: Math.max(0, Math.round(input.price || 0)) };
}

export function toShanghaiDayStartEpochSeconds(dateYmd: string, addDays = 0): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateYmd.trim());
  if (!m) return 0;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]) + addDays;
  const ms = Date.UTC(y, mo, d, 0 - 8, 0, 0);
  return Math.floor(ms / 1000);
}

export function parseDiscountsFromRaw(rawList: unknown): ReleaseDiscountConfig[] {
  if (!Array.isArray(rawList)) return [];
  const out: ReleaseDiscountConfig[] = [];
  for (const entry of rawList) {
    const rec = asRecord(entry);
    const rawPercent = readNumber(rec, ["discount", "vip_discount", "percent", "rate"]);
    const percent =
      rawPercent > 0 && rawPercent <= 1
        ? Math.round(rawPercent * 100)
        : Math.round(rawPercent);
    const beginRaw = rec.begin_at ?? rec.begin_time ?? rec.start_time ?? rec.begin_date;
    const endRaw = rec.end_at ?? rec.end_time ?? rec.end_date;
    const beginFormatted = formatShanghaiDateTime(beginRaw).slice(0, 10);
    let endFormatted = "";
    if (typeof endRaw === "number" && Number.isFinite(endRaw) && endRaw > 1e9) {
      const endMs = endRaw > 1e12 ? endRaw : endRaw * 1000;
      const shanghaiStr = formatShanghaiDateTime(endMs);
      endFormatted = shanghaiStr.endsWith("00:00:00")
        ? formatShanghaiDateTime(endMs - 1000).slice(0, 10)
        : shanghaiStr.slice(0, 10);
    } else if (typeof endRaw === "string" && /^\d{10,13}$/.test(endRaw.trim())) {
      const n = Number(endRaw.trim());
      const endMs = n > 1e12 ? n : n * 1000;
      const shanghaiStr = formatShanghaiDateTime(endMs);
      endFormatted = shanghaiStr.endsWith("00:00:00")
        ? formatShanghaiDateTime(endMs - 1000).slice(0, 10)
        : shanghaiStr.slice(0, 10);
    } else {
      endFormatted = formatShanghaiDateTime(endRaw).slice(0, 10);
    }
    if (percent > 0 && (beginFormatted || endFormatted)) {
      out.push({
        percent: Math.min(99, Math.max(10, percent)),
        beginDate: beginFormatted || endFormatted,
        endDate: endFormatted || beginFormatted,
        isActivityDiscount: Boolean(rec.is_activity_discount),
      });
    }
  }
  return out;
}

export function buildDiscountPayload(discounts: ReleaseDiscountConfig[]): Array<Record<string, unknown>> {
  return discounts
    .filter((d) => d.percent > 0 && d.percent < 100 && d.beginDate && d.endDate)
    .map((d) => ({
      begin_at: toShanghaiDayStartEpochSeconds(d.beginDate, 0),
      // Match NetEase & MCDevManager: end of day 23:59:59 Shanghai time
      end_at: Math.max(0, toShanghaiDayStartEpochSeconds(d.endDate, 1) - 1),
      discount: Math.round(d.percent),
      vip_discount: Math.round(d.percent),
      is_activity_discount: d.isActivityDiscount ? 1 : 0,
    }));
}

function discountsEqual(a: ReleaseDiscountConfig[], b: ReleaseDiscountConfig[]): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (item, idx) =>
      item.percent === b[idx]?.percent &&
      item.beginDate === b[idx]?.beginDate &&
      item.endDate === b[idx]?.endDate &&
      Boolean(item.isActivityDiscount) === Boolean(b[idx]?.isActivityDiscount),
  );
}

function buildTagPayload(
  tags: string[],
  existingRawTags?: unknown,
): Array<{ name: string; source: number }> {
  const existingSourceByName = new Map<string, number>();
  if (Array.isArray(existingRawTags)) {
    for (const entry of existingRawTags) {
      const rec = asRecord(entry);
      const name = readString(rec, ["name", "tag_name"]);
      if (name) {
        existingSourceByName.set(name, readNumber(rec, ["source"], 0));
      }
    }
  }
  return Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean))).map((name) => ({
    name,
    source: existingSourceByName.get(name) ?? 0,
  }));
}

function buildVideoPayload(videos: PeWorkSavePayloadInput["videos"]): Array<Record<string, unknown>> {
  return videos
    .filter((v) => Boolean(v.fileInfo || v.url))
    .map((v) => ({
      url: v.fileInfo ?? v.url ?? "",
      cover: v.coverFileInfo ?? v.cover ?? "",
      size: Math.max(0, Math.round(v.size || 0)),
    }));
}

function buildDlcInfo(
  input: Pick<PeWorkSavePayloadInput, "isRelatedMod" | "relatedIsMaster">,
  existingRawDlc?: unknown,
): Record<string, unknown> {
  const existing = asRecord(existingRawDlc);
  return {
    dlc_switch: Boolean(input.isRelatedMod),
    dlc_type: !input.isRelatedMod ? "off" : input.relatedIsMaster ? "master" : "slave",
    master: parseJsonObject(existing.master),
    slave_list: parseJsonArray(existing.slave_list),
  };
}

function resolveRelateItemId(
  isRelatedMod: boolean,
  relatedItemId: string,
  existingRawRelateId?: unknown,
): number | string {
  if (!isRelatedMod) return 0;
  const trimmed = String(relatedItemId || "").trim();
  if (!trimmed || trimmed === "0") return 0;
  if (
    existingRawRelateId !== undefined &&
    existingRawRelateId !== null &&
    String(existingRawRelateId).trim() === trimmed
  ) {
    return typeof existingRawRelateId === "number" ? existingRawRelateId : trimmed;
  }
  if (/^\d+$/.test(trimmed) && trimmed.length <= 15) {
    return Number(trimmed);
  }
  return trimmed;
}

function extractCorpProofSingleUrl(input: PeWorkSavePayloadInput, fallback = ""): string {
  const firstUpload = input.corpProofUploads?.[0];
  if (firstUpload?.body) {
    const parsed = parseUploadUrlFromBody(firstUpload.body);
    if (parsed) return parsed;
  }
  const firstUrl = input.corpProofUrls?.find((u) => Boolean(u && u.trim()));
  if (firstUrl) return firstUrl.trim();
  return fallback;
}

function buildPeChannelUpdatePayload(
  formChannels: PeWorkSavePayloadInput["channels"],
  rawChannels: unknown,
  consts?: ReleaseConstsData | null,
): Array<Record<string, unknown>> {
  const constsVersionById = new Map<number, number>();
  for (const ch of consts?.peImageChannels || []) {
    if (ch.id > 0 && ch.version > 0) constsVersionById.set(ch.id, ch.version);
  }

  const rawList = Array.isArray(rawChannels) ? rawChannels.map(asRecord) : [];
  const rawById = new Map<number, Record<string, unknown>>();
  for (const rec of rawList) {
    const id = readNumber(rec, ["channel_id", "id"]);
    if (id > 0) rawById.set(id, rec);
  }

  if (!formChannels.length) {
    return rawList.map((rec) => {
      const copy = { ...rec };
      delete copy.channel_required;
      const id = readNumber(copy, ["channel_id", "id"]);
      if (readNumber(copy, ["version"]) <= 0 && constsVersionById.has(id)) {
        copy.version = constsVersionById.get(id);
      }
      return copy;
    });
  }

  const result: Array<Record<string, unknown>> = [];
  const seenIds = new Set<number>();

  for (const c of formChannels) {
    if (!c.fileInfo && !c.channelUrl) continue;
    seenIds.add(c.channelId);
    const existing = rawById.get(c.channelId);
    const existingVersion = existing ? readNumber(existing, ["version"]) : 0;
    const constsVersion = constsVersionById.get(c.channelId) || 0;
    const version =
      (c.version > 0 ? c.version : 0) || existingVersion || constsVersion || 1;

    if (c.fileInfo) {
      result.push({
        channel_id: c.channelId,
        channel_url: c.fileInfo,
        version,
      });
    } else if (existing) {
      const copy: Record<string, unknown> = { ...existing, channel_id: c.channelId, version };
      delete copy.channel_required;
      result.push(copy);
    } else {
      result.push({
        channel_id: c.channelId,
        channel_url: c.channelUrl || "",
        version,
      });
    }
  }

  // Preserve hidden channels from raw (e.g. channel_id === 7 video cover) that are not shown in PE image slots
  for (const [id, rec] of rawById.entries()) {
    if (!seenIds.has(id) && id === 7) {
      const copy = { ...rec };
      delete copy.channel_required;
      result.push(copy);
    }
  }

  return result;
}

function buildPcSyncItemPayload(
  input: PeWorkSavePayloadInput,
  existingRawSync: unknown,
  consts?: ReleaseConstsData | null,
): Record<string, unknown> {
  const prev = asRecord(existingRawSync);
  const pc = input.syncItem;

  const pcConstsVersionById = new Map<number, number>();
  for (const ch of consts?.pcImageChannels || []) {
    if (ch.id > 0 && ch.version > 0) pcConstsVersionById.set(ch.id, ch.version);
  }

  const prevChannels = Array.isArray(prev.channel) ? prev.channel.map(asRecord) : [];
  const prevVersionById = new Map<number, number>();
  for (const rec of prevChannels) {
    const id = readNumber(rec, ["channel_id", "id"]);
    const ver = readNumber(rec, ["version"]);
    if (id > 0 && ver > 0) prevVersionById.set(id, ver);
  }

  const hasConstsPcChannels = pcConstsVersionById.size > 0;
  const editableIds = new Set<number>([
    ...(consts?.pcImageChannels || []).map((c) => c.id),
    ...(pc?.channels || []).map((c) => c.channelId),
  ]);
  const preservedUneditedChannels = prevChannels
    .filter((rec) => {
      const id = readNumber(rec, ["channel_id", "id"]);
      if (id <= 0 || editableIds.has(id)) return false;
      // Match WorkDetailUseCase.withCurrentPcImageChannels: drop obsolete channels not in mc_consts.channel.comp
      return !hasConstsPcChannels || pcConstsVersionById.has(id);
    })
    .map((rec) => {
      const id = readNumber(rec, ["channel_id", "id"]);
      const version =
        pcConstsVersionById.get(id) || readNumber(rec, ["version"]) || 1;
      return {
        channel_id: id,
        channel_url: rec.channel_url ?? "",
        channel_required: false,
        version,
      };
    });

  const editedChannels = (pc?.channels || [])
    .filter((c) => {
      if (!c.fileInfo && !c.channelUrl) return false;
      // Match WorkDetailUseCase.withCurrentPcImageChannels: only submit channels present in mc_consts.channel.comp
      return !hasConstsPcChannels || pcConstsVersionById.has(c.channelId);
    })
    .map((c) => {
      // Authoritative version from mc_consts.channel.comp first (NetEase rejects version <= 0 with params error!)
      const version =
        pcConstsVersionById.get(c.channelId) ||
        (c.version > 0 ? c.version : 0) ||
        prevVersionById.get(c.channelId) ||
        1;
      return {
        channel_id: c.channelId,
        channel_url: c.fileInfo ?? c.channelUrl ?? "",
        channel_required: false,
        version,
      };
    });

  const nextChannels =
    pc && Array.isArray(pc.channels)
      ? [...preservedUneditedChannels, ...editedChannels]
      : prevChannels
          .filter((rec) => {
            const id = readNumber(rec, ["channel_id", "id"]);
            return id > 0 && (!hasConstsPcChannels || pcConstsVersionById.has(id));
          })
          .map((rec) => {
            const id = readNumber(rec, ["channel_id", "id"]);
            return {
              channel_id: id,
              channel_url: rec.channel_url ?? "",
              channel_required: false,
              version: pcConstsVersionById.get(id) || readNumber(rec, ["version"]) || 1,
            };
          });

  const nextTags =
    pc && Array.isArray(pc.tags)
      ? pc.tags.filter((n) => Number.isFinite(n) && n > 0)
      : Array.isArray(prev.tag)
        ? prev.tag
            .map((t) => (typeof t === "number" ? t : Number(t)))
            .filter((n) => Number.isFinite(n) && n > 0)
        : [];

  const fallbackIntro = (input.info || input.peGameIntroduction || input.brief || "").trim();
  const nextBrief = (pc?.brief ?? readString(prev, ["brief"], input.brief || "")).trim();
  const nextInfo = (pc?.info ?? readString(prev, ["info"], fallbackIntro)).trim();

  // Exact 16-field schema of NetEase WorkUpdateSyncItemInfoDTO (no read-only GET fields like status/rarity/mc_version)
  return {
    weak_offline: pc ? Boolean(pc.weakOffline) : Boolean(prev.weak_offline),
    weak_offline_reason: pc?.weakOffline ? String(pc.weakOfflineReason || "").trim() : "",
    item_id: readString(prev, ["item_id"]),
    item_name: readString(prev, ["item_name"], input.itemName.trim()),
    category: readString(prev, ["category"], "comp"),
    include_map: pc ? Boolean(pc.includeMap) : Boolean(prev.include_map),
    tag: nextTags,
    requirement: Array.isArray(prev.requirement) ? prev.requirement : [],
    brief: nextBrief,
    game_host: readString(prev, ["game_host"]),
    info: nextInfo,
    available_scope:
      typeof pc?.availableScope === "string"
        ? pc.availableScope
        : readString(prev, ["available_scope"]),
    pri_type: pc?.priType ?? readNumber(prev, ["pri_type"]),
    label_type_list: Array.isArray(prev.label_type_list) ? prev.label_type_list : [],
    sub_type: pc?.subType ?? readNumber(prev, ["sub_type"]),
    channel: nextChannels,
  };
}

/**
 * Build a NetEase-compliant `POST items/categories/pe/{itemId}/update` request body,
 * strictly aligned with `WorkUpdateDTO` (BitterLemonn/MCDevManager@MPR) and official
 * `mcdev.webapp.163.com` PE edit `dealFormData`.
 */
export function buildUpdatePeWorkPayload(params: {
  itemId: string;
  rawDetail: Record<string, unknown>;
  form: PeWorkSavePayloadInput;
  consts?: ReleaseConstsData | null;
  nowEpochSeconds?: number;
}): Record<string, unknown> {
  const { itemId, rawDetail: raw, form, consts } = params;
  const nowSec = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);

  const priType = form.priType || readNumber(raw, ["pri_type"]) || 1;
  const isPrerequisite = priType === PE_PRI_TYPE_PREREQUISITE;
  const isLobby = priType === PE_PRI_TYPE_LOBBY;

  const resolvedPrice = resolvePriceFields({
    priType,
    priceType: form.priceType || "free",
    priceRank: typeof form.priceRank === "number" ? form.priceRank : -4,
    price: typeof form.price === "number" ? form.price : 0,
  });

  const existingPriceType = readString(raw, ["price_type"], "free").toLowerCase();
  const existingPrice = readNumber(raw, ["price"]);
  const priceUnchanged =
    !isPrerequisite &&
    existingPriceType === resolvedPrice.priceType &&
    existingPrice === resolvedPrice.price;

  // Discounts: preserve exact raw discount array if unchanged; clear for free/prerequisite
  let nextDiscounts: unknown[] = [];
  if (!isPrerequisite && resolvedPrice.priceType !== "free") {
    const existingParsed = parseDiscountsFromRaw(raw.discount);
    if (Array.isArray(form.discounts)) {
      if (discountsEqual(form.discounts, existingParsed) && Array.isArray(raw.discount)) {
        nextDiscounts = raw.discount;
      } else {
        nextDiscounts = buildDiscountPayload(form.discounts);
      }
    } else if (Array.isArray(raw.discount)) {
      nextDiscounts = raw.discount;
    }
  }

  // Recommend tags: clear only for prerequisite mods (pri_type=9); for all other works
  // preserve existing raw.label_type_list unless explicitly edited so maps/mods never lose tags.
  const nextLabelTypeList: number[] = isPrerequisite
    ? []
    : Array.isArray(form.recommendTags) &&
        (form.recommendTags.length > 0 || form.recommendTagsTouched === true)
      ? form.recommendTags
      : Array.isArray(raw.label_type_list)
        ? (raw.label_type_list as number[])
        : [];

  // Tags: WorkUpdateDTO sends `tag` (NOT `tags`), preserving existing `source`
  const rawTagList = Array.isArray(raw.tags)
    ? raw.tags
    : Array.isArray(raw.tag)
      ? raw.tag
      : [];
  const nextTag = isPrerequisite
    ? []
    : Array.isArray(form.tags)
      ? buildTagPayload(form.tags, rawTagList)
      : buildTagPayload(
          rawTagList.map((t) => readString(asRecord(t), ["name", "tag_name"])).filter(Boolean),
          rawTagList,
        );

  // Resource ZIP: clean object WITHOUT old res_id/res_info/cdn_info when newly uploaded
  const existingResList = Array.isArray(raw.res) ? raw.res.map(asRecord) : [];
  let nextRes: Array<Record<string, unknown>>;
  if (form.resFile?.fileInfo) {
    const firstExisting = existingResList[0] || {};
    nextRes = [
      {
        res_url: form.resFile.fileInfo,
        res_name: form.resFile.fileName || "resource.zip",
        add_version: form.addVersion !== false,
        mc_version: parseStringArray(firstExisting.mc_version),
      },
      ...existingResList.slice(1),
    ];
  } else {
    nextRes = existingResList.map((entry, idx) =>
      idx === 0 && typeof form.addVersion === "boolean"
        ? { ...entry, add_version: form.addVersion }
        : { ...entry },
    );
  }

  // Play plan expiry normalization (exact logic from WorkUpdateDTOs.kt)
  const peIsAddPlayPlan = isPrerequisite ? false : Boolean(form.peIsAddPlayPlan);
  const rawPlayPlanExpireTime = readNumber(raw, ["play_plan_expire_time"], 0);
  const isPlayPlanExpired =
    peIsAddPlayPlan && rawPlayPlanExpireTime > 0 && rawPlayPlanExpireTime < nowSec;

  // Lobby settings: only mutate when pri_type === LOBBY, otherwise preserve raw
  const lobby = form.lobby || createDefaultLobbySettings();
  const lobbyFields = isLobby
    ? {
        lobby_min_num: lobby.lobbyMinNum,
        lobby_max_num: lobby.lobbyMaxNum,
        lobby_force_max_num: lobby.lobbyForceMaxNum,
        lobby_tags: lobby.lobbyTags,
        lobby_camps:
          lobby.isLobbyCompetitive && lobby.isAsymmetric
            ? lobby.lobbyCamps.map((c) => c.trim()).filter(Boolean)
            : [],
        lobby_player_num: lobby.isLobbyCompetitive ? lobby.lobbyPlayerNum : 0,
        lobby_normal_mode: lobby.isLobbyCompetitive ? lobby.lobbyNormalMode : false,
        lobby_reconnect_time: lobby.isLobbyCompetitive ? lobby.lobbyReconnectTime : 0,
        is_lobby_competitive: lobby.isLobbyCompetitive,
        is_asymmetric: lobby.isLobbyCompetitive && lobby.isAsymmetric,
        lobby_commercialize: Boolean(raw.lobby_commercialize),
      }
    : {
        lobby_min_num: readNumber(raw, ["lobby_min_num"]),
        lobby_max_num: readNumber(raw, ["lobby_max_num"]),
        lobby_force_max_num: readNumber(raw, ["lobby_force_max_num"]),
        lobby_tags: Array.isArray(raw.lobby_tags) ? raw.lobby_tags : [],
        lobby_camps: Array.isArray(raw.lobby_camps) ? raw.lobby_camps : [],
        lobby_player_num: readNumber(raw, ["lobby_player_num"]),
        lobby_normal_mode: Boolean(raw.lobby_normal_mode),
        lobby_reconnect_time: readNumber(raw, ["lobby_reconnect_time"]),
        is_lobby_competitive: Boolean(raw.is_lobby_competitive),
        is_asymmetric: Boolean(raw.is_asymmetric),
        lobby_commercialize: Boolean(raw.lobby_commercialize),
      };

  // Prerequisite mods
  const nextPrereqItems = Array.isArray(form.prerequisiteItems)
    ? form.prerequisiteItems.map((p) => ({ item_id: p.itemId, item_name: p.itemName }))
    : Array.isArray(raw.prerequisite_items)
      ? raw.prerequisite_items
      : [];
  const nextPrereqIds = Array.isArray(form.prerequisiteItems)
    ? form.prerequisiteItems.map((p) => p.itemId).filter(Boolean)
    : Array.isArray(raw.prerequisite_item_ids) && raw.prerequisite_item_ids.length > 0
      ? raw.prerequisite_item_ids
      : nextPrereqItems
          .map((p) => readString(asRecord(p), ["item_id"]))
          .filter(Boolean);

  const isOriginal = isPrerequisite ? true : form.isOriginal !== false;
  const corpProofSingle = isOriginal
    ? null
    : extractCorpProofSingleUrl(form, readString(raw, ["corp_proof_image"])) || null;

  const syncPcFlag = isPrerequisite
    ? false
    : typeof form.syncPcFlag === "boolean"
      ? form.syncPcFlag
      : Boolean(raw.sync_pc_flag);

  const nextInfo = (form.info || form.peGameIntroduction || "").trim() || readString(raw, ["info"]);

  const payload: Record<string, unknown> = {
    is_check_apply: Boolean(form.isCheckApply),
    pre_review_video: readString(raw, ["pre_review_video"]) || "{}",
    item_name: form.itemName?.trim() || readString(raw, ["item_name"]),
    item_id: readString(raw, ["item_id"], itemId),
    item_version: readString(raw, ["item_version"]),
    normal_number: readString(raw, ["normal_number"]),
    mc_version: parseStringArray(raw.mc_version),
    online_platform: Array.isArray(raw.online_platform) ? raw.online_platform : [],
    label_type_list: nextLabelTypeList,
    pri_type: priType,
    sub_type: typeof form.subType === "number" ? form.subType : readNumber(raw, ["sub_type"]),
    mod_second_type:
      priType === PE_PRI_TYPE_ADDON
        ? typeof form.modSecondType === "number"
          ? form.modSecondType
          : readNumber(raw, ["mod_second_type"])
        : 0,
    mod_version:
      priType === PE_PRI_TYPE_ADDON && typeof form.modVersion === "string" && form.modVersion.trim()
        ? form.modVersion.trim()
        : readString(raw, ["mod_version"]),
    info: nextInfo,
    rarity: readNumber(raw, ["rarity"]),
    tag: nextTag,
    multi_tags: readString(raw, ["multi_tags"]) || "0",
    requirement: Array.isArray(raw.requirement) ? raw.requirement : [],
    mod_id: readNumber(raw, ["mod_id"]),
    java_version: readString(raw, ["java_version"]),
    update_summary:
      typeof form.updateSummary === "string"
        ? form.updateSummary.trim()
        : readString(raw, ["update_summary"]),
    current_change_log:
      typeof form.currentChangeLog === "string"
        ? form.currentChangeLog.trim()
        : readString(raw, ["current_change_log"]),
    activity_desc:
      typeof form.activityDesc === "string"
        ? form.activityDesc.trim()
        : readString(raw, ["activity_desc"]),
    pe_game_introduction: readString(raw, ["pe_game_introduction"]),
    body_type: readString(raw, ["body_type"]),
    vanity_number: readString(raw, ["vanity_number"]),
    remove_domain_server_reason: readString(raw, ["remove_domain_server_reason"]),

    price_type: resolvedPrice.priceType,
    price_rank: resolvedPrice.priceRank,
    trial_duration: readNumber(raw, ["trial_duration"]),
    price: resolvedPrice.price,
    ios_price: priceUnchanged ? readNumber(raw, ["ios_price"], resolvedPrice.price) : resolvedPrice.price,
    ios_price_type: priceUnchanged
      ? readString(raw, ["ios_price_type"], resolvedPrice.priceType)
      : resolvedPrice.priceType,
    ios_jelly_id: readString(raw, ["ios_jelly_id"]),
    android_price: priceUnchanged
      ? readNumber(raw, ["android_price"], resolvedPrice.price)
      : resolvedPrice.price,
    android_price_type: priceUnchanged
      ? readString(raw, ["android_price_type"], resolvedPrice.priceType)
      : resolvedPrice.priceType,
    adv_obtain_num: readNumber(raw, ["adv_obtain_num"]),
    force_encrypt: Boolean(raw.force_encrypt),
    pure: Boolean(raw.pure),
    claim_item_enabled: Boolean(raw.claim_item_enabled),
    exchange_currency: readNumber(raw, ["exchange_currency"]),
    exchange_currency_type: readString(raw, ["exchange_currency_type"]) || "ordinary",
    decompose_currency: readNumber(raw, ["decompose_currency"]),
    decompose_currency_type: readString(raw, ["decompose_currency_type"]) || "ordinary",
    discount: nextDiscounts,
    charge_type: readString(raw, ["charge_type"]),
    charge_desc: readString(raw, ["charge_desc"]),

    ...lobbyFields,

    pe_item_id: Array.isArray(raw.pe_item_id) ? raw.pe_item_id : [],
    pe_emotes_id: Array.isArray(raw.pe_emotes_id) ? raw.pe_emotes_id : [],
    pe_mc_item_id: Array.isArray(raw.pe_mc_item_id) ? raw.pe_mc_item_id : [],
    pe_home_cash: Array.isArray(raw.pe_home_cash) ? raw.pe_home_cash : [],
    pe_frame_id: Array.isArray(raw.pe_frame_id) ? raw.pe_frame_id : [],
    pe_furniture_id: Array.isArray(raw.pe_furniture_id) ? raw.pe_furniture_id : [],
    pe_six_month_vip_id: Array.isArray(raw.pe_six_month_vip_id) ? raw.pe_six_month_vip_id : [],
    pe_passport_ten_id: Array.isArray(raw.pe_passport_ten_id) ? raw.pe_passport_ten_id : [],
    pe_user_background_id: Array.isArray(raw.pe_user_background_id) ? raw.pe_user_background_id : [],
    pe_activity_coupon: Array.isArray(raw.pe_activity_coupon) ? raw.pe_activity_coupon : [],
    pe_chat_bubble_id: Array.isArray(raw.pe_chat_bubble_id) ? raw.pe_chat_bubble_id : [],
    pe_one_month_vip_id: Array.isArray(raw.pe_one_month_vip_id) ? raw.pe_one_month_vip_id : [],
    pe_lottery_chance: Array.isArray(raw.pe_lottery_chance) ? raw.pe_lottery_chance : [],

    subject_id: raw.subject_id ? raw.subject_id : null,
    is_sync: Boolean(raw.is_sync),
    sync_pc_flag: syncPcFlag,
    vip_only: Boolean(raw.vip_only),
    is_season_mod: Boolean(raw.is_season_mod),
    activity_only: Boolean(raw.activity_only),
    searchable: Boolean(raw.searchable),
    is_original: isOriginal,
    ...(corpProofSingle ? { corp_proof_image: corpProofSingle } : {}),
    anti_cheat_enable: isPrerequisite ? 0 : readNumber(raw, ["anti_cheat_enable"]),
    version_compatible_enable: Boolean(raw.version_compatible_enable),
    mount_call_enabled: isPrerequisite ? false : Boolean(form.mountCallEnabled),
    is_ea: readNumber(raw, ["is_ea"]),
    achievement_enabled: isPrerequisite ? 0 : readNumber(raw, ["achievement_enabled"]),
    achievement_configs: isPrerequisite
      ? []
      : Array.isArray(raw.achievement_configs)
        ? raw.achievement_configs
        : [],
    achievement_background_url: isPrerequisite
      ? ""
      : readString(raw, ["achievement_background_url"]),
    is_spigot: Boolean(raw.is_spigot),
    banner_pic: readString(raw, ["banner_pic"]),
    season_begin: readNumber(raw, ["season_begin"]),
    is_lottery_reward: Boolean(raw.is_lottery_reward),
    item_update_push: Boolean(raw.item_update_push),
    lottery_id: readNumber(raw, ["lottery_id"]),
    is_persona: Boolean(raw.is_persona),
    is_recommend: Boolean(raw.is_recommend),
    need_method_uuid: Boolean(raw.need_method_uuid),
    need_behaviour_uuid: Boolean(raw.need_behaviour_uuid),
    dyeing_origin: Boolean(raw.dyeing_origin),
    is_vip_benefit: Boolean(raw.is_vip_benefit),
    is_test_server: Boolean(raw.is_test_server),
    is_access_by_uid: Boolean(raw.is_access_by_uid),
    is_can_comment: Boolean(raw.is_can_comment),
    is_quick_upload: Boolean(raw.is_quick_upload),
    weak_offline: Boolean(form.weakOffline),
    weak_offline_reason: form.weakOffline ? String(form.weakOfflineReason || "").trim() : "",
    running_status: readString(raw, ["running_status"]) || "normal",
    is_domain_server_item: form.isDomainServerItem ? 1 : 0,
    main_city: Boolean(raw.main_city),
    pe_is_add_play_plan: peIsAddPlayPlan,
    ...(isPlayPlanExpired
      ? { play_plan_expire_month: 0 }
      : { play_plan_expire_time: rawPlayPlanExpireTime }),

    dyeing_relation: parseJsonObject(raw.dyeing_relation),
    dyeing: readString(raw, ["dyeing"]),
    persona_mtypeid: readNumber(raw, ["persona_mtypeid"]),
    persona_stypeid: readNumber(raw, ["persona_stypeid"]),
    relate_item_id: resolveRelateItemId(form.isRelatedMod, form.relatedItemId, raw.relate_item_id),
    prerequisite_item_ids: nextPrereqIds,
    prerequisite_items: nextPrereqItems,
    relate_item_weak_offline: Boolean(raw.relate_item_weak_offline),
    white_list: parseJsonArray(raw.white_list ?? raw.whitelist),
    silent_white_list: Array.isArray(raw.silent_white_list) ? raw.silent_white_list : [],
    is_joint_activity: Boolean(raw.is_joint_activity),
    joint_activity_detail: parseJsonObject(raw.joint_activity_detail),
    joint_activity_name: readString(raw, ["joint_activity_name"]),
    joint_activity_tag: Array.isArray(raw.joint_activity_tag) ? raw.joint_activity_tag : [],
    collection_id: readString(raw, ["collection_id"]) || "0",
    collection_name: readString(raw, ["collection_name"]),
    is_official_item: Boolean(raw.is_official_item),
    openbeta_time: raw.openbeta_time ?? null,
    commercial_time: raw.commercial_time ?? null,

    res: nextRes,
    channel: isPrerequisite
      ? []
      : buildPeChannelUpdatePayload(form.channels || [], raw.channel, consts),
    video_info_list: isPrerequisite ? [] : buildVideoPayload(form.videos || []),
    dlc_info: buildDlcInfo(form, raw.dlc_info),
    guide_list: Array.isArray(raw.guide_list) ? raw.guide_list : [],
  };

  if (syncPcFlag) {
    payload.sync_item_info = buildPcSyncItemPayload(form, raw.sync_item_info, consts);
  }

  return payload;
}

export function buildNewPeWorkPayload(
  input: PeWorkSavePayloadInput,
  consts?: ReleaseConstsData | null,
): Record<string, unknown> {
  const priType = input.priType || 1;
  const isPrerequisite = priType === PE_PRI_TYPE_PREREQUISITE;
  const isLobby = priType === PE_PRI_TYPE_LOBBY;
  const { priceType, priceRank, price } = resolvePriceFields({
    priType,
    priceType: input.priceType,
    priceRank: input.priceRank,
    price: input.price,
  });

  const resEntries = input.resFile?.fileInfo
    ? [
        {
          res_url: input.resFile.fileInfo,
          res_name: input.resFile.fileName,
          mc_version: [],
          add_version: input.addVersion !== false,
        },
      ]
    : [];

  const intro = (input.info || input.peGameIntroduction || input.brief || "").trim();
  const prereqIds = input.prerequisiteItems.map((p) => p.itemId).filter(Boolean);
  const lobby = input.lobby || createDefaultLobbySettings();

  const peConstsVersionById = new Map<number, number>();
  for (const ch of consts?.peImageChannels || []) {
    if (ch.id > 0 && ch.version > 0) peConstsVersionById.set(ch.id, ch.version);
  }

  const createChannels = isPrerequisite
    ? []
    : (input.channels || [])
        .filter((c) => Boolean(c.fileInfo || c.channelUrl))
        .map((c) => ({
          channel_id: c.channelId,
          channel_url: c.fileInfo ?? c.channelUrl ?? "",
          version: (c.version > 0 ? c.version : 0) || peConstsVersionById.get(c.channelId) || 1,
        }));

  const isOriginal = isPrerequisite ? true : input.isOriginal !== false;
  const corpProofSingle = isOriginal ? undefined : extractCorpProofSingleUrl(input) || undefined;

  const payload: Record<string, unknown> = {
    item_name: input.itemName.trim(),
    item_id: "",
    item_version: "0.1",
    vanity_number: "",
    normal_number: "",
    remove_domain_server_reason: "",
    mc_version: [],
    online_platform: ["android", "ios"],
    label_type_list: priType === PE_PRI_TYPE_ADDON ? input.recommendTags || [] : [],
    pri_type: priType,
    sub_type: input.subType || 0,
    mod_second_type: priType === PE_PRI_TYPE_ADDON ? input.modSecondType || 0 : 0,
    mod_version: priType === PE_PRI_TYPE_ADDON ? input.modVersion || "" : "",
    info: intro,
    rarity: 0,
    lobby_min_num: isLobby ? lobby.lobbyMinNum : 0,
    lobby_max_num: isLobby ? lobby.lobbyMaxNum : 0,
    lobby_force_max_num: isLobby ? lobby.lobbyForceMaxNum : 10,
    lobby_tags: isLobby ? lobby.lobbyTags : [],
    is_lobby_competitive: isLobby ? lobby.isLobbyCompetitive : false,
    is_asymmetric: isLobby && lobby.isLobbyCompetitive ? lobby.isAsymmetric : false,
    lobby_camps:
      isLobby && lobby.isLobbyCompetitive && lobby.isAsymmetric
        ? lobby.lobbyCamps.map((c) => c.trim()).filter(Boolean)
        : [],
    lobby_player_num: isLobby && lobby.isLobbyCompetitive ? lobby.lobbyPlayerNum : 0,
    lobby_normal_mode: isLobby && lobby.isLobbyCompetitive ? lobby.lobbyNormalMode : false,
    lobby_reconnect_time: isLobby && lobby.isLobbyCompetitive ? lobby.lobbyReconnectTime : 0,
    lobby_commercialize: false,
    include_map: priType === 1,
    tag: isPrerequisite ? [] : buildTagPayload(input.tags),
    tags: [],
    multi_tags: "",
    requirement: [],
    mod_id: 0,
    available_scope: "all",
    force_encrypt: false,
    price_type: priceType,
    price_rank: priceRank,
    trial_duration: 0,
    price,
    ios_price: price,
    ios_price_type: priceType,
    ios_jelly_id: "",
    android_price: price,
    android_price_type: priceType,
    adv_obtain_num: 0,
    brief: (input.brief || "").trim(),
    pe_game_introduction: "",
    update_summary: (input.updateSummary || "").trim(),
    current_change_log: (input.currentChangeLog || "").trim(),
    activity_desc: (input.activityDesc || "").trim(),
    game_host: "",
    pure: false,
    java_version: "",
    claim_item_enabled: false,
    body_type: "",
    dyeing_relation: {},
    dyeing: "",
    pe_item_id: [],
    pe_emotes_id: [],
    pe_mc_item_id: [],
    pe_home_cash: [],
    pe_frame_id: [],
    pe_furniture_id: [],
    pe_six_month_vip_id: [],
    pe_passport_ten_id: [],
    pe_user_background_id: [],
    pe_activity_coupon: [],
    pe_chat_bubble_id: [],
    pe_one_month_vip_id: [],
    pe_lottery_chance: [],
    subject_id: null,
    is_sync: false,
    vip_only: false,
    is_season_mod: false,
    activity_only: false,
    searchable: true,
    is_original: isOriginal,
    anti_cheat_enable: 0,
    version_compatible_enable: false,
    mount_call_enabled: isPrerequisite ? false : Boolean(input.mountCallEnabled),
    is_ea: 0,
    achievement_enabled: 0,
    achievement_configs: [],
    achievement_background_url: "",
    is_spigot: false,
    banner_pic: "",
    season_begin: 0,
    is_lottery_reward: false,
    item_update_push: true,
    lottery_id: 0,
    is_persona: false,
    is_recommend: false,
    exchange_currency: 0,
    exchange_currency_type: "ordinary",
    decompose_currency: 0,
    decompose_currency_type: "ordinary",
    persona_mtypeid: 0,
    persona_stypeid: 0,
    need_method_uuid: false,
    need_behaviour_uuid: false,
    dyeing_origin: false,
    is_vip_benefit: false,
    is_test_server: false,
    is_access_by_uid: false,
    is_can_comment: false,
    weak_offline: false,
    weak_offline_reason: "",
    is_quick_upload: false,
    running_status: "normal",
    white_list: [],
    silent_white_list: [],
    is_joint_activity: false,
    joint_activity_detail: {},
    joint_activity_name: "",
    joint_activity_tag: [],
    collection_id: 0,
    collection_name: "",
    is_official_item: false,
    openbeta_time: null,
    commercial_time: null,
    main_city: false,
    is_domain_server_item: input.isDomainServerItem ? 1 : 0,
    pe_is_add_play_plan: isPrerequisite ? false : Boolean(input.peIsAddPlayPlan),
    sync_pc_flag: isPrerequisite ? false : Boolean(input.syncPcFlag),
    relate_item_id: resolveRelateItemId(input.isRelatedMod, input.relatedItemId),
    prerequisite_item_ids: prereqIds,
    prerequisite_items: input.prerequisiteItems.map((p) => ({
      item_id: p.itemId,
      item_name: p.itemName,
    })),
    dlc_info: buildDlcInfo(input),
    discount:
      isPrerequisite || priceType === "free" ? [] : buildDiscountPayload(input.discounts || []),
    res: resEntries,
    channel: createChannels,
    video_info_list: isPrerequisite ? [] : buildVideoPayload(input.videos || []),
    guide_list: [],
    charge_type: "worlds",
    charge_desc: `${input.itemName.trim()}付费备注`,
    is_check_apply: Boolean(input.isCheckApply),
  };

  if (corpProofSingle) {
    payload.corp_proof_image = corpProofSingle;
  }
  if (!isPrerequisite && input.syncPcFlag) {
    payload.sync_item_info = buildPcSyncItemPayload(input, {}, consts);
  }

  return payload;
}

/**
 * Build a NetEase-compliant `PUT items/categories/pe/{itemId}/apply_review` body.
 * Matches `ApplyReviewDTO` with `explicitNulls = false`: NEVER sends `conflict_notify_type: null`
 * (NetEase rejects JSON null with `params error`), and defaults `is_check_apply: false`.
 */
export function buildApplyReviewPayload(params: {
  reviewText?: string;
  isCheckApply?: boolean;
  conflictNotify?: number;
  conflictNotifyType?: number[];
}): Record<string, unknown> {
  const notifyTypes = Array.isArray(params.conflictNotifyType)
    ? params.conflictNotifyType.filter((n) => Number.isInteger(n) && n > 0)
    : [];
  const payload: Record<string, unknown> = {
    apply_review_text: String(params.reviewText || "").trim(),
    conflict_notify: notifyTypes.length > 0 ? (params.conflictNotify ?? 1) : (params.conflictNotify ?? 0),
    is_check_apply: params.isCheckApply === true,
  };
  if (notifyTypes.length > 0) {
    payload.conflict_notify_type = notifyTypes;
  }
  return payload;
}
