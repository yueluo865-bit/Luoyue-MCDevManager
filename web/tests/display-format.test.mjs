import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../app/mcdev/formatters.ts", import.meta.url), "utf8");
const ast = ts.createSourceFile("formatters.ts", source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
const names = ["formatFullShanghaiTime", "formatWeatherSummary"];
const functions = ast.statements.filter((statement) =>
  ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) =>
    names.includes(declaration.name.getText(ast)),
  ),
).map((statement) => statement.getText(ast).replace(/^export\s+/, "")).join("\n");
const compiled = ts.transpileModule(functions, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
const format = vm.runInNewContext(`${compiled}\n({ ${names.join(",")} })`);

test("top bar date uses zero-padded YYYY/MM/DD in Shanghai time", () => {
  assert.equal(format.formatFullShanghaiTime(new Date("2026-01-02T16:04:05Z")), "2026/01/03 00:04:05");
});

test("location joins province and city without a separator or duplicates", () => {
  const weather = { province: "浙江省", city: "衢州市", condition: "小雨", temperature: 20, status: "ready" };
  assert.equal(format.formatWeatherSummary(weather), "浙江省衢州市 · 小雨 20°C");
  assert.equal(format.formatWeatherSummary({ ...weather, province: "北京市", city: "北京市" }), "北京市 · 小雨 20°C");
  assert.equal(format.formatWeatherSummary({ ...weather, province: undefined }), "衢州市 · 小雨 20°C");
  assert.equal(format.formatWeatherSummary({ ...weather, city: "浙江省衢州市" }), "浙江省衢州市 · 小雨 20°C");
});
