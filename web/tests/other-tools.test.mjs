import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const require = createRequire(import.meta.url);

async function loadTsModule(relativePath, customResolve) {
  const fileUrl = new URL(relativePath, import.meta.url);
  const source = await readFile(fileUrl, "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const fn = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) {\n${transpiled}\n})`,
    { filename: fileUrl.pathname },
  );
  const localRequire = (specifier) => {
    if (customResolve && customResolve[specifier]) return customResolve[specifier];
    return require(specifier);
  };
  fn(mod.exports, localRequire, mod, fileUrl.pathname, path.dirname(fileUrl.pathname));
  return mod.exports;
}

const platformRuntime = await loadTsModule("../lib/platform-runtime.ts");
const selftestTypes = await loadTsModule("../lib/selftest-types.ts");
const selftestEngine = await loadTsModule("../app/api/selftest/_engine.ts", {
  "../../../lib/platform-runtime": platformRuntime,
  "../../../lib/selftest-types": selftestTypes,
});

const {
  createStudioUuid,
  formatShanghaiIso,
  isValidStudioUuid,
  normalizeUuid32,
  stripJsonComments,
} = selftestTypes;

const {
  getSelfTestDownloadInfo,
  getSelfTestStatus,
  runSelfTestPackage,
} = selftestEngine;

test("selftest helpers normalize UUIDs, strip JSON comments, and emit +08:00 Studio timestamps", () => {
  const id = createStudioUuid();
  assert.equal(isValidStudioUuid(id), true);
  assert.equal(normalizeUuid32("550E8400-E29B-41D4-A716-446655440000"), "550e8400e29b41d4a716446655440000");
  assert.equal(isValidStudioUuid("not-a-uuid"), false);

  const parsed = JSON.parse(stripJsonComments('{ // comment\n "a": 1, /* block */ "b": [2,], }'));
  assert.deepEqual(parsed, { a: 1, b: [2] });

  const tsText = formatShanghaiIso(new Date("2026-12-03T10:00:00.123Z"));
  assert.match(tsText, /^2026-12-03T18:00:00\.123000\+08:00$/);
});

