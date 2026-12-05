import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { gzipSync } from "node:zlib";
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
const chunkerTypes = await loadTsModule("../lib/chunker-types.ts");
const chunkerEngine = await loadTsModule("../app/api/chunker/_engine.ts", {
  "../../../lib/chunker-types": chunkerTypes,
  "../../../lib/platform-runtime": platformRuntime,
});

const {
  buildPruningListPayload,
  DEFAULT_CHUNKER_WRITERS,
  formatByteSize,
  isBedrockWriterId,
  isModernChunkerVersion,
  normalizeDimensionMapping,
  parseBiomeMappingsJson,
  parseBlockMappingsJson,
  parseCustomDimensionsJson,
  pickSuggestedTargetWriter,
  translateChunkerState,
} = chunkerTypes;

const {
  getJobDownloadInfo,
  getJobStatus,
  inspectWorldInput,
  resolveChunkerEnvironment,
  sanitizeFileName,
  startConversionJob,
} = chunkerEngine;

function buildMinimalJavaLevelDat(worldName = "ChunkerSmokeTest") {
  const chunks = [];
  const pushU8 = (v) => chunks.push(Buffer.from([v & 0xff]));
  const pushI16 = (v) => {
    const b = Buffer.alloc(2);
    b.writeInt16BE(v, 0);
    chunks.push(b);
  };
  const pushI32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(v, 0);
    chunks.push(b);
  };
  const pushI64 = (v) => {
    const b = Buffer.alloc(8);
    b.writeBigInt64BE(BigInt(v), 0);
    chunks.push(b);
  };
  const pushStr = (s) => {
    const buf = Buffer.from(s, "utf8");
    pushI16(buf.length);
    chunks.push(buf);
  };
  const pushTagHeader = (type, name) => {
    pushU8(type);
    pushStr(name);
  };

  pushTagHeader(10, "");
  pushTagHeader(10, "Data");
  pushTagHeader(3, "DataVersion");
  pushI32(3700);
  pushTagHeader(3, "version");
  pushI32(19133);
  pushTagHeader(8, "LevelName");
  pushStr(worldName);
  pushTagHeader(3, "GameType");
  pushI32(1);
  pushTagHeader(1, "Difficulty");
  pushU8(2);
  pushTagHeader(1, "allowCommands");
  pushU8(1);
  pushTagHeader(4, "Time");
  pushI64(1200);
  pushTagHeader(4, "DayTime");
  pushI64(1200);
  pushTagHeader(3, "SpawnX");
  pushI32(0);
  pushTagHeader(3, "SpawnY");
  pushI32(64);
  pushTagHeader(3, "SpawnZ");
  pushI32(0);
  pushTagHeader(10, "Version");
  pushTagHeader(3, "Id");
  pushI32(3700);
  pushTagHeader(8, "Name");
  pushStr("1.20.4");
  pushU8(0);
  pushU8(0);
  pushU8(0);

  return gzipSync(Buffer.concat(chunks));
}

test("sidebar registers 其他功能 section and wires Chunker, SelfTest, and Cube3DText without redundant pills", async () => {
  const [dashboard, chunkerPanel, selftestPanel, globalsCss] = await Promise.all([
    readFile(new URL("../app/components/dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/chunker-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/selftest-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/globals.css", import.meta.url), "utf8"),
  ]);

  assert.match(dashboard, /发布管理/);
  assert.match(dashboard, /id: "release-manage"/);
  assert.match(dashboard, /title: "资源发布"/);
  assert.match(dashboard, /其他功能/);
  assert.match(dashboard, /id: "chunker"/);
  assert.match(dashboard, /title: "存档转换"/);
  assert.match(dashboard, /id: "selftest"/);
  assert.match(dashboard, /title: "自测打包"/);
  assert.match(dashboard, /id: "cube-3d-text"/);
  assert.match(dashboard, /title: "立体文字"/);
  assert.ok(
    dashboard.indexOf("工作空间") < dashboard.indexOf("发布管理") &&
      dashboard.indexOf("发布管理") < dashboard.indexOf("其他功能"),
    "Sidebar should place 发布管理 between 工作空间 and 其他功能",
  );
  assert.match(dashboard, /<ReleasePanel[\s\S]*active=\{activeSection === "release-manage"\}/);
  assert.match(dashboard, /<MailboxModal[\s\S]*open=\{isMailboxOpen\}/);
  assert.match(dashboard, /<ChunkerPanel active=\{activeSection === "chunker"\} \/>/);
  assert.match(dashboard, /<SelfTestPanel[\s\S]*active=\{activeSection === "selftest"\}/);
  assert.match(dashboard, /<Cube3DTextPanel active=\{activeSection === "cube-3d-text"\} \/>/);
  assert.doesNotMatch(chunkerPanel, /chunker-engine-pill/);
  assert.doesNotMatch(selftestPanel, /chunker-engine-pill/);
  assert.match(globalsCss, /@import "\.\/styles\/chunker\.css";/);
});

