import {
  asRecord,
  extractData,
  getItems,
  getSessionToken,
  json,
  mcDevGet,
  mcDevGetPaged,
  readNumber,
  readString,
  unauthorized,
} from "../_lib";
import { extractCommunityReplies } from "../../../mcdev/formatters";
import { formatShanghaiDateTime } from "../../../../lib/mcdev-mailbox-types";
import {
  getPriTypeLabel,
  normalizeWorkStatus,
  PE_PRI_TYPE_FALLBACK,
  PE_VIDEO_COVER_CHANNEL_ID,
  type PeChannelDef,
  type PeCommonOption,
  type ReleaseResourceChannel,
} from "../../../../lib/mcdev-release-types";
import {
  collectResourceGallery,
  computeResourceStats,
  filterRecordsForResource,
  formatResourcePriceBadge,
  sanitizeResourceIntroHtml,
  type ResourceAnalyticsSummary,
  type ResourceDetailComment,
  type ResourceDetailData,
  type ResourceDetailFeedback,
  type ResourceDetailPackage,
  type ResourceDetailPlatform,
  type ResourceDetailVideo,
} from "../../../../lib/mcdev-resource-detail";

export const dynamic = "force-dynamic";

const DETAIL_CACHE_TTL_MS = 90_000;
const AUTHOR_CACHE_TTL_MS = 10 * 60_000;
const CONSTS_CACHE_TTL_MS = 30 * 60_000;

const detailCache = new Map<string, { expiresAt: number; data: ResourceDetailData }>();
const authorCache = new Map<string, { expiresAt: number; nickname: string }>();
let liteConstsCache: {
  expiresAt: number;
  priTypes: PeCommonOption[];
  pcPriTypes: PeCommonOption[];
  peImageChannels: PeChannelDef[];
  pcImageChannels: PeChannelDef[];
} | null = null;

function hashTokenShort(token: string): string {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function extractUrlField(val: unknown): string {
  if (typeof val === "string") return val.trim();
  const rec = asRecord(val);
  const body = typeof rec.body === "string" ? rec.body : "";
  if (body) {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      if (typeof parsed.url === "string") return parsed.url.trim();
    } catch {
      const m = /"url"\s*:\s*"([^"]+)"/.exec(body);
      if (m) return m[1];
    }
  }
  return readString(rec, ["url", "cdn_url", "channel_url"]);
}

function getShanghaiYmd(offsetDays = 0): { dash: string; compact: string } {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "01";
  const y = get("year");
  const m = get("month");
  const day = get("day");
  return { dash: `${y}-${m}-${day}`, compact: `${y}${m}${day}` };
}

function parseChannelsList(raw: unknown): PeChannelDef[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: PeChannelDef[] = [];
  for (const ch of raw) {
    const rec = asRecord(ch);
    const id = readNumber(rec, ["id", "channel_id"]);
    if (id <= 0 || id === PE_VIDEO_COVER_CHANNEL_ID || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      title: readString(rec, ["title", "name", "desc"], `展示图 #${id}`),
      width: readNumber(rec, ["width"]),
      height: readNumber(rec, ["height"]),
      version: readNumber(rec, ["version"]),
      vipOnly: Boolean(rec.vip_only),
    });
  }
  return out;
}

function parseTitleList(raw: unknown): PeCommonOption[] {
  if (!Array.isArray(raw)) return [];
  const out: PeCommonOption[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    const id = readNumber(rec, ["id", "value"]);
    const title = readString(rec, ["title", "name", "label"]);
    if (id > 0 && title) out.push({ id, title });
  }
  return out;
}

async function getLiteConsts(token: string) {
  if (liteConstsCache && liteConstsCache.expiresAt > Date.now()) {
    return liteConstsCache;
  }
  const res = await mcDevGet(token, "items/mc_consts/", {}, { timeoutMs: 10_000 });
  const cData = asRecord(extractData(res.ok ? res.data : {}));
  const priTypeObj = asRecord(cData.pri_type);
  const channelObj = asRecord(cData.channel);

  const parsed = {
    expiresAt: Date.now() + CONSTS_CACHE_TTL_MS,
    priTypes: parseTitleList(priTypeObj.pe).length ? parseTitleList(priTypeObj.pe) : PE_PRI_TYPE_FALLBACK,
    pcPriTypes: parseTitleList(priTypeObj.comp),
    peImageChannels: parseChannelsList([
      ...(Array.isArray(channelObj.pe) ? channelObj.pe : []),
      ...(Array.isArray(channelObj.pe_multi) ? channelObj.pe_multi : []),
    ]),
    pcImageChannels: parseChannelsList(channelObj.comp),
  };
  if (res.ok) liteConstsCache = parsed;
  return parsed;
}