test("bundled cross-platform 7-Zip builds and byte-verifies a NetEase Studio Cpp_Map ZIP with BP/RP UUID sync", async (t) => {
  const status = await getSelfTestStatus();
  if (!status.available) {
    t.skip(`7-Zip unavailable: ${status.error}`);
    return;
  }

  const tempDir = path.join(os.tmpdir(), `selftest-e2e-${Date.now()}`);
  const origId = "0123456789abcdef0123456789abcdef";
  const bpOldUuid = "11111111-2222-4333-8444-555555555555";
  const rpOldUuid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const mapDir = path.join(tempDir, origId);
  const inputZip = path.join(tempDir, "MyMapInput.zip");

  await mkdir(path.join(mapDir, "db"), { recursive: true });
  await mkdir(path.join(mapDir, "behavior_packs", "bp1"), { recursive: true });
  await mkdir(path.join(mapDir, "resource_packs", "rp1"), { recursive: true });

  await writeFile(path.join(mapDir, "level.dat"), Buffer.from("FAKE_LEVEL_DAT_BYTES"));
  await writeFile(path.join(mapDir, "db", "CURRENT"), "MANIFEST-000001\n");
  await writeFile(path.join(mapDir, "studio.json"), JSON.stringify({ Id: origId }, null, 2));
  await writeFile(
    path.join(mapDir, "work.mcscfg"),
    JSON.stringify({ UID: origId, Name: "OldMapName", UpdateTime: "2026-01-01T00:00:00+08:00" }, null, 2),
  );
  await writeFile(
    path.join(mapDir, "behavior_packs", "bp1", "manifest.json"),
    JSON.stringify(
      {
        format_version: 2,
        header: { name: "BP", uuid: bpOldUuid, version: [1, 0, 0] },
        modules: [{ type: "data", uuid: "11111111-0000-4000-8000-000000000001", version: [1, 0, 0] }],
        dependencies: [{ uuid: rpOldUuid, version: [1, 0, 0] }],
      },
      null,
      2,
    ),
  );
  await writeFile(
    path.join(mapDir, "resource_packs", "rp1", "manifest.json"),
    JSON.stringify(
      {
        format_version: 2,
        header: { name: "RP", uuid: rpOldUuid, version: [1, 0, 0] },
        modules: [{ type: "resources", uuid: "aaaaaaaa-0000-4000-8000-000000000001", version: [1, 0, 0] }],
      },
      null,
      2,
    ),
  );
  await writeFile(
    path.join(mapDir, "world_behavior_packs.json"),
    JSON.stringify([{ pack_id: bpOldUuid, version: [1, 0, 0] }], null, 2),
  );
  await writeFile(
    path.join(mapDir, "world_resource_packs.json"),
    JSON.stringify([{ pack_id: rpOldUuid, version: [1, 0, 0] }], null, 2),
  );

  try {
    await platformRuntime.createZipArchiveCrossPlatform(tempDir, inputZip);

    const build = await runSelfTestPackage({
      localZipPath: inputZip,
      projectName: "SkyWarsTest",
      uuidMode: "random",
      randomizeBp: true,
      randomizeRp: true,
    });

    assert.equal(build.outputName, "Cpp_Map_SkyWarsTest.zip");
    assert.notEqual(build.projectId, origId);
    assert.equal(build.originalProjectId, origId);
    assert.equal(build.bpUuidsUpdated, 1);
    assert.equal(build.rpUuidsUpdated, 1);
    assert.equal(build.files, 8);
    assert.ok(build.size > 200);

    const dl = getSelfTestDownloadInfo(build.buildId);
    assert.ok(dl);
    assert.equal(existsSync(dl.outputPath), true);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
});

test("Native Cube 3D Text studio assets & engine are deployed without iframe", async () => {
  const root = new URL("../public/cube3d/", import.meta.url).pathname;
  assert.equal(existsSync(path.join(root, "materials", "index.json")), true);
  assert.equal(existsSync(path.join(root, "overlay-preview", "glass.png")), true);
  assert.equal(existsSync(path.join(root, "font", "HYLiLiangHeiJ_Regular.json")), true);
  assert.equal(existsSync(path.join(root, "font", "Minecraft_Ten_Regular.json")), true);
  assert.equal(existsSync(path.join(root, "font", "Smiley_Sans_Oblique_Regular.json")), true);
  assert.equal(existsSync(path.join(root, "font", "Fusion_Pixel_10px_Proportional_zh_hans_Regular.json")), true);

  const panelSrc = await readFile(new URL("../app/components/cube-3d-text-panel.tsx", import.meta.url), "utf8");
  assert.equal(panelSrc.includes("<iframe"), false, "cube-3d-text-panel must not rely on an embedded iframe");
  assert.equal(panelSrc.includes('from "three"'), true, "cube-3d-text-panel must render natively with Three.js");
  assert.equal(panelSrc.includes("../../lib/cube3d/scene-builder"), true);
});

test("SelfTest packager auto-detects and packages Mod (Cpp_Mod_) and Texture (Cpp_Texture_) archives with UUID sync", async (t) => {
  const status = await getSelfTestStatus();
  if (!status.available) {
    t.skip(`7-Zip unavailable: ${status.error}`);
    return;
  }

  const tempDir = path.join(os.tmpdir(), `selftest-mod-tex-${Date.now()}`);
  const modDir = path.join(tempDir, "mod_src");
  const texDir = path.join(tempDir, "tex_src");
  const modZip = path.join(tempDir, "MyAddon.mcaddon");
  const texZip = path.join(tempDir, "MyPack.mcpack");

  const bpUuid = "22222222-3333-4444-8555-666666666666";
  const rpUuid = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
  const texUuid = "99999999-8888-4777-8666-555555555555";

  await mkdir(path.join(modDir, "MyMod_BP"), { recursive: true });
  await mkdir(path.join(modDir, "MyMod_RP"), { recursive: true });
  await writeFile(
    path.join(modDir, "MyMod_BP", "manifest.json"),
    JSON.stringify({
      format_version: 2,
      header: { name: "BP", uuid: bpUuid, version: [1, 0, 0] },
      modules: [{ type: "data", uuid: "22222222-0000-4000-8000-000000000001", version: [1, 0, 0] }],
      dependencies: [{ uuid: rpUuid, version: [1, 0, 0] }],
    }),
  );
  await writeFile(
    path.join(modDir, "MyMod_RP", "manifest.json"),
    JSON.stringify({
      format_version: 2,
      header: { name: "RP", uuid: rpUuid, version: [1, 0, 0] },
      modules: [{ type: "resources", uuid: "bbbbbbbb-0000-4000-8000-000000000001", version: [1, 0, 0] }],
    }),
  );

  await mkdir(path.join(texDir, "textures"), { recursive: true });
  await writeFile(
    path.join(texDir, "manifest.json"),
    JSON.stringify({
      format_version: 2,
      header: { name: "HD Texture", uuid: texUuid, version: [1, 0, 0] },
      modules: [{ type: "resources", uuid: "99999999-0000-4000-8000-000000000001", version: [1, 0, 0] }],
    }),
  );
  await writeFile(path.join(texDir, "textures", "terrain_texture.json"), "{}");

  try {
    await platformRuntime.createZipArchiveCrossPlatform(modDir, modZip);
    await platformRuntime.createZipArchiveCrossPlatform(texDir, texZip);

    const modBuild = await runSelfTestPackage({
      localZipPath: modZip,
      projectName: "SuperWeapon",
      randomizeBp: true,
      randomizeRp: true,
    });
    assert.equal(modBuild.packageKind, "mod");
    assert.equal(modBuild.outputName, "Cpp_Mod_SuperWeapon.zip");
    assert.equal(modBuild.bpUuidsUpdated, 1);
    assert.equal(modBuild.rpUuidsUpdated, 1);

    const texBuild = await runSelfTestPackage({
      localZipPath: texZip,
      projectName: "RealisticSky",
      randomizeRp: true,
    });
    assert.equal(texBuild.packageKind, "texture");
    assert.equal(texBuild.outputName, "Cpp_Texture_RealisticSky.zip");
    assert.equal(texBuild.rpUuidsUpdated, 1);
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
});

test("Mailbox sanitizer/timestamps, PE Release validation, and lazy panel code-splitting work properly", async () => {
  const mailboxTypes = await loadTsModule("../lib/mcdev-mailbox-types.ts");
  const releaseTypes = await loadTsModule("../lib/mcdev-release-types.ts", {
    "./selftest-types": selftestTypes,
  });

  // 1. XSS sanitization
  const clean = mailboxTypes.sanitizeMailHtml(
    '<p onclick="alert(1)">审核通知</p><script>evil()</script><a href="javascript:alert(2)">bad</a><a href="https://mcdev.webapp.163.com/">ok</a>',
  );
  assert.equal(clean.includes("<script"), false);
  assert.equal(clean.includes("onclick"), false);
  assert.equal(clean.includes("javascript:"), false);
  assert.equal(clean.includes('rel="noopener noreferrer"'), true);

  const plainLinked = mailboxTypes.sanitizeMailHtml("详情见 https://mcdev.webapp.163.com/test\n第二行");
  assert.equal(plainLinked.includes("<a href=\"https://mcdev.webapp.163.com/test\""), true);
  assert.equal(plainLinked.includes("<br />"), true);

  // 2. Beijing timestamp formatting (including ISO UTC with 6-digit microseconds)
  assert.equal(
    mailboxTypes.formatShanghaiDateTime("2026-12-03T12:02:54.068000+00:00"),
    "2026-12-03 20:02:54",
  );
  assert.equal(
    mailboxTypes.formatShanghaiDateTime("2026-12-03T12:02:54Z"),
    "2026-12-03 20:02:54",
  );
  assert.equal(
    mailboxTypes.formatShanghaiDateTime("2026-12-03 20:02:54.068000"),
    "2026-12-03 20:02:54",
  );

  // 3. PE status normalization & action rules (including 定时上架中 / 系统下架 / 审核未通过)
  assert.equal(releaseTypes.normalizeWorkStatus("online_preparing"), "online_preparing");
  assert.equal(releaseTypes.getWorkStatusMeta("online_preparing").label, "定时上架中");
  assert.equal(releaseTypes.normalizeWorkStatus("reject"), "rejected");
  assert.equal(releaseTypes.normalizeWorkStatus("accept"), "approved");
  assert.equal(releaseTypes.normalizeWorkStatus("system_offline"), "system_offline");

  const reviewActions = releaseTypes.getAvailableWorkActions("reviewing");
  assert.equal(reviewActions.includes("urge_review"), true);
  assert.equal(reviewActions.includes("cancel_review"), true);

  const draftActions = releaseTypes.getAvailableWorkActions("draft");
  assert.equal(draftActions.includes("apply_review"), true);
  assert.equal(draftActions.includes("apply_self_test"), true);
  assert.equal(draftActions.includes("delete"), true);

  const approvedActions = releaseTypes.getAvailableWorkActions("approved");
  assert.equal(approvedActions.includes("online"), true);
  assert.equal(approvedActions.includes("appoint_online"), true);

  // 4. Full PE form validation rules (NO MC version selection!)
  const baseValid = {
    itemName: "测试 PE 地图",
    priType: 1,
    subType: 11,
    modSecondType: 0,
    modVersion: "",
    requiresModVersion: false,
    availableSubTypesCount: 2,
    availableModSecondTypesCount: 0,
    tags: ["生存"],
    recommendTags: [101, 201],
    gameplayTagIds: [101, 102],
    themeTagIds: [201, 202],
    peDetail: "这是一个测试 PE 地图详情",
    hasResource: true,
    priceType: "free",
    priceRank: -4,
    requiredChannelIds: [1, 2],
    filledChannelIds: [1, 2],
    skipUntouchedChannels: false,
    hasVideo: false,
    lobby: releaseTypes.createDefaultLobbySettings(),
  };
  assert.equal(releaseTypes.validatePeWorkForm(baseValid), null);
  assert.match(
    releaseTypes.validatePeWorkForm({ ...baseValid, priceType: "point" }) || "",
    /绿宝石定价，已停止提交/,
  );
  assert.match(
    releaseTypes.validatePeWorkForm({ ...baseValid, priceType: "diamond", priceRank: 0, hasVideo: false }) || "",
    /付费资源必须上传宣传视频/,
  );
  assert.equal(
    releaseTypes.validatePeWorkForm({ ...baseValid, priceType: "diamond", priceRank: 0, hasVideo: true }),
    null,
  );
  assert.match(
    releaseTypes.validatePeWorkForm({ ...baseValid, filledChannelIds: [1] }) || "",
    /PE 展示图片/,
  );
  assert.match(
    releaseTypes.validatePeWorkForm({ ...baseValid, requiresModVersion: true, modVersion: "" }) || "",
    /modAPI 版本/,
  );
  // NetEase official rule: 推荐标签 (label_type_list) is ONLY for pri_type === 2 (模组 / add_ons) and max 3
  assert.equal(
    releaseTypes.validatePeWorkForm({ ...baseValid, priType: 1, recommendTags: [] }),
    null,
  );
  assert.match(
    releaseTypes.validatePeWorkForm({ ...baseValid, priType: 2, recommendTags: [] }) || "",
    /玩法推荐标签/,
  );
  assert.match(
    releaseTypes.validatePeWorkForm({ ...baseValid, priType: 2, recommendTags: [101] }) || "",
    /主题推荐标签/,
  );
  assert.match(
    releaseTypes.validatePeWorkForm({ ...baseValid, priType: 2, recommendTags: [101, 102, 201, 202] }) || "",
    /最多选择 3 个/,
  );
  assert.equal(
    releaseTypes.validatePeWorkForm({ ...baseValid, priType: 2, recommendTags: [101, 201] }),
    null,
  );

  // 5. Dashboard lazy-loads heavy secondary panels and does not fire mailbox fetch on mount
  const dashboardSrc = await readFile(
    new URL("../app/components/dashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(dashboardSrc, /const Cube3DTextPanel = lazy\(/);
  assert.match(dashboardSrc, /const ReleasePanel = lazy\(/);
  assert.match(dashboardSrc, /const MailboxModal = lazy\(/);
  assert.doesNotMatch(dashboardSrc, /fetch\("\/api\/mcdev\/mailbox\?action=unread"/);
});


test("Settings integrate dark mode & lobby stats toggle, and release supports PC sync, review elapsed & recommend tag parsing", async () => {
  const incomeDisplay = await loadTsModule("../lib/income-display.ts");
  assert.equal(incomeDisplay.DEFAULT_INCLUDE_LOBBY_STATS, false);
  assert.equal(incomeDisplay.parseIncludeLobbyStats("1"), true);
  assert.equal(incomeDisplay.parseIncludeLobbyStats("0"), false);
  assert.equal(incomeDisplay.parseIncludeLobbyStats(null), null);
  assert.equal(
    incomeDisplay.readIncludeLobbyStats({ getItem: () => null }),
    false,
  );
  assert.equal(
    incomeDisplay.readIncludeLobbyStats({ getItem: () => "1" }),
    true,
  );

  // Realtime & period lobby stripping
  const strippedRealtime = incomeDisplay.filterRealtimeWithoutLobby({
    totalDiamonds: 1500,
    totalIncome: 5.05,
    resourceTotalDiamonds: 1000,
    resourceTotalIncome: 3.4,
    lobbyTotalDiamonds: 500,
    lobbyTotalIncome: 1.65,
    orderCount: 12,
    incomeResourceCount: 2,
    items: [
      { source: "resource", diamonds: 1000, income: 3.4, orders: 7, ok: true },
      { source: "lobby", diamonds: 500, income: 1.65, orders: 5, ok: true },
    ],
  });
  assert.equal(strippedRealtime.totalDiamonds, 1000);
  assert.equal(strippedRealtime.lobbyTotalDiamonds, 0);
  assert.equal(strippedRealtime.orderCount, 7);
  assert.equal(strippedRealtime.items.length, 1);

  const strippedPeriod = incomeDisplay.filterPeriodWithoutLobby({
    totals: {
      flowDiamonds: 2500,
      flowIncome: 25,
      totalIncome: 15,
      netIncome: 13,
      incomeResourceCount: 3,
    },
    modules: [
      { source: "resource", flowDiamonds: 2000, flowIncome: 20, totalIncome: 13.35, netIncome: 11.35 },
      { source: "lobby", flowDiamonds: 500, flowIncome: 5, totalIncome: 1.65, netIncome: 1.65 },
    ],
  });
  assert.equal(strippedPeriod.totals.flowDiamonds, 2000);
  assert.equal(Math.round(strippedPeriod.totals.netIncome * 100), 1135);
  assert.equal(strippedPeriod.totals.incomeResourceCount, 2);
  assert.equal(strippedPeriod.modules.length, 1);

  // Release review elapsed & discount fold & recommend tag extraction
  const releaseTypes = await loadTsModule("../lib/mcdev-release-types.ts");
  assert.equal(releaseTypes.formatDiscountFold(80), "8折");
  assert.equal(releaseTypes.formatDiscountFold(85), "8.5折");

  const baseNow = Date.UTC(2026, 11, 3, 12, 0, 0); // 2026-12-03 20:00:00 +08:00
  assert.equal(
    releaseTypes.formatReviewElapsed(baseNow - 20_000, baseNow),
    "已审核 <1分钟",
  );
  assert.equal(
    releaseTypes.formatReviewElapsed(baseNow - 45 * 60_000, baseNow),
    "已审核 45分钟",
  );
  assert.equal(
    releaseTypes.formatReviewElapsed(baseNow - (3 * 60 + 18) * 60_000, baseNow),
    "已审核 3小时 18分钟",
  );
  assert.equal(
    releaseTypes.formatReviewElapsed(baseNow - (26 * 60 + 5) * 60_000, baseNow),
    "已审核 1天 2小时 5分钟",
  );

  const mockConsts = {
    recommendTags: {
      gameplay: [
        { id: 1, title: "解谜" },
        { id: 3, title: "战斗" },
      ],
      theme: [
        { id: 10, title: "现代" },
        { id: 11, title: "科幻" },
      ],
    },
  };
  assert.deepEqual(
    releaseTypes.extractRecommendTagIds({ label_type_list: [3, 10] }, mockConsts),
    [3, 10],
  );
  assert.deepEqual(
    releaseTypes.extractRecommendTagIds({ label_type: { "1": [3], "2": ["科幻"] } }, mockConsts),
    [3, 11],
  );
  assert.deepEqual(
    releaseTypes.extractRecommendTagIds({ label_type_list: "3, 10" }, mockConsts),
    [3, 10],
  );
  assert.deepEqual(
    releaseTypes.extractRecommendTagIds({ label_type_list: [{ label_id: 1 }, { title: "现代" }] }, mockConsts),
    [1, 10],
  );

  // Wiring checks: dark mode in IncomeSettings, no standalone ThemeToggle in Dashboard sidebar
  const [dashboardSrc, settingsSrc, releasePanelSrc, editorSrc] = await Promise.all([
    readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/income-settings.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/release-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/release-work-editor-modal.tsx", import.meta.url), "utf8"),
  ]);
  assert.doesNotMatch(dashboardSrc, /<ThemeToggle/);
  assert.match(settingsSrc, /深色模式/);
  assert.match(settingsSrc, /统计联大商品/);
  assert.match(releasePanelSrc, /formatReviewElapsed/);
  assert.match(releasePanelSrc, /已同步 PC/);
  assert.match(editorSrc, /同步至 PC 端/);
  assert.match(editorSrc, /formatDiscountFold/);
});

test("NetEase FilePicker upload URL resolver & PE update payload schema", async () => {
  const mailboxTypes = await loadTsModule("../lib/mcdev-mailbox-types.ts");
  const releaseTypes = await loadTsModule("../lib/mcdev-release-types.ts");
  const payloadMod = await loadTsModule("../lib/mcdev-release-payload.ts", {
    "./mcdev-mailbox-types": mailboxTypes,
    "./mcdev-release-types": releaseTypes,
  });

  // 1. Policy token routing: zip_package routes to pfp.ps.netease.com
  const policyJson = JSON.stringify({
    url: "https://pfp.ps.netease.com/x19/file/new/",
    expire: 1800000000,
  });
  const policyToken = `Policy deadbeef:${Buffer.from(policyJson, "utf8").toString("base64")}`;
  assert.equal(
    payloadMod.resolveNetEaseUploadUrl(policyToken),
    "https://pfp.ps.netease.com/x19/file/new/",
  );
  assert.equal(
    payloadMod.resolveNetEaseUploadUrl("invalid-token-no-colon"),
    payloadMod.DEFAULT_NETEASE_UPLOAD_URL,
  );

  // 2. Unwrap <textarea>...</textarea> receipt and parse url/filename
  const wrappedReceipt =
    '<textarea>{"url": "https://x19.fp.ps.netease.com/file/abc123", "md5": "00"}</textarea>';
  const cleanReceipt = payloadMod.extractFilePickerBody(wrappedReceipt);
  assert.equal(
    cleanReceipt,
    '{"url": "https://x19.fp.ps.netease.com/file/abc123", "md5": "00"}',
  );
  assert.equal(
    payloadMod.parseUploadUrlFromBody(wrappedReceipt),
    "https://x19.fp.ps.netease.com/file/abc123",
  );
  assert.equal(
    payloadMod.parseUploadUrlFromBody('{"filename": "x19/zip/demo.zip"}'),
    "x19/zip/demo.zip",
  );

  // 3. PE update payload matches WorkUpdateDTO (fixes params error)
  const rawDetail = {
    item_id: "4676709333899038797",
    item_name: "起床战争 Pro",
    item_version: "1.2",
    status: "online",
    online_time: "2026-01-01 00:00:00",
    pri_type: 1,
    sub_type: 102,
    label_type_list: [103, 202],
    mc_version: '["1.20"]',
    whitelist: '["10001"]',
    claim_item_enabled: 0,
    multi_tags: "",
    pre_review_video: "",
    subject_id: "",
    tags: [{ name: "PVP", source: 1 }],
    price_type: "diamond",
    price_rank: 3,
    price: 600,
    ios_price: 600,
    ios_price_type: "diamond",
    ios_jelly_id: "com.netease.mc.600",
    android_price: 600,
    android_price_type: "diamond",
    discount: [{ begin_at: 1767196800, end_at: 1767283199, discount: 80, vip_discount: 80, is_activity_discount: 0 }],
    dlc_info: { dlc_switch: false, dlc_type: "off", master: "{}", slave_list: "[]" },
    relate_item_id: 0,
    res: [{ res_id: 99, res_name: "old.zip", res_url: "old", cdn_url: "cdn", mc_version: ["1.20"], add_version: true }],
    channel: [{ channel_id: 1, channel_url: "https://old.png", version: 2, channel_required: true }],
    sync_pc_flag: true,
    sync_item_info: {
      item_id: "9999",
      item_name: "起床战争 Pro",
      status: "online",
      category: "comp",
      pri_type: 10,
      sub_type: 101,
      available_scope: "all",
      include_map: true,
      brief: "简介",
      info: "<p>PC详情</p>",
      tag: [12],
      channel: [{ channel_id: 3, channel_url: "https://pc3.png", version: null }],
    },
  };

  const mockConsts = {
    priTypes: [],
    subTypesByPriType: {},
    modSecondTypes: [],
    modVersions: [],
    recommendTags: { gameplay: [], theme: [] },
    lobbyTags: [],
    peImageChannels: [{ id: 1, title: "图标", width: 250, height: 250, version: 2, vipOnly: false }],
    itemTagLimit: 10,
    tags: [],
    pcPriTypes: [],
    pcSubTypesByPriType: {},
    pcAvailableScopes: [],
    pcTags: [],
    pcImageChannels: [{ id: 3, title: "PC封面", width: 992, height: 558, version: 5, vipOnly: false }],
  };

  const updated = payloadMod.buildUpdatePeWorkPayload({
    itemId: "4676709333899038797",
    rawDetail,
    consts: mockConsts,
    form: {
      itemName: "起床战争 Pro",
      priType: 1,
      subType: 102,
      modSecondType: 0,
      modVersion: "",
      recommendTags: [],
      tags: ["PVP", "床战"],
      brief: "简介",
      info: "<p>PE详情</p>",
      peGameIntroduction: "<p>PE详情</p>",
      updateSummary: "更新说明",
      currentChangeLog: "",
      activityDesc: "",
      isOriginal: true,
      isDomainServerItem: false,
      syncPcFlag: true,
      syncItem: {
        priType: 10,
        subType: 101,
        availableScope: "all",
        includeMap: true,
        brief: "PC新简介",
        info: "<p>PC新详情</p>",
        tags: [12],
        channels: [{ channelId: 3, version: 0, channelUrl: "https://pc3.png" }],
        weakOffline: false,
        weakOfflineReason: "",
      },
      peIsAddPlayPlan: false,
      mountCallEnabled: false,
      addVersion: true,
      weakOffline: false,
      weakOfflineReason: "",
      priceType: "diamond",
      priceRank: 3,
      price: 600,
      discounts: [{ percent: 80, beginDate: "2026-01-01", endDate: "2026-01-01", isActivityDiscount: false }],
      isRelatedMod: false,
      relatedIsMaster: true,
      relatedItemId: "",
      prerequisiteItems: [],
      lobby: {
        lobbyMinNum: 0,
        lobbyMaxNum: 0,
        lobbyForceMaxNum: 10,
        lobbyTags: [],
        isLobbyCompetitive: false,
        isAsymmetric: false,
        lobbyCamps: [],
        lobbyPlayerNum: 0,
        lobbyNormalMode: false,
        lobbyReconnectTime: 0,
      },
      resFile: {
        fileInfo: { body: cleanReceipt, file_type: "zip_package", sign: "sig123" },
        fileName: "new.zip",
        addVersion: true,
      },
      channels: [{ channelId: 1, version: 0, channelUrl: "https://old.png" }],
      videos: [],
      isCheckApply: false,
    },
  });

  // Read-only GET fields stripped
  assert.equal("status" in updated, false);
  assert.equal("online_time" in updated, false);
  assert.equal("whitelist" in updated, false);
  assert.equal("tags" in updated, false);
  // Normalized types
  assert.deepEqual(updated.mc_version, ["1.20"]);
  assert.deepEqual(updated.white_list, ["10001"]);
  assert.equal(updated.claim_item_enabled, false);
  assert.equal(updated.relate_item_id, 0);
  assert.equal("corp_proof_image" in updated, false);
  assert.equal("play_plan_expire_month" in updated, false);
  assert.equal(updated.play_plan_expire_time, 0);
  assert.equal(updated.subject_id, null);
  assert.equal(updated.multi_tags, "0");
  assert.equal(updated.pre_review_video, "{}");
  assert.equal(updated.ios_jelly_id, "com.netease.mc.600");
  assert.deepEqual(updated.dlc_info, {
    dlc_switch: false,
    dlc_type: "off",
    master: {},
    slave_list: [],
  });
  assert.deepEqual(updated.tag, [
    { name: "PVP", source: 1 },
    { name: "床战", source: 0 },
  ]);
  // Newly uploaded ZIP does NOT keep stale res_id/cdn_url
  assert.equal("res_id" in updated.res[0], false);
  assert.equal(updated.res[0].res_name, "new.zip");
  assert.deepEqual(updated.res[0].res_url, {
    body: cleanReceipt,
    file_type: "zip_package",
    sign: "sig123",
  });
  // PE channel stripped channel_required and kept version 2
  assert.equal("channel_required" in updated.channel[0], false);
  assert.equal(updated.channel[0].version, 2);
  // PC sync channel resolved authoritative version 5 from consts (never 0!) and stripped status
  assert.equal("status" in updated.sync_item_info, false);
  assert.equal(updated.sync_item_info.channel[0].version, 5);
  assert.equal(updated.sync_item_info.channel[0].channel_required, false);
  // Existing map label_type_list is preserved (never wiped to [])
  assert.deepEqual(updated.label_type_list, [103, 202]);

  // 4. apply_review payload omits conflict_notify_type when unset (never sends JSON null)
  const defaultApply = payloadMod.buildApplyReviewPayload({ reviewText: "  测试备注  " });
  assert.deepEqual(defaultApply, {
    apply_review_text: "测试备注",
    conflict_notify: 0,
    is_check_apply: false,
  });
  assert.equal("conflict_notify_type" in defaultApply, false);

  const conflictApply = payloadMod.buildApplyReviewPayload({
    reviewText: "模组提审",
    conflictNotifyType: [1],
  });
  assert.deepEqual(conflictApply, {
    apply_review_text: "模组提审",
    conflict_notify: 1,
    conflict_notify_type: [1],
    is_check_apply: false,
  });
});

test("Community reply extraction & persistence merge handle NetEase comment/feedback schemas", async () => {
  const fmt = await loadTsModule("../app/mcdev/formatters.ts", {
    "./types": {},
  });

  // Comment: NetEase returns developer_reply newest-first ([latest, ..., first]),
  // so extractCommunityReplies restores chronological order (首次 -> 再次)
  const commentRecord = {
    commented_num: 2,
    developer_reply: [
      { comment: "新版本已修复，请更新体验" },
      { comment: "感谢反馈，已定位问题" },
    ],
  };
  assert.equal(fmt.readReplyFlag(commentRecord), true);
  assert.deepEqual(fmt.extractCommunityReplies(commentRecord), [
    "感谢反馈，已定位问题",
    "新版本已修复，请更新体验",
  ]);

  // Comment with explicit timestamps sorts oldest -> newest regardless of array order
  const timedCommentRecord = {
    commented_num: 2,
    developer_reply: [
      { comment: "第二次回复", publish_time: "2026-12-03 23:10:00" },
      { comment: "第一次回复", publish_time: "2026-12-03 22:00:00" },
    ],
  };
  assert.deepEqual(fmt.extractCommunityReplies(timedCommentRecord), [
    "第一次回复",
    "第二次回复",
  ]);

  // Feedback: reply + reply_again
  const feedbackRecord = {
    reply: "您好，我们已收到反馈",
    reply_again: "补丁已上线，欢迎再试",
  };
  assert.equal(fmt.readReplyFlag(feedbackRecord), true);
  assert.deepEqual(fmt.extractCommunityReplies(feedbackRecord), [
    "您好，我们已收到反馈",
    "补丁已上线，欢迎再试",
  ]);

  // Unreplied record
  assert.equal(fmt.readReplyFlag({ commented_num: 0, developer_reply: [] }), false);
  assert.deepEqual(fmt.extractCommunityReplies({ commented_num: 0, developer_reply: [] }), []);

  // Merge server + local replies without duplicates
  assert.deepEqual(
    fmt.mergeCommunityReplies(
      ["感谢反馈，已定位问题"],
      ["感谢反馈，已定位问题", "刚刚补充的二次回复"],
    ),
    ["感谢反馈，已定位问题", "刚刚补充的二次回复"],
  );
});

test("release work editor confirms review note before save-and-apply-review", async () => {
  const src = await readFile(
    new URL("../app/components/release-work-editor-modal.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /onClick=\{openReviewConfirm\}/);
  assert.match(src, /确认保存并提审/);
  assert.match(src, /提审说明（给审核员查看，选填）/);
  assert.match(src, /handleSubmit\("apply_review",\s*reviewNoteDraft\)/);
  assert.match(src, /mailbox-backdrop is-nested/);
  assert.doesNotMatch(src, /setReviewNoteDraft\([^)]*updateSummary/);
  assert.doesNotMatch(src, /setReviewNoteDraft\([^)]*currentChangeLog/);
});

test("lobby goods helpers build NetEase goods/pe payload and sidebar exposes 联大商品", async () => {
  const mod = await loadTsModule("../lib/mcdev-lobby-goods.ts");

  assert.equal(mod.formatLobbyChargeType("multiplayer world commodity"), "多人玩法商品");
  assert.equal(mod.formatLobbyPriceType("nosale"), "非卖品");
  assert.equal(mod.formatLobbyPurchaseLimit(-1), "不限次数");
  assert.equal(mod.formatLobbyPurchaseLimit(3), "限购 3 次");
  assert.deepEqual(mod.getLobbyGoodRowActions({ status: "init", rejectMsg: "" }), [
    "edit",
    "reviewing",
    "self_test",
  ]);
  assert.deepEqual(mod.getLobbyGoodRowActions({ status: "online", rejectMsg: "" }), [
    "offline",
    "update",
    "view",
  ]);

  const validForm = {
    name: "经验双倍卡",
    brief: "局内经验翻倍 30 分钟",
    command: "give_buff exp_2x 1800",
    price: 120,
    priceType: "diamond",
    purchaseLimit: -1,
    purchaseScene: [2, 1],
    groupId: "g-1",
    chargeType: "multiplayer world commodity",
    chargeDesc: "局内增益道具",
    info: "购买后立即生效",
    mallImage: {
      fileInfo: { body: '{"url":"https://img.test/a.png"}', file_type: "image", sign: "sig-1" },
      title: "cover.png",
    },
  };
  assert.equal(mod.validateLobbyGoodForm(validForm, { isCreate: true }), "");
  const payload = mod.buildLobbyGoodPayload(validForm);
  assert.equal(payload.name, "经验双倍卡");
  assert.equal(payload.price, 120);
  assert.equal(payload.price_type, "diamond");
  assert.deepEqual(payload.purchase_scene, [2, 1]);
  assert.equal(payload.mall_image.title, "cover.png");
  assert.equal(payload.mall_image.sign, "sig-1");
  assert.equal(payload.slider1, undefined);

  // Free good forces price 0 and omits mall_image when unchanged on edit
  const freePayload = mod.buildLobbyGoodPayload({
    ...validForm,
    priceType: "free",
    price: 500,
    mallImage: null,
  });
  assert.equal(freePayload.price, 0);
  assert.equal("mall_image" in freePayload, false);

  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "online", weakOffline: false, totalCount: 5 }), true);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "reviewing", weakOffline: false, totalCount: 1 }), true);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "updating", weakOffline: false, totalCount: 2 }), true);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "testing", weakOffline: false, totalCount: 3 }), true);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "test_passed", weakOffline: false, totalCount: 1 }), true);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "online", weakOffline: false, totalCount: 0 }), false);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "testing", weakOffline: false, totalCount: 0 }), false);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "online", weakOffline: true, totalCount: 5 }), false);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "offline", weakOffline: false, totalCount: 5 }), false);
  assert.equal(mod.isActiveLobbySummaryWork({ workStatus: "draft", weakOffline: false, totalCount: 5 }), false);
  assert.equal(mod.normalizeLobbyGoodStatus("submitted"), "submitted");
  assert.equal(mod.getLobbyGoodStatusMeta("submitted").label, "已上架");
  assert.equal(mod.normalizeLobbyGoodStatus("", true), "online");
  assert.equal(mod.normalizeLobbyGoodStatus("", false), "unknown");

  const sortedWorks = mod.sortLobbySummaryByDateDesc([
    { itemId: "100", sortTimestampMs: 1700000000000 },
    { itemId: "300", sortTimestampMs: 1720000000000 },
    { itemId: "200", sortTimestampMs: 1720000000000 },
  ]);
  assert.deepEqual(
    sortedWorks.map((w) => w.itemId),
    ["300", "200", "100"],
  );

  const [dashboard, apiRoute, panelSrc] = await Promise.all([
    readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/lobby-goods/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/lobby-goods-panel.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(dashboard, /id: "lobby-goods"/);
  assert.match(dashboard, /title: "联大商品"/);
  assert.match(dashboard, /<LobbyGoodsPanel active=\{activeSection === "lobby-goods"\} \/>/);
  assert.match(apiRoute, /goods\/pe\/summary/);
  assert.match(apiRoute, /goods\/pe\/\$\{itemId\}\/show-window/);
  assert.match(apiRoute, /goods\/pe\/\$\{itemId\}\/groups\//);
  assert.match(apiRoute, /goods\/pe\/\$\{itemId\}\/gid\/\$\{goodId\}/);
  assert.doesNotMatch(panelSrc, /lobby-goods-kpi-row/);
  assert.match(panelSrc, /useState<"active" \| "all">\("active"\)/);
  assert.match(panelSrc, /payload\.file \|\| payload\.uploaded/);
  assert.match(panelSrc, /ImageCropperModal/);

  const editorSrc = await readFile(
    new URL("../app/components/release-work-editor-modal.tsx", import.meta.url),
    "utf8",
  );
  assert.match(editorSrc, /ImageCropperModal/);
});

test("square work rankings parse NetEase boards and render at overview bottom", async () => {
  const mod = await loadTsModule("../lib/mcdev-square-rank.ts");

  assert.deepEqual(
    mod.getSquareRankCategories("pe_sell").map((c) => c.id),
    [2, 1, 3, 6],
  );
  assert.deepEqual(
    mod.getSquareRankCategories("pc_download").map((c) => c.id),
    [3, 5, 4, 11],
  );
  assert.deepEqual(mod.getSquareRankCategories("hot_search"), []);

  const standard = mod.parseSquareRankItems("pe_sell", [
    { rank: 1, item_name: "起床战争Pro", item_id: "1001", rank_change: -3 },
    { rank: 2, item_name: "空岛生存", item_id: "1002", rank_change: 2 },
    { rank: 3, item_name: "惊变百天", item_id: "1003", rank_change: 0 },
  ]);
  assert.equal(standard[0].change, "up");
  assert.equal(standard[0].changeDelta, 3);
  assert.equal(standard[1].change, "down");
  assert.equal(standard[1].changeDelta, 2);
  assert.equal(standard[2].change, "same");

  const peHot = mod.parseSquareRankItems("pe_hot", [
    { score_rank: 1, res_name: "热门模组A", icon_url: "https://img.test/a.png" },
  ]);
  assert.equal(peHot[0].rank, 1);
  assert.equal(peHot[0].title, "热门模组A");
  assert.equal(peHot[0].iconUrl, "https://img.test/a.png");

  const hotSearch = mod.parseSquareRankItems("hot_search", [
    { rank: 1, content: "起床战争", hot_search_value: 0.876 },
  ]);
  assert.equal(hotSearch[0].title, "起床战争");
  assert.equal(hotSearch[0].hotScore, "87.6");

  const [dashboard, rankRoute] = await Promise.all([
    readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/square-rank/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(dashboard, /<SquareRankPanel[\s\S]*active=\{activeSection === "overview"\}/);
  assert.match(rankRoute, /square\/rank_list\//);
  assert.match(rankRoute, /square\/us_rank_list\//);
});

test("work activity and account center helpers and dashboard wiring work cleanly", async () => {
  const [actMod, accMod] = await Promise.all([
    loadTsModule("../lib/mcdev-work-activity.ts"),
    loadTsModule("../lib/mcdev-account.ts"),
  ]);

  assert.equal(actMod.formatCandidatePrice("diamond", 300), "300 钻石");
  assert.equal(actMod.formatCandidatePrice("free", 0), "免费");
  const joinPayload = actMod.buildWorkActivityJoinPayload({
    itemId: "4690886953747314628",
    applyIntro: "<p>起床战争精选玩法</p>",
    images: [{ body: '{"url":"https://img.test/1.png"}', file_type: "image", sign: "s1" }],
    video: {
      fileInfo: { body: '{"url":"https://vid.test/1.mp4","fsize":4096}', file_type: "video", sign: "s2" },
      size: 1000,
    },
  });
  assert.equal(joinPayload.item_id, "4690886953747314628");
  assert.equal(joinPayload.image_list.length, 1);
  assert.equal(joinPayload.video_info_list[0].size, 4096);

  assert.equal(accMod.maskSensitiveValue("6222021234567890123", 4, 4), "6222********0123");
  assert.equal(accMod.getIncomeSettlementStatusMeta("pay_success").label, "已打款");
  assert.equal(accMod.getIncomeSettlementStatusMeta("applying").label, "结算中");
  assert.equal(accMod.buildSettlementSteps(4, "pay_success").every((s) => s.state === "done"), true);
  const parsedRows = accMod.parseIncomeSettlementRows([
    { _id: "inc-1", data_month: "2026-10", platform: "pe", total_diamond: 100000, tax_income: 280, status: "pay_success" },
    { _id: "inc-2", data_month: "2026-11", platform: "pe", total_diamond: 150000, tax_income: 420, status: "applying" },
  ]);
  assert.deepEqual(parsedRows.map((r) => r.dataMonth), ["2026-11", "2026-10"]);

  const [dashboard, actRoute, accRoute] = await Promise.all([
    readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/work-activity/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/api/mcdev/account/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(dashboard, /id: "work-activity"/);
  assert.match(dashboard, /title: "作品活动"/);
  assert.match(dashboard, /<WorkActivityPanel active=\{activeSection === "work-activity"\} \/>/);
  assert.match(dashboard, /onClick=\{\(\) => setIsAccountCenterOpen\(true\)\}/);
  assert.match(dashboard, /<AccountCenterModal/);
  assert.match(actRoute, /activities\/pe-review-activities\//);
  assert.match(accRoute, /incomes\/apply/);
});

test("official native login window helper and one-click cookie reader wire cleanly", async () => {
  const helper = await loadTsModule("../lib/official-login-helper.ts");

  assert.equal(helper.isLoopbackHostname("localhost"), true);
  assert.equal(helper.isLoopbackHostname("127.0.0.1"), true);
  assert.equal(helper.isLoopbackHostname("::1"), true);
  assert.equal(helper.isLoopbackHostname("evil.example.com"), false);

  assert.equal(
    helper.isLoopbackRequest(new Request("http://localhost:3000/api/session/official-login", {
      headers: { origin: "http://localhost:3000" },
    })),
    true,
  );
  assert.equal(
    helper.isLoopbackRequest(new Request("http://localhost:3000/api/session/official-login", {
      headers: { origin: "https://evil.example.com" },
    })),
    false,
  );

  const parsed = helper.parseOfficialLoginHelperOutput(
    'some log line\n{"ok":true,"ntesSess":"abc123","source":"webview"}\n',
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.ntesSess, "abc123");
  assert.equal(parsed.source, "webview");

  const cap = helper.getOfficialLoginCapability();
  if (process.platform === "darwin") {
    assert.equal(cap.supported, true);
  }

  // Verify Windows Edge/Chrome official login capability & NetEase cookie extraction
  const winCap = helper.getOfficialLoginCapability(process.cwd(), {
    platform: "win32",
    arch: "x64",
    env: {
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      ProgramFiles: "C:\\Program Files",
      LOCALAPPDATA: "C:\\Users\\Test\\AppData\\Local",
    },
    fileExists: (target) => target.endsWith("msedge.exe"),
  });
  assert.equal(winCap.supported, true);
  assert.equal(winCap.engine, "chromium-cdp");
  assert.match(String(winCap.browserPath), /msedge\.exe$/);

  const extracted = helper.extractNetEaseCookies([
    { name: "NTES_SESS", value: "short", domain: ".163.com" },
    { name: "NTES_SESS", value: "long_valid_token_value", domain: "mcdev.webapp.163.com" },
    { name: "P_INFO", value: "demo@163.com", domain: ".163.com" },
    { name: "OTHER", value: "ignored", domain: "example.com" },
  ]);
  assert.equal(extracted.ntesSess, "long_valid_token_value");
  assert.match(extracted.cookieHeader, /NTES_SESS=long_valid_token_value/);
  assert.doesNotMatch(extracted.cookieHeader, /OTHER=/);

  const [authGateSrc, routeSrc, pageSrc, dashSrc, chunkerPanelSrc, installEnvSrc] = await Promise.all([
    readFile(new URL("../app/components/auth-gate.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/session/official-login/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/chunker-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/chunker/install-env/route.ts", import.meta.url), "utf8"),
  ]);
  assert.match(chunkerPanelSrc, /\/api\/chunker\/install-env/);
  assert.match(chunkerPanelSrc, /一键自动下载环境引擎/);
  assert.match(installEnvSrc, /api\.adoptium\.net/);
  assert.match(installEnvSrc, /HiveGamesOSS\/Chunker/);
  assert.match(authGateSrc, /账号密码登录/);
  assert.match(authGateSrc, /打开网易官方登录窗口/);
  assert.match(authGateSrc, /一键读取官方平台 Cookie/);
  assert.match(authGateSrc, /不登录，仅使用本地杂项工具/);
  assert.match(routeSrc, /isLoopbackRequest/);
  assert.match(routeSrc, /action === "read_cookie"/);
  assert.match(routeSrc, /action === "quick_login"/);
  assert.match(pageSrc, /guestToolsOnly=\{!sessionUser && guestToolsMode\}/);
  assert.match(dashSrc, /guestToolsOnly = false/);
});

test("Four-festival easter-egg decor (Christmas/Halloween/Spring/Mid-Autumn) wires cleanly", async () => {
  // Legacy Christmas module stays compatible
  const legacyMod = await loadTsModule("../lib/christmas-decor.ts");
  assert.deepEqual(legacyMod.parseChristmasDecor(null), legacyMod.DEFAULT_CHRISTMAS_DECOR);
  assert.equal(legacyMod.DEFAULT_CHRISTMAS_DECOR.enabled, false);
  assert.equal(legacyMod.DEFAULT_CHRISTMAS_DECOR.music, false);

  // Unified 4-festival module
  const festMod = await loadTsModule("../lib/festival-decor.ts");
  assert.deepEqual(festMod.parseFestivalDecor(null), festMod.DEFAULT_FESTIVAL_DECOR);
  assert.equal(festMod.DEFAULT_FESTIVAL_DECOR.enabled, false);
  assert.equal(festMod.DEFAULT_FESTIVAL_DECOR.theme, "christmas");
  assert.equal(festMod.DEFAULT_FESTIVAL_DECOR.music, false);
  assert.deepEqual(
    festMod.FESTIVAL_THEMES.map((t) => t.id),
    ["christmas", "halloween", "spring_festival", "mid_autumn"],
  );
  for (const theme of festMod.FESTIVAL_THEMES) {
    assert.ok(theme.name && theme.shortName && theme.tagline && theme.summonLabel);
    assert.ok(theme.toggleLabels.particles && theme.toggleLabels.topDecor && theme.toggleLabels.bottomDecor);
    assert.ok(theme.toggleLabels.cornerDecor && theme.toggleLabels.flyby && theme.toggleLabels.music);
    assert.ok(theme.densityLabels.light && theme.densityLabels.medium && theme.densityLabels.heavy);
  }

  const halloween = festMod.parseFestivalDecor(
    JSON.stringify({ enabled: true, theme: "halloween", density: "heavy", flyby: false, music: true }),
  );
  assert.equal(halloween.enabled, true);
  assert.equal(halloween.theme, "halloween");
  assert.equal(halloween.density, "heavy");
  assert.equal(halloween.flyby, false);
  assert.equal(halloween.music, true);
  assert.equal(halloween.topDecor, true);

  // Invalid theme & density fall back cleanly
  const fallback = festMod.parseFestivalDecor(
    JSON.stringify({ enabled: true, theme: "mars_day", density: "blizzard" }),
  );
  assert.equal(fallback.theme, "christmas");
  assert.equal(fallback.density, "medium");

  // Legacy luoyue_christmas_decor_v1 storage auto-migrates
  const migrated = festMod.readFestivalDecor({
    getItem: (key) =>
      key === festMod.LEGACY_CHRISTMAS_DECOR_KEY
        ? JSON.stringify({
            enabled: true,
            snowfall: false,
            garland: false,
            snowPile: true,
            tree: false,
            santa: false,
            music: true,
            density: "light",
          })
        : null,
  });
  assert.equal(migrated.enabled, true);
  assert.equal(migrated.theme, "christmas");
  assert.equal(migrated.particles, false);
  assert.equal(migrated.topDecor, false);
  assert.equal(migrated.bottomDecor, true);
  assert.equal(migrated.cornerDecor, false);
  assert.equal(migrated.flyby, false);
  assert.equal(migrated.music, true);
  assert.equal(migrated.density, "light");

  const [settingsSrc, pageSrc, overlaySrc] = await Promise.all([
    readFile(new URL("../app/income-settings.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/festival-overlay.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(settingsSrc, /基本功能/);
  assert.match(settingsSrc, /界面外观/);
  assert.match(settingsSrc, /节日彩蛋/);
  assert.match(settingsSrc, /杂项信息/);
  assert.match(settingsSrc, /落月 \/ 小阮/);
  assert.match(settingsSrc, /落月_Luoyue/);
  assert.match(settingsSrc, /yueluo865-bit/);
  assert.match(settingsSrc, /开启节日装饰效果/);
  assert.match(settingsSrc, /选择节日主题/);
  assert.match(settingsSrc, /summonFestivalFlyby/);
  assert.match(pageSrc, /FestivalOverlay/);
  assert.match(overlaySrc, /halloween/);
  assert.match(overlaySrc, /spring_festival/);
  assert.match(overlaySrc, /mid_autumn/);
  assert.match(overlaySrc, /drawTopDecor/);
  assert.match(overlaySrc, /drawFlyby/);
});

test("Resource detail modal, sanitizer, gallery, stats, and gated entry points wire cleanly", async () => {
  const mod = await loadTsModule("../lib/mcdev-resource-detail.ts");

  // 1. Rich-text HTML sanitizer preserves safe colors/highlights and strips XSS
  const safeHtml = mod.sanitizeResourceIntroHtml(
    '<p><span style="color:#fff;background-color:#7e22ce;background-image:url(https://evil.test)">珂朵莉的花雨庭</span></p><script>alert(1)</script><img src="https://cdn.example/a.png" onclick="hack()">',
  );
  assert.match(safeHtml, /background-color:\s*#7e22ce/);
  assert.match(safeHtml, /color:\s*#fff/);
  assert.doesNotMatch(safeHtml, /<script/i);
  assert.doesNotMatch(safeHtml, /onclick=/i);
  assert.doesNotMatch(safeHtml, /evil\.test/i);

  // Minecraft § color code rendering in plain text
  const mcHtml = mod.sanitizeResourceIntroHtml("§5§l珂朵莉起床战争§r\n> 房主任意选择模式");
  assert.match(mcHtml, /color:\s*#7e22ce/);
  assert.match(mcHtml, /font-weight:\s*700/);
  assert.match(mcHtml, /<blockquote>房主任意选择模式<\/blockquote>/);

  // 2. Gallery deduplication, square icon selection, and wide-first ordering
  const gal = mod.collectResourceGallery(
    { icon_url: "https://cdn.example/icon.png" },
    [
      { channelId: 1, channelUrl: "https://cdn.example/icon.png", version: 1 },
      { channelId: 2, channelUrl: "https://cdn.example/wide1.png", version: 1 },
      { channelId: 3, channelUrl: "https://cdn.example/wide2.png", version: 1 },
      { channelId: 7, channelUrl: "https://cdn.example/video-cover.png", version: 1 },
    ],
    [
      { id: 1, title: "正方形图标", width: 256, height: 256, version: 1, vipOnly: false },
      { id: 2, title: "横版展示1", width: 1280, height: 720, version: 1, vipOnly: false },
      { id: 3, title: "横版展示2", width: 1280, height: 720, version: 1, vipOnly: false },
    ],
  );
  assert.equal(gal.iconUrl, "https://cdn.example/icon.png");
  assert.equal(gal.galleryImages.length, 3);
  assert.equal(gal.galleryImages[0].url, "https://cdn.example/wide1.png");
  assert.ok(!gal.galleryImages.some((g) => g.url.includes("video-cover")));

  // 3. Comment filtering & rating/download stats aggregation
  const filtered = mod.filterRecordsForResource(
    [
      { iid: "4691598220264555643", res_name: "花雨庭", stars: 5 },
      { iid: "999999", res_name: "其他作品", stars: 1 },
      { res_name: "花雨庭", stars: 4 },
    ],
    "4691598220264555643",
    "花雨庭",
  );
  assert.equal(filtered.length, 2);

  const stats = mod.computeResourceStats({
    raw: {},
    comments: [
      { id: "1", nickname: "A", content: "好", stars: 5, publishTime: "", replies: [], replyCount: 0, hasReply: false },
      { id: "2", nickname: "B", content: "赞", stars: 5, publishTime: "", replies: [], replyCount: 0, hasReply: false },
      { id: "3", nickname: "C", content: "不错", stars: 4, publishTime: "", replies: [], replyCount: 0, hasReply: false },
    ],
    analytics: {
      totalDownloads: 29,
      totalPurchases: 12,
      totalFans: 5,
      averageStars: null,
      startDate: "2026-01-01",
      endDate: "2026-12-04",
      daysCount: 30,
    },
  });
  assert.equal(stats.totalDownloads, 29);
  assert.equal(stats.downloadsSource, "analytics");
  assert.equal(stats.averageRating, 4.7);
  assert.equal(stats.ratingCount, 3);
  assert.equal(stats.commentCount, 3);
  assert.equal(stats.ratingBreakdown[5], 2);
  assert.equal(stats.ratingBreakdown[4], 1);

  // 4. Wiring assertions: SquareRank clickable, ReleasePanel gated behind previewMode, LobbyGoods untouched
  const [routeSrc, modalSrc, rankSrc, releaseSrc, lobbySrc] = await Promise.all([
    readFile(new URL("../app/api/mcdev/resource-detail/route.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/resource-detail-modal.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/square-rank-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/release-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/lobby-goods-panel.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(routeSrc, /data_analysis\/day_detail\//);
  assert.match(routeSrc, /Math\.max\(maxDownloads,\s*dl\)/);
  assert.match(routeSrc, /fuzzy_key:\s*itemId/);
  assert.match(modalSrc, /组件码/);
  assert.match(modalSrc, /资源介绍/);
  assert.match(modalSrc, /评论与评分/);
  assert.doesNotMatch(modalSrc, /编辑 \/ 换包/);
  assert.doesNotMatch(rankSrc, /ResourceDetailModal/);
  assert.match(releaseSrc, /ResourceDetailModal/);
  assert.match(releaseSrc, /const \[previewMode, setPreviewMode\] = useState\(false\)/);
  assert.match(releaseSrc, /!previewMode \?/);
  assert.match(releaseSrc, /退出预览/);
  assert.doesNotMatch(lobbySrc, /ResourceDetailModal/);
});

test("Cache cleaner safely clears root caches and truncates logs without touching user outputs", async () => {
  const { stat: fsStat } = await import("node:fs/promises");
  const cacheRoute = await loadTsModule("../app/api/system/cache/route.ts", {
    "../../mcdev/_lib": { hasLocalToolAccess: () => true, json: (d) => d },
  });
  const sandbox = path.join(os.tmpdir(), `luoyue-cache-test-${Date.now()}`);
  await mkdir(path.join(sandbox, ".vinext"), { recursive: true });
  await mkdir(path.join(sandbox, ".cache"), { recursive: true });
  await mkdir(path.join(sandbox, "outputs"), { recursive: true });
  await writeFile(path.join(sandbox, ".vinext", "dummy.bin"), Buffer.alloc(4096, 1));
  await writeFile(path.join(sandbox, ".cache", "temp.dat"), Buffer.alloc(2048, 2));
  await writeFile(path.join(sandbox, "AUTO-Luoyue.log"), "hello log line\n".repeat(100));
  await writeFile(path.join(sandbox, "outputs", "keep-me.zip"), "USER_WORK");

  try {
    const before = await cacheRoute.scanCacheBuckets(sandbox);
    const buildBucket = before.items.find((i) => i.id === "root-build-cache");
    const logBucket = before.items.find((i) => i.id === "root-logs");
    assert.ok(buildBucket && buildBucket.bytes >= 6144);
    assert.ok(logBucket && logBucket.bytes > 0);

    const cleared = await cacheRoute.clearCacheBuckets(sandbox, ["root-build-cache", "root-logs"]);
    assert.ok(cleared.freedBytes >= 6144);

    // Build caches removed, log file still exists with 0 bytes (inode preserved), user outputs untouched.
    const logStat = await fsStat(path.join(sandbox, "AUTO-Luoyue.log"));
    assert.equal(logStat.size, 0);
    const keepText = await readFile(path.join(sandbox, "outputs", "keep-me.zip"), "utf8");
    assert.equal(keepText, "USER_WORK");
  } finally {
    await rm(sandbox, { recursive: true, force: true }).catch(() => {});
  }
});

test("Material Studio live FFmpeg engine resizes NetEase images, trims and transcodes videos, and wires UI", async () => {
  const { execFileSync } = await import("node:child_process");
  const mediaTypes = await loadTsModule("../lib/media-studio-types.ts");
  const mediaEngine = await loadTsModule("../app/api/media/_engine.ts", {
    "../../../lib/media-studio-types": mediaTypes,
  });

  const status = await mediaEngine.getMediaEngineStatus(true);
  assert.equal(status.available, true, "Bundled FFmpeg binary should be available in .runtime/ffmpeg");

  const tempDir = path.join(os.tmpdir(), `luoyue-media-e2e-${Date.now()}`);
  await mkdir(tempDir, { recursive: true });
  try {
    // 1. Generate a real 1280x720 PNG image and run NetEase 1000x1000 Icon preset
    const sampleImgPath = path.join(tempDir, "sample.png");
    execFileSync(status.ffmpegPath, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=1",
      "-frames:v", "1", sampleImgPath,
    ]);
    const imgBuf = await readFile(sampleImgPath);
    const imgResult = await mediaEngine.runMediaAdjustJob({
      fileName: "sample.png",
      mimeType: "image/png",
      buffer: imgBuf,
      options: {
        kind: "image",
        presetId: "netease-icon-1000",
        format: "png",
        width: 1000,
        height: 1000,
        fit: "cover",
        padColor: "#000000",
        quality: 92,
        maxSizeMB: 2,
        videoCodec: "libx264",
        audioCodec: "aac",
        fps: null,
        crf: 23,
        trimStartSec: null,
        trimEndSec: null,
      },
    });
    assert.equal(imgResult.after.width, 1000);
    assert.equal(imgResult.after.height, 1000);
    assert.equal(imgResult.compliance.passed, true);
    const storedImg = await mediaEngine.getStoredMediaJob(imgResult.jobId);
    assert.ok(storedImg && storedImg.sizeBytes > 0);
    await rm(storedImg.workDir, { recursive: true, force: true }).catch(() => {});

    // 2. Generate a real 3s MP4 video with audio and test 1.5s trim + 720p H.264+AAC NetEase preset
    const sampleVidPath = path.join(tempDir, "sample.mp4");
    execFileSync(status.ffmpegPath, [
      "-y", "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "testsrc=duration=3:size=640x480:rate=25",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=3",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", sampleVidPath,
    ]);
    const vidBuf = await readFile(sampleVidPath);
    const vidResult = await mediaEngine.runMediaAdjustJob({
      fileName: "sample.mp4",
      mimeType: "video/mp4",
      buffer: vidBuf,
      options: {
        kind: "video",
        presetId: "netease-video-720p",
        format: "mp4",
        width: 1280,
        height: 720,
        fit: "pad",
        padColor: "#000000",
        quality: 90,
        maxSizeMB: 30,
        videoCodec: "libx264",
        audioCodec: "aac",
        fps: 30,
        crf: 23,
        trimStartSec: 0.5,
        trimEndSec: 2.0,
      },
    });
    assert.equal(vidResult.after.width, 1280);
    assert.equal(vidResult.after.height, 720);
    assert.equal(vidResult.after.videoCodec, "h264");
    assert.equal(vidResult.after.audioCodec, "aac");
    assert.ok(vidResult.after.durationSec >= 1.2 && vidResult.after.durationSec <= 1.9, `expected ~1.5s, got ${vidResult.after.durationSec}`);
    assert.equal(vidResult.compliance.passed, true);
    const storedVid = await mediaEngine.getStoredMediaJob(vidResult.jobId);
    assert.ok(storedVid && storedVid.sizeBytes > 0);
    await rm(storedVid.workDir, { recursive: true, force: true }).catch(() => {});
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }

  // 3. UI & Default title wiring assertions
  const [dashboardSrc, widgetsSrc, settingsSrc, mediaPanelSrc, chunkerCss] = await Promise.all([
    readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/dashboard-widgets.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/income-settings.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/media-studio-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/styles/chunker.css", import.meta.url), "utf8"),
  ]);
  assert.match(dashboardSrc, /id: "media-studio"/);
  assert.match(dashboardSrc, /title: "素材调整"/);
  assert.match(dashboardSrc, /<MediaStudioPanel active=\{activeSection === "media-studio"\} \/>/);
  assert.match(widgetsSrc, /🌙 RUAN DEV🌙/);
  assert.match(chunkerCss, /\.platform-name-display \.platform-name-viewport\s*\{[\s\S]*?justify-content:\s*center;/);
  assert.match(chunkerCss, /\.platform-name-display \.platform-name-marquee-track\s*\{[\s\S]*?flex:\s*0 0 auto;[\s\S]*?min-width:\s*max-content;/);
  assert.match(settingsSrc, /\/api\/system\/cache/);
  assert.match(settingsSrc, /settings-menu-sidebar/);
  assert.match(mediaPanelSrc, /视频时间裁剪/);
  assert.match(mediaPanelSrc, /网易官方一键规范/);
});

