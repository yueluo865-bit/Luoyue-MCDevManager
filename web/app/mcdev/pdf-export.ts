import type { PeriodProfitPdfModule, PeriodProfitPeriod, RealtimeIncomeItem, RealtimePayload } from "./types";
import { formatFullShanghaiTime, formatMoney, formatNumber, formatStatisticsDays } from "./formatters";
import { sanitizeFileNamePart } from "./excel-export";

type PdfFontTheme = "hei" | "song" | "sans" | "mono";

type PdfTextStyle = {
  align?: CanvasTextAlign;
  chineseFont?: string;
  chineseWeight?: number;
  color?: string;
  maxWidth?: number;
  numberFont?: string;
  size: number;
  theme?: PdfFontTheme;
  weight?: number;
};

type CanvasPdfPage = {
  ctx: CanvasRenderingContext2D;
  commands: Array<(ctx: CanvasRenderingContext2D) => void>;
  fontPairs: Map<string, PdfFontPair>;
  cursorY: number;
};

type PdfFontPair = {
  textFont: string;
  numberFont: string;
  textBaseline: number;
  numberBaseline: number;
};

const PDF_PAGE_WIDTH = 595.28;
const PDF_PAGE_HEIGHT = 841.89;
const PDF_MARGIN = 34;
const PDF_CONTENT_WIDTH = PDF_PAGE_WIDTH - PDF_MARGIN * 2;
const PDF_CANVAS_SCALE = 5;

const PDF_SANS_FONT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
const PDF_SANS_NUMBER_FONT_STACK = '"SF Pro Display", "SF Pro Text", -apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", Arial, sans-serif';
const PDF_MONO_FONT_STACK = '"SF Mono", Menlo, "Cascadia Mono", Consolas, "Courier New", monospace';
const PDF_HEI_FONT_STACK = PDF_SANS_FONT_STACK;
const PDF_SONG_FONT_STACK = '"SimSun", "Songti SC", STSong, serif';
const PDF_HEI_NUMBER_FONT_STACK = PDF_SANS_NUMBER_FONT_STACK;
const PDF_SONG_NUMBER_FONT_STACK = '"Luoyue Bodoni 72", "Bodoni 72", "Times New Roman", serif';

// Modern Editorial Financial Statement Palette (Slate + Emerald + Warm Amber + Rose)
const PDF_INK = "#0f172a";
const PDF_SLATE_800 = "#1e293b";
const PDF_SLATE_700 = "#334155";
const PDF_MUTED = "#64748b";
const PDF_LIGHT_MUTED = "#94a3b8";
const PDF_LINE = "#e2e8f0";
const PDF_LINE_STRONG = "#cbd5e1";
const PDF_PANEL = "#f8fafc";
const PDF_PANEL_ALT = "#f1f5f9";
const PDF_GREEN = "#047857";
const PDF_GREEN_BRIGHT = "#10b981";
const PDF_GREEN_ACCENT = "#059669";
const PDF_PANEL_GREEN = "#ecfdf5";
const PDF_GREEN_BORDER = "#a7f3d0";
const PDF_GOLD = "#b45309";
const PDF_GOLD_BRIGHT = "#f59e0b";
const PDF_PANEL_GOLD = "#fffbeb";
const PDF_GOLD_TINT = "#fffdf5";
const PDF_GOLD_BORDER = "#fde68a";
const PDF_ROSE = "#be123c";
const PDF_ROSE_BRIGHT = "#f43f5e";
const PDF_PANEL_ROSE = "#fff1f2";
const PDF_ROSE_BORDER = "#fecdd3";
const PDF_SKY = "#0284c7";
const PDF_INDIGO = "#4f46e5";

async function loadRealtimePdfFonts() {
  if (!("fonts" in document)) return;
  await Promise.allSettled([
    document.fonts.load('400 14px "Luoyue Bodoni 72"'),
    document.fonts.load('700 14px "Luoyue Bodoni 72"'),
    document.fonts.ready,
  ]);
}

const isPdfLatinNumberRunChar = (char: string) => {
  const codePoint = char.codePointAt(0) ?? 0;
  return codePoint <= 0x007f || char === "¥" || char === "￥";
};

const getPdfCanvasFont = (style: PdfTextStyle, useNumberFont: boolean) => {
  const theme = style.theme ?? "song";
  const family = useNumberFont
    ? style.numberFont ?? (
        theme === "song"
          ? PDF_SONG_NUMBER_FONT_STACK
          : theme === "mono"
            ? PDF_MONO_FONT_STACK
            : theme === "hei"
              ? PDF_HEI_NUMBER_FONT_STACK
              : PDF_SANS_NUMBER_FONT_STACK
      )
    : style.chineseFont ?? (
        theme === "song"
          ? PDF_SONG_FONT_STACK
          : theme === "hei"
            ? PDF_HEI_FONT_STACK
            : PDF_SANS_FONT_STACK
      );
  const weight = useNumberFont ? style.weight ?? 400 : style.chineseWeight ?? style.weight ?? 400;
  return `${weight} ${style.size}px ${family}`;
};

const splitPdfTextRuns = (value: string | number) => {
  const runs: Array<{ text: string; useNumberFont: boolean }> = [];
  for (const char of Array.from(String(value))) {
    const useNumberFont = isPdfLatinNumberRunChar(char);
    const last = runs[runs.length - 1];
    if (last && last.useNumberFont === useNumberFont) {
      last.text += char;
    } else {
      runs.push({ text: char, useNumberFont });
    }
  }
  return runs;
};

function createCanvasPdfPage() {
  const canvas = document.createElement("canvas");
  // Layout only needs font metrics; allocate the full bitmap one page at a time.
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前浏览器无法创建 PDF 画布。");
  return { ctx, commands: [] as CanvasPdfPage["commands"], fontPairs: new Map<string, PdfFontPair>(), cursorY: PDF_MARGIN };
}

function getPdfFontPair(page: CanvasPdfPage, style: PdfTextStyle): PdfFontPair {
  const key = `${style.theme ?? "song"}:${style.chineseFont ?? ""}:${style.chineseWeight ?? ""}:${style.numberFont ?? ""}:${style.weight ?? 400}:${style.size}`;
  const cached = page.fontPairs.get(key);
  if (cached) return cached;
  const ctx = page.ctx;
  // Measure at a large reference size so small-font hinting cannot shift mixed-script lines.
  const referenceSize = 100;
  const referenceStyle = { ...style, size: referenceSize };
  ctx.font = getPdfCanvasFont(referenceStyle, false);
  ctx.textBaseline = "alphabetic";
  const chinese = ctx.measureText("国");
  ctx.textBaseline = "top";
  const chineseTop = ctx.measureText("国");
  ctx.textBaseline = "alphabetic";
  ctx.font = getPdfCanvasFont(referenceStyle, true);
  const latin = ctx.measureText("H0");
  const chineseAscent = chinese.actualBoundingBoxAscent;
  const chineseDescent = chinese.actualBoundingBoxDescent;
  const latinHeight = latin.actualBoundingBoxAscent + latin.actualBoundingBoxDescent;
  const chineseHeight = chineseAscent + chineseDescent;
  const numberScale = latinHeight > 0 && chineseHeight > 0
    ? Math.min(1.3, Math.max(0.85, chineseHeight * 0.92 / latinHeight))
    : 1;
  const unit = style.size / referenceSize;
  const textBaseline = (chineseAscent - chineseTop.actualBoundingBoxAscent) * unit;
  // Match cap/digit optical centers while preserving the Chinese line's existing position.
  const opticalOffset = ((chineseDescent - chineseAscent)
    - (latin.actualBoundingBoxDescent - latin.actualBoundingBoxAscent) * numberScale) * unit / 2;
  const pair = {
    textFont: getPdfCanvasFont(style, false),
    numberFont: getPdfCanvasFont({ ...style, size: style.size * numberScale }, true),
    textBaseline,
    numberBaseline: textBaseline + opticalOffset,
  };
  page.fontPairs.set(key, pair);
  return pair;
}

function measurePdfCanvasText(page: CanvasPdfPage, value: string | number, style: PdfTextStyle) {
  const pair = getPdfFontPair(page, style);
  return splitPdfTextRuns(value).reduce((width, run) => {
    page.ctx.font = run.useNumberFont ? pair.numberFont : pair.textFont;
    return width + page.ctx.measureText(run.text).width;
  }, 0);
}

function truncatePdfCanvasText(page: CanvasPdfPage, value: string | number, maxWidth: number, style: PdfTextStyle) {
  const text = String(value);
  if (measurePdfCanvasText(page, text, style) <= maxWidth) return text;
  const suffix = "...";
  let result = "";
  for (const char of Array.from(text)) {
    if (measurePdfCanvasText(page, `${result}${char}${suffix}`, style) > maxWidth) break;
    result += char;
  }
  return `${result}${suffix}`;
}

