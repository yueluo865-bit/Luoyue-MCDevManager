import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

const WIN_BAT_CONTENT = [
  "@echo off",
  "setlocal",
  "chcp 65001 >nul 2>&1",
  'set "BASE_DIR=%~dp0"',
  'set "PS_SCRIPT=%BASE_DIR%source\\scripts\\launchers\\win-launcher.ps1"',
  'if not exist "%PS_SCRIPT%" (',
  '  echo [ERROR] Missing launcher script: "%PS_SCRIPT%"',
  "  echo Please extract the complete ZIP archive before running.",
  "  pause",
  "  exit /b 1",
  ")",
  'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%PS_SCRIPT%" %*',
  "exit /b %ERRORLEVEL%",
  "",
].join("\r\n");

const MAC_COMMAND_CONTENT = [
  "#!/bin/zsh",
  "set -u",
  'BASE_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"',
  'SCRIPT="$BASE_DIR/source/scripts/launchers/mac-launcher.sh"',
  'if [ ! -f "$SCRIPT" ]; then',
  `  /usr/bin/osascript -e 'display dialog "缺少启动脚本 source/scripts/launchers/mac-launcher.sh，请先完整解压压缩包后再运行。" buttons {"好"} default button "好" with title "Luoyue MCDevManager"' >/dev/null 2>&1 || true`,
  "  exit 1",
  "fi",
  'exec /bin/zsh "$SCRIPT" "$@"',
  "",
].join("\n");

const SOURCE_FILES = [
  ".gitignore",
  "LICENSE",
  "README.md",
  "THIRD-PARTY-NOTICES.md",
  "cloudflare-env.d.ts",
  "eslint.config.mjs",
  "next.config.ts",
  "package.json",
  "package-lock.json",
  "postcss.config.mjs",
  "standalone-server.mjs",
  "tsconfig.json",
  "vite.config.ts",
];

const SOURCE_DIRS = ["app", "build", "dist", "lib", "public", "scripts", "tests", "worker"];

const RUNTIME_ITEMS = [
  "7zip",
  "bin",
  "chunker",
  "ffmpeg",
  "node",
];

const EXCLUDED_NAMES = new Set([
  ".DS_Store",
  "Thumbs.db",
  "desktop.ini",
  ".git",
  ".openai",
  ".wrangler",
  ".vinext",
  ".next",
  "outputs",
  "logs",
  "tmp",
  "tsconfig.tsbuildinfo",
  "com.luoyue.mcdevmanager.web.current.plist",
  "luoyue-server.pid",
  "server.pid",
]);

function parseArgs(argv) {
  let outDir = path.resolve(PROJECT_ROOT, "..", "MCDevManager-Web-Release");
  let skipBuild = false;
  let keepUnpacked = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    } else if (arg === "--skip-build") {
      skipBuild = true;
    } else if (arg === "--keep-unpacked") {
      keepUnpacked = true;
    }
  }
  return { outDir, skipBuild, keepUnpacked };
}

function shouldCopyEntry(srcPath) {
  const base = path.basename(srcPath);
  if (EXCLUDED_NAMES.has(base)) return false;
  if (base.startsWith("._")) return false;
  if (base.endsWith(".log") || base.endsWith(".pid")) return false;
  if (base === "mac-launcher.c") return false;
  return true;
}

async function ensureExecutable(filePath) {
  if (existsSync(filePath)) {
    await chmod(filePath, 0o755);
  }
}

async function normalizeWinScript(filePath) {
  const raw = await readFile(filePath, "utf8");
  const clean = raw.replace(/^\uFEFF/, "").replace(/\r?\n/g, "\r\n");
  await writeFile(filePath, "\uFEFF" + clean, "utf8");
}

async function normalizeUnixScript(filePath) {
  const raw = await readFile(filePath, "utf8");
  const clean = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  await writeFile(filePath, clean, "utf8");
  await chmod(filePath, 0o755);
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  const data = await readFile(filePath);
  hash.update(data);
  return hash.digest("hex");
}

async function countFilesAndBytes(targetPath) {
  const entries = await readdir(targetPath, { withFileTypes: true });
  let files = 0;
  let bytes = 0;
  for (const entry of entries) {
    const full = path.join(targetPath, entry.name);
    if (entry.isSymbolicLink()) {
      files += 1;
    } else if (entry.isDirectory()) {
      const sub = await countFilesAndBytes(full);
      files += sub.files;
      bytes += sub.bytes;
    } else if (entry.isFile()) {
      files += 1;
      bytes += (await stat(full)).size;
    }
  }
  return { files, bytes };
}

