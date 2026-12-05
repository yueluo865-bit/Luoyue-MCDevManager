import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const compile = (source) => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const libSource = await readFile(new URL("../app/api/mcdev/_lib.ts", import.meta.url), "utf8");
const routeSource = await readFile(new URL("../app/api/mcdev/period-profit/route.ts", import.meta.url), "utf8");
const fixedNow = "2026-09-18T04:00:00Z";
const plain = (value) => JSON.parse(JSON.stringify(value));
const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9);

function loadRoute({ now = fixedNow, fail = false } = {}) {
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
  }
  const globals = { Date: FixedDate, Request, Response, Headers, URL, setTimeout, clearTimeout, fetch };
  const libModule = { exports: {} };
  vm.runInNewContext(compile(libSource), { ...globals, module: libModule, exports: libModule.exports });
  const calls = [];
  const success = (data) => ({ ok: true, status: 200, data: { data } });
  const lib = {
    ...libModule.exports,
    async mcDevGetPaged(token, path) {
      calls.push({ path });
      return success({ item: [{ item_id: path === "goods/pe/summary" ? "lobby" : "official", item_name: "历史测试资源" }] });
    },
    async mcDevGet(token, path, query) {
      calls.push({ path, query });
      if (fail) return { ok: false, status: 503, error: "接口暂不可用" };
      return path === "data_analysis/day_detail/"
        ? success([{ iid: "official", diamond: 20000 }])
        : success({ total_diamonds: path.includes("/lobby/") ? 10000 : 0 });
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(compile(routeSource) + "\nexports.historyPeriods = getHistoricalProfitPeriods;", {
    ...globals, module, exports: module.exports, console: { info() {} },
    require: (path) => { assert.equal(path, "../_lib"); return lib; },
  });
  const request = (query, authenticated = true) => module.exports.GET(new Request(`http://localhost/api/mcdev/period-profit${query}`, {
    headers: authenticated ? { cookie: "mcdev_ntes_sess=test-fixture-only" } : {},
  }));
  return { request, calls, historyPeriods: module.exports.historyPeriods };
}

test("history lists 120 completed cycles using existing settlement boundaries without querying earnings", async () => {
  const { request, calls } = loadRoute();
  const response = await request("?history=list");
  const { periods } = await response.json();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(periods.length, 120);
  assert.equal(new Set(periods.map((period) => period.key)).size, 120);
  assert.equal(periods[0].start, "2026-07-22");
  assert.equal(periods[0].end, "2026-08-22");
  assert.equal(periods.at(-1).start, "2016-08-23");
  assert.equal(periods.at(-1).end, "2016-09-21");
  for (const [index, period] of periods.entries()) {
    assert.equal(period.status, "historical");
    assert.equal(period.queryEnd, period.end);
    assert.equal(period.dateRange.startYmd, period.start.replaceAll("-", ""));
    assert.equal(period.dateRange.endYmd, period.end.replaceAll("-", ""));
    const end = new Date(`${period.end}T00:00:00Z`);
    assert.equal(end.getUTCDate(), new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate() - 9);
    if (index) {
      const nextEnd = new Date(`${periods[index - 1].end}T00:00:00Z`);
      const offset = end.getUTCDate() === nextEnd.getUTCDate() ? 0 : 86400000;
      assert.equal(new Date(end.getTime() + offset).toISOString().slice(0, 10), periods[index - 1].start);
    }
  }
  assert.deepEqual(calls, []);
});

test("history handles leap February and the Shanghai cutoff boundary", () => {
  const before = loadRoute({ now: "2024-02-20T15:59:59Z" }).historyPeriods();
  const after = loadRoute({ now: "2024-02-20T16:00:00Z" }).historyPeriods();
  assert.equal(before[0].end, "2024-01-22");
  assert.deepEqual(plain({ start: after[0].start, end: after[0].end }), { start: "2024-01-23", end: "2024-02-20" });
});

test("history requires a session and rejects invalid or out-of-range cycles before upstream requests", async () => {
  const { request, calls } = loadRoute();
  assert.equal((await request("?history=list", false)).status, 401);
  for (const key of ["", "bad", "2010-08-23_2010-09-21", "2026-08-23_2026-09-21", "2024-02-21_2024-03-21"]) {
    assert.equal((await request(`?period=${encodeURIComponent(key)}`)).status, 400, key);
  }
  assert.deepEqual(calls, []);
});

test("a historical request only calculates the chosen full period, including lobby earnings", async () => {
  const { request, calls } = loadRoute();
  const response = await request("?period=2024-01-23_2024-02-20");
  const { period } = await response.json();
  assert.equal(response.status, 200);
  assert.equal(period.key, "2024-01-23_2024-02-20");
  assert.equal(period.label, "历史周期");
  assert.equal(period.partial, false);
  assert.equal(period.totals.flowDiamonds, 30000);
  approx(period.modules.find((item) => item.source === "lobby").netIncome, 33);
  assert.equal(period.modules.find((item) => item.source === "resource").netIncome, 105);
  approx(period.totals.netIncome, 138);
  const dayQueries = calls.filter((call) => call.path === "data_analysis/day_detail/");
  assert.equal(dayQueries.length, 1);
  assert.equal(dayQueries[0].query.start_date, "20240123");
  assert.equal(dayQueries[0].query.end_date, "20240220");
  const lobbyQueries = calls.filter((call) => call.path.includes("lobby_incomes"));
  assert.equal(lobbyQueries.length, 2);
  for (const call of lobbyQueries) {
    assert.equal(call.query.begin_time, "2024-01-23T00:00:00.000+08:00");
    assert.equal(call.query.end_time, "2024-02-20T23:59:59.999+08:00");
  }
});

test("missing historical data is marked partial, not a complete zero-income statement", async () => {
  const { request } = loadRoute({ fail: true });
  const { period } = await (await request("?period=2024-01-23_2024-02-20")).json();
  assert.equal(period.partial, true);
  assert.ok(period.failedResourceCount > 0);
});

test("default period requests retain current-month and current-period calculations", async () => {
  const { request, calls } = loadRoute();
  const payload = await (await request("")).json();
  assert.equal(payload.ok, true);
  assert.equal(payload.periods[0].status, "current");
  assert.equal(payload.periods[0].start, "2026-08-23");
  assert.equal(payload.periods[0].queryEnd, "2026-09-18");
  assert.equal(payload.currentMonthLobbyDiamonds, 10000);
  assert.equal(payload.lastMonthLobbyDiamonds, 10000);
  approx(payload.currentMonthLobbyIncome, 33);
  approx(payload.lastMonthLobbyIncome, 33);
  for (const period of payload.periods) {
    approx(period.modules.find((item) => item.source === "lobby").netIncome, 33);
    assert.equal(period.modules.find((item) => item.source === "resource").netIncome, 105);
    approx(period.totals.netIncome, 138);
  }
  assert.equal(calls.filter((call) => call.path.includes("lobby_incomes")).length, 6);
});

test("history controls discard stale responses when switching or closing", async () => {
  const source = await readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8");
  const ast = ts.createSourceFile("dashboard.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const handlers = [];
  const names = ["startHistoryRequest", "loadHistoricalPeriod", "openPeriodHistory", "closePeriodHistory", "selectHistoricalPeriod"];
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) handlers.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const pending = [];
  const context = vm.createContext({
    AbortController, URLSearchParams, Error,
    isHistoryOpen: false, historyOptions: [], historyKey: "", historyPeriod: null,
    isHistoryLoading: false, historyError: "", historyRequest: { current: null },
    fetch: (url, options) => new Promise((resolve) => pending.push({ url, options, resolve })),
  });
  for (const key of ["isHistoryOpen", "historyOptions", "historyKey", "historyPeriod", "isHistoryLoading", "historyError"]) {
    context[`set${key[0].toUpperCase()}${key.slice(1)}`] = (value) => { context[key] = value; };
  }
  vm.runInContext(compile(handlers.join("\n")), context);
  assert.equal(pending.length, 0);
  const opening = context.openPeriodHistory();
  assert.equal(pending.length, 1);
  assert.match(pending[0].url, /history=list$/);
  pending[0].resolve({ ok: true, json: async () => ({ ok: true, periods: [{ key: "initial" }] }) });
  await opening;
  context.selectHistoricalPeriod("chosen");
  assert.equal(context.historyKey, "chosen");
  assert.equal(context.historyPeriod, null);
  assert.equal(pending.length, 1, "opening and selecting must not request any earnings");
  pending.length = 0;
  const first = context.loadHistoricalPeriod("first");
  const second = context.loadHistoricalPeriod("second");
  assert.equal(pending[0].options.signal.aborted, true);
  pending[1].resolve({ ok: true, json: async () => ({ ok: true, period: { key: "second" } }) });
  await second;
  pending[0].resolve({ ok: true, json: async () => ({ ok: true, period: { key: "first" } }) });
  await first;
  assert.equal(context.historyPeriod.key, "second");
  const third = context.loadHistoricalPeriod("third");
  assert.equal(context.historyPeriod, null);
  context.closePeriodHistory();
  pending[2].resolve({ ok: true, json: async () => ({ ok: true, period: { key: "third" } }) });
  await third;
  assert.equal(context.historyPeriod, null);
  assert.equal(context.isHistoryOpen, false);
  assert.equal(context.isHistoryLoading, false);
});
