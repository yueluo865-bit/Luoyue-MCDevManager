import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface OsRuntimeInfo {
  platform: NodeJS.Platform;
  arch: string;
  isWindows: boolean;
  isMac: boolean;
  isLinux: boolean;
  osLabel: string;
  fileManagerLabel: string;
  canPickNative: boolean;
}

export function getOsRuntimeInfo(): OsRuntimeInfo {
  const platform = process.platform;
  const isWindows = platform === "win32";
  const isMac = platform === "darwin";
  const isLinux = platform === "linux";
  return {
    platform,
    arch: process.arch,
    isWindows,
    isMac,
    isLinux,
    osLabel: isWindows ? "Windows" : isMac ? "macOS" : "Linux",
    fileManagerLabel: isWindows ? "资源管理器" : isMac ? "访达" : "文件管理器",
    canPickNative: isWindows || isMac,
  };
}

export function resolveProjectRoot(): string {
  const cwd = process.cwd();
  if (existsSync(path.join(cwd, ".runtime")) || existsSync(path.join(cwd, "package.json"))) {
    return cwd;
  }
  return cwd;
}

export function expandUserPath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/^["']|["']$/g, "");
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function runProcess(
  cmd: string,
  args: string[],
  options?: { cwd?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: options?.cwd,
      env: options?.env,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer =
      options?.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            child.kill("SIGTERM");
            reject(new Error(`命令执行超时（${cmd}）`));
          }, options.timeoutMs)
        : null;

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 512 * 1024) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 128 * 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

export async function resolveSevenZipBinary(): Promise<{
  available: boolean;
  path: string;
  version: string;
  source: string;
}> {
  const root = resolveProjectRoot();
  const isWin = process.platform === "win32";
  const isMac = process.platform === "darwin";

  const candidates: Array<{ file: string; source: string }> = [];
  const envPath = process.env.LUOYUE_7Z?.trim() || process.env.SEVEN_ZIP_PATH?.trim();
  if (envPath) candidates.push({ file: envPath, source: "环境变量" });

  if (isWin) {
    candidates.push(
      { file: path.join(root, ".runtime", "7zip", "7za.exe"), source: "内置 Windows 7-Zip" },
      { file: path.join(root, ".runtime", "7zip", "7z.exe"), source: "内置 Windows 7-Zip" },
      { file: "C:\\Program Files\\7-Zip\\7z.exe", source: "系统 7-Zip" },
      { file: "C:\\Program Files (x86)\\7-Zip\\7z.exe", source: "系统 7-Zip" },
      { file: "7za.exe", source: "PATH" },
      { file: "7z.exe", source: "PATH" },
    );
  } else if (isMac) {
    candidates.push(
      { file: path.join(root, ".runtime", "7zip", "7zz"), source: "内置 macOS 7-Zip" },
      { file: path.join(root, ".runtime", "7zip", "7z"), source: "内置 macOS 7-Zip" },
      {
        file: path.join(os.homedir(), "Library/Caches/SkyWarsSelfTest/7z2606/7zz"),
        source: "本机缓存 7zz",
      },
      { file: "/opt/homebrew/bin/7zz", source: "Homebrew" },
      { file: "/usr/local/bin/7zz", source: "Homebrew" },
      { file: "/opt/homebrew/bin/7z", source: "Homebrew" },
      { file: "7zz", source: "PATH" },
      { file: "7z", source: "PATH" },
    );
  } else {
    candidates.push(
      { file: path.join(root, ".runtime", "7zip", "7zz"), source: "内置 7-Zip" },
      { file: "7zz", source: "PATH" },
      { file: "7z", source: "PATH" },
      { file: "7za", source: "PATH" },
    );
  }

  for (const candidate of candidates) {
    if ((candidate.file.includes("/") || candidate.file.includes("\\")) && !existsSync(candidate.file)) {
      continue;
    }
    try {
      const res = await runProcess(candidate.file, ["i"], { timeoutMs: 4000 });
      const text = `${res.stdout}\n${res.stderr}`;
      if (res.code === 0 || /7-Zip/i.test(text)) {
        const verMatch = text.match(/7-Zip(?:\s*\([^)]+\))?\s+([\d.]+)/i);
        return {
          available: true,
          path: candidate.file,
          version: verMatch?.[1] ?? "26+",
          source: candidate.source,
        };
      }
    } catch {
      // try next candidate
    }
  }

  return {
    available: false,
    path: "",
    version: "",
    source: "",
  };
}

