export type ApiResult = {
  ok: boolean;
  endpoint: string;
  status: number;
  data?: unknown;
  error?: string;
};

export type SettlementPeriod = {
  start: string;
  end: string;
  formula: string;
  rate: number;
};

export const DIAMOND_TO_CASH_RATE = 0.01 * 0.34;
export const LOBBY_DIAMOND_TO_CASH_RATE = 0.01 * 0.33;
export const NETEASE_MC_DEV_LINK = "https://mc-launcher.webapp.163.com/";
export const NETEASE_WEB_ORIGIN = "https://mcdev.webapp.163.com";
export const NETEASE_USER_COOKIE = "NTES_SESS";
export const SESSION_COOKIE = "mcdev_ntes_sess";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const SETTLEMENT_OMITTED_TRAILING_DAYS = 9;

const OK_STATUS = new Set(["200", "201", "ok", "OK", "Ok"]);
const LOGIN_EXPIRED_STATUS = new Set(["401", "no_login"]);

export function json(data: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function getSessionToken(request: Request) {
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  const encoded = cookies[SESSION_COOKIE];
  if (!encoded) return "";

  let decoded = encoded;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    decoded = encoded;
  }

  return decoded;
}

export function normalizeNtesSess(input: unknown) {
  if (typeof input !== "string") return "";
  const raw = input
    .trim()
    .replace(/^cookie\s*:\s*/i, "")
    .replace(/[；]/g, ";")
    .replace(/\r?\n+/g, "; ")
    .trim();
  if (!raw) return "";

  if (!raw.includes("=")) {
    return `${NETEASE_USER_COOKIE}=${raw.replace(/^"|"$/g, "").trim()}`;
  }

  const cookies = parseCookieHeader(raw);
  const token = (cookies[NETEASE_USER_COOKIE] ?? "").replace(/^"|"$/g, "").trim();
  if (!token) return "";

  // The official API only needs NTES_SESS. Keeping the complete browser Cookie
  // can exceed the browser's per-cookie limit and make the local session vanish.
  return `${NETEASE_USER_COOKIE}=${token}`;
}

