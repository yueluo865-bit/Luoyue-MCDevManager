import {
  DIAMOND_TO_CASH_RATE,
  LOBBY_DIAMOND_TO_CASH_RATE,
  type ApiResult,
  asRecord,
  extractData,
  getItems,
  getSessionToken,
  getSettlementPeriod,
  json,
  mcDevGet,
  mcDevGetPaged,
  readNumber,
  readString,
  unauthorized,
} from "../_lib";

type ResourceSeed = {
  itemId: string;
  itemName: string;
  platform: string;
  source: "resource" | "lobby";
  sourceLabel: string;
  priType?: number;
  optionalLobbyScan?: boolean;
};

type RealtimeOrderItem = {
  orderId: string;
  playerId: string;
  productName: string;
  diamonds: number;
  points: number;
  income: number;
  time: string;
  timestamp: number;
};

type RealtimeIncomeItem = ResourceSeed & {
  diamonds: number;
  points: number;
  income: number;
  orders: number;
  ok: boolean;
  statSource: "income" | "analysis";
  error?: string;
  orderItems?: RealtimeOrderItem[];
};

const RESOURCE_SCAN_LIMIT = 3000;
const REALTIME_CACHE_TTL_MS = 20_000;
const PAST_LOBBY_CACHE_TTL_MS = 5 * 60_000;

type RealtimeComputeResult =
  | { ok: false; status: number; error: string }
  | { ok: true; body: Record<string, unknown> };

const inFlightRealtimeRequests = new Map<string, Promise<RealtimeComputeResult>>();
const realtimeResponseCache = new Map<string, { expiresAt: number; body: Record<string, unknown> }>();

function isVerboseLogEnabled() {
  return typeof process !== "undefined" && process.env?.DEBUG_MCDEV_LOGS === "1";
}

function hashSessionKey(input: string) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + index), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const requestUrl = new URL(request.url);
  const platforms = getPlatforms(requestUrl.searchParams.get("platform"));
  const maxItems = clampMaxItems(requestUrl.searchParams.get("span"));
  const checkDay = normalizeCheckDay(requestUrl.searchParams.get("day"));
  const lobbyOnly = requestUrl.searchParams.get("lobbyOnly") === "1";
  const includeLobby = lobbyOnly || requestUrl.searchParams.get("includeLobby") !== "0";
  const fresh = requestUrl.searchParams.get("fresh") === "1";
  const requestKey = `${hashSessionKey(token)}|${platforms.join(",")}|${checkDay}|${maxItems}|${lobbyOnly ? "lobby" : includeLobby ? "all" : "official"}`;

  if (!fresh) {
    const cached = realtimeResponseCache.get(requestKey);
    if (cached && cached.expiresAt > Date.now()) {
      return json(cached.body);
    }
  }

  let pending = inFlightRealtimeRequests.get(requestKey);
  if (!pending) {
    pending = computeRealtimeIncome(token, platforms, maxItems, checkDay, lobbyOnly, includeLobby)
      .then((computed) => {
        if (computed.ok && !computed.body.partial) {
          const hasOfficialResources = lobbyOnly || Number(computed.body.officialResourceCount ?? 0) > 0;
          if (hasOfficialResources) {
            const ttl = lobbyOnly && checkDay < getShanghaiToday() ? PAST_LOBBY_CACHE_TTL_MS : REALTIME_CACHE_TTL_MS;
            realtimeResponseCache.set(requestKey, { expiresAt: Date.now() + ttl, body: computed.body });
          }
        }
        return computed;
      })
      .finally(() => {
        if (inFlightRealtimeRequests.get(requestKey) === pending) {
          inFlightRealtimeRequests.delete(requestKey);
        }
      });
    inFlightRealtimeRequests.set(requestKey, pending);
  }

  const computed = await pending;
  if (!computed.ok) {
    return json({ ok: false, error: computed.error }, { status: computed.status });
  }
  return json(computed.body);
}

