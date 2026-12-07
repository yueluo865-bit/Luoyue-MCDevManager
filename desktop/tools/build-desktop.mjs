import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { patchWindowsExe } from "./patch-win-exe.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = path.resolve(__dirname, "..");
const WEB_PROJECT = process.env.LUOYUE_WEB_DIR || path.resolve(DESKTOP_ROOT, "../web");
const RELEASE_DIR = process.env.LUOYUE_RELEASE_DIR || path.resolve(DESKTOP_ROOT, "../release");
const ELECTRON_VER = "35.7.5";
const APP_VERSION = "2.2.0";
const APP_DISPLAY_NAME = "Luoyue MCDevManager";
const SEVEN_ZIP = path.join(WEB_PROJECT, ".runtime", "7zip", "7zz");

const MAC_ELECTRON_ZIP = path.join(DESKTOP_ROOT, ".cache", `electron-v${ELECTRON_VER}-darwin-arm64.zip`);
const WIN_X64_ELECTRON_ZIP = path.join(DESKTOP_ROOT, ".cache", `electron-v${ELECTRON_VER}-win32-x64.zip`);
const WIN_ARM64_ELECTRON_ZIP = path.join(DESKTOP_ROOT, ".cache", `electron-v${ELECTRON_VER}-win32-arm64.zip`);

function run(cmd, args, opts = {}) {
  execFileSync(cmd, args, { stdio: "inherit", ...opts });
}

