import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8");
const pdfSource = await readFile(new URL("../app/mcdev/pdf-export.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("dashboard.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const pdfAst = ts.createSourceFile("pdf-export.ts", pdfSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
let handler;
function visit(node) {
  if (ts.isFunctionDeclaration(node) && node.name?.text === "exportSelectedPeriodProfitPdf") handler = node;
  ts.forEachChild(node, visit);
}
visit(ast);
assert.ok(handler);
const code = ts.transpileModule(handler.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

test("Chinese capital amounts preserve cents, zero groups, and currency rounding", () => {
  const formatter = pdfAst.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "formatChineseMoney");
  assert.ok(formatter);
  const context = vm.createContext({ Intl });
  vm.runInContext(ts.transpileModule(formatter.getText(pdfAst), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  for (const [amount, expected] of [
    [7395.6, "柒仟叁佰玖拾伍元陆角"],
    [0, "零元整"], [10, "壹拾元整"], [0.05, "零元伍分"], [1.01, "壹元零壹分"],
    [1001.5, "壹仟零壹元伍角"], [10001, "壹万零壹元整"], [10010001, "壹仟零壹万零壹元整"],
    [100000001, "壹亿零壹元整"], [100010000, "壹亿零壹万元整"], [100100000, "壹亿零壹拾万元整"],
    [1.005, "壹元零壹分"], [9.999, "壹拾元整"], [-12.34, "负壹拾贰元叁角肆分"],
  ]) assert.equal(context.formatChineseMoney(amount), expected, String(amount));
});

test("period PDF exports the selected period with the same per-module net and tax as the page", () => {
  for (const status of ["current", "pending-settlement", "historical"]) {
    const period = { status, start: status === "current" ? "2026-08-23" : status === "historical" ? "2020-01-23" : "2026-07-22" };
    const modules = [{ itemId: "official", totalIncome: 100 }, { itemId: "lobby", source: "lobby", totalIncome: 34 }];
    let exported;
    const context = vm.createContext({
      selectedPeriod: period, canExportSelectedPeriod: true, selectedPeriodModules: modules,
      displayName: "Test developer",
      getSelectedPeriodModuleNetIncome: (module) => module.source === "lobby" ? 34 : 84,
      getSelectedPeriodModuleTax: (module) => module.source === "lobby" ? 0 : 16,
      downloadPeriodProfitPdf: (args) => { exported = args; },
      window: { alert: (message) => assert.fail(message) },
    });
    vm.runInContext(code, context);
    context.exportSelectedPeriodProfitPdf();
    assert.equal(exported.period, period);
    assert.equal(exported.userName, "Test developer");
    assert.equal(exported.modules[0].netIncome, 84);
    assert.equal(exported.modules[0].tax, 16);
    assert.equal(exported.modules[1].netIncome, 34);
    assert.equal(exported.modules[1].tax, 0);
    assert.equal(modules[0].netIncome, undefined);
    context.canExportSelectedPeriod = false;
    exported = undefined;
    context.exportSelectedPeriodProfitPdf();
    assert.equal(exported, undefined);
  }
  assert.match(source, /onClick=\{exportSelectedPeriodProfitPdf\}/);
  assert.match(source, /onClick=\{exportSelectedPeriodProfitExcel\}/);
});

test("period PDF generation errors are shown without navigating away", () => {
  let notice;
  const context = vm.createContext({
    selectedPeriod: {}, canExportSelectedPeriod: true, selectedPeriodModules: [], displayName: "Test",
    downloadPeriodProfitPdf: () => { throw new Error("PDF unavailable"); },
    window: { alert: (message) => { notice = message; } },
  });
  vm.runInContext(code, context);
  context.exportSelectedPeriodProfitPdf();
  assert.match(notice, /PDF 生成失败.*PDF unavailable/);
});
