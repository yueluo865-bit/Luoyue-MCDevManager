"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Crop, Loader2, Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";

export interface ImageCropperModalProps {
  file: File;
  title: string;
  targetWidth: number;
  targetHeight: number;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void;
}

const MAX_STAGE_WIDTH = 520;
const MAX_STAGE_HEIGHT = 340;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildOutputFileName(originalName: string, mime: "image/png" | "image/jpeg"): string {
  const base = (originalName || "image").replace(/\.[^.]+$/, "").trim() || "image";
  const ext = mime === "image/png" ? "png" : "jpg";
  return `${base}_cropped.${ext}`;
}

export function ImageCropperModal({
  file,
  title,
  targetWidth,
  targetHeight,
  onCancel,
  onConfirm,
}: ImageCropperModalProps) {
  const [objectUrl, setObjectUrl] = useState("");
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [exporting, setExporting] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    setNaturalSize(null);
    setLoadError("");
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !exporting) {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [exporting, onCancel]);

  const effectiveTarget = useMemo(() => {
    const w = targetWidth > 0 ? Math.round(targetWidth) : naturalSize?.width || 400;
    const h = targetHeight > 0 ? Math.round(targetHeight) : naturalSize?.height || 225;
    return { width: Math.max(1, w), height: Math.max(1, h) };
  }, [targetWidth, targetHeight, naturalSize]);

  // Compute displayed crop-frame dimensions fitting comfortably inside the stage
  const frameSize = useMemo(() => {
    const ratio = effectiveTarget.width / effectiveTarget.height;
    let width = MAX_STAGE_WIDTH;
    let height = width / ratio;
    if (height > MAX_STAGE_HEIGHT) {
      height = MAX_STAGE_HEIGHT;
      width = height * ratio;
    }
    return { width: Math.round(width), height: Math.round(height) };
  }, [effectiveTarget]);

  // Base scale that makes the image completely cover the crop frame at zoom = 1
  const baseCoverScale = useMemo(() => {
    if (!naturalSize) return 1;
    return Math.max(
      frameSize.width / naturalSize.width,
      frameSize.height / naturalSize.height,
    );
  }, [naturalSize, frameSize]);

  const clampOffset = useMemo(() => {
    return (nextX: number, nextY: number, nextZoom: number) => {
      if (!naturalSize) return { x: 0, y: 0 };
      const dispW = naturalSize.width * baseCoverScale * nextZoom;
      const dispH = naturalSize.height * baseCoverScale * nextZoom;
      const maxX = Math.max(0, (dispW - frameSize.width) / 2);
      const maxY = Math.max(0, (dispH - frameSize.height) / 2);
      return {
        x: clamp(nextX, -maxX, maxX),
        y: clamp(nextY, -maxY, maxY),
      };
    };
  }, [naturalSize, baseCoverScale, frameSize]);

  function updateZoom(nextZoomRaw: number) {
    const nextZoom = clamp(Number(nextZoomRaw.toFixed(3)), MIN_ZOOM, MAX_ZOOM);
    setZoom(nextZoom);
    setOffset((prev) => clampOffset(prev.x, prev.y, nextZoom));
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!naturalSize || exporting) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    };
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    setOffset(clampOffset(drag.originX + dx, drag.originY + dy, zoom));
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>) {
    if (!naturalSize || exporting) return;
    event.preventDefault();
    const step = event.deltaY > 0 ? -0.1 : 0.1;
    updateZoom(zoom + step);
  }

  async function handleConfirmCrop() {
    const img = imgRef.current;
    if (!img || !naturalSize || exporting) return;

    setExporting(true);
    setLoadError("");
    try {
      const dispScale = baseCoverScale * zoom;
      const dispW = naturalSize.width * dispScale;
      const dispH = naturalSize.height * dispScale;
      const imgLeftInFrame = (frameSize.width - dispW) / 2 + offset.x;
      const imgTopInFrame = (frameSize.height - dispH) / 2 + offset.y;

      const srcX = clamp(-imgLeftInFrame / dispScale, 0, naturalSize.width);
      const srcY = clamp(-imgTopInFrame / dispScale, 0, naturalSize.height);
      const srcW = clamp(frameSize.width / dispScale, 1, naturalSize.width - srcX);
      const srcH = clamp(frameSize.height / dispScale, 1, naturalSize.height - srcY);

      const canvas = document.createElement("canvas");
      canvas.width = effectiveTarget.width;
      canvas.height = effectiveTarget.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("浏览器不支持 Canvas 裁剪");

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      const preferJpeg =
        file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name);
      let outputMime: "image/png" | "image/jpeg" = preferJpeg ? "image/jpeg" : "image/png";

      if (outputMime === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, canvas.width, canvas.height);

      const toBlob = (mime: "image/png" | "image/jpeg", quality?: number) =>
        new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));

      let blob = await toBlob(outputMime, outputMime === "image/jpeg" ? 0.92 : undefined);
      // If PNG exceeds 4MB, re-encode cleanly as high-quality JPEG for faster NetEase upload
      if (blob && outputMime === "image/png" && blob.size > 4 * 1024 * 1024) {
        outputMime = "image/jpeg";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, canvas.width, canvas.height);
        blob = await toBlob("image/jpeg", 0.92);
      }

      if (!blob) throw new Error("生成裁剪图片失败");
      const croppedFile = new File([blob], buildOutputFileName(file.name, outputMime), {
        type: outputMime,
      });
      onConfirm(croppedFile);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "裁剪图片失败");
      setExporting(false);
    }
  }

  const isExactMatch =
    Boolean(naturalSize) &&
    naturalSize!.width === effectiveTarget.width &&
    naturalSize!.height === effectiveTarget.height &&
    (file.type === "image/png" || file.type === "image/jpeg");

  const displayImageStyle = useMemo(() => {
    if (!naturalSize) return undefined;
    const scale = baseCoverScale * zoom;
    const width = naturalSize.width * scale;
    const height = naturalSize.height * scale;
    const left = (frameSize.width - width) / 2 + offset.x;
    const top = (frameSize.height - height) / 2 + offset.y;
    return {
      width: `${width}px`,
      height: `${height}px`,
      transform: `translate3d(${left}px, ${top}px, 0)`,
    };
  }, [naturalSize, baseCoverScale, zoom, frameSize, offset]);

  return (
    <div
      className="mailbox-backdrop is-nested-top"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) onCancel();
      }}
    >
      <div className="release-dialog image-cropper-dialog">
        <header className="release-dialog-head">
          <h3>
            <Crop size={16} aria-hidden="true" />
            {title}
          </h3>
          <button
            type="button"
            className="icon-button"
            aria-label="关闭图片裁剪"
            disabled={exporting}
            onClick={onCancel}
          >
            <X size={16} />
          </button>
        </header>

        <div className="release-dialog-body">
          <div className="image-cropper-meta">
            <span>
              目标规格：<strong>{effectiveTarget.width} × {effectiveTarget.height}</strong> px
            </span>
            {naturalSize ? (
              <span>
                原图尺寸：{naturalSize.width} × {naturalSize.height} px
                {isExactMatch ? <em className="is-match"> · 尺寸已精确匹配</em> : null}
              </span>
            ) : null}
          </div>

          <div className="image-cropper-stage-wrap">
            <div
              className="image-cropper-frame"
              style={{ width: `${frameSize.width}px`, height: `${frameSize.height}px` }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onWheel={handleWheel}
            >
              {objectUrl ? (
                <img
                  ref={imgRef}
                  src={objectUrl}
                  alt="待裁剪图片"
                  draggable={false}
                  style={displayImageStyle}
                  className={naturalSize ? "is-ready" : ""}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setNaturalSize({ width: el.naturalWidth, height: el.naturalHeight });
                    }
                  }}
                  onError={() => setLoadError("无法读取该图片，请确认文件格式有效")}
                />
              ) : null}
              <div className="image-cropper-grid" aria-hidden="true" />
            </div>
          </div>

          <div className="image-cropper-controls">
            <button
              type="button"
              className="icon-button"
              aria-label="缩小"
              disabled={!naturalSize || exporting || zoom <= MIN_ZOOM}
              onClick={() => updateZoom(zoom - 0.15)}
            >
              <ZoomOut size={15} />
            </button>
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={0.01}
              aria-label="缩放比例"
              disabled={!naturalSize || exporting}
              value={zoom}
              onChange={(e) => updateZoom(Number(e.target.value))}
            />
            <button
              type="button"
              className="icon-button"
              aria-label="放大"
              disabled={!naturalSize || exporting || zoom >= MAX_ZOOM}
              onClick={() => updateZoom(zoom + 0.15)}
            >
              <ZoomIn size={15} />
            </button>
            <span className="image-cropper-zoom-label">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className="panel-tool"
              disabled={!naturalSize || exporting}
              onClick={() => {
                setZoom(1);
                setOffset({ x: 0, y: 0 });
              }}
            >
              <RotateCcw size={13} />
              重置
            </button>
          </div>

          <p className="release-hint-note">
            拖动画面调整取景位置，滚轮或滑块缩放，确认后将自动按 {effectiveTarget.width} ×{" "}
            {effectiveTarget.height} 像素输出并上传至网易服务器。
          </p>

          {loadError ? <p className="release-form-error">{loadError}</p> : null}

          <div className="release-dialog-foot">
            <button
              type="button"
              className="panel-tool"
              disabled={exporting}
              onClick={onCancel}
            >
              取消
            </button>
            {isExactMatch ? (
              <button
                type="button"
                className="panel-tool"
                disabled={exporting}
                onClick={() => onConfirm(file)}
              >
                <Maximize2 size={13} />
                直接上传原图
              </button>
            ) : null}
            <button
              type="button"
              className="panel-tool primary-tool"
              disabled={!naturalSize || exporting}
              onClick={() => void handleConfirmCrop()}
            >
              {exporting ? <Loader2 size={14} className="is-spinning" /> : <Check size={14} />}
              裁剪并上传
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
