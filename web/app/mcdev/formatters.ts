import {
  MC_LAUNCHER_ORIGIN,
  analysisMetricOptions,
  type AnalysisMetric,
  type ModuleAnalysisDay,
  type ModuleAnalysisItem,
  type RealtimeIncomeItem,
  type SidebarWeather,
} from "./types";

export const formatMoney = (amount: number) =>
  new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);

export const formatNumber = (value: number) =>
  new Intl.NumberFormat("zh-CN").format(Number.isFinite(value) ? value : 0);

export const getShanghaiToday = () => {
  return getShanghaiDateOffset(0);
};

export const getShanghaiYesterday = () => {
  return getShanghaiDateOffset(-1);
};

export const getShanghaiDateOffset = (offsetDays: number) => {
  const base = new Date();
  base.setUTCDate(base.getUTCDate() + offsetDays);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(base)
    .reduce(
      (date, part) => {
        if (part.type === "year" || part.type === "month" || part.type === "day") {
          date[part.type] = part.value;
        }
        return date;
      },
      { year: "", month: "", day: "" },
    );
  return `${parts.year}-${parts.month}-${parts.day}`;
};

export const padDatePart = (value: string) => value.padStart(2, "0");

export const parseDateLikeString = (value: string, referenceDate = "") => {
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (!trimmed) return 0;

  const fullDate = trimmed.match(
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (fullDate) {
    const [, year, month, day, hour = "00", minute = "00", second = "00"] = fullDate;
    const parsed = Date.parse(
      `${year}-${padDatePart(month)}-${padDatePart(day)}T${padDatePart(hour)}:${minute}:${second}+08:00`,
    );
    if (Number.isFinite(parsed)) return parsed;
  }

  const shortDate = trimmed.match(
    /^(\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
  );
  if (shortDate) {
    const [, month, day, hour = "00", minute = "00", second = "00"] = shortDate;
    const year = referenceDate.match(/^(\d{4})/)?.[1] ?? getShanghaiToday().slice(0, 4);
    const parsed = Date.parse(
      `${year}-${padDatePart(month)}-${padDatePart(day)}T${padDatePart(hour)}:${minute}:${second}+08:00`,
    );
    if (Number.isFinite(parsed)) return parsed;
  }

  return 0;
};

export const getTimestampMs = (value: unknown, referenceDate = "") => {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Number(value)
        : 0;
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
  }

  if (typeof value === "string" && value.trim()) {
    const parsedWithReference = parseDateLikeString(value, referenceDate);
    if (parsedWithReference) return parsedWithReference;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return 0;
};

export const formatTime = (value: unknown, referenceDate = "") => {
  const timestamp = getTimestampMs(value, referenceDate);
  if (!timestamp) return "--";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
};

export const formatFullShanghaiTime = (date: Date) =>
  new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);

export const weatherCodeLabels: Record<number, string> = {
  0: "晴",
  1: "少云",
  2: "多云",
  3: "阴",
  45: "有雾",
  48: "雾凇",
  51: "小雨",
  53: "小雨",
  55: "中雨",
  56: "冻雨",
  57: "冻雨",
  61: "小雨",
  63: "中雨",
  65: "大雨",
  66: "冻雨",
  67: "冻雨",
  71: "小雪",
  73: "中雪",
  75: "大雪",
  77: "雪粒",
  80: "阵雨",
  81: "阵雨",
  82: "强阵雨",
  85: "阵雪",
  86: "强阵雪",
  95: "雷阵雨",
  96: "雷雨冰雹",
  99: "雷雨冰雹",
};

export const getWeatherLabel = (code: unknown) =>
  typeof code === "number" && Number.isFinite(code) ? weatherCodeLabels[code] ?? "天气已同步" : "天气已同步";

export const formatWeatherSummary = (weather: SidebarWeather) => {
  if (weather.status === "loading") return "正在定位 · 天气同步中";
  if (weather.status === "blocked") return "定位关闭 · 天气待授权";
  if (weather.status === "error") return "天气同步失败";
  const temperature = typeof weather.temperature === "number" ? ` ${Math.round(weather.temperature)}°C` : "";
  const province = weather.province?.trim() ?? "";
  const city = weather.city.trim();
  const location = province && !city.startsWith(province) ? `${province}${city}` : city;
  return `${location} · ${weather.condition}${temperature}`;
};

export const getRealtimeItemKey = (item: RealtimeIncomeItem) =>
  `${item.source ?? "resource"}:${item.platform}:${item.itemId}`;

export const getAnalysisItemKey = (item: Pick<ModuleAnalysisItem, "source" | "platform" | "itemId">) =>
  `${item.source}:${item.platform}:${item.itemId}`;

export const getDateFromYmd = (date: string) => {
  const parsed = Date.parse(`${date}T00:00:00+08:00`);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const enumerateDateRange = (startDate: string, endDate: string) => {
  const start = getDateFromYmd(startDate);
  const end = getDateFromYmd(endDate);
  if (!start || !end || end < start) return [];

  const dates: string[] = [];
  for (let time = start; time <= end; time += 86_400_000) {
    dates.push(new Date(time).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }));
  }
  return dates;
};


