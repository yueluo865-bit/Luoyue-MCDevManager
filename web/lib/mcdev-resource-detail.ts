import type { PeChannelDef, ReleaseResourceChannel, WorkItemStatus } from "./mcdev-release-types";

export type ResourceDetailPlatform = "pe" | "pc";

export interface ResourceDetailGalleryImage {
  url: string;
  label: string;
  channelId?: number;
  width?: number;
  height?: number;
}

export interface ResourceDetailVideo {
  url: string;
  cover: string;
  size: number;
}

export interface ResourceDetailPackage {
  resId: string;
  resName: string;
  resSize: number;
  resTime: string;
  resMd5: string;
}

export interface ResourceDetailComment {
  id: string;
  nickname: string;
  content: string;
  stars: number;
  publishTime: string;
  replies: string[];
  replyCount: number;
  hasReply: boolean;
}

export interface ResourceDetailFeedback {
  id: string;
  nickname: string;
  feedbackType?: string;
  content: string;
  images?: string[];
  publishTime: string;
  replies: string[];
  replyCount: number;
  hasReply: boolean;
  forbidReply: boolean;
}

export interface ResourceDetailStats {
  totalDownloads: number | null;
  downloadsSource: "official" | "analytics" | "none";
  downloadsNote: string;
  averageRating: number | null;
  ratingCount: number;
  commentCount: number;
  ratingBreakdown: Record<1 | 2 | 3 | 4 | 5, number>;
  totalPurchases: number | null;
  totalFans: number | null;
}

export interface ResourceDetailData {
  itemId: string;
  itemName: string;
  platform: ResourceDetailPlatform;
  platformLabel: string;
  authorName: string;
  status: WorkItemStatus;
  rawStatus: string;
  priType: number;
  priTypeLabel: string;
  subType: number;
  modCode: string;
  itemVersion: string;
  modVersion: string;
  priceType: string;
  price: number;
  priceLabel: string;
  iconUrl: string;
  galleryImages: ResourceDetailGalleryImage[];
  videos: ResourceDetailVideo[];
  introHtml: string;
  brief: string;
  updateSummary: string;
  currentChangeLog: string;
  tags: string[];
  resList: ResourceDetailPackage[];
  createTime: string;
  onlineTime: string;
  applyReviewTime: string;
  syncPcFlag: boolean;
  isSync: boolean;
  syncItemStatus: string;
  weakOffline: boolean;
  weakOfflineReason: string;
  stats: ResourceDetailStats;
  comments: ResourceDetailComment[];
  commentsTruncated: boolean;
  feedbacks: ResourceDetailFeedback[];
}

export interface ResourceAnalyticsSummary {
  totalDownloads: number | null;
  totalPurchases: number | null;
  totalFans: number | null;
  averageStars: number | null;
  startDate: string;
  endDate: string;
  daysCount: number;
}

const MC_COLOR_MAP: Record<string, string> = {
  "0": "#18181b",
  "1": "#1d4ed8",
  "2": "#15803d",
  "3": "#0e7490",
  "4": "#b91c1c",
  "5": "#7e22ce",
  "6": "#d97706",
  "7": "#64748b",
  "8": "#52525b",
  "9": "#3b82f6",
  a: "#16a34a",
  b: "#06b6d4",
  c: "#ef4444",
  d: "#d946ef",
  e: "#eab308",
  f: "#ffffff",
  g: "#ca8a04",
};

