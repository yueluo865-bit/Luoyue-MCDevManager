import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const compile = (source) => ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const libSource = await readFile(new URL("../app/api/mcdev/_lib.ts", import.meta.url), "utf8");
const pageSource = await readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8");
const globals = { Request, Response, Headers, URL, Date, setTimeout, clearTimeout, fetch };
const libModule = { exports: {} };
vm.runInNewContext(compile(libSource), { ...globals, module: libModule, exports: libModule.exports });
const lib = libModule.exports;
const displaySource = await readFile(new URL("../lib/income-display.ts", import.meta.url), "utf8");
const displayModule = { exports: {} };
vm.runInNewContext(compile(displaySource), { module: displayModule, exports: displayModule.exports });
const display = displayModule.exports;
const approx = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const success = (data) => ({ ok: true, status: 200, data: { data } });

async function loadApi(name, { orders = true, officialFails = false } = {}) {
  const source = await readFile(new URL(`../app/api/mcdev/${name}/route.ts`, import.meta.url), "utf8");
  const module = { exports: {} };
  const mockLib = {
    ...lib,
    async mcDevGetPaged(token, path) {
      const lobby = path === "goods/pe/summary";
      return success({ item: [{
        item_id: lobby ? "lobby" : "official",
        item_name: lobby ? "Lobby fixture" : "Official fixture",
        status: "online", price_type: "diamond", has_goods: lobby,
      }] });
    },
    async mcDevGet(token, path) {
      if (path === "data_analysis/day_detail/") {
        return success([{ iid: "official", dateid: "20261004", diamond: 10000, cnt_buy: 1, avg_first_type_diamond: 2000 }]);
      }
      if (officialFails && path.endsWith("/incomes/")) {
        return { ok: false, status: 503, error: "Fixture income endpoint unavailable" };
      }
      const lobby = path.includes("/lobby/");
      return success({
        total_diamonds: 10000, count: 1,
        orders: orders ? [{
          order_id: lobby ? "lobby-order" : "official-order",
          item_id: lobby ? "lobby" : "official",
          point: 10000, point_type: "diamond", time: "2026-10-04T12:00:00+08:00",
        }] : [],
      });
    },
  };
  vm.runInNewContext(compile(source), {
    ...globals, module, exports: module.exports, console: { info() {} },
    require: (path) => { assert.equal(path, "../_lib"); return mockLib; },
  });
  return module.exports;
}

test("official statistics keep their previous rate and lobby statistics default to 33 percent", () => {
  approx(lib.DIAMOND_TO_CASH_RATE, 0.0034);
  approx(lib.LOBBY_DIAMOND_TO_CASH_RATE, 0.01 * display.DEFAULT_INCOME_DISPLAY_RATIO);
});

test("realtime display recalculates both sources and orders using the selected ratio without mutating API data", async () => {
  const route = await loadApi("realtime-income");
  const response = await route.GET(new Request("http://localhost/api/mcdev/realtime-income?platform=pe&day=2026-10-04", {
    headers: { cookie: "mcdev_ntes_sess=test-fixture-only" },
  }));
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.totalDiamonds, 20000);
  approx(data.resourceTotalIncome, 34);
  approx(data.lobbyTotalIncome, 33);
  approx(data.totalIncome, 67);
  for (const item of data.items) {
    const expected = item.source === "lobby" ? 33 : 34;
    approx(item.income, expected);
    assert.equal(item.orderItems.length, 1);
    approx(item.orderItems[0].income, expected);
  }
  const original = JSON.stringify(data);
  for (const ratio of [display.DEFAULT_INCOME_DISPLAY_RATIO, 0.28, 0, 1]) {
    const adjusted = display.applyIncomeDisplayRatio(data, ratio);
    approx(adjusted.totalIncome, 200 * ratio);
    approx(adjusted.resourceTotalIncome, 100 * ratio);
    approx(adjusted.lobbyTotalIncome, 100 * ratio);
    assert.equal(adjusted.totalDiamonds, 20000);
    for (const item of adjusted.items) {
      approx(item.income, 100 * ratio);
      approx(item.orderItems[0].income, 100 * ratio);
    }
    assert.equal(JSON.stringify(data), original);
  }
});

