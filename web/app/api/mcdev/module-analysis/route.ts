import {
  DIAMOND_TO_CASH_RATE,
  LOBBY_DIAMOND_TO_CASH_RATE,
  type ApiResult,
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

type AnalysisMetric =
  | "downloads"
  | "diamonds"
  | "income"
  | "purchases"
  | "activeUsers"
  | "fans"
  | "playTimeMinutes";

type AnalysisPeerMetrics = Partial<Record<AnalysisMetric, number | null>>;

type ResourceSeed = {
  itemId: string;
  itemName: string;
  platform: string;
  source: "resource" | "lobby";
  sourceLabel: string;
};

type AnalysisDay = {
  date: string;
  downloads: number | null;
  diamonds: number;
  income: number;
  orders: number;
  purchases: number | null;
  activeUsers: number | null;
  fans: number | null;
  playTimeMinutes: number | null;
  peer: AnalysisPeerMetrics;
};

type AnalysisItem = ResourceSeed & {
  key: string;
  hasDownloads: boolean;
  totalDownloads: number | null;
  totalDiamonds: number;
  totalIncome: number;
  totalOrders: number;
  totalPurchases: number | null;
  averageActiveUsers: number | null;
  totalFans: number | null;
  averagePlayTimeMinutes: number | null;
  averageRating: number | null;
  peerAverages: AnalysisPeerMetrics;
  passRatios: AnalysisPeerMetrics;
  daysWithIncome: number;
  days: AnalysisDay[];
  ok: boolean;
  error?: string;
};

type AnalysisDateRange = {
  startDate: string;
  endDate: string;
  startYmd: string;
  endYmd: string;
  days: string[];
};

const RESOURCE_SCAN_LIMIT = 3000;
const MAX_ANALYSIS_DAYS = 60;
const RESOURCE_BATCH_SIZE = 30;

const metricKeys: AnalysisMetric[] = [
  "downloads",
  "diamonds",
  "income",
  "purchases",
  "activeUsers",
  "fans",
  "playTimeMinutes",
];

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const requestUrl = new URL(request.url);
  const range = getRequestedDateRange(
    requestUrl.searchParams.get("startDate"),
    requestUrl.searchParams.get("endDate"),
  );
  const platforms = getPlatforms(requestUrl.searchParams.get("platform"));
  const maxItems = clampMaxItems(requestUrl.searchParams.get("span"));
  const includeLobby = requestUrl.searchParams.get("includeLobby") !== "0";

  const resourceResults = await Promise.all(
    platforms.map((platform) => mcDevGetPaged(token, `items/categories/${platform}`, {}, maxItems)),
  );
  const lobbyResult: ApiResult = includeLobby
    ? await mcDevGetPaged(token, "goods/pe/summary", {}, maxItems)
    : { ok: true, endpoint: "goods/pe/summary", status: 200, data: { data: { item: [] } } };

  const unauthorizedResult = [...resourceResults, lobbyResult].find(
    (result) => !result.ok && (result.status === 401 || result.error === "no_login"),
  );
  if (unauthorizedResult) {
    return json(
      {
        ok: false,
        error: unauthorizedResult.error ?? "登录态已过期，请重新登录",
      },
      { status: 401 },
    );
  }

  const resources = resourceResults.flatMap((result, index) =>
    getResourceSeeds(result, platforms[index]),
  );
  const lobbyResources = includeLobby ? getLobbySeeds(lobbyResult) : [];

  const [resourceSeries, lobbySeries] = await Promise.all([
    getResourceAnalysis(token, resources, range),
    includeLobby ? getLobbyAnalysis(token, lobbyResources, range) : Promise.resolve([]),
  ]);

  const series = [...resourceSeries, ...lobbySeries].sort((a, b) => {
    const diamondDelta = b.totalDiamonds - a.totalDiamonds;
    if (diamondDelta !== 0) return diamondDelta;
    if (a.source !== b.source) return a.source === "resource" ? -1 : 1;
    return a.itemName.localeCompare(b.itemName, "zh-CN");
  });

  const partial =
    [...resourceResults, lobbyResult].some((result) => {
      const data = asRecord(extractData(result.data));
      return !result.ok || readNumber(data, ["count"]) > getItems(result).length;
    }) || series.some((item) => !item.ok);

  return json({
    ok: true,
    startDate: range.startDate,
    endDate: range.endDate,
    days: range.days,
    series,
    partial,
    resourceCount: resources.length,
    lobbyCount: lobbyResources.length,
  });
}

