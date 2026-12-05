import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";
import { readAllFrontendSources, readResolvedCss } from "./_helpers.mjs";

const require = createRequire(import.meta.url);
const postcss = createRequire(require.resolve("@tailwindcss/postcss"))("postcss");
const css = postcss.parse(await readResolvedCss());
const page = await readAllFrontendSources();
const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");

function value(selector, property) {
  let found;
  for (const rule of css.nodes) {
    if (rule.type === "rule" && rule.selector === selector) {
      rule.walkDecls(property, (decl) => { found = decl.value; });
    }
  }
  return found;
}

test("website uses bold Apple system fonts without external web fonts", () => {
  assert.doesNotMatch(layout, /next\/font\/google|Geist/);
  assert.equal(value("body", "font-family"), "var(--font-sans)");
  assert.equal(value("body", "font-weight"), "600");
  assert.match(css.toString(), /--font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC"/);
  assert.equal(value(".metric-card strong", "font-weight"), "800");
  css.walkDecls("background", (decl) => assert.doesNotMatch(decl.value, /gradient\(/));
});

test("overview keeps the original metrics and stacked period rows", () => {
  assert.equal(value(".metric-grid", "order"), "1");
  assert.equal(value(".period-profit-strip", "order"), "2");
  assert.equal(value(".period-profit-list", "grid-template-columns"), "1fr");
  assert.equal(value(".period-profit-action", "background"), "#fff");
  assert.match(page, /className="panel-tool primary-tool"/);
});

test("community counts stay secondary and source markers remain distinct", () => {
  assert.match(page, /className="realtime-totals-band" aria-label="实时收益汇总"/);
  assert.match(page, /className="profit-summary realtime-quick-summary"/);
  assert.doesNotMatch(page, /className=\{realtimeData\?\.failedResourceCount \? "has-errors" : ""\}/);
  assert.match(page, /className="community-counts"/);
  assert.equal(value(".community-counts b", "font-size"), "inherit");
  assert.equal(value(".tone-green.stream-marker", "background"), "#007aff");
  assert.equal(value(".tone-amber.stream-marker", "background"), "#c88b00");
});

test("glass is limited to controls with opaque content and accessibility fallbacks", () => {
  assert.match(css.toString(), /prefers-reduced-transparency: reduce/);
  assert.match(css.toString(), /prefers-contrast: more/);
  assert.equal(value(".sidebar", "backdrop-filter"), "var(--glass-filter)");
  assert.equal(value(".period-profit-card", "background"), "#fff");
});

test("sidebar omits the brand icon and keeps the level name on one line", () => {
  assert.match(page, /<EditablePlatformName \/>/);
  assert.match(page, /const storageKey = "luoyue-platform-name"/);
  assert.match(page, /localStorage\.getItem\(storageKey\)/);
  assert.match(page, /localStorage\.setItem\(storageKey, nextName\)/);
  assert.doesNotMatch(page, /<LuoyueLogo|className="luoyue-logo"/);
  assert.doesNotMatch(page, /开发者等级 \{developerLevelDisplay\}/);
  assert.match(page, /className="account-level" title=\{developerLevelDisplay\}>\{developerLevelDisplay\}/);
  assert.equal(value(".account-level", "white-space"), "nowrap");
  assert.match(page, /aria-label=\{item.title\}/);
});

test("page title and right-aligned context live in a fixed top bar", () => {
  assert.match(page, /const formatFullShanghaiTime[\s\S]*?month: "2-digit",\s*day: "2-digit"/);
  assert.match(page, /className="utility-bar" aria-label="页面工具栏">\s*<EditablePlatformName \/>\s*<h1>/);
  assert.match(page, /className="utility-context" aria-label="时间、定位与天气"/);
  assert.doesNotMatch(page, /同步预计需要1分钟|className="workspace-heading"/);
  assert.doesNotMatch(page, /className="sidebar-status time-status"/);
  assert.equal(value(".utility-bar", "position"), "fixed");
  assert.equal(value(".utility-bar", "height"), "56px");
  assert.equal(value(".utility-bar", "grid-template-columns"), "220px minmax(0, 1fr) auto auto");
  assert.equal(value(".utility-context", "justify-content"), "flex-end");
});
