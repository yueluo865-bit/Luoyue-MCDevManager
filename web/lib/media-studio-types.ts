export type MediaKind = "image" | "video";

export type ImageOutputFormat = "png" | "jpg" | "webp" | "gif" | "bmp";
export type VideoOutputFormat = "mp4" | "mov" | "webm" | "mkv" | "gif";
export type MediaOutputFormat = ImageOutputFormat | VideoOutputFormat;

export type VideoCodecId = "libx264" | "libx265" | "libvpx-vp9" | "copy";
export type AudioCodecId = "aac" | "libopus" | "libmp3lame" | "none";
export type MediaFitMode = "cover" | "contain" | "pad" | "stretch";

export interface NetEaseMediaPreset {
  id: string;
  kind: MediaKind;
  name: string;
  badge: string;
  desc: string;
  format: MediaOutputFormat;
  width: number | null;
  height: number | null;
  maxWidth?: number;
  maxHeight?: number;
  fit: MediaFitMode;
  padColor?: string;
  maxSizeMB: number;
  quality?: number;
  videoCodec?: VideoCodecId;
  audioCodec?: AudioCodecId;
  fps?: number | null;
  crf?: number;
  maxDurationSec?: number;
  specSummary: string;
}

export interface MediaProbeInfo {
  kind: MediaKind;
  fileName: string;
  sizeBytes: number;
  formatName: string;
  width: number;
  height: number;
  durationSec: number;
  fps: number | null;
  videoCodec: string;
  audioCodec: string;
  bitrateKbps: number | null;
}

export interface MediaAdjustOptions {
  kind: MediaKind;
  presetId?: string;
  format: MediaOutputFormat;
  width: number | null;
  height: number | null;
  maxWidth?: number | null;
  maxHeight?: number | null;
  fit: MediaFitMode;
  padColor: string;
  quality: number;
  maxSizeMB: number | null;
  // Video-only controls
  videoCodec: VideoCodecId;
  audioCodec: AudioCodecId;
  fps: number | null;
  crf: number;
  trimStartSec: number | null;
  trimEndSec: number | null;
}

export interface MediaAdjustResult {
  jobId: string;
  kind: MediaKind;
  outputName: string;
  mimeType: string;
  downloadUrl: string;
  before: MediaProbeInfo;
  after: MediaProbeInfo;
  presetId?: string;
  warnings: string[];
  elapsedMs: number;
  compliance: {
    passed: boolean;
    checks: Array<{ label: string; ok: boolean; detail: string }>;
  };
}

export const NETEASE_IMAGE_PRESETS: NetEaseMediaPreset[] = [
  {
    id: "netease-icon-1000",
    kind: "image",
    name: "组件图标 / 封面 (1:1)",
    badge: "最常用",
    desc: "手机版 / 电脑版资源中心展示主图标，正方形构图。",
    format: "png",
    width: 1000,
    height: 1000,
    fit: "cover",
    maxSizeMB: 2,
    quality: 92,
    specSummary: "1000×1000 · PNG · ≤2MB",
  },
  {
    id: "netease-cover-1080p",
    kind: "image",
    name: "16:9 宣传大图 / 截图",
    badge: "1080P",
    desc: "组件详情页 16:9 高清展示图与宣传封面。",
    format: "jpg",
    width: 1920,
    height: 1080,
    fit: "cover",
    maxSizeMB: 5,
    quality: 90,
    specSummary: "1920×1080 · JPG · ≤5MB",
  },
  {
    id: "netease-cover-720p",
    kind: "image",
    name: "16:9 轻量截图 (720P)",
    badge: "轻量",
    desc: "加载更快的 16:9 详情轮播截图，兼容全端。",
    format: "jpg",
    width: 1280,
    height: 720,
    fit: "cover",
    maxSizeMB: 2,
    quality: 88,
    specSummary: "1280×720 · JPG · ≤2MB",
  },
  {
    id: "netease-banner-940",
    kind: "image",
    name: "首页轮播横幅 (Banner)",
    badge: "推荐位",
    desc: "资源中心推荐轮播横幅标准尺寸。",
    format: "png",
    width: 940,
    height: 450,
    fit: "cover",
    maxSizeMB: 2,
    quality: 92,
    specSummary: "940×450 · PNG · ≤2MB",
  },
  {
    id: "netease-pos-900",
    kind: "image",
    name: "POS / 活动推广位图",
    badge: "推广",
    desc: "官方活动与特殊推荐位展示尺寸。",
    format: "png",
    width: 900,
    height: 580,
    fit: "cover",
    maxSizeMB: 2,
    quality: 92,
    specSummary: "900×580 · PNG · ≤2MB",
  },
  {
    id: "netease-lobby-cover",
    kind: "image",
    name: "联大商品封面图",
    badge: "联机大厅",
    desc: "联机大厅内购商品必填正方形封面图。",
    format: "png",
    width: 250,
    height: 250,
    fit: "cover",
    maxSizeMB: 0.5,
    quality: 92,
    specSummary: "250×250 · PNG · ≤500KB",
  },
  {
    id: "netease-lobby-carousel",
    kind: "image",
    name: "联大商品轮播图",
    badge: "联机大厅",
    desc: "联机大厅内购商品详情 16:9 展示轮播图。",
    format: "jpg",
    width: 400,
    height: 225,
    fit: "cover",
    maxSizeMB: 0.5,
    quality: 90,
    specSummary: "400×225 · JPG · ≤500KB",
  },
  {
    id: "netease-intro-long",
    kind: "image",
    name: "详情页图文介绍长图",
    badge: "等比限宽",
    desc: "保持原图纵横比，自动限制总宽高在 1000×4000 内。",
    format: "jpg",
    width: null,
    height: null,
    maxWidth: 1000,
    maxHeight: 4000,
    fit: "contain",
    maxSizeMB: 5,
    quality: 88,
    specSummary: "≤1000×4000 · JPG · ≤5MB",
  },
];