function getResourceSeeds(result: ApiResult, platform: string): ResourceSeed[] {
  if (!result.ok) return [];

  return dedupeSeeds(getItems(result)
    .filter(isListedDiamondResource)
    .map((resource) => {
      const itemId = readString(resource, ["item_id", "itemId", "iid"]);
      if (!itemId) return null;

      return {
        itemId,
        itemName: readString(resource, ["item_name", "itemName", "name", "title"], itemId),
        platform,
        source: "resource" as const,
        sourceLabel: "常规模组收益",
      };
    })
    .filter((resource): resource is ResourceSeed => Boolean(resource)));
}

function getLobbySeeds(result: ApiResult): ResourceSeed[] {
  if (!result.ok) return [];

  return dedupeSeeds(getItems(result)
    .filter(hasLobbyProduct)
    .map((resource) => {
      const itemId = readString(resource, [
        "item_id",
        "itemId",
        "iid",
        "goods_id",
        "goodsId",
        "product_id",
        "productId",
      ]);
      if (!itemId) return null;

      return {
        itemId,
        itemName: readString(resource, ["item_name", "itemName", "goods_name", "goodsName", "name", "title"], itemId),
        platform: "pe",
        source: "lobby" as const,
        sourceLabel: "联大商品收益",
      };
    })
    .filter((resource): resource is ResourceSeed => Boolean(resource)));
}

function isListedDiamondResource(resource: Record<string, unknown>) {
  const status = readString(resource, ["status"]).trim().toLowerCase();
  const priceType = readString(resource, ["price_type", "priceType"]).trim().toLowerCase();
  const weakOffline = readBoolean(resource, ["weak_offline", "weakOffline"]);

  return status === "online" && priceType === "diamond" && weakOffline !== true;
}

function hasLobbyProduct(resource: Record<string, unknown>) {
  const itemId = readString(resource, [
    "item_id",
    "itemId",
    "iid",
    "goods_id",
    "goodsId",
    "product_id",
    "productId",
  ]);
  if (!itemId) return false;

  const explicitFlags = ["has_goods", "hasGoods", "has_product", "hasProduct"]
    .filter((key) => key in resource)
    .map((key) => readBoolean(resource, [key]));
  if (explicitFlags.some((value) => value === true)) return true;

  const countKeys = [
    "goods_count",
    "goodsCount",
    "product_count",
    "productCount",
    "commodity_count",
    "commodityCount",
    "sku_count",
    "skuCount",
  ];
  const presentCounts = countKeys.filter((key) => key in resource);
  if (presentCounts.some((key) => readNumber(resource, [key]) > 0)) return true;

  const collectionKeys = [
    "goods",
    "goods_list",
    "goodsList",
    "products",
    "product_list",
    "productList",
    "commodities",
    "skus",
  ];
  const presentCollections = collectionKeys.filter((key) => key in resource);
  if (presentCollections.some((key) => hasCollectionValue(resource[key]))) return true;

  const productId = readString(resource, [
    "goods_id",
    "goodsId",
    "product_id",
    "productId",
    "commodity_id",
    "commodityId",
    "sku_id",
    "skuId",
  ]);
  if (productId) return true;

  const hasExplicitProductMetadata =
    explicitFlags.length > 0 || presentCounts.length > 0 || presentCollections.length > 0;

  // goods/pe/summary only lists resources with lobby goods. When the response
  // does not expose a separate goods flag/count, presence in this endpoint is
  // the proof that the resource has a product.
  return !hasExplicitProductMetadata;
}

function hasCollectionValue(value: unknown) {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object") return Object.keys(value).length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return false;
}

