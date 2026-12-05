import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readAllFrontendSources, readResolvedCss } from "./_helpers.mjs";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("http://localhost/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the authenticated MCDevManager entry", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>Luoyue MCDevManager<\/title>/i);
  assert.match(html, /必须登录自己的账号/);
  assert.match(html, /Luoyue MCDevManager/);
  assert.match(html, /依照公开接口经由Codex制作/);
  assert.match(html, /NTES_SESS/);
  assert.match(html, /users\/me/);
  assert.match(html, /items\/categories\/\{platform\}\/\{iid\}\/incomes/);
  assert.doesNotMatch(html, /苦柠开发组|霜火地牢扩展|像素工坊材质集|星桥跑酷地图/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("keeps starter preview removed and wires real API proxy routes", async () => {
  const [
    page,
    layout,
    packageJson,
    css,
    favicon,
    syncRoute,
    realtimeRoute,
    periodRoute,
    cookieRoute,
    loginLib,
    cryptoLib,
    mcdevLib,
    windowsLauncher,
    macLauncherScript,
    readme,
    standaloneServer,
  ] = await Promise.all([
    readAllFrontendSources(),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readResolvedCss(),
    readFile(new URL("../public/favicon.svg", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/sync/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/realtime-income/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/period-profit/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/session/cookie/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/_netease-login.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/_crypto.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/_lib.ts", import.meta.url), "utf8"),
    readFile(new URL("../scripts/launchers/win-launcher.ps1", import.meta.url), "utf8"),
    readFile(new URL("../scripts/launchers/mac-launcher.sh", import.meta.url), "utf8"),
    readFile(new URL("../README.md", import.meta.url), "utf8"),
    readFile(new URL("../standalone-server.mjs", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(page, /联机大厅商品/);
  assert.match(page, /登录并同步我的数据/);
  assert.doesNotMatch(page, /同步预计需要1分钟，部分数据经由加工，请以具体结算为主/);
  assert.match(page, /onSubmit=\{\(event\) =>/);
  assert.match(page, /hasCookieInput/);
  assert.match(page, /Ctrl\/⌘ \+ Enter/);
  assert.match(page, /粘贴 Cookie 后点击校验/);
  assert.match(page, /获取教程/);
  assert.match(page, /Cookie 获取教程/);
  assert.match(page, /\/cookie-guides\/windows\.svg/);
  assert.match(page, /\/cookie-guides\/android\.svg/);
  assert.match(page, /\/api\/mcdev\/sync/);
  assert.match(page, /\/api\/mcdev\/realtime-income/);
  assert.doesNotMatch(page, /\/api\/session\/password/);
  assert.doesNotMatch(page, /邮箱密码/);
  assert.match(page, /brand-block/);
  assert.doesNotMatch(page, /<LuoyueLogo|className="luoyue-logo"/);
  assert.doesNotMatch(layout, /next\/font\/google|Geist/);
  assert.match(css, /--font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC"/);
  assert.match(page, /utility-bar/);
  assert.match(page, /本月资源下载数/);
  assert.match(page, /昨日资源下载数/);
  assert.match(page, /getDeveloperLevelDisplay/);
  assert.match(page, /创造大师/);
  assert.match(page, /order-detail-panel/);
  assert.match(page, /常规模组/);
  assert.doesNotMatch(page, /含联大收益/);
  assert.match(page, /导出Excel/);
  assert.match(page, /downloadExcelTable/);
  assert.match(page, /税后参考/);
  assert.match(page, /流水激励/);
  assert.match(page, /yesterdayLobbyDiamonds/);
  assert.match(page, /const yesterdayLobbyDiamonds = Math\.max\(0, yesterdayRealtimeData\?\.lobbyTotalDiamonds \?\? 0\)/);
  assert.match(page, /const todayRealtimeDiamonds = Math\.max\(0, homeRealtimeData\?\.totalDiamonds \?\? 0\)/);
  assert.match(page, /const thisMonthDisplayDiamonds = officialMonthBaseDiamonds \+ currentMonthLobbyDiamonds \+ todayRealtimeDiamonds/);
  assert.match(page, /const yesterdayDisplayDiamonds = Math\.max\(officialYesterdayDiamonds, officialYesterdayDiamonds \+ yesterdayLobbyDiamonds\)/);
  assert.doesNotMatch(page, /const yesterdayDisplayDiamonds = yesterdayRealtimeData\?\.totalDiamonds \?\? officialYesterdayDiamonds/);
  assert.match(page, /最新评论（\{formatNumber\(displayedCommentItems\.length\)\} 条）/);
  assert.match(page, /最新反馈（\{formatNumber\(displayedFeedbackItems\.length\)\} 条）/);
  assert.match(page, /hideFeedbackColumn/);
  assert.match(page, /is-comments-only/);
  assert.doesNotMatch(page, /showFeedbackFallback/);
  assert.doesNotMatch(page, /displayedFeedbackItems\.length\)\}\/\{formatNumber\(feedbackItems\.length\)/);
  assert.doesNotMatch(page, /Real Data Console/);
  assert.doesNotMatch(page, /title: "资源管理"/);
  assert.doesNotMatch(page, /Endpoint Health/);
  assert.match(syncRoute, /data_analysis\/overview/);
  assert.match(syncRoute, /getFeedback/);
  assert.match(syncRoute, /start_date: startDate/);
  assert.match(realtimeRoute, /totalIncome: resourceTotalIncome \+ lobbyTotalIncome/);
  assert.match(realtimeRoute, /goods\/pe\/summary/);
  assert.match(realtimeRoute, /lobby_incomes/);
  assert.match(realtimeRoute, /orderItems/);
  assert.match(realtimeRoute, /getOrdersForResource/);
  assert.match(realtimeRoute, /getOrderResourceId/);
  assert.match(realtimeRoute, /app_orderid/);
  assert.match(realtimeRoute, /app_uid/);
  assert.match(page, /玩家ID/);
  assert.match(periodRoute, /goods\/pe\/summary/);
  assert.match(periodRoute, /lobby_incomes/);
  assert.match(periodRoute, /getLobbyCandidateSeeds/);
  assert.match(periodRoute, /resource-scan/);
  assert.match(periodRoute, /lobbySummaryResourceCount/);
  assert.match(periodRoute, /DIAMOND_TO_CASH_RATE/);
  assert.doesNotMatch(realtimeRoute, /resourceLooksLikeLobby/);
  assert.match(cookieRoute, /users\/me/);
  assert.match(loginLib, /dl\/zj\/mail\/powGetP/);
  assert.match(loginLib, /dl\/zj\/mail\/l/);
  assert.match(loginLib, /pvParam/);
  assert.match(loginLib, /safeLogin 返回：806/);
  assert.match(loginLib, /重试 3 次/);
  assert.match(page, /杂项信息/);
  assert.match(css, /\.analysis-panel\s*\{\s*grid-column: 1 \/ -1;/);
  assert.match(css, /\.sync-grid\s*\{\s*display: grid;\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.platform-image/);
  assert.match(css, /\.input-ready/);
  assert.match(css, /max-height: 190px/);
  assert.match(css, /\.message-columns\.is-comments-only\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(css, /\.dashboard-grid\.single-view > \.panel:not\(\[hidden\]\)/);
  assert.match(css, /\.stream-list\s*\{\s*display: grid;\s*grid-auto-rows: max-content;\s*align-content: start;/);
  assert.doesNotMatch(css, /\.dashboard-grid\.single-view \.realtime-resource-list,\s*\.dashboard-grid\.single-view \.order-list/);
  assert.match(favicon, /aria|Luoyue|logo|moon|cube|logo/i);
  assert.match(favicon, /#ef4f46/);
  assert.doesNotMatch(loginLib, /pVParam/);
  assert.match(cryptoLib, /sm4Encrypt/);
  assert.match(cryptoLib, /rsaPkcs1EncryptBase64/);
  assert.match(cryptoLib, /computeVdf/);
  assert.match(mcdevLib, /start \+= pageItems\.length \|\| span/);
  assert.doesNotMatch(mcdevLib, /for \(let start = 0; start < maxItems; start \+= span\)/);
  assert.match(windowsLauncher, /Find-NodeRuntime/);
  assert.match(windowsLauncher, /Install-AutoStart/);
  assert.match(windowsLauncher, /MCDevManager-Web-AutoStart\.vbs/);
  assert.match(windowsLauncher, /RedirectStandardOutput/);
  assert.match(windowsLauncher, /standalone-server\.mjs/);
  assert.match(windowsLauncher, /Show-InteractiveMenu/);
  assert.match(macLauncherScript, /standalone-server\.mjs/);
  assert.match(macLauncherScript, /LaunchAgents/);
  assert.match(macLauncherScript, /com\.luoyue\.mcdevmanager\.web/);
  assert.match(macLauncherScript, /RunAtLoad/);
  assert.match(macLauncherScript, /show_interactive_menu/);
  assert.match(macLauncherScript, /xattr -dr com\.apple\.quarantine/);
  assert.match(readme, /启动-Windows\.bat/);
  assert.match(readme, /启动-macOS\.command/);
  assert.match(readme, /source\//);
  assert.match(readme, /http:\/\/localhost:3000/);
  assert.match(readme, /MIT License/);
  assert.doesNotMatch(readme, /Clean full-stack starter|Optional Dispatch-Owned ChatGPT Sign-In/);
  assert.match(standaloneServer, /__luoyue_health/);
  assert.match(standaloneServer, /getListenHosts/);
  assert.match(standaloneServer, /127\.0\.0\.1/);
  assert.match(standaloneServer, /process\.pid/);
  assert.match(layout, /lang="zh-CN"/);
  assert.match(layout, /Luoyue MCDevManager/);
  assert.match(packageJson, /"lucide-react"/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  assert.doesNotMatch(page, /SkeletonPreview|codex-preview/);
  assert.doesNotMatch(css, /sites-skeleton|codex-preview/);
});

test("module analysis only exposes listed diamond resources and real lobby products", async () => {
  const [page, moduleAnalysisRoute] = await Promise.all([
    readAllFrontendSources(),
    readFile(new URL("../app/api/mcdev/module-analysis/route.ts", import.meta.url), "utf8"),
  ]);

  assert.match(moduleAnalysisRoute, /\.filter\(isListedDiamondResource\)/);
  assert.match(
    moduleAnalysisRoute,
    /status === "online" && priceType === "diamond" && weakOffline !== true/,
  );
  assert.doesNotMatch(moduleAnalysisRoute, /price > 0 && weakOffline/);
  assert.match(moduleAnalysisRoute, /\.filter\(hasLobbyProduct\)/);
  assert.match(moduleAnalysisRoute, /"goods_id"[\s\S]*"product_id"/);
  assert.match(page, /const selectableAnalysisItems = moduleAnalysisItems\.filter\(\(item\) => item\.ok\)/);
  assert.match(page, /const selectableItems = payload\.series\.filter\(\(item\) => item\.ok\)/);
});