async function computeRealtimeIncome(
  token: string,
  platforms: string[],
  maxItems: number,
  checkDay: string,
  lobbyOnly: boolean,
  includeLobby = true,
): Promise<RealtimeComputeResult> {
  const startedAt = Date.now();
  const settlement = getSettlementPeriod();
  const timeRange = getRealtimeTimeRange(checkDay);
  const strictOrderScope = false;

  const [resourceResults, lobbyResult] = await Promise.all([
    lobbyOnly
      ? Promise.resolve([] as ApiResult[])
      : Promise.all(
          platforms.map((platform) =>
            mcDevGetPaged(token, `items/categories/${platform}`, {}, maxItems),
          ),
        ),
    includeLobby
      ? mcDevGetPaged(token, "goods/pe/summary", {}, maxItems)
      : Promise.resolve({ ok: true, endpoint: "goods/pe/summary", status: 200, data: { data: { item: [] } } } as ApiResult),
  ]);

  const unauthorizedResult = [...resourceResults, lobbyResult].find(
    (result) => !result.ok && (result.status === 401 || result.error === "no_login"),
  );
  if (unauthorizedResult) {
    return {
      ok: false,
      status: 401,
      error: unauthorizedResult.error ?? "登录态已过期，请重新登录",
    };
  }

  const resourceSeeds = lobbyOnly
    ? []
    : resourceResults.flatMap((result, index) => getResourceSeeds(result, platforms[index]));
  const primaryResourceFailed =
    !lobbyOnly &&
    resourceResults.some((result) => !result.ok && !/category error/i.test(result.error || ""));
  if (!lobbyOnly && resourceSeeds.length === 0 && primaryResourceFailed) {
    const firstFailed = resourceResults.find(
      (result) => !result.ok && !/category error/i.test(result.error || ""),
    );
    return {
      ok: false,
      status: 502,
      error: firstFailed?.error ?? "拉取常规模组列表超时，请重试",
    };
  }
  const summaryLobbySeeds = getLobbySeeds(lobbyResult);
  const lobbySeeds = includeLobby
    ? mergePriTypeLobbySeeds(summaryLobbySeeds, resourceResults, platforms)
    : [];

  const fetchOfficialItem = async (resource: ResourceSeed, timeoutMs: number): Promise<RealtimeIncomeItem> => {
    const incomePlatform = resource.platform === "pc" ? "comp" : resource.platform;
    const incomeResult = await mcDevGet(
      token,
      `items/categories/${incomePlatform}/${resource.itemId}/incomes/`,
      {
        begin_time: timeRange.beginTime,
        end_time: timeRange.endTime,
      },
      { timeoutMs },
    );
    const income = asRecord(extractData(incomeResult.data));
    const orders = Array.isArray(income.orders) ? income.orders.map(asRecord) : [];
    const orderTotals = getOrderTotals(orders);
    const orderItems = getOrderItems(orders, resource, strictOrderScope);
    const orderCount = orderItems.length || orderTotals.diamondOrders || readNumber(income, ["count"]);
    const fallbackDiamonds = readNumber(income, ["total_diamonds", "totalDiamonds", "total_diamond", "totalDiamond"]);
    const fallbackPoints = readNumber(income, ["total_points", "totalPoints", "total_point", "totalPoint"]);
    const diamonds = fallbackDiamonds || orderTotals.diamonds;
    const points = fallbackPoints || orderTotals.points;

    return {
      itemId: resource.itemId,
      itemName: resource.itemName,
      platform: resource.platform,
      source: resource.source,
      sourceLabel: resource.sourceLabel,
      priType: resource.priType,
      diamonds: incomeResult.ok ? diamonds : 0,
      points: incomeResult.ok ? points : 0,
      income: incomeResult.ok ? diamonds * DIAMOND_TO_CASH_RATE : 0,
      orders: incomeResult.ok ? orderCount : 0,
      ok: incomeResult.ok,
      statSource: "income" as const,
      error: incomeResult.error,
      orderItems: incomeResult.ok ? orderItems : [],
    };
  };

  const fetchLobbyItem = async (resource: ResourceSeed, timeoutMs: number): Promise<RealtimeIncomeItem> => {
    const incomeResult = await mcDevGet(
      token,
      `items/categories/pe/${resource.itemId}/lobby_incomes/`,
      {
        begin_time: timeRange.beginTime,
        end_time: timeRange.endTime,
      },
      { timeoutMs },
    );
    const income = asRecord(extractData(incomeResult.data));
    const orders = Array.isArray(income.orders) ? income.orders.map(asRecord) : [];
    const orderTotals = getOrderTotals(orders);
    const orderItems = getOrderItems(orders, resource, strictOrderScope);
    const orderCount = orderItems.length || orderTotals.diamondOrders || readNumber(income, ["count"]);
    const fallbackDiamonds = readNumber(income, ["total_diamonds", "totalDiamonds", "total_diamond", "totalDiamond"]);
    const fallbackPoints = readNumber(income, ["total_points", "totalPoints", "total_point", "totalPoint"]);
    const diamonds = fallbackDiamonds || orderTotals.diamonds;
    const points = fallbackPoints || orderTotals.points;
    const okOrOptional = incomeResult.ok || Boolean(resource.optionalLobbyScan);

    return {
      itemId: resource.itemId,
      itemName: resource.itemName,
      platform: resource.platform,
      source: resource.source,
      sourceLabel: resource.sourceLabel,
      priType: resource.priType,
      optionalLobbyScan: resource.optionalLobbyScan,
      diamonds: incomeResult.ok ? diamonds : 0,
      points: incomeResult.ok ? points : 0,
      income: incomeResult.ok ? diamonds * LOBBY_DIAMOND_TO_CASH_RATE : 0,
      orders: incomeResult.ok ? orderCount : 0,
      ok: okOrOptional,
      statSource: "income" as const,
      error: okOrOptional ? undefined : incomeResult.error,
      orderItems: incomeResult.ok ? orderItems : [],
    };
  };

  const [initialIncomeItems, initialLobbyIncomeItems, analysisById] = await Promise.all([
    lobbyOnly
      ? Promise.resolve([] as RealtimeIncomeItem[])
      : mapLimit(resourceSeeds, 10, (resource) => fetchOfficialItem(resource, 10_000)),
    mapLimit(lobbySeeds, 6, (resource) => fetchLobbyItem(resource, 10_000)),
    lobbyOnly
      ? Promise.resolve(new Map<string, { diamonds: number; points: number; orders: number }>())
      : getRealtimeAnalysisByResource(token, resourceSeeds, checkDay),
  ]);

  // Retry transiently failed official/lobby items once at gentler concurrency so no work is dropped silently
  const retryableError = (err?: string) =>
    Boolean(err && (/超时|timeout|429|5\d\d|网络|ECONN|ETIMEDOUT|fetch failed/i.test(err)));
  const failedOfficialIndices = initialIncomeItems
    .map((item, idx) => (!item.ok && retryableError(item.error) ? idx : -1))
    .filter((idx) => idx >= 0);
  const incomeItems = [...initialIncomeItems];
  if (failedOfficialIndices.length > 0 && failedOfficialIndices.length <= 20) {
    const retried = await mapLimit(failedOfficialIndices, 3, (idx) => fetchOfficialItem(resourceSeeds[idx], 12_000));
    failedOfficialIndices.forEach((idx, i) => {
      if (retried[i].ok) incomeItems[idx] = retried[i];
    });
  }

  const failedLobbyIndices = initialLobbyIncomeItems
    .map((item, idx) => (!item.ok && retryableError(item.error) ? idx : -1))
    .filter((idx) => idx >= 0);
  const lobbyIncomeItems = [...initialLobbyIncomeItems];
  if (failedLobbyIndices.length > 0 && failedLobbyIndices.length <= 20) {
    const retried = await mapLimit(failedLobbyIndices, 3, (idx) => fetchLobbyItem(lobbySeeds[idx], 12_000));
    failedLobbyIndices.forEach((idx, i) => {
      if (retried[i].ok) lobbyIncomeItems[idx] = retried[i];
    });
  }
  const mergedIncomeItems = mergeAnalysisIncome(resourceSeeds, incomeItems, analysisById);
  const allIncomeItems = removeRepeatedOrderLists(
    sanitizeOrderItemsByTotals([...mergedIncomeItems, ...lobbyIncomeItems]),
  );
  const resourceIncomeRows = allIncomeItems.filter(
    (item) => item.source === "resource" && item.ok && item.diamonds > 0,
  );
  const lobbyIncomeRows = allIncomeItems.filter(
    (item) => item.source === "lobby" && item.ok && item.diamonds > 0,
  );
  const incomeRows = [...resourceIncomeRows, ...lobbyIncomeRows];
  const failedRows = allIncomeItems.filter((item) => !item.ok);
  const rowsForClient = incomeRows.length ? incomeRows : failedRows;
  const resourceTotalDiamonds = resourceIncomeRows.reduce((sum, item) => sum + item.diamonds, 0);
  const resourceTotalPoints = resourceIncomeRows.reduce((sum, item) => sum + item.points, 0);
  const resourceOrderCount = resourceIncomeRows.reduce((sum, item) => sum + item.orders, 0);
  const lobbyTotalDiamonds = lobbyIncomeRows.reduce((sum, item) => sum + item.diamonds, 0);
  const lobbyTotalPoints = lobbyIncomeRows.reduce((sum, item) => sum + item.points, 0);
  const lobbyOrderCount = lobbyIncomeRows.reduce((sum, item) => sum + item.orders, 0);
  const resourceTotalIncome = resourceTotalDiamonds * DIAMOND_TO_CASH_RATE;
  const lobbyTotalIncome = lobbyTotalDiamonds * LOBBY_DIAMOND_TO_CASH_RATE;
  const totalDiamonds = resourceTotalDiamonds + lobbyTotalDiamonds;
  const totalPoints = resourceTotalPoints + lobbyTotalPoints;
  const orderCount = resourceOrderCount + lobbyOrderCount;
  const resourceCount = resourceSeeds.length + lobbySeeds.length;
  const incomeResourceCount = incomeRows.length;
  const failedResourceCount = failedRows.length;
  const catalogFailed = [...resourceResults, lobbyResult].some((result) => !result.ok);
  const partial =
    catalogFailed ||
    [...resourceResults, lobbyResult].some((result) => {
      const data = asRecord(extractData(result.data));
      return readNumber(data, ["count"]) > getItems(result).length;
    });
  const logSummary: Record<string, unknown> = {
    totalMs: Date.now() - startedAt,
    checkDay,
    officialResourceCount: resourceSeeds.length,
    resourceCount,
    incomeResourceCount,
    failedResourceCount,
    resourceTotalDiamonds,
    lobbyTotalDiamonds,
    totalDiamonds,
    orderCount,
    analysisResourceCount: analysisById.size,
    lobbyResourceCount: lobbySeeds.length,
    partial,
  };
  if (isVerboseLogEnabled()) {
    logSummary.sample = rowsForClient.slice(0, 20).map((item) => ({
      itemId: item.itemId,
      itemName: item.itemName,
      source: item.source,
      diamonds: item.diamonds,
      points: item.points,
      orders: item.orders,
      ok: item.ok,
      error: item.error,
    }));
  }
  console.info("[mcdev realtime-income]", JSON.stringify(logSummary));

  return {
    ok: true,
    body: {
      ok: true,
      settlement,
      checkDay,
      timeRange,
      officialResourceCount: resourceSeeds.length,
      resourceTotalDiamonds,
      resourceTotalPoints,
      resourceTotalIncome,
      resourceOrderCount,
      lobbyTotalDiamonds,
      lobbyTotalPoints,
      lobbyTotalIncome,
      lobbyOrderCount,
      totalDiamonds,
      totalPoints,
      totalIncome: resourceTotalIncome + lobbyTotalIncome,
      orderCount,
      resourceCount,
      incomeResourceCount,
      failedResourceCount,
      partial,
      items: rowsForClient.sort((a, b) => {
        const diamondDelta = b.diamonds - a.diamonds;
        if (diamondDelta !== 0) return diamondDelta;
        if (a.ok !== b.ok) return a.ok ? -1 : 1;
        return a.itemName.localeCompare(b.itemName, "zh-CN");
      }),
    },
  };
}

