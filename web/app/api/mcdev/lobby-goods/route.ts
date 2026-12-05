import {
  type ApiResult,
  asRecord,
  extractData,
  getItems,
  getSessionToken,
  invalidateCatalogCache,
  json,
  mcDevDelete,
  mcDevGet,
  mcDevGetPaged,
  mcDevPost,
  mcDevPut,
  readNumber,
  readString,
  unauthorized,
} from "../_lib";
import {
  buildLobbyGoodPayload,
  formatLobbyChargeType,
  LOBBY_DEFAULT_CHARGE_TYPES,
  LOBBY_DEFAULT_PRICE_TYPES,
  normalizeLobbyGoodStatus,
  sortLobbySummaryByDateDesc,
  type LobbyGoodFormInput,
  type LobbyGoodGroup,
  type LobbyGoodImageRef,
  type LobbyGoodItem,
  type LobbyGoodPriceType,
  type LobbyGoodPriceTypeOption,
  type LobbyGoodsConsts,
  type LobbyGoodsSummaryItem,
  type LobbyGoodsWorkspaceData,
} from "../../../../lib/mcdev-lobby-goods";
import { normalizeWorkStatus, parseShanghaiTimestampMs } from "../../../../lib/mcdev-release-types";

export const dynamic = "force-dynamic";

const CONSTS_CACHE_TTL_MS = 30 * 60 * 1000;
let lobbyConstsCache: { expiresAt: number; data: LobbyGoodsConsts } | null = null;

function isValidId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

function parseImageRef(val: unknown): LobbyGoodImageRef | null {
  if (!val) return null;
  if (typeof val === "string") {
    const trimmed = val.trim();
    return trimmed ? { url: trimmed, title: "" } : null;
  }
  const rec = asRecord(val);
  const url = readString(rec, ["url", "cdn_url"]);
  const title = readString(rec, ["title", "name"]);
  if (!url) return null;
  return { url, title };
}