async function getAuthorNickname(token: string): Promise<string> {
  const key = hashTokenShort(token);
  const cached = authorCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.nickname;
  const res = await mcDevGet(token, "users/me", {}, { timeoutMs: 8_000 });
  if (!res.ok) return cached?.nickname ?? "";
  const data = asRecord(extractData(res.data));
  const nickname = readString(data, ["nickname", "name", "username"]);
  if (nickname) {
    authorCache.set(key, { expiresAt: Date.now() + AUTHOR_CACHE_TTL_MS, nickname });
  }
  return nickname;
}

function getDayRowsFromResult(rawPayload: unknown): Record<string, unknown>[] {
  const data = extractData(rawPayload);
  if (Array.isArray(data)) return data.map(asRecord);
  const rec = asRecord(data);
  for (const key of ["item", "items", "list", "data", "rows"]) {
    if (Array.isArray(rec[key])) return (rec[key] as unknown[]).map(asRecord);
  }
  return [];
}

function readOptionalNum(rec: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim() && Number.isFinite(Number(val))) return Number(val);
  }
  return null;
}

async function fetchCumulativeAnalytics(
  token: string,
  platform: ResourceDetailPlatform,
  itemId: string,
): Promise<ResourceAnalyticsSummary | null> {
  const apiPlatform = platform === "pc" ? "comp" : "pe";
  const today = getShanghaiYmd(0);

  const queryWindow = async (lookbackDays: number) => {
    const start = getShanghaiYmd(-lookbackDays);
    const res = await mcDevGet(
      token,
      "data_analysis/day_detail/",
      {
        platform: apiPlatform,
        category: apiPlatform,
        start_date: start.compact,
        end_date: today.compact,
        item_list_str: itemId,
        sort: "dateid",
        order: "ASC",
        start: 0,
        span: 1000,
        is_need_us_rank_data: true,
      },
      { timeoutMs: 10_000, noRetry: true },
    );
    return { res, start };
  };

  // NetEase `data_analysis/day_detail/` returns cumulative `download_num` (销售总量) per day
  // (official portal computes `Math.max(..., row.download_num)`), and keeps short windows fast.
  let chosen = await queryWindow(14);
  let rows = chosen.res.ok ? getDayRowsFromResult(chosen.res.data) : [];

  if (!chosen.res.ok || rows.length === 0) {
    const fallback60 = await queryWindow(60);
    if (fallback60.res.ok && getDayRowsFromResult(fallback60.res.data).length > 0) {
      chosen = fallback60;
      rows = getDayRowsFromResult(fallback60.res.data);
    }
  }

  if (!chosen.res.ok) return null;

  let maxDownloads: number | null = null;
  let purchases = 0;
  let hasPurchases = false;
  let fans = 0;
  let hasFans = false;
  const starValues: number[] = [];

  for (const row of rows) {
    const rowId = readString(row, ["iid", "item_id", "itemId"]);
    if (rowId && rowId !== itemId) continue;

    // `download_num` is cumulative total downloads as of that date — take the max/latest, NEVER sum!
    const dl = readOptionalNum(row, [
      "download_num",
      "downloadNum",
      "total_download_num",
      "totalDownloadNum",
      "downloads",
    ]);
    if (dl !== null && dl >= 0) {
      maxDownloads = maxDownloads === null ? dl : Math.max(maxDownloads, dl);
    }
    const buy = readOptionalNum(row, ["cnt_buy", "cntBuy", "buy_count", "purchase_count", "order_count"]);
    if (buy !== null) {
      purchases += Math.max(0, buy);
      hasPurchases = true;
    }
    const fn = readOptionalNum(row, ["focus_cnt", "focusCnt", "new_focus", "fans"]);
    if (fn !== null) {
      fans += Math.max(0, fn);
      hasFans = true;
    }
    const stars = readOptionalNum(row, ["star_adjusted", "avg_stars", "avgStars", "stars", "score"]);
    if (stars !== null && stars > 0 && stars <= 5) {
      starValues.push(stars);
    }
  }

  return {
    totalDownloads: maxDownloads !== null ? Math.round(maxDownloads) : null,
    totalPurchases: hasPurchases ? Math.round(purchases) : null,
    totalFans: hasFans ? Math.round(fans) : null,
    averageStars: starValues.length ? starValues[starValues.length - 1] : null,
    startDate: chosen.start.dash,
    endDate: today.dash,
    daysCount: rows.length,
  };
}