function readBoolean(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value !== 0;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (["true", "1", "yes", "y"].includes(normalized)) return true;
      if (["false", "0", "no", "n", ""].includes(normalized)) return false;
    }
  }
  return undefined;
}

function dedupeSeeds(resources: ResourceSeed[]) {
  const seen = new Set<string>();
  return resources.filter((resource) => {
    const key = `${resource.source}:${resource.platform}:${resource.itemId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function getResourceAnalysis(
  token: string,
  resources: ResourceSeed[],
  range: AnalysisDateRange,
): Promise<AnalysisItem[]> {
  const byPlatform = new Map<string, ResourceSeed[]>();
  for (const resource of resources) {
    const list = byPlatform.get(resource.platform) ?? [];
    list.push(resource);
    byPlatform.set(resource.platform, list);
  }

  const groupedRows = new Map<string, Record<string, unknown>[]>();
  const failedIds = new Map<string, string>();

  for (const [platform, platformResources] of byPlatform) {
    const apiPlatform = platform === "pc" ? "comp" : "pe";
    const batches = chunk(platformResources, RESOURCE_BATCH_SIZE);
    await mapLimit(batches, 2, async (batch) => {
      const detailResult = await mcDevGet(token, "data_analysis/day_detail/", {
        platform: apiPlatform,
        category: apiPlatform,
        start_date: range.startYmd,
        end_date: range.endYmd,
        item_list_str: batch.map((resource) => resource.itemId).join(","),
        sort: "dateid",
        order: "ASC",
        start: 0,
        span: 10000,
        is_need_us_rank_data: true,
      });

      if (!detailResult.ok) {
        for (const resource of batch) {
          failedIds.set(resource.itemId, detailResult.error ?? "日分析接口失败");
        }
        return;
      }

      for (const row of getDayRows(detailResult)) {
        const itemId = readString(row, ["iid", "item_id", "itemId"]);
        if (!itemId) continue;
        const rows = groupedRows.get(itemId) ?? [];
        rows.push(row);
        groupedRows.set(itemId, rows);
      }
    });
  }

  return resources.map((resource) =>
    buildResourceAnalysisItem(resource, groupedRows.get(resource.itemId) ?? [], range, failedIds.get(resource.itemId)),
  );
}

function buildResourceAnalysisItem(
  resource: ResourceSeed,
  rows: Record<string, unknown>[],
  range: AnalysisDateRange,
  error?: string,
): AnalysisItem {
  const byDate = makeEmptyDayMap(range.days);
  const ratingValues: number[] = [];
  const passRatioValues: Record<AnalysisMetric, number[]> = makeMetricNumberLists();

  for (const row of rows) {
    const date = normalizeDateValue(readFirstValue(row, ["dateid", "date_id", "dateId", "date", "day"]));
    if (!date || !byDate.has(date)) continue;

    const entry = byDate.get(date)!;
    const diamonds = readMetricNumber(row, ["diamond", "total_diamond", "totalDiamond", "pay_diamond", "payDiamond"]);
    const refundRate = normalizeRate(readMetricNumber(row, ["refund_rate", "refundRate"]));
    const settledDiamonds = Math.max(0, Math.round(diamonds * (1 - refundRate)));
    const downloads = readOptionalMetricNumber(row, [
      "download_num",
      "downloadNum",
      "downloads",
      "download",
      "down_num",
      "downNum",
    ]);
    const purchases = readOptionalMetricNumber(row, [
      "cnt_buy",
      "cntBuy",
      "buy_count",
      "buyCount",
      "new_buy",
      "newBuy",
      "order_count",
      "orderCount",
      "purchase_count",
      "purchaseCount",
    ]);
    const activeUsers = readOptionalMetricNumber(row, [
      "dau",
      "DAU",
      "role_play",
      "rolePlay",
      "cnt_role_play",
      "cntRolePlay",
      "active_user",
      "activeUser",
      "active_users",
      "activeUsers",
    ]);
    const fans = readOptionalMetricNumber(row, [
      "focus_cnt",
      "focusCnt",
      "new_focus",
      "newFocus",
      "fans",
      "fan_count",
      "fanCount",
    ]);
    const playTimeMinutes = normalizePlayTime(
      readOptionalMetricNumber(row, [
        "avg_playtime",
        "avgPlaytime",
        "avg_role_time",
        "avgRoleTime",
        "first_type_avg_role_time",
        "firstTypeAvgRoleTime",
        "avg_play_time",
        "avgPlayTime",
      ]),
    );

    entry.downloads = addOptional(entry.downloads, downloads);
    entry.diamonds += settledDiamonds;
    entry.income += settledDiamonds * DIAMOND_TO_CASH_RATE;
    entry.orders += Math.max(0, Math.round(purchases ?? 0));
    entry.purchases = addOptional(entry.purchases, purchases);
    entry.activeUsers = addOptional(entry.activeUsers, activeUsers);
    entry.fans = addOptional(entry.fans, fans);
    entry.playTimeMinutes = addOptional(entry.playTimeMinutes, playTimeMinutes);
    entry.peer = mergePeerMetrics(entry.peer, readPeerMetrics(row));

    const rating = readOptionalMetricNumber(row, ["avg_stars", "avgStars", "stars", "score", "rate"]);
    if (typeof rating === "number" && rating > 0) ratingValues.push(rating);

    const passRatios = readPassRatios(row);
    for (const metric of metricKeys) {
      const value = passRatios[metric];
      if (typeof value === "number" && Number.isFinite(value)) passRatioValues[metric].push(value);
    }
  }

  const days = range.days.map((date) => byDate.get(date)!);
  const totalDownloads = sumOptional(days.map((day) => day.downloads));
  const totalPurchases = sumOptional(days.map((day) => day.purchases));
  const averageActiveUsers = averageOptional(days.map((day) => day.activeUsers));
  const totalFans = sumOptional(days.map((day) => day.fans));
  const averagePlayTimeMinutes = averageOptional(days.map((day) => day.playTimeMinutes));
  const totalDiamonds = days.reduce((sum, day) => sum + day.diamonds, 0);
  const totalIncome = days.reduce((sum, day) => sum + day.income, 0);
  const totalOrders = days.reduce((sum, day) => sum + day.orders, 0);

  return {
    ...resource,
    key: getAnalysisItemKey(resource),
    hasDownloads: totalDownloads !== null,
    totalDownloads,
    totalDiamonds,
    totalIncome,
    totalOrders,
    totalPurchases,
    averageActiveUsers,
    totalFans,
    averagePlayTimeMinutes,
    averageRating: averageOptional(ratingValues),
    peerAverages: getPeerAverages(days),
    passRatios: getAveragedPassRatios(passRatioValues),
    daysWithIncome: days.filter((day) => day.diamonds > 0).length,
    days,
    ok: !error,
    error,
  };
}

async function getLobbyAnalysis(
  token: string,
  resources: ResourceSeed[],
  range: AnalysisDateRange,
): Promise<AnalysisItem[]> {
  return mapLimit(resources, 3, async (resource) => {
    const incomeResult = await mcDevGet(token, `items/categories/pe/${resource.itemId}/lobby_incomes/`, {
      begin_time: `${range.startDate}T00:00:00.000+08:00`,
      end_time: `${range.endDate}T23:59:59.999+08:00`,
    });

    const byDate = makeEmptyDayMap(range.days);
    if (!incomeResult.ok) {
      return buildLobbyAnalysisItem(resource, range, [...byDate.values()], incomeResult.error ?? "联大收益接口失败");
    }

    const income = asRecord(extractData(incomeResult.data));
    const orders = Array.isArray(income.orders) ? income.orders.map(asRecord) : [];
    for (const order of orders) {
      const amount = getOrderAmount(order);
      if (amount.diamonds <= 0) continue;
      const date = formatShanghaiYmd(getOrderTimestamp(order)) || range.endDate;
      const entry = byDate.get(date);
      if (!entry) continue;
      entry.diamonds += amount.diamonds;
      entry.income += amount.diamonds * LOBBY_DIAMOND_TO_CASH_RATE;
      entry.orders += 1;
    }

    if (!orders.length) {
      const fallbackDiamonds = readNumber(income, ["total_diamonds", "totalDiamonds"]);
      const fallbackOrders = readNumber(income, ["count", "total_count", "totalCount"]);
      if (fallbackDiamonds > 0) {
        const entry = byDate.get(range.endDate);
        if (entry) {
          entry.diamonds += fallbackDiamonds;
          entry.income += fallbackDiamonds * LOBBY_DIAMOND_TO_CASH_RATE;
          entry.orders += fallbackOrders;
        }
      }
    }

    return buildLobbyAnalysisItem(resource, range, range.days.map((date) => byDate.get(date)!));
  });
}

function buildLobbyAnalysisItem(
  resource: ResourceSeed,
  range: AnalysisDateRange,
  days: AnalysisDay[],
  error?: string,
): AnalysisItem {
  const totalDiamonds = days.reduce((sum, day) => sum + day.diamonds, 0);
  const totalIncome = days.reduce((sum, day) => sum + day.income, 0);
  const totalOrders = days.reduce((sum, day) => sum + day.orders, 0);

  return {
    ...resource,
    key: getAnalysisItemKey(resource),
    hasDownloads: false,
    totalDownloads: null,
    totalDiamonds,
    totalIncome,
    totalOrders,
    totalPurchases: null,
    averageActiveUsers: null,
    totalFans: null,
    averagePlayTimeMinutes: null,
    averageRating: null,
    peerAverages: {},
    passRatios: {},
    daysWithIncome: days.filter((day) => day.diamonds > 0).length,
    days,
    ok: !error,
    error,
  };
}

function getPeerAverages(days: AnalysisDay[]) {
  const peerAverages: AnalysisPeerMetrics = {};
  for (const metric of metricKeys) {
    peerAverages[metric] = averageOptional(days.map((day) => day.peer[metric]));
  }
  return peerAverages;
}

function readPeerMetrics(row: Record<string, unknown>) {
  const peer: AnalysisPeerMetrics = {};
  peer.downloads = readOptionalMetricNumber(row, [
    "avg_first_type_download",
    "avgFirstTypeDownload",
    "avg_download_num",
    "avgDownloadNum",
    "first_type_download",
    "firstTypeDownload",
  ]);
  peer.diamonds = readOptionalMetricNumber(row, [
    "avg_first_type_diamond",
    "avgFirstTypeDiamond",
    "avg_diamond",
    "avgDiamond",
    "first_type_diamond",
    "firstTypeDiamond",
  ]);
  peer.income = typeof peer.diamonds === "number" ? peer.diamonds * DIAMOND_TO_CASH_RATE : null;
  peer.purchases = readOptionalMetricNumber(row, [
    "avg_first_type_buy",
    "avgFirstTypeBuy",
    "avg_total_first_type_buy",
    "avgTotalFirstTypeBuy",
    "first_type_buy",
    "firstTypeBuy",
  ]);
  peer.activeUsers = readOptionalMetricNumber(row, [
    "avg_first_type_role_play",
    "avgFirstTypeRolePlay",
    "avg_cnt_role_play",
    "avgCntRolePlay",
    "first_type_role_play",
    "firstTypeRolePlay",
  ]);
  peer.fans = readOptionalMetricNumber(row, [
    "avg_first_type_focus",
    "avgFirstTypeFocus",
    "first_type_focus",
    "firstTypeFocus",
  ]);
  peer.playTimeMinutes = normalizePlayTime(
    readOptionalMetricNumber(row, [
      "first_type_avg_role_time",
      "firstTypeAvgRoleTime",
      "avg_first_type_playtime",
      "avgFirstTypePlaytime",
      "avg_first_type_play_time",
      "avgFirstTypePlayTime",
    ]),
  );
  return peer;
}

function readPassRatios(row: Record<string, unknown>) {
  return {
    downloads: normalizePercent(readOptionalMetricNumber(row, ["pass_download_num_ratio", "passDownloadNumRatio"])),
    diamonds: normalizePercent(readOptionalMetricNumber(row, ["pass_pay_diamond_ratio", "passPayDiamondRatio", "pass_diamond_ratio", "passDiamondRatio"])),
    income: normalizePercent(readOptionalMetricNumber(row, ["pass_pay_diamond_ratio", "passPayDiamondRatio", "pass_diamond_ratio", "passDiamondRatio"])),
    purchases: normalizePercent(readOptionalMetricNumber(row, ["pass_buy_cnt_ratio", "passBuyCntRatio", "pass_cnt_buy_ratio", "passCntBuyRatio"])),
    activeUsers: normalizePercent(readOptionalMetricNumber(row, ["pass_cnt_role_play_ratio", "passCntRolePlayRatio", "pass_role_play_ratio", "passRolePlayRatio"])),
    fans: normalizePercent(readOptionalMetricNumber(row, ["pass_focus_cnt_ratio", "passFocusCntRatio"])),
    playTimeMinutes: normalizePercent(readOptionalMetricNumber(row, ["pass_avg_role_time_ratio", "passAvgRoleTimeRatio", "pass_playtime_ratio", "passPlaytimeRatio"])),
  };
}

function getAveragedPassRatios(values: Record<AnalysisMetric, number[]>) {
  const result: AnalysisPeerMetrics = {};
  for (const metric of metricKeys) {
    result[metric] = averageOptional(values[metric]);
  }
  return result;
}

function makeEmptyDayMap(days: string[]) {
  return new Map(
    days.map((date) => [
      date,
      {
        date,
        downloads: null,
        diamonds: 0,
        income: 0,
        orders: 0,
        purchases: null,
        activeUsers: null,
        fans: null,
        playTimeMinutes: null,
        peer: {},
      } satisfies AnalysisDay,
    ]),
  );
}

function makeMetricNumberLists() {
  return metricKeys.reduce(
    (record, metric) => {
      record[metric] = [];
      return record;
    },
    {} as Record<AnalysisMetric, number[]>,
  );
}

function mergePeerMetrics(current: AnalysisPeerMetrics, next: AnalysisPeerMetrics) {
  const merged: AnalysisPeerMetrics = { ...current };
  for (const metric of metricKeys) {
    merged[metric] = addOptional(merged[metric] ?? null, next[metric] ?? null);
  }
  return merged;
}

function readFirstValue(record: Record<string, unknown>, keys: string[]) {
  return keys.map((key) => record[key]).find((value) => value !== undefined && value !== null && value !== "");
}

function readMetricNumber(record: Record<string, unknown>, keys: string[]) {
  return readOptionalMetricNumber(record, keys) ?? 0;
}

function readOptionalMetricNumber(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value.replace(/,/g, "").replace("%", ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function addOptional(left: number | null, right: number | null) {
  if (left === null && right === null) return null;
  return (left ?? 0) + (right ?? 0);
}

function sumOptional(values: Array<number | null | undefined>) {
  const usable = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (!usable.length) return null;
  return usable.reduce((sum, value) => sum + value, 0);
}

function averageOptional(values: Array<number | null | undefined>) {
  const usable = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (!usable.length) return null;
  return usable.reduce((sum, value) => sum + value, 0) / usable.length;
}

function normalizeRate(value: number) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value > 1) return Math.min(value / 100, 1);
  return Math.min(value, 1);
}

function normalizePercent(value: number | null) {
  if (value === null || !Number.isFinite(value)) return null;
  return value <= 1 ? value * 100 : value;
}

function normalizePlayTime(value: number | null) {
  if (value === null || !Number.isFinite(value)) return null;
  return value > 600 ? value / 60 : value;
}

function getOrderAmount(order: Record<string, unknown>) {
  const point = readNumber(order, [
    "point",
    "points",
    "diamond",
    "diamonds",
    "price",
    "amount",
    "pay_point",
    "payPoint",
  ]);
  const pointType = readString(order, ["point_type", "pointType"], "");
  const priceType = readString(order, ["price_type", "priceType"], "");
  const currency = readString(order, ["currency", "currency_type", "currencyType"], "");
  const currencyText = `${pointType} ${priceType} ${currency}`;

  if (/免费积分|绿宝石|积分|point|emerald/i.test(currencyText)) {
    return { diamonds: 0, points: point };
  }
  return { diamonds: point, points: 0 };
}

function getOrderTimestamp(order: Record<string, unknown>) {
  const rawValue = [
    "create_time",
    "createTime",
    "pay_time",
    "payTime",
    "ship_time",
    "shipTime",
    "timestamp",
    "time",
    "date",
  ]
    .map((key) => order[key])
    .find((value) => value !== undefined && value !== null && value !== "");
  const numeric =
    typeof rawValue === "number"
      ? rawValue
      : typeof rawValue === "string"
        ? Number(rawValue)
        : 0;
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
  }
  if (typeof rawValue === "string") {
    const parsed = Date.parse(rawValue);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function formatShanghaiYmd(timestamp: number) {
  if (!timestamp) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(timestamp));
}

function getDayRows(result: ApiResult) {
  const data = extractData(result.data);
  if (Array.isArray(data)) return data.map(asRecord);
  const record = asRecord(data);
  if (Array.isArray(record.data)) return record.data.map(asRecord);
  if (Array.isArray(record.item)) return record.item.map(asRecord);
  if (Array.isArray(record.items)) return record.items.map(asRecord);
  if (Array.isArray(record.list)) return record.list.map(asRecord);
  return [];
}

function normalizeDateValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    const text = String(Math.trunc(value));
    if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  }
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (/^\d{8}$/.test(trimmed)) return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return "";
  return formatShanghaiYmd(parsed);
}

function getRequestedDateRange(startDateValue: string | null, endDateValue: string | null): AnalysisDateRange {
  const fallbackEnd = getShanghaiToday();
  const fallbackStart = addYmdDays(fallbackEnd, -13);
  const startDate = normalizeYmdParam(startDateValue) || fallbackStart;
  const endDate = normalizeYmdParam(endDateValue) || fallbackEnd;
  const normalizedStart = getDateFromYmd(startDate) <= getDateFromYmd(endDate) ? startDate : endDate;
  const normalizedEnd = getDateFromYmd(startDate) <= getDateFromYmd(endDate) ? endDate : startDate;
  const days = enumerateDateRange(normalizedStart, normalizedEnd).slice(-MAX_ANALYSIS_DAYS);
  const finalStart = days[0] ?? normalizedStart;
  const finalEnd = days[days.length - 1] ?? normalizedEnd;

  return {
    startDate: finalStart,
    endDate: finalEnd,
    startYmd: finalStart.replace(/-/g, ""),
    endYmd: finalEnd.replace(/-/g, ""),
    days,
  };
}

function normalizeYmdParam(value: string | null) {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return "";
}

function getShanghaiToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function getDateFromYmd(date: string) {
  const parsed = Date.parse(`${date}T00:00:00+08:00`);
  return Number.isFinite(parsed) ? parsed : 0;
}

function enumerateDateRange(startDate: string, endDate: string) {
  const start = getDateFromYmd(startDate);
  const end = getDateFromYmd(endDate);
  if (!start || !end || end < start) return [];

  const dates: string[] = [];
  for (let time = start; time <= end; time += 86_400_000) {
    dates.push(new Date(time).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" }));
  }
  return dates;
}

function addYmdDays(ymd: string, days: number) {
  const [year, month, day] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

function getPlatforms(value: string | null) {
  if (value === "pe") return ["pe"];
  if (value === "pc") return ["pc"];
  return ["pe"];
}

function clampMaxItems(value: string | null) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return RESOURCE_SCAN_LIMIT;
  return Math.min(Math.max(Math.trunc(parsed), 100), 10_000);
}

function getAnalysisItemKey(item: Pick<ResourceSeed, "source" | "platform" | "itemId">) {
  return `${item.source}:${item.platform}:${item.itemId}`;
}

function chunk<T>(items: T[], size: number) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
) {
  const results: R[] = [];

  for (let index = 0; index < items.length; index += limit) {
    const batch = items.slice(index, index + limit);
    results.push(...(await Promise.all(batch.map(mapper))));
  }

  return results;
}