function getResourceSeeds(result: ApiResult, platform: string): ResourceSeed[] {
  if (!result.ok) return [];

  return getItems(result)
    .map((resource): ResourceSeed | null => {
      const itemId = readString(resource, ["item_id", "itemId"]);
      if (!itemId) return null;
      const status = readString(resource, ["status"]).trim().toLowerCase();
      const priType = readNumber(resource, ["pri_type", "priType"]);
      const hasOnlineHistory =
        Boolean(readString(resource, ["online_time", "onlineTime"]).trim()) ||
        readNumber(resource, ["item_real_status", "itemRealStatus"]) > 0;
      // Only skip never-published draft items; keep published works that currently have a pending draft update.
      if ((status === "init" || status === "draft") && !hasOnlineHistory) return null;

      return {
        itemId,
        itemName: readString(resource, ["item_name", "itemName"], itemId),
        platform,
        source: "resource",
        sourceLabel: "常规模组收益",
        priType,
      };
    })
    .filter((resource): resource is ResourceSeed => Boolean(resource));
}

function getLobbySeeds(result: ApiResult): ResourceSeed[] {
  if (!result.ok) return [];

  return getItems(result)
    .map((resource) => {
      const itemId = readString(resource, ["item_id", "itemId"]);
      if (!itemId) return null;

      return {
        itemId,
        itemName: readString(resource, ["item_name", "itemName"], itemId),
        platform: "pe",
        source: "lobby",
        sourceLabel: "联大商品收益",
        priType: readNumber(resource, ["pri_type", "priType"]) || 6,
      };
    })
    .filter((resource): resource is ResourceSeed => Boolean(resource));
}