function wrapPdfCanvasText(
  page: CanvasPdfPage,
  value: string | number,
  maxWidth: number,
  style: PdfTextStyle,
  maxLines = Number.POSITIVE_INFINITY,
) {
  const lines: string[] = [];
  // Keep Latin words intact when they fit; long IDs can still wrap safely.
  const tokens = String(value).match(/[A-Za-z0-9][A-Za-z0-9_./:+-]*|[ \t]+|\n|./gu) ?? [];
  const chars = tokens.flatMap((token) => measurePdfCanvasText(page, token, style) > maxWidth ? Array.from(token) : [token]);
  let current = "";
  let truncated = false;

  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (char === "\n") {
      lines.push(current);
      current = "";
      if (lines.length >= maxLines) {
        truncated = index < chars.length - 1;
        break;
      }
      continue;
    }
    const next = `${current}${char}`;
    if (current && measurePdfCanvasText(page, next, style) > maxWidth) {
      lines.push(current.trimEnd());
      current = char.trimStart();
      if (lines.length >= maxLines) {
        truncated = true;
        break;
      }
    } else {
      current = next;
    }
  }

  if (current && lines.length < maxLines) lines.push(current);
  if (!lines.length) lines.push("");
  if (truncated && lines.length) {
    lines[lines.length - 1] = truncatePdfCanvasText(page, `${lines[lines.length - 1]}...`, maxWidth, style);
  }
  return lines;
}

function drawPdfText(page: CanvasPdfPage, text: string | number, x: number, top: number, style: PdfTextStyle) {
  const value = style.maxWidth ? truncatePdfCanvasText(page, text, style.maxWidth, style) : String(text);
  const width = measurePdfCanvasText(page, value, style);
  const pair = getPdfFontPair(page, style);
  let cursorX = style.align === "right" ? x - width : style.align === "center" ? x - width / 2 : x;
  for (const run of splitPdfTextRuns(value)) {
    const font = run.useNumberFont ? pair.numberFont : pair.textFont;
    const baseline = top + (run.useNumberFont ? pair.numberBaseline : pair.textBaseline);
    const runX = cursorX;
    page.ctx.font = font;
    page.commands.push((ctx) => {
      ctx.font = font;
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = style.color ?? PDF_INK;
      ctx.fillText(run.text, runX, baseline);
    });
    cursorX += page.ctx.measureText(run.text).width;
  }
}

/* ============================================================================
   Modern Vector Primitives (Rounded Rects, Gradients, Pills, Stacked Bars)
   ============================================================================ */

function buildRoundedPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  top: number,
  width: number,
  height: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  if (r > 0) {
    ctx.moveTo(x + r, top);
    ctx.lineTo(x + width - r, top);
    ctx.quadraticCurveTo(x + width, top, x + width, top + r);
    ctx.lineTo(x + width, top + height - r);
    ctx.quadraticCurveTo(x + width, top + height, x + width - r, top + height);
    ctx.lineTo(x + r, top + height);
    ctx.quadraticCurveTo(x, top + height, x, top + height - r);
    ctx.lineTo(x, top + r);
    ctx.quadraticCurveTo(x, top, x + r, top);
    ctx.closePath();
  } else {
    ctx.rect(x, top, width, height);
  }
}

type PdfGradientSpec = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  stops: Array<[number, string]>;
};

function drawPdfRect(
  page: CanvasPdfPage,
  x: number,
  top: number,
  width: number,
  height: number,
  options: {
    fill?: string;
    gradient?: PdfGradientSpec;
    radius?: number;
    stroke?: string;
    lineWidth?: number;
    shadow?: { color: string; blur: number; offsetY?: number };
  } = {},
) {
  const radius = Math.min(options.radius ?? 0, width / 2, height / 2);
  page.commands.push((ctx) => {
    ctx.save();
    if (options.shadow) {
      ctx.shadowColor = options.shadow.color;
      ctx.shadowBlur = options.shadow.blur;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = options.shadow.offsetY ?? 2;
    }
    buildRoundedPath(ctx, x, top, width, height, radius);
    if (options.gradient) {
      const grad = ctx.createLinearGradient(
        options.gradient.x0,
        options.gradient.y0,
        options.gradient.x1,
        options.gradient.y1,
      );
      for (const [offset, color] of options.gradient.stops) {
        grad.addColorStop(offset, color);
      }
      ctx.fillStyle = grad;
      ctx.fill();
    } else if (options.fill) {
      ctx.fillStyle = options.fill;
      ctx.fill();
    }
    if (options.shadow) {
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }
    if (options.stroke) {
      ctx.lineWidth = options.lineWidth ?? 0.75;
      ctx.strokeStyle = options.stroke;
      ctx.stroke();
    }
    ctx.restore();
  });
}

function drawPdfCircle(
  page: CanvasPdfPage,
  cx: number,
  cy: number,
  radius: number,
  options: { fill?: string; stroke?: string; lineWidth?: number } = {},
) {
  page.commands.push((ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    if (options.fill) {
      ctx.fillStyle = options.fill;
      ctx.fill();
    }
    if (options.stroke) {
      ctx.lineWidth = options.lineWidth ?? 0.75;
      ctx.strokeStyle = options.stroke;
      ctx.stroke();
    }
    ctx.restore();
  });
}

function drawPdfLine(
  page: CanvasPdfPage,
  x1: number,
  top1: number,
  x2: number,
  top2: number,
  color = PDF_LINE,
  lineWidth = 0.65,
) {
  page.commands.push((ctx) => {
    ctx.save();
    ctx.beginPath();
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = color;
    ctx.moveTo(x1, top1);
    ctx.lineTo(x2, top2);
    ctx.stroke();
    ctx.restore();
  });
}

function drawPdfFittedText(
  page: CanvasPdfPage,
  text: string,
  x: number,
  y: number,
  width: number,
  style: PdfTextStyle,
) {
  const measured = measurePdfCanvasText(page, text, style);
  const nextSize = measured > width && measured > 0 ? style.size * (width / measured) : style.size;
  const verticalNudge = (style.size - nextSize) * 0.45;
  drawPdfText(page, text, x, y + verticalNudge, { ...style, size: nextSize });
}

function drawPdfPill(
  page: CanvasPdfPage,
  text: string,
  x: number,
  top: number,
  options: {
    bg: string;
    color: string;
    border?: string;
    size?: number;
    weight?: number;
    padX?: number;
    height?: number;
    radius?: number;
    align?: "left" | "right";
    theme?: PdfFontTheme;
  },
) {
  const size = options.size ?? 7.5;
  const padX = options.padX ?? 6.5;
  const height = options.height ?? Math.round(size + 7);
  const style: PdfTextStyle = {
    size,
    color: options.color,
    weight: options.weight ?? 600,
    theme: options.theme ?? "sans",
  };
  const textWidth = measurePdfCanvasText(page, text, style);
  const pillWidth = textWidth + padX * 2;
  const startX = options.align === "right" ? x - pillWidth : x;
  const radius = options.radius ?? height / 2;
  drawPdfRect(page, startX, top, pillWidth, height, {
    fill: options.bg,
    stroke: options.border,
    lineWidth: 0.6,
    radius,
  });
  drawPdfText(page, text, startX + padX, top + (height - size) / 2 - 0.5, style);
  return { width: pillWidth, height, x: startX };
}

function drawPdfStackedBar(
  page: CanvasPdfPage,
  x: number,
  top: number,
  width: number,
  height: number,
  segments: Array<{ value: number; color: string }>,
) {
  const positive = segments.filter((seg) => seg.value > 0);
  const total = positive.reduce((sum, seg) => sum + seg.value, 0);
  const radius = height / 2;
  drawPdfRect(page, x, top, width, height, { fill: PDF_PANEL_ALT, radius });
  if (total <= 0) return;

  page.commands.push((ctx) => {
    ctx.save();
    buildRoundedPath(ctx, x, top, width, height, radius);
    ctx.clip();
    let offset = 0;
    positive.forEach((seg, index) => {
      const segW = index === positive.length - 1
        ? Math.max(0, width - offset)
        : Math.max(2, (seg.value / total) * width);
      ctx.fillStyle = seg.color;
      ctx.fillRect(x + offset, top, segW, height);
      if (index > 0) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x + offset - 0.6, top, 1.2, height);
      }
      offset += segW;
    });
    ctx.restore();
  });
}