test("realtime official analysis fallback uses the chosen display ratio", async () => {
  const route = await loadApi("realtime-income", { officialFails: true });
  const response = await route.GET(new Request("http://localhost/api/mcdev/realtime-income?platform=pe&day=2026-10-04", {
    headers: { cookie: "mcdev_ntes_sess=test-fixture-only" },
  }));
  const data = display.applyIncomeDisplayRatio(await response.json(), 0.33);
  const official = data.items.find((item) => item.source === "resource");
  assert.equal(official.statSource, "analysis");
  approx(official.income, 33);
  approx(data.resourceTotalIncome, 33);
  approx(data.totalIncome, 66);
});

for (const orders of [true, false]) {
  test(`module analysis keeps official and peer rates, including lobby ${orders ? "orders" : "aggregate fallback"}`, async () => {
    const route = await loadApi("module-analysis", { orders });
    const response = await route.GET(new Request("http://localhost/api/mcdev/module-analysis?platform=pe&startDate=2026-10-04&endDate=2026-10-04", {
      headers: { cookie: "mcdev_ntes_sess=test-fixture-only" },
    }));
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.series.length, 2);
    const official = data.series.find((item) => item.source === "resource");
    const lobby = data.series.find((item) => item.source === "lobby");
    approx(official.totalIncome, 34);
    approx(official.days[0].income, 34);
    approx(official.peerAverages.income, 6.8);
    approx(lobby.totalIncome, 33);
    approx(lobby.days[0].income, 33);
    const adjusted = display.applyAnalysisLobbyRatio(lobby, 0.28);
    approx(adjusted.totalIncome, 28);
    approx(adjusted.days[0].income, 28);
    assert.equal(display.applyAnalysisLobbyRatio(official, 0.28), official);
  });
}

test("period settlement keeps official share, tax and incentives separate from lobby conversion", async () => {
  const source = await readFile(new URL("../app/api/mcdev/period-profit/route.ts", import.meta.url), "utf8");
  const module = { exports: {} };
  vm.runInNewContext(compile(source) + "\nexports.calculateProfit = calculateProfit;", {
    ...globals, module, exports: module.exports,
    require: (path) => { assert.equal(path, "../_lib"); return lib; },
  });
  const official = { itemId: "official", itemName: "Official fixture", platform: "pe", source: "resource", flowDiamonds: 2000000, days: 30, ok: true };
  const lobby = { ...official, itemId: "lobby", source: "lobby", flowDiamonds: 1000000 };
  const baseline = module.exports.calculateProfit([official], []);
  const combined = module.exports.calculateProfit([official], [lobby]);
  for (const field of ["developerShare", "baseShare", "shareReturn", "moduleIncentive", "flowIncentive", "tax"]) {
    approx(combined.totals[field], baseline.totals[field]);
  }
  assert.ok(baseline.totals.tax > 0);
  assert.ok(baseline.totals.moduleIncentive > 0);
  assert.ok(baseline.totals.flowIncentive > 0);
  approx(combined.totals.netIncome - baseline.totals.netIncome, 3300);
  approx(combined.modules.find((item) => item.source === "lobby").tax, 0);
  const original = JSON.stringify(combined);
  for (const ratio of [0, 0.28, 0.33, 0.5, 1]) {
    const adjusted = display.applyPeriodLobbyRatio(combined, ratio);
    for (const field of ["developerShare", "baseShare", "shareReturn", "moduleIncentive", "flowIncentive", "tax"]) {
      approx(adjusted.totals[field], baseline.totals[field]);
    }
    assert.equal(adjusted.modules.find((item) => item.source === "resource"), combined.modules.find((item) => item.source === "resource"));
    approx(adjusted.modules.find((item) => item.source === "lobby").totalIncome, 10000 * ratio);
    approx(adjusted.modules.find((item) => item.source === "lobby").netIncome, 10000 * ratio);
    approx(adjusted.totals.netIncome - baseline.totals.netIncome, 10000 * ratio);
    approx(adjusted.totals.totalIncome - baseline.totals.totalIncome, 10000 * ratio);
    approx(adjusted.totals.flowIncome - baseline.totals.flowIncome, 10000 * ratio);
    const twice = display.applyPeriodLobbyRatio(adjusted, ratio);
    approx(twice.totals.netIncome, adjusted.totals.netIncome);
  }
  assert.equal(JSON.stringify(combined), original);
});