const SAFE_STYLE_PROPS = new Set([
  "color",
  "background-color",
  "background",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-align",
  "font-size",
  "line-height",
  "padding",
  "padding-left",
  "padding-right",
  "padding-top",
  "padding-bottom",
  "border-radius",
  "margin",
  "margin-top",
  "margin-bottom",
]);

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeInlineStyle(styleValue: string): string {
  const safeParts: string[] = [];
  for (const decl of styleValue.split(";")) {
    const colon = decl.indexOf(":");
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!SAFE_STYLE_PROPS.has(prop) || !val) continue;
    // Block CSS url(), expression(), javascript:, var(), @import, or gradients
    if (/url\s*\(|expression\s*\(|javascript:|gradient\s*\(|@import/i.test(val)) continue;
    if (val.length > 80) continue;
    safeParts.push(`${prop}: ${val}`);
  }
  return safeParts.join("; ");
}

function renderMinecraftPlainLine(line: string): string {
  if (!line.includes("§")) {
    return escapeHtml(line).replace(
      /(https?:\/\/[^\s<>"'()]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>',
    );
  }

  let html = "";
  let color = "";
  let bold = false;
  let italic = false;
  let underline = false;
  let strike = false;
  let buf = "";

  const flush = () => {
    if (!buf) return;
    const escaped = escapeHtml(buf);
    const styles: string[] = [];
    if (color) styles.push(`color: ${color}`);
    if (bold) styles.push("font-weight: 700");
    if (italic) styles.push("font-style: italic");
    const decs: string[] = [];
    if (underline) decs.push("underline");
    if (strike) decs.push("line-through");
    if (decs.length) styles.push(`text-decoration: ${decs.join(" ")}`);
    html += styles.length ? `<span style="${styles.join("; ")}">${escaped}</span>` : escaped;
    buf = "";
  };

  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "§" && i + 1 < line.length) {
      const code = line[i + 1].toLowerCase();
      if (code in MC_COLOR_MAP) {
        flush();
        color = MC_COLOR_MAP[code];
        i += 1;
        continue;
      }
      if (code === "l") {
        flush();
        bold = true;
        i += 1;
        continue;
      }
      if (code === "o") {
        flush();
        italic = true;
        i += 1;
        continue;
      }
      if (code === "n") {
        flush();
        underline = true;
        i += 1;
        continue;
      }
      if (code === "m") {
        flush();
        strike = true;
        i += 1;
        continue;
      }
      if (code === "r") {
        flush();
        color = "";
        bold = false;
        italic = false;
        underline = false;
        strike = false;
        i += 1;
        continue;
      }
    }
    buf += line[i];
  }
  flush();
  return html;
}

/**
 * Safely renders NetEase resource rich-text introductions (`info` / `brief`),
 * preserving benign inline colors/highlights/images while stripping scripts,
 * event handlers, iframes, and unsafe CSS expressions. Also supports Minecraft
 * `§` formatting codes when descriptions are plain text.
 */
export function sanitizeResourceIntroHtml(raw: string): string {
  const text = String(raw || "").trim();
  if (!text) return "";

  const looksLikeHtml =
    /<\/?(p|div|br|span|a|ul|ol|li|b|strong|i|em|u|s|img|table|tr|td|th|h[1-6]|pre|blockquote|font|hr)\b/i.test(
      text,
    );

  if (!looksLikeHtml) {
    const lines = text.split(/\r?\n/);
    return lines
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return '<p class="res-intro-spacer"><br /></p>';
        if (trimmed.startsWith(">") && trimmed.length > 1) {
          return `<blockquote>${renderMinecraftPlainLine(trimmed.slice(1).trim())}</blockquote>`;
        }
        return `<p>${renderMinecraftPlainLine(line)}</p>`;
      })
      .join("");
  }

  let cleaned = text
    .replace(
      /<(script|style|iframe|object|embed|form|input|button|textarea|meta|link|base|svg)\b[\s\S]*?<\/\1>/gi,
      "",
    )
    .replace(
      /<(script|style|iframe|object|embed|form|input|button|textarea|meta|link|base|svg)\b[^>]*\/?>/gi,
      "",
    )
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "")
    .replace(/\s(href|src)\s*=\s*javascript:[^\s>]+/gi, "")
    .replace(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_m, dq?: string, sq?: string) => {
      const safe = sanitizeInlineStyle(dq ?? sq ?? "");
      return safe ? ` style="${safe}"` : "";
    });

  // Ensure external links open safely in a new tab
  cleaned = cleaned.replace(/<a\b([^>]*)>/gi, (_match, attrs: string) => {
    const cleanAttrs = attrs
      .replace(/\starget\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\srel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    return `<a${cleanAttrs} target="_blank" rel="noopener noreferrer">`;
  });

  return cleaned;
}

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function readStr(rec: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
}