/**
 * goods/pe/summary can omit some pri_type === 6 (联机大厅) works (for instance newly
 * configured or shop-free lobby maps). Always merge pri_type === 6 PE items so every
 * 联机大厅 work is checked against /lobby_incomes/ too.
 */
function mergePriTypeLobbySeeds(
  summarySeeds: ResourceSeed[],
  resourceResults: ApiResult[],
  platforms: string[],
): ResourceSeed[] {
  const byId = new Map<string, ResourceSeed>();
  for (const seed of summarySeeds) {
    byId.set(seed.itemId, seed);
  }
  resourceResults.forEach((result, index) => {
    if (!result.ok || platforms[index] !== "pe") return;
    for (const raw of getItems(result)) {
      const priType = readNumber(raw, ["pri_type", "priType"]);
      if (priType !== 6) continue;
      const itemId = readString(raw, ["item_id", "itemId"]);
      if (!itemId || byId.has(itemId)) continue;
      byId.set(itemId, {
        itemId,
        itemName: readString(raw, ["item_name", "itemName"], itemId),
        platform: "pe",
        source: "lobby",
        sourceLabel: "联大商品收益",
        priType: 6,
        optionalLobbyScan: true,
      });
    }
  });
  return [...byId.values()];
}

function getOrderTotals(orders: Record<string, unknown>[]) {
  return orders.reduce<{ diamonds: number; points: number; diamondOrders: number; pointOrders: number }>(
    (totals, order) => {
      const amount = getOrderAmount(order);
      totals.diamonds += amount.diamonds;
      totals.points += amount.points;
      if (amount.diamonds > 0) totals.diamondOrders += 1;
      if (amount.points > 0) totals.pointOrders += 1;

      return totals;
    },
    { diamonds: 0, points: 0, diamondOrders: 0, pointOrders: 0 },
  );
}