function drawPdfMasthead(
  page: CanvasPdfPage,
  {
    eyebrow,
    title,
    subtitle,
    badgeText,
    badgeBg,
    badgeColor,
    badgeBorder,
    userName,
    generatedAt,
  }: {
    eyebrow: string;
    title: string;
    subtitle: string;
    badgeText: string;
    badgeBg: string;
    badgeColor: string;
    badgeBorder: string;
    userName: string;
    generatedAt: string;
  },
) {
  const x = PDF_MARGIN;
  const top = page.cursorY;
  const width = PDF_CONTENT_WIDTH;
  const height = 108;
  const radius = 12;

  // Deep ink-slate executive banner with clipped decorative geometry and top accent bar
  drawPdfRect(page, x, top, width, height, {
    radius,
    gradient: {
      x0: x,
      y0: top,
      x1: x + width,
      y1: top + height,
      stops: [
        [0, "#0f172a"],
        [0.62, "#16243a"],
        [1, "#1e293b"],
      ],
    },
    shadow: { color: "rgba(15, 23, 42, 0.14)", blur: 10, offsetY: 4 },
  });

  page.commands.push((ctx) => {
    ctx.save();
    buildRoundedPath(ctx, x, top, width, height, radius);
    ctx.clip();
    // Subtle decorative radial arcs on right side
    ctx.strokeStyle = "rgba(16, 185, 129, 0.11)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x + width - 34, top + 24, 58, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(16, 185, 129, 0.06)";
    ctx.beginPath();
    ctx.arc(x + width - 20, top + 16, 86, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x + width - 92, top + 98, 64, 0, Math.PI * 2);
    ctx.stroke();
    // Top crisp dual accent bar (Emerald + Gold)
    ctx.fillStyle = PDF_GREEN_BRIGHT;
    ctx.fillRect(x, top, width * 0.74, 3);
    ctx.fillStyle = PDF_GOLD_BRIGHT;
    ctx.fillRect(x + width * 0.74, top, width * 0.26, 3);
    ctx.restore();
  });

  // Eyebrow row
  drawPdfCircle(page, x + 20, top + 20.5, 3, { fill: PDF_GREEN_BRIGHT });
  drawPdfText(page, eyebrow, x + 28, top + 16, {
    size: 8,
    weight: 600,
    theme: "sans",
    color: "#94a3b8",
  });
  drawPdfPill(page, badgeText, x + width - 16, top + 13, {
    bg: badgeBg,
    color: badgeColor,
    border: badgeBorder,
    size: 7.5,
    weight: 600,
    height: 17,
    padX: 8,
    align: "right",
  });

  // Title & subtitle
  drawPdfFittedText(page, title, x + 18, top + 34, width - 36, {
    size: 18.5,
    weight: 700,
    theme: "sans",
    color: "#ffffff",
  });
  drawPdfFittedText(page, subtitle, x + 18, top + 59, width - 36, {
    size: 9,
    weight: 400,
    theme: "sans",
    color: "#cbd5e1",
  });

  // Bottom metadata strip
  drawPdfLine(page, x + 18, top + 78, x + width - 18, top + 78, "rgba(255, 255, 255, 0.12)", 0.6);
  drawPdfFittedText(page, `开发者：${userName}`, x + 18, top + 85, width * 0.52, {
    size: 8.5,
    weight: 500,
    theme: "sans",
    color: "#e2e8f0",
  });
  drawPdfText(page, `生成于 ${generatedAt}`, x + width - 18, top + 85, {
    size: 8,
    weight: 400,
    theme: "sans",
    color: "#94a3b8",
    align: "right",
  });

  page.cursorY = top + height + 14;
}

function drawPdfSectionHeading(
  page: CanvasPdfPage,
  title: string,
  countText: string,
  showSourceLegend = true,
) {
  const y = page.cursorY;
  const right = PDF_PAGE_WIDTH - PDF_MARGIN;
  drawPdfRect(page, PDF_MARGIN, y + 1.5, 3.5, 12.5, { fill: PDF_GREEN_ACCENT, radius: 1.75 });
  const titleStyle: PdfTextStyle = { size: 11.5, weight: 700, theme: "sans", color: PDF_INK };
  drawPdfText(page, title, PDF_MARGIN + 9, y + 1, titleStyle);
  const titleW = measurePdfCanvasText(page, title, titleStyle);
  if (countText) {
    drawPdfPill(page, countText, PDF_MARGIN + 16 + titleW, y, {
      bg: PDF_PANEL_ALT,
      color: PDF_SLATE_700,
      size: 7.5,
      weight: 600,
      height: 16,
      padX: 6.5,
    });
  }
  if (showSourceLegend) {
    const lobbyStyle: PdfTextStyle = { size: 8, weight: 600, theme: "sans", color: PDF_GOLD };
    const regStyle: PdfTextStyle = { size: 8, weight: 600, theme: "sans", color: PDF_GREEN };
    const lobbyW = measurePdfCanvasText(page, "联大商品", lobbyStyle);
    const regW = measurePdfCanvasText(page, "普通资源", regStyle);
    const lobbyTextX = right - lobbyW;
    drawPdfCircle(page, lobbyTextX - 6, y + 7.5, 2.8, { fill: PDF_GOLD_BRIGHT });
    drawPdfText(page, "联大商品", lobbyTextX, y + 3.5, lobbyStyle);
    const regTextX = lobbyTextX - 18 - regW;
    drawPdfCircle(page, regTextX - 6, y + 7.5, 2.8, { fill: PDF_GREEN_BRIGHT });
    drawPdfText(page, "普通资源", regTextX, y + 3.5, regStyle);
  }
  page.cursorY = y + 23;
}

function drawPdfRunningHeader(page: CanvasPdfPage, leftTitle: string, rightLabel: string) {
  const top = 20;
  const right = PDF_PAGE_WIDTH - PDF_MARGIN;
  drawPdfCircle(page, PDF_MARGIN + 3, top + 4.5, 2.5, { fill: PDF_GREEN_BRIGHT });
  drawPdfFittedText(page, `Luoyue MCDevManager · ${leftTitle}`, PDF_MARGIN + 10, top, PDF_CONTENT_WIDTH * 0.65, {
    size: 8,
    weight: 600,
    theme: "sans",
    color: PDF_MUTED,
  });
  drawPdfText(page, rightLabel, right, top, {
    size: 8,
    weight: 500,
    theme: "sans",
    color: PDF_LIGHT_MUTED,
    align: "right",
  });
  drawPdfLine(page, PDF_MARGIN, top + 16, right, top + 16, PDF_LINE, 0.65);
  page.cursorY = top + 26;
}

function drawPdfReportFooter(pages: CanvasPdfPage[], subtitle = "开发者收益报表") {
  pages.forEach((page, index) => {
    const lineY = PDF_PAGE_HEIGHT - 36;
    const textY = PDF_PAGE_HEIGHT - 27;
    const right = PDF_PAGE_WIDTH - PDF_MARGIN;
    drawPdfLine(page, PDF_MARGIN, lineY, right, lineY, PDF_LINE, 0.65);
    drawPdfText(page, `Luoyue MCDevManager · ${subtitle}`, PDF_MARGIN, textY, {
      size: 7.5,
      weight: 500,
      theme: "sans",
      color: PDF_LIGHT_MUTED,
    });
    drawPdfPill(page, `第 ${index + 1} / ${pages.length} 页`, right, textY - 2.5, {
      bg: PDF_PANEL_ALT,
      color: PDF_MUTED,
      size: 7.2,
      weight: 600,
      height: 14,
      padX: 7,
      align: "right",
    });
  });
}

async function buildPdfBlobFromCanvasPages(pages: CanvasPdfPage[], title = "Luoyue 实时收益资源明细") {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "pt", format: [PDF_PAGE_WIDTH, PDF_PAGE_HEIGHT], compress: true });
  pdf.setProperties({ title, creator: "Luoyue MCDevManager" });
  const canvas = document.createElement("canvas");
  try {
    pages.forEach((page, index) => {
      canvas.width = Math.round(PDF_PAGE_WIDTH * PDF_CANVAS_SCALE);
      canvas.height = Math.round(PDF_PAGE_HEIGHT * PDF_CANVAS_SCALE);
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) throw new Error("当前浏览器无法创建 PDF 画布。");
      ctx.scale(PDF_CANVAS_SCALE, PDF_CANVAS_SCALE);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, PDF_PAGE_WIDTH, PDF_PAGE_HEIGHT);
      ctx.textBaseline = "top";
      ctx.lineWidth = 0.65;
      page.commands.forEach((draw) => draw(ctx));
      if (index > 0) pdf.addPage();
      // PNG and Flate compression preserve fine text strokes without JPEG artifacts.
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, PDF_PAGE_WIDTH, PDF_PAGE_HEIGHT, `page-${index}`, "FAST");
      canvas.width = 1;
      canvas.height = 1;
    });
    return pdf.output("blob");
  } finally {
    canvas.width = 1;
    canvas.height = 1;
    pages.forEach((page) => {
      page.ctx.canvas.width = 1;
      page.ctx.canvas.height = 1;
    });
  }
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ============================================================================
   1. Realtime Income PDF Export (Modern Editorial Layout)
   ============================================================================ */