function readNum(rec: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

function isHttpUrl(val: string): boolean {
  return /^https?:\/\//i.test(val.trim());
}

/**
 * Extracts a clean icon thumbnail and deduplicated carousel showcase gallery
 * from NetEase PE/PC resource detail payloads (never including copyright proof images).
 */
export function collectResourceGallery(
  raw: Record<string, unknown>,
  channels: ReleaseResourceChannel[],
  channelDefs: PeChannelDef[] = [],
): { iconUrl: string; galleryImages: ResourceDetailGalleryImage[] } {
  const defById = new Map<number, PeChannelDef>();
  for (const def of channelDefs) defById.set(def.id, def);

  const seenUrls = new Set<string>();
  const wideImages: ResourceDetailGalleryImage[] = [];
  const otherImages: ResourceDetailGalleryImage[] = [];
  let squareIcon = "";

  const pushUnique = (
    url: string,
    label: string,
    meta?: { channelId?: number; width?: number; height?: number },
  ) => {
    const trimmed = url.trim();
    if (!isHttpUrl(trimmed) || seenUrls.has(trimmed)) return;
    seenUrls.add(trimmed);
    const entry: ResourceDetailGalleryImage = {
      url: trimmed,
      label,
      ...(meta?.channelId ? { channelId: meta.channelId } : {}),
      ...(meta?.width ? { width: meta.width } : {}),
      ...(meta?.height ? { height: meta.height } : {}),
    };
    const isSquare =
      meta?.width && meta?.height ? Math.abs(meta.width - meta.height) <= Math.max(meta.width, meta.height) * 0.15 : false;
    const isWide = meta?.width && meta?.height ? meta.width > meta.height * 1.15 : false;
    if (isSquare && !squareIcon) squareIcon = trimmed;
    if (isWide) wideImages.push(entry);
    else otherImages.push(entry);
  };

  // Explicit brief_image_urls / detail_images if NetEase returns them
  const rawBriefImgs = [
    ...(Array.isArray(raw.brief_image_urls) ? raw.brief_image_urls : []),
    ...(Array.isArray(raw.detail_images) ? raw.detail_images : []),
  ];
  for (let i = 0; i < rawBriefImgs.length; i += 1) {
    const entry = rawBriefImgs[i];
    const u = typeof entry === "string" ? entry : readStr(asObj(entry), ["url", "image_url", "cdn_url"]);
    if (u) pushUnique(u, `展示图 ${i + 1}`, { width: 16, height: 9 });
  }

  // Official image channels (exclude channel 7 video cover if regular images exist)
  const nonVideoChannels = channels.filter((c) => c.channelId !== 7 && isHttpUrl(c.channelUrl));
  const videoCoverChannels = channels.filter((c) => c.channelId === 7 && isHttpUrl(c.channelUrl));

  for (const ch of nonVideoChannels) {
    const def = defById.get(ch.channelId);
    pushUnique(ch.channelUrl, def?.title || `展示图 #${ch.channelId}`, {
      channelId: ch.channelId,
      width: def?.width,
      height: def?.height,
    });
  }

  // Fallback top-level cover / icon fields
  const directIcon = readStr(raw, ["icon_url", "title_image_url", "cover", "cover_url", "banner_pic"]);
  if (directIcon && isHttpUrl(directIcon)) {
    if (!squareIcon) squareIcon = directIcon;
    pushUnique(directIcon, "作品封面");
  }

  if (wideImages.length === 0 && otherImages.length === 0) {
    for (const ch of videoCoverChannels) {
      pushUnique(ch.channelUrl, "视频封面", { channelId: ch.channelId });
    }
  }

  const galleryImages = [...wideImages, ...otherImages];
  const iconUrl =
    squareIcon ||
    (directIcon && isHttpUrl(directIcon) ? directIcon : "") ||
    otherImages[0]?.url ||
    galleryImages[0]?.url ||
    "";

  return { iconUrl, galleryImages };
}

/**
 * Filters NetEase comment or feedback rows strictly to the target resource.
 */
export function filterRecordsForResource(
  rows: Record<string, unknown>[],
  itemId: string,
  itemName = "",
): Record<string, unknown>[] {
  const targetId = itemId.trim();
  const targetName = itemName.trim();
  if (!targetId && !targetName) return [];

  return rows.filter((row) => {
    const rowId = readStr(row, ["iid", "item_id", "itemId", "res_id", "resId"]);
    if (rowId && targetId) return rowId === targetId;
    if (!rowId && targetName) {
      const rowName = readStr(row, ["res_name", "resName", "item_name", "itemName"]);
      return rowName === targetName;
    }
    return false;
  });
}

/**
 * Aggregates resource downloads, rating score, rating count, comment count,
 * and 5★–1★ distribution from official detail fields, comments, and analytics.
 */
export function computeResourceStats(input: {
  raw: Record<string, unknown>;
  comments: ResourceDetailComment[];
  commentsServerCount?: number | null;
  analytics?: ResourceAnalyticsSummary | null;
}): ResourceDetailStats {
  const { raw, comments, commentsServerCount, analytics } = input;

  // 1. Downloads
  const directDownloads = readNum(raw, [
    "download_num",
    "total_download",
    "total_download_num",
    "download_count",
    "down_num",
  ]);
  let totalDownloads: number | null = null;
  let downloadsSource: "official" | "analytics" | "none" = "none";
  let downloadsNote = "";
  if (directDownloads !== null && directDownloads >= 0) {
    totalDownloads = Math.round(directDownloads);
    downloadsSource = "official";
    downloadsNote = "官方资源详情总下载量";
  } else if (analytics && analytics.totalDownloads !== null) {
    totalDownloads = Math.round(analytics.totalDownloads);
    downloadsSource = "analytics";
    downloadsNote = analytics.endDate
      ? `官方累计下载量（截至 ${analytics.endDate}）`
      : "官方累计下载量";
  }

  // 2. Rating breakdown from matched comments
  const ratingBreakdown: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let ratedSum = 0;
  let ratedLocalCount = 0;
  for (const c of comments) {
    const star = Math.round(c.stars);
    if (star >= 1 && star <= 5) {
      ratingBreakdown[star as 1 | 2 | 3 | 4 | 5] += 1;
      ratedSum += c.stars;
      ratedLocalCount += 1;
    }
  }

  const directStars = readNum(raw, ["avg_stars", "stars", "score", "rate", "star"]);
  const directRatingCount = readNum(raw, ["star_num", "rate_num", "rating_count", "score_num", "stars_count"]);
  const directCommentCount = readNum(raw, ["comment_num", "comment_count", "comments_count"]);

  let averageRating: number | null = null;
  if (directStars !== null && directStars > 0 && directStars <= 5) {
    averageRating = Math.round(directStars * 10) / 10;
  } else if (ratedLocalCount > 0) {
    averageRating = Math.round((ratedSum / ratedLocalCount) * 10) / 10;
  } else if (analytics?.averageStars && analytics.averageStars > 0) {
    averageRating = Math.round(analytics.averageStars * 10) / 10;
  }

  const ratingCount = Math.max(
    directRatingCount !== null && directRatingCount >= 0 ? Math.round(directRatingCount) : 0,
    ratedLocalCount,
  );
  const commentCount = Math.max(
    directCommentCount !== null && directCommentCount >= 0 ? Math.round(directCommentCount) : 0,
    typeof commentsServerCount === "number" && commentsServerCount > 0 ? Math.round(commentsServerCount) : 0,
    comments.length,
  );

  return {
    totalDownloads,
    downloadsSource,
    downloadsNote,
    averageRating,
    ratingCount,
    commentCount,
    ratingBreakdown,
    totalPurchases: analytics?.totalPurchases ?? null,
    totalFans: analytics?.totalFans ?? null,
  };
}

export function formatResourcePriceBadge(priceType: string, price: number): string {
  const pt = (priceType || "").toLowerCase();
  if (pt === "free" || !price || price <= 0) return "免费";
  if (pt === "diamond") return `${price} 钻石`;
  if (pt === "point" || pt === "emerald") return `${price} 绿宝石`;
  return `${price} ${priceType}`;
}