test("chunker 1.21 type helpers validate 124 writers, modern/legacy pruning, dimension mapping, and JSON schemas", () => {
  assert.equal(DEFAULT_CHUNKER_WRITERS.length, 124);
  assert.equal(isBedrockWriterId("BEDROCK_R26_60"), true);
  assert.equal(isBedrockWriterId("JAVA_26_3"), false);
  assert.equal(isModernChunkerVersion("1.21.0"), true);
  assert.equal(isModernChunkerVersion("1.10.0"), false);

  const suggestedForJava = pickSuggestedTargetWriter(
    { id: "JAVA_1_20_4", version: "1.20.4", type: "JAVA" },
    DEFAULT_CHUNKER_WRITERS,
  );
  assert.equal(suggestedForJava.type, "BEDROCK");
  assert.equal(suggestedForJava.id, "BEDROCK_R26_60");

  const suggestedForBedrock = pickSuggestedTargetWriter(
    { id: "BEDROCK_R26_60", version: "1.26.60", type: "BEDROCK" },
    DEFAULT_CHUNKER_WRITERS,
  );
  assert.equal(suggestedForBedrock.type, "JAVA");
  assert.equal(suggestedForBedrock.id, "JAVA_26_3");

  assert.equal(buildPruningListPayload({}, true), undefined);
  const modernPruning = buildPruningListPayload(
    {
      "minecraft:overworld": {
        include: true,
        regions: [{ minChunkX: 10, minChunkZ: 5, maxChunkX: -4, maxChunkZ: -2 }],
      },
    },
    true,
  );
  assert.ok(modernPruning);
  assert.equal(Array.isArray(modernPruning.configs), false);
  assert.deepEqual(modernPruning.configs["minecraft:overworld"], {
    include: true,
    regions: [{ minChunkX: -4, minChunkZ: -2, maxChunkX: 10, maxChunkZ: 5 }],
  });

  const legacyPruning = buildPruningListPayload(
    {
      OVERWORLD: {
        include: true,
        regions: [{ minChunkX: 2, minChunkZ: 2, maxChunkX: -2, maxChunkZ: -2 }],
      },
    },
    false,
  );
  assert.ok(legacyPruning);
  assert.equal(Array.isArray(legacyPruning.configs), true);
  assert.equal(legacyPruning.configs.length, 3);

  assert.deepEqual(
    normalizeDimensionMapping(
      { "minecraft:overworld": "minecraft:overworld", "minecraft:the_nether": null, "minecraft:the_end": "minecraft:the_nether" },
      true,
    ),
    { "minecraft:overworld": "minecraft:overworld", "minecraft:the_end": "minecraft:the_nether" },
  );

  assert.equal(parseBlockMappingsJson('{"identifiers": []}').ok, true);
  assert.equal(parseBlockMappingsJson("{invalid").ok, false);
  assert.equal(parseBiomeMappingsJson('{"minecraft:plains": "minecraft:cherry_grove"}').ok, true);
  assert.equal(parseBiomeMappingsJson('{"minecraft:plains": 123}').ok, false);
  assert.equal(parseCustomDimensionsJson('{"dimensions": []}').ok, true);
  assert.equal(parseCustomDimensionsJson("[]").ok, false);

  assert.equal(formatByteSize(1536), "1.5 KB");
  assert.equal(sanitizeFileName("我的/世界:测试*1"), "我的_世界_测试_1");
  assert.match(translateChunkerState("Converting chunks"), /转换方块与实体/);
});

test("live Chunker 1.21.0 bundled engine inspects and converts Java 1.20.4 world into Bedrock 1.26.60 .mcworld", async (t) => {
  const env = await resolveChunkerEnvironment(true);
  if (!env.available) {
    t.skip(`Local Chunker engine not available: ${env.error}`);
    return;
  }

  assert.equal(env.version, "1.21.0");
  assert.equal(env.supportsModernSchema, true);

  const tempWorldDir = path.join(os.tmpdir(), `chunker-121-test-${Date.now()}`);
  await mkdir(path.join(tempWorldDir, "region"), { recursive: true });
  await writeFile(path.join(tempWorldDir, "level.dat"), buildMinimalJavaLevelDat("Luoyue121Test"));

  try {
    const inspected = await inspectWorldInput({
      mode: "local",
      localPath: tempWorldDir,
    });
    assert.equal(inspected.detected.type, "JAVA");
    assert.equal(inspected.detected.id, "JAVA_1_20_4");
    assert.equal(inspected.worldName, "Luoyue121Test");
    assert.ok(inspected.writers.length >= 120);

    const startedJob = await startConversionJob({
      sessionId: inspected.sessionId,
      outputType: "BEDROCK_R26_60",
      nbtSettings: {
        LevelName: "LuoyueBedrock126",
        commandsEnabled: true,
        playerPermissionsLevel: 2,
      },
      biomeMappingsJson: '{"minecraft:plains": "minecraft:cherry_grove"}',
      converterSettings: {
        enableCompact: true,
        customIdentifiers: true,
      },
    });
    assert.ok(startedJob.jobId);

    const deadline = Date.now() + 45_000;
    let latest = getJobStatus(startedJob.jobId);
    while (latest && ["queued", "running", "packaging"].includes(latest.status) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      latest = getJobStatus(startedJob.jobId);
    }

    assert.ok(latest, "Job status should exist");
    assert.equal(latest.status, "done", `Expected done, got ${latest.status}: ${latest.error ?? ""}`);
    assert.equal(latest.percentage, 100);
    assert.match(latest.archiveName ?? "", /\.mcworld$/);
    assert.ok((latest.archiveSize ?? 0) > 100, "Output .mcworld should be non-empty");

    const downloadInfo = getJobDownloadInfo(startedJob.jobId);
    assert.ok(downloadInfo);
    assert.equal(existsSync(downloadInfo.archivePath), true);
  } finally {
    await rm(tempWorldDir, { recursive: true, force: true }).catch(() => {});
  }
});
