import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const compile = (source) => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const libSource = await readFile(new URL("../app/api/mcdev/_lib.ts", import.meta.url), "utf8");
const realtimeSource = await readFile(new URL("../app/api/mcdev/realtime-income/route.ts", import.meta.url), "utf8");
const syncSource = await readFile(new URL("../app/api/mcdev/sync/route.ts", import.meta.url), "utf8");
const pageSource = await readFile(new URL("../app/page.tsx", import.meta.url), "utf8");

const globals = { Request, Response, Headers, URL, Date, setTimeout, clearTimeout, fetch, AbortController };
const libModule = { exports: {} };
vm.runInNewContext(compile(libSource), { ...globals, module: libModule, exports: libModule.exports });
const lib = libModule.exports;

function loadRealtimeRoute() {
  let pagedCalls = 0;
  let detailCalls = 0;
  const calledPaths = [];
  const logged = [];
  const module = { exports: {} };

  const mockLib = {
    ...lib,
    async mcDevGetPaged(token, path) {
      pagedCalls += 1;
      calledPaths.push(path);
      await new Promise((resolve) => setTimeout(resolve, 10));
      const lobby = path === "goods/pe/summary";
      return {
        ok: true,
        status: 200,
        data: {
          data: {
            item: [{
              item_id: lobby ? "lobby-1" : "official-1",
              item_name: lobby ? "Lobby A" : "Official A",
              status: "online",
              price_type: "diamond",
            }],
          },
        },
      };
    },
    async mcDevGet(token, path) {
      detailCalls += 1;
      calledPaths.push(path);
      if (path === "data_analysis/day_detail/") {
        return { ok: true, status: 200, data: { data: [] } };
      }
      return {
        ok: true,
        status: 200,
        data: { data: { total_diamonds: 500, count: 1, orders: [] } },
      };
    },
  };

  vm.runInNewContext(compile(realtimeSource), {
    ...globals,
    module,
    exports: module.exports,
    console: { info: (...args) => logged.push(args.join(" ")) },
    require: (path) => { assert.equal(path, "../_lib"); return mockLib; },
  });

  return {
    GET: module.exports.GET,
    getCounts: () => ({ pagedCalls, detailCalls, calledPaths, logged }),
  };
}

test("concurrent realtime-income requests share one crawl, short TTL caches repeats, and fresh=1 bypasses cache", async () => {
  const { GET, getCounts } = loadRealtimeRoute();
  const makeReq = (extra = "") => new Request(`http://localhost/api/mcdev/realtime-income?platform=pe&day=2026-12-02${extra}`, {
    headers: { cookie: "mcdev_ntes_sess=dedupe-fixture" },
  });

  const [res1, res2] = await Promise.all([GET(makeReq()), GET(makeReq())]);
  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);
  const [body1, body2] = await Promise.all([res1.json(), res2.json()]);
  assert.equal(body1.totalDiamonds, 1000);
  assert.equal(body2.totalDiamonds, 1000);
  assert.equal(getCounts().pagedCalls, 2);
  assert.equal(getCounts().detailCalls, 3);
  assert.equal(getCounts().logged.length, 1);
  assert.doesNotMatch(getCounts().logged[0], /"sample":/);

  // Immediate repeat without fresh=1 hits short server TTL cache.
  const resCached = await GET(makeReq());
  assert.equal(resCached.status, 200);
  assert.equal(getCounts().pagedCalls, 2);

  // Explicit fresh=1 bypasses cache and runs a fresh crawl.
  const resFresh = await GET(makeReq("&fresh=1"));
  assert.equal(resFresh.status, 200);
  assert.equal(getCounts().pagedCalls, 4);
});

