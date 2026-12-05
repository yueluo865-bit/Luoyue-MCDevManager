"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Download,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Play,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  Wand2,
} from "lucide-react";
import { Panel } from "./dashboard-widgets";
import {
  detectMediaKind,
  formatMediaBytes,
  formatMediaDuration,
  getCompatibleAudioCodecs,
  getCompatibleVideoCodecs,
  NETEASE_IMAGE_PRESETS,
  NETEASE_VIDEO_PRESETS,
  type AudioCodecId,
  type MediaAdjustOptions,
  type MediaAdjustResult,
  type MediaFitMode,
  type MediaKind,
  type MediaOutputFormat,
  type NetEaseMediaPreset,
  type VideoCodecId,
  type VideoOutputFormat,
} from "../../lib/media-studio-types";

type EngineStatus = {
  available: boolean;
  version: string;
  source: "bundled" | "system" | "missing";
  maxUploadBytes: number;
};

type LocalSourceMeta = {
  file: File;
  kind: MediaKind;
  previewUrl: string;
  width: number;
  height: number;
  durationSec: number;
};

const IMAGE_FORMATS: Array<{ value: MediaOutputFormat; label: string }> = [
  { value: "png", label: "PNG（支持透明）" },
  { value: "jpg", label: "JPG（体积小）" },
  { value: "webp", label: "WebP（现代高压缩）" },
  { value: "gif", label: "GIF" },
  { value: "bmp", label: "BMP" },
];

const VIDEO_FORMATS: Array<{ value: VideoOutputFormat; label: string }> = [
  { value: "mp4", label: "MP4（网易官方推荐）" },
  { value: "mov", label: "MOV" },
  { value: "webm", label: "WebM" },
  { value: "mkv", label: "MKV" },
  { value: "gif", label: "GIF 动图" },
];

const VIDEO_CODEC_LABELS: Record<VideoCodecId, string> = {
  libx264: "H.264 / AVC（网易最兼容）",
  libx265: "H.265 / HEVC（高压缩）",
  "libvpx-vp9": "VP9（WebM 专用）",
  copy: "原始流直拷（仅无损裁剪）",
};

const AUDIO_CODEC_LABELS: Record<AudioCodecId, string> = {
  aac: "AAC（网易推荐）",
  libopus: "Opus（WebM 推荐）",
  libmp3lame: "MP3",
  none: "静音（移除音轨）",
};

const FIT_MODE_OPTIONS: Array<{ value: MediaFitMode; label: string; hint: string }> = [
  { value: "cover", label: "居中裁剪铺满", hint: "填满目标尺寸，不留黑边" },
  { value: "pad", label: "完整保留补边", hint: "保留全部画面，多余部分补边" },
  { value: "contain", label: "等比缩放适应", hint: "按原比例缩放在尺寸框内" },
  { value: "stretch", label: "强制拉伸", hint: "直接拉伸至目标宽高" },
];

function createDefaultOptions(kind: MediaKind, preset?: NetEaseMediaPreset): MediaAdjustOptions {
  if (preset) {
    return {
      kind: preset.kind,
      presetId: preset.id,
      format: preset.format,
      width: preset.width,
      height: preset.height,
      maxWidth: preset.maxWidth ?? null,
      maxHeight: preset.maxHeight ?? null,
      fit: preset.fit,
      padColor: preset.padColor ?? "#000000",
      quality: preset.quality ?? 90,
      maxSizeMB: preset.maxSizeMB,
      videoCodec: preset.videoCodec ?? "libx264",
      audioCodec: preset.audioCodec ?? "aac",
      fps: preset.fps ?? 30,
      crf: preset.crf ?? 23,
      trimStartSec: null,
      trimEndSec: null,
    };
  }
  if (kind === "video") {
    return createDefaultOptions("video", NETEASE_VIDEO_PRESETS[0]);
  }
  return createDefaultOptions("image", NETEASE_IMAGE_PRESETS[0]);
}