export function setSessionCookie(token: string, isSecure = false) {
  const encodedToken = encodeURIComponent(token);
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toUTCString();

  const parts = [
    `${SESSION_COOKIE}=${encodedToken}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
    `Expires=${expiresAt}`,
  ];
  if (isSecure) parts.push("Secure");

  return parts.join("; ");
}

export function clearSessionCookie(isSecure = false) {
  const parts = [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (isSecure) parts.push("Secure");
  return parts.join("; ");
}

export function unauthorized(message = "请先登录自己的开发者账号") {
  return json({ ok: false, error: message }, { status: 401 });
}

const LOCAL_TOOL_LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isLoopbackHost(hostname: string): boolean {
  const h = String(hostname || "").trim().toLowerCase();
  return LOCAL_TOOL_LOOPBACK_HOSTS.has(h) || h.endsWith(".localhost");
}

/**
 * Local-only offline tools (Chunker world converter, SelfTest packager) work both
 * for signed-in users and for guest users accessing the local loopback server directly,
 * while still rejecting cross-origin or non-loopback unauthenticated requests.
 */
export function hasLocalToolAccess(request: Request): boolean {
  if (getSessionToken(request)) return true;
  try {
    const reqUrl = new URL(request.url);
    if (!isLoopbackHost(reqUrl.hostname)) return false;
  } catch {
    return false;
  }
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const originUrl = new URL(origin);
      if (!isLoopbackHost(originUrl.hostname)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export async function mcDevGet(
  token: string,
  path: string,
  query: Record<string, string | number | boolean | null | undefined> = {},
  options?: { timeoutMs?: number; noRetry?: boolean; forceClose?: boolean },
): Promise<ApiResult> {
  const timeoutMs = options?.timeoutMs ?? 14_000;
  const first = await mcDevRequest(token, "GET", path, query, undefined, timeoutMs, Boolean(options?.forceClose));
  const timedOut = first.status === 0 && Boolean(first.error?.includes("超时"));
  // Always retry transient socket drops / 429 / 5xx and reasonable timeouts on a fresh socket
  // so a stalled keep-alive or TUN connection never hangs the whole request.
  const canRetry =
    !options?.noRetry &&
    !first.ok &&
    ((timedOut && timeoutMs <= 18_000) || (!timedOut && (first.status === 0 || first.status === 429 || first.status >= 500)));
  if (canRetry) {
    await sleep(first.status === 429 ? 450 : 220);
    // Force a fresh socket on retry so a stalled TUN/keep-alive connection never hangs twice.
    return mcDevRequest(token, "GET", path, query, undefined, Math.max(timeoutMs, 15_000), true);
  }
  return first;
}

const CATALOG_CACHE_TTL_MS = 300_000;
const CATALOG_STALE_TTL_MS = 6 * 60 * 60_000;
const CATALOG_PAGE_SPAN = 25;
const CATALOG_ATTEMPT_TIMEOUTS_MS = [18_000, 22_000, 25_000];
const NEGATIVE_CATEGORY_CACHE_TTL_MS = 60 * 60_000;
const CATALOG_SHARED_MAX_ITEMS = 3000;
const MAX_UPSTREAM_CONCURRENCY_PER_SESSION = 18;
const HIGH_PRIORITY_PATHS = new Set([
  "users/me",
  "data_analysis/overview",
  "items/categories/pe",
  "items/categories/pc",
  "goods/pe/summary",
  "mailbox/unread/count",
  "new_level",
]);

type SessionQueueState = {
  active: number;
  high: Array<() => void>;
  normal: Array<() => void>;
};
const sessionRequestQueues = new Map<string, SessionQueueState>();

async function withSessionConcurrencySlot<T>(
  token: string,
  path: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = hashCacheToken(token);
  let state = sessionRequestQueues.get(key);
  if (!state) {
    state = { active: 0, high: [], normal: [] };
    sessionRequestQueues.set(key, state);
  }
  if (state.active >= MAX_UPSTREAM_CONCURRENCY_PER_SESSION) {
    const isHigh = HIGH_PRIORITY_PATHS.has(path);
    await new Promise<void>((resolve) => {
      if (isHigh) state!.high.push(resolve);
      else state!.normal.push(resolve);
    });
  }
  state.active += 1;
  try {
    return await fn();
  } finally {
    state.active -= 1;
    const next = state.high.shift() ?? state.normal.shift();
    if (next) {
      next();
    } else if (state.active === 0 && state.high.length === 0 && state.normal.length === 0) {
      sessionRequestQueues.delete(key);
    }
  }
}
const CACHEABLE_CATALOG_PATHS = new Set([
  "items/categories/pe",
  "items/categories/pc",
  "goods/pe/summary",
]);
const RETRY_EMPTY_CATALOG_PATHS = new Set([
  "items/categories/pe",
  "goods/pe/summary",
]);
const TRAILING_SLASH_UPSTREAM_PATHS: Record<string, string> = {
  "items/categories/pe": "items/categories/pe/",
  "items/categories/pc": "items/categories/pc/",
  "data_analysis/overview": "data_analysis/overview/",
  new_level: "new_level/",
  incomes: "incomes/",
};
const catalogPageCache = new Map<string, { expiresAt: number; result: ApiResult }>();
const catalogStaleCache = new Map<string, { expiresAt: number; result: ApiResult }>();
const catalogNegativeCache = new Map<string, { expiresAt: number; result: ApiResult }>();
const catalogPageInFlight = new Map<string, Promise<ApiResult>>();

export function invalidateCatalogCache(token: string, path = "items/categories/pe", clearStale = false) {
  const cacheKey = `${hashCacheToken(token)}|${path}`;
  catalogPageCache.delete(cacheKey);
  catalogNegativeCache.delete(cacheKey);
  if (clearStale) {
    catalogStaleCache.delete(cacheKey);
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientFailure(result: ApiResult) {
  if (result.ok) return false;
  if (result.status === 401 || result.error === "no_login") return false;
  if (result.status === 400 || result.status === 403 || result.status === 404) return false;
  if (result.status === 0 && result.error?.includes("超时")) return false;
  if (result.status === 200) {
    return result.error === "网易接口返回非 JSON 内容";
  }
  return result.status === 0 || result.status === 429 || result.status >= 500;
}

function hashCacheToken(input: string) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + index), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

const PAGED_TIME_KEYS = [
  "publish_time",
  "publishTime",
  "create_time",
  "createTime",
  "commit_time",
  "commitTime",
  "comment_time",
  "commentTime",
  "update_time",
  "updateTime",
  "reply_time",
  "replyTime",
  "created_at",
  "createdAt",
  "time",
  "date",
  "ctime",
];

function parseItemTimestampMs(item: Record<string, unknown>, referenceDate = ""): number | null {
  for (const key of PAGED_TIME_KEYS) {
    const raw = item[key];
    if (raw === undefined || raw === null || raw === "") continue;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      return raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : null;
    }
    if (typeof raw === "string") {
      const trimmed = raw.trim().replace(/\s+/g, " ");
      if (!trimmed) continue;
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 1e9) {
        return numeric > 1e12 ? numeric : numeric * 1000;
      }
      const match = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
      if (match) {
        const y = Number(match[1]);
        const m = Number(match[2]);
        const d = Number(match[3]);
        const hh = Number(match[4] ?? 0);
        const mm = Number(match[5] ?? 0);
        const ss = Number(match[6] ?? 0);
        return Date.UTC(y, m - 1, d, hh - 8, mm, ss);
      }
      const shortMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
      if (shortMatch) {
        const y = Number(referenceDate.slice(0, 4)) || new Date().getUTCFullYear();
        const m = Number(shortMatch[1]);
        const d = Number(shortMatch[2]);
        const hh = Number(shortMatch[3] ?? 0);
        const mm = Number(shortMatch[4] ?? 0);
        const ss = Number(shortMatch[5] ?? 0);
        return Date.UTC(y, m - 1, d, hh - 8, mm, ss);
      }
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return null;
}

function pageReachedBeforeCutoff(
  pageItems: Record<string, unknown>[],
  cutoffMs: number,
  referenceDate = "",
): boolean {
  for (const item of pageItems) {
    const ms = parseItemTimestampMs(item, referenceDate);
    if (ms !== null && ms < cutoffMs) return true;
  }
  return false;
}

export type PagedRequestOptions = {
  stopBeforeDate?: string;
  maxPages?: number;
  timeoutMs?: number;
  noRetry?: boolean;
  forceClose?: boolean;
};

export async function mcDevGetPaged(
  token: string,
  path: string,
  query: Record<string, string | number | boolean | null | undefined> = {},
  maxItems = 2000,
  options?: PagedRequestOptions,
): Promise<ApiResult> {
  const isCacheableCatalog =
    CACHEABLE_CATALOG_PATHS.has(path) &&
    Object.values(query).every((value) => value === undefined || value === null || value === "");

  if (isCacheableCatalog) {
    // Share one catalog fetch across sync (1200), realtime-income (3000), and period-profit (3000)
    // so concurrent page-load requests do not trigger NetEase per-session rate limits.
    const effectiveMaxItems = Math.max(maxItems, CATALOG_SHARED_MAX_ITEMS);
    const cacheKey = `${hashCacheToken(token)}|${path}`;
    const now = Date.now();
    const cached = catalogPageCache.get(cacheKey);
    if (cached && cached.expiresAt > now && getItems(cached.result).length > 0) {
      return cached.result;
    }
    const negCached = catalogNegativeCache.get(cacheKey);
    if (negCached && negCached.expiresAt > now) {
      return negCached.result;
    }
    const existing = catalogPageInFlight.get(cacheKey);
    if (existing) return existing;

    const pending = fetchCatalogWithRetry(token, path, query, effectiveMaxItems)
      .then((result) => {
        if (result.ok && getItems(result).length > 0) {
          catalogPageCache.set(cacheKey, { expiresAt: Date.now() + CATALOG_CACHE_TTL_MS, result });
          catalogStaleCache.set(cacheKey, { expiresAt: Date.now() + CATALOG_STALE_TTL_MS, result });
        } else if (
          path === "items/categories/pc" &&
          !result.ok &&
          result.status === 200 &&
          /category error/i.test(result.error || "")
        ) {
          // PE-only accounts permanently receive `category error` for PC catalog; cache to stop spamming NetEase.
          catalogNegativeCache.set(cacheKey, {
            expiresAt: Date.now() + NEGATIVE_CATEGORY_CACHE_TTL_MS,
            result,
          });
        } else if (result.status !== 401 && result.error !== "no_login") {
          const stale = catalogStaleCache.get(cacheKey);
          if (stale && stale.expiresAt > Date.now() && getItems(stale.result).length > 0) {
            return stale.result;
          }
        }
        return result;
      })
      .finally(() => {
        if (catalogPageInFlight.get(cacheKey) === pending) {
          catalogPageInFlight.delete(cacheKey);
        }
      });
    catalogPageInFlight.set(cacheKey, pending);
    return pending;
  }

  return fetchPagedUncached(token, path, query, maxItems, options);
}

function getPagedItemDedupeKey(item: Record<string, unknown>, fallbackPrefix: string) {
  const key = readString(item, [
    "_id",
    "id",
    "comment_id",
    "commentId",
    "feedback_id",
    "feedbackId",
    "order_id",
    "orderId",
    "app_orderid",
    "appOrderId",
    "item_id",
    "itemId",
    "iid",
  ]);
  return key || `${fallbackPrefix}:${JSON.stringify(item)}`;
}

async function fetchCatalogSinglePageWithRetry(
  token: string,
  path: string,
  query: Record<string, string | number | boolean | null | undefined>,
  start: number,
  span: number,
  retryEmpty: boolean,
): Promise<ApiResult> {
  const maxAttempts = retryEmpty ? CATALOG_ATTEMPT_TIMEOUTS_MS.length : 2;
  let result: ApiResult = { ok: false, endpoint: path, status: 0, error: "分页请求未执行" };
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const timeoutMs = CATALOG_ATTEMPT_TIMEOUTS_MS[Math.min(attempt, CATALOG_ATTEMPT_TIMEOUTS_MS.length - 1)];
    const forceClose = attempt > 0;
    result = await mcDevGet(
      token,
      path,
      { ...query, start, span },
      { timeoutMs, noRetry: true, forceClose },
    );
    const timedOut = !result.ok && result.status === 0 && Boolean(result.error?.includes("超时"));
    const emptyRetryable = retryEmpty && result.ok && getItems(result).length === 0;
    if (!isTransientFailure(result) && !timedOut && !emptyRetryable) break;
    if (attempt + 1 < maxAttempts) {
      await sleep(280 * (attempt + 1));
    }
  }
  return result;
}

async function fetchCatalogWithRetry(
  token: string,
  path: string,
  query: Record<string, string | number | boolean | null | undefined>,
  maxItems: number,
): Promise<ApiResult> {
  // Fetch large developer catalogs in small 25-item chunks in parallel instead of a single
  // heavyweight span=100 request that frequently stalls/times out on NetEase or TUN proxies.
  const useSmallChunks = path === "items/categories/pe" || path === "items/categories/pc";
  const span = useSmallChunks ? CATALOG_PAGE_SPAN : 100;
  const retryEmptyFirstPage = RETRY_EMPTY_CATALOG_PATHS.has(path);

  const firstResult = await fetchCatalogSinglePageWithRetry(
    token,
    path,
    query,
    0,
    span,
    retryEmptyFirstPage,
  );
  if (!firstResult.ok) {
    console.warn(
      "[mcdev catalog]",
      JSON.stringify({
        path,
        ok: firstResult.ok,
        status: firstResult.status,
        items: 0,
        error: firstResult.error,
      }),
    );
    return firstResult;
  }

  const firstItems = getItems(firstResult);
  const firstData = asRecord(extractData(firstResult.data));
  const totalCount = readNumber(firstData, ["count"]);
  const expectedCount = totalCount > 0 ? Math.min(totalCount, maxItems) : 0;

  if (firstItems.length === 0 || (expectedCount > 0 && firstItems.length >= expectedCount) || (expectedCount === 0 && firstItems.length < span)) {
    if (retryEmptyFirstPage && firstItems.length === 0) {
      console.warn(
        "[mcdev catalog]",
        JSON.stringify({ path, ok: true, status: firstResult.status, items: 0, error: firstResult.error }),
      );
    }
    return {
      ...firstResult,
      data: {
        data: {
          ...firstData,
          count: totalCount || firstItems.length,
          item: firstItems,
          data: firstItems,
        },
      },
    };
  }

  const step = firstItems.length || span;
  const pageBuckets: Array<Record<string, unknown>[]> = [firstItems];

  if (expectedCount > firstItems.length) {
    const offsets: number[] = [];
    for (let offset = step; offset < expectedCount; offset += step) {
      offsets.push(offset);
    }
    const remainingPages = new Array<ApiResult>(offsets.length);
    let cursor = 0;
    const workerCount = Math.min(4, offsets.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < offsets.length) {
          const idx = cursor;
          cursor += 1;
          remainingPages[idx] = await fetchCatalogSinglePageWithRetry(
            token,
            path,
            query,
            offsets[idx],
            span,
            false,
          );
        }
      }),
    );
    for (const pageResult of remainingPages) {
      if (!pageResult.ok) {
        console.warn(
          "[mcdev catalog]",
          JSON.stringify({
            path,
            ok: false,
            status: pageResult.status,
            items: 0,
            error: pageResult.error,
          }),
        );
        return pageResult;
      }
      pageBuckets.push(getItems(pageResult));
    }
  } else {
    // Endpoint did not report total count; fall back to sequential continuation.
    let offset = step;
    while (offset < maxItems) {
      const pageResult = await fetchCatalogSinglePageWithRetry(token, path, query, offset, span, false);
      if (!pageResult.ok) return pageResult;
      const pageItems = getItems(pageResult);
      if (pageItems.length === 0) break;
      pageBuckets.push(pageItems);
      if (pageItems.length < span) break;
      offset += pageItems.length || span;
    }
  }

  const items: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  pageBuckets.forEach((bucket, bucketIndex) => {
    for (const item of bucket) {
      const dedupeKey = getPagedItemDedupeKey(item, `${bucketIndex * step}`);
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      items.push(item);
    }
  });

  return {
    ...firstResult,
    data: {
      data: {
        ...firstData,
        count: totalCount || items.length,
        item: items,
        data: items,
      },
    },
  };
}

async function fetchPagedUncached(
  token: string,
  path: string,
  query: Record<string, string | number | boolean | null | undefined> = {},
  maxItems = 2000,
  options?: PagedRequestOptions,
): Promise<ApiResult> {
  const span = 100;
  const items: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let firstResult: ApiResult | null = null;
  let totalCount = 0;
  const stopBeforeDate =
    options?.stopBeforeDate && /^\d{4}-\d{2}-\d{2}$/.test(options.stopBeforeDate) ? options.stopBeforeDate : "";
  const stopBeforeMs = stopBeforeDate ? Date.parse(`${stopBeforeDate}T00:00:00+08:00`) - 3_600_000 : null;
  const maxPages = options?.maxPages && options.maxPages > 0 ? options.maxPages : Number.POSITIVE_INFINITY;

  let start = 0;
  let pageCount = 0;
  while (start < maxItems && pageCount < maxPages) {
    pageCount += 1;
    let result = await mcDevGet(
      token,
      path,
      { ...query, start, span },
      { timeoutMs: options?.timeoutMs, noRetry: options?.noRetry, forceClose: options?.forceClose },
    );
    if (!options?.noRetry && isTransientFailure(result)) {
      await sleep(300);
      result = await mcDevGet(
        token,
        path,
        { ...query, start, span },
        { timeoutMs: options?.timeoutMs, noRetry: true, forceClose: true },
      );
    }
    if (!firstResult) firstResult = result;
    if (!result.ok) return result;

    const pageItems = getItems(result);
    const data = asRecord(extractData(result.data));
    totalCount = readNumber(data, ["count"]) || totalCount;
    for (const item of pageItems) {
      const key = readString(item, [
        "_id",
        "id",
        "comment_id",
        "commentId",
        "feedback_id",
        "feedbackId",
        "order_id",
        "orderId",
        "app_orderid",
        "appOrderId",
        "item_id",
        "itemId",
        "iid",
      ]);
      const dedupeKey = key || `${start}:${JSON.stringify(item)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      items.push(item);
    }

    const expectedCount = totalCount > 0 ? Math.min(totalCount, maxItems) : 0;
    if (expectedCount > 0 && items.length >= expectedCount) break;
    if (pageItems.length === 0) break;
    if (pageItems.length < span && expectedCount === 0) break;
    if (stopBeforeMs !== null && pageReachedBeforeCutoff(pageItems, stopBeforeMs, stopBeforeDate)) break;
    start += pageItems.length || span;
  }

  if (!firstResult) {
    return {
      ok: false,
      endpoint: path,
      status: 0,
      error: "分页请求未执行",
    };
  }

  const firstData = asRecord(extractData(firstResult.data));
  return {
    ...firstResult,
    data: {
      data: {
        ...firstData,
        count: totalCount || items.length,
        item: items,
        data: items,
      },
    },
  };
}