test("realtime-income lobbyOnly=1 skips official resources and day_detail", async () => {
  const { GET, getCounts } = loadRealtimeRoute();
  const response = await GET(new Request("http://localhost/api/mcdev/realtime-income?platform=pe&day=2026-12-01&lobbyOnly=1", {
    headers: { cookie: "mcdev_ntes_sess=lobby-only-fixture" },
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.lobbyTotalDiamonds, 500);
  assert.equal(body.resourceTotalDiamonds, 0);
  assert.equal(getCounts().pagedCalls, 1);
  assert.equal(getCounts().detailCalls, 1);
  assert.ok(getCounts().calledPaths.every((p) => p === "goods/pe/summary" || p.includes("lobby_incomes")));
});

test("sync scope=core returns overview without paginating comments or feedback", async () => {
  const calledPaths = [];
  const module = { exports: {} };
  const mockLib = {
    ...lib,
    async mcDevGet(token, path) {
      calledPaths.push(path);
      return { ok: true, status: 200, data: { data: { ok: true } } };
    },
    async mcDevGetPaged(token, path) {
      calledPaths.push(path);
      return { ok: true, status: 200, data: { data: { item: [] } } };
    },
  };
  vm.runInNewContext(compile(syncSource), {
    ...globals,
    module,
    exports: module.exports,
    require: (path) => { assert.equal(path, "../_lib"); return mockLib; },
  });

  const response = await module.exports.GET(new Request("http://localhost/api/mcdev/sync?scope=core", {
    headers: { cookie: "mcdev_ntes_sess=core-scope-fixture" },
  }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.scope, "core");
  assert.ok(calledPaths.includes("data_analysis/overview"));
  assert.ok(!calledPaths.some((p) => p.includes("comment") || p.includes("feedback") || p === "incomes"));
});

test("Home caches only session profile (never stale amounts), deduplicates today sync, and uses lobbyOnly for yesterday", () => {
  assert.match(pageSource, /DASHBOARD_SESSION_CACHE_KEY/);
  assert.match(pageSource, /window\.localStorage\.removeItem\(LEGACY_SNAPSHOT_KEY\)/);
  assert.doesNotMatch(pageSource, /setSyncData\(cached\.syncData\)|setPeriodProfitData\(cached\.periodProfitData\)/);
  assert.match(pageSource, /realtimeInflightRef = useRef\(new Map<string, Promise<RealtimePayload>>\(\)\)/);
  assert.match(pageSource, /function syncInitialData\(selectedDay: string\)/);
  assert.match(pageSource, /syncDashboard\(\{ scope: "core" \}\)/);
  assert.match(pageSource, /fetchRealtimeIncome\(getShanghaiYesterday\(\), \{ lobbyOnly: true \}\)/);
  assert.match(pageSource, /if \(selectedDay !== today\)\s*\{\s*tasks\.push\(syncTodayRealtimeIncome\(true\)\);/);
  assert.doesNotMatch(pageSource, /syncTodayRealtimeIncome\(\),\s*syncRealtimeIncome\(\)/);
});

test("catalog cache shares one key across maxItems and never caches empty or failed official lists", async () => {
  const originalFetch = globalThis.fetch;
  let peCalls = 0;
  const mockLibModule = { exports: {} };
  vm.runInNewContext(compile(libSource), {
    ...globals,
    console: { warn() {}, info() {} },
    fetch: async (url) => {
      const href = String(url);
      if (href.includes("items/categories/pe")) {
        peCalls += 1;
        // First call returns transient empty response; retry succeeds with real item.
        const items = peCalls === 1 ? [] : [{ item_id: "mod-1", item_name: "Test Mod" }];
        return new Response(JSON.stringify({ status: "ok", data: { count: items.length, item: items } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ status: "ok", data: { item: [] } }), { status: 200 });
    },
    module: mockLibModule,
    exports: mockLibModule.exports,
  });

  try {
    const [r1, r2] = await Promise.all([
      mockLibModule.exports.mcDevGetPaged("NTES_SESS=shared-token", "items/categories/pe", {}, 1200),
      mockLibModule.exports.mcDevGetPaged("NTES_SESS=shared-token", "items/categories/pe", {}, 3000),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(mockLibModule.exports.getItems(r1).length, 1);
    assert.equal(mockLibModule.exports.getItems(r2).length, 1);
    // Retried once after transient empty, shared across both 1200 and 3000 callers (not 4 calls).
    assert.equal(peCalls, 2);

    // Subsequent call hits non-empty cache without another upstream fetch.
    const r3 = await mockLibModule.exports.mcDevGetPaged("NTES_SESS=shared-token", "items/categories/pe", {}, 3000);
    assert.equal(mockLibModule.exports.getItems(r3).length, 1);
    assert.equal(peCalls, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("catalog fetch retries on timeout using a fresh socket and never silently falls back to lobby-only", async () => {
  let attempt = 0;
  const seenConnections = [];
  const mockLibModule = { exports: {} };
  vm.runInNewContext(compile(libSource), {
    ...globals,
    console: { warn() {}, info() {} },
    fetch: async (url, init) => {
      if (String(url).includes("items/categories/pe")) {
        attempt += 1;
        seenConnections.push(init?.headers?.Connection ?? "");
        if (attempt === 1) {
          const abortErr = new Error("aborted");
          abortErr.name = "AbortError";
          throw abortErr;
        }
        return new Response(JSON.stringify({ status: "ok", data: { count: 1, item: [{ item_id: "mod-99", item_name: "Recovered Mod" }] } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ status: "ok", data: { item: [] } }), { status: 200 });
    },
    module: mockLibModule,
    exports: mockLibModule.exports,
  });

  const recovered = await mockLibModule.exports.mcDevGetPaged("NTES_SESS=timeout-token", "items/categories/pe", {}, 3000);
  assert.equal(recovered.ok, true);
  assert.equal(attempt, 2);
  assert.equal(seenConnections[0], "");
  assert.equal(seenConnections[1], "close");
  assert.equal(mockLibModule.exports.getItems(recovered).length, 1);

  // When items/categories/pe fails completely while lobby succeeds, realtime-income returns 502 instead of misleading lobby-only 200.
  const rtModule = { exports: {} };
  const rtLib = {
    ...lib,
    async mcDevGetPaged(_token, path) {
      if (path === "goods/pe/summary") {
        return { ok: true, status: 200, data: { data: { item: [{ item_id: "lobby-1", item_name: "Lobby Only" }] } } };
      }
      return { ok: false, status: 0, endpoint: path, error: "网易接口响应超时，请稍后重试" };
    },
    async mcDevGet() {
      return { ok: true, status: 200, data: { data: { total_diamonds: 500, orders: [] } } };
    },
  };
  vm.runInNewContext(compile(realtimeSource), {
    ...globals,
    module: rtModule,
    exports: rtModule.exports,
    console: { info() {} },
    require: (p) => { assert.equal(p, "../_lib"); return rtLib; },
  });
  const failResp = await rtModule.exports.GET(new Request("http://localhost/api/mcdev/realtime-income?platform=pe&day=2026-12-04", {
    headers: { cookie: "mcdev_ntes_sess=pe-fail-fixture" },
  }));
  assert.equal(failResp.status, 502);
  const failBody = await failResp.json();
  assert.equal(failBody.ok, false);

  // Same guard for period-profit: when items/categories/pe fails while lobby succeeds, return 502 instead of lobby-only 200.
  const periodSource = await readFile(new URL("../app/api/mcdev/period-profit/route.ts", import.meta.url), "utf8");
  const periodModule = { exports: {} };
  vm.runInNewContext(compile(periodSource), {
    ...globals,
    module: periodModule,
    exports: periodModule.exports,
    console: { info() {} },
    require: (p) => { assert.equal(p, "../_lib"); return rtLib; },
  });
  const periodFailResp = await periodModule.exports.GET(new Request("http://localhost/api/mcdev/period-profit?platform=pe", {
    headers: { cookie: "mcdev_ntes_sess=pe-fail-fixture" },
  }));
  assert.equal(periodFailResp.status, 502);
});

test("realtime-income includes pri_type=6 lobby works omitted by goods/pe/summary, published drafts, and keeps same-id overlap", async () => {
  const loadRealtime = (overrides) => {
    const mod = { exports: {} };
    vm.runInNewContext(compile(realtimeSource), {
      ...globals,
      module: mod,
      exports: mod.exports,
      console: { info() {} },
      require: (p) => {
        assert.equal(p, "../_lib");
        return { ...lib, ...overrides };
      },
    });
    return mod.exports;
  };
  const { GET } = loadRealtime({
    async mcDevGetPaged(_token, path) {
      if (path === "items/categories/pe") {
        return {
          ok: true,
          status: 200,
          data: {
            data: {
              count: 3,
              item: [
                // pri_type=6 lobby work omitted from goods/pe/summary!
                { item_id: "bedwars-lobby", item_name: "起床战争_无限火力（多地图）", pri_type: 6, status: "online" },
                // Published work currently having a pending draft update (status=init but online_time set)
                { item_id: "draft-live", item_name: "已上架更新中作品", pri_type: 1, status: "init", online_time: "2026-10-01 12:00:00" },
                // Overlap item present in both categories/pe and goods/pe/summary returning identical order list
                { item_id: "overlap-lobby", item_name: "重叠联大作品", pri_type: 6, status: "online" },
              ],
            },
          },
        };
      }
      if (path === "goods/pe/summary") {
        return {
          ok: true,
          status: 200,
          data: {
            data: {
              count: 1,
              item: [{ item_id: "overlap-lobby", item_name: "重叠联大作品", pri_type: 6 }],
            },
          },
        };
      }
      return { ok: true, status: 200, data: { data: { item: [] } } };
    },
    async mcDevGet(_token, path) {
      if (path === "items/categories/pe/bedwars-lobby/lobby_incomes/") {
        return {
          ok: true,
          status: 200,
          data: {
            data: {
              total_diamonds: 2300,
              orders: [
                { order_id: "o1", diamond: 500, create_time: 1796440001 },
                { order_id: "o2", diamond: 400, create_time: 1796440002 },
                { order_id: "o3", diamond: 400, create_time: 1796440003 },
                { order_id: "o4", diamond: 400, create_time: 1796440004 },
                { order_id: "o5", diamond: 300, create_time: 1796440005 },
                { order_id: "o6", diamond: 300, create_time: 1796440006 },
              ],
            },
          },
        };
      }
      if (path === "items/categories/pe/draft-live/incomes/") {
        return { ok: true, status: 200, data: { data: { total_diamonds: 600, orders: [{ order_id: "d1", diamond: 600, create_time: 1796440010 }] } } };
      }
      if (path === "items/categories/pe/overlap-lobby/incomes/" || path === "items/categories/pe/overlap-lobby/lobby_incomes/") {
        return {
          ok: true,
          status: 200,
          data: {
            data: {
              total_diamonds: 900,
              orders: [
                { order_id: "x1", diamond: 500, create_time: 1796440020 },
                { order_id: "x2", diamond: 400, create_time: 1796440021 },
              ],
            },
          },
        };
      }
      return { ok: true, status: 200, data: { data: { total_diamonds: 0, orders: [] } } };
    },
  });

  const resp = await GET(new Request("http://localhost/api/mcdev/realtime-income?platform=pe&day=2026-12-05&fresh=1", {
    headers: { cookie: "mcdev_ntes_sess=bedwars-fix-fixture" },
  }));
  assert.equal(resp.status, 200);
  const body = await resp.json();
  const byId = new Map(body.items.map((item) => [item.itemId, item]));
  assert.equal(byId.get("bedwars-lobby")?.diamonds, 2300);
  assert.equal(byId.get("bedwars-lobby")?.orders, 6);
  assert.equal(byId.get("draft-live")?.diamonds, 600);
  assert.equal(byId.get("overlap-lobby")?.diamonds, 900);
  assert.equal(body.totalDiamonds, 3800);
});

test("refresh preserves syncData comments and auto-reloads CommunityPanel without clicking blue reload", async () => {
  const communitySource = await readFile(new URL("../app/components/community-panel.tsx", import.meta.url), "utf8");
  const dashboardSource = await readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8");
  const syncFnStart = pageSource.indexOf("async function syncDashboard(");
  const syncFnEnd = pageSource.indexOf("async function fetchRealtimeIncome(");
  assert.ok(syncFnStart > 0 && syncFnEnd > syncFnStart);
  const syncFnBody = pageSource.slice(syncFnStart, syncFnEnd);
  assert.equal(syncFnBody.includes("setSyncData(null)"), false, "core refresh must not wipe loaded comments/feedback");
  assert.match(communitySource, /refreshNonce\s*=\s*0/);
  assert.match(communitySource, /if \(!active \|\| hasLoadedCommunity\)\s*\{\s*autoLoadedRef\.current = false;/);
  assert.match(dashboardSource, /setCommunityRefreshNonce\(\(n\) => n \+ 1\)/);
  assert.match(dashboardSource, /refreshNonce=\{communityRefreshNonce\}/);
});