test("overview estimates use the configured display ratio while exports receive the adjusted realtime data", () => {
  const names = ["thisMonthDisplayIncome", "yesterdayDisplayIncome", "realtimeDisplayIncome"];
  const ast = ts.createSourceFile("page.tsx", pageSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const statements = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && names.includes(node.name.getText(ast))) {
      statements.push(`const ${node.getText(ast)};`);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.equal(statements.length, names.length);
  const values = vm.runInNewContext(compile(statements.join("\n")) + "\n({ thisMonthDisplayIncome, yesterdayDisplayIncome, realtimeDisplayIncome })", {
    thisMonthDisplayDiamonds: 20000,
    yesterdayDisplayDiamonds: 20000,
    realtimeCombinedDiamonds: 20000,
    displayCash: display.displayCash,
    displayRatio: display.DEFAULT_INCOME_DISPLAY_RATIO,
  });
  for (const income of Object.values(values)) approx(income, 66);
  assert.match(pageSource, /formatMaybeMoney\(hasThisMonthDisplayDiamonds, thisMonthDisplayIncome\)/);
  assert.match(pageSource, /formatMaybeMoney\(hasYesterdayDisplayDiamonds, yesterdayDisplayIncome\)/);
  assert.match(pageSource, /valueExtra=\{homeRealtimeData \? formatMoney\(realtimeDisplayIncome\)/);
  assert.match(pageSource, /formatMoney\(realtimeCombinedIncome\)/);
  assert.match(pageSource, /rawRealtimeData \? applyIncomeDisplayRatio\(rawRealtimeData, displayRatio\)/);
  assert.match(pageSource, /rawTodayRealtimeData \? applyIncomeDisplayRatio\(rawTodayRealtimeData, displayRatio\)/);
  assert.match(pageSource, /downloadRealtimeIncomePdf\(\{[\s\S]*?data: realtimeData,[\s\S]*?items: realtimeItems/);
  assert.match(pageSource, /联大商品：钻石流水按 0\.01 × \$\{displayRatio\}/);
  assert.match(pageSource, /rawPeriodCards\.map\(\(period\) => applyPeriodLobbyRatio\(period, displayRatio\)\)/);
  assert.match(pageSource, /historyPeriod \? applyPeriodLobbyRatio\(historyPeriod, displayRatio\)/);
  assert.match(pageSource, /\? displayHistoryPeriod \?\? undefined/);
});

test("display ratio defaults to 0.33 and reads saved values without overwriting them", () => {
  assert.equal(display.DEFAULT_INCOME_DISPLAY_RATIO, 0.33);
  for (const value of [null, "", " ", "bad", "NaN", "Infinity", "-0.1", "1.1", true, {}, []]) {
    assert.equal(display.parseIncomeDisplayRatio(value), null);
  }
  for (const value of ["0", "0.28", "0.33", "1", 0.42]) {
    assert.equal(display.parseIncomeDisplayRatio(value), Number(value));
    assert.equal(display.readIncomeDisplayRatio({ getItem: () => String(value) }), Number(value));
  }
  assert.equal(display.readIncomeDisplayRatio({ getItem: () => null }), 0.33);
  assert.equal(display.readIncomeDisplayRatio({ getItem() { throw new Error("Blocked storage"); } }), 0.33);
  assert.equal(display.readIncomeDisplayRatio({ getItem: () => "invalid" }), 0.33);
  assert.ok(pageSource.includes("<IncomeSettings"));
  assert.doesNotMatch(pageSource, /<ThemeToggle \/>/);
});

test("settings uses a 0.01 increment for its native numeric control", async () => {
  const settings = await readFile(new URL("../app/income-settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /step="0\.01"/);
  assert.doesNotMatch(settings, /step="any"/);
  assert.match(settings, /localStorage\.setItem\(INCOME_DISPLAY_RATIO_KEY, String\(next\)\)/);
});

test("current, pending and historical PDF and Excel exports use the updated lobby ratio with unchanged official tax", () => {
  const ast = ts.createSourceFile("page.tsx", pageSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const variables = ["selectedLobbyIncome", "selectedOfficialGrossIncome", "selectedOfficialNetIncome", "selectedOfficialTaxRatio", "getSelectedPeriodModuleNetIncome", "getSelectedPeriodModuleTax"];
  const functions = ["exportSelectedPeriodProfitPdf", "exportSelectedPeriodProfitExcel"];
  const code = [];
  function visit(node) {
    if (ts.isVariableDeclaration(node) && variables.includes(node.name.getText(ast))) code.push(`const ${node.getText(ast)};`);
    if (ts.isFunctionDeclaration(node) && functions.includes(node.name?.text)) code.push(node.getText(ast));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  for (const status of ["current", "pending-settlement", "historical"]) {
    for (const ratio of [0.28, 0.33, 0.4]) {
      const official = { itemId: "official", itemName: "Official", platform: "pe", source: "resource", flowDiamonds: 20000, flowIncome: 200, totalIncome: 100, baseShare: 100, developerShare: 100, shareReturn: 0, moduleIncentive: 0, days: 30, ok: true };
      const lobby = { ...official, itemId: "lobby", source: "lobby", flowDiamonds: 10000, flowIncome: 33, totalIncome: 33, baseShare: 0, developerShare: 0 };
      const period = display.applyPeriodLobbyRatio({
        status, label: status, start: "2026-08-23", end: "2026-09-21", settlementDate: "",
        totals: { flowDiamonds: 30000, flowIncome: 233, totalIncome: 133, netIncome: 117, tax: 16, baseShare: 100, shareReturn: 0, moduleIncentive: 0, flowIncentive: 0 },
        modules: [official, lobby],
      }, ratio);
      let pdf;
      let excel;
      const context = vm.createContext({
        selectedPeriod: period, selectedPeriodModules: period.modules, selectedPeriodTotals: period.totals,
        canExportSelectedPeriod: true, displayRatio: ratio, displayName: "Fixture",
        formatExportMoney: (value) => Number(value).toFixed(2), formatNumber: String,
        formatMoney: (value) => Number(value).toFixed(2), formatFullShanghaiTime: () => "Fixture time",
        downloadPeriodProfitPdf: (value) => { pdf = value; },
        downloadExcelTable: (value) => { excel = value; },
        window: { alert: (value) => assert.fail(value) },
      });
      vm.runInContext(compile(code.join("\n")), context);
      context.exportSelectedPeriodProfitPdf();
      context.exportSelectedPeriodProfitExcel();
      approx(pdf.modules[0].netIncome, 84);
      approx(pdf.modules[0].tax, 16);
      approx(pdf.modules[1].netIncome, 100 * ratio);
      approx(pdf.modules[1].tax, 0);
      approx(pdf.period.totals.netIncome, 84 + 100 * ratio);
      approx(Number(excel.rows[0].afterTaxEstimate), 84);
      approx(Number(excel.rows[0].taxEstimate), 16);
      approx(Number(excel.rows[1].afterTaxEstimate), 100 * ratio);
      approx(Number(excel.footerRow.afterTaxEstimate), 84 + 100 * ratio);
      assert.ok(excel.rows[1].rule.includes(`0.01 × ${ratio}`));
    }
  }
});