function getOrderItems(
  orders: Record<string, unknown>[],
  resource: ResourceSeed,
  strictOrderScope: boolean,
): RealtimeOrderItem[] {
  const rate = resource.source === "lobby" ? LOBBY_DIAMOND_TO_CASH_RATE : DIAMOND_TO_CASH_RATE;
  return getOrdersForResource(orders, resource, strictOrderScope)
    .map((order, index) => {
      const amount = getOrderAmount(order);
      const timestamp = getOrderTimestamp(order);
      return {
        orderId: readString(order, [
          "order_id",
          "orderId",
          "app_orderid",
          "appOrderId",
          "id",
          "_id",
          "trade_id",
          "tradeId",
          "transaction_id",
          "transactionId",
        ], `${index}`),
        playerId: getOrderPlayerId(order),
        productName: readString(order, [
          "product_name",
          "productName",
          "goods_name",
          "goodsName",
          "item_name",
          "itemName",
          "name",
          "title",
        ], ""),
        diamonds: amount.diamonds,
        points: amount.points,
        income: amount.diamonds * rate,
        time: timestamp ? formatShanghaiTime(timestamp) : readString(order, [
          "ship_time",
          "shipTime",
          "create_time",
          "createTime",
          "pay_time",
          "payTime",
          "time",
        ], "--"),
        timestamp,
      };
    })
    .filter((order) => order.diamonds > 0)
    .sort((a, b) => b.timestamp - a.timestamp);
}