function parsePurchaseScene(val: unknown): number[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function parsePriceType(val: string): LobbyGoodPriceType {
  if (val === "diamond" || val === "free" || val === "nosale" || val === "point" || val === "gift") {
    return val;
  }
  return "diamond";
}

function parseGoodItem(entry: unknown): LobbyGoodItem {
  const rec = asRecord(entry);
  const rawPriceType = readString(rec, ["price_type"], "diamond");
  const purchaseLimitRaw = rec.purchase_limit;
  const purchaseLimit =
    purchaseLimitRaw === undefined || purchaseLimitRaw === null || purchaseLimitRaw === ""
      ? -1
      : Number(purchaseLimitRaw);
  const groupRec = asRecord(rec.group);
  const groupId =
    readString(rec, ["group_id", "groupId"]) || readString(groupRec, ["group_id", "id"]);

  const rawStatus = readString(rec, ["status", "goods_status", "audit_status", "state"], "");

  return {
    goodsId: readString(rec, ["goods_id", "gid", "id"]),
    name: readString(rec, ["name"], "未命名商品"),
    brief: readString(rec, ["brief"]),
    price: readNumber(rec, ["price"]),
    priceType: parsePriceType(rawPriceType),
    status: rawStatus ? normalizeLobbyGoodStatus(rawStatus) : "",
    groupId,
    order: readNumber(rec, ["order"]),
    purchaseLimit: Number.isFinite(purchaseLimit) ? Math.trunc(purchaseLimit) : -1,
    purchaseScene: parsePurchaseScene(rec.purchase_scene),
    chargeType: readString(rec, ["charge_type"]),
    chargeDesc: readString(rec, ["charge_desc"]),
    command: readString(rec, ["command"]),
    info: readString(rec, ["info"]),
    rejectMsg: readString(rec, ["reject_msg"]),
    mallImage: parseImageRef(rec.mall_image),
    slider1: parseImageRef(rec.slider1),
    slider2: parseImageRef(rec.slider2),
    slider3: parseImageRef(rec.slider3),
  };
}

function mergeGoodDetails(
  base: LobbyGoodItem,
  extra: Partial<LobbyGoodItem>,
  inShowWindow = false,
): LobbyGoodItem {
  const baseStatus = base.status && base.status !== "unknown" ? base.status : "";
  const extraStatus = extra.status && extra.status !== "unknown" ? extra.status : "";
  const resolvedStatus = normalizeLobbyGoodStatus(
    baseStatus || extraStatus,
    inShowWindow,
  );
  return {
    ...base,
    status: resolvedStatus,
    groupId: extra.groupId || base.groupId,
    order: extra.order && extra.order > 0 ? extra.order : base.order,
    brief: extra.brief || base.brief,
    command: extra.command || base.command,
    info: extra.info || base.info,
    chargeType: extra.chargeType || base.chargeType,
    chargeDesc: extra.chargeDesc || base.chargeDesc,
    purchaseLimit:
      extra.purchaseLimit !== undefined ? extra.purchaseLimit : base.purchaseLimit,
    purchaseScene:
      extra.purchaseScene && extra.purchaseScene.length > 0
        ? extra.purchaseScene
        : base.purchaseScene,
    mallImage: base.mallImage || extra.mallImage || null,
    slider1: base.slider1 || extra.slider1 || null,
    slider2: base.slider2 || extra.slider2 || null,
    slider3: base.slider3 || extra.slider3 || null,
  };
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(workers);
  return results;
}

function parseGroupItem(entry: unknown): LobbyGoodGroup | null {
  const rec = asRecord(entry);
  const groupId = readString(rec, ["group_id", "id"]);
  const name = readString(rec, ["name"]);
  if (!groupId) return null;
  return {
    groupId,
    name: name || groupId,
    deletable: rec.deletable === undefined ? true : Boolean(rec.deletable),
  };
}

function extractLatestTimestampMs(rec: Record<string, unknown>): number {
  const candidates = [
    rec.update_time,
    rec.modify_time,
    rec.online_time,
    rec.apply_review_time,
    rec.review_time,
    rec.submit_time,
    rec.create_time,
  ];
  let best = 0;
  for (const raw of candidates) {
    const ms = parseShanghaiTimestampMs(raw);
    if (ms !== null && ms > best) best = ms;
  }
  return best;
}

function parseSummaryItem(
  entry: unknown,
  peStatusMap: Map<
    string,
    { rawStatus: string; weakOffline: boolean; priType: number; sortTimestampMs: number }
  >,
): LobbyGoodsSummaryItem | null {
  const rec = asRecord(entry);
  const itemId = readString(rec, ["item_id", "id"]);
  if (!itemId) return null;
  const onlineCount = Math.max(0, Math.trunc(readNumber(rec, ["online_count"])));
  const totalCount = Math.max(onlineCount, Math.trunc(readNumber(rec, ["total_count"])));
  const peInfo = peStatusMap.get(itemId);
  const rawWorkStatus = peInfo?.rawStatus || readString(rec, ["status"]);
  const sortTimestampMs = Math.max(peInfo?.sortTimestampMs ?? 0, extractLatestTimestampMs(rec));
  return {
    itemId,
    itemName: readString(rec, ["item_name", "name"], itemId),
    onlineCount,
    totalCount,
    stockCount: Math.max(0, totalCount - onlineCount),
    isTop: Boolean(rec.is_top),
    workStatus: normalizeWorkStatus(rawWorkStatus),
    rawWorkStatus,
    weakOffline: peInfo ? peInfo.weakOffline : Boolean(rec.weak_offline),
    priType: peInfo ? peInfo.priType : readNumber(rec, ["pri_type"]),
    sortTimestampMs,
  };
}

async function fetchLobbyConsts(token: string, force = false): Promise<LobbyGoodsConsts> {
  const now = Date.now();
  if (!force && lobbyConstsCache && lobbyConstsCache.expiresAt > now) {
    return lobbyConstsCache.data;
  }

  const res = await mcDevGet(token, "items/mc_consts/");
  if (!res.ok) {
    return {
      chargeTypes: LOBBY_DEFAULT_CHARGE_TYPES.map((id) => ({
        id,
        label: formatLobbyChargeType(id),
      })),
      priceTypes: LOBBY_DEFAULT_PRICE_TYPES,
    };
  }

  const data = asRecord(extractData(res.data));
  const chargeTypeMap = asRecord(data.charge_type);
  const rawChargeList = Array.isArray(chargeTypeMap.pc)
    ? chargeTypeMap.pc
    : Array.isArray(chargeTypeMap.pe)
      ? chargeTypeMap.pe
      : LOBBY_DEFAULT_CHARGE_TYPES;
  const chargeTypes = rawChargeList
    .map((v) => String(v || "").trim())
    .filter(Boolean)
    .map((id) => ({ id, label: formatLobbyChargeType(id) }));

  const rawPriceList = Array.isArray(data.price_type) ? data.price_type : [];
  const priceTypes: LobbyGoodPriceTypeOption[] = rawPriceList
    .map((entry) => {
      const rec = asRecord(entry);
      const id = readString(rec, ["id"]);
      if (id !== "diamond" && id !== "free") return null;
      return {
        id,
        title: readString(rec, ["title"], id === "diamond" ? "钻石" : "免费"),
        min: readNumber(rec, ["min"]),
        max: readNumber(rec, ["max"]) || (id === "diamond" ? 99999 : 0),
        step: readNumber(rec, ["step"]) || 10,
      };
    })
    .filter((v): v is NonNullable<typeof v> => Boolean(v));

  if (!priceTypes.some((p) => p.id === "diamond")) {
    priceTypes.unshift({ id: "diamond", title: "钻石", min: 0, max: 99999, step: 10 });
  }
  if (!priceTypes.some((p) => p.id === "free")) {
    priceTypes.push({ id: "free", title: "免费", min: 0, max: 0, step: 10 });
  }
  priceTypes.push({ id: "nosale", title: "非卖品", min: 0, max: 0, step: 10 });

  const resolved: LobbyGoodsConsts = {
    chargeTypes: chargeTypes.length
      ? chargeTypes
      : LOBBY_DEFAULT_CHARGE_TYPES.map((id) => ({ id, label: formatLobbyChargeType(id) })),
    priceTypes,
  };
  lobbyConstsCache = { expiresAt: now + CONSTS_CACHE_TTL_MS, data: resolved };
  return resolved;
}

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "summary";

  if (action === "consts") {
    const force = url.searchParams.get("refresh") === "1";
    const consts = await fetchLobbyConsts(token, force);
    return json({ ok: true, consts });
  }

  if (action === "summary") {
    const refresh = url.searchParams.get("refresh") === "1";
    const fuzzyKey = (url.searchParams.get("fuzzyKey") || "").trim();
    if (refresh) {
      invalidateCatalogCache(token, "goods/pe/summary", false);
      invalidateCatalogCache(token, "items/categories/pe", false);
    }

    const peCatalogPromise = mcDevGetPaged(token, "items/categories/pe", {}, 3000);
    // Never let slow PE catalog status enrichment stall the lobby-goods list itself.
    const peCatalogSoftRace = Promise.race([
      peCatalogPromise,
      new Promise<ApiResult>((resolve) =>
        setTimeout(
          () => resolve({ ok: false, endpoint: "items/categories/pe", status: 0, error: "soft-timeout" }),
          5_000,
        ),
      ),
    ]);
    const [res, peCatalogRes] = await Promise.all([
      fuzzyKey
        ? mcDevGet(token, "goods/pe/summary", { start: 0, span: 200, fuzzy_key: fuzzyKey })
        : mcDevGetPaged(token, "goods/pe/summary", {}, 2000),
      peCatalogSoftRace,
    ]);

    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "获取联大商品作品列表失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }

    const peStatusMap = new Map<
      string,
      { rawStatus: string; weakOffline: boolean; priType: number; sortTimestampMs: number }
    >();
    if (peCatalogRes.ok) {
      for (const peRec of getItems(peCatalogRes)) {
        const id = readString(peRec, ["item_id", "id"]);
        if (!id) continue;
        peStatusMap.set(id, {
          rawStatus: readString(peRec, ["status"]),
          weakOffline: Boolean(peRec.weak_offline),
          priType: readNumber(peRec, ["pri_type"]),
          sortTimestampMs: extractLatestTimestampMs(peRec),
        });
      }
    }

    const items = sortLobbySummaryByDateDesc(
      getItems(res)
        .map((entry) => parseSummaryItem(entry, peStatusMap))
        .filter((v): v is LobbyGoodsSummaryItem => Boolean(v)),
    );

    return json({
      ok: true,
      items,
      total: items.length,
      hasWorkStatus: peCatalogRes.ok && peStatusMap.size > 0,
    });
  }

  if (action === "workspace") {
    const itemId = (url.searchParams.get("itemId") || "").trim();
    if (!itemId || !isValidId(itemId)) {
      return json({ ok: false, error: "缺少有效的作品 ID (itemId)" }, { status: 400 });
    }

    const [groupsRes, stockRes, showRes] = await Promise.all([
      mcDevGet(token, `goods/pe/${itemId}/groups/`),
      mcDevGet(token, `goods/pe/${itemId}/`, { span: 0 }),
      mcDevGet(token, `goods/pe/${itemId}/show-window`, { span: 0 }),
    ]);

    const unauthorizedRes = [groupsRes, stockRes, showRes].find(
      (r) => !r.ok && (r.status === 401 || r.error === "no_login"),
    );
    if (unauthorizedRes) {
      return unauthorized(unauthorizedRes.error || "登录已失效，请重新登录");
    }

    if (!stockRes.ok && !showRes.ok) {
      return json(
        { ok: false, error: stockRes.error || showRes.error || "读取该作品的联大商品配置失败" },
        { status: 502 },
      );
    }

    const groupsData = asRecord(extractData(groupsRes.data));
    const rawGroups = Array.isArray(groupsData.groups) ? groupsData.groups : [];
    const groups = rawGroups
      .map(parseGroupItem)
      .filter((g): g is LobbyGoodGroup => Boolean(g));

    const stockData = asRecord(extractData(stockRes.data));
    const rawStock = Array.isArray(stockData.goods) ? stockData.goods : [];
    const baseStockGoods = rawStock.map(parseGoodItem);

    const showData = asRecord(extractData(showRes.data));
    const rawShow = Array.isArray(showData.goods) ? showData.goods : [];
    const showWindowGoods = rawShow.map((entry) => {
      const parsed = parseGoodItem(entry);
      return {
        ...parsed,
        status: normalizeLobbyGoodStatus(parsed.status, true),
      };
    });
    const appointRaw = showData.good_appoint_online_time;
    const appointOnlineTime =
      typeof appointRaw === "string" && appointRaw.trim() ? appointRaw.trim() : null;

    // NetEase's stock endpoint (`goods/pe/{itemId}/`) omits `group_id`, `brief`, `command`,
    // and `purchase_scene`. First hydrate `groupId` & `order` for free from `show-window`,
    // then fetch detail (`gid/{goodId}`) in parallel for items still missing category/details.
    const showById = new Map(showWindowGoods.map((g) => [g.goodsId, g]));
    let stockGoods = baseStockGoods.map((g) => {
      const showHit = showById.get(g.goodsId);
      return showHit
        ? mergeGoodDetails(g, showHit, true)
        : { ...g, status: normalizeLobbyGoodStatus(g.status, false) };
    });

    const missingGroup = stockGoods.filter((g) => g.goodsId && !g.groupId);
    const missingDetailOnly = stockGoods.filter(
      (g) => g.goodsId && Boolean(g.groupId) && !g.command && !g.brief,
    );
    const detailTargets = [...missingGroup, ...missingDetailOnly].slice(0, 40);

    if (detailTargets.length > 0) {
      const fetchedDetails = await mapLimit(detailTargets, 8, async (target) => {
        const dRes = await mcDevGet(
          token,
          `goods/pe/${itemId}/gid/${target.goodsId}`,
          {},
          { timeoutMs: 10_000, noRetry: true },
        );
        if (!dRes.ok) return null;
        const dData = asRecord(extractData(dRes.data));
        return parseGoodItem({ goods_id: target.goodsId, ...dData });
      });

      const detailById = new Map<string, LobbyGoodItem>();
      for (const item of fetchedDetails) {
        if (item?.goodsId) detailById.set(item.goodsId, item);
      }
      if (detailById.size > 0) {
        stockGoods = stockGoods.map((g) => {
          const hit = detailById.get(g.goodsId);
          return hit ? mergeGoodDetails(g, hit, showById.has(g.goodsId)) : g;
        });
      }
    }

    const sampleStockKeys = rawStock[0] ? Object.keys(asRecord(rawStock[0])) : [];
    const distinctRawStatuses = Array.from(
      new Set(rawStock.map((entry) => String(asRecord(entry).status ?? ""))),
    );
    console.log(
      "[mcdev lobby-goods workspace]",
      JSON.stringify({
        itemId,
        groups: groups.length,
        stock: stockGoods.length,
        show: showWindowGoods.length,
        distinctRawStatuses,
        sampleStockKeys,
      }),
    );

    const workspace: LobbyGoodsWorkspaceData = {
      itemId,
      groups,
      stockGoods,
      showWindowGoods,
      appointOnlineTime,
    };

    return json({ ok: true, workspace });
  }

  if (action === "detail") {
    const itemId = (url.searchParams.get("itemId") || "").trim();
    const goodId = (url.searchParams.get("goodId") || "").trim();
    if (!itemId || !isValidId(itemId) || !goodId || !isValidId(goodId)) {
      return json({ ok: false, error: "缺少有效的作品 ID 或商品 ID" }, { status: 400 });
    }

    const res = await mcDevGet(token, `goods/pe/${itemId}/gid/${goodId}`);
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "获取商品详情失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }

    const data = asRecord(extractData(res.data));
    const good = parseGoodItem({ goods_id: goodId, ...data });
    return json({ ok: true, good });
  }

  return json({ ok: false, error: `不支持的查询动作：${action}` }, { status: 400 });
}