export async function mcDevPut(
  token: string,
  path: string,
  body: unknown,
  query: Record<string, string | number | boolean | null | undefined> = {},
): Promise<ApiResult> {
  return mcDevRequest(token, "PUT", path, query, body);
}

export async function mcDevPost(
  token: string,
  path: string,
  body: unknown,
  query: Record<string, string | number | boolean | null | undefined> = {},
): Promise<ApiResult> {
  return mcDevRequest(token, "POST", path, query, body);
}

export async function mcDevDelete(
  token: string,
  path: string,
  query: Record<string, string | number | boolean | null | undefined> = {},
): Promise<ApiResult> {
  return mcDevRequest(token, "DELETE", path, query);
}

async function mcDevRequest(
  token: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  query: Record<string, string | number | boolean | null | undefined> = {},
  body?: unknown,
  timeoutMs = 25_000,
  forceClose = false,
): Promise<ApiResult> {
  return withSessionConcurrencySlot(token, path, async () => {
    const upstreamPath = TRAILING_SLASH_UPSTREAM_PATHS[path] ?? path;
    const url = new URL(upstreamPath, NETEASE_MC_DEV_LINK);
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === "") continue;
      url.searchParams.set(key, String(value));
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const headers: Record<string, string> = mcDevHeaders(token);
      if (body !== undefined) headers["Content-Type"] = "application/json;charset=utf-8";
      if (forceClose) headers.Connection = "close";

      const response = await fetch(url, {
        cache: "no-store",
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const data = await parseResponseBody(response);
      const status = readResponseStatus(data);
      const message = readResponseMessage(data);
      const isLoginExpired = LOGIN_EXPIRED_STATUS.has(status);
      const isBodyOk = status ? OK_STATUS.has(status) : true;
      const isValidJsonBody =
        data === null || typeof data === "object";
      const ok = response.ok && isBodyOk && isValidJsonBody && !isLoginExpired;

      return {
        ok,
        endpoint: `${url.pathname}${url.search}`,
        status: response.status,
        data,
        error: ok
          ? undefined
          : message || status || (!isValidJsonBody ? "网易接口返回非 JSON 内容" : "") || response.statusText || "请求失败",
      };
    } catch (error) {
      const cause =
        error instanceof Error && "cause" in error && error.cause && typeof error.cause === "object"
          ? (error.cause as { code?: unknown; message?: unknown })
          : null;
      const causeCode = typeof cause?.code === "string" ? cause.code : "";
      let message = "网络请求失败";
      if (error instanceof Error && error.name === "AbortError") {
        message = "网易接口响应超时，请稍后重试";
      } else if (error instanceof Error && /fetch failed/i.test(error.message)) {
        message = causeCode
          ? `网易接口连接中断（${causeCode}），请重试`
          : "网易接口连接中断，请重试";
      } else if (error instanceof Error && error.message) {
        message = error.message;
      }
      return {
        ok: false,
        endpoint: path,
        status: 0,
        error: message,
      };
    } finally {
      clearTimeout(timeout);
    }
  });
}