function sha256File(filePath) {
  const hash = createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function copyServerPayload(destServerDir) {
  fs.mkdirSync(path.join(destServerDir, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(destServerDir, "dist"), { recursive: true });

  fs.copyFileSync(
    path.join(WEB_PROJECT, "standalone-server.mjs"),
    path.join(destServerDir, "standalone-server.mjs"),
  );
  fs.copyFileSync(
    path.join(WEB_PROJECT, "scripts", "log-rotation.mjs"),
    path.join(destServerDir, "scripts", "log-rotation.mjs"),
  );
  fs.copyFileSync(
    path.join(WEB_PROJECT, "package.json"),
    path.join(destServerDir, "package.json"),
  );
  fs.cpSync(
    path.join(WEB_PROJECT, "dist", "client"),
    path.join(destServerDir, "dist", "client"),
    { recursive: true },
  );
  fs.cpSync(
    path.join(WEB_PROJECT, "dist", "server"),
    path.join(destServerDir, "dist", "server"),
    { recursive: true },
  );
}

function copyElectronAppSrc(destAppDir) {
  fs.mkdirSync(destAppDir, { recursive: true });
  for (const file of ["package.json", "main.cjs", "preload.cjs", "desktop-chrome.css"]) {
    fs.copyFileSync(path.join(DESKTOP_ROOT, "src", file), path.join(destAppDir, file));
  }
}

function copyPlatformRuntime(destRuntimeDir, platform) {
  fs.mkdirSync(path.join(destRuntimeDir, "7zip"), { recursive: true });
  fs.mkdirSync(path.join(destRuntimeDir, "ffmpeg"), { recursive: true });
  fs.mkdirSync(path.join(destRuntimeDir, "chunker"), { recursive: true });

  // Chunker CLI JAR (cross-platform Java bytecode)
  const chunkerSrc = path.join(WEB_PROJECT, ".runtime", "chunker");
  for (const f of fs.readdirSync(chunkerSrc)) {
    if (f.endsWith(".jar")) {
      fs.copyFileSync(path.join(chunkerSrc, f), path.join(destRuntimeDir, "chunker", f));
    }
  }

  // 7-Zip License
  const lic = path.join(WEB_PROJECT, ".runtime", "7zip", "7zip-License.txt");
  if (fs.existsSync(lic)) {
    fs.copyFileSync(lic, path.join(destRuntimeDir, "7zip", "7zip-License.txt"));
  }

  if (platform === "darwin") {
    const zSrc = path.join(WEB_PROJECT, ".runtime", "7zip", "7zz");
    const zDst = path.join(destRuntimeDir, "7zip", "7zz");
    fs.copyFileSync(zSrc, zDst);
    fs.chmodSync(zDst, 0o755);

    const ffSrc = path.join(WEB_PROJECT, ".runtime", "ffmpeg", "ffmpeg");
    const ffDst = path.join(destRuntimeDir, "ffmpeg", "ffmpeg");
    fs.copyFileSync(ffSrc, ffDst);
    fs.chmodSync(ffDst, 0o755);
  } else {
    fs.copyFileSync(
      path.join(WEB_PROJECT, ".runtime", "7zip", "7za.exe"),
      path.join(destRuntimeDir, "7zip", "7za.exe"),
    );
    fs.copyFileSync(
      path.join(WEB_PROJECT, ".runtime", "ffmpeg", "ffmpeg.exe"),
      path.join(destRuntimeDir, "ffmpeg", "ffmpeg.exe"),
    );
  }
}

function patchMacInfoPlist(plistPath) {
  const pl = "/usr/libexec/PlistBuddy";
  const setOrAdd = (key, type, val) => {
    const formatted = type === "string" ? JSON.stringify(String(val)) : String(val);
    try {
      execFileSync(pl, ["-c", `Set :${key} ${formatted}`, plistPath], { stdio: "ignore" });
    } catch {
      execFileSync(pl, ["-c", `Add :${key} ${type} ${formatted}`, plistPath], { stdio: "ignore" });
    }
  };
  setOrAdd("CFBundleName", "string", APP_DISPLAY_NAME);
  setOrAdd("CFBundleDisplayName", "string", APP_DISPLAY_NAME);
  setOrAdd("CFBundleExecutable", "string", APP_DISPLAY_NAME);
  setOrAdd("CFBundleIdentifier", "string", "com.luoyue.mcdevmanager.desktop");
  setOrAdd("CFBundleIconFile", "string", "AppIcon");
  setOrAdd("CFBundleShortVersionString", "string", APP_VERSION);
  setOrAdd("CFBundleVersion", "string", "220");
  setOrAdd("LSApplicationCategoryType", "string", "public.app-category.developer-tools");
  setOrAdd("NSLocationUsageDescription", "string", "Luoyue MCDevManager 用于获取您所在城市的实时天气信息。");
  setOrAdd("NSLocalNetworkUsageDescription", "string", "Luoyue MCDevManager 使用本机回环端口提供开发者后台与本地工具服务。");
  setOrAdd("NSHighResolutionCapable", "bool", "true");
}

function buildMacApp() {
  console.log("\n=== [1/2] Building macOS arm64 App (.app + .dmg) ===");
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "mcdev-mac-stage-"));
  const unpackDir = path.join(stage, "unpack");
  fs.mkdirSync(unpackDir, { recursive: true });

  // Use macOS ditto so symlinks & frameworks inside Electron.app stay 100% intact!
  run("/usr/bin/ditto", ["-x", "-k", MAC_ELECTRON_ZIP, unpackDir]);

  const appBundle = path.join(stage, `${APP_DISPLAY_NAME}.app`);
  fs.renameSync(path.join(unpackDir, "Electron.app"), appBundle);

  // Rename main executable Electron -> Luoyue MCDevManager
  fs.renameSync(
    path.join(appBundle, "Contents", "MacOS", "Electron"),
    path.join(appBundle, "Contents", "MacOS", APP_DISPLAY_NAME),
  );

  // Patch Info.plist & icon
  patchMacInfoPlist(path.join(appBundle, "Contents", "Info.plist"));
  const resDir = path.join(appBundle, "Contents", "Resources");
  fs.rmSync(path.join(resDir, "default_app.asar"), { force: true });
  fs.rmSync(path.join(resDir, "electron.icns"), { force: true });
  fs.copyFileSync(path.join(DESKTOP_ROOT, "assets", "AppIcon.icns"), path.join(resDir, "AppIcon.icns"));
  fs.mkdirSync(path.join(resDir, "assets"), { recursive: true });
  fs.copyFileSync(
    path.join(DESKTOP_ROOT, "assets", "icon-mac-1024.png"),
    path.join(resDir, "assets", "icon-mac-1024.png"),
  );

  // Install app shell + built server + macOS runtime
  copyElectronAppSrc(path.join(resDir, "app"));
  copyServerPayload(path.join(resDir, "server"));
  copyPlatformRuntime(path.join(resDir, "runtime"), "darwin");

  // Clear any quarantine attributes & ad-hoc sign cleanly for Apple Silicon arm64
  try {
    run("/usr/bin/xattr", ["-cr", appBundle]);
  } catch {}
  run("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", appBundle]);
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", appBundle]);

  // Also keep a testable copy at DESKTOP_ROOT/out/Luoyue MCDevManager.app
  const outMacDir = path.join(DESKTOP_ROOT, "out");
  fs.rmSync(outMacDir, { recursive: true, force: true });
  fs.mkdirSync(outMacDir, { recursive: true });
  const localAppCopy = path.join(outMacDir, `${APP_DISPLAY_NAME}.app`);
  run("/usr/bin/ditto", [appBundle, localAppCopy]);

  // Build sleek drag-to-Applications DMG
  const dmgContent = path.join(stage, "dmg-root");
  fs.mkdirSync(dmgContent, { recursive: true });
  run("/usr/bin/ditto", [appBundle, path.join(dmgContent, `${APP_DISPLAY_NAME}.app`)]);
  fs.symlinkSync("/Applications", path.join(dmgContent, "Applications"));
  fs.writeFileSync(
    path.join(dmgContent, "安装说明.txt"),
    [
      "Luoyue MCDevManager macOS 桌面客户端安装说明",
      "============================================",
      `1. 将左侧 ${APP_DISPLAY_NAME}.app 拖入右侧 Applications（应用程序）文件夹。`,
      "2. 首次打开若 macOS 提示“无法验证开发者”或“已损坏”（开源软件未购买苹果付费公证）：",
      "   在终端运行一次以下命令即可直接打开：",
      `   xattr -cr "/Applications/${APP_DISPLAY_NAME}.app"`,
      "3. 打开后即可直接使用完整功能（含网易官方登录窗口、定位天气、素材调整、自测打包、存档转换与立体文字）。",
      "",
    ].join("\n"),
    "utf8",
  );

  fs.mkdirSync(RELEASE_DIR, { recursive: true });
  const dmgPath = path.join(RELEASE_DIR, `Luoyue-MCDevManager-macOS-arm64-v${APP_VERSION}.dmg`);
  fs.rmSync(dmgPath, { force: true });
  run("/usr/bin/hdiutil", [
    "create",
    "-volname",
    APP_DISPLAY_NAME,
    "-srcfolder",
    dmgContent,
    "-ov",
    "-format",
    "UDZO",
    "-imagekey",
    "zlib-level=9",
    dmgPath,
  ]);

  fs.rmSync(stage, { recursive: true, force: true });
  const dmgStat = fs.statSync(dmgPath);
  console.log(`macOS DMG ready: ${dmgPath} (${formatMB(dmgStat.size)})`);
  console.log(`macOS SHA-256:   ${sha256File(dmgPath)}`);
  return { dmgPath, localAppCopy };
}

