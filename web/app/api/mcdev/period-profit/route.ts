import {
  LOBBY_DIAMOND_TO_CASH_RATE,
  type ApiResult,
  asRecord,
  extractData,
  getActiveSettlementPeriod,
  getItems,
  getPreviousSettlementPeriod,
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
  lobbySource?: "summary" | "resource-scan";
  priType?: number;
  optionalLobbyScan?: boolean;
  listedOn?: string;
};

type ModuleProfit = ResourceSeed & {
  flowDiamonds: number;
  flowIncome: number;
  baseShare: number;
  shareReturn: number;
  developerShare: number;
  moduleIncentive: number;
  totalIncome: number;
  tax: number;
  netIncome: number;
  days: number | null;
  ok: boolean;
  error?: string;
};

type ProfitPeriod = {
  key: string;
  label: string;
  status: "pending-settlement" | "current" | "historical";
  start: string;
  end: string;
  queryEnd: string;
  settlementDate: string;
  dateRange: {
    startYmd: string;
    endYmd: string;
  };
};

const PERIOD_PROFIT_CACHE_TTL_MS = 60_000;
const HISTORICAL_PERIOD_CACHE_TTL_MS = 10 * 60_000;
const ENDED_WINDOW_CACHE_TTL_MS = 20 * 60_000;
const ACTIVE_SCAN_LOBBY_CACHE_TTL_MS = 20 * 60_000;

type PeriodComputeResult =
  | { ok: false; status: number; error: string }
  | { ok: true; body: Record<string, unknown>; headers?: Record<string, string> };

const inFlightPeriodRequests = new Map<string, Promise<PeriodComputeResult>>();
const periodResponseCache = new Map<string, { expiresAt: number; body: Record<string, unknown>; headers?: Record<string, string> }>();
const persistentListingDates = new Map<string, string>();
const activeScanLobbyCache = new Map<string, { expiresAt: number; activeIds: Set<string> }>();
const endedPeriodResultCache = new Map<string, { expiresAt: number; result: Awaited<ReturnType<typeof getPeriodResult>> }>();
const endedLobbyMonthCache = new Map<string, { expiresAt: number; modules: Awaited<ReturnType<typeof getLobbyModules>> }>();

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
  if (requestUrl.searchParams.get("history") === "list") {
    return json({ ok: true, periods: getHistoricalProfitPeriods() }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  const requestedPeriod = requestUrl.searchParams.get("period");
  const historicalPeriod = requestedPeriod === null
    ? undefined
    : getHistoricalProfitPeriods().find((period) => period.key === requestedPeriod);
  if (requestedPeriod !== null && !historicalPeriod) {
    return json({ ok: false, error: "请选择近 10 年内已结束的完整周期" }, { status: 400 });
  }
  const platforms = getPlatforms(requestUrl.searchParams.get("platform"));
  const maxItems = clampMaxItems(requestUrl.searchParams.get("span"));
  const includeLobby = requestUrl.searchParams.get("includeLobby") !== "0";
  const fresh = requestUrl.searchParams.get("fresh") === "1";
  const cacheKey = `${hashSessionKey(token)}|${platforms.join(",")}|${maxItems}|${historicalPeriod?.key ?? "default"}|${includeLobby ? "lobby" : "official"}`;

  if (!fresh) {
    const cached = periodResponseCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return json(cached.body, cached.headers ? { headers: cached.headers } : undefined);
    }
  }

  let pending = inFlightPeriodRequests.get(cacheKey);
  if (!pending) {
    pending = computePeriodProfit(token, platforms, maxItems, historicalPeriod, includeLobby)
      .then((computed) => {
        if (computed.ok && !computed.body.partial && Number(computed.body.resourceCount ?? 0) > 0) {
          const ttl = historicalPeriod ? HISTORICAL_PERIOD_CACHE_TTL_MS : PERIOD_PROFIT_CACHE_TTL_MS;
          periodResponseCache.set(cacheKey, { expiresAt: Date.now() + ttl, body: computed.body, headers: computed.headers });
        }
        return computed;
      })
      .finally(() => {
        if (inFlightPeriodRequests.get(cacheKey) === pending) {
          inFlightPeriodRequests.delete(cacheKey);
        }
      });
    inFlightPeriodRequests.set(cacheKey, pending);
  }

  const computed = await pending;
  if (!computed.ok) {
    return json({ ok: false, error: computed.error }, { status: computed.status });
  }
  return json(computed.body, computed.headers ? { headers: computed.headers } : undefined);
}