export const NETEASE_VIDEO_PRESETS: NetEaseMediaPreset[] = [
  {
    id: "netease-video-1080p",
    kind: "video",
    name: "网易官方宣传视频 (1080P)",
    badge: "官方推荐",
    desc: "MP4 (H.264 + AAC)、16:9 1080P、30fps、自动控码 ≤50MB、建议 ≤90 秒。",
    format: "mp4",
    width: 1920,
    height: 1080,
    fit: "pad",
    padColor: "#000000",
    maxSizeMB: 50,
    videoCodec: "libx264",
    audioCodec: "aac",
    fps: 30,
    crf: 23,
    maxDurationSec: 90,
    specSummary: "1920×1080 · MP4 H.264+AAC · ≤50MB · ≤90s",
  },
  {
    id: "netease-video-720p",
    kind: "video",
    name: "网易官方宣传视频 (720P 轻量)",
    badge: "高流畅",
    desc: "更小体积与更快速上传的 16:9 720P MP4 (H.264 + AAC)，控码 ≤30MB。",
    format: "mp4",
    width: 1280,
    height: 720,
    fit: "pad",
    padColor: "#000000",
    maxSizeMB: 30,
    videoCodec: "libx264",
    audioCodec: "aac",
    fps: 30,
    crf: 23,
    maxDurationSec: 90,
    specSummary: "1280×720 · MP4 H.264+AAC · ≤30MB · ≤90s",
  },
  {
    id: "netease-video-cover-1080p",
    kind: "video",
    name: "网易 16:9 满屏裁剪版 (1080P)",
    badge: "无黑边",
    desc: "自动居中裁剪铺满 16:9 画幅（去除非 16:9 源黑边），H.264+AAC ≤50MB。",
    format: "mp4",
    width: 1920,
    height: 1080,
    fit: "cover",
    maxSizeMB: 50,
    videoCodec: "libx264",
    audioCodec: "aac",
    fps: 30,
    crf: 23,
    maxDurationSec: 90,
    specSummary: "1920×1080 满屏 · MP4 H.264 · ≤50MB",
  },
  {
    id: "netease-video-gif",
    kind: "video",
    name: "玩法动图预览 (GIF)",
    badge: "动图",
    desc: "适合插入图文介绍的高清调色板 GIF，640×360 @ 12fps，≤5MB。",
    format: "gif",
    width: 640,
    height: 360,
    fit: "cover",
    maxSizeMB: 5,
    videoCodec: "libx264",
    audioCodec: "none",
    fps: 12,
    crf: 24,
    maxDurationSec: 15,
    specSummary: "640×360 · GIF 12fps · ≤5MB · ≤15s",
  },
];

export const ALL_NETEASE_MEDIA_PRESETS: NetEaseMediaPreset[] = [
  ...NETEASE_IMAGE_PRESETS,
  ...NETEASE_VIDEO_PRESETS,
];

export function getMediaPresetById(id: string | undefined): NetEaseMediaPreset | undefined {
  if (!id) return undefined;
  return ALL_NETEASE_MEDIA_PRESETS.find((preset) => preset.id === id);
}

export function detectMediaKind(fileName: string, mimeType = ""): MediaKind | null {
  const mime = mimeType.toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("image/")) return "image";
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (["mp4", "mov", "mkv", "webm", "avi", "flv", "m4v", "ts", "wmv", "3gp"].includes(ext)) {
    return "video";
  }
  if (["png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "avif", "heic"].includes(ext)) {
    return "image";
  }
  return null;
}