function formatMiB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function main() {
  const { outDir, skipBuild, keepUnpacked } = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(await readFile(path.join(PROJECT_ROOT, "package.json"), "utf8"));
  const version = pkg.version || "1.0.0";
  const bundleFolderName = "Luoyue-MCDevManager-Web";
  const zipName = `${bundleFolderName}-v${version}.zip`;

  if (!skipBuild) {
    console.log("[1/4] Building latest production dist/...");
    const res = spawnSync(process.execPath, [path.join(PROJECT_ROOT, "scripts", "vinext-runner.mjs"), "build"], {
      cwd: PROJECT_ROOT,
      stdio: "inherit",
    });
    if (res.status !== 0) {
      throw new Error(`Build failed with exit code ${res.status}`);
    }
  } else {
    console.log("[1/4] Skipping build (--skip-build), reusing existing dist/.");
  }

  if (!existsSync(path.join(PROJECT_ROOT, "dist", "server", "index.js"))) {
    throw new Error("Missing dist/server/index.js; run build first.");
  }

  console.log(`[2/4] Assembling clean release layout...`);
  await mkdir(outDir, { recursive: true });
  const stageBase = keepUnpacked
    ? outDir
    : path.join(os.tmpdir(), `mcdev-release-stage-${process.pid}-${Date.now()}`);
  const stageRoot = path.join(stageBase, bundleFolderName);
  const sourceDest = path.join(stageRoot, "source");
  const zipDest = path.join(outDir, zipName);

  await rm(stageRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  await rm(zipDest, { force: true });
  await mkdir(sourceDest, { recursive: true });

  // Outer level: ONLY the 2 OS launchers + source/ folder
  const winBatPath = path.join(stageRoot, "启动-Windows.bat");
  const macCmdPath = path.join(stageRoot, "启动-macOS.command");
  await writeFile(winBatPath, WIN_BAT_CONTENT, "ascii");
  await writeFile(macCmdPath, MAC_COMMAND_CONTENT, "utf8");
  await chmod(macCmdPath, 0o755);

  // Copy source files
  for (const rel of SOURCE_FILES) {
    const src = path.join(PROJECT_ROOT, rel);
    if (!existsSync(src)) {
      throw new Error(`Required release file missing: ${rel}`);
    }
    await cp(src, path.join(sourceDest, rel));
  }

  // Copy source directories
  for (const dir of SOURCE_DIRS) {
    const src = path.join(PROJECT_ROOT, dir);
    if (!existsSync(src)) {
      throw new Error(`Required release directory missing: ${dir}`);
    }
    await cp(src, path.join(sourceDest, dir), {
      recursive: true,
      verbatimSymlinks: true,
      filter: shouldCopyEntry,
    });
  }

  // Copy clean cross-platform .runtime items
  const runtimeDest = path.join(sourceDest, ".runtime");
  await mkdir(runtimeDest, { recursive: true });
  for (const item of RUNTIME_ITEMS) {
    const src = path.join(PROJECT_ROOT, ".runtime", item);
    if (!existsSync(src)) {
      console.warn(`  [warn] Optional .runtime/${item} not found, skipping.`);
      continue;
    }
    await cp(src, path.join(runtimeDest, item), {
      recursive: true,
      verbatimSymlinks: true,
      filter: shouldCopyEntry,
    });
  }

  // Normalize launcher script encodings & permissions
  await normalizeWinScript(path.join(sourceDest, "scripts", "launchers", "win-launcher.ps1"));
  await normalizeUnixScript(path.join(sourceDest, "scripts", "launchers", "mac-launcher.sh"));

  // Ensure macOS bundled binaries keep +x
  await ensureExecutable(path.join(runtimeDest, "ffmpeg", "ffmpeg"));
  await ensureExecutable(path.join(runtimeDest, "7zip", "7zz"));
  await ensureExecutable(
    path.join(runtimeDest, "bin", "LuoyueOfficialLogin.app", "Contents", "MacOS", "luoyue-official-login"),
  );
  const nodeDir = path.join(runtimeDest, "node");
  if (existsSync(nodeDir)) {
    for (const entry of await readdir(nodeDir)) {
      await ensureExecutable(path.join(nodeDir, entry, "bin", "node"));
    }
  }

  const stats = await countFilesAndBytes(stageRoot);
  console.log(`      Staged ${stats.files} files (${formatMiB(stats.bytes)} uncompressed).`);

  console.log(`[3/4] Compressing ${zipName} (UTF-8 filenames + Unix permissions)...`);
  const sevenZipBin = path.join(PROJECT_ROOT, ".runtime", "7zip", process.platform === "win32" ? "7za.exe" : "7zz");
  if (existsSync(sevenZipBin)) {
    const res = spawnSync(
      sevenZipBin,
      ["a", "-tzip", "-mx=5", "-mcu=on", "-snl", zipDest, bundleFolderName],
      { cwd: stageBase, stdio: "inherit" },
    );
    if (res.status !== 0) {
      throw new Error(`7-Zip packaging failed with code ${res.status}`);
    }
  } else {
    const res = spawnSync("/usr/bin/zip", ["-r", "-y", "-q", zipDest, bundleFolderName], {
      cwd: stageBase,
      stdio: "inherit",
    });
    if (res.status !== 0) {
      throw new Error(`zip packaging failed with code ${res.status}`);
    }
  }

  if (!keepUnpacked) {
    await rm(stageBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
  }

  const zipStat = await stat(zipDest);
  const zipSha = await sha256File(zipDest);
  console.log("[4/4] Done!");
  console.log(`      Archive : ${zipDest}`);
  console.log(`      Size    : ${formatMiB(zipStat.size)}`);
  console.log(`      SHA-256 : ${zipSha}`);
}

main().catch((err) => {
  console.error("[build-release] Error:", err);
  process.exit(1);
});