function normalizeComments(rows: Record<string, unknown>[]): ResourceDetailComment[] {
  const seen = new Set<string>();
  const out: ResourceDetailComment[] = [];

  for (const row of rows) {
    const id = readString(row, ["_id", "id", "comment_id", "commentId"]);
    const nickname = readString(row, ["nickname", "user_name", "username"], "匿名玩家");
    const content = readString(row, ["user_comment", "userComment", "content", "comment"]);
    const publishTime = formatShanghaiDateTime(
      row.publish_time ?? row.publishTime ?? row.create_time ?? row.createTime ?? row.time,
    );
    const dedupeKey = id || `${nickname}|${publishTime}|${content}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const stars = readNumber(row, ["stars", "star", "score"]);
    const replies = extractCommunityReplies(row);
    const commentedNum = readNumber(row, ["commented_num", "commentedNum"]);
    const replyCount = Math.max(replies.length, commentedNum);
    const hasReply = replyCount > 0 || Boolean(row.has_reply ?? row.is_reply ?? row.replied);

    out.push({
      id,
      nickname,
      content: content || "（仅评分，未填写文字评价）",
      stars,
      publishTime,
      replies,
      replyCount,
      hasReply,
    });
  }

  return out.sort((a, b) => b.publishTime.localeCompare(a.publishTime));
}

function normalizeFeedbacks(rows: Record<string, unknown>[]): ResourceDetailFeedback[] {
  const seen = new Set<string>();
  const out: ResourceDetailFeedback[] = [];

  for (const row of rows) {
    const id = readString(row, ["_id", "id", "feedback_id", "feedbackId"]);
    const nickname = readString(
      row,
      ["commit_nickname", "commitNickname", "nickname", "user_name", "username"],
      "匿名玩家",
    );
    const feedbackType = readString(row, ["type", "feedback_type", "feedbackType"]);
    const content = readString(row, ["content", "feedback", "msg", "user_comment"]);
    const rawPics = Array.isArray(row.pic_list)
      ? row.pic_list
      : Array.isArray(row.picList)
        ? row.picList
        : typeof row.pic_list === "string" && row.pic_list.trim()
          ? row.pic_list.split(/[\s,]+/)
          : [];
    const images = rawPics
      .map((p) => {
        const u =
          typeof p === "string"
            ? p.trim()
            : readString(asRecord(p), ["url", "pic_url", "image_url", "cdn_url"]) || extractUrlField(p);
        return u.startsWith("//") ? `https:${u}` : u;
      })
      .filter((u) => /^https?:\/\//i.test(u));
    const publishTime = formatShanghaiDateTime(
      row.create_time ?? row.createTime ?? row.publish_time ?? row.time,
    );
    const dedupeKey = id || `${nickname}|${publishTime}|${content}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const replies = extractCommunityReplies(row);
    const replyCount = replies.length;
    const hasReply = replyCount > 0 || Boolean(row.has_reply ?? row.is_reply ?? row.replied);
    const forbidReply = Boolean(row.forbid_reply ?? row.forbidReply);

    out.push({
      id,
      nickname,
      ...(feedbackType ? { feedbackType } : {}),
      content: content || "（无正文内容）",
      ...(images.length ? { images } : {}),
      publishTime,
      replies,
      replyCount,
      hasReply,
      forbidReply,
    });
  }

  return out.sort((a, b) => b.publishTime.localeCompare(a.publishTime));
}