export async function pickLocalPathCrossPlatform(
  mode: "folder" | "archive" | "zip" | "outputDir",
  options?: {
    prompt?: string;
    extensions?: string[];
  },
): Promise<{ cancelled: boolean; path?: string; error?: string }> {
  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";

  if (!isMac && !isWin) {
    return { cancelled: false, error: "原生文件选择器支持 Windows 与 macOS，请直接粘贴路径或拖拽上传。" };
  }

  const exts =
    options?.extensions ??
    (mode === "zip" ? ["zip"] : ["zip", "mcworld", "mctemplate", "tar", "tgz", "gz"]);

  const prompt =
    options?.prompt ||
    (mode === "outputDir"
      ? "选择输出保存目录"
      : mode === "folder"
        ? "选择存档文件夹"
        : mode === "zip"
          ? "选择地图 ZIP 存档"
          : "选择存档压缩包");

  if (isMac) {
    const safePrompt = prompt.replace(/["\\]/g, " ");
    const macTypes = exts.map((ext) => `"${ext.replace(/[^a-z0-9]/gi, "")}"`).join(", ");
    const script =
      mode === "folder" || mode === "outputDir"
        ? `POSIX path of (choose folder with prompt "${safePrompt}")`
        : `POSIX path of (choose file with prompt "${safePrompt}" of type {${macTypes}})`;
    try {
      const res = await runProcess("/usr/bin/osascript", ["-e", script], { timeoutMs: 120_000 });
      if (res.code !== 0) {
        if (res.stderr.includes("-128") || res.stderr.toLowerCase().includes("cancel")) {
          return { cancelled: true };
        }
        return { cancelled: false, error: res.stderr.trim() || "无法打开访达选择器" };
      }
      const selected = res.stdout.trim().replace(/\/+$/, "");
      return selected ? { cancelled: false, path: selected } : { cancelled: true };
    } catch (error) {
      return {
        cancelled: false,
        error: error instanceof Error ? error.message : "打开访达选择器失败",
      };
    }
  }

  // Windows native WinForms picker via PowerShell STA
  const safePrompt = prompt.replace(/['"`]/g, " ");
  const filterSpec = exts.map((e) => `*.${e.replace(/[^a-z0-9]/gi, "")}`).join(";");
  const psScript =
    mode === "folder" || mode === "outputDir"
      ? [
          "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
          "Add-Type -AssemblyName System.Windows.Forms",
          "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
          `$dialog.Description = '${safePrompt}'`,
          "$dialog.UseDescriptionForTitle = $true",
          "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.SelectedPath }",
        ].join("; ")
      : [
          "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
          "Add-Type -AssemblyName System.Windows.Forms",
          "$dialog = New-Object System.Windows.Forms.OpenFileDialog",
          `$dialog.Title = '${safePrompt}'`,
          `$dialog.Filter = '存档文件 (${filterSpec})|${filterSpec}|所有文件 (*.*)|*.*'`,
          "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $dialog.FileName }",
        ].join("; ");

  try {
    const res = await runProcess(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-STA", "-Command", psScript],
      { timeoutMs: 120_000 },
    );
    const selected = res.stdout.trim();
    if (!selected) return { cancelled: true };
    return { cancelled: false, path: selected };
  } catch (error) {
    return {
      cancelled: false,
      error: error instanceof Error ? error.message : "打开资源管理器选择器失败",
    };
  }
}

export async function revealPathCrossPlatform(
  targetPath: string,
): Promise<{ ok: boolean; path?: string; error?: string }> {
  if (!targetPath || !existsSync(targetPath)) {
    return { ok: false, error: "找不到输出文件或目录" };
  }
  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";

  if (isMac) {
    const res = await runProcess("/usr/bin/open", ["-R", targetPath], { timeoutMs: 5000 });
    if (res.code !== 0) {
      return { ok: false, error: res.stderr.trim() || "无法打开访达" };
    }
    return { ok: true, path: targetPath };
  }

  if (isWin) {
    try {
      const normalized = path.win32.normalize(targetPath);
      await runProcess("explorer.exe", [`/select,${normalized}`], { timeoutMs: 5000 });
      return { ok: true, path: normalized };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "无法打开资源管理器",
      };
    }
  }

  return { ok: false, error: "当前系统暂不支持在文件管理器中定位" };
}

export async function extractArchiveCrossPlatform(
  archivePath: string,
  destDir: string,
): Promise<void> {
  await mkdir(destDir, { recursive: true });
  const lower = archivePath.toLowerCase();

  // .tar / .tar.gz / .tgz -> native tar exists on both macOS and Windows 10/11
  if (lower.endsWith(".tar") || lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
    const tarCmd = process.platform === "win32" ? "tar.exe" : "/usr/bin/tar";
    const res = await runProcess(tarCmd, ["-xf", archivePath, "-C", destDir], {
      timeoutMs: 180_000,
    });
    if (res.code === 0) return;
    // Fallback to 7-Zip below if tar failed
  }

  // Prefer bundled cross-platform 7-Zip (7zz on macOS / 7za.exe on Windows)
  const sevenZip = await resolveSevenZipBinary();
  if (sevenZip.available) {
    const res = await runProcess(sevenZip.path, ["x", "-y", `-o${destDir}`, archivePath], {
      timeoutMs: 180_000,
    });
    if (res.code === 0) {
      // If it was a .tar.gz extracted to a single .tar file, extract the inner .tar too
      if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) {
        const innerTar = path.join(destDir, path.basename(archivePath).replace(/\.(gz|tgz)$/i, ".tar"));
        if (existsSync(innerTar)) {
          const res2 = await runProcess(sevenZip.path, ["x", "-y", `-o${destDir}`, innerTar], {
            timeoutMs: 180_000,
          });
          await rm(innerTar, { force: true }).catch(() => {});
          if (res2.code === 0) return;
        }
      }
      return;
    }
  }

  if (process.platform === "darwin" && existsSync("/usr/bin/ditto")) {
    const res = await runProcess("/usr/bin/ditto", ["-x", "-k", archivePath, destDir], {
      timeoutMs: 180_000,
    });
    if (res.code === 0) return;
  }

  if (process.platform === "win32") {
    const res = await runProcess(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
      ],
      { timeoutMs: 180_000 },
    );
    if (res.code === 0) return;
    throw new Error(`解压存档失败：${res.stderr.trim() || "请确认压缩包格式有效"}`);
  }

  const res = await runProcess("/usr/bin/unzip", ["-o", "-q", archivePath, "-d", destDir], {
    timeoutMs: 180_000,
  });
  if (res.code !== 0) {
    throw new Error(`解压存档失败：${res.stderr.trim() || "请确认压缩包格式有效"}`);
  }
}

export async function createZipArchiveCrossPlatform(
  sourceDir: string,
  archivePath: string,
): Promise<number> {
  await rm(archivePath, { force: true }).catch(() => {});

  const sevenZip = await resolveSevenZipBinary();
  if (sevenZip.available) {
    const res = await runProcess(
      sevenZip.path,
      ["a", "-tzip", "-mx=3", "-y", archivePath, "."],
      {
        cwd: sourceDir,
        timeoutMs: 5 * 60 * 1000,
      },
    );
    if (res.code === 0 && existsSync(archivePath)) {
      const info = await stat(archivePath);
      return info.size;
    }
  }

  if (process.platform === "win32") {
    const res = await runProcess(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Compress-Archive -Path '${path.join(sourceDir, "*").replace(/'/g, "''")}' -DestinationPath '${archivePath.replace(/'/g, "''")}' -Force`,
      ],
      { timeoutMs: 5 * 60 * 1000 },
    );
    if (res.code !== 0) {
      throw new Error(`打包输出存档失败：${res.stderr.trim() || "Compress-Archive 返回异常"}`);
    }
    const info = await stat(archivePath);
    return info.size;
  }

  const res = await runProcess("/usr/bin/zip", ["-r", "-q", archivePath, "."], {
    cwd: sourceDir,
    timeoutMs: 5 * 60 * 1000,
  });
  if (res.code !== 0) {
    throw new Error(`打包输出存档失败：${res.stderr.trim() || "zip 返回异常"}`);
  }
  const info = await stat(archivePath);
  return info.size;
}
