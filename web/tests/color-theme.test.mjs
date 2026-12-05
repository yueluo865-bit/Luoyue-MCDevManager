import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../lib/color-theme.ts", import.meta.url), "utf8");
const module = { exports: {} };
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: module.exports });
const { COLOR_THEME_KEY, COLOR_THEME_INIT_SCRIPT, resolveColorTheme } = module.exports;

test("an explicit theme overrides the system preference", () => {
  assert.equal(resolveColorTheme("light", true), "light");
  assert.equal(resolveColorTheme("dark", false), "dark");
  assert.equal(resolveColorTheme(null, true), "dark");
  assert.equal(resolveColorTheme("invalid", false), "light");
});

test("first-paint initialization restores a saved theme and tolerates blocked storage", () => {
  for (const preference of ["light", "dark", null, "invalid", "blocked"]) {
    for (const systemDark of [true, false]) {
      const document = { documentElement: { dataset: {} } };
      vm.runInNewContext(COLOR_THEME_INIT_SCRIPT, {
        document,
        localStorage: { getItem(key) {
          assert.equal(key, COLOR_THEME_KEY);
          if (preference === "blocked") throw new Error("Storage unavailable");
          return preference;
        } },
        matchMedia: () => ({ matches: systemDark }),
      });
      assert.equal(document.documentElement.dataset.theme, resolveColorTheme(preference, systemDark));
    }
  }
});