async function computePeriodProfit(
  token: string,
  platforms: string[],
  maxItems: number,
  historicalPeriod: ProfitPeriod | undefined,
  includeLobby = true,
): Promise<PeriodComputeResult> {
  const startedAt = Date.now();
  const settlement = getSettlementPeriod();
  const periods = getVisibleProfitPeriods();

  const [resourceResults, lobbyResult] = await Promise.all([
    Promise.all(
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

  const resources = resourceResults.flatMap((result, index) =>
    getResourceSeeds(result, platforms[index]),
  );
  const lobbySummaryResources = includeLobby ? getLobbySeeds(lobbyResult) : [];
  const lobbyResources = includeLobby ? getLobbyCandidateSeeds(lobbySummaryResources, resources) : [];
  const primaryResourceFailed = resourceResults.some(
    (result) => !result.ok && !/category error/i.test(result.error || ""),
  );
  if (resources.length === 0 && primaryResourceFailed) {
    const firstFailed = resourceResults.find(
      (result) => !result.ok && !/category error/i.test(result.error || ""),
    );
    return {
      ok: false,
      status: 502,
      error: firstFailed?.error ?? "拉取常规模组列表超时，请重试",
    };
  }
  const sourcesPartial = [...resourceResults, lobbyResult].some((result) => !result.ok);
  const listingDates = new Map<string, Promise<string | undefined>>();
  for (const [key, day] of persistentListingDates.entries()) {
    listingDates.set(key, Promise.resolve(day));
  }
  if (historicalPeriod) {
    const period = await getPeriodResult(token, historicalPeriod, resources, lobbyResources, sourcesPartial, listingDates);
    return {
      ok: true,
      body: { ok: true, resourceCount: resources.length, period },
      headers: { "Cache-Control": "private, no-store" },
    };
  }
  const catalogMs = Date.now() - startedAt;
  const currentMonthDateRange = getCurrentMonthDateRange();
  const lastMonthDateRange = getPreviousMonthDateRange();
  const sessionKey = hashSessionKey(token);
  const todayYmd = getShanghaiYmd(new Date()).replace(/-/g, "");

  // Run day_detail batches in parallel with any one-time lobby resource-scan probe so neither blocks the other.
  const probeStart = Date.now();
  const effectiveLobbyPromise = includeLobby
    ? filterActiveLobbyCandidates(token, lobbyResources, [
        ...periods.map((period) => period.dateRange),
        currentMonthDateRange,
        lastMonthDateRange,
      ])
    : Promise.resolve([] as ResourceSeed[]);

  const preloadedBaseModules = new Map<string, Promise<Awaited<ReturnType<typeof getPeriodModules>>>>();
  for (const period of periods) {
    const isEndedPeriod = period.status !== "current" && period.dateRange.endYmd < todayYmd;
    const endedKeyPrefix = `${sessionKey}|${period.key}|${includeLobby ? "lobby" : "official"}|${resources.length}:`;
    const maybeCached = isEndedPeriod
      ? [...endedPeriodResultCache.entries()].find(([k, v]) => k.startsWith(endedKeyPrefix) && v.expiresAt > Date.now() && !v.result.partial)
      : undefined;
    if (!maybeCached) {
      preloadedBaseModules.set(period.key, getPeriodModules(token, resources, period.dateRange));
    }
  }

  const effectiveLobbyResources = await effectiveLobbyPromise;
  const probeMs = Date.now() - probeStart;
  const resourceFingerprint = `${resources.length}:${effectiveLobbyResources.length}`;
  const lastMonthLobbyKey = `${sessionKey}|${lastMonthDateRange.startYmd}_${lastMonthDateRange.endYmd}|${effectiveLobbyResources.length}`;
  const cachedLastMonthLobby = includeLobby ? endedLobbyMonthCache.get(lastMonthLobbyKey) : undefined;

  // Compute all visible periods and monthly lobby totals in parallel.
  const [periodResults, currentMonthLobbyModules, lastMonthLobbyModules] = await Promise.all([
    Promise.all(
      periods.map(async (period) => {
        const isEndedPeriod = period.status !== "current" && period.dateRange.endYmd < todayYmd;
        const endedKey = `${sessionKey}|${period.key}|${includeLobby ? "lobby" : "official"}|${resourceFingerprint}`;
        if (isEndedPeriod) {
          const cached = endedPeriodResultCache.get(endedKey);
          if (cached && cached.expiresAt > Date.now() && !cached.result.partial) {
            return cached.result;
          }
        }
        const result = await getPeriodResult(
          token,
          period,
          resources,
          effectiveLobbyResources,
          sourcesPartial,
          listingDates,
          preloadedBaseModules.get(period.key),
        );
        if (isEndedPeriod && !result.partial) {
          endedPeriodResultCache.set(endedKey, { expiresAt: Date.now() + ENDED_WINDOW_CACHE_TTL_MS, result });
        }
        return result;
      }),
    ),
    includeLobby ? getLobbyModules(token, effectiveLobbyResources, currentMonthDateRange) : Promise.resolve([]),
    includeLobby
      ? cachedLastMonthLobby && cachedLastMonthLobby.expiresAt > Date.now()
        ? Promise.resolve(cachedLastMonthLobby.modules)
        : getLobbyModules(token, effectiveLobbyResources, lastMonthDateRange).then((mods) => {
            if (mods.every((m) => m.ok)) {
              endedLobbyMonthCache.set(lastMonthLobbyKey, {
                expiresAt: Date.now() + ENDED_WINDOW_CACHE_TTL_MS,
                modules: mods,
              });
            }
            return mods;
          })
      : Promise.resolve([]),
  ]);
  const currentMonthLobbyDiamonds = Math.round(
    currentMonthLobbyModules.reduce((sum, module) => sum + (module.ok ? module.flowDiamonds : 0), 0),
  );
  const currentMonthLobbyIncome = currentMonthLobbyDiamonds * LOBBY_DIAMOND_TO_CASH_RATE;
  const lastMonthLobbyDiamonds = Math.round(
    lastMonthLobbyModules.reduce((sum, module) => sum + (module.ok ? module.flowDiamonds : 0), 0),
  );
  const lastMonthLobbyIncome = lastMonthLobbyDiamonds * LOBBY_DIAMOND_TO_CASH_RATE;
  const currentMonthLobbyAvailable =
    lobbyResult.ok && currentMonthLobbyModules.every((module) => module.ok);
  const lastMonthLobbyAvailable =
    lobbyResult.ok && lastMonthLobbyModules.every((module) => module.ok);

  const primaryPeriod = periodResults[0];
  const verboseLogs = typeof process !== "undefined" && process.env?.DEBUG_MCDEV_LOGS === "1";
  console.info(
    "[mcdev period-profit]",
    JSON.stringify({
      totalMs: Date.now() - startedAt,
      catalogMs,
      probeMs,
      resourceCount: resources.length,
      lobbyResourceCount: lobbyResources.length,
      effectiveLobbyCount: effectiveLobbyResources.length,
      lobbySummaryResourceCount: lobbySummaryResources.length,
      currentMonthLobbyDiamonds,
      lastMonthLobbyDiamonds,
      periods: periodResults.map((period) => ({
        key: period.key,
        label: period.label,
        start: period.start,
        end: period.end,
        queryEnd: period.queryEnd,
        settlementDate: period.settlementDate,
        incomeResourceCount: period.totals.incomeResourceCount,
        flowDiamonds: period.totals.flowDiamonds,
        totalIncome: period.totals.totalIncome,
        failedResourceCount: period.failedResourceCount,
        ...(verboseLogs
          ? {
              sample: period.modules.slice(0, 8).map((module) => ({
                itemId: module.itemId,
                itemName: module.itemName,
                source: module.source,
                flowDiamonds: module.flowDiamonds,
                totalIncome: module.totalIncome,
                ok: module.ok,
                error: module.error,
              })),
            }
          : {}),
      })),
    }),
  );

  return {
    ok: true,
    body: {
      ok: true,
      resourceCount: resources.length,
      settlement,
      currentMonthLobbyDiamonds,
      currentMonthLobbyIncome,
      currentMonthLobbyAvailable,
      lastMonthLobbyDiamonds,
      lastMonthLobbyIncome,
      lastMonthLobbyAvailable,
      periods: periodResults.map(({ failedResourceCount, ...period }) => period),
      dateRange: primaryPeriod?.dateRange,
      totals: primaryPeriod?.totals,
      modules: primaryPeriod?.modules ?? [],
      partial:
        !currentMonthLobbyAvailable ||
        !lastMonthLobbyAvailable ||
        periodResults.some((period) => period.partial),
    },
  };
}

async function getPeriodResult(
  token: string,
  period: ProfitPeriod,
  resources: ResourceSeed[],
  lobbyResources: ResourceSeed[],
  sourcesPartial: boolean,
  listingDates: Map<string, Promise<string | undefined>>,
  preloadedBaseModules?: Promise<Awaited<ReturnType<typeof getPeriodModules>>>,
) {
  const [baseModules, lobbyModules] = await Promise.all([
    preloadedBaseModules ?? getPeriodModules(token, resources, period.dateRange),
    getLobbyModules(token, lobbyResources, period.dateRange),
  ]);
  await mapLimit([...baseModules, ...lobbyModules], 10, async (module) => {
    if (module.listedOn || !module.ok || module.flowDiamonds <= 0 || module.platform !== "pe") return;
    const key = `${module.platform}:${module.itemId}`;
    let listing = listingDates.get(key);
    if (!listing) {
      listing = mcDevGet(token, `items/categories/pe/${module.itemId}`, {}).then((detail) => {
        const day = detail.ok ? readListingDay(asRecord(extractData(detail.data))) : undefined;
        if (day) persistentListingDates.set(key, day);
        return day;
      }).catch(() => undefined);
      listingDates.set(key, listing);
    }
    module.listedOn = await listing;
    module.days = getModuleStatisticsDays(module.listedOn, period.dateRange);
  });
  const computed = calculateProfit(baseModules, lobbyModules);
  const failedResourceCount = [...baseModules, ...lobbyModules].filter((module) => !module.ok).length;
  return {
    ...period,
    totals: computed.totals,
    modules: computed.modules,
    partial: sourcesPartial || failedResourceCount > 0,
    failedResourceCount,
  };
}

async function getPeriodModules(
  token: string,
  resources: ResourceSeed[],
  dateRange: ProfitPeriod["dateRange"],
) {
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
    const batches = chunk(platformResources, 30);
    await mapLimit(batches, 4, async (batch) => {
      const detailResult = await mcDevGet(token, "data_analysis/day_detail/", {
        platform: apiPlatform,
        category: apiPlatform,
        start_date: dateRange.startYmd,
        end_date: dateRange.endYmd,
        item_list_str: batch.map((resource) => resource.itemId).join(","),
        sort: "dateid",
        order: "ASC",
        start: 0,
        span: 10000,
        is_need_us_rank_data: true,
      });

      const rows = getDayRows(detailResult);
      if (!detailResult.ok) {
        for (const resource of batch) {
          failedIds.set(resource.itemId, detailResult.error ?? "日明细接口失败");
        }
        return;
      }

      for (const row of rows) {
        const iid = readString(row, ["iid", "item_id", "itemId"]);
        if (!iid) continue;
        const list = groupedRows.get(iid) ?? [];
        list.push(row);
        groupedRows.set(iid, list);
      }
    });
  }

  return resources.map((resource) => {
    const rows = groupedRows.get(resource.itemId) ?? [];
    const flowDiamonds = rows.reduce((sum, row) => {
      const diamond = readNumber(row, ["diamond"]);
      const refundRate = readNumber(row, ["refund_rate", "refundRate"]);
      return sum + diamond * Math.max(0, 1 - refundRate);
    }, 0);
    return {
      ...resource,
      flowDiamonds,
      days: getModuleStatisticsDays(resource.listedOn, dateRange),
      ok: !failedIds.has(resource.itemId),
      error: failedIds.get(resource.itemId),
    };
  });
}

async function getLobbyModules(
  token: string,
  resources: ResourceSeed[],
  dateRange: ProfitPeriod["dateRange"],
  concurrency = 8,
) {
  const timeRange = getTimeRange(dateRange);
  return mapLimit(resources, concurrency, async (resource) => {
    const incomeResult = await mcDevGet(
      token,
      `items/categories/pe/${resource.itemId}/lobby_incomes/`,
      {
        begin_time: timeRange.beginTime,
        end_time: timeRange.endTime,
      },
      { timeoutMs: 8_000 },
    );
    const income = asRecord(extractData(incomeResult.data));
    const orders = Array.isArray(income.orders) ? income.orders.map(asRecord) : [];
    const orderTotals = getOrderTotals(orders);
    const fallbackDiamonds = readNumber(income, ["total_diamonds", "totalDiamonds"]);
    const diamonds = fallbackDiamonds || orderTotals.diamonds;
    const isOptionalScanCandidate = resource.lobbySource === "resource-scan" || Boolean(resource.optionalLobbyScan);

    return {
      ...resource,
      flowDiamonds: incomeResult.ok ? diamonds : 0,
      days: getModuleStatisticsDays(resource.listedOn ?? readListingDay(income), dateRange),
      ok: incomeResult.ok || isOptionalScanCandidate,
      error: incomeResult.ok || isOptionalScanCandidate ? undefined : incomeResult.error,
    };
  });
}

function getResourceSeeds(result: ApiResult, platform: string): ResourceSeed[] {
  if (!result.ok) return [];

  return getItems(result)
    .map((resource): ResourceSeed | null => {
      const itemId = readString(resource, ["item_id", "itemId"]);
      if (!itemId) return null;

      return {
        itemId,
        itemName: readString(resource, ["item_name", "itemName"], itemId),
        platform,
        source: "resource",
        sourceLabel: "常规模组收益",
        priType: readNumber(resource, ["pri_type", "priType"]),
        listedOn: readListingDay(resource),
      };
    })
    .filter((resource): resource is ResourceSeed => Boolean(resource));
}

function getLobbySeeds(result: ApiResult): ResourceSeed[] {
  if (!result.ok) return [];

  return getItems(result)
    .map((resource): ResourceSeed | null => {
      const itemId = readString(resource, ["item_id", "itemId"]);
      if (!itemId) return null;

      return {
        itemId,
        itemName: readString(resource, ["item_name", "itemName"], itemId),
        platform: "pe",
        source: "lobby",
        sourceLabel: "联大商品收益",
        lobbySource: "summary",
        listedOn: readListingDay(resource),
      };
    })
    .filter((resource): resource is ResourceSeed => Boolean(resource));
}

function getLobbyCandidateSeeds(summarySeeds: ResourceSeed[], resources: ResourceSeed[]) {
  const seeds = new Map<string, ResourceSeed>();

  for (const resource of resources) {
    if (resource.platform !== "pe") continue;
    const isLobbyPriType = resource.priType === 6;
    seeds.set(resource.itemId, {
      itemId: resource.itemId,
      itemName: resource.itemName,
      platform: "pe",
      source: "lobby",
      sourceLabel: "联大商品收益",
      // Always treat pri_type === 6 (联机大厅) works as primary lobby seeds so cache never skips them
      lobbySource: isLobbyPriType ? "summary" : "resource-scan",
      priType: resource.priType,
      optionalLobbyScan: true,
      listedOn: resource.listedOn,
    });
  }

  for (const seed of summarySeeds) {
    seeds.set(seed.itemId, {
      ...seed,
      lobbySource: "summary",
      listedOn: seed.listedOn ?? seeds.get(seed.itemId)?.listedOn,
    });
  }

  return [...seeds.values()];
}

async function filterActiveLobbyCandidates(
  token: string,
  candidates: ResourceSeed[],
  ranges: Array<ProfitPeriod["dateRange"]>,
): Promise<ResourceSeed[]> {
  const summarySeeds = candidates.filter((seed) => seed.lobbySource === "summary");
  const scanSeeds = candidates.filter((seed) => seed.lobbySource === "resource-scan");
  if (scanSeeds.length <= 8 || ranges.length === 0) return candidates;

  const startYmd = ranges.reduce((min, r) => (r.startYmd < min ? r.startYmd : min), ranges[0].startYmd);
  const endYmd = ranges.reduce((max, r) => (r.endYmd > max ? r.endYmd : max), ranges[0].endYmd);
  const cacheKey = `${hashSessionKey(token)}|${startYmd}_${endYmd}|${scanSeeds.length}`;
  const cached = activeScanLobbyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return [...summarySeeds, ...scanSeeds.filter((seed) => cached.activeIds.has(seed.itemId))];
  }

  // Probe optional resource-scan candidates once across the full union span at high concurrency instead of 4x per period/month.
  const probed = await getLobbyModules(token, scanSeeds, { startYmd, endYmd }, 10);
  const activeIds = new Set(probed.filter((item) => item.flowDiamonds > 0).map((item) => item.itemId));
  activeScanLobbyCache.set(cacheKey, {
    expiresAt: Date.now() + ACTIVE_SCAN_LOBBY_CACHE_TTL_MS,
    activeIds,
  });
  return [...summarySeeds, ...scanSeeds.filter((seed) => activeIds.has(seed.itemId))];
}

function getDayRows(result: ApiResult) {
  const data = extractData(result.data);
  if (Array.isArray(data)) return data.map(asRecord);
  const record = asRecord(data);
  if (Array.isArray(record.data)) return record.data.map(asRecord);
  if (Array.isArray(record.item)) return record.item.map(asRecord);
  return [];
}

function calculateProfit(
  baseModules: Array<ResourceSeed & { flowDiamonds: number; days: number | null; ok: boolean; error?: string }>,
  lobbyBaseModules: Array<ResourceSeed & { flowDiamonds: number; days: number | null; ok: boolean; error?: string }>,
) {
  const sumProfit = baseModules.reduce((sum, module) => sum + module.flowDiamonds, 0);
  const subsidyPercent =
    sumProfit < 100_000
      ? 0.5
      : sumProfit < 300_000
        ? 0.3
        : sumProfit < 500_000
          ? 0.2
          : sumProfit < 1_000_000
            ? 0.1
            : 0;
  const moduleIncentives = getModuleIncentives(baseModules);

  const resourceModules: ModuleProfit[] = baseModules
    .map((module) => {
      const sharedProfit = getSharedProfit(module.flowDiamonds);
      const baseShare = (module.flowDiamonds * 0.7 * sharedProfit) / 100;
      const shareReturn =
        (module.flowDiamonds * 0.7 * (1 - sharedProfit) * subsidyPercent) / 100;
      const developerShare = baseShare + shareReturn;
      const moduleIncentive = moduleIncentives.get(module.itemId) ?? 0;
      const totalIncome = developerShare + moduleIncentive;

      return {
        ...module,
        flowDiamonds: Math.round(module.flowDiamonds),
        flowIncome: module.flowDiamonds / 100,
        baseShare,
        shareReturn,
        developerShare,
        moduleIncentive,
        totalIncome,
        tax: 0,
        netIncome: totalIncome,
      };
    });
  const lobbyModules: ModuleProfit[] = lobbyBaseModules.map((module) => {
    const totalIncome = module.flowDiamonds * LOBBY_DIAMOND_TO_CASH_RATE;
    return {
      ...module,
      flowDiamonds: Math.round(module.flowDiamonds),
      flowIncome: totalIncome,
      baseShare: 0,
      shareReturn: 0,
      developerShare: 0,
      moduleIncentive: 0,
      totalIncome,
      tax: 0,
      netIncome: totalIncome,
    };
  });
  const baseShare = resourceModules.reduce((sum, module) => sum + module.baseShare, 0);
  const shareReturn = resourceModules.reduce((sum, module) => sum + module.shareReturn, 0);
  const developerShare = baseShare + shareReturn;
  const moduleIncentive = resourceModules.reduce((sum, module) => sum + module.moduleIncentive, 0);
  const officialModuleIncome = resourceModules.reduce((sum, module) => sum + module.totalIncome, 0);
  const lobbyIncome = lobbyModules.reduce((sum, module) => sum + module.totalIncome, 0);
  const flowIncentive =
    sumProfit < 1_000_000 ? 0 : sumProfit < 5_000_000 ? 200 : sumProfit < 10_000_000 ? 1000 : 0;
  const officialIncome = developerShare + moduleIncentive + flowIncentive;
  const totalIncome = officialIncome + lobbyIncome;
  const tax = getTaxMoney(officialIncome);
  const netIncome = Math.max(officialIncome - tax, 0) + lobbyIncome;
  const taxedResourceModules = resourceModules.map((module) => {
    const moduleTax =
      officialModuleIncome > 0 ? tax * Math.max(module.totalIncome, 0) / officialModuleIncome : 0;
    return {
      ...module,
      tax: moduleTax,
      netIncome: Math.max(module.totalIncome - moduleTax, 0),
    };
  });
  const modules = [...taxedResourceModules, ...lobbyModules].sort((a, b) => {
    const flowDelta = b.flowDiamonds - a.flowDiamonds;
    if (flowDelta !== 0) return flowDelta;
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    return a.itemName.localeCompare(b.itemName, "zh-CN");
  });

  return {
    totals: {
      flowDiamonds: Math.round(sumProfit + lobbyBaseModules.reduce((sum, module) => sum + module.flowDiamonds, 0)),
      flowIncome: sumProfit / 100 + lobbyIncome,
      developerShare,
      baseShare,
      shareReturn,
      moduleIncentive,
      flowIncentive,
      totalIncome,
      tax,
      netIncome,
      subsidyPercent,
      resourceCount: baseModules.length,
      incomeResourceCount: modules.filter((module) => module.flowDiamonds > 0).length,
    },
    modules,
  };
}

function getModuleIncentives(
  modules: Array<ResourceSeed & { flowDiamonds: number }>,
) {
  const result = new Map<string, number>();
  if (modules.reduce((sum, module) => sum + module.flowDiamonds, 0) >= 50_000_000) {
    return result;
  }

  const levelCounts = new Map<number, number>();
  const sorted = [...modules].sort((a, b) => b.flowDiamonds - a.flowDiamonds);
  for (const module of sorted) {
    let level =
      module.flowDiamonds < 100_000
        ? 0
        : module.flowDiamonds < 500_000
          ? 1
          : module.flowDiamonds < 1_000_000
            ? 2
            : module.flowDiamonds < 3_000_000
              ? 3
              : module.flowDiamonds < 5_000_000
                ? 4
                : module.flowDiamonds < 50_000_000
                  ? 5
                  : 0;

    while (level > 0) {
      const count = levelCounts.get(level) ?? 0;
      if (count < 3) {
        levelCounts.set(level, count + 1);
        break;
      }
      level -= 1;
    }

    const amount = getSubsidyAmount(level);
    if (amount > 0) result.set(module.itemId, amount);
  }
  return result;
}

function getSharedProfit(profit: number) {
  if (profit < 1_000_000) return 0.5;
  if (profit < 10_000_000) return 0.525;
  return 0.55;
}

function getSubsidyAmount(level: number) {
  if (level === 1) return 100;
  if (level === 2) return 500;
  if (level === 3) return 1_000;
  if (level === 4) return 3_000;
  if (level === 5) return 5_000;
  return 0;
}

function getTaxMoney(totalProfit: number) {
  if (totalProfit < 800) return 0;
  if (totalProfit < 4000) return (totalProfit - 800) * 0.2;
  return totalProfit * 0.8 * 0.2;
}

function getOrderTotals(orders: Record<string, unknown>[]) {
  return orders.reduce<{ diamonds: number; points: number }>(
    (totals, order) => {
      const point = readNumber(order, ["point"]);
      const pointType = readString(order, ["point_type", "pointType"]);
      const priceType = readString(order, ["price_type", "priceType"]);
      const currencyText = `${pointType} ${priceType}`;

      if (/付费钻石|钻石|diamond/i.test(currencyText)) {
        totals.diamonds += point;
      } else if (/免费积分|绿宝石|积分|point|emerald/i.test(currencyText)) {
        totals.points += point;
      }

      return totals;
    },
    { diamonds: 0, points: 0 },
  );
}

function getTimeRange(dateRange: ProfitPeriod["dateRange"]) {
  return {
    beginTime: `${fromYmd(dateRange.startYmd)}T00:00:00.000+08:00`,
    endTime: `${fromYmd(dateRange.endYmd)}T23:59:59.999+08:00`,
  };
}

function countPeriodDays(dateRange: ProfitPeriod["dateRange"]) {
  const start = Date.parse(`${fromYmd(dateRange.startYmd)}T00:00:00Z`);
  const end = Date.parse(`${fromYmd(dateRange.endYmd)}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.floor((end - start) / 86_400_000) + 1;
}

function normalizeListingDay(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  if (!text || /^0+$/.test(text)) return undefined;
  // Timestamps and explicit offsets must be converted to the reporting timezone.
  if (/^\d{10}(?:\d{3})?$/.test(text) || /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const time = /^\d+$/.test(text) ? Number(text) * (text.length === 10 ? 1000 : 1) : Date.parse(text);
    if (!Number.isFinite(time)) return undefined;
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(time));
    return ["year", "month", "day"].map((type) => parts.find((part) => part.type === type)?.value).join("");
  }
  const match = text.match(/^(\d{4})(\d{2})(\d{2})$/) ?? text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/);
  if (!match) return undefined;
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() + 1 !== Number(month) || date.getUTCDate() !== Number(day)) return undefined;
  return `${year}${month.padStart(2, "0")}${day.padStart(2, "0")}`;
}

function readListingDay(record: Record<string, unknown>) {
  // Generic publish/online times may describe a version update, not first listing.
  const keys = ["first_online_time", "firstOnlineTime", "first_online_date", "firstOnlineDate", "first_publish_time", "firstPublishTime", "first_publish_date", "firstPublishDate", "first_release_time", "firstReleaseTime"];
  for (const key of keys) {
    const day = normalizeListingDay(record[key]);
    if (day) return day;
  }
  return undefined;
}

function getModuleStatisticsDays(listedOn: string | undefined, dateRange: ProfitPeriod["dateRange"]) {
  if (!listedOn) return null;
  return countPeriodDays({ ...dateRange, startYmd: listedOn > dateRange.startYmd ? listedOn : dateRange.startYmd });
}

function getPlatforms(value: string | null) {
  if (value === "pe") return ["pe"];
  if (value === "pc") return ["pc"];
  return ["pe"];
}

function clampMaxItems(value: string | null) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 3000;
  return Math.min(Math.max(Math.trunc(parsed), 100), 10_000);
}

function toYmdRange(startDate: string, endDate: string) {
  return {
    startYmd: startDate.replace(/-/g, ""),
    endYmd: endDate.replace(/-/g, ""),
  };
}

function fromYmd(value: string) {
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}

function getVisibleProfitPeriods(now = new Date()): ProfitPeriod[] {
  const today = getShanghaiYmd(now);
  const current = getActiveSettlementPeriod(now);
  const previous = getPreviousSettlementPeriod(current);
  const previousSettlementDate = getSettlementDate(previous.end);
  const periods: ProfitPeriod[] = [];

  periods.push(toProfitPeriod(current, "current", "当前周期", getSettlementDate(current.end), today));
  if (today < previousSettlementDate) {
    periods.push(toProfitPeriod(previous, "pending-settlement", "待结算周期", previousSettlementDate, today));
  }

  return periods;
}

function getHistoricalProfitPeriods(now = new Date()): ProfitPeriod[] {
  const today = getShanghaiYmd(now);
  let period = getActiveSettlementPeriod(now);
  return Array.from({ length: 120 }, () => {
    period = getPreviousSettlementPeriod(period);
    return toProfitPeriod(period, "historical", "历史周期", getSettlementDate(period.end), today);
  });
}

function getCurrentMonthDateRange(now = new Date()) {
  const today = getShanghaiYmd(now);
  const { year, month } = parseYmd(today);
  return toYmdRange(formatYmd(year, month, 1), today);
}

function getPreviousMonthDateRange(now = new Date()) {
  const today = getShanghaiYmd(now);
  const { year, month } = parseYmd(today);
  return toYmdRange(formatYmd(year, month - 1, 1), formatYmd(year, month, 0));
}

function toProfitPeriod(
  period: { start: string; end: string },
  status: ProfitPeriod["status"],
  label: string,
  settlementDate: string,
  today: string,
): ProfitPeriod {
  const queryEnd = period.end < today ? period.end : today;
  return {
    key: `${period.start}_${period.end}`,
    label,
    status,
    start: period.start,
    end: period.end,
    queryEnd,
    settlementDate,
    dateRange: toYmdRange(period.start, queryEnd),
  };
}

function getSettlementDate(periodEnd: string) {
  const { year, month } = parseYmd(periodEnd);
  const date = new Date(Date.UTC(year, month, 10));
  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return formatDate(date);
}

function getShanghaiYmd(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return formatYmd(get("year"), get("month"), get("day"));
}

function parseYmd(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

function formatYmd(year: number, month: number, day: number) {
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
}

function formatDate(date: Date) {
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
