import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, constants as fsConstants, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  buildMediaComplianceChecks,
  clampTrimRange,
  computeTargetVideoBitrateKbps,
  detectMediaKind,
  getCompatibleAudioCodecs,
  getCompatibleVideoCodecs,
  getMediaPresetById,
  type AudioCodecId,
  type MediaAdjustOptions,
  type MediaAdjustResult,
  type MediaFitMode,
  type MediaKind,
  type MediaOutputFormat,
  type MediaProbeInfo,
  type VideoCodecId,
  type VideoOutputFormat,
} from "../../../lib/media-studio-types";

const MEDIA_WORK_ROOT = path.join(os.tmpdir(), "luoyue-media");
const MEDIA_JOBS_ROOT = path.join(MEDIA_WORK_ROOT, "jobs");
const JOB_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB local safety cap

export type MediaEngineStatus = {
  available: boolean;
  ffmpegPath: string | null;
  version: string;
  source: "bundled" | "system" | "missing";
  maxUploadBytes: number;
};

export type StoredMediaJob = {
  jobId: string;
  createdAt: number;
  workDir: string;
  outputPath: string;
  outputName: string;
  mimeType: string;
  sizeBytes: number;
};

type GlobalMediaStore = {
  jobs: Map<string, StoredMediaJob>;
  cachedStatus?: { checkedAt: number; value: MediaEngineStatus };
};

const globalStoreKey = "__luoyue_media_studio_store__";

function getStore(): GlobalMediaStore {
  const g = globalThis as Record<string, unknown>;
  if (!g[globalStoreKey]) {
    g[globalStoreKey] = { jobs: new Map<string, StoredMediaJob>() };
  }
  return g[globalStoreKey] as GlobalMediaStore;
}