async function fetchResourceComments(
  token: string,
  platform: ResourceDetailPlatform,
  itemId: string,
  itemName: string,
): Promise<{ comments: ResourceDetailComment[]; serverCount: number | null; truncated: boolean }> {
  const endpoint = `items/comment/${platform}/`;

  // Official NetEase mcdev comment filter parameter is `fuzzy_key` (matches 模组ID / 名称).
  // Paginate up to 25 pages (2,500 comments) so all historical comments for this work are loaded!
  let res = await mcDevGetPaged(
    token,
    endpoint,
    { fuzzy_key: itemId },
    2500,
    { maxPages: 25, timeoutMs: 12_000, noRetry: true },
  );
  let allRows = res.ok ? getItems(res) : [];
  let matched = filterRecordsForResource(allRows, itemId, itemName);

  const countIfScoped = (apiRes: typeof res, rawRows: Record<string, unknown>[], scopedRows: Record<string, unknown>[]) => {
    if (rawRows.length > 0 && scopedRows.length === rawRows.length) {
      const d = asRecord(extractData(apiRes.data));
      const cnt = readNumber(d, ["count", "total"]);
      if (cnt > 0) return cnt;
    }
    return null;
  };

  let serverCount = countIfScoped(res, allRows, matched);
  let serverScoped = allRows.length > 0 && matched.length === allRows.length;

  // Fallback: if fuzzy_key=itemId returned 0 rows, try fuzzy_key=itemName (filtered strictly to itemId/itemName)
  if (matched.length === 0 && itemName) {
    const byName = await mcDevGetPaged(
      token,
      endpoint,
      { fuzzy_key: itemName },
      2500,
      { maxPages: 25, timeoutMs: 12_000, noRetry: true },
    );
    if (byName.ok && getItems(byName).length > 0) {
      allRows = getItems(byName);
      matched = filterRecordsForResource(allRows, itemId, itemName);
      serverScoped = matched.length === allRows.length;
      serverCount = countIfScoped(byName, allRows, matched);
    }
  }

  const comments = normalizeComments(matched);
  const truncated =
    (serverCount !== null && serverCount > comments.length) ||
    (!serverScoped && allRows.length >= 2500);

  return { comments, serverCount, truncated };
}

async function fetchResourceFeedbacks(
  token: string,
  platform: ResourceDetailPlatform,
  itemId: string,
  itemName: string,
): Promise<ResourceDetailFeedback[]> {
  const endpoint = `items/feedback/${platform}/`;
  const res = await mcDevGetPaged(
    token,
    endpoint,
    { fuzzy_key: itemId, sort: "create_time", order: "DESC" },
    500,
    { maxPages: 5, timeoutMs: 10_000, noRetry: true },
  );
  let matched = res.ok ? filterRecordsForResource(getItems(res), itemId, itemName) : [];
  if (matched.length === 0 && itemName) {
    const byName = await mcDevGetPaged(
      token,
      endpoint,
      { fuzzy_key: itemName, sort: "create_time", order: "DESC" },
      500,
      { maxPages: 5, timeoutMs: 10_000, noRetry: true },
    );
    if (byName.ok) {
      matched = filterRecordsForResource(getItems(byName), itemId, itemName);
    }
  }
  return normalizeFeedbacks(matched);
}

const ALLOWED_IMAGE_HOST_SUFFIXES = [
  ".163.com",
  ".126.net",
  ".127.net",
  ".netease.com",
  ".163yun.com",
  ".easebar.com",
];

function isAllowedNetEaseImageUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_IMAGE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  return parsed;
}

function sniffImageContentType(bytes: Uint8Array, headerType: string): string {
  const cleanHeader = (headerType || "").split(";")[0].trim().toLowerCase();
  if (cleanHeader.startsWith("image/")) return cleanHeader;
  if (bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) {
      return "image/webp";
    }
  }
  return "";
}