function getOrdersForResource(
  orders: Record<string, unknown>[],
  resource: ResourceSeed,
  strictOrderScope: boolean,
) {
  const ordersWithItemId = orders.filter((order) => getOrderResourceId(order));
  if (ordersWithItemId.length > 0) {
    return ordersWithItemId.filter((order) => getOrderResourceId(order) === resource.itemId);
  }

  const ordersMatchingName = orders.filter((order) => orderMatchesResourceName(order, resource));
  if (ordersMatchingName.length > 0 && ordersMatchingName.length < orders.length) {
    return ordersMatchingName;
  }

  if (strictOrderScope) {
    return [];
  }

  return orders;
}

function getOrderResourceId(order: Record<string, unknown>) {
  const direct = readString(
    order,
    [
      "item_id",
      "itemId",
      "iid",
      "resource_id",
      "resourceId",
      "work_id",
      "workId",
      "goods_id",
      "goodsId",
      "goods_iid",
      "goodsIid",
      "app_itemid",
      "appItemid",
      "app_item_id",
      "appItemId",
      "category_item_id",
      "categoryItemId",
    ],
    "",
  );
  if (direct) return direct;

  for (const key of ["item", "item_info", "itemInfo", "resource", "resource_info", "resourceInfo", "goods", "goods_info", "goodsInfo"]) {
    const nested = asRecord(order[key]);
    const nestedId = readString(
      nested,
      ["item_id", "itemId", "iid", "resource_id", "resourceId", "goods_id", "goodsId", "id"],
      "",
    );
    if (nestedId) return nestedId;
  }

  return "";
}

function orderMatchesResourceName(order: Record<string, unknown>, resource: ResourceSeed) {
  const resourceName = normalizeComparableText(resource.itemName);
  if (!resourceName) return false;

  const names = [
    readString(order, ["resource_name", "resourceName", "work_name", "workName", "app_name", "appName"], ""),
    readString(order, ["item_name", "itemName"], ""),
  ]
    .map(normalizeComparableText)
    .filter(Boolean);

  for (const key of ["item", "item_info", "itemInfo", "resource", "resource_info", "resourceInfo", "goods", "goods_info", "goodsInfo"]) {
    const nested = asRecord(order[key]);
    const nestedName = readString(
      nested,
      ["resource_name", "resourceName", "work_name", "workName", "item_name", "itemName", "name", "title"],
      "",
    );
    const normalized = normalizeComparableText(nestedName);
    if (normalized) names.push(normalized);
  }

  return names.some((name) => name === resourceName || name.includes(resourceName) || resourceName.includes(name));
}

function normalizeComparableText(value: string) {
  return value.replace(/\s+/g, "").toLowerCase();
}

