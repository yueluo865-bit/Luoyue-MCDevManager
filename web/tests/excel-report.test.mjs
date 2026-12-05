import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const excelSource = await readFile(new URL("../app/mcdev/excel-export.ts", import.meta.url), "utf8");
const dashboard = await readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8");
const originalExport = excelSource.slice(
  excelSource.indexOf("const escapeExcelHtml"),
  excelSource.indexOf("// end-original-excel-export"),
);

test("Excel presentation and download code exactly match the first published version", () => {
  // Baseline: the original export block in the first publication, c1406b3.
  assert.equal(createHash("sha256").update(originalExport).digest("hex"), "683dbb80416498edf09b618c0213120c123fe9e3527f26289fde78d4af3dddc7");
  assert.doesNotMatch(dashboard, /createExcelReportWorkbook|lib\/excel-report/);
});

test("original Excel download retains summary, source colors, column widths and row order", async () => {
  let blob;
  let clicked = false;
  let removed = false;
  let cleanup;
  let revoked;
  const anchor = { click() { clicked = true; }, remove() { removed = true; } };
  const compiled = ts.transpileModule(originalExport, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const download = new Function("formatFullShanghaiTime", "Blob", "URL", "document", "window", compiled + "\nreturn downloadExcelTable;")(
    () => "2026/10/19 16:00:00", Blob,
    { createObjectURL(value) { blob = value; return "blob:excel-original"; }, revokeObjectURL(value) { revoked = value; } },
    { createElement(tag) { assert.equal(tag, "a"); return anchor; }, body: { append(value) { assert.equal(value, anchor); } } },
    { setTimeout(callback, delay) { assert.equal(delay, 1000); cleanup = callback; } },
  );
  download({
    fileName: "Luoyue-周期收益-当前周期", title: "当前周期收益明细 <核对>",
    summaryRows: [["周期", "2026-09-22 至 2026-10-22"], ["税后预计", "¥125.67"]],
    columns: [
      { key: "index", label: "序号", format: "integer", align: "center", width: 64 },
      { key: "name", label: "资源/商品名称", width: 380 },
      { key: "itemId", label: "资源ID", format: "text", nowrap: true, width: 220 },
      { key: "source", label: "收益类型", width: 170 },
      { key: "days", label: "统计天数", format: "integer", width: 96 },
      { key: "afterTaxEstimate", label: "税后参考", format: "money", width: 125 },
    ],
    rows: [
      { index: 1, name: "普通资源 & 多地图", itemId: "4682881091263276568", source: "官方资源收益", days: 19, afterTaxEstimate: 84 },
      { index: 2, name: "联大商品", itemId: "0000012345678901234", source: "联大商品收益", days: "待确认", afterTaxEstimate: 41.67 },
    ],
    footerRow: { afterTaxEstimate: 125.67 },
  });
  const html = await blob.text();
  assert.equal(blob.type, "application/vnd.ms-excel;charset=utf-8");
  assert.equal(anchor.download, "Luoyue-周期收益-当前周期.xls");
  assert.equal(anchor.href, "blob:excel-original");
  assert.ok(clicked && removed);
  assert.match(html, /当前周期收益明细 &lt;核对&gt;/);
  assert.match(html, /<tbody class="summary">[\s\S]*¥125\.67/);
  assert.match(html, /<col width="380"/);
  assert.match(html, /row-resource td \{ background-color: #ffffff;/);
  assert.match(html, /row-lobby td \{ background-color: #fff8e8;/);
  assert.match(html, /\.brand td \{ background-color: #0d2819;/);
  assert.match(html, /thead th \{ background-color: #173421; color: #ffffff;/);
  assert.match(html, /font-size: 11pt/);
  assert.match(html, /<tr class="row-resource">[\s\S]*普通资源 &amp; 多地图[\s\S]*4682881091263276568/);
  assert.match(html, /<tr class="row-lobby">[\s\S]*0000012345678901234[\s\S]*待确认/);
  assert.ok(html.indexOf('<tr class="row-resource">') < html.indexOf('<tr class="row-lobby">'));
  assert.match(html, /mso-number-format:'¥#,##0\.00'/);
  assert.match(html, /<tfoot>[\s\S]*合计[\s\S]*125\.67/);
  assert.doesNotMatch(html, /FreezePanes|AutoFilter|afterTaxEstimate|FFB52D3A/);
  cleanup();
  assert.equal(revoked, "blob:excel-original");
});

test("period Excel drops only the requested three columns and keeps original order", () => {
  const ast = ts.createSourceFile("dashboard.tsx", dashboard, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler;
  const visit = (node) => { if (ts.isFunctionDeclaration(node) && node.name?.text === "exportSelectedPeriodProfitExcel") handler = node; ts.forEachChild(node, visit); };
  visit(ast);
  const columns = handler.getText(ast).match(/const columns:[\s\S]*?\n    \];/)[0];
  const keys = [...columns.matchAll(/key: "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(keys, ["index", "period", "name", "itemId", "platform", "source", "days", "diamonds", "flowIncome", "baseShare", "shareReturn", "developerShare", "moduleIncentive", "estimatedIncome", "afterTaxEstimate", "taxEstimate"]);
  assert.doesNotMatch(columns, /计算说明|周期状态|接口状态/);
});