export function extractData(value: unknown): unknown {
  const record = asRecord(value);
  return "data" in record ? record.data : value;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function readNumber(record: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
      const parsed = Number(value.replace(/,/g, ""));
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

export function readString(record: Record<string, unknown>, keys: string[], fallback = "") {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return fallback;
}

export function getItems(result: ApiResult) {
  const data = asRecord(extractData(result.data));
  for (const key of ["item", "items", "data", "list", "comments", "feedback", "feedbacks"]) {
    const items = data[key];
    if (Array.isArray(items)) return items.map(asRecord);
  }
  return [];
}

export function getSettlementPeriod(now = new Date()): SettlementPeriod {
  const period = getActiveSettlementPeriod(now);

  return {
    start: period.start,
    end: period.end,
    formula: "钻石数 × 0.01 × 0.34",
    rate: DIAMOND_TO_CASH_RATE,
  };
}

export function getActiveSettlementPeriod(now = new Date()) {
  const today = getShanghaiYmd(now);
  const { year, month } = parseYmd(today);
  const currentMonthPeriod = getSettlementPeriodForEndMonth(year, month);

  if (today <= currentMonthPeriod.end) {
    return currentMonthPeriod;
  }

  return getSettlementPeriodForEndMonth(year, month + 1);
}

export function getPreviousSettlementPeriod(period: { start: string }) {
  const previousEnd = addYmdDays(period.start, -1);
  const { year, month } = parseYmd(previousEnd);
  return getSettlementPeriodForEndMonth(year, month);
}

function mcDevHeaders(token: string) {
  const cookieHeader = token.includes("=") ? token : `${NETEASE_USER_COOKIE}=${token}`;
  return {
    Accept: "application/json, text/plain, */*",
    "Content-Type": "application/json",
    Cookie: cookieHeader,
    Origin: NETEASE_WEB_ORIGIN,
    Referer: `${NETEASE_WEB_ORIGIN}/`,
    application: "MinecraftNET",
    "User-Agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
  };
}

function parseCookieHeader(header: string | null) {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;

  for (const pair of header.split(";")) {
    const index = pair.indexOf("=");
    if (index === -1) continue;
    const key = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (key) cookies[key] = value;
  }

  return cookies;
}

async function parseResponseBody(response: Response) {
  const text = await response.text();
  if (!text) return null;

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function readResponseStatus(data: unknown) {
  const record = asRecord(data);
  const status = record.status ?? record.code ?? record.ret;
  return status === undefined || status === null ? "" : String(status);
}

function readResponseMessage(data: unknown) {
  const record = asRecord(data);
  const message = record.msg ?? record.message ?? record.error;
  return typeof message === "string" ? message : "";
}

function getShanghaiDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);

  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
  };
}