async function downloadRealtimeIncomePdf({
  userName,
  data,
  items,
}: {
  userName: string;
  data: RealtimePayload;
  items: RealtimeIncomeItem[];
}) {
  const pages: CanvasPdfPage[] = [createCanvasPdfPage()];
  pages[0].cursorY = 28;
  const currentPage = () => pages[pages.length - 1];
  const runningHeaderTitle = `实时收益资源明细 (${data.checkDay})`;

  const addPage = () => {
    const next = createCanvasPdfPage();
    pages.push(next);
    drawPdfRunningHeader(next, runningHeaderTitle, "资源收益明细（续）");
    return next;
  };
  const ensureSpace = (height: number) => {
    if (currentPage().cursorY + height > PDF_PAGE_HEIGHT - 48) return addPage();
    return currentPage();
  };
  const sans = (size: number, color = PDF_INK, weight = 400): PdfTextStyle => ({
    color,
    size,
    theme: "sans",
    weight,
  });
  const mono = (size: number, color = PDF_MUTED, weight = 400): PdfTextStyle => ({
    color,
    size,
    theme: "mono",
    weight,
  });

  const sortedItems = [...items].sort((a, b) => b.income - a.income || b.diamonds - a.diamonds || b.orders - a.orders);
  const officialItems = sortedItems.filter((item) => item.source !== "lobby");
  const lobbyItems = sortedItems.filter((item) => item.source === "lobby");
  const detailRange = data.timeRange
    ? `${formatFullShanghaiTime(new Date(data.timeRange.beginTime))}  至  ${formatFullShanghaiTime(new Date(data.timeRange.endTime))}`
    : `${data.checkDay} 00:00:00  至  ${data.checkDay} 23:59:59`;
  const generatedAt = formatFullShanghaiTime(new Date());
  const right = PDF_PAGE_WIDTH - PDF_MARGIN;

  // 1. Executive Masthead
  drawPdfMasthead(currentPage(), {
    eyebrow: "LUOYUE MCDEVMANAGER · 实时收益报表",
    title: "实时收益资源明细",
    subtitle: `统计时段：${detailRange}`,
    badgeText: "实时快照",
    badgeBg: "rgba(16, 185, 129, 0.18)",
    badgeColor: "#6ee7b7",
    badgeBorder: "rgba(16, 185, 129, 0.35)",
    userName,
    generatedAt,
  });

  // 2. Hero Summary + Source Composition Card
  const heroPage = currentPage();
  const heroTop = heroPage.cursorY;
  const heroHeight = 122;
  drawPdfRect(heroPage, PDF_MARGIN, heroTop, PDF_CONTENT_WIDTH, heroHeight, {
    fill: "#ffffff",
    stroke: PDF_LINE,
    lineWidth: 0.85,
    radius: 12,
    shadow: { color: "rgba(15, 23, 42, 0.04)", blur: 6, offsetY: 2 },
  });
  drawPdfRect(heroPage, PDF_MARGIN + 1, heroTop + 14, 3.5, 44, { fill: PDF_GREEN_ACCENT, radius: 1.75 });

  // Top 4 primary KPIs
  const primaryKpis: Array<{ label: string; value: string; accent: string; hero?: boolean }> = [
    { label: "当日预计总收益", value: formatMoney(data.totalIncome), accent: PDF_GREEN, hero: true },
    { label: "合计钻石", value: formatNumber(data.totalDiamonds), accent: PDF_INK },
    { label: "成交订单数", value: `${formatNumber(data.orderCount)} 单`, accent: PDF_INK },
    { label: "有收益资源", value: `${formatNumber(data.incomeResourceCount)} 个`, accent: PDF_INK },
  ];
  const colWidths = [184, 118, 108, PDF_CONTENT_WIDTH - 184 - 118 - 108];
  let kpiX = PDF_MARGIN;
  primaryKpis.forEach((kpi, idx) => {
    if (idx > 0) {
      drawPdfLine(heroPage, kpiX, heroTop + 16, kpiX, heroTop + 56, PDF_LINE, 0.65);
    }
    const padL = idx === 0 ? 16 : 14;
    drawPdfText(heroPage, kpi.label, kpiX + padL, heroTop + 14, sans(8, PDF_MUTED, 600));
    drawPdfFittedText(
      heroPage,
      kpi.value,
      kpiX + padL,
      heroTop + (kpi.hero ? 30 : 33),
      colWidths[idx] - padL - 10,
      sans(kpi.hero ? 22 : 16, kpi.accent, 700),
    );
    kpiX += colWidths[idx];
  });

  // Composition bar section
  drawPdfLine(heroPage, PDF_MARGIN + 14, heroTop + 68, right - 14, heroTop + 68, PDF_LINE, 0.65);
  const regIncome = Math.max(0, data.resourceTotalIncome ?? 0);
  const lobbyIncome = Math.max(0, data.lobbyTotalIncome ?? 0);
  const totalComp = regIncome + lobbyIncome;
  const regPct = totalComp > 0 ? ((regIncome / totalComp) * 100).toFixed(1) : "0.0";
  const lobbyPct = totalComp > 0 ? ((lobbyIncome / totalComp) * 100).toFixed(1) : "0.0";

  drawPdfStackedBar(heroPage, PDF_MARGIN + 14, heroTop + 78, PDF_CONTENT_WIDTH - 28, 7, [
    { value: regIncome, color: PDF_GREEN_BRIGHT },
    { value: lobbyIncome, color: PDF_GOLD_BRIGHT },
  ]);

  // Composition legend strip
  drawPdfCircle(heroPage, PDF_MARGIN + 18, heroTop + 99, 3, { fill: PDF_GREEN_BRIGHT });
  drawPdfText(
    heroPage,
    `常规模组 ${formatMoney(regIncome)} (${regPct}%) · ${formatNumber(officialItems.length)} 个`,
    PDF_MARGIN + 25,
    heroTop + 94.5,
    sans(8.2, PDF_SLATE_700, 600),
  );
  drawPdfText(
    heroPage,
    `联大商品 ${formatMoney(lobbyIncome)} (${lobbyPct}%) · ${formatNumber(lobbyItems.length)} 个`,
    right - 14,
    heroTop + 94.5,
    { ...sans(8.2, PDF_GOLD, 600), align: "right" },
  );
  const lobbyLegendW = measurePdfCanvasText(
    heroPage,
    `联大商品 ${formatMoney(lobbyIncome)} (${lobbyPct}%) · ${formatNumber(lobbyItems.length)} 个`,
    sans(8.2, PDF_GOLD, 600),
  );
  drawPdfCircle(heroPage, right - 21 - lobbyLegendW, heroTop + 99, 3, { fill: PDF_GOLD_BRIGHT });

  heroPage.cursorY = heroTop + heroHeight + 16;

  // 3. Section Heading
  drawPdfSectionHeading(currentPage(), "资源收益明细", `共 ${formatNumber(sortedItems.length)} 项`);

  // Order table columns (sum = PDF_CONTENT_WIDTH = 527.28)
  const tableColumns = [
    { label: "商品 / 资源", width: 178 },
    { label: "玩家 ID", width: 88 },
    { label: "钻石", width: 62 },
    { label: "折算金额", width: 74 },
    { label: "购买时间", width: PDF_CONTENT_WIDTH - 178 - 88 - 62 - 74 },
  ];
  const drawOrderHeader = (targetPage: CanvasPdfPage) => {
    let x = PDF_MARGIN;
    drawPdfRect(targetPage, x, targetPage.cursorY, PDF_CONTENT_WIDTH, 22, {
      fill: PDF_PANEL_ALT,
      stroke: PDF_LINE,
      lineWidth: 0.6,
      radius: 5,
    });
    tableColumns.forEach((column, idx) => {
      const numeric = idx === 2 || idx === 3;
      drawPdfText(
        targetPage,
        column.label,
        numeric ? x + column.width - 8 : x + 8,
        targetPage.cursorY + 6.5,
        { ...sans(8, PDF_SLATE_700, 600), align: numeric ? "right" : "left" },
      );
      x += column.width;
    });
    targetPage.cursorY += 25;
  };

  sortedItems.forEach((item, index) => {
    const isLobby = item.source === "lobby";
    const orderItems = item.orderItems ?? [];
    const sourceColor = isLobby ? PDF_GOLD : PDF_GREEN;
    const sourceBright = isLobby ? PDF_GOLD_BRIGHT : PDF_GREEN_BRIGHT;
    const cardFill = isLobby ? PDF_GOLD_TINT : "#ffffff";
    const cardBorder = isLobby ? PDF_GOLD_BORDER : PDF_LINE;
    const badgeBg = isLobby ? PDF_PANEL_GOLD : PDF_PANEL_GREEN;
    const titleStyle = sans(11, PDF_INK, 700);
    const titleLines = wrapPdfCanvasText(currentPage(), item.itemName, PDF_CONTENT_WIDTH - 196, titleStyle, 3);
    const cardHeight = Math.max(68, 48 + titleLines.length * 16);

    const cardPage = ensureSpace(cardHeight + (orderItems.length ? 68 : 40));
    const cardStartY = cardPage.cursorY;

    // Resource header card
    drawPdfRect(cardPage, PDF_MARGIN, cardStartY, PDF_CONTENT_WIDTH, cardHeight, {
      fill: cardFill,
      stroke: cardBorder,
      lineWidth: 0.75,
      radius: 9,
    });
    drawPdfRect(cardPage, PDF_MARGIN + 1, cardStartY + 10, 3, cardHeight - 20, {
      fill: sourceBright,
      radius: 1.5,
    });

    // Rank badge square
    drawPdfRect(cardPage, PDF_MARGIN + 11, cardStartY + 12, 22, 22, {
      fill: badgeBg,
      stroke: isLobby ? PDF_GOLD_BORDER : PDF_GREEN_BORDER,
      lineWidth: 0.6,
      radius: 6,
    });
    drawPdfText(cardPage, String(index + 1).padStart(2, "0"), PDF_MARGIN + 22, cardStartY + 18, {
      ...sans(8.5, sourceColor, 700),
      align: "center",
    });

    // Top metadata pills (Source + Platform)
    const contentX = PDF_MARGIN + 41;
    const sourcePill = drawPdfPill(
      cardPage,
      item.sourceLabel ?? (isLobby ? "联大商品收益" : "常规模组收益"),
      contentX,
      cardStartY + 10,
      { bg: badgeBg, color: sourceColor, size: 7.2, weight: 600, height: 15, padX: 6 },
    );
    drawPdfPill(cardPage, item.platform.toUpperCase(), contentX + sourcePill.width + 5, cardStartY + 10, {
      bg: PDF_PANEL_ALT,
      color: PDF_SLATE_700,
      size: 7,
      weight: 600,
      height: 15,
      padX: 5.5,
    });

    // Title
    titleLines.forEach((line, lineIndex) => {
      drawPdfText(cardPage, line, contentX, cardStartY + 29 + lineIndex * 16, titleStyle);
    });
    // ID caption
    drawPdfText(cardPage, `ID ${item.itemId}`, contentX, cardStartY + 32 + titleLines.length * 16, mono(7.5, PDF_LIGHT_MUTED, 400));

    // Right financial readout
    const sharePct = data.totalIncome > 0 && item.ok ? (item.income / data.totalIncome) * 100 : 0;
    drawPdfFittedText(
      cardPage,
      item.ok ? formatMoney(item.income) : "接口失败",
      right - 14,
      cardStartY + 13,
      140,
      { ...sans(16, item.ok ? sourceColor : PDF_ROSE, 700), align: "right" },
    );
    drawPdfText(
      cardPage,
      `${formatNumber(item.diamonds)} 钻石 · ${formatNumber(item.orders)} 单`,
      right - 14,
      cardStartY + 34,
      { ...sans(8, PDF_MUTED, 500), align: "right" },
    );
    if (item.ok && sharePct > 0) {
      drawPdfPill(cardPage, `占当日 ${sharePct.toFixed(1)}%`, right - 14, cardStartY + 46, {
        bg: PDF_PANEL_ALT,
        color: PDF_SLATE_700,
        size: 6.8,
        weight: 600,
        height: 13.5,
        padX: 5.5,
        align: "right",
      });
    }

    cardPage.cursorY = cardStartY + cardHeight + 8;

    if (!item.ok) {
      const msgPage = ensureSpace(28);
      drawPdfRect(msgPage, PDF_MARGIN, msgPage.cursorY, PDF_CONTENT_WIDTH, 24, {
        fill: PDF_PANEL_ROSE,
        stroke: PDF_ROSE_BORDER,
        lineWidth: 0.6,
        radius: 6,
      });
      drawPdfText(msgPage, item.error ?? "接口失败", PDF_MARGIN + 10, msgPage.cursorY + 7, {
        ...sans(8.5, PDF_ROSE, 500),
        maxWidth: PDF_CONTENT_WIDTH - 20,
      });
      msgPage.cursorY += 34;
      return;
    }

    if (!orderItems.length) {
      const msgPage = ensureSpace(28);
      drawPdfRect(msgPage, PDF_MARGIN, msgPage.cursorY, PDF_CONTENT_WIDTH, 24, {
        fill: PDF_PANEL,
        stroke: PDF_LINE,
        lineWidth: 0.6,
        radius: 6,
      });
      drawPdfText(msgPage, "该资源仅返回汇总值，暂无逐笔订单明细。", PDF_MARGIN + 10, msgPage.cursorY + 7, sans(8.2, PDF_MUTED, 400));
      msgPage.cursorY += 34;
      return;
    }

    const headerPage = ensureSpace(52);
    drawOrderHeader(headerPage);

    orderItems.forEach((order, orderIndex) => {
      const measurePage = currentPage();
      const bodyStyle = sans(9, PDF_INK, 500);
      const playerStyle = mono(8.2, PDF_MUTED, 400);
      const timeStyle = sans(8.2, PDF_MUTED, 400);
      const productLines = wrapPdfCanvasText(measurePage, order.productName || item.itemName, tableColumns[0].width - 14, bodyStyle, 2);
      const playerLines = wrapPdfCanvasText(measurePage, order.playerId || "--", tableColumns[1].width - 12, playerStyle, 2);
      const timeLines = wrapPdfCanvasText(measurePage, (order.time || "--").replace(" ", "\n"), tableColumns[4].width - 12, timeStyle, 2);
      const lineCount = Math.max(productLines.length, playerLines.length, timeLines.length);
      const rowHeight = Math.max(25, lineCount * 12.5 + 11);

      const prevCount = pages.length;
      const rowPage = ensureSpace(rowHeight + 10);
      if (pages.length > prevCount) {
        drawPdfPill(rowPage, `${item.itemName} · 订单明细（续）`, PDF_MARGIN, rowPage.cursorY, {
          bg: badgeBg,
          color: sourceColor,
          size: 7.5,
          weight: 600,
          height: 16,
          padX: 7,
        });
        rowPage.cursorY += 20;
        drawOrderHeader(rowPage);
      }

      if (orderIndex % 2 === 1) {
        drawPdfRect(rowPage, PDF_MARGIN, rowPage.cursorY, PDF_CONTENT_WIDTH, rowHeight, { fill: PDF_PANEL });
      }
      drawPdfLine(rowPage, PDF_MARGIN, rowPage.cursorY + rowHeight, right, rowPage.cursorY + rowHeight, PDF_LINE, 0.5);

      let x = PDF_MARGIN;
      const textTop = rowPage.cursorY + 6.5;
      productLines.forEach((line, li) => {
        drawPdfText(rowPage, line, x + 8, textTop + li * 12.5, bodyStyle);
      });
      x += tableColumns[0].width;
      playerLines.forEach((line, li) => {
        drawPdfText(rowPage, line, x + 6, textTop + li * 12.5, playerStyle);
      });
      x += tableColumns[1].width;
      drawPdfText(rowPage, formatNumber(order.diamonds), x + tableColumns[2].width - 8, textTop, {
        ...sans(9, PDF_SLATE_700, 600),
        align: "right",
      });
      x += tableColumns[2].width;
      drawPdfText(rowPage, formatMoney(order.income), x + tableColumns[3].width - 8, textTop, {
        ...sans(9, sourceColor, 700),
        align: "right",
      });
      x += tableColumns[3].width;
      timeLines.forEach((line, li) => {
        drawPdfText(rowPage, line, x + 8, textTop + li * 12.5, timeStyle);
      });

      rowPage.cursorY += rowHeight;
    });
    currentPage().cursorY += 12;
  });

  drawPdfReportFooter(pages, "实时收益资源明细");
  const blob = await buildPdfBlobFromCanvasPages(pages, `Luoyue 实时收益资源明细 (${data.checkDay})`);
  downloadBlob(blob, `${sanitizeFileNamePart(`Luoyue-实时收益-${data.checkDay}`)}.pdf`);
}

