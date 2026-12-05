import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../lib/ui-style.ts", import.meta.url), "utf8");
const css = await readFile(new URL("../app/styles/ui-styles.css", import.meta.url), "utf8");
const libSource = await readFile(new URL("../app/api/mcdev/_lib.ts", import.meta.url), "utf8");

const moduleObj = { exports: {} };
vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText,
  { exports: moduleObj.exports },
);
const {
  UI_STYLE_KEY,
  APPLE_PALETTE_KEY,
  DEFAULT_UI_STYLE,
  DEFAULT_APPLE_PALETTE,
  UI_STYLE_OPTIONS,
  APPLE_PALETTE_OPTIONS,
  UI_STYLE_INIT_SCRIPT,
  resolveUiStyle,
  resolveApplePalette,
} = moduleObj.exports;

test("ui style resolver supports all 7 design systems and 5 Apple palette branches", () => {
  assert.equal(UI_STYLE_OPTIONS.length, 7);
  for (const option of UI_STYLE_OPTIONS) {
    assert.equal(resolveUiStyle(option.id), option.id);
    if (option.id !== DEFAULT_UI_STYLE) {
      assert.match(css, new RegExp(`data-ui-style="${option.id}"`));
    }
  }
  assert.equal(APPLE_PALETTE_OPTIONS.length, 5);
  for (const palette of APPLE_PALETTE_OPTIONS) {
    assert.equal(resolveApplePalette(palette.id), palette.id);
    if (palette.id !== DEFAULT_APPLE_PALETTE) {
      assert.match(css, new RegExp(`data-apple-palette="${palette.id}"`));
    }
  }
  assert.equal(resolveUiStyle(null), DEFAULT_UI_STYLE);
  assert.equal(resolveUiStyle("unknown-style"), DEFAULT_UI_STYLE);
  assert.equal(resolveApplePalette("unknown-palette"), DEFAULT_APPLE_PALETTE);
});

test("first-paint ui style script restores style, Apple palette, legacy palette migration, and tolerates blocked storage", () => {
  const cases = [
    { style: "windows", palette: "warm", expectedStyle: "windows", expectedPalette: undefined },
    { style: "win7", palette: null, expectedStyle: "win7", expectedPalette: undefined },
    { style: "material", palette: null, expectedStyle: "material", expectedPalette: undefined },
    { style: "brutalist", palette: null, expectedStyle: "brutalist", expectedPalette: undefined },
    { style: "terminal", palette: null, expectedStyle: "terminal", expectedPalette: undefined },
    { style: "mc", palette: null, expectedStyle: "mc", expectedPalette: undefined },
    { style: "apple", palette: "warm", expectedStyle: undefined, expectedPalette: "warm" },
    { style: "apple", palette: "default", expectedStyle: undefined, expectedPalette: undefined },
    { style: "nord", palette: null, expectedStyle: undefined, expectedPalette: "nord" },
    { style: "invalid", palette: "invalid", expectedStyle: undefined, expectedPalette: undefined },
    { style: "blocked", palette: "blocked", expectedStyle: undefined, expectedPalette: undefined },
  ];

  for (const item of cases) {
    const document = { documentElement: { dataset: {} } };
    vm.runInNewContext(UI_STYLE_INIT_SCRIPT, {
      document,
      localStorage: {
        getItem(key) {
          if (item.style === "blocked") throw new Error("Storage unavailable");
          if (key === UI_STYLE_KEY) return item.style;
          if (key === APPLE_PALETTE_KEY) return item.palette;
          return null;
        },
      },
    });
    assert.equal(document.documentElement.dataset.uiStyle, item.expectedStyle);
    assert.equal(document.documentElement.dataset.applePalette, item.expectedPalette);
  }
});

test("mcDevGetPaged stops early once page reaches stopBeforeDate or maxPages", async () => {
  const libModule = { exports: {} };
  let fetchCalls = 0;
  vm.runInNewContext(
    ts.transpileModule(libSource, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText,
    {
      exports: libModule.exports,
      module: libModule,
      require: (id) => {
        if (id === "next/server") return { NextResponse: { json: (body, init) => ({ body, init }) } };
        throw new Error(`Unexpected import: ${id}`);
      },
      URL,
      AbortController,
      setTimeout,
      clearTimeout,
      console,
      fetch: async () => {
        fetchCalls += 1;
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          text: async () =>
            JSON.stringify({
              status: "ok",
              data: {
                count: 5000,
                item: [
                  { _id: `new-${fetchCalls}`, publish_time: "2026-12-03 05:30:00" },
                  { _id: `old-${fetchCalls}`, publish_time: "2026-12-02 22:00:00" },
                ],
              },
            }),
        };
      },
    },
  );

  const result = await libModule.exports.mcDevGetPaged(
    "token-early-stop",
    "items/comment/pe/",
    {},
    500,
    { stopBeforeDate: "2026-12-03", maxPages: 4, timeoutMs: 5000 },
  );
  assert.equal(result.ok, true);
  assert.equal(fetchCalls, 1);
});