function getShanghaiYmd(date: Date) {
  const { year, month, day } = getShanghaiDateParts(date);
  return formatYmd(year, month, day);
}

function getSettlementPeriodForEndMonth(year: number, month: number) {
  const end = getSettlementPeriodEnd(year, month);
  const { year: endYear, month: endMonth } = parseYmd(end);
  const previousEnd = getSettlementPeriodEnd(endYear, endMonth - 1);
  const previousEndDay = parseYmd(previousEnd).day;
  const endDay = parseYmd(end).day;

  return {
    start: addYmdDays(previousEnd, previousEndDay === endDay ? 0 : 1),
    end,
  };
}

function getSettlementPeriodEnd(year: number, month: number) {
  const date = new Date(Date.UTC(year, month, 0));
  date.setUTCDate(date.getUTCDate() - SETTLEMENT_OMITTED_TRAILING_DAYS);
  return formatDate(date);
}

function addYmdDays(value: string, days: number) {
  const { year, month, day } = parseYmd(value);
  return formatDate(new Date(Date.UTC(year, month - 1, day + days)));
}

function parseYmd(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return { year, month, day };
}

function formatYmd(year: number, month: number, day: number) {
  return formatDate(new Date(Date.UTC(year, month - 1, day)));
}

function formatDate(date: Date) {
  return date.toISOString().slice(0, 10);
}