function buildWindowsApp(arch = "x64") {
  const electronZip = arch === "arm64" ? WIN_ARM64_ELECTRON_ZIP : WIN_X64_ELECTRON_ZIP;
  if (!fs.existsSync(electronZip)) {
    throw new Error(`Missing Electron Windows ${arch} archive: ${electronZip}`);
  }
  console.log(`\n=== Building Windows ${arch} App (${APP_DISPLAY_NAME}.exe + .zip) ===`);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), `mcdev-win-${arch}-stage-`));
  const appDir = path.join(stage, APP_DISPLAY_NAME);
  fs.mkdirSync(appDir, { recursive: true });

  // Extract Electron win32 binary cleanly
  run(SEVEN_ZIP, ["x", "-y", `-o${appDir}`, electronZip], { stdio: "pipe" });

  // Rename electron.exe -> Luoyue MCDevManager.exe and patch custom icon + VersionInfo!
  const exeName = `${APP_DISPLAY_NAME}.exe`;
  const exePath = path.join(appDir, exeName);
  fs.renameSync(path.join(appDir, "electron.exe"), exePath);
  patchWindowsExe({
    exePath,
    icoPath: path.join(DESKTOP_ROOT, "assets", "app.ico"),
    productName: APP_DISPLAY_NAME,
    fileDescription: `${APP_DISPLAY_NAME} — 网易我的世界开发者后台桌面端 (${arch})`,
    companyName: "Luoyue",
    version: APP_VERSION,
    originalFilename: exeName,
  });

  // Remove stock Electron default app
  const resDir = path.join(appDir, "resources");
  fs.rmSync(path.join(resDir, "default_app.asar"), { force: true });
  fs.mkdirSync(path.join(resDir, "assets"), { recursive: true });
  fs.copyFileSync(path.join(DESKTOP_ROOT, "assets", "app.ico"), path.join(resDir, "assets", "app.ico"));

  // Install app shell + built server + Windows runtime
  copyElectronAppSrc(path.join(resDir, "app"));
  copyServerPayload(path.join(resDir, "server"));
  copyPlatformRuntime(path.join(resDir, "runtime"), "win32");

  // Add brief Chinese usage note
  fs.writeFileSync(
    path.join(appDir, "使用说明.txt"),
    [
      `Luoyue MCDevManager Windows (${arch}) 桌面客户端使用说明`,
      "=================================================",
      arch === "arm64"
        ? "适用设备：Apple Silicon Mac 虚拟机（Parallels / VMware / UTM 运行 Windows 11 ARM64）及 ARM64 Windows 笔记本。"
        : "适用设备：常规 Intel / AMD 64位 Windows 10 / 11 电脑。",
      "1. 请先将整个压缩包完整解压到本地磁盘目录（例如 C:\\Luoyue MCDevManager 或 D:\\Luoyue MCDevManager）。",
      `2. 直接双击 ${exeName} 即可打开独立桌面应用（无需安装 Node.js，无需浏览器窗口）。`,
      "3. 内置网易官方登录窗口、定位天气、素材调整（FFmpeg）、自测打包（7-Zip + 一键部署）、存档转换与立体文字全部完整功能。",
      `4. 如需桌面快捷方式，右键 ${exeName} -> 发送到 -> 桌面快捷方式即可。`,
      "",
    ].join("\r\n"),
    "utf8",
  );

  // Zip with UTF-8 filenames via 7zz
  fs.mkdirSync(RELEASE_DIR, { recursive: true });
  const zipPath = path.join(RELEASE_DIR, `Luoyue-MCDevManager-Windows-${arch}-v${APP_VERSION}.zip`);
  fs.rmSync(zipPath, { force: true });
  run(SEVEN_ZIP, ["a", "-tzip", "-mx=5", "-mcu=on", zipPath, APP_DISPLAY_NAME], {
    cwd: stage,
    stdio: "pipe",
  });

  fs.rmSync(stage, { recursive: true, force: true });
  const zipStat = fs.statSync(zipPath);
  console.log(`Windows ${arch} ZIP ready: ${zipPath} (${formatMB(zipStat.size)})`);
  console.log(`Windows ${arch} SHA-256:   ${sha256File(zipPath)}`);
  return { zipPath };
}

const target = process.argv[2] || "all";
if (target === "all" || target === "mac") buildMacApp();
if (target === "all" || target === "win" || target === "win-x64") buildWindowsApp("x64");
if (target === "win-arm64" || (target === "all" && fs.existsSync(WIN_ARM64_ELECTRON_ZIP))) {
  buildWindowsApp("arm64");
}