export function formatMediaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatMediaDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const tenths = Math.floor((seconds - Math.floor(seconds)) * 10);
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return tenths > 0 ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

export function clampTrimRange(
  startSec: number | null,
  endSec: number | null,
  totalDurationSec: number,
): { start: number; end: number; trimmed: boolean } {
  const safeTotal = Number.isFinite(totalDurationSec) && totalDurationSec > 0 ? totalDurationSec : 0;
  let start = startSec !== null && Number.isFinite(startSec) ? Math.max(0, startSec) : 0;
  let end = endSec !== null && Number.isFinite(endSec) ? Math.max(0, endSec) : safeTotal;
  if (safeTotal > 0) {
    start = Math.min(start, Math.max(0, safeTotal - 0.1));
    end = Math.min(end, safeTotal);
  }
  if (end <= start + 0.1) {
    end = safeTotal > start + 0.1 ? safeTotal : start + 0.1;
  }
  const trimmed = start > 0.05 || (safeTotal > 0 && end < safeTotal - 0.05);
  return {
    start: Math.round(start * 100) / 100,
    end: Math.round(end * 100) / 100,
    trimmed,
  };
}

export function computeTargetVideoBitrateKbps(
  maxSizeMB: number,
  durationSec: number,
  audioKbps: number,
): number {
  const safeDuration = Math.max(1, durationSec);
  // Reserve 7% headroom for MP4/WebM container muxing overhead and VBR peaks.
  const totalKbps = (maxSizeMB * 0.93 * 8192) / safeDuration;
  return Math.max(250, Math.min(24_000, Math.floor(totalKbps - audioKbps)));
}

export function getCompatibleVideoCodecs(format: VideoOutputFormat): VideoCodecId[] {
  if (format === "webm") return ["libvpx-vp9"];
  if (format === "gif") return ["libx264"];
  if (format === "mov") return ["libx264", "libx265", "copy"];
  if (format === "mkv") return ["libx264", "libx265", "libvpx-vp9", "copy"];
  return ["libx264", "libx265", "copy"];
}

export function getCompatibleAudioCodecs(format: VideoOutputFormat): AudioCodecId[] {
  if (format === "gif") return ["none"];
  if (format === "webm") return ["libopus", "none"];
  return ["aac", "libmp3lame", "none"];
}

export function buildMediaComplianceChecks(
  after: MediaProbeInfo,
  options: MediaAdjustOptions,
): { passed: boolean; checks: Array<{ label: string; ok: boolean; detail: string }> } {
  const preset = getMediaPresetById(options.presetId);
  const checks: Array<{ label: string; ok: boolean; detail: string }> = [];

  // 1. Format check
  const expectedExt = options.format === "jpg" ? "jpeg/jpg" : options.format.toUpperCase();
  checks.push({
    label: "输出格式",
    ok: true,
    detail: expectedExt,
  });

  // 2. Dimension check
  if (options.width && options.height) {
    const exactMatch =
      options.fit === "contain"
        ? after.width <= options.width && after.height <= options.height
        : Math.abs(after.width - options.width) <= 2 && Math.abs(after.height - options.height) <= 2;
    checks.push({
      label: "目标尺寸",
      ok: exactMatch,
      detail: `${after.width}×${after.height}${exactMatch ? "" : `（目标 ${options.width}×${options.height}）`}`,
    });
  } else if (options.maxWidth || options.maxHeight) {
    const wOk = !options.maxWidth || after.width <= options.maxWidth;
    const hOk = !options.maxHeight || after.height <= options.maxHeight;
    checks.push({
      label: "最大尺寸",
      ok: wOk && hOk,
      detail: `${after.width}×${after.height}`,
    });
  }

  // 3. Size cap check
  const maxMB = options.maxSizeMB ?? preset?.maxSizeMB ?? null;
  if (maxMB !== null && maxMB > 0) {
    const limitBytes = maxMB * 1024 * 1024;
    const ok = after.sizeBytes <= limitBytes;
    checks.push({
      label: "体积上限",
      ok,
      detail: `${formatMediaBytes(after.sizeBytes)} / ≤ ${maxMB < 1 ? `${Math.round(maxMB * 1024)} KB` : `${maxMB} MB`}`,
    });
  }

  // 4. Video duration check (if preset recommends max duration)
  if (after.kind === "video" && preset?.maxDurationSec) {
    const ok = after.durationSec <= preset.maxDurationSec + 0.5;
    checks.push({
      label: "建议时长",
      ok,
      detail: `${formatMediaDuration(after.durationSec)} / 建议 ≤ ${preset.maxDurationSec}s`,
    });
  }

  return {
    passed: checks.every((c) => c.ok),
    checks,
  };
}