const GOOD_STATUS_ACTIONS = new Set([
  "reviewing",
  "cancel_review",
  "self_test",
  "cancel_self_test",
  "online",
  "offline",
]);

export async function POST(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  let body: Record<string, unknown>;
  try {
    body = asRecord(await request.json());
  } catch {
    return json({ ok: false, error: "请求体不是有效的 JSON" }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const itemId = String(body.itemId || "").trim();
  if (!itemId || !isValidId(itemId)) {
    return json({ ok: false, error: "缺少有效的作品 ID (itemId)" }, { status: 400 });
  }

  // 1. Create / Update good
  if (action === "create_good" || action === "update_good") {
    const goodId = String(body.goodId || "").trim();
    if (action === "update_good" && (!goodId || !isValidId(goodId))) {
      return json({ ok: false, error: "缺少有效的商品 ID (goodId)" }, { status: 400 });
    }

    const form = body.form as LobbyGoodFormInput | undefined;
    if (!form || typeof form !== "object") {
      return json({ ok: false, error: "缺少商品表单数据" }, { status: 400 });
    }

    const payload = buildLobbyGoodPayload(form);
    const res =
      action === "update_good"
        ? await mcDevPut(token, `goods/pe/${itemId}/gid/${goodId}`, payload)
        : await mcDevPost(token, `goods/pe/${itemId}/`, payload);

    if (!res.ok) {
      console.error(
        `[mcdev lobby-goods ${action}]`,
        JSON.stringify({ itemId, goodId: goodId || undefined, status: res.status, error: res.error }),
      );
      return json(
        { ok: false, error: res.error || (action === "create_good" ? "创建商品失败" : "更新商品失败") },
        { status: res.status === 401 ? 401 : 400 },
      );
    }

    invalidateCatalogCache(token, "goods/pe/summary", false);
    const resData = asRecord(extractData(res.data));
    return json({
      ok: true,
      goodsId: readString(resData, ["goods_id", "gid", "id"]) || goodId,
    });
  }

  // 2. Status transitions (reviewing / cancel_review / self_test / cancel_self_test / online / offline)
  if (GOOD_STATUS_ACTIONS.has(action)) {
    const rawIds = Array.isArray(body.goodsIds) ? body.goodsIds : [];
    const goodsIds = rawIds.map((id) => String(id || "").trim()).filter(Boolean);
    if (goodsIds.length === 0) {
      return json({ ok: false, error: "请至少选择一个商品" }, { status: 400 });
    }

    const res = await mcDevPut(token, `goods/pe/${itemId}/${action}`, {
      goods_id_list: goodsIds,
    });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "执行商品状态操作失败" },
        { status: res.status === 401 ? 401 : 400 },
      );
    }

    if (action === "online" || action === "offline") {
      invalidateCatalogCache(token, "goods/pe/summary", false);
    }
    return json({ ok: true });
  }

  // 3. Delete goods
  if (action === "delete_goods") {
    const rawIds = Array.isArray(body.goodsIds) ? body.goodsIds : [];
    const goodsIds = rawIds.map((id) => String(id || "").trim()).filter(Boolean);
    if (goodsIds.length === 0) {
      return json({ ok: false, error: "请至少选择一个待删除的商品" }, { status: 400 });
    }

    const res = await mcDevPost(token, `goods/pe/${itemId}/delete_goods/`, {
      goods_id_list: goodsIds,
    });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "删除商品失败" },
        { status: res.status === 401 ? 401 : 400 },
      );
    }

    invalidateCatalogCache(token, "goods/pe/summary", false);
    return json({ ok: true });
  }

  // 4. Show-window save / submit
  if (action === "show_window_save" || action === "show_window_submit") {
    const rawEdits = Array.isArray(body.edits) ? body.edits : [];
    const edits = rawEdits
      .map((entry) => {
        const rec = asRecord(entry);
        const goods_id = readString(rec, ["goods_id", "goodsId"]);
        const group_id = readString(rec, ["group_id", "groupId"]);
        const order = Math.max(1, Math.trunc(readNumber(rec, ["order"]) || 1));
        if (!goods_id || !group_id) return null;
        return { goods_id, group_id, order };
      })
      .filter((e): e is { goods_id: string; group_id: string; order: number } => Boolean(e));

    if (edits.length === 0) {
      return json({ ok: false, error: "橱窗商品列表为空或存在未分类商品" }, { status: 400 });
    }

    const op = action === "show_window_submit" ? "submit" : "save";
    const res = await mcDevPost(token, `goods/pe/${itemId}/show-window/${op}`, { edits });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || (op === "submit" ? "更新橱窗列表失败" : "保存橱窗配置失败") },
        { status: res.status === 401 ? 401 : 400 },
      );
    }

    invalidateCatalogCache(token, "goods/pe/summary", false);
    return json({ ok: true });
  }

  // 5. Show-window appoint / cancel appoint
  if (action === "show_window_appoint") {
    const rawTime = body.appointOnlineTime;
    const appointTime =
      rawTime === null || rawTime === ""
        ? null
        : typeof rawTime === "string"
          ? rawTime.trim()
          : null;

    const res = await mcDevPost(token, `goods/pe/${itemId}/show-window/appoint_submit`, {
      appoint_online_time: appointTime,
    });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || (appointTime ? "设置定时上架失败" : "取消定时上架失败") },
        { status: res.status === 401 ? 401 : 400 },
      );
    }
    return json({ ok: true, appointOnlineTime: appointTime });
  }

  // 6. Save & sort groups (add / rename / delete / reorder)
  if (action === "save_groups") {
    const rawGroups = Array.isArray(body.groups) ? body.groups : [];
    const nextGroups = rawGroups
      .map((entry) => {
        const rec = asRecord(entry);
        return {
          groupId: readString(rec, ["groupId", "group_id"]),
          name: readString(rec, ["name"]).trim(),
        };
      })
      .filter((g) => Boolean(g.name));

    if (nextGroups.length === 0) {
      return json({ ok: false, error: "至少需要保留一个商品分类" }, { status: 400 });
    }

    const currentRes = await mcDevGet(token, `goods/pe/${itemId}/groups/`);
    if (!currentRes.ok) {
      return json(
        { ok: false, error: currentRes.error || "读取当前商品分类失败" },
        { status: currentRes.status === 401 ? 401 : 502 },
      );
    }

    const currentData = asRecord(extractData(currentRes.data));
    const existingList = (Array.isArray(currentData.groups) ? currentData.groups : [])
      .map(parseGroupItem)
      .filter((g): g is LobbyGoodGroup => Boolean(g));
    const existingById = new Map(existingList.map((g) => [g.groupId, g]));

    const keptIds = new Set<string>();
    const resolvedOrdered: LobbyGoodGroup[] = [];

    for (const item of nextGroups) {
      if (item.groupId && existingById.has(item.groupId)) {
        keptIds.add(item.groupId);
        const existing = existingById.get(item.groupId)!;
        if (existing.name !== item.name) {
          const putRes = await mcDevPut(token, `goods/pe/${itemId}/groups/${item.groupId}`, {
            name: item.name,
          });
          if (!putRes.ok) {
            return json(
              { ok: false, error: putRes.error || `修改分类「${item.name}」失败` },
              { status: 400 },
            );
          }
        }
        resolvedOrdered.push({
          groupId: item.groupId,
          name: item.name,
          deletable: existing.deletable,
        });
      } else {
        const addRes = await mcDevPost(token, `goods/pe/${itemId}/groups/`, {
          name: item.name,
        });
        if (!addRes.ok) {
          return json(
            { ok: false, error: addRes.error || `新增分类「${item.name}」失败` },
            { status: 400 },
          );
        }
        const addData = asRecord(extractData(addRes.data));
        const newId = readString(addData, ["group_id", "id"]);
        if (!newId) {
          return json(
            { ok: false, error: `新增分类「${item.name}」未返回分类 ID` },
            { status: 502 },
          );
        }
        resolvedOrdered.push({ groupId: newId, name: item.name, deletable: true });
      }
    }

    for (const existing of existingList) {
      if (!keptIds.has(existing.groupId)) {
        const delRes = await mcDevDelete(token, `goods/pe/${itemId}/groups/${existing.groupId}`);
        if (!delRes.ok) {
          return json(
            { ok: false, error: delRes.error || `删除分类「${existing.name}」失败` },
            { status: 400 },
          );
        }
      }
    }

    const sortRes = await mcDevPut(token, `goods/pe/${itemId}/groups/`, {
      groups: resolvedOrdered.map((g) => g.groupId),
    });
    if (!sortRes.ok) {
      return json(
        { ok: false, error: sortRes.error || "保存商品分类排序失败" },
        { status: 400 },
      );
    }

    return json({ ok: true, groups: resolvedOrdered });
  }

  return json({ ok: false, error: `不支持的操作：${action}` }, { status: 400 });
}