export function MediaStudioPanel({ active }: { active: boolean }) {
  const [engine, setEngine] = useState<EngineStatus | null>(null);
  const [source, setSource] = useState<LocalSourceMeta | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [controlMode, setControlMode] = useState<"preset" | "custom">("preset");
  const [options, setOptions] = useState<MediaAdjustOptions>(() =>
    createDefaultOptions("image", NETEASE_IMAGE_PRESETS[0]),
  );
  const [lockAspect, setLockAspect] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [isAuditioning, setIsAuditioning] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<MediaAdjustResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!active || engine) return;
    let cancelled = false;
    fetch("/api/media/status", { cache: "no-store" })
      .then((res) => res.json())
      .then((payload: EngineStatus & { ok?: boolean }) => {
        if (!cancelled && payload?.ok) {
          setEngine({
            available: Boolean(payload.available),
            version: payload.version || "",
            source: payload.source || "missing",
            maxUploadBytes: payload.maxUploadBytes || 500 * 1024 * 1024,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active, engine]);

  useEffect(() => {
    return () => {
      if (source?.previewUrl) {
        URL.revokeObjectURL(source.previewUrl);
      }
    };
  }, [source?.previewUrl]);

  const activePresets = useMemo(
    () => (source?.kind === "video" ? NETEASE_VIDEO_PRESETS : NETEASE_IMAGE_PRESETS),
    [source?.kind],
  );

  const selectedPreset = useMemo(
    () => activePresets.find((p) => p.id === options.presetId),
    [activePresets, options.presetId],
  );

  function loadSelectedFile(file: File) {
    const kind = detectMediaKind(file.name, file.type);
    if (!kind) {
      setError("暂不支持该文件格式，请上传常见图片（PNG/JPG/WebP/GIF/BMP）或视频（MP4/MOV/MKV/WebM/AVI）。");
      return;
    }
    if (source?.previewUrl) {
      URL.revokeObjectURL(source.previewUrl);
    }
    const previewUrl = URL.createObjectURL(file);
    setError("");
    setResult(null);
    setIsAuditioning(false);
    setVideoCurrentTime(0);
    setTrimStart(0);
    setTrimEnd(0);

    const defaultPreset = kind === "video" ? NETEASE_VIDEO_PRESETS[0] : NETEASE_IMAGE_PRESETS[0];
    setOptions(createDefaultOptions(kind, defaultPreset));
    setControlMode("preset");
    setLockAspect(false);

    if (kind === "image") {
      const img = new window.Image();
      img.onload = () => {
        setSource({
          file,
          kind: "image",
          previewUrl,
          width: img.naturalWidth || 0,
          height: img.naturalHeight || 0,
          durationSec: 0,
        });
      };
      img.onerror = () => {
        setSource({ file, kind: "image", previewUrl, width: 0, height: 0, durationSec: 0 });
      };
      img.src = previewUrl;
    } else {
      setSource({ file, kind: "video", previewUrl, width: 0, height: 0, durationSec: 0 });
    }
  }

  function applyPreset(preset: NetEaseMediaPreset) {
    setOptions((prev) => ({
      ...createDefaultOptions(preset.kind, preset),
      trimStartSec: prev.kind === "video" ? prev.trimStartSec : null,
      trimEndSec: prev.kind === "video" ? prev.trimEndSec : null,
    }));
    setError("");
  }

  function updateCustomFormat(nextFormat: MediaOutputFormat) {
    setOptions((prev) => {
      if (prev.kind === "video") {
        const vf = nextFormat as VideoOutputFormat;
        const validV = getCompatibleVideoCodecs(vf);
        const validA = getCompatibleAudioCodecs(vf);
        return {
          ...prev,
          presetId: undefined,
          format: vf,
          videoCodec: validV.includes(prev.videoCodec) ? prev.videoCodec : validV[0],
          audioCodec: validA.includes(prev.audioCodec) ? prev.audioCodec : validA[0],
        };
      }
      return { ...prev, presetId: undefined, format: nextFormat };
    });
  }

  function updateWidthInput(raw: string) {
    const val = raw.trim() ? Math.max(1, Math.min(8192, Math.round(Number(raw) || 0))) : null;
    setOptions((prev) => {
      let nextH = prev.height;
      if (lockAspect && val && source && source.width > 0 && source.height > 0) {
        nextH = Math.max(1, Math.round((val * source.height) / source.width));
      }
      return { ...prev, presetId: undefined, width: val, height: nextH, maxWidth: null, maxHeight: null };
    });
  }

  function updateHeightInput(raw: string) {
    const val = raw.trim() ? Math.max(1, Math.min(8192, Math.round(Number(raw) || 0))) : null;
    setOptions((prev) => {
      let nextW = prev.width;
      if (lockAspect && val && source && source.width > 0 && source.height > 0) {
        nextW = Math.max(1, Math.round((val * source.width) / source.height));
      }
      return { ...prev, presetId: undefined, width: nextW, height: val, maxWidth: null, maxHeight: null };
    });
  }

  function handleTrimStartChange(next: number) {
    const total = source?.durationSec ?? 0;
    const clamped = Math.max(0, Math.min(next, Math.max(0, trimEnd - 0.2)));
    setTrimStart(Math.round(clamped * 10) / 10);
    if (videoRef.current && total > 0) {
      videoRef.current.currentTime = clamped;
    }
  }

  function handleTrimEndChange(next: number) {
    const total = source?.durationSec ?? 0;
    const clamped = Math.min(total, Math.max(next, trimStart + 0.2));
    setTrimEnd(Math.round(clamped * 10) / 10);
  }

  function toggleAuditionClip() {
    const el = videoRef.current;
    if (!el || !source || source.durationSec <= 0) return;
    if (isAuditioning) {
      el.pause();
      setIsAuditioning(false);
      return;
    }
    el.currentTime = trimStart;
    void el.play().then(() => setIsAuditioning(true)).catch(() => setIsAuditioning(false));
  }

  function resetTrimToFull() {
    if (!source) return;
    setTrimStart(0);
    setTrimEnd(Math.round(source.durationSec * 10) / 10);
  }

  function trimToNetEase90s() {
    if (!source) return;
    const nextEnd = Math.min(source.durationSec, trimStart + 90);
    setTrimEnd(Math.round(nextEnd * 10) / 10);
  }

  async function runProcess() {
    if (!source) return;
    setIsProcessing(true);
    setError("");
    setResult(null);
    try {
      const hasTrim =
        source.kind === "video" &&
        source.durationSec > 0 &&
        (trimStart > 0.05 || trimEnd < source.durationSec - 0.05);
      const payloadOptions: MediaAdjustOptions = {
        ...options,
        kind: source.kind,
        trimStartSec: hasTrim ? trimStart : null,
        trimEndSec: hasTrim ? trimEnd : null,
      };
      const form = new FormData();
      form.append("file", source.file, source.file.name);
      form.append("options", JSON.stringify(payloadOptions));

      const response = await fetch("/api/media/process", {
        method: "POST",
        body: form,
      });
      const data = (await response.json()) as {
        ok?: boolean;
        result?: MediaAdjustResult;
        error?: string;
      };
      if (!response.ok || !data.ok || !data.result) {
        throw new Error(data.error || "素材处理失败，请检查参数后重试");
      }
      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "素材处理失败");
    } finally {
      setIsProcessing(false);
    }
  }

  const totalDur = source?.durationSec ?? 0;
  const trimmedDuration = totalDur > 0 ? Math.max(0.1, trimEnd - trimStart) : 0;
  const trimStartPct = totalDur > 0 ? (trimStart / totalDur) * 100 : 0;
  const trimEndPct = totalDur > 0 ? (trimEnd / totalDur) * 100 : 100;
  const compatibleVideoCodecs =
    source?.kind === "video" ? getCompatibleVideoCodecs(options.format as VideoOutputFormat) : [];
  const compatibleAudioCodecs =
    source?.kind === "video" ? getCompatibleAudioCodecs(options.format as VideoOutputFormat) : [];

  const sizeDeltaPct =
    result && result.before.sizeBytes > 0
      ? Math.round(((result.after.sizeBytes - result.before.sizeBytes) / result.before.sizeBytes) * 100)
      : 0;

  return (
    <Panel
      className="media-studio-panel"
      hidden={!active}
      eyebrow="Asset Studio"
      title="素材调整"
      titleNote="网易上传一键规范 · 自定义格式/尺寸/编码 · 视频时间裁剪"
      action={
        source ? (
          <div className="media-studio-head-tools">
            <button
              type="button"
              className="panel-tool"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} aria-hidden="true" />
              更换素材
            </button>
          </div>
        ) : undefined
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept="image/*,video/*,.mp4,.mov,.mkv,.webm,.avi,.flv,.png,.jpg,.jpeg,.webp,.gif,.bmp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) loadSelectedFile(f);
          e.currentTarget.value = "";
        }}
      />

      {!source ? (
        <div
          className={`media-dropzone ${isDragging ? "is-dragging" : ""}`}
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) loadSelectedFile(f);
          }}
        >
          <div className="media-dropzone-icons" aria-hidden="true">
            <span><ImageIcon size={24} /></span>
            <span><Clapperboard size={24} /></span>
          </div>
          <h3>拖入或点击上传图片 / 视频素材</h3>
          <p>
            支持 PNG / JPG / WebP / GIF / BMP 与 MP4 / MOV / MKV / WebM / AVI（最大 500MB，纯本机处理不上传外网）
          </p>
          <div className="media-dropzone-chips">
            <span>网易 1000×1000 图标</span>
            <span>1920×1080 16:9 宣传图</span>
            <span>联大 250×250 / 400×225</span>
            <span>H.264+AAC ≤50MB 宣传视频</span>
            <span>精准时间裁剪</span>
          </div>
        </div>
      ) : (
        <div className="media-studio-grid">
          {/* LEFT: Source Preview + Interactive Video Timeline Trimmer */}
          <div className="media-studio-left">
            <div className="media-preview-card">
              <div className="media-preview-head">
                <div className="media-preview-title">
                  {source.kind === "video" ? <Film size={15} /> : <ImageIcon size={15} />}
                  <strong title={source.file.name}>{source.file.name}</strong>
                </div>
                <span className="media-kind-pill">
                  {source.kind === "video" ? "视频素材" : "图片素材"}
                </span>
              </div>

              <div className="media-preview-stage">
                {source.kind === "video" ? (
                  <video
                    ref={videoRef}
                    src={source.previewUrl}
                    controls
                    playsInline
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      const dur = Number.isFinite(v.duration) ? v.duration : 0;
                      setSource((prev) =>
                        prev
                          ? {
                              ...prev,
                              width: v.videoWidth || prev.width,
                              height: v.videoHeight || prev.height,
                              durationSec: dur,
                            }
                          : prev,
                      );
                      setTrimStart(0);
                      setTrimEnd(Math.round(dur * 10) / 10);
                    }}
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      setVideoCurrentTime(t);
                      if (isAuditioning && trimEnd > trimStart && t >= trimEnd) {
                        e.currentTarget.pause();
                        setIsAuditioning(false);
                      }
                    }}
                    onPause={() => setIsAuditioning(false)}
                  />
                ) : (
                  <img src={source.previewUrl} alt={source.file.name} />
                )}
              </div>

              <div className="media-meta-strip">
                <span>
                  <small>原始尺寸</small>
                  <b>{source.width && source.height ? `${source.width} × ${source.height}` : "读取中"}</b>
                </span>
                <span>
                  <small>原始体积</small>
                  <b>{formatMediaBytes(source.file.size)}</b>
                </span>
                {source.kind === "video" ? (
                  <span>
                    <small>原始时长</small>
                    <b>{formatMediaDuration(source.durationSec)}</b>
                  </span>
                ) : (
                  <span>
                    <small>源格式</small>
                    <b>{(source.file.name.split(".").pop() || "IMG").toUpperCase()}</b>
                  </span>
                )}
              </div>
            </div>

            {/* Interactive Video Time Trimmer */}
            {source.kind === "video" && totalDur > 0 ? (
              <div className="media-trim-card">
                <div className="media-trim-head">
                  <div className="media-trim-title">
                    <Scissors size={14} aria-hidden="true" />
                    <strong>视频时间裁剪</strong>
                    <em className={trimmedDuration > 90 ? "is-warn" : ""}>
                      已选 {formatMediaDuration(trimmedDuration)}
                      {trimmedDuration > 90 ? "（超出网易 90s 建议）" : ""}
                    </em>
                  </div>
                  <div className="media-trim-head-btns">
                    {totalDur > 90 && trimmedDuration > 90 ? (
                      <button type="button" className="media-mini-btn is-accent" onClick={trimToNetEase90s}>
                        一键裁至 90s
                      </button>
                    ) : null}
                    <button type="button" className="media-mini-btn" onClick={resetTrimToFull}>
                      <RotateCcw size={12} />
                      重置全片
                    </button>
                  </div>
                </div>

                {/* Visual Range Bar */}
                <div className="media-trim-visual">
                  <div className="media-trim-track">
                    <div
                      className="media-trim-selected"
                      style={{
                        left: `${trimStartPct}%`,
                        width: `${Math.max(1, trimEndPct - trimStartPct)}%`,
                      }}
                    />
                    <div
                      className="media-trim-playhead"
                      style={{ left: `${Math.min(100, (videoCurrentTime / totalDur) * 100)}%` }}
                    />
                  </div>
                  <div className="media-trim-sliders">
                    <label>
                      <span>开始时间：{formatMediaDuration(trimStart)}</span>
                      <input
                        type="range"
                        min={0}
                        max={totalDur}
                        step={0.1}
                        value={trimStart}
                        onChange={(e) => handleTrimStartChange(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      <span>结束时间：{formatMediaDuration(trimEnd)}</span>
                      <input
                        type="range"
                        min={0}
                        max={totalDur}
                        step={0.1}
                        value={trimEnd}
                        onChange={(e) => handleTrimEndChange(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </div>

                <div className="media-trim-controls">
                  <div className="media-trim-inputs">
                    <label>
                      <span>起点 (秒)</span>
                      <input
                        type="number"
                        min={0}
                        max={totalDur}
                        step={0.1}
                        value={trimStart}
                        onChange={(e) => handleTrimStartChange(Number(e.target.value))}
                      />
                    </label>
                    <label>
                      <span>终点 (秒)</span>
                      <input
                        type="number"
                        min={0}
                        max={totalDur}
                        step={0.1}
                        value={trimEnd}
                        onChange={(e) => handleTrimEndChange(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div className="media-trim-quick-actions">
                    <button
                      type="button"
                      className="media-mini-btn"
                      onClick={() => handleTrimStartChange(videoCurrentTime)}
                    >
                      设为当前起点
                    </button>
                    <button
                      type="button"
                      className="media-mini-btn"
                      onClick={() => handleTrimEndChange(videoCurrentTime)}
                    >
                      设为当前终点
                    </button>
                    <button
                      type="button"
                      className={`media-mini-btn ${isAuditioning ? "is-accent" : ""}`}
                      onClick={toggleAuditionClip}
                    >
                      {isAuditioning ? <Square size={11} /> : <Play size={11} />}
                      {isAuditioning ? "停止试播" : "试播片段"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* RIGHT: Presets + Custom Parameters + Run Action */}
          <div className="media-studio-right">
            <div className="media-mode-switch" role="tablist" aria-label="调整模式">
              <button
                type="button"
                role="tab"
                aria-selected={controlMode === "preset"}
                className={controlMode === "preset" ? "is-active" : ""}
                onClick={() => setControlMode("preset")}
              >
                <Sparkles size={14} />
                网易官方一键规范
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={controlMode === "custom"}
                className={controlMode === "custom" ? "is-active" : ""}
                onClick={() => setControlMode("custom")}
              >
                <SlidersHorizontal size={14} />
                自定义格式 / 尺寸 / 编码
              </button>
            </div>

            {controlMode === "preset" ? (
              <div className="media-preset-grid" role="radiogroup" aria-label="网易上传预设">
                {activePresets.map((preset) => {
                  const activePreset = options.presetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={activePreset}
                      className={`media-preset-card ${activePreset ? "is-selected" : ""}`}
                      onClick={() => applyPreset(preset)}
                    >
                      <div className="media-preset-top">
                        <strong>{preset.name}</strong>
                        <em>{preset.badge}</em>
                      </div>
                      <span className="media-preset-spec">{preset.specSummary}</span>
                      <small>{preset.desc}</small>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="media-custom-form">
                <div className="media-form-row">
                  <label className="media-field">
                    <span>输出格式</span>
                    <select
                      value={options.format}
                      onChange={(e) => updateCustomFormat(e.target.value as MediaOutputFormat)}
                    >
                      {(source.kind === "video" ? VIDEO_FORMATS : IMAGE_FORMATS).map((fmt) => (
                        <option key={fmt.value} value={fmt.value}>
                          {fmt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="media-field">
                    <span>体积上限 (MB，留空不限)</span>
                    <input
                      type="number"
                      min={0.1}
                      max={500}
                      step={0.5}
                      placeholder={source.kind === "video" ? "如 50" : "如 2"}
                      value={options.maxSizeMB ?? ""}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          presetId: undefined,
                          maxSizeMB: e.target.value.trim() ? Math.max(0.05, Number(e.target.value) || 0) : null,
                        }))
                      }
                    />
                  </label>
                </div>

                <div className="media-form-row is-dim-row">
                  <label className="media-field">
                    <span>目标宽度 (px，留空原宽)</span>
                    <input
                      type="number"
                      min={16}
                      max={8192}
                      placeholder={source.width ? `原宽 ${source.width}` : "保持原宽"}
                      value={options.width ?? ""}
                      onChange={(e) => updateWidthInput(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className={`media-lock-btn ${lockAspect ? "is-active" : ""}`}
                    title={lockAspect ? "已锁定原图宽高比" : "点击锁定原图宽高比"}
                    onClick={() => setLockAspect((prev) => !prev)}
                  >
                    <Link2 size={14} />
                  </button>
                  <label className="media-field">
                    <span>目标高度 (px，留空原高)</span>
                    <input
                      type="number"
                      min={16}
                      max={8192}
                      placeholder={source.height ? `原高 ${source.height}` : "保持原高"}
                      value={options.height ?? ""}
                      onChange={(e) => updateHeightInput(e.target.value)}
                    />
                  </label>
                </div>

                <div className="media-quick-dims">
                  {source.kind === "video" ? (
                    <>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: null, height: null }))}>原分辨率</button>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: 1920, height: 1080 }))}>1080P (16:9)</button>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: 1280, height: 720 }))}>720P (16:9)</button>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: 854, height: 480 }))}>480P</button>
                    </>
                  ) : (
                    <>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: null, height: null }))}>原尺寸</button>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: 1000, height: 1000 }))}>1000×1000</button>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: 1920, height: 1080 }))}>1920×1080</button>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: 940, height: 450 }))}>940×450</button>
                      <button type="button" onClick={() => setOptions((p) => ({ ...p, presetId: undefined, width: 250, height: 250 }))}>250×250</button>
                    </>
                  )}
                </div>

                <div className="media-form-row">
                  <label className="media-field">
                    <span>画面适配方式</span>
                    <select
                      value={options.fit}
                      onChange={(e) =>
                        setOptions((prev) => ({ ...prev, presetId: undefined, fit: e.target.value as MediaFitMode }))
                      }
                    >
                      {FIT_MODE_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label} · {f.hint}
                        </option>
                      ))}
                    </select>
                  </label>
                  {options.fit === "pad" ? (
                    <label className="media-field">
                      <span>补边背景色</span>
                      <select
                        value={options.padColor}
                        onChange={(e) => setOptions((prev) => ({ ...prev, padColor: e.target.value }))}
                      >
                        <option value="#000000">纯黑 (#000000)</option>
                        <option value="#ffffff">纯白 (#FFFFFF)</option>
                        {source.kind === "image" && (options.format === "png" || options.format === "webp") ? (
                          <option value="transparent">透明背景</option>
                        ) : null}
                      </select>
                    </label>
                  ) : source.kind === "image" ? (
                    <label className="media-field">
                      <span>图片画质 ({options.quality}%)</span>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        step={2}
                        value={options.quality}
                        onChange={(e) =>
                          setOptions((prev) => ({ ...prev, presetId: undefined, quality: Number(e.target.value) }))
                        }
                      />
                    </label>
                  ) : (
                    <label className="media-field">
                      <span>输出帧率 (FPS)</span>
                      <select
                        value={options.fps ?? ""}
                        onChange={(e) =>
                          setOptions((prev) => ({
                            ...prev,
                            presetId: undefined,
                            fps: e.target.value ? Number(e.target.value) : null,
                          }))
                        }
                      >
                        <option value="">保持原帧率</option>
                        <option value="24">24 fps</option>
                        <option value="30">30 fps（推荐）</option>
                        <option value="60">60 fps</option>
                        {options.format === "gif" ? <option value="12">12 fps（GIF 推荐）</option> : null}
                      </select>
                    </label>
                  )}
                </div>

                {source.kind === "video" && options.format !== "gif" ? (
                  <>
                    <div className="media-form-row">
                      <label className="media-field">
                        <span>视频编码器</span>
                        <select
                          value={options.videoCodec}
                          onChange={(e) =>
                            setOptions((prev) => ({
                              ...prev,
                              presetId: undefined,
                              videoCodec: e.target.value as VideoCodecId,
                            }))
                          }
                        >
                          {compatibleVideoCodecs.map((codec) => (
                            <option key={codec} value={codec}>
                              {VIDEO_CODEC_LABELS[codec]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="media-field">
                        <span>音频编码器</span>
                        <select
                          value={options.audioCodec}
                          onChange={(e) =>
                            setOptions((prev) => ({
                              ...prev,
                              presetId: undefined,
                              audioCodec: e.target.value as AudioCodecId,
                            }))
                          }
                        >
                          {compatibleAudioCodecs.map((codec) => (
                            <option key={codec} value={codec}>
                              {AUDIO_CODEC_LABELS[codec]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {options.videoCodec !== "copy" ? (
                      <label className="media-field">
                        <span>
                          画质系数 CRF：{options.crf}（数值越小越清晰，20~24 为网易推荐平衡点）
                        </span>
                        <input
                          type="range"
                          min={16}
                          max={34}
                          step={1}
                          value={options.crf}
                          onChange={(e) =>
                            setOptions((prev) => ({ ...prev, presetId: undefined, crf: Number(e.target.value) }))
                          }
                        />
                      </label>
                    ) : null}
                  </>
                ) : null}
              </div>
            )}

            {/* Active Config Summary + Run Button */}
            <div className="media-run-bar">
              <div className="media-run-summary">
                <strong>
                  {selectedPreset ? `预设：${selectedPreset.name}` : "自定义调整方案"}
                </strong>
                <span>
                  {options.format.toUpperCase()}
                  {options.width && options.height ? ` · ${options.width}×${options.height}` : options.maxWidth ? ` · 限宽 ${options.maxWidth}px` : " · 原尺寸"}
                  {source.kind === "video" && options.format !== "gif" ? ` · ${options.videoCodec}` : ""}
                  {options.maxSizeMB ? ` · ≤ ${options.maxSizeMB < 1 ? `${Math.round(options.maxSizeMB * 1024)}KB` : `${options.maxSizeMB}MB`}` : ""}
                  {source.kind === "video" && totalDur > 0 && (trimStart > 0.05 || trimEnd < totalDur - 0.05)
                    ? ` · 裁剪 ${formatMediaDuration(trimStart)}~${formatMediaDuration(trimEnd)}`
                    : ""}
                </span>
              </div>
              <button
                type="button"
                className="panel-tool primary-tool media-run-btn"
                disabled={isProcessing || engine?.available === false}
                onClick={() => void runProcess()}
              >
                {isProcessing ? (
                  <Loader2 size={15} className="is-spinning" aria-hidden="true" />
                ) : (
                  <Wand2 size={15} aria-hidden="true" />
                )}
                {isProcessing ? "本机 FFmpeg 处理中…" : "一键调整并生成素材"}
              </button>
            </div>

            {error ? (
              <div className="media-error-box" role="alert">
                <AlertCircle size={15} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Output Comparison & Download Card */}
      {result ? (
        <section className="media-result-card" aria-label="处理结果">
          <div className="media-result-head">
            <div className="media-result-title">
              <CheckCircle2 size={18} className="is-ok" aria-hidden="true" />
              <div>
                <h4>
                  素材已生成 · {result.outputName}
                </h4>
                <small>
                  耗时 {(result.elapsedMs / 1000).toFixed(2)} 秒 · 体积变化{" "}
                  {sizeDeltaPct <= 0 ? `减少 ${Math.abs(sizeDeltaPct)}%` : `增加 ${sizeDeltaPct}%`}
                </small>
              </div>
            </div>
            <a
              className="panel-tool primary-tool media-download-btn"
              href={result.downloadUrl}
              download={result.outputName}
            >
              <Download size={15} aria-hidden="true" />
              下载成品素材
            </a>
          </div>

          <div className="media-compliance-row">
            {result.compliance.checks.map((chk) => (
              <span key={chk.label} className={`media-compliance-pill ${chk.ok ? "is-ok" : "is-warn"}`}>
                {chk.ok ? "✓" : "!"} {chk.label}：{chk.detail}
              </span>
            ))}
          </div>

          {result.warnings.length > 0 ? (
            <div className="media-warnings-list">
              {result.warnings.map((w) => (
                <p key={w}>• {w}</p>
              ))}
            </div>
          ) : null}

          <div className="media-result-body">
            <div className="media-compare-grid">
              <div className="media-compare-col">
                <span className="media-compare-tag">处理前</span>
                <dl>
                  <div><dt>尺寸</dt><dd>{result.before.width} × {result.before.height}</dd></div>
                  <div><dt>体积</dt><dd>{formatMediaBytes(result.before.sizeBytes)}</dd></div>
                  <div><dt>编码</dt><dd>{result.before.videoCodec || result.before.formatName}{result.before.audioCodec ? ` / ${result.before.audioCodec}` : ""}</dd></div>
                  {result.before.durationSec > 0 ? (
                    <div><dt>时长</dt><dd>{formatMediaDuration(result.before.durationSec)}</dd></div>
                  ) : null}
                </dl>
              </div>
              <div className="media-compare-col is-after">
                <span className="media-compare-tag">处理后</span>
                <dl>
                  <div><dt>尺寸</dt><dd>{result.after.width} × {result.after.height}</dd></div>
                  <div><dt>体积</dt><dd>{formatMediaBytes(result.after.sizeBytes)}</dd></div>
                  <div><dt>编码</dt><dd>{result.after.videoCodec || result.after.formatName}{result.after.audioCodec ? ` / ${result.after.audioCodec}` : ""}</dd></div>
                  {result.after.durationSec > 0 ? (
                    <div><dt>时长</dt><dd>{formatMediaDuration(result.after.durationSec)}</dd></div>
                  ) : null}
                </dl>
              </div>
            </div>

            <div className="media-result-preview">
              {result.mimeType.startsWith("video/") ? (
                <video src={`${result.downloadUrl}?preview=1`} controls playsInline />
              ) : (
                <img src={`${result.downloadUrl}?preview=1`} alt={result.outputName} />
              )}
            </div>
          </div>
        </section>
      ) : null}
    </Panel>
  );
}