async function proxyFeedbackImage(token: string, rawUrl: string): Promise<Response> {
  const normalized = rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl.trim();
  const parsed = isAllowedNetEaseImageUrl(normalized);
  if (!parsed) {
    return json({ ok: false, error: "不支持的图片地址" }, { status: 400 });
  }

  const host = parsed.hostname.toLowerCase();
  const isPortalHost = host.endsWith(".163.com") || host.endsWith(".netease.com");
  const attempts: Array<Record<string, string>> = [
    {
      Referer: "https://mcdev.webapp.163.com/",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      ...(isPortalHost ? { Cookie: token } : {}),
    },
    {
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    },
  ];

  for (const headers of attempts) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      const upstream = await fetch(parsed.toString(), {
        method: "GET",
        headers,
        redirect: "follow",
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (!upstream.ok) continue;
      const buf = new Uint8Array(await upstream.arrayBuffer());
      if (buf.byteLength === 0 || buf.byteLength > 15 * 1024 * 1024) continue;
      const contentType = sniffImageContentType(buf, upstream.headers.get("content-type") || "");
      if (!contentType) continue;

      return new Response(buf, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      // try next header variant
    }
  }

  return json({ ok: false, error: "无法加载反馈图片" }, { status: 502 });
}

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const url = new URL(request.url);
  const action = (url.searchParams.get("action") || "").trim();
  if (action === "feedback_image") {
    const targetUrl = (url.searchParams.get("url") || "").trim();
    if (!targetUrl) return json({ ok: false, error: "缺少 url 参数" }, { status: 400 });
    return proxyFeedbackImage(token, targetUrl);
  }

  const itemId = (url.searchParams.get("itemId") || "").trim();
  const explicitPlatform = (url.searchParams.get("platform") || "").trim().toLowerCase();
  const refresh = url.searchParams.get("refresh") === "1";

  if (!itemId) {
    return json({ ok: false, error: "缺少 itemId 参数" }, { status: 400 });
  }

  let platform: ResourceDetailPlatform = explicitPlatform === "pc" ? "pc" : "pe";
  const cacheKey = `${hashTokenShort(token)}|${platform}|${itemId}`;
  if (!refresh) {
    const cached = detailCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return json({ ok: true, detail: cached.data, cached: true });
    }
  }

  // Fetch core detail + consts + author nickname in parallel
  const [primaryRes, liteConsts, fallbackAuthor] = await Promise.all([
    mcDevGet(token, `items/categories/${platform}/${encodeURIComponent(itemId)}`),
    getLiteConsts(token).catch(() => null),
    getAuthorNickname(token).catch(() => ""),
  ]);

  let detailRes = primaryRes;
  if (!detailRes.ok && !explicitPlatform && platform === "pe" && detailRes.status !== 401) {
    const pcRes = await mcDevGet(token, `items/categories/pc/${encodeURIComponent(itemId)}`);
    if (pcRes.ok) {
      detailRes = pcRes;
      platform = "pc";
    }
  }

  if (!detailRes.ok) {
    const isAuthErr = detailRes.status === 401;
    const isRestricted =
      !isAuthErr &&
      (detailRes.status === 403 ||
        detailRes.status === 404 ||
        /无权|权限|不存在|not\s*found|forbidden|permission/i.test(detailRes.error || ""));
    return json(
      {
        ok: false,
        restricted: isRestricted,
        error: isAuthErr
          ? detailRes.error || "登录态已过期，请重新登录"
          : isRestricted
            ? "该作品属于其他开发者，网易开发者平台官方接口仅支持查看本人账号下作品的完整详情、图集与评论。"
            : detailRes.error || "获取资源详情失败，请稍后重试",
      },
      { status: isAuthErr ? 401 : isRestricted ? 403 : 502 },
    );
  }

  const raw = asRecord(extractData(detailRes.data));
  const itemName = readString(raw, ["item_name", "name"], "未命名资源");
  const createTime = formatShanghaiDateTime(raw.create_time);
  const onlineTime = formatShanghaiDateTime(raw.online_time);
  const applyReviewTime = formatShanghaiDateTime(
    raw.apply_review_time ?? raw.review_time ?? raw.submit_time,
  );

  // Fetch analytics, comments, and feedback in parallel
  const [analytics, commentsRes, feedbacks] = await Promise.all([
    fetchCumulativeAnalytics(token, platform, itemId).catch(() => null),
    fetchResourceComments(token, platform, itemId, itemName).catch(() => ({
      comments: [] as ResourceDetailComment[],
      serverCount: null,
      truncated: false,
    })),
    fetchResourceFeedbacks(token, platform, itemId, itemName).catch(() => [] as ResourceDetailFeedback[]),
  ]);

  const rawChannels = Array.isArray(raw.channel) ? raw.channel : [];
  const channels: ReleaseResourceChannel[] = rawChannels.map((entry) => {
    const rec = asRecord(entry);
    return {
      channelId: readNumber(rec, ["channel_id", "id"]),
      channelUrl: extractUrlField(rec.channel_url ?? rec.url),
      version: readNumber(rec, ["version"]),
    };
  });

  const channelDefs =
    platform === "pc" ? liteConsts?.pcImageChannels ?? [] : liteConsts?.peImageChannels ?? [];
  const { iconUrl, galleryImages } = collectResourceGallery(raw, channels, channelDefs);

  const rawVideos = Array.isArray(raw.video_info_list) ? raw.video_info_list : [];
  const videos: ResourceDetailVideo[] = rawVideos
    .map((entry) => {
      const rec = asRecord(entry);
      return {
        url: extractUrlField(rec.url),
        cover: extractUrlField(rec.cover),
        size: readNumber(rec, ["size"]),
      };
    })
    .filter((v) => Boolean(v.url));

  const rawRes = Array.isArray(raw.res) ? raw.res : [];
  const resList: ResourceDetailPackage[] = rawRes.map((entry) => {
    const rec = asRecord(entry);
    const resInfo = asRecord(rec.res_info);
    return {
      resId: readString(rec, ["res_id", "id"]),
      resName: readString(rec, ["res_name"], "resource.zip"),
      resSize: readNumber(resInfo, ["res_size", "size"]),
      resTime: formatShanghaiDateTime(resInfo.res_time ?? resInfo.time),
      resMd5: readString(resInfo, ["res_md5", "md5"]),
    };
  });

  const rawTagSources = [
    ...(Array.isArray(raw.tags) ? raw.tags : []),
    ...(Array.isArray(raw.tag) ? raw.tag : []),
  ];
  const tags = Array.from(
    new Set(
      rawTagSources
        .map((t) =>
          typeof t === "string"
            ? t.trim()
            : readString(asRecord(t), ["name", "tag_name", "tag", "title"]),
        )
        .filter(Boolean),
    ),
  );

  const rawStatus = readString(raw, ["status"]);
  const priType = readNumber(raw, ["pri_type"]);
  const priTypeLabel =
    platform === "pc"
      ? liteConsts?.pcPriTypes.find((p) => p.id === priType)?.title || `类别 ${priType || "--"}`
      : getPriTypeLabel(
          priType,
          liteConsts
            ? {
                priTypes: liteConsts.priTypes,
                subTypesByPriType: {},
                modSecondTypes: [],
                modVersions: [],
                recommendTags: { gameplay: [], theme: [] },
                lobbyTags: [],
                peImageChannels: [],
                itemTagLimit: 10,
                tags: [],
                pcPriTypes: [],
                pcSubTypesByPriType: {},
                pcAvailableScopes: [],
                pcTags: [],
                pcImageChannels: [],
              }
            : null,
        );

  const priceType = readString(raw, ["price_type"], "free").toLowerCase();
  const price = readNumber(raw, ["price"]);
  const rawInfo = readString(raw, ["info", "pe_game_introduction", "brief"]);
  const brief = readString(raw, ["brief"]);
  const syncInfo = asRecord(raw.sync_item_info);

  const stats = computeResourceStats({
    raw,
    comments: commentsRes.comments,
    commentsServerCount: commentsRes.serverCount,
    analytics,
  });

  const detail: ResourceDetailData = {
    itemId: readString(raw, ["item_id", "id"], itemId),
    itemName,
    platform,
    platformLabel: platform === "pc" ? "电脑版" : "手机版",
    authorName:
      readString(raw, ["developer_name", "author_name", "nickname"]) || fallbackAuthor || "当前开发者",
    status: normalizeWorkStatus(rawStatus),
    rawStatus,
    priType,
    priTypeLabel,
    subType: readNumber(raw, ["sub_type"]),
    modCode: readString(raw, ["vanity_number", "normal_number", "mod_code", "short_id"]),
    itemVersion: readString(raw, ["item_version", "version"]),
    modVersion: readString(raw, ["mod_version"]),
    priceType,
    price,
    priceLabel: formatResourcePriceBadge(priceType, price),
    iconUrl,
    galleryImages,
    videos,
    introHtml: sanitizeResourceIntroHtml(rawInfo),
    brief,
    updateSummary: readString(raw, ["update_summary"]),
    currentChangeLog: readString(raw, ["current_change_log"]),
    tags,
    resList,
    createTime,
    onlineTime,
    applyReviewTime,
    syncPcFlag: Boolean(raw.sync_pc_flag),
    isSync: Boolean(raw.is_sync) || Boolean(readString(syncInfo, ["item_id"])),
    syncItemStatus: readString(syncInfo, ["status"]),
    weakOffline: Boolean(raw.weak_offline),
    weakOfflineReason: readString(raw, ["weak_offline_reason"]),
    stats,
    comments: commentsRes.comments,
    commentsTruncated: commentsRes.truncated,
    feedbacks,
  };

  detailCache.set(cacheKey, { expiresAt: Date.now() + DETAIL_CACHE_TTL_MS, data: detail });

  return json({ ok: true, detail, cached: false });
}