function getOrderPlayerId(order: Record<string, unknown>) {
  const direct = readString(order, [
    "app_uid",
    "appUid",
    "player_id",
    "playerId",
    "player_uid",
    "playerUid",
    "uid",
    "user_id",
    "userId",
    "buyer_id",
    "buyerId",
    "buyer_uid",
    "buyerUid",
    "role_id",
    "roleId",
  ]);
  if (direct) return direct;

  for (const key of ["player", "player_info", "playerInfo", "user", "user_info", "userInfo", "buyer", "buyer_info", "buyerInfo"]) {
    const nested = asRecord(order[key]);
    const nestedId = readString(nested, ["app_uid", "appUid", "uid", "id", "user_id", "userId", "player_id", "playerId"]);
    if (nestedId) return nestedId;
  }

  return "--";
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

  if (/付费钻石|钻石|diamond/i.test(currencyText)) {
    return { diamonds: point, points: 0 };
  }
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

function formatShanghaiTime(timestamp: number) {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(timestamp));
}

async function getRealtimeAnalysisByResource(
  token: string,
  resources: ResourceSeed[],
  checkDay: string,
) {
  const result = new Map<string, { diamonds: number; points: number; orders: number }>();
  const byPlatform = new Map<string, ResourceSeed[]>();
  for (const resource of resources) {
    const list = byPlatform.get(resource.platform) ?? [];
    list.push(resource);
    byPlatform.set(resource.platform, list);
  }

  for (const [platform, platformResources] of byPlatform) {
    const apiPlatform = platform === "pc" ? "comp" : "pe";
    const batches = chunk(platformResources, 30);
    await mapLimit(batches, 4, async (batch) => {
      const detailResult = await mcDevGet(token, "data_analysis/day_detail/", {
        platform: apiPlatform,
        category: apiPlatform,
        start_date: checkDay.replace(/-/g, ""),
        end_date: checkDay.replace(/-/g, ""),
        item_list_str: batch.map((resource) => resource.itemId).join(","),
        sort: "dateid",
        order: "ASC",
        start: 0,
        span: 10000,
        is_need_us_rank_data: true,
      });
      if (!detailResult.ok) return;

      for (const row of getDayRows(detailResult)) {
        const itemId = readString(row, ["iid", "item_id", "itemId"]);
        if (!itemId) continue;
        const current = result.get(itemId) ?? { diamonds: 0, points: 0, orders: 0 };
        current.diamonds += readNumber(row, ["diamond", "total_diamond", "totalDiamond"]);
        current.points += readNumber(row, ["points", "total_points", "totalPoints"]);
        current.orders += readNumber(row, ["cnt_buy", "cntBuy", "buy_count", "buyCount"]);
        result.set(itemId, current);
      }
    });
  }

  return result;
}

function mergeAnalysisIncome(
  resources: ResourceSeed[],
  incomeItems: RealtimeIncomeItem[],
  analysisById: Map<string, { diamonds: number; points: number; orders: number }>,
) {
  const byId = new Map(incomeItems.map((item) => [item.itemId, { ...item }]));
  for (const resource of resources) {
    const analysis = analysisById.get(resource.itemId);
    if (!analysis || (analysis.diamonds <= 0 && analysis.points <= 0 && analysis.orders <= 0)) {
      continue;
    }

    const item =
      byId.get(resource.itemId) ??
      {
        itemId: resource.itemId,
        itemName: resource.itemName,
        platform: resource.platform,
        source: resource.source,
        sourceLabel: resource.sourceLabel,
        diamonds: 0,
        points: 0,
        income: 0,
        orders: 0,
        ok: true,
        statSource: "analysis",
        error: undefined,
        orderItems: [],
      };
    item.diamonds = analysis.diamonds;
    item.points = analysis.points;
    item.income = analysis.diamonds * DIAMOND_TO_CASH_RATE;
    item.orders = analysis.orders;
    item.ok = true;
    item.statSource = "analysis";
    item.error = undefined;
    if (item.orderItems?.length && !orderItemsMatchAnalysis(item.orderItems, analysis)) {
      item.orderItems = [];
    }
    byId.set(resource.itemId, item);
  }

  return [...byId.values()];
}