export const getAnalysisMetricOption = (metric: AnalysisMetric) =>
  analysisMetricOptions.find((option) => option.key === metric) ?? analysisMetricOptions[0];

export const isMetricAllowedForItem = (item: ModuleAnalysisItem, metric: AnalysisMetric) =>
  item.source !== "lobby" || getAnalysisMetricOption(metric).supportsLobby;

export const normalizeNullableNumber = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : null;

export const getAnalysisDayValue = (
  day: ModuleAnalysisDay | undefined,
  metric: AnalysisMetric,
  usePeer = false,
) => {
  if (!day) return 0;
  if (usePeer) return normalizeNullableNumber(day.peer?.[metric]) ?? 0;

  switch (metric) {
    case "downloads":
      return normalizeNullableNumber(day.downloads) ?? 0;
    case "income":
      return Math.max(0, day.income);
    case "purchases":
      return normalizeNullableNumber(day.purchases) ?? 0;
    case "activeUsers":
      return normalizeNullableNumber(day.activeUsers) ?? 0;
    case "fans":
      return normalizeNullableNumber(day.fans) ?? 0;
    case "playTimeMinutes":
      return normalizeNullableNumber(day.playTimeMinutes) ?? 0;
    case "diamonds":
    default:
      return Math.max(0, day.diamonds);
  }
};

export const getAnalysisMetricTotal = (item: ModuleAnalysisItem, metric: AnalysisMetric) => {
  if (!isMetricAllowedForItem(item, metric)) return null;
  switch (metric) {
    case "downloads":
      return normalizeNullableNumber(item.totalDownloads);
    case "income":
      return Math.max(0, item.totalIncome);
    case "purchases":
      return normalizeNullableNumber(item.totalPurchases);
    case "activeUsers":
      return normalizeNullableNumber(item.averageActiveUsers);
    case "fans":
      return normalizeNullableNumber(item.totalFans);
    case "playTimeMinutes":
      return normalizeNullableNumber(item.averagePlayTimeMinutes);
    case "diamonds":
    default:
      return Math.max(0, item.totalDiamonds);
  }
};

export const formatAnalysisMetricValue = (metric: AnalysisMetric, value: number | null | undefined) => {
  const normalized = normalizeNullableNumber(value);
  if (normalized === null) return "--";
  if (metric === "income") return formatMoney(normalized);
  if (metric === "playTimeMinutes") return `${normalized.toFixed(1)} min`;
  return formatNumber(Math.round(normalized));
};

export const formatAnalysisMetricPlainValue = (metric: AnalysisMetric, value: number | null | undefined) => {
  const normalized = normalizeNullableNumber(value);
  if (normalized === null) return "--";
  if (metric === "income") return Number(normalized.toFixed(2));
  if (metric === "playTimeMinutes") return Number(normalized.toFixed(1));
  return Math.round(normalized);
};

export const getAnalysisPassText = (item: ModuleAnalysisItem, metric: AnalysisMetric) => {
  if (item.source === "lobby") return "联大商品不参与同类对比";
  const ratio = normalizeNullableNumber(item.passRatios?.[metric]);
  if (ratio !== null) return `超过同类 ${ratio.toFixed(1)}%`;
  const peerAverage = normalizeNullableNumber(item.peerAverages?.[metric]);
  if (peerAverage !== null) return `同类均值 ${formatAnalysisMetricValue(metric, peerAverage)}`;
  return "同类数据待返回";
};