/* ============================================================================
   Chinese Capital Money Formatter (Preserved for Exact Legal/Accounting Accuracy)
   ============================================================================ */

function formatChineseMoney(amount: number) {
  const value = Number.isFinite(amount) ? amount : 0;
  const parts = new Intl.NumberFormat("en-US", {
    useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2,
  }).formatToParts(Math.abs(value));
  const integer = parts.find((part) => part.type === "integer")?.value ?? "0";
  const fraction = parts.find((part) => part.type === "fraction")?.value ?? "00";
  if (integer.length > 16) return "金额超出大写范围";
  const digits = "零壹贰叁肆伍陆柒捌玖";
  const units = ["", "拾", "佰", "仟"];
  const groupUnits = ["", "万", "亿", "万亿"];
  const groups: number[] = [];
  for (let end = integer.length; end > 0; end -= 4) {
    groups.push(Number(integer.slice(Math.max(0, end - 4), end)));
  }
  let yuan = "";
  let zeroGroup = false;
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index];
    if (!group) {
      if (yuan) zeroGroup = true;
      continue;
    }
    if (yuan && (zeroGroup || group < 1000)) yuan += "零";
    zeroGroup = false;
    let section = "";
    let zeroDigit = false;
    const text = String(group);
    Array.from(text).forEach((char, position) => {
      const digit = Number(char);
      if (!digit) {
        if (section) zeroDigit = true;
      } else {
        if (zeroDigit) section += "零";
        section += digits[digit] + units[text.length - position - 1];
        zeroDigit = false;
      }
    });
    yuan += section + groupUnits[index];
  }
  const jiao = Number(fraction[0]);
  const fen = Number(fraction[1]);
  let decimal = jiao ? `${digits[jiao]}角` : "";
  if (fen) decimal += `${!jiao && yuan ? "零" : ""}${digits[fen]}分`;
  const sign = value < 0 && (yuan || jiao || fen) ? "负" : "";
  return `${sign}${yuan || "零"}元${decimal || "整"}`;
}