async function isExecutableFile(filePath: string): Promise<boolean> {
  try {
    await access(filePath, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

export async function resolveFfmpegBinary(): Promise<{
  ffmpegPath: string | null;
  source: "bundled" | "system" | "missing";
}> {
  const envPath = process.env.LUOYUE_FFMPEG?.trim() || process.env.FFMPEG_PATH?.trim();
  if (envPath && (await isExecutableFile(envPath))) {
    return { ffmpegPath: envPath, source: "bundled" };
  }
  const rootDir = process.cwd();
  const isWin = process.platform === "win32";
  const exeName = isWin ? "ffmpeg.exe" : "ffmpeg";
  const bundledCandidates = [
    path.join(rootDir, ".runtime", "ffmpeg", exeName),
    path.join(rootDir, ".runtime", "bin", exeName),
  ];
  for (const candidate of bundledCandidates) {
    if (await isExecutableFile(candidate)) {
      return { ffmpegPath: candidate, source: "bundled" };
    }
  }

  const systemCandidates = isWin
    ? ["ffmpeg.exe", "ffmpeg"]
    : ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg", "ffmpeg"];
  for (const candidate of systemCandidates) {
    if (candidate.includes(path.sep)) {
      if (await isExecutableFile(candidate)) {
        return { ffmpegPath: candidate, source: "system" };
      }
    } else {
      const ok = await runCommandCapture(candidate, ["-version"], 4_000)
        .then((res) => res.code === 0)
        .catch(() => false);
      if (ok) return { ffmpegPath: candidate, source: "system" };
    }
  }
  return { ffmpegPath: null, source: "missing" };
}

function runCommandCapture(
  bin: string,
  args: string[],
  timeoutMs = 180_000,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      try {
        child.kill("SIGKILL");
      } catch {}
      reject(new Error("媒体处理超时，请缩短视频时长或降低分辨率后重试"));
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      if (stdout.length < 64_000) stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      if (stderr.length < 128_000) stderr += String(chunk);
    });
    child.on("error", (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export async function getMediaEngineStatus(force = false): Promise<MediaEngineStatus> {
  const store = getStore();
  if (!force && store.cachedStatus && Date.now() - store.cachedStatus.checkedAt < 60_000) {
    return store.cachedStatus.value;
  }
  const { ffmpegPath, source } = await resolveFfmpegBinary();
  let version = "";
  if (ffmpegPath) {
    try {
      const res = await runCommandCapture(ffmpegPath, ["-version"], 5_000);
      const firstLine = (res.stdout || res.stderr).split(/\r?\n/)[0] ?? "";
      const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
      version = match ? match[1] : firstLine.slice(0, 48);
    } catch {
      version = "unknown";
    }
  }
  const status: MediaEngineStatus = {
    available: Boolean(ffmpegPath),
    ffmpegPath,
    version,
    source,
    maxUploadBytes: MAX_UPLOAD_BYTES,
  };
  store.cachedStatus = { checkedAt: Date.now(), value: status };
  return status;
}

export function parseFfmpegProbeStderr(
  stderr: string,
  fileName: string,
  sizeBytes: number,
  fallbackKind: MediaKind,
): MediaProbeInfo {
  const durationMatch = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  const durationSec = durationMatch
    ? Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3])
    : 0;
  const bitrateMatch = stderr.match(/bitrate:\s*(\d+)\s*kb\/s/i);
  const bitrateKbps = bitrateMatch ? Number(bitrateMatch[1]) : null;

  const formatMatch = stderr.match(/Input #\d+,\s*([^,\n]+)/);
  const formatName = formatMatch ? formatMatch[1].trim() : path.extname(fileName).replace(/^\./, "").toLowerCase();

  const videoLine = stderr
    .split(/\r?\n/)
    .find((line) => /Stream #\d+:\d+.*:\s*Video:/i.test(line)) ?? "";
  const audioLine = stderr
    .split(/\r?\n/)
    .find((line) => /Stream #\d+:\d+.*:\s*Audio:/i.test(line)) ?? "";

  const videoCodecMatch = videoLine.match(/Video:\s*([a-zA-Z0-9_-]+)/);
  const audioCodecMatch = audioLine.match(/Audio:\s*([a-zA-Z0-9_-]+)/);
  // Match dimension token like ", 1920x1080" (avoid matching hex/bitrate/color profiles)
  const dimMatch = videoLine.match(/,\s*(\d{2,5})x(\d{2,5})(?:[\s,\[]|$)/);
  const fpsMatch = videoLine.match(/,\s*(\d+(?:\.\d+)?)\s*fps/i);

  const width = dimMatch ? Number(dimMatch[1]) : 0;
  const height = dimMatch ? Number(dimMatch[2]) : 0;
  const fps = fpsMatch ? Math.round(Number(fpsMatch[1]) * 100) / 100 : null;

  return {
    kind: fallbackKind,
    fileName,
    sizeBytes,
    formatName,
    width,
    height,
    durationSec: fallbackKind === "image" ? 0 : Math.round(durationSec * 100) / 100,
    fps: fallbackKind === "image" ? null : fps,
    videoCodec: videoCodecMatch ? videoCodecMatch[1] : "",
    audioCodec: audioCodecMatch ? audioCodecMatch[1] : "",
    bitrateKbps,
  };
}

export async function probeMediaFile(
  ffmpegPath: string,
  filePath: string,
  fileName: string,
  kind: MediaKind,
): Promise<MediaProbeInfo> {
  const fileStat = await stat(filePath);
  // `ffmpeg -i <file>` exits with code 1 when no output is specified; probe metadata is printed to stderr.
  const res = await runCommandCapture(ffmpegPath, ["-hide_banner", "-i", filePath], 15_000);
  return parseFfmpegProbeStderr(res.stderr, fileName, fileStat.size, kind);
}

function normalizeHexPadColor(input: string | undefined): string {
  const raw = (input || "#000000").trim();
  if (raw === "transparent") return "black@0.0";
  const match = raw.match(/^#?([0-9a-fA-F]{6})$/);
  return match ? `0x${match[1]}` : "0x000000";
}

function makeEven(n: number): number {
  const rounded = Math.max(2, Math.round(n));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

export function buildScaleFilter(
  options: {
    kind: MediaKind;
    width: number | null;
    height: number | null;
    maxWidth?: number | null;
    maxHeight?: number | null;
    fit: MediaFitMode;
    padColor: string;
  },
  ensureEvenDimensions: boolean,
): string | null {
  const targetW = options.width && options.width > 0 ? (ensureEvenDimensions ? makeEven(options.width) : Math.round(options.width)) : null;
  const targetH = options.height && options.height > 0 ? (ensureEvenDimensions ? makeEven(options.height) : Math.round(options.height)) : null;

  if (targetW && targetH) {
    if (options.fit === "stretch") {
      return `scale=${targetW}:${targetH}:flags=lanczos`;
    }
    if (options.fit === "cover") {
      return `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${targetW}:${targetH}`;
    }
    if (options.fit === "pad") {
      const color = normalizeHexPadColor(options.padColor);
      return `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=${color}`;
    }
    // contain
    if (ensureEvenDimensions) {
      return `scale='min(${targetW},iw)':'min(${targetH},ih)':force_original_aspect_ratio=decrease:flags=lanczos,scale=trunc(iw/2)*2:trunc(ih/2)*2`;
    }
    return `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease:flags=lanczos`;
  }

  if (targetW && !targetH) {
    return ensureEvenDimensions
      ? `scale=${targetW}:-2:flags=lanczos`
      : `scale=${targetW}:-1:flags=lanczos`;
  }
  if (!targetW && targetH) {
    return ensureEvenDimensions
      ? `scale=-2:${targetH}:flags=lanczos`
      : `scale=-1:${targetH}:flags=lanczos`;
  }

  if (options.maxWidth || options.maxHeight) {
    const mw = options.maxWidth && options.maxWidth > 0 ? Math.round(options.maxWidth) : 16384;
    const mh = options.maxHeight && options.maxHeight > 0 ? Math.round(options.maxHeight) : 16384;
    const base = `scale='min(${mw},iw)':'min(${mh},ih)':force_original_aspect_ratio=decrease:flags=lanczos`;
    return ensureEvenDimensions ? `${base},scale=trunc(iw/2)*2:trunc(ih/2)*2` : base;
  }

  if (ensureEvenDimensions) {
    return "scale=trunc(iw/2)*2:trunc(ih/2)*2";
  }
  return null;
}

function getOutputMimeType(format: MediaOutputFormat): string {
  switch (format) {
    case "png":
      return "image/png";
    case "jpg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "bmp":
      return "image/bmp";
    case "mp4":
      return "video/mp4";
    case "mov":
      return "video/quicktime";
    case "webm":
      return "video/webm";
    case "mkv":
      return "video/x-matroska";
    default:
      return "application/octet-stream";
  }
}

function sanitizeBaseName(fileName: string): string {
  const base = path.basename(fileName, path.extname(fileName));
  const cleaned = base.replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, "_").slice(0, 64);
  return cleaned || "asset";
}

function mapQualityToJpgQ(quality: number): number {
  const q = Math.max(10, Math.min(100, Math.round(quality)));
  // FFmpeg mjpeg -q:v scale: 2 (best) to 31 (worst)
  return Math.max(2, Math.min(31, Math.round(2 + ((100 - q) / 90) * 26)));
}

async function encodeImageOnce(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  format: MediaOutputFormat,
  vf: string | null,
  quality: number,
  quantizePng = false,
): Promise<void> {
  const args = ["-y", "-hide_banner", "-loglevel", "error", "-i", inputPath];

  if (format === "gif") {
    const chain = vf ? `${vf},split[s0][s1];[s0]palettegen=stats_mode=single[p];[s1][p]paletteuse=new=1` : "split[s0][s1];[s0]palettegen=stats_mode=single[p];[s1][p]paletteuse=new=1";
    args.push("-vf", chain, "-frames:v", "1", outputPath);
  } else if (format === "png" && quantizePng) {
    const chain = vf
      ? `${vf},split[s0][s1];[s0]palettegen=max_colors=256:reserve_transparent=1[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`
      : "split[s0][s1];[s0]palettegen=max_colors=256:reserve_transparent=1[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3";
    args.push("-vf", chain, "-frames:v", "1", "-compression_level", "9", outputPath);
  } else {
    if (vf) args.push("-vf", vf);
    args.push("-frames:v", "1");
    if (format === "jpg") {
      args.push("-q:v", String(mapQualityToJpgQ(quality)));
    } else if (format === "webp") {
      args.push("-c:v", "libwebp", "-quality", String(Math.max(10, Math.min(100, Math.round(quality)))));
    } else if (format === "png") {
      args.push("-compression_level", "9");
    }
    args.push(outputPath);
  }

  const res = await runCommandCapture(ffmpegPath, args, 60_000);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || "图片转换失败");
  }
}

async function processImageJob(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  options: MediaAdjustOptions,
  warnings: string[],
): Promise<void> {
  const vf = buildScaleFilter(
    {
      kind: "image",
      width: options.width,
      height: options.height,
      maxWidth: options.maxWidth,
      maxHeight: options.maxHeight,
      fit: options.fit,
      padColor: options.padColor,
    },
    false,
  );
  const limitBytes = options.maxSizeMB && options.maxSizeMB > 0 ? options.maxSizeMB * 1024 * 1024 : null;
  let currentQuality = Math.max(15, Math.min(100, options.quality || 90));

  await encodeImageOnce(ffmpegPath, inputPath, outputPath, options.format, vf, currentQuality, false);

  if (limitBytes) {
    let currentSize = (await stat(outputPath)).size;
    if (currentSize > limitBytes && (options.format === "jpg" || options.format === "webp")) {
      for (const nextQ of [82, 72, 62, 50, 38, 26]) {
        if (nextQ >= currentQuality) continue;
        currentQuality = nextQ;
        await encodeImageOnce(ffmpegPath, inputPath, outputPath, options.format, vf, currentQuality, false);
        currentSize = (await stat(outputPath)).size;
        if (currentSize <= limitBytes) break;
      }
      if (currentSize <= limitBytes) {
        warnings.push(`为满足体积上限，已自动优化画质至 ${currentQuality}%`);
      }
    } else if (currentSize > limitBytes && options.format === "png") {
      await encodeImageOnce(ffmpegPath, inputPath, outputPath, "png", vf, currentQuality, true);
      currentSize = (await stat(outputPath)).size;
      if (currentSize <= limitBytes) {
        warnings.push("PNG 原始体积超出限制，已自动启用 256 色调色板无损压缩以达标");
      } else {
        warnings.push("PNG 已启用最高压缩但仍略超目标体积，建议改选 JPG / WebP 或适当减小尺寸");
      }
    }
  }
}

async function encodeVideoOnce(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  options: MediaAdjustOptions,
  trim: { start: number; end: number; trimmed: boolean },
  videoBitrateKbps: number | null,
): Promise<void> {
  const format = options.format as VideoOutputFormat;
  const compatibleVideo = getCompatibleVideoCodecs(format);
  const videoCodec: VideoCodecId = compatibleVideo.includes(options.videoCodec)
    ? options.videoCodec
    : compatibleVideo[0];
  const compatibleAudio = getCompatibleAudioCodecs(format);
  const audioCodec: AudioCodecId = compatibleAudio.includes(options.audioCodec)
    ? options.audioCodec
    : compatibleAudio[0];

  const args = ["-y", "-hide_banner", "-loglevel", "error"];
  if (trim.trimmed && trim.start > 0) {
    args.push("-ss", trim.start.toFixed(3));
  }
  args.push("-i", inputPath);
  if (trim.trimmed && trim.end > trim.start) {
    args.push("-t", Math.max(0.1, trim.end - trim.start).toFixed(3));
  }

  if (format === "gif") {
    const scale = buildScaleFilter(
      {
        kind: "video",
        width: options.width,
        height: options.height,
        maxWidth: options.maxWidth,
        maxHeight: options.maxHeight,
        fit: options.fit,
        padColor: options.padColor,
      },
      true,
    );
    const fpsPart = `fps=${Math.max(5, Math.min(24, options.fps || 12))}`;
    const baseFilter = scale ? `${fpsPart},${scale}` : fpsPart;
    args.push(
      "-vf",
      `${baseFilter},split[s0][s1];[s0]palettegen=max_colors=192:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3`,
      "-loop",
      "0",
      outputPath,
    );
    const res = await runCommandCapture(ffmpegPath, args, 180_000);
    if (res.code !== 0) throw new Error(res.stderr.trim() || "GIF 动图转换失败");
    return;
  }

  const wantsResizeOrFps = Boolean(options.width || options.height || options.maxWidth || options.maxHeight || options.fps);
  if (videoCodec === "copy" && !wantsResizeOrFps && !videoBitrateKbps) {
    args.push("-c:v", "copy");
    if (audioCodec === "none") {
      args.push("-an");
    } else {
      args.push("-c:a", "copy");
    }
    if (format === "mp4" || format === "mov") {
      args.push("-movflags", "+faststart");
    }
    args.push(outputPath);
    const res = await runCommandCapture(ffmpegPath, args, 120_000);
    if (res.code !== 0) throw new Error(res.stderr.trim() || "视频流直拷裁剪失败");
    return;
  }

  const actualVideoCodec: Exclude<VideoCodecId, "copy"> = videoCodec === "copy" ? "libx264" : videoCodec;
  const vfParts: string[] = [];
  const scale = buildScaleFilter(
    {
      kind: "video",
      width: options.width,
      height: options.height,
      maxWidth: options.maxWidth,
      maxHeight: options.maxHeight,
      fit: options.fit,
      padColor: options.padColor,
    },
    true,
  );
  if (scale) vfParts.push(scale);
  if (options.fps && options.fps > 0) {
    vfParts.push(`fps=${Math.max(10, Math.min(120, Math.round(options.fps)))}`);
  }
  if (vfParts.length > 0) {
    args.push("-vf", vfParts.join(","));
  }

  const crf = Math.max(14, Math.min(40, Math.round(options.crf || 23)));
  args.push("-c:v", actualVideoCodec, "-pix_fmt", "yuv420p");

  if (actualVideoCodec === "libx264") {
    args.push("-preset", "fast", "-profile:v", "high");
    if (videoBitrateKbps) {
      args.push(
        "-b:v",
        `${videoBitrateKbps}k`,
        "-maxrate",
        `${Math.round(videoBitrateKbps * 1.15)}k`,
        "-bufsize",
        `${Math.round(videoBitrateKbps * 2)}k`,
      );
    } else {
      args.push("-crf", String(crf));
    }
  } else if (actualVideoCodec === "libx265") {
    args.push("-preset", "fast", "-tag:v", "hvc1");
    if (videoBitrateKbps) {
      args.push(
        "-b:v",
        `${videoBitrateKbps}k`,
        "-maxrate",
        `${Math.round(videoBitrateKbps * 1.15)}k`,
        "-bufsize",
        `${Math.round(videoBitrateKbps * 2)}k`,
      );
    } else {
      args.push("-crf", String(Math.min(38, crf + 3)));
    }
  } else if (actualVideoCodec === "libvpx-vp9") {
    args.push("-deadline", "realtime", "-cpu-used", "4");
    if (videoBitrateKbps) {
      args.push("-b:v", `${videoBitrateKbps}k`, "-maxrate", `${Math.round(videoBitrateKbps * 1.15)}k`, "-bufsize", `${Math.round(videoBitrateKbps * 2)}k`);
    } else {
      args.push("-crf", String(Math.min(42, crf + 7)), "-b:v", "0");
    }
  }

  if (audioCodec === "none") {
    args.push("-an");
  } else if (audioCodec === "libopus") {
    args.push("-c:a", "libopus", "-b:a", "96k");
  } else if (audioCodec === "libmp3lame") {
    args.push("-c:a", "libmp3lame", "-b:a", "128k");
  } else {
    args.push("-c:a", "aac", "-b:a", "128k", "-ar", "44100");
  }

  if (format === "mp4" || format === "mov") {
    args.push("-movflags", "+faststart");
  }
  args.push(outputPath);

  const res = await runCommandCapture(ffmpegPath, args, 240_000);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || "视频转码失败");
  }
}

async function processVideoJob(
  ffmpegPath: string,
  inputPath: string,
  outputPath: string,
  before: MediaProbeInfo,
  options: MediaAdjustOptions,
  warnings: string[],
): Promise<void> {
  const trim = clampTrimRange(options.trimStartSec, options.trimEndSec, before.durationSec);
  const effectiveDuration = trim.trimmed ? Math.max(0.5, trim.end - trim.start) : Math.max(0.5, before.durationSec || 10);
  const limitBytes = options.maxSizeMB && options.maxSizeMB > 0 ? options.maxSizeMB * 1024 * 1024 : null;
  const audioKbps = options.audioCodec === "none" || options.format === "gif" ? 0 : options.audioCodec === "libopus" ? 96 : 128;

  if (options.videoCodec === "copy" && (options.width || options.height || options.fps)) {
    warnings.push("调整分辨率或帧率需要重新编码，已自动切换为 H.264 编码");
  }

  // First pass: if size limit is set, check if CRF encoding fits naturally or compute target bitrate directly.
  const targetKbps = limitBytes && options.format !== "gif"
    ? computeTargetVideoBitrateKbps(options.maxSizeMB!, effectiveDuration, audioKbps)
    : null;

  // For short videos where targetKbps would be huge (> 8000 kbps), prefer clean CRF first so output isn't bloated.
  const firstPassBitrate = targetKbps && targetKbps < 8_000 ? targetKbps : null;
  await encodeVideoOnce(ffmpegPath, inputPath, outputPath, options, trim, firstPassBitrate);

  if (limitBytes && options.format !== "gif") {
    const firstSize = (await stat(outputPath)).size;
    if (firstSize > limitBytes) {
      const ratio = (limitBytes * 0.9) / firstSize;
      const estimatedKbps = targetKbps
        ? Math.max(250, Math.floor(targetKbps * Math.min(0.86, ratio)))
        : Math.max(250, Math.floor(computeTargetVideoBitrateKbps(options.maxSizeMB!, effectiveDuration, audioKbps) * 0.86));
      await encodeVideoOnce(ffmpegPath, inputPath, outputPath, options, trim, estimatedKbps);
      warnings.push(`为严格控制在 ${options.maxSizeMB} MB 以内，已自动按 ${estimatedKbps} kbps 重压达标`);
    }
  }
}

async function cleanupExpiredJobs(): Promise<void> {
  const store = getStore();
  const now = Date.now();
  for (const [id, job] of store.jobs.entries()) {
    if (now - job.createdAt > JOB_TTL_MS) {
      store.jobs.delete(id);
      await rm(job.workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
  try {
    const entries = await readdir(MEDIA_JOBS_ROOT, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (store.jobs.has(entry.name)) continue;
      const dirPath = path.join(MEDIA_JOBS_ROOT, entry.name);
      const info = await stat(dirPath).catch(() => null);
      if (info && now - info.mtimeMs > JOB_TTL_MS) {
        await rm(dirPath, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {
    // ignore if work root does not exist yet
  }
}

export async function getStoredMediaJob(jobId: string): Promise<StoredMediaJob | null> {
  if (!/^[a-f0-9-]{8,64}$/i.test(jobId)) return null;
  const store = getStore();
  const cached = store.jobs.get(jobId);
  if (cached) {
    try {
      await stat(cached.outputPath);
      return cached;
    } catch {
      store.jobs.delete(jobId);
      return null;
    }
  }
  // Fallback lookup on disk (in case dev/server reloaded)
  const dirPath = path.join(MEDIA_JOBS_ROOT, jobId);
  try {
    const entries = await readdir(dirPath);
    const outFile = entries.find((name) => name.startsWith("out_"));
    if (!outFile) return null;
    const outputPath = path.join(dirPath, outFile);
    const info = await stat(outputPath);
    const ext = path.extname(outFile).replace(/^\./, "").toLowerCase() as MediaOutputFormat;
    const job: StoredMediaJob = {
      jobId,
      createdAt: info.mtimeMs,
      workDir: dirPath,
      outputPath,
      outputName: outFile.replace(/^out_/, ""),
      mimeType: getOutputMimeType(ext),
      sizeBytes: info.size,
    };
    store.jobs.set(jobId, job);
    return job;
  } catch {
    return null;
  }
}

export async function runMediaAdjustJob(input: {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
  options: MediaAdjustOptions;
}): Promise<MediaAdjustResult> {
  const startedAt = Date.now();
  if (input.buffer.length === 0) {
    throw new Error("上传的素材文件为空");
  }
  if (input.buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error("素材文件超过 500MB 本地处理上限，请先分段或压缩后再试");
  }

  const detectedKind = detectMediaKind(input.fileName, input.mimeType);
  const kind: MediaKind = detectedKind ?? input.options.kind;
  const status = await getMediaEngineStatus();
  if (!status.available || !status.ffmpegPath) {
    throw new Error("未找到本机 FFmpeg 转码引擎，请确认 .runtime/ffmpeg 目录完整");
  }

  void cleanupExpiredJobs();

  const jobId = randomUUID();
  const workDir = path.join(MEDIA_JOBS_ROOT, jobId);
  await mkdir(workDir, { recursive: true });

  const inputExt = path.extname(input.fileName).toLowerCase() || (kind === "video" ? ".mp4" : ".png");
  const inputPath = path.join(workDir, `input${inputExt}`);
  await writeFile(inputPath, input.buffer);

  const before = await probeMediaFile(status.ffmpegPath, inputPath, input.fileName, kind);
  const warnings: string[] = [];

  const preset = getMediaPresetById(input.options.presetId);
  const outputFormat: MediaOutputFormat = input.options.format || (kind === "video" ? "mp4" : "png");
  const outputExt = outputFormat === "jpg" ? "jpg" : outputFormat;
  const presetSuffix = preset ? `_${preset.id.replace(/^netease-/, "")}` : "_adjusted";
  const outputName = `${sanitizeBaseName(input.fileName)}${presetSuffix}.${outputExt}`;
  const outputPath = path.join(workDir, `out_${outputName}`);

  const normalizedOptions: MediaAdjustOptions = {
    ...input.options,
    kind,
    format: outputFormat,
  };

  try {
    if (kind === "image") {
      await processImageJob(status.ffmpegPath, inputPath, outputPath, normalizedOptions, warnings);
    } else {
      await processVideoJob(status.ffmpegPath, inputPath, outputPath, before, normalizedOptions, warnings);
    }
  } catch (err) {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  // Delete the raw uploaded source copy once output is generated to immediately save disk space!
  await rm(inputPath, { force: true }).catch(() => {});

  const afterKind: MediaKind = outputFormat === "gif" && kind === "video" ? "image" : kind;
  const after = await probeMediaFile(status.ffmpegPath, outputPath, outputName, afterKind);
  const compliance = buildMediaComplianceChecks(after, normalizedOptions);

  const mimeType = getOutputMimeType(outputFormat);
  const job: StoredMediaJob = {
    jobId,
    createdAt: Date.now(),
    workDir,
    outputPath,
    outputName,
    mimeType,
    sizeBytes: after.sizeBytes,
  };
  getStore().jobs.set(jobId, job);

  return {
    jobId,
    kind,
    outputName,
    mimeType,
    downloadUrl: `/api/media/download/${jobId}`,
    before,
    after,
    presetId: input.options.presetId,
    warnings,
    elapsedMs: Date.now() - startedAt,
    compliance,
  };
}