export const sumAnalysisSeries = (items: ModuleAnalysisItem[], days: string[]) => {
  const byDate = new Map<
    string,
    {
      downloads: number;
      diamonds: number;
      income: number;
      orders: number;
      purchases: number;
      activeUsers: number;
      activeUsersCount: number;
      fans: number;
      playTimeMinutes: number;
      playTimeCount: number;
    }
  >();
  for (const date of days) {
    byDate.set(date, {
      downloads: 0,
      diamonds: 0,
      income: 0,
      orders: 0,
      purchases: 0,
      activeUsers: 0,
      activeUsersCount: 0,
      fans: 0,
      playTimeMinutes: 0,
      playTimeCount: 0,
    });
  }

  for (const item of items) {
    for (const day of item.days) {
      const entry = byDate.get(day.date);
      if (!entry) continue;
      entry.downloads += day.downloads ?? 0;
      entry.diamonds += day.diamonds;
      entry.income += day.income;
      entry.orders += day.orders;
      entry.purchases += day.purchases ?? 0;
      entry.fans += day.fans ?? 0;
      if (typeof day.activeUsers === "number" && Number.isFinite(day.activeUsers)) {
        entry.activeUsers += day.activeUsers;
        entry.activeUsersCount += 1;
      }
      if (typeof day.playTimeMinutes === "number" && Number.isFinite(day.playTimeMinutes)) {
        entry.playTimeMinutes += day.playTimeMinutes;
        entry.playTimeCount += 1;
      }
    }
  }

  return days.map((date) => ({
    date,
    downloads: byDate.get(date)?.downloads ?? 0,
    diamonds: byDate.get(date)?.diamonds ?? 0,
    income: byDate.get(date)?.income ?? 0,
    orders: byDate.get(date)?.orders ?? 0,
    purchases: byDate.get(date)?.purchases ?? 0,
    activeUsers:
      (byDate.get(date)?.activeUsersCount ?? 0) > 0
        ? (byDate.get(date)?.activeUsers ?? 0) / (byDate.get(date)?.activeUsersCount ?? 1)
        : null,
    fans: byDate.get(date)?.fans ?? 0,
    playTimeMinutes:
      (byDate.get(date)?.playTimeCount ?? 0) > 0
        ? (byDate.get(date)?.playTimeMinutes ?? 0) / (byDate.get(date)?.playTimeCount ?? 1)
        : null,
    peer: {},
  }));
};

export const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export const extractData = (value: unknown): unknown => {
  const record = asRecord(value);
  return "data" in record ? record.data : value;
};

export const readString = (record: Record<string, unknown>, keys: string[], fallback = "--") => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return fallback;
};