/* ============================================================================
   2. Period Profit PDF Export (Executive Financial Statement Layout)
   ============================================================================ */

async function downloadPeriodProfitPdf({
  userName,
  period,
  modules,
}: {
  userName: string;
  period: PeriodProfitPeriod;
  modules: PeriodProfitPdfModule[];
}) {
  const pages: CanvasPdfPage[] = [createCanvasPdfPage()];
  let page = pages[0];
  page.cursorY = 28;

  const sans = (size: number, color = PDF_INK, weight = 400): PdfTextStyle => ({
    size,
    color,
    weight,
    theme: "sans",
  });
  const mono = (size: number, color = PDF_LIGHT_MUTED, weight = 400): PdfTextStyle => ({
    size,
    color,
    weight,
    theme: "mono",
  });

  const right = PDF_PAGE_WIDTH - PDF_MARGIN;
  const formatSlashDate = (date: string) => date.replaceAll("-", "/");
  const formatShortDate = (date: string) => {
    const [year, month, day] = date.split("-");
    return `${year.slice(-2)}/${Number(month)}/${Number(day)}`;
  };
  const shortRange = `${formatShortDate(period.start)} ~ ${formatShortDate(period.end)}`;
  const reportTitle = `月收益(${shortRange})收益汇总`;
  const generatedAt = formatFullShanghaiTime(new Date());
  const totals = period.totals;
  const sortedModules = [...modules].sort((a, b) => b.netIncome - a.netIncome || b.flowDiamonds - a.flowDiamonds);
  const regularModules = sortedModules.filter((m) => m.source !== "lobby");
  const lobbyModules = sortedModules.filter((m) => m.source === "lobby");

  const statusBadge =
    period.status === "current"
      ? { text: "当前进行周期", bg: "rgba(16, 185, 129, 0.18)", color: "#6ee7b7", border: "rgba(16, 185, 129, 0.35)" }
      : period.status === "pending-settlement"
        ? { text: "待结算周期", bg: "rgba(245, 158, 11, 0.2)", color: "#fcd34d", border: "rgba(245, 158, 11, 0.38)" }
        : { text: "历史周期估算", bg: "rgba(148, 163, 184, 0.2)", color: "#e2e8f0", border: "rgba(148, 163, 184, 0.35)" };

  // 1. Executive Masthead Banner
  drawPdfMasthead(page, {
    eyebrow: "LUOYUE MCDEVMANAGER · 周期收益结算单",
    title: "月度周期收益汇总",
    subtitle: `统计周期：${formatSlashDate(period.start)}  至  ${formatSlashDate(period.end)}`,
    badgeText: statusBadge.text,
    badgeBg: statusBadge.bg,
    badgeColor: statusBadge.color,
    badgeBorder: statusBadge.border,
    userName,
    generatedAt,
  });

  // 2. Hero Net Profit & Composition Card
  const heroTop = page.cursorY;
  const capitalText = `人民币大写：${formatChineseMoney(totals.netIncome)}`;
  const capitalStyle = sans(8.2, PDF_SLATE_700, 500);
  const capitalLines = wrapPdfCanvasText(page, capitalText, 318, capitalStyle, 2);
  const capitalBoxH = capitalLines.length * 12 + 8;
  const compositionTop = heroTop + 74 + capitalBoxH + 10;
  const heroHeight = (compositionTop - heroTop) + 42;

  drawPdfRect(page, PDF_MARGIN, heroTop, PDF_CONTENT_WIDTH, heroHeight, {
    fill: "#ffffff",
    stroke: PDF_LINE,
    lineWidth: 0.85,
    radius: 12,
    shadow: { color: "rgba(15, 23, 42, 0.045)", blur: 8, offsetY: 2 },
  });
  drawPdfRect(page, PDF_MARGIN + 1, heroTop + 16, 3.5, 58, { fill: PDF_GREEN_ACCENT, radius: 1.75 });

  // Left: Hero Net Profit
  const heroLeftX = PDF_MARGIN + 18;
  drawPdfText(page, "周期税后预计收益", heroLeftX, heroTop + 15, sans(8.8, PDF_MUTED, 600));
  drawPdfPill(page, "税后净额", heroLeftX + 80, heroTop + 13, {
    bg: PDF_PANEL_GREEN,
    color: PDF_GREEN,
    border: PDF_GREEN_BORDER,
    size: 7,
    weight: 600,
    height: 14.5,
    padX: 6,
  });

  // Crisp formatted currency with emerald symbol + deep slate tabular digits
  const numericAmount = Number.isFinite(totals.netIncome) ? totals.netIncome : 0;
  const formattedAbs = new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(numericAmount));
  const currencyPrefix = numericAmount < 0 ? "-¥" : "¥";
  const symbolBaseStyle = sans(21, PDF_GREEN_ACCENT, 700);
  const digitsBaseStyle = sans(29, PDF_INK, 700);
  const totalRawWidth =
    measurePdfCanvasText(page, currencyPrefix, symbolBaseStyle) +
    3 +
    measurePdfCanvasText(page, formattedAbs, digitsBaseStyle);
  const amountScale = Math.min(1, 316 / Math.max(1, totalRawWidth));
  const symbolStyle = { ...symbolBaseStyle, size: symbolBaseStyle.size * amountScale };
  const digitsStyle = { ...digitsBaseStyle, size: digitsBaseStyle.size * amountScale };
  const symbolW = measurePdfCanvasText(page, currencyPrefix, symbolStyle);
  drawPdfText(page, currencyPrefix, heroLeftX, heroTop + 40 + (1 - amountScale) * 6, symbolStyle);
  drawPdfText(page, formattedAbs, heroLeftX + symbolW + 3, heroTop + 33 + (1 - amountScale) * 8, digitsStyle);

  // RMB capital pill box
  drawPdfRect(page, heroLeftX, heroTop + 70, 328, capitalBoxH, {
    fill: PDF_PANEL_ALT,
    radius: 6,
  });
  capitalLines.forEach((line, idx) => {
    drawPdfText(page, line, heroLeftX + 8, heroTop + 74 + idx * 12, capitalStyle);
  });

  // Right: Settlement Metadata column
  const metaDividerX = PDF_MARGIN + 362;
  drawPdfLine(page, metaDividerX, heroTop + 16, metaDividerX, compositionTop - 10, PDF_LINE, 0.7);
  const effectiveTaxRate = totals.totalIncome > 0 ? (totals.tax / totals.totalIncome) * 100 : 0;
  const metaItems: Array<{ label: string; value: string; color: string }> = [
    { label: "统计截至", value: formatSlashDate(period.queryEnd), color: PDF_INK },
    { label: "预计结算日", value: period.settlementDate ? formatSlashDate(period.settlementDate) : "--", color: PDF_INK },
    { label: "税费占比", value: `${effectiveTaxRate.toFixed(1)}%`, color: totals.tax > 0 ? PDF_ROSE : PDF_MUTED },
  ];
  metaItems.forEach((meta, idx) => {
    const my = heroTop + 17 + idx * 25;
    drawPdfText(page, meta.label, metaDividerX + 14, my, sans(8, PDF_MUTED, 500));
    drawPdfText(page, meta.value, right - 16, my - 0.5, { ...sans(9.5, meta.color, 700), align: "right" });
  });

  // Bottom inside Hero Card: Revenue Composition Bar
  drawPdfLine(page, PDF_MARGIN + 14, compositionTop - 2, right - 14, compositionTop - 2, PDF_LINE, 0.65);
  const regularNet = regularModules.reduce((sum, m) => sum + Math.max(0, m.netIncome), 0);
  const lobbyNet = lobbyModules.reduce((sum, m) => sum + Math.max(0, m.netIncome), 0);
  const flowIncentiveVal = Math.max(0, totals.flowIncentive);
  const taxVal = Math.max(0, totals.tax);
  const compBase = regularNet + lobbyNet + flowIncentiveVal + taxVal;

  const compSegments: Array<{ label: string; value: number; color: string }> = [
    { label: "普通资源税后", value: regularNet, color: PDF_GREEN_BRIGHT },
    { label: "联大商品税后", value: lobbyNet, color: PDF_GOLD_BRIGHT },
  ];
  if (flowIncentiveVal > 0) compSegments.push({ label: "流水激励", value: flowIncentiveVal, color: PDF_SKY });
  if (taxVal > 0) compSegments.push({ label: "预估税费", value: taxVal, color: PDF_ROSE_BRIGHT });

  drawPdfStackedBar(page, PDF_MARGIN + 14, compositionTop + 8, PDF_CONTENT_WIDTH - 28, 7, compSegments);

  // Composition Legend row
  let legX = PDF_MARGIN + 18;
  const legY = compositionTop + 22;
  const visibleLegend = compSegments.filter((seg) => seg.value > 0);
  if (visibleLegend.length > 0 && compBase > 0) {
    visibleLegend.forEach((seg) => {
      const pct = ((seg.value / compBase) * 100).toFixed(1);
      const labelText = `${seg.label} ${pct}%`;
      const lStyle = sans(7.6, PDF_SLATE_700, 500);
      const w = measurePdfCanvasText(page, labelText, lStyle);
      if (legX + w + 12 <= right - 12) {
        drawPdfCircle(page, legX, legY + 3.8, 2.6, { fill: seg.color });
        drawPdfText(page, labelText, legX + 6, legY, lStyle);
        legX += w + 18;
      }
    });
  } else {
    drawPdfText(page, "本周期暂无可展示的收益构成数据", PDF_MARGIN + 16, legY, sans(7.6, PDF_LIGHT_MUTED, 400));
  }

  page.cursorY = heroTop + heroHeight + 12;

  // 3. 6-Card Bento KPI Grid (3 cols x 2 rows)
  const kpiCards: Array<{ label: string; value: string; dot: string; valueColor?: string; sub?: string }> = [
    { label: "税前预计收益", value: formatMoney(totals.totalIncome), dot: PDF_SKY },
    {
      label: "预估税费",
      value: formatMoney(totals.tax),
      dot: PDF_ROSE_BRIGHT,
      valueColor: totals.tax > 0 ? PDF_ROSE : PDF_INK,
    },
    { label: "周期钻石总计", value: formatNumber(totals.flowDiamonds), dot: PDF_INDIGO },
    { label: "模组激励", value: formatMoney(totals.moduleIncentive), dot: PDF_GREEN_BRIGHT },
    { label: "流水激励", value: formatMoney(totals.flowIncentive), dot: PDF_GREEN_ACCENT },
    {
      label: "导出模组数",
      value: `${formatNumber(modules.length)} 个`,
      dot: PDF_GOLD_BRIGHT,
      sub: `常规 ${regularModules.length} · 联大 ${lobbyModules.length}`,
    },
  ];
  const cardGap = 8;
  const kpiCardW = (PDF_CONTENT_WIDTH - cardGap * 2) / 3;
  const kpiCardH = 46;
  kpiCards.forEach((card, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const cx = PDF_MARGIN + col * (kpiCardW + cardGap);
    const cy = page.cursorY + row * (kpiCardH + cardGap);
    drawPdfRect(page, cx, cy, kpiCardW, kpiCardH, {
      fill: PDF_PANEL,
      stroke: PDF_LINE,
      lineWidth: 0.7,
      radius: 8,
    });
    drawPdfCircle(page, cx + 12, cy + 13.5, 2.5, { fill: card.dot });
    drawPdfText(page, card.label, cx + 18, cy + 9.5, sans(8, PDF_MUTED, 600));
    if (card.sub) {
      drawPdfText(page, card.sub, cx + kpiCardW - 10, cy + 10, {
        ...sans(7, PDF_LIGHT_MUTED, 500),
        align: "right",
      });
    }
    drawPdfFittedText(
      page,
      card.value,
      cx + 12,
      cy + 24,
      kpiCardW - 22,
      sans(13.5, card.valueColor ?? PDF_INK, 700),
    );
  });
  page.cursorY += kpiCardH * 2 + cardGap + 16;

  // 4. Module Breakdown Section & Table
  drawPdfSectionHeading(page, "模组收益明细", `共 ${formatNumber(sortedModules.length)} 项`);

  // Column widths sum = PDF_CONTENT_WIDTH (527.28)
  const columns = [
    { label: "排名", width: 34 },
    { label: "模组 / 商品信息", width: PDF_CONTENT_WIDTH - 34 - 68 - 70 - 58 - 76 },
    { label: "周期钻石", width: 68 },
    { label: "税前预计", width: 70 },
    { label: "税费参考", width: 58 },
    { label: "税后预计", width: 76 },
  ];

  const drawTableHeader = () => {
    let x = PDF_MARGIN;
    drawPdfRect(page, x, page.cursorY, PDF_CONTENT_WIDTH, 25, {
      fill: PDF_PANEL_ALT,
      stroke: PDF_LINE,
      lineWidth: 0.65,
      radius: 6,
    });
    columns.forEach((column, index) => {
      const align: CanvasTextAlign = index === 0 ? "center" : index === 1 ? "left" : "right";
      const tx = index === 0 ? x + column.width / 2 : index === 1 ? x + 6 : x + column.width - 7;
      drawPdfText(page, column.label, tx, page.cursorY + 8, {
        ...sans(8.2, PDF_SLATE_700, 600),
        align,
      });
      x += column.width;
    });
    page.cursorY += 29;
  };

  const ensureRow = (height: number) => {
    if (page.cursorY + height <= PDF_PAGE_HEIGHT - 48) return;
    page = createCanvasPdfPage();
    pages.push(page);
    drawPdfRunningHeader(page, `月度周期收益汇总 (${shortRange})`, "模组收益明细（续）");
    drawTableHeader();
  };

  drawTableHeader();

  const maxModuleNet = Math.max(1, ...sortedModules.map((m) => Math.max(0, m.netIncome)));

  sortedModules.forEach((module, index) => {
    const isLobby = module.source === "lobby";
    const sourceColor = isLobby ? PDF_GOLD : PDF_GREEN;
    const sourceBright = isLobby ? PDF_GOLD_BRIGHT : PDF_GREEN_BRIGHT;
    const badgeBg = isLobby ? PDF_PANEL_GOLD : PDF_PANEL_GREEN;
    const badgeBorder = isLobby ? PDF_GOLD_BORDER : PDF_GREEN_BORDER;
    const nameStyle = sans(10, PDF_INK, 600);
    const nameLines = wrapPdfCanvasText(page, module.itemName, columns[1].width - 14, nameStyle, 3);
    const errorLines = module.ok
      ? []
      : wrapPdfCanvasText(page, module.error || "接口数据不完整", columns[1].width - 14, sans(8, PDF_ROSE, 500), 2);
    const rowHeight = Math.max(
      52,
      10 + nameLines.length * 14 + 18 + 12 + errorLines.length * 11 + 6,
    );

    ensureRow(rowHeight + (index === sortedModules.length - 1 ? 46 : 0));
    const top = page.cursorY;

    // Row surface
    const rowFill = isLobby ? PDF_GOLD_TINT : index % 2 === 1 ? PDF_PANEL : "#ffffff";
    drawPdfRect(page, PDF_MARGIN, top, PDF_CONTENT_WIDTH, rowHeight, { fill: rowFill });

    // Rank badge pill
    drawPdfRect(page, PDF_MARGIN + 7, top + 10, 20, 20, {
      fill: badgeBg,
      stroke: badgeBorder,
      lineWidth: 0.6,
      radius: 5.5,
    });
    drawPdfText(page, String(index + 1).padStart(2, "0"), PDF_MARGIN + 17, top + 15.5, {
      ...sans(8, sourceColor, 700),
      align: "center",
    });

    // Module Name + Structured Tag Pills + Mono ID
    const nameX = PDF_MARGIN + columns[0].width + 6;
    let textY = top + 9;
    nameLines.forEach((line) => {
      drawPdfText(page, line, nameX, textY, nameStyle);
      textY += 14;
    });

    // Micro pills row: [PE/PC] [普通资源/联大商品] · 统计X天
    const platPill = drawPdfPill(page, module.platform.toUpperCase(), nameX, textY + 2, {
      bg: PDF_PANEL_ALT,
      color: PDF_SLATE_700,
      size: 6.8,
      weight: 600,
      height: 13.5,
      padX: 4.5,
      radius: 4,
    });
    const srcPill = drawPdfPill(
      page,
      isLobby ? "联大商品" : "普通资源",
      nameX + platPill.width + 4,
      textY + 2,
      {
        bg: badgeBg,
        color: sourceColor,
        size: 6.8,
        weight: 600,
        height: 13.5,
        padX: 5,
        radius: 4,
      },
    );
    drawPdfText(
      page,
      formatStatisticsDays(module.days),
      nameX + platPill.width + srcPill.width + 9,
      textY + 4.5,
      sans(7.4, PDF_MUTED, 500),
    );
    textY += 18;

    drawPdfText(page, `ID ${module.itemId}`, nameX, textY + 1, mono(7.2, PDF_LIGHT_MUTED, 400));
    textY += 12;

    errorLines.forEach((line) => {
      drawPdfText(page, line, nameX, textY, sans(7.8, PDF_ROSE, 500));
      textY += 11;
    });

    // Right-aligned numeric columns
    const values: Array<{ text: string; color: string; weight: number; size: number }> = [
      { text: formatNumber(module.flowDiamonds), color: PDF_SLATE_700, weight: 500, size: 9.2 },
      { text: formatMoney(module.totalIncome), color: PDF_SLATE_700, weight: 500, size: 9.2 },
      { text: formatMoney(module.tax), color: module.tax > 0 ? PDF_ROSE : PDF_LIGHT_MUTED, weight: 500, size: 9 },
      { text: formatMoney(module.netIncome), color: sourceColor, weight: 700, size: 9.8 },
    ];
    let x = PDF_MARGIN + columns[0].width + columns[1].width;
    values.forEach((val, valueIndex) => {
      const colW = columns[valueIndex + 2].width;
      drawPdfFittedText(page, val.text, x + colW - 7, top + 12, colW - 12, {
        ...sans(val.size, val.color, val.weight),
        align: "right",
      });
      // Subtle relative sparkbar under Net Profit value for instant visual ranking
      if (valueIndex === 3 && module.netIncome > 0) {
        const barMaxW = colW - 18;
        const barW = Math.max(4, Math.min(barMaxW, (module.netIncome / maxModuleNet) * barMaxW));
        drawPdfRect(page, x + colW - 7 - barMaxW, top + 28, barMaxW, 3, {
          fill: PDF_PANEL_ALT,
          radius: 1.5,
        });
        drawPdfRect(page, x + colW - 7 - barW, top + 28, barW, 3, {
          fill: sourceBright,
          radius: 1.5,
        });
      }
      x += colW;
    });

    page.cursorY += rowHeight;
    drawPdfLine(page, PDF_MARGIN, page.cursorY, right, page.cursorY, PDF_LINE, 0.55);
  });

  // 5. Rounded Totals Summary Bar
  ensureRow(48);
  page.cursorY += 6;
  const totalBarY = page.cursorY;
  const totalBarH = 36;
  drawPdfRect(page, PDF_MARGIN, totalBarY, PDF_CONTENT_WIDTH, totalBarH, {
    fill: PDF_PANEL_GREEN,
    stroke: PDF_GREEN_BORDER,
    lineWidth: 0.85,
    radius: 8,
  });
  drawPdfRect(page, PDF_MARGIN + 1, totalBarY + 7, 3.5, totalBarH - 14, {
    fill: PDF_GREEN_ACCENT,
    radius: 1.75,
  });
  drawPdfText(page, "模组合计", PDF_MARGIN + 13, totalBarY + 12, sans(10, PDF_GREEN, 700));
  drawPdfText(page, `共 ${formatNumber(modules.length)} 项`, PDF_MARGIN + 64, totalBarY + 13.5, sans(8, PDF_GREEN_ACCENT, 500));

  const sumValues = [
    { text: formatNumber(modules.reduce((sum, m) => sum + m.flowDiamonds, 0)), color: PDF_INK },
    { text: formatMoney(modules.reduce((sum, m) => sum + m.totalIncome, 0)), color: PDF_INK },
    { text: formatMoney(modules.reduce((sum, m) => sum + m.tax, 0)), color: PDF_ROSE },
    { text: formatMoney(modules.reduce((sum, m) => sum + m.netIncome, 0)), color: PDF_GREEN },
  ];
  let sumX = PDF_MARGIN + columns[0].width + columns[1].width;
  sumValues.forEach((val, idx) => {
    const colW = columns[idx + 2].width;
    drawPdfFittedText(page, val.text, sumX + colW - 7, totalBarY + 12, colW - 12, {
      ...sans(idx === 3 ? 10.5 : 9.6, val.color, 700),
      align: "right",
    });
    sumX += colW;
  });

  // 6. Structured Notes Callout Card
  const hasWarning = Boolean(period.partial || modules.some((m) => !m.ok));
  const notes = [
    "各模组税后预计、税费参考与当前页面口径一致；联大商品按税后折算，不重复扣税。",
    "周期流水激励按整体周期汇总，未拆分到单个模组；预计收益以网易官方实际结算账单为准。",
  ];
  if (period.status === "historical") {
    notes.unshift("历史收益按当前分成与税费规则估算，非历史官方结算账单；仅包含接口可查资源数据。");
  }
  if (hasWarning) {
    notes.unshift("部分上游接口数据未完整返回，以上汇总可能存在偏差，建议稍后重新同步核对。");
  }

  const noteStyle = sans(8, PDF_SLATE_700, 400);
  const wrappedNotes = notes.map((note) => wrapPdfCanvasText(page, note, PDF_CONTENT_WIDTH - 36, noteStyle));
  const totalNoteLines = wrappedNotes.reduce((sum, lines) => sum + lines.length, 0);
  const notesBoxH = 26 + totalNoteLines * 12.5 + (wrappedNotes.length - 1) * 3 + 10;

  page.cursorY = totalBarY + totalBarH + 14;
  if (page.cursorY + notesBoxH > PDF_PAGE_HEIGHT - 48) {
    page = createCanvasPdfPage();
    pages.push(page);
    drawPdfRunningHeader(page, `月度周期收益汇总 (${shortRange})`, "口径说明");
  }

  const notesTop = page.cursorY;
  drawPdfRect(page, PDF_MARGIN, notesTop, PDF_CONTENT_WIDTH, notesBoxH, {
    fill: hasWarning ? PDF_PANEL_GOLD : PDF_PANEL,
    stroke: hasWarning ? PDF_GOLD_BORDER : PDF_LINE,
    lineWidth: 0.75,
    radius: 8,
  });
  drawPdfRect(page, PDF_MARGIN + 1, notesTop + 10, 3, notesBoxH - 20, {
    fill: hasWarning ? PDF_GOLD_BRIGHT : PDF_LINE_STRONG,
    radius: 1.5,
  });
  drawPdfText(
    page,
    hasWarning ? "口径说明（含数据提醒）" : "口径与结算说明",
    PDF_MARGIN + 14,
    notesTop + 10,
    sans(8.5, hasWarning ? PDF_GOLD : PDF_SLATE_800, 700),
  );
  let noteY = notesTop + 26;
  wrappedNotes.forEach((lines) => {
    drawPdfCircle(page, PDF_MARGIN + 17, noteY + 4, 1.6, { fill: hasWarning ? PDF_GOLD : PDF_LIGHT_MUTED });
    lines.forEach((line) => {
      drawPdfText(page, line, PDF_MARGIN + 24, noteY, noteStyle);
      noteY += 12.5;
    });
    noteY += 3;
  });

  drawPdfReportFooter(pages, `月度周期收益汇总 · ${shortRange}`);
  downloadBlob(
    await buildPdfBlobFromCanvasPages(pages, reportTitle),
    `${sanitizeFileNamePart(`Luoyue-周期收益-${period.label}-${period.start}-${period.end}`)}.pdf`,
  );
}

export {
  loadRealtimePdfFonts,
  downloadRealtimeIncomePdf,
  downloadPeriodProfitPdf,
  formatChineseMoney,
  createCanvasPdfPage,
  measurePdfCanvasText,
  drawPdfText,
};
export type { PdfFontTheme, PdfTextStyle, CanvasPdfPage, PdfFontPair };