function orderItemsMatchAnalysis(
  orderItems: RealtimeOrderItem[],
  analysis: { diamonds: number; points: number; orders: number },
) {
  const orderDiamonds = orderItems.reduce((sum, order) => sum + order.diamonds, 0);
  if (orderDiamonds !== analysis.diamonds) return false;
  if (analysis.orders > 0 && orderItems.length > analysis.orders) return false;
  return true;
}

function removeRepeatedOrderLists(items: RealtimeIncomeItem[]) {
  const signatureMap = new Map<string, RealtimeIncomeItem[]>();

  for (const item of items) {
    const signature = getOrderListSignature(item);
    if (!signature) continue;
    const repeated = signatureMap.get(signature) ?? [];
    repeated.push(item);
    signatureMap.set(signature, repeated);
  }

  for (const repeated of signatureMap.values()) {
    if (repeated.length <= 1) continue;
    const distinctIds = new Set(repeated.map((item) => item.itemId));
    if (distinctIds.size === 1) {
      // Same itemId appeared in both official (/incomes/) and lobby (/lobby_incomes/) with the
      // exact same order list: keep ONE copy instead of wiping both to zero!
      const preferred =
        repeated.find((item) => item.priType === 6 && item.source === "lobby") ??
        repeated.find((item) => item.source === "resource") ??
        repeated[0];
      for (const item of repeated) {
        if (item === preferred) continue;
        item.orderItems = [];
        if (item.statSource !== "analysis") {
          item.diamonds = 0;
          item.points = 0;
          item.income = 0;
          item.orders = 0;
        }
      }
      continue;
    }
    for (const item of repeated) {
      item.orderItems = [];
      if (item.statSource !== "analysis") {
        item.diamonds = 0;
        item.points = 0;
        item.income = 0;
        item.orders = 0;
      }
    }
  }

  return items;
}

function sanitizeOrderItemsByTotals(items: RealtimeIncomeItem[]) {
  for (const item of items) {
    const orderItems = item.orderItems ?? [];
    if (!orderItems.length) continue;

    const orderDiamonds = orderItems.reduce((sum, order) => sum + order.diamonds, 0);
    const orderPoints = orderItems.reduce((sum, order) => sum + order.points, 0);
    const diamondsMatch = Math.round(orderDiamonds) === Math.round(item.diamonds);
    const pointsMatch = Math.round(orderPoints) === Math.round(item.points);
    const ordersMatch = item.orders <= 0 || orderItems.length <= item.orders;
    if (!diamondsMatch || !pointsMatch || !ordersMatch) {
      item.orderItems = [];
    }
  }

  return items;
}

function getOrderListSignature(item: RealtimeIncomeItem) {
  const orderItems = item.orderItems ?? [];
  if (orderItems.length <= 1) return "";
  return orderItems
    .map((order) => `${order.orderId}|${order.timestamp}|${order.diamonds}|${order.points}|${order.playerId}|${order.productName}`)
    .sort()
    .join(";");
}

function getDayRows(result: ApiResult) {
  const data = extractData(result.data);
  if (Array.isArray(data)) return data.map(asRecord);
  const record = asRecord(data);
  if (Array.isArray(record.data)) return record.data.map(asRecord);
  if (Array.isArray(record.item)) return record.item.map(asRecord);
  return [];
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

function normalizeCheckDay(value: string | null) {
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function getShanghaiToday() {
  return normalizeCheckDay(null);
}

function getRealtimeTimeRange(checkDay: string) {
  const previousDay = addYmdDays(checkDay, -1);
  return {
    beginTime: `${previousDay}T16:00:00.000Z`,
    endTime: `${checkDay}T15:59:59.999Z`,
  };
}

function addYmdDays(ymd: string, days: number) {
  const [year, month, day] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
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
    const chunk = items.slice(index, index + limit);
    results.push(...(await Promise.all(chunk.map(mapper))));
  }

  return results;
}