export const readNumber = (record: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
      const parsed = Number(value.replace(/,/g, ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
};

export const hasNumberValue = (record: Record<string, unknown>, keys: string[]) =>
  keys.some((key) => {
    const value = record[key];
    if (typeof value === "number") return Number.isFinite(value);
    if (typeof value !== "string" || !value.trim()) return false;
    return Number.isFinite(Number(value.replace(/,/g, "")));
  });

export const formatMaybeNumber = (available: boolean, value: number) =>
  available ? formatNumber(value) : "--";

export const formatMaybeMoney = (available: boolean, value: number) =>
  available ? formatMoney(value) : "--";

export const formatExportMoney = (amount: number) =>
  Number.isFinite(amount) ? Number(amount.toFixed(2)) : 0;


export function formatStatisticsDays(days: number | null | undefined) {
  return days == null ? "待确认" : `${Math.round(days)} 天`;
}

export const developerClassNames: Record<number, string> = {
  1: "元气新星",
  2: "巧手工匠",
  3: "杰出精英",
  4: "创造大师",
  5: "传奇宗师",
};

export const developerLevelNames: Record<string, number> = {
  一级: 1,
  二级: 2,
  三级: 3,
  四级: 4,
  五级: 5,
  六级: 6,
  七级: 7,
  八级: 8,
  九级: 9,
  十级: 10,
};

export const getDeveloperLevelFromGlobalLevel = (level: number) => {
  if (!Number.isFinite(level) || level <= 0) return { className: "", level: 0 };
  if (level <= 4) return { className: developerClassNames[1], level };
  if (level <= 8) return { className: developerClassNames[2], level: level - 4 };
  if (level <= 12) return { className: developerClassNames[3], level: level - 8 };
  if (level <= 16) return { className: developerClassNames[4], level: level - 12 };
  return { className: developerClassNames[5], level: level - 16 };
};

export const getDeveloperLevelDisplay = (
  user: Record<string, unknown>,
  levelInfo: Record<string, unknown>,
) => {
  const directClassName = readString(
    levelInfo,
    ["class_name", "className", "current_class_name", "currentClassName"],
    "",
  );
  const currentClass = readNumber(levelInfo, ["current_class", "currentClass", "class"]);
  const currentLevel = readNumber(levelInfo, ["current_level", "currentLevel", "level"]);
  const levelName = readString(levelInfo, ["level_name", "levelName", "current_level_name", "currentLevelName"], "");
  const globalLevel = readNumber(user, ["level"]);
  const fallback = getDeveloperLevelFromGlobalLevel(globalLevel);
  const className = directClassName || developerClassNames[currentClass] || fallback.className;
  const localLevel = currentLevel || developerLevelNames[levelName] || fallback.level;

  if (className && localLevel) return `${className}Lv${localLevel}`;
  if (className && levelName) return `${className}${levelName}`;
  if (globalLevel) return `Lv.${globalLevel}`;
  return "--";
};

export const communityTimeKeys = [
  "publish_time",
  "publishTime",
  "create_time",
  "createTime",
  "commit_time",
  "commitTime",
  "update_time",
  "updateTime",
  "reply_time",
  "replyTime",
  "time",
  "date",
];

export const readBoolean = (record: Record<string, unknown>, keys: string[]) => {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") return /^(true|1|yes)$/i.test(value.trim());
  }
  return false;
};

export const communityReplyTextKeys = [
  "developer_reply",
  "developerReply",
  "reply",
  "reply_again",
  "replyAgain",
  "reply_content",
  "replyContent",
  "reply_text",
  "replyText",
  "reply_message",
  "replyMessage",
  "developer_reply_content",
  "developerReplyContent",
  "developer_comment",
  "developerComment",
  "official_reply",
  "officialReply",
  "official_reply_content",
  "officialReplyContent",
  "admin_reply",
  "adminReply",
  "dev_reply",
  "devReply",
  "answer",
  "answer_content",
  "answerContent",
];

export const communityReplyFlagKeys = [
  "commented_num",
  "commentedNum",
  "replied",
  "is_replied",
  "isReplied",
  "has_reply",
  "hasReply",
  "reply_status",
  "replyStatus",
  "reply_state",
  "replyState",
  "status_reply",
  "statusReply",
];

const nestedReplyContentKeys = [
  "comment",
  "content",
  "reply",
  "reply_content",
  "replyContent",
  "text",
  "message",
  "msg",
];

function collectReplyStrings(value: unknown, out: string[], seen: Set<string>, depth = 0): void {
  if (value === null || value === undefined || depth > 3) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectReplyStrings(entry, out, seen, depth + 1);
    }
    return;
  }
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    for (const key of nestedReplyContentKeys) {
      if (key in rec && rec[key] !== null && rec[key] !== undefined) {
        collectReplyStrings(rec[key], out, seen, depth + 1);
      }
    }
  }
}

const replyArrayTimeKeys = [
  "publish_time",
  "publishTime",
  "create_time",
  "createTime",
  "reply_time",
  "replyTime",
  "time",
  "timestamp",
];

function orderDeveloperReplyEntries(entries: unknown[]): unknown[] {
  if (entries.length <= 1) return entries;
  const withTimes = entries.map((entry, idx) => {
    const rec = asRecord(entry);
    let ts = 0;
    for (const k of replyArrayTimeKeys) {
      const parsed = getTimestampMs(rec[k]);
      if (parsed) {
        ts = parsed;
        break;
      }
    }
    return { entry, idx, ts };
  });
  const hasTimestamps = withTimes.filter((item) => item.ts > 0).length >= 2;
  if (hasTimestamps) {
    // Chronological order: oldest first -> newest last
    return withTimes
      .sort((a, b) => (a.ts === b.ts ? b.idx - a.idx : a.ts - b.ts))
      .map((item) => item.entry);
  }
  // NetEase `items/comment/pe/` returns `developer_reply` newest-first ([latest, ..., first]),
  // so reversing gives chronological order (首次回复 -> 再次回复).
  return [...entries].reverse();
}

/**
 * Extracts all developer replies from NetEase comment & feedback records in chronological order
 * (oldest first -> newest last):
 * - Comments (`items/comment/pe/`): `developer_reply: [{ comment: "..." }, ...]` (API returns newest-first)
 * - Feedback (`items/feedback/pe/`): `reply: "..."`, `reply_again: "..."` (already chronological)
 * - Plus all fallback string/object/array shapes.
 */
export const extractCommunityReplies = (record: Record<string, unknown>): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const key of communityReplyTextKeys) {
    if (key in record && record[key] !== null && record[key] !== undefined) {
      const rawValue = record[key];
      if ((key === "developer_reply" || key === "developerReply") && Array.isArray(rawValue)) {
        collectReplyStrings(orderDeveloperReplyEntries(rawValue), out, seen, 0);
      } else {
        collectReplyStrings(rawValue, out, seen, 0);
      }
    }
  }
  return out;
};

export const mergeCommunityReplies = (serverReplies: string[], localReplies: string[] = []): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const text of [...serverReplies, ...localReplies]) {
    const trimmed = String(text ?? "").trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
};

export const readReplyFlag = (record: Record<string, unknown>) => {
  if (extractCommunityReplies(record).length > 0) return true;
  if (Array.isArray(record.developer_reply) && record.developer_reply.length > 0) return true;
  if (Array.isArray(record.developerReply) && record.developerReply.length > 0) return true;
  if (typeof record.reply_again === "boolean" && record.reply_again) return true;
  for (const key of communityReplyFlagKeys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value > 0;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (!normalized || ["0", "false", "no", "unreplied", "not_replied", "未回复"].includes(normalized)) {
        return false;
      }
      if (["1", "true", "yes", "replied", "reply", "done", "success", "已回复"].includes(normalized)) {
        return true;
      }
      const asNum = Number(normalized);
      if (Number.isFinite(asNum) && asNum > 0) return true;
    }
  }
  return false;
};

export const getArrayItems = (value: unknown) => {
  if (Array.isArray(value)) return value.map(asRecord);
  const data = asRecord(extractData(value));
  for (const key of ["item", "items", "data", "list", "comments", "feedback", "feedbacks"]) {
    const candidate = data[key];
    if (Array.isArray(candidate)) return candidate.map(asRecord);
  }
  return [];
};

export const getListItems = (value: unknown) => getArrayItems(value);

export const normalizeImageUrl = (value: unknown) => {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("data:image/")) return trimmed;

  try {
    return new URL(trimmed, MC_LAUNCHER_ORIGIN).toString();
  } catch {
    return "";
  }
};

export const getAvatarUrl = (record: Record<string, unknown>): string => {
  const direct = normalizeImageUrl(
    [
      "avatar",
      "avatar_url",
      "avatarUrl",
      "avatar_img",
      "avatarImg",
      "head",
      "head_img",
      "headImg",
      "head_url",
      "headUrl",
      "icon",
      "icon_img",
      "iconImg",
      "icon_url",
      "iconUrl",
      "image",
      "image_url",
      "imageUrl",
      "profile_image",
      "profileImage",
      "profile_img",
      "profileImg",
      "face",
      "face_url",
      "photo",
      "photo_url",
      "portrait",
      "portrait_url",
      "user_icon",
      "userIcon",
    ]
      .map((key) => record[key])
      .find((value) => normalizeImageUrl(value)),
  );
  if (direct) return direct;

  for (const key of ["profile", "user", "userInfo", "author", "developer"]) {
    const nested = asRecord(record[key]);
    if (!Object.keys(nested).length) continue;
    const nestedUrl: string = getAvatarUrl(nested);
    if (nestedUrl) return nestedUrl;
  }

  return "";
};

export const readTimestamp = (record: Record<string, unknown>, keys: string[], referenceDate = "") => {
  for (const key of keys) {
    const timestamp = getTimestampMs(record[key], referenceDate);
    if (timestamp) return timestamp;
  }
  return 0;
};

export const isWithinDateRange = (
  record: Record<string, unknown>,
  keys: string[],
  startDate: string,
  endDate: string,
  includeUndated = false,
) => {
  if (!startDate && !endDate) return true;
  const timestamp = readTimestamp(record, keys, startDate || endDate);
  if (!timestamp) return includeUndated;
  const start = startDate ? Date.parse(`${startDate}T00:00:00+08:00`) : 0;
  const end = endDate ? Date.parse(`${endDate}T23:59:59.999+08:00`) : Number.POSITIVE_INFINITY;
  return timestamp >= start && timestamp <= end;
};

export const sortByTimeDesc = (items: Record<string, unknown>[], keys: string[], referenceDate = "") =>
  [...items].sort(
    (a, b) => readTimestamp(b, keys, referenceDate) - readTimestamp(a, keys, referenceDate),
  );

