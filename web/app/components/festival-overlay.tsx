"use client";

import { useEffect, useRef } from "react";
import {
  FESTIVAL_DENSITY_COUNTS,
  FESTIVAL_SUMMON_EVENT,
  type FestivalDecorSettings,
  type FestivalThemeId,
} from "../../lib/festival-decor";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  phase: number;
  spin: number;
  angle: number;
  kind: number;
  color: string;
  layer: 0 | 1 | 2;
}

interface HangingItem {
  x: number;
  y: number;
  color: string;
  glow: string;
  phase: number;
  speed: number;
  sway: number;
  swayVel: number;
  variant: number;
}

interface Sparkle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

interface DropItem {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  color1: string;
  color2: string;
  size: number;
  rising?: boolean;
}

interface FlybyState {
  active: boolean;
  dir: 1 | -1;
  x: number;
  y: number;
  speed: number;
  phase: number;
  nextDropX: number;
  dropsRemaining: number;
}

const THEME_MELODIES: Record<FestivalThemeId, Array<Array<[number, number]>>> = {
  christmas: [
    [
      [64, 1], [64, 1], [64, 2],
      [64, 1], [64, 1], [64, 2],
      [64, 1], [67, 1], [60, 1.5], [62, 0.5], [64, 4],
      [65, 1], [65, 1], [65, 1.5], [65, 0.5],
      [65, 1], [64, 1], [64, 1], [64, 0.5], [64, 0.5],
      [64, 1], [62, 1], [62, 1], [64, 1], [62, 2], [67, 2],
      [0, 2],
    ],
    [
      [62, 1], [67, 1], [67, 0.5], [69, 0.5], [67, 0.5], [66, 0.5], [64, 1], [64, 1],
      [64, 1], [69, 1], [69, 0.5], [71, 0.5], [69, 0.5], [67, 0.5], [66, 1], [62, 1],
      [62, 1], [71, 1], [71, 0.5], [72, 0.5], [71, 0.5], [69, 0.5], [67, 1], [64, 1],
      [62, 0.5], [62, 0.5], [64, 1], [69, 1], [66, 1], [67, 3],
      [0, 2],
    ],
  ],
  halloween: [
    // Playful spooky minor waltz music-box
    [
      [69, 1], [72, 1], [76, 1], [75, 1.5], [74, 0.5], [72, 1],
      [68, 1], [71, 1], [76, 1], [74, 2], [71, 1],
      [69, 1], [72, 1], [76, 1], [81, 1.5], [79, 0.5], [76, 1],
      [75, 1], [74, 1], [72, 1], [71, 2], [0, 1],
      [64, 1], [68, 1], [71, 1], [72, 2], [69, 2], [0, 2],
    ],
  ],
  spring_festival: [
    // Joyful pentatonic Chinese New Year motif (Gong Xi Gong Xi / Happy New Year feel)
    [
      [64, 1], [64, 0.5], [67, 0.5], [69, 1], [67, 1],
      [64, 1], [62, 0.5], [64, 0.5], [67, 2],
      [69, 1], [69, 0.5], [72, 0.5], [74, 1], [72, 1],
      [69, 1], [67, 1], [64, 2],
      [60, 0.5], [60, 0.5], [60, 1], [55, 1],
      [64, 0.5], [64, 0.5], [64, 1], [60, 1],
      [60, 0.5], [64, 0.5], [67, 1], [67, 1],
      [65, 0.5], [64, 0.5], [62, 2],
      [0, 2],
    ],
  ],
  mid_autumn: [
    // Serene pentatonic Moonlit Cloud melody (Cai Yun Zhui Yue inspired)
    [
      [67, 1.5], [69, 0.5], [72, 1], [74, 1],
      [76, 2], [74, 1], [72, 1],
      [69, 1.5], [67, 0.5], [64, 2],
      [67, 1], [69, 1], [72, 2],
      [74, 1.5], [76, 0.5], [79, 1], [76, 1],
      [74, 1.5], [72, 0.5], [69, 2],
      [67, 1], [64, 1], [62, 1], [64, 1], [67, 3],
      [0, 2],
    ],
  ],
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Pre-rendered radial glow sprites eliminate dozens of per-frame createRadialGradient allocations.
const glowSpriteCache = new Map<string, HTMLCanvasElement>();

function getGlowSprite(innerColor: string, midColor?: string): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const key = midColor ? `${innerColor}|${midColor}` : innerColor;
  const existing = glowSpriteCache.get(key);
  if (existing) return existing;
  const size = 64;
  const half = size / 2;
  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const gctx = off.getContext("2d");
  if (!gctx) return null;
  const grad = gctx.createRadialGradient(half, half, 1, half, half, half);
  grad.addColorStop(0, innerColor);
  if (midColor) grad.addColorStop(0.45, midColor);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, size, size);
  if (glowSpriteCache.size > 48) glowSpriteCache.clear();
  glowSpriteCache.set(key, off);
  return off;
}

function drawGlowStamp(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  innerColor: string,
  midColor?: string,
) {
  const sprite = getGlowSprite(innerColor, midColor);
  if (!sprite) return;
  ctx.drawImage(sprite, cx - radius, cy - radius, radius * 2, radius * 2);
}

/* ============================================================================
   Particle Builders & Drawers per Festival
   ============================================================================ */
function createParticle(
  theme: FestivalThemeId,
  w: number,
  h: number,
  spawnEdge: boolean,
): Particle {
  const r = Math.random();
  const layer: 0 | 1 | 2 = r < 0.42 ? 0 : r < 0.78 ? 1 : 2;

  if (theme === "christmas") {
    const radius = layer === 0 ? 1.3 + Math.random() * 1.4 : layer === 1 ? 2.4 + Math.random() * 2 : 4 + Math.random() * 2.8;
    const vy = layer === 0 ? 20 + Math.random() * 18 : layer === 1 ? 36 + Math.random() * 24 : 54 + Math.random() * 28;
    return {
      x: Math.random() * w,
      y: spawnEdge ? -radius * 2 - Math.random() * 36 : Math.random() * h,
      vx: (Math.random() - 0.5) * 14,
      vy,
      radius,
      alpha: layer === 0 ? 0.55 + Math.random() * 0.25 : 0.78 + Math.random() * 0.22,
      phase: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 1.2,
      angle: Math.random() * Math.PI * 2,
      kind: layer === 2 && Math.random() < 0.72 ? 1 : 0,
      color: "#ffffff",
      layer,
    };
  }

  if (theme === "halloween") {
    const isBat = layer === 2 && Math.random() < 0.36;
    const leafColors = ["#f97316", "#ea580c", "#a855f7", "#eab308", "#c2410c"];
    return {
      x: Math.random() * w,
      y: spawnEdge ? -20 - Math.random() * 35 : Math.random() * h,
      vx: isBat ? (Math.random() < 0.5 ? -1 : 1) * (32 + Math.random() * 26) : (Math.random() - 0.5) * 20,
      vy: isBat ? 10 + Math.random() * 16 : 24 + layer * 14 + Math.random() * 18,
      radius: isBat ? 6 + Math.random() * 3 : 3.2 + layer * 1.8 + Math.random() * 2.2,
      alpha: isBat ? 0.88 : 0.72 + Math.random() * 0.25,
      phase: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 2.2,
      angle: Math.random() * Math.PI * 2,
      kind: isBat ? 2 : layer === 0 ? 0 : 1,
      color: isBat ? "#2e1065" : leafColors[Math.floor(Math.random() * leafColors.length)],
      layer,
    };
  }

  if (theme === "spring_festival") {
    const isGold = Math.random() < 0.34;
    const petalColors = ["#fb7185", "#f43f5e", "#fda4af", "#ef4444"];
    const goldColors = ["#facc15", "#f59e0b", "#fde047"];
    return {
      x: Math.random() * w,
      y: spawnEdge ? -18 - Math.random() * 36 : Math.random() * h,
      vx: (Math.random() - 0.5) * 18,
      vy: 24 + layer * 15 + Math.random() * 18,
      radius: isGold ? 2.6 + layer * 1.1 + Math.random() * 1.6 : 3.4 + layer * 1.6 + Math.random() * 2,
      alpha: 0.76 + Math.random() * 0.22,
      phase: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 2.4,
      angle: Math.random() * Math.PI * 2,
      kind: isGold ? 1 : 0,
      color: isGold
        ? goldColors[Math.floor(Math.random() * goldColors.length)]
        : petalColors[Math.floor(Math.random() * petalColors.length)],
      layer,
    };
  }

  // mid_autumn: golden osmanthus blossoms falling + gentle warm fireflies floating upward
  const isFirefly = layer === 0 && Math.random() < 0.48;
  const osmanthusColors = ["#fbbf24", "#f59e0b", "#fde68a", "#fcd34d"];
  return {
    x: Math.random() * w,
    y: spawnEdge ? (isFirefly ? h + 12 : -18 - Math.random() * 36) : Math.random() * h,
    vx: (Math.random() - 0.5) * 14,
    vy: isFirefly ? -(12 + Math.random() * 16) : 18 + layer * 12 + Math.random() * 15,
    radius: isFirefly ? 2 + Math.random() * 2 : 3.2 + layer * 1.5 + Math.random() * 1.8,
    alpha: isFirefly ? 0.72 + Math.random() * 0.25 : 0.78 + Math.random() * 0.2,
    phase: Math.random() * Math.PI * 2,
    spin: (Math.random() - 0.5) * 1.6,
    angle: Math.random() * Math.PI * 2,
    kind: isFirefly ? 1 : 0,
    color: osmanthusColors[Math.floor(Math.random() * osmanthusColors.length)],
    layer,
  };
}

function drawParticle(
  ctx: CanvasRenderingContext2D,
  p: Particle,
  theme: FestivalThemeId,
  nowSec: number,
  isDark: boolean,
) {
  ctx.save();
  ctx.globalAlpha = p.alpha;
  ctx.translate(p.x, p.y);

  if (theme === "christmas") {
    if (p.kind === 1) {
      ctx.rotate(p.angle);
      const r = p.radius;
      ctx.lineWidth = Math.max(1, r * 0.2);
      ctx.lineCap = "round";
      ctx.strokeStyle = isDark ? "rgba(245, 250, 255, 0.95)" : "rgba(110, 165, 225, 0.85)";
      for (let i = 0; i < 6; i += 1) {
        const a = (i * Math.PI) / 3;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(ca * r, sa * r);
        const mid = r * 0.58;
        const br = r * 0.34;
        ctx.moveTo(ca * mid, sa * mid);
        ctx.lineTo(ca * mid + Math.cos(a + 0.65) * br, sa * mid + Math.sin(a + 0.65) * br);
        ctx.moveTo(ca * mid, sa * mid);
        ctx.lineTo(ca * mid + Math.cos(a - 0.65) * br, sa * mid + Math.sin(a - 0.65) * br);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(0.9, r * 0.2), 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      if (!isDark) {
        ctx.strokeStyle = "rgba(130, 178, 230, 0.55)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }
  } else if (theme === "halloween") {
    if (p.kind === 2) {
      // Fluttering mini bat
      const flap = Math.sin(nowSec * 14 + p.phase) * 0.45;
      const r = p.radius;
      ctx.fillStyle = isDark ? "#c084fc" : "#3b0764";
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.32, r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        ctx.rotate(flap);
        ctx.beginPath();
        ctx.moveTo(0, -1);
        ctx.quadraticCurveTo(r * 0.65, -r * 0.6, r * 1.15, 0);
        ctx.quadraticCurveTo(r * 0.7, r * 0.2, r * 0.4, r * 0.32);
        ctx.quadraticCurveTo(r * 0.2, r * 0.1, 0, r * 0.22);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    } else if (p.kind === 0) {
      // Purple/orange glowing dust orb (pre-baked glow sprite)
      drawGlowStamp(ctx, 0, 0, p.radius * 2.2, p.color);
    } else {
      // Autumn leaf
      ctx.rotate(p.angle);
      const r = p.radius;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.quadraticCurveTo(r * 0.85, -r * 0.15, 0, r);
      ctx.quadraticCurveTo(-r * 0.85, -r * 0.15, 0, -r);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.75);
      ctx.lineTo(0, r * 0.75);
      ctx.stroke();
    }
  } else if (theme === "spring_festival") {
    ctx.rotate(p.angle);
    if (p.kind === 1) {
      // Shimmering gold foil / tiny ingot diamond
      const flutter = 0.4 + 0.6 * Math.abs(Math.cos(nowSec * 3.5 + p.phase));
      ctx.scale(1, flutter);
      const r = p.radius;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.85, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.85, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 251, 235, 0.65)";
      ctx.lineWidth = 0.7;
      ctx.stroke();
    } else {
      // Plum blossom petal
      const r = p.radius;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.62, r, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255, 241, 242, 0.55)";
      ctx.beginPath();
      ctx.arc(-r * 0.15, -r * 0.25, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // mid_autumn
    if (p.kind === 1) {
      // Warm glowing firefly / lantern ember (pre-baked glow sprite)
      const pulse = 0.5 + 0.5 * Math.sin(nowSec * 3.8 + p.phase);
      const r = p.radius * (1.8 + pulse);
      drawGlowStamp(ctx, 0, 0, r, "rgba(254, 240, 138, 0.95)", "rgba(245, 158, 11, 0.45)");
    } else {
      // 4-petal golden osmanthus blossom
      ctx.rotate(p.angle);
      const r = p.radius;
      ctx.fillStyle = p.color;
      for (let i = 0; i < 4; i += 1) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath();
        ctx.ellipse(r * 0.48, 0, r * 0.48, r * 0.26, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#fffbeb";
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

/* ============================================================================
   Top Hanging Decorations per Festival (Mouse-Interactive Spring Pendulum!)
   ============================================================================ */
function buildTopHangings(theme: FestivalThemeId, width: number): HangingItem[] {
  const swags = Math.max(3, Math.round(width / 235));
  const swagW = width / swags;
  const items: HangingItem[] = [];
  let idx = 0;

  const palettes: Record<FestivalThemeId, Array<{ color: string; glow: string }>> = {
    christmas: [
      { color: "#ff5a67", glow: "rgba(255, 90, 103, 0.72)" },
      { color: "#ffd166", glow: "rgba(255, 209, 102, 0.78)" },
      { color: "#34d399", glow: "rgba(52, 211, 153, 0.72)" },
      { color: "#60a5fa", glow: "rgba(96, 165, 250, 0.72)" },
      { color: "#fb923c", glow: "rgba(251, 146, 60, 0.75)" },
    ],
    halloween: [
      { color: "#f97316", glow: "rgba(249, 115, 22, 0.78)" },
      { color: "#a855f7", glow: "rgba(168, 85, 247, 0.75)" },
      { color: "#f8fafc", glow: "rgba(226, 232, 240, 0.72)" },
      { color: "#eab308", glow: "rgba(234, 179, 8, 0.72)" },
    ],
    spring_festival: [
      { color: "#dc2626", glow: "rgba(239, 68, 68, 0.75)" },
      { color: "#e11d48", glow: "rgba(244, 63, 94, 0.72)" },
      { color: "#b91c1c", glow: "rgba(250, 204, 21, 0.72)" },
    ],
    mid_autumn: [
      { color: "#fbbf24", glow: "rgba(251, 191, 36, 0.75)" },
      { color: "#fb923c", glow: "rgba(251, 146, 60, 0.7)" },
      { color: "#fde68a", glow: "rgba(253, 230, 138, 0.75)" },
    ],
  };

  const perSwag = theme === "spring_festival" || theme === "mid_autumn" ? 2 : 4;
  const pal = palettes[theme];

  for (let s = 0; s < swags; s += 1) {
    const startX = s * swagW;
    for (let i = 1; i <= perSwag; i += 1) {
      const t = i / (perSwag + 1);
      const x = startX + t * swagW;
      const droop = 4 * t * (1 - t) * (theme === "christmas" ? 22 : 18);
      const p = pal[idx % pal.length];
      items.push({
        x,
        y: 8 + droop,
        color: p.color,
        glow: p.glow,
        phase: Math.random() * Math.PI * 2,
        speed: 1.5 + Math.random() * 1.5,
        sway: 0,
        swayVel: 0,
        variant: idx % 3,
      });
      idx += 1;
    }
  }
  return items;
}

function drawTopDecor(
  ctx: CanvasRenderingContext2D,
  theme: FestivalThemeId,
  width: number,
  items: HangingItem[],
  nowSec: number,
  isDark: boolean,
) {
  const swags = Math.max(3, Math.round(width / 235));
  const swagW = width / swags;

  ctx.save();
  // 1. Draping cord / bough per festival
  for (let s = 0; s < swags; s += 1) {
    const x0 = s * swagW;
    const x1 = x0 + swagW;
    const cx = x0 + swagW * 0.5;
    const cy = theme === "christmas" ? 50 : 42;

    if (theme === "christmas") {
      ctx.beginPath();
      ctx.moveTo(x0, 5);
      ctx.quadraticCurveTo(cx, cy, x1, 5);
      ctx.strokeStyle = isDark ? "rgba(18, 66, 40, 0.92)" : "rgba(26, 94, 56, 0.85)";
      ctx.lineWidth = 7;
      ctx.lineCap = "round";
      ctx.stroke();

      for (let i = 1; i < 24; i += 1) {
        const t = i / 24;
        const mt = 1 - t;
        const px = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
        const py = mt * mt * 5 + 2 * mt * t * cy + t * t * 5;
        const dir = i % 2 === 0 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + dir * 4.5, py + 5.5);
        ctx.strokeStyle = i % 5 === 0 ? "rgba(255,255,255,0.72)" : i % 2 === 0 ? "#257a4a" : "#195c36";
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (s > 0) {
        ctx.save();
        ctx.translate(x0, 7);
        ctx.fillStyle = "#dc2626";
        ctx.beginPath();
        ctx.ellipse(-5.5, 0, 5.5, 3.2, -0.25, 0, Math.PI * 2);
        ctx.ellipse(5.5, 0, 5.5, 3.2, 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f59e0b";
        ctx.beginPath();
        ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (theme === "halloween") {
      ctx.beginPath();
      ctx.moveTo(x0, 4);
      ctx.quadraticCurveTo(cx, cy, x1, 4);
      ctx.strokeStyle = isDark ? "rgba(139, 92, 246, 0.65)" : "rgba(59, 7, 100, 0.62)";
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (theme === "spring_festival") {
      ctx.beginPath();
      ctx.moveTo(x0, 5);
      ctx.quadraticCurveTo(cx, cy, x1, 5);
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 2.6;
      ctx.stroke();
      ctx.strokeStyle = "rgba(250, 204, 21, 0.72)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      if (s > 0) {
        // Golden Chinese knot diamond at joint
        ctx.save();
        ctx.translate(x0, 7);
        ctx.fillStyle = "#dc2626";
        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.lineTo(5, 0);
        ctx.lineTo(0, 5);
        ctx.lineTo(-5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "#fde047";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();
      }
    } else {
      // mid_autumn: warm amber-gold silk cord with tiny osmanthus dots
      ctx.beginPath();
      ctx.moveTo(x0, 5);
      ctx.quadraticCurveTo(cx, cy, x1, 5);
      ctx.strokeStyle = isDark ? "rgba(217, 119, 6, 0.72)" : "rgba(180, 83, 9, 0.58)";
      ctx.lineWidth = 2;
      ctx.stroke();
      for (let i = 2; i < 16; i += 3) {
        const t = i / 16;
        const mt = 1 - t;
        const px = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
        const py = mt * mt * 5 + 2 * mt * t * cy + t * t * 5;
        ctx.fillStyle = "#fbbf24";
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Halloween corner spiderwebs
  if (theme === "halloween") {
    for (const side of [0, 1]) {
      ctx.save();
      if (side === 1) {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
      }
      ctx.strokeStyle = isDark ? "rgba(216, 180, 254, 0.28)" : "rgba(88, 28, 135, 0.2)";
      ctx.lineWidth = 1;
      for (let a = 0; a <= 4; a += 1) {
        const ang = (a / 4) * (Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(ang) * 76, Math.sin(ang) * 76);
        ctx.stroke();
      }
      for (const r of [22, 42, 62]) {
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI / 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // 2. Hanging interactive pendulum ornaments
  for (const b of items) {
    const twinkle = 0.62 + 0.38 * Math.sin(nowSec * b.speed + b.phase);
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.sway);

    if (theme === "christmas") {
      const glowR = (isDark ? 20 : 15) * (0.85 + twinkle * 0.25);
      ctx.globalAlpha = twinkle * (isDark ? 0.9 : 0.62);
      drawGlowStamp(ctx, 0, 9, glowR, b.glow);

      ctx.globalAlpha = 1;
      ctx.fillStyle = "#3f3f46";
      ctx.fillRect(-2.4, 0, 4.8, 3.8);
      ctx.beginPath();
      ctx.ellipse(0, 8.8, 4.3, 6.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = b.color;
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-1.4, 7.2, 1.3, 2.3, -0.2, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${0.55 + twinkle * 0.35})`;
      ctx.fill();
    } else if (theme === "halloween") {
      const glowR = isDark ? 20 : 15;
      ctx.globalAlpha = twinkle * (isDark ? 0.85 : 0.55);
      drawGlowStamp(ctx, 0, 11, glowR, b.glow);
      ctx.globalAlpha = 1;

      if (b.variant === 2) {
        // Cute hanging mini ghost
        ctx.fillStyle = "#f8fafc";
        ctx.strokeStyle = "rgba(100, 116, 139, 0.35)";
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.arc(0, 9, 6.5, Math.PI, 0);
        ctx.lineTo(6.5, 18);
        ctx.lineTo(3, 15.5);
        ctx.lineTo(0, 18);
        ctx.lineTo(-3, 15.5);
        ctx.lineTo(-6.5, 18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#1e1b4b";
        ctx.beginPath();
        ctx.arc(-2.2, 9, 1.2, 0, Math.PI * 2);
        ctx.arc(2.2, 9, 1.2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Mini pumpkin / purple lantern bulb
        ctx.fillStyle = "#166534";
        ctx.fillRect(-1.4, 0, 2.8, 4);
        ctx.fillStyle = b.color;
        ctx.beginPath();
        ctx.ellipse(0, 10, 6.2, 5.4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#fef08a";
        ctx.beginPath();
        ctx.arc(-2, 9.5, 1.1, 0, Math.PI * 2);
        ctx.arc(2, 9.5, 1.1, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (theme === "spring_festival") {
      // Festive Red Palace Lantern with Gold Tassel
      const glowR = isDark ? 26 : 18;
      ctx.globalAlpha = twinkle * (isDark ? 0.88 : 0.56);
      drawGlowStamp(ctx, 0, 14, glowR, "rgba(251, 191, 36, 0.65)", b.glow);
      ctx.globalAlpha = 1;

      // Cord
      ctx.strokeStyle = "#f59e0b";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 6);
      ctx.stroke();

      // Lantern body
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.ellipse(0, 15, 10.5, 8.5, 0, 0, Math.PI * 2);
      ctx.fill();
      // Gold ribs
      ctx.strokeStyle = "rgba(253, 224, 71, 0.72)";
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.ellipse(0, 15, 4.8, 8.3, 0, 0, Math.PI * 2);
      ctx.stroke();
      // Top & bottom gold caps
      ctx.fillStyle = "#facc15";
      ctx.fillRect(-5, 5.5, 10, 2.5);
      ctx.fillRect(-4.5, 22.5, 9, 2.5);
      // Tassel
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 25);
      ctx.lineTo(Math.sin(nowSec * 3 + b.phase) * 2.5, 34);
      ctx.stroke();
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(0, 26.5, 1.8, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // mid_autumn: warm golden lotus / round Chinese festival lantern
      const glowR = isDark ? 24 : 17;
      ctx.globalAlpha = twinkle * (isDark ? 0.88 : 0.6);
      drawGlowStamp(ctx, 0, 14, glowR, "rgba(254, 240, 138, 0.85)");
      ctx.globalAlpha = 1;

      ctx.strokeStyle = "#b45309";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 6);
      ctx.stroke();

      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(0, 14.5, 8.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(180, 83, 9, 0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Tiny inner crescent highlight
      ctx.fillStyle = "#fffbeb";
      ctx.beginPath();
      ctx.arc(-2, 12.5, 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Gold silk tassel
      ctx.strokeStyle = "#d97706";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, 22.8);
      ctx.lineTo(Math.sin(nowSec * 2.4 + b.phase) * 2, 31);
      ctx.stroke();
    }

    ctx.restore();
  }
  ctx.restore();
}

/* ============================================================================
   Bottom Landscape & Cute Companion Mascot per Festival
   ============================================================================ */
function drawBottomDecor(
  ctx: CanvasRenderingContext2D,
  theme: FestivalThemeId,
  width: number,
  height: number,
  pileGrowth: number,
  nowSec: number,
  mouseX: number,
  mouseY: number,
  isDark: boolean,
) {
  const baseH = 14 + Math.min(16, pileGrowth);
  ctx.save();

  // 1. Bottom wave / mist / snow / auspicious clouds
  ctx.beginPath();
  ctx.moveTo(0, height);
  for (let x = 0; x <= width + 20; x += 20) {
    const wave = Math.sin(x * 0.006 + 2.1) * 5.5 + Math.cos(x * 0.015 + 1.2) * 3;
    ctx.lineTo(x, height - (baseH + wave));
  }
  ctx.lineTo(width, height);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, height - baseH - 12, 0, height);
  if (theme === "christmas") {
    grad.addColorStop(0, isDark ? "rgba(235, 245, 255, 0.85)" : "rgba(255, 255, 255, 0.96)");
    grad.addColorStop(1, isDark ? "rgba(195, 215, 238, 0.92)" : "rgba(228, 239, 252, 0.95)");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.45)" : "rgba(155, 192, 232, 0.52)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  } else if (theme === "halloween") {
    grad.addColorStop(0, isDark ? "rgba(88, 28, 135, 0.58)" : "rgba(126, 34, 206, 0.16)");
    grad.addColorStop(1, isDark ? "rgba(30, 10, 52, 0.82)" : "rgba(88, 28, 135, 0.28)");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = isDark ? "rgba(192, 132, 252, 0.35)" : "rgba(126, 34, 206, 0.25)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  } else if (theme === "spring_festival") {
    grad.addColorStop(0, isDark ? "rgba(220, 38, 38, 0.36)" : "rgba(254, 226, 226, 0.72)");
    grad.addColorStop(1, isDark ? "rgba(153, 27, 27, 0.62)" : "rgba(254, 202, 202, 0.82)");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = "rgba(245, 158, 11, 0.55)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
  } else {
    grad.addColorStop(0, isDark ? "rgba(30, 58, 138, 0.45)" : "rgba(219, 234, 254, 0.72)");
    grad.addColorStop(1, isDark ? "rgba(15, 23, 42, 0.72)" : "rgba(191, 219, 254, 0.78)");
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = isDark ? "rgba(251, 191, 36, 0.35)" : "rgba(217, 119, 6, 0.32)";
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  // 2. Bottom-left interactive mascot buddy
  if (width >= 520) {
    const sx = 56;
    const sy = height - baseH - 3;
    const near = Math.hypot(mouseX - sx, mouseY - (sy - 24)) < 110;
    ctx.save();
    ctx.translate(sx, sy);

    if (theme === "christmas") {
      // Cute Waving Snowman
      const armWave = Math.sin(nowSec * (near ? 9 : 2.4)) * (near ? 0.55 : 0.14);
      ctx.fillStyle = isDark ? "rgba(0,0,0,0.28)" : "rgba(130, 165, 205, 0.35)";
      ctx.beginPath();
      ctx.ellipse(0, 2, 16, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = isDark ? "rgba(180,205,235,0.5)" : "rgba(165,195,225,0.72)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, -11, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = "#7c4a28";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-12, -14);
      ctx.lineTo(-23, -21 + armWave * 8);
      ctx.stroke();
      ctx.save();
      ctx.translate(12, -14);
      ctx.rotate(-0.45 + armWave);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(13, -7);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = "#27272a";
      ctx.beginPath();
      ctx.arc(0, -14, 1.6, 0, Math.PI * 2);
      ctx.arc(0, -8, 1.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(0, -31, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#dc2626";
      ctx.beginPath();
      ctx.roundRect(-9.5, -23.5, 19, 4.2, 2);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(4, -20.5, 4.2, 10.5, 2);
      ctx.fill();

      ctx.fillStyle = "#18181b";
      ctx.beginPath();
      ctx.arc(-3.5, -33, 1.4, 0, Math.PI * 2);
      ctx.arc(3.5, -33, 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.moveTo(0, -31);
      ctx.lineTo(8.5, -29.2);
      ctx.lineTo(0, -28);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#1f2937";
      ctx.beginPath();
      ctx.roundRect(-11, -41.5, 22, 3, 1.5);
      ctx.fill();
      ctx.beginPath();
      ctx.roundRect(-7.5, -51.5, 15, 10.5, 2);
      ctx.fill();
      ctx.fillStyle = "#dc2626";
      ctx.fillRect(-7.5, -43.5, 15, 2.2);
    } else if (theme === "halloween") {
      // Wizard-Hat Glowing Jack-o'-lantern
      const glowPulse = 0.72 + 0.28 * Math.sin(nowSec * (near ? 10 : 3.2));
      const halo = ctx.createRadialGradient(0, -15, 4, 0, -15, 34);
      halo.addColorStop(0, "rgba(249, 115, 22, 0.65)");
      halo.addColorStop(1, "rgba(249, 115, 22, 0)");
      ctx.globalAlpha = glowPulse;
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, -15, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Pumpkin ribs
      ctx.fillStyle = "#ea580c";
      ctx.beginPath();
      ctx.ellipse(-9, -14, 11, 13, 0, 0, Math.PI * 2);
      ctx.ellipse(9, -14, 11, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f97316";
      ctx.beginPath();
      ctx.ellipse(0, -14, 12, 14, 0, 0, Math.PI * 2);
      ctx.fill();

      // Glowing carved eyes & grin
      ctx.fillStyle = `rgba(254, 240, 138, ${0.7 + glowPulse * 0.3})`;
      ctx.beginPath();
      ctx.moveTo(-8, -18);
      ctx.lineTo(-3, -15);
      ctx.lineTo(-9, -14);
      ctx.closePath();
      ctx.moveTo(8, -18);
      ctx.lineTo(3, -15);
      ctx.lineTo(9, -14);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, -10, 7.5, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = "#fef08a";
      ctx.stroke();

      // Pointed purple wizard hat
      ctx.fillStyle = "#3b0764";
      ctx.beginPath();
      ctx.ellipse(0, -27, 17, 4, -0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-11, -27);
      ctx.lineTo(11, -27);
      ctx.lineTo(3, -49);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#f59e0b";
      ctx.fillRect(-9.5, -31, 19, 3);
    } else if (theme === "spring_festival") {
      // Joyful Mini Dancing Lion Mascot (小瑞狮)
      const hop = Math.abs(Math.sin(nowSec * (near ? 8 : 2.6))) * (near ? 7 : 2.5);
      ctx.translate(0, -hop);

      // Little red lion cloak
      ctx.fillStyle = "#dc2626";
      ctx.beginPath();
      ctx.roundRect(-13, -15, 26, 15, 7);
      ctx.fill();
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Fluffy white/gold mane & red lion head
      ctx.fillStyle = "#fef3c7";
      ctx.beginPath();
      ctx.arc(0, -26, 15.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#dc2626";
      ctx.beginPath();
      ctx.arc(0, -26, 12.2, 0, Math.PI * 2);
      ctx.fill();

      // Golden horn / forehead pom-pom
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(0, -39, 4.2, 0, Math.PI * 2);
      ctx.fill();
      // Ears
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(-11, -35, 3.8, 0, Math.PI * 2);
      ctx.arc(11, -35, 3.8, 0, Math.PI * 2);
      ctx.fill();

      // Big cheerful eyes
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(-4.8, -27, 3.4, 0, Math.PI * 2);
      ctx.arc(4.8, -27, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#18181b";
      ctx.beginPath();
      ctx.arc(-4.5, -27, 1.8, 0, Math.PI * 2);
      ctx.arc(4.5, -27, 1.8, 0, Math.PI * 2);
      ctx.fill();

      // Gold nose & smile
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.ellipse(0, -22.5, 3.6, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // mid_autumn: Cute White Jade Rabbit (小玉兔) gazing at the moon
      const earTwitch = Math.sin(nowSec * (near ? 10 : 2.2)) * (near ? 0.25 : 0.06);

      ctx.fillStyle = isDark ? "rgba(0,0,0,0.25)" : "rgba(100, 116, 139, 0.22)";
      ctx.beginPath();
      ctx.ellipse(0, 2, 15, 4, 0, 0, Math.PI * 2);
      ctx.fill();

      // Fluffy tail
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(-13, -7, 4.2, 0, Math.PI * 2);
      ctx.fill();

      // Plump body
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "rgba(148, 163, 184, 0.55)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(0, -10, 12.5, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Head
      ctx.beginPath();
      ctx.arc(3, -24, 8.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Long ears with pink inner
      for (const [ox, rot] of [[-1, -0.22 - earTwitch], [5, 0.14 + earTwitch]] as const) {
        ctx.save();
        ctx.translate(ox, -31);
        ctx.rotate(rot);
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.ellipse(0, -8, 3.3, 9.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#fda4af";
        ctx.beginPath();
        ctx.ellipse(0, -8, 1.5, 6.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Ruby eye + pink blush
      ctx.fillStyle = "#e11d48";
      ctx.beginPath();
      ctx.arc(7.2, -25.2, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(251, 113, 133, 0.45)";
      ctx.beginPath();
      ctx.arc(6.5, -21.8, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  ctx.restore();
}

/* ============================================================================
   Bottom-Right Corner Feature Decor per Festival
   ============================================================================ */
function drawCornerDecor(
  ctx: CanvasRenderingContext2D,
  theme: FestivalThemeId,
  width: number,
  height: number,
  pileGrowth: number,
  nowSec: number,
  isDark: boolean,
) {
  if (width < 480) return;
  const tx = width - 66;
  const ty = height - (10 + Math.min(16, pileGrowth));

  ctx.save();
  ctx.translate(tx, ty);

  if (theme === "christmas") {
    // Glowing Layered Christmas Tree + Star + Mini Gifts
    ctx.fillStyle = isDark ? "rgba(0,0,0,0.34)" : "rgba(120, 155, 195, 0.28)";
    ctx.beginPath();
    ctx.ellipse(0, 1, 36, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#6b3e26";
    ctx.fillRect(-6, -16, 12, 17);

    const tiers = [
      { y: -14, w: 38, h: 32, c1: "#165c36", c2: "#1f7a48" },
      { y: -34, w: 32, h: 30, c1: "#19693d", c2: "#248b53" },
      { y: -53, w: 25, h: 28, c1: "#1e7a47", c2: "#2b9c5e" },
      { y: -71, w: 18, h: 25, c1: "#238850", c2: "#34b26d" },
    ];
    for (const tier of tiers) {
      const grad = ctx.createLinearGradient(-tier.w, tier.y - tier.h, tier.w, tier.y);
      grad.addColorStop(0, tier.c1);
      grad.addColorStop(1, tier.c2);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, tier.y - tier.h);
      ctx.lineTo(tier.w, tier.y);
      ctx.quadraticCurveTo(0, tier.y + 5, -tier.w, tier.y);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.78)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-tier.w + 3, tier.y - 1);
      ctx.quadraticCurveTo(0, tier.y + 3.5, tier.w - 3, tier.y - 1);
      ctx.stroke();
    }

    const lights = [
      { x: -16, y: -22, c: "#ff5a67", p: 0.2 },
      { x: 14, y: -20, c: "#ffd166", p: 1.5 },
      { x: -3, y: -28, c: "#60a5fa", p: 2.8 },
      { x: -12, y: -42, c: "#ffd166", p: 0.9 },
      { x: 11, y: -40, c: "#ff5a67", p: 3.1 },
      { x: 0, y: -52, c: "#34d399", p: 4.2 },
      { x: -7, y: -62, c: "#fb923c", p: 2.1 },
      { x: 7, y: -64, c: "#60a5fa", p: 5.0 },
    ];
    for (const l of lights) {
      const pulse = 0.55 + 0.45 * Math.sin(nowSec * 3.1 + l.p);
      const halo = ctx.createRadialGradient(l.x, l.y, 0.5, l.x, l.y, 9);
      halo.addColorStop(0, l.c);
      halo.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalAlpha = pulse * (isDark ? 0.85 : 0.55);
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(l.x, l.y, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = l.c;
      ctx.beginPath();
      ctx.arc(l.x, l.y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Star topper
    const starGlow = ctx.createRadialGradient(0, -98, 1, 0, -98, 18);
    starGlow.addColorStop(0, "rgba(255, 224, 102, 0.92)");
    starGlow.addColorStop(1, "rgba(255, 224, 102, 0)");
    ctx.fillStyle = starGlow;
    ctx.beginPath();
    ctx.arc(0, -98, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? 8.5 : 3.8;
      const px = Math.cos(ang) * rad;
      const py = -98 + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Base gifts
    for (const g of [
      { x: -24, w: 13, h: 10, box: "#ef4444", rib: "#fde047" },
      { x: 10, w: 14, h: 11, box: "#3b82f6", rib: "#ffffff" },
    ]) {
      ctx.fillStyle = g.box;
      ctx.beginPath();
      ctx.roundRect(g.x, -g.h + 1, g.w, g.h, 2);
      ctx.fill();
      ctx.fillStyle = g.rib;
      ctx.fillRect(g.x + g.w / 2 - 1.2, -g.h + 1, 2.4, g.h);
      ctx.fillRect(g.x, -g.h / 2, g.w, 2);
    }
  } else if (theme === "halloween") {
    // Spooky Silhouette Tree + Hanging Lantern + Candies
    ctx.strokeStyle = isDark ? "#3b0764" : "#4c1d95";
    ctx.lineCap = "round";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-4, -36, 4, -76);
    ctx.stroke();

    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -40);
    ctx.quadraticCurveTo(-24, -48, -32, -68);
    ctx.moveTo(2, -52);
    ctx.quadraticCurveTo(22, -62, 30, -82);
    ctx.moveTo(3, -68);
    ctx.quadraticCurveTo(-12, -82, -16, -94);
    ctx.stroke();

    // Hanging orange lantern swaying from left branch
    const swing = Math.sin(nowSec * 2.4) * 0.16;
    ctx.save();
    ctx.translate(-22, -52);
    ctx.rotate(swing);
    ctx.strokeStyle = "#7e22ce";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 14);
    ctx.stroke();

    const lGlow = ctx.createRadialGradient(0, 22, 1, 0, 22, 22);
    lGlow.addColorStop(0, "rgba(251, 146, 60, 0.85)");
    lGlow.addColorStop(1, "rgba(251, 146, 60, 0)");
    ctx.fillStyle = lGlow;
    ctx.beginPath();
    ctx.arc(0, 22, 22, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f97316";
    ctx.beginPath();
    ctx.roundRect(-6.5, 14, 13, 14, 4);
    ctx.fill();
    ctx.fillStyle = "#fef08a";
    ctx.beginPath();
    ctx.arc(0, 21, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Three festive candies at the base
    for (const [cx, c] of [[-18, "#f97316"], [12, "#a855f7"], [-2, "#ec4899"]] as const) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.ellipse(cx, -5, 5.5, 4, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - 5, -5);
      ctx.lineTo(cx - 9, -8);
      ctx.lineTo(cx - 9, -2);
      ctx.closePath();
      ctx.moveTo(cx + 5, -5);
      ctx.lineTo(cx + 9, -8);
      ctx.lineTo(cx + 9, -2);
      ctx.closePath();
      ctx.fill();
    }
  } else if (theme === "spring_festival") {
    // Blooming Red Plum Bonsai + Gold Ingots & Red Packets
    // Red-gold ceramic pot
    ctx.fillStyle = "#b91c1c";
    ctx.beginPath();
    ctx.moveTo(-18, -16);
    ctx.lineTo(18, -16);
    ctx.lineTo(13, 0);
    ctx.lineTo(-13, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#facc15";
    ctx.fillRect(-20, -18, 40, 3.5);

    // Gnarled plum branches
    ctx.strokeStyle = "#5c3317";
    ctx.lineCap = "round";
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.quadraticCurveTo(-8, -42, 6, -74);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-2, -38);
    ctx.quadraticCurveTo(-24, -52, -28, -68);
    ctx.moveTo(2, -52);
    ctx.quadraticCurveTo(22, -62, 28, -82);
    ctx.stroke();

    // Blooming plum flowers
    const blossoms = [
      [-26, -66], [-14, -56], [-20, -48], [6, -76], [16, -68], [26, -80], [10, -56], [-4, -66], [0, -86],
    ];
    for (const [bx, by] of blossoms) {
      ctx.fillStyle = "#f43f5e";
      for (let i = 0; i < 5; i += 1) {
        const a = (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.arc(bx + Math.cos(a) * 3.8, by + Math.sin(a) * 3.8, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(bx, by, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mini red packet + gold ingot beside pot
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.roundRect(18, -15, 11, 15, 2);
    ctx.fill();
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(23.5, -8, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#f59e0b";
    ctx.beginPath();
    ctx.moveTo(-34, -2);
    ctx.quadraticCurveTo(-26, -12, -18, -2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(-26, -7, 3.6, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // mid_autumn: Glowing Full Moon with Osmanthus Silhouette + Mooncake Box
    const moonY = -66;
    const moonPulse = 0.8 + 0.2 * Math.sin(nowSec * 1.8);
    const halo = ctx.createRadialGradient(0, moonY, 16, 0, moonY, 54);
    halo.addColorStop(0, "rgba(254, 240, 138, 0.82)");
    halo.addColorStop(0.55, "rgba(251, 191, 36, 0.3)");
    halo.addColorStop(1, "rgba(251, 191, 36, 0)");
    ctx.globalAlpha = moonPulse;
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, moonY, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Moon disc
    const moonGrad = ctx.createRadialGradient(-8, moonY - 8, 4, 0, moonY, 30);
    moonGrad.addColorStop(0, "#fffbeb");
    moonGrad.addColorStop(0.75, "#fde68a");
    moonGrad.addColorStop(1, "#f59e0b");
    ctx.fillStyle = moonGrad;
    ctx.beginPath();
    ctx.arc(0, moonY, 28, 0, Math.PI * 2);
    ctx.fill();

    // Subtle osmanthus twig silhouette across lower moon
    ctx.strokeStyle = "rgba(146, 64, 14, 0.42)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(16, moonY + 20);
    ctx.quadraticCurveTo(4, moonY + 8, -14, moonY + 2);
    ctx.stroke();
    for (const [ox, oy] of [[2, moonY + 8], [-6, moonY + 4], [-13, moonY + 1], [8, moonY + 14]]) {
      ctx.fillStyle = "rgba(180, 83, 9, 0.45)";
      ctx.beginPath();
      ctx.arc(ox, oy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Golden mooncake on bottom cloud
    ctx.fillStyle = "#b45309";
    ctx.beginPath();
    ctx.roundRect(-16, -16, 32, 16, 6);
    ctx.fill();
    ctx.strokeStyle = "#fde68a";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = "#fef3c7";
    ctx.beginPath();
    ctx.arc(0, -8, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/* ============================================================================
   Flyby Characters & Dropped / Rising Props per Festival
   ============================================================================ */
function drawFlyby(
  ctx: CanvasRenderingContext2D,
  theme: FestivalThemeId,
  flyby: FlybyState,
  nowSec: number,
  isDark: boolean,
) {
  const bob = Math.sin(nowSec * 3.4 + flyby.phase) * 7;
  ctx.save();
  ctx.translate(flyby.x, flyby.y + bob);
  ctx.scale(flyby.dir, 1);

  if (theme === "christmas") {
    // Santa + Rudolph Sleigh
    ctx.strokeStyle = isDark ? "rgba(255,225,130,0.72)" : "rgba(180,118,42,0.72)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(8, 2);
    ctx.quadraticCurveTo(32, 9, 54, -2);
    ctx.stroke();

    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-26, 13);
    ctx.lineTo(12, 13);
    ctx.quadraticCurveTo(21, 13, 21, 5);
    ctx.stroke();

    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.moveTo(-24, -4);
    ctx.lineTo(14, -1);
    ctx.quadraticCurveTo(18, 8, 9, 10);
    ctx.lineTo(-22, 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = "#b45309";
    ctx.beginPath();
    ctx.ellipse(-14, -6, 8, 6.5, -0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.arc(0, -10, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(2.5, -8, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.moveTo(-4, -12);
    ctx.lineTo(4, -12);
    ctx.lineTo(-4, -20);
    ctx.closePath();
    ctx.fill();

    const gallop = Math.sin(nowSec * 12) * 3.5;
    ctx.save();
    ctx.translate(58, -1);
    ctx.fillStyle = "#8d5524";
    ctx.beginPath();
    ctx.ellipse(0, 0, 11, 5.2, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#6f3f19";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-6, 4);
    ctx.lineTo(-10 - gallop, 11);
    ctx.moveTo(6, 4);
    ctx.lineTo(10 + gallop, 11);
    ctx.stroke();
    ctx.fillStyle = "#8d5524";
    ctx.beginPath();
    ctx.ellipse(12, -6, 5.2, 3.6, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#d6b588";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(10, -9);
    ctx.lineTo(7, -17);
    ctx.stroke();
    ctx.fillStyle = "#ff3b30";
    ctx.beginPath();
    ctx.arc(17.5, -6, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (theme === "halloween") {
    // Little Broomstick Witch
    // Broom handle & bristles
    ctx.strokeStyle = "#92400e";
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(-34, 6);
    ctx.lineTo(28, 2);
    ctx.stroke();
    ctx.fillStyle = "#eab308";
    ctx.beginPath();
    ctx.moveTo(-28, 6);
    ctx.lineTo(-44, 0);
    ctx.lineTo(-42, 12);
    ctx.closePath();
    ctx.fill();

    // Flowing purple cape
    ctx.fillStyle = "#581c87";
    ctx.beginPath();
    ctx.moveTo(-4, -10);
    ctx.quadraticCurveTo(-22, -4, -30, 3);
    ctx.lineTo(-6, 5);
    ctx.closePath();
    ctx.fill();

    // Witch body & head
    ctx.fillStyle = "#3b0764";
    ctx.beginPath();
    ctx.moveTo(-6, 5);
    ctx.lineTo(7, 5);
    ctx.lineTo(2, -10);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.arc(3, -14, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Pointed witch hat
    ctx.fillStyle = "#1e1b4b";
    ctx.beginPath();
    ctx.ellipse(3, -17, 10, 2.5, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-3, -17);
    ctx.lineTo(8, -17);
    ctx.lineTo(-1, -31);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#f97316";
    ctx.fillRect(-2, -19.5, 9, 2);
  } else if (theme === "spring_festival") {
    // Soaring Auspicious Crimson & Gold Dragon (小祥龙)
    ctx.lineCap = "round";
    // Undulating dragon body segments
    for (let i = 7; i >= 0; i -= 1) {
      const sx = -i * 11;
      const sy = Math.sin(nowSec * 7 - i * 0.65) * 6;
      const rad = Math.max(3.2, 8 - i * 0.55);
      ctx.fillStyle = i % 2 === 0 ? "#dc2626" : "#ef4444";
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#facc15";
      ctx.beginPath();
      ctx.arc(sx, sy - rad * 0.72, rad * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }
    // Dragon head
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.ellipse(12, -1, 11, 7.5, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Golden antlers & whiskers
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(8, -7);
    ctx.lineTo(3, -17);
    ctx.moveTo(19, 1);
    ctx.quadraticCurveTo(28, -4, 31, 3);
    ctx.stroke();
    // Bright dragon eye
    ctx.fillStyle = "#fef08a";
    ctx.beginPath();
    ctx.arc(14, -3, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#18181b";
    ctx.beginPath();
    ctx.arc(14.6, -3, 1.1, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // mid_autumn: Graceful White Cloud Crane (仙鹤踏云)
    const wing = Math.sin(nowSec * 6.5 + flyby.phase) * 11;
    // Soft cloud puff underneath
    ctx.fillStyle = isDark ? "rgba(254, 243, 199, 0.35)" : "rgba(254, 243, 199, 0.85)";
    ctx.beginPath();
    ctx.arc(-8, 12, 8, 0, Math.PI * 2);
    ctx.arc(2, 11, 10, 0, Math.PI * 2);
    ctx.arc(12, 13, 7, 0, Math.PI * 2);
    ctx.fill();

    // Crane body
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "rgba(148, 163, 184, 0.55)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 5.2, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Flapping wing
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.moveTo(-4, -2);
    ctx.quadraticCurveTo(2, -16 + wing, -14, -10 + wing);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Long neck, red crown & beak
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(11, -1);
    ctx.quadraticCurveTo(20, -4, 25, -8);
    ctx.stroke();
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.arc(25, -10, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(27, -8);
    ctx.lineTo(34, -7);
    ctx.stroke();
  }

  ctx.restore();
}

function drawDropItem(
  ctx: CanvasRenderingContext2D,
  theme: FestivalThemeId,
  item: DropItem,
  nowSec: number,
) {
  const sway = Math.sin(nowSec * 3 + item.phase) * 0.2;
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(sway);

  if (theme === "christmas") {
    // Parachuting gift box
    ctx.strokeStyle = "rgba(180,195,215,0.8)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-8, -14);
    ctx.lineTo(-3, -2);
    ctx.moveTo(8, -14);
    ctx.lineTo(3, -2);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.arc(0, -14, 10, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    const s = item.size;
    ctx.fillStyle = item.color1;
    ctx.beginPath();
    ctx.roundRect(-s / 2, -2, s, s, 2.5);
    ctx.fill();
    ctx.fillStyle = item.color2;
    ctx.fillRect(-1.3, -2, 2.6, s);
    ctx.fillRect(-s / 2, -2 + s / 2 - 1.3, s, 2.6);
  } else if (theme === "halloween") {
    // Wrapped candy
    const s = item.size;
    ctx.fillStyle = item.color1;
    ctx.beginPath();
    ctx.ellipse(0, 0, s * 0.52, s * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-s * 0.48, 0);
    ctx.lineTo(-s * 0.85, -s * 0.32);
    ctx.lineTo(-s * 0.85, s * 0.32);
    ctx.closePath();
    ctx.moveTo(s * 0.48, 0);
    ctx.lineTo(s * 0.85, -s * 0.32);
    ctx.lineTo(s * 0.85, s * 0.32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = item.color2;
    ctx.fillRect(-1.5, -s * 0.32, 3, s * 0.64);
  } else if (theme === "spring_festival") {
    // Floating Red Packet ("福" 红包)
    const s = item.size;
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.roundRect(-s * 0.45, -s * 0.6, s * 0.9, s * 1.2, 2.5);
    ctx.fill();
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(0, -s * 0.1, s * 0.22, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Rising Glowing Kongming Sky Lantern (孔明灯)
    const s = item.size;
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, s * 1.9);
    glow.addColorStop(0, "rgba(254, 240, 138, 0.85)");
    glow.addColorStop(0.5, "rgba(249, 115, 22, 0.38)");
    glow.addColorStop(1, "rgba(249, 115, 22, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, s * 1.9, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = item.color1;
    ctx.beginPath();
    ctx.moveTo(-s * 0.55, -s * 0.65);
    ctx.quadraticCurveTo(0, -s * 0.95, s * 0.55, -s * 0.65);
    ctx.lineTo(s * 0.4, s * 0.55);
    ctx.lineTo(-s * 0.4, s * 0.55);
    ctx.closePath();
    ctx.fill();

    // Inner warm flame
    ctx.fillStyle = "#fffbeb";
    ctx.beginPath();
    ctx.arc(0, s * 0.32, s * 0.22, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function FestivalOverlay({ settings }: { settings: FestivalDecorSettings }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Optional gentle Web Audio API music-box synthesizer per festival (default OFF)
  useEffect(() => {
    if (!settings.enabled || !settings.music) return;
    if (typeof window === "undefined") return;

    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let audioCtx: AudioContext | null = null;
    let timerId: number | null = null;
    let stopped = false;
    let songIdx = 0;
    let noteIdx = 0;
    const melodies = THEME_MELODIES[settings.theme] ?? THEME_MELODIES.christmas;

    const ensureAudio = () => {
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === "suspended") void audioCtx.resume().catch(() => {});
    };

    const playNext = () => {
      if (stopped) return;
      if (document.hidden) {
        timerId = window.setTimeout(playNext, 500);
        return;
      }
      const song = melodies[songIdx % melodies.length];
      const [midi, beats] = song[noteIdx % song.length];
      noteIdx += 1;
      if (noteIdx >= song.length) {
        noteIdx = 0;
        songIdx = (songIdx + 1) % melodies.length;
      }

      if (midi > 0 && audioCtx && audioCtx.state === "running") {
        const now = audioCtx.currentTime;
        const osc = audioCtx.createOscillator();
        const overtone = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const overtoneGain = audioCtx.createGain();
        const freq = midiToFreq(midi);

        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);
        overtone.type = "triangle";
        overtone.frequency.setValueAtTime(freq * 2, now);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.062, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(1.6, beats * 0.42 + 0.45));

        overtoneGain.gain.setValueAtTime(0.0001, now);
        overtoneGain.gain.linearRampToValueAtTime(0.016, now + 0.01);
        overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

        osc.connect(gain);
        overtone.connect(overtoneGain);
        overtoneGain.connect(gain);
        gain.connect(audioCtx.destination);

        osc.start(now);
        overtone.start(now);
        osc.stop(now + 1.8);
        overtone.stop(now + 0.45);
      }

      timerId = window.setTimeout(playNext, Math.max(180, Math.round(beats * 355)));
    };

    ensureAudio();
    const unlock = () => ensureAudio();
    window.addEventListener("pointerdown", unlock, { passive: true });
    timerId = window.setTimeout(playNext, 250);

    return () => {
      stopped = true;
      window.removeEventListener("pointerdown", unlock);
      if (timerId !== null) window.clearTimeout(timerId);
      if (audioCtx) void audioCtx.close().catch(() => {});
    };
  }, [settings.enabled, settings.music, settings.theme]);

  // Main Canvas 2D Loop (re-initializes cleanly when enabled or theme changes)
  useEffect(() => {
    if (!settings.enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const activeTheme = settings.theme;
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(1.5, window.devicePixelRatio || 1);

    const particles: Particle[] = [];
    let hangings: HangingItem[] = [];
    const sparkles: Sparkle[] = [];
    const drops: DropItem[] = [];
    let pileGrowth = 3;

    const mouse = { x: -999, y: -999, vx: 0, lastX: -999 };
    let lastCornerSparkleAt = 0;

    const flyby: FlybyState = {
      active: false,
      dir: 1,
      x: -140,
      y: 112,
      speed: 145,
      phase: 0,
      nextDropX: 0,
      dropsRemaining: 0,
    };
    let flybyCooldown = 12;

    const themeSparkleColors: Record<FestivalThemeId, string[]> = {
      christmas: ["#fde047", "#ff5a67", "#34d399", "#60a5fa", "#ffffff"],
      halloween: ["#f97316", "#a855f7", "#fde047", "#e879f9", "#ffffff"],
      spring_festival: ["#ef4444", "#facc15", "#fb7185", "#fde047", "#fb923c"],
      mid_autumn: ["#fde047", "#fbbf24", "#fffbeb", "#93c5fd", "#fb923c"],
    };

    const spawnSparkleBurst = (x: number, y: number, count = 14) => {
      const colors = themeSparkleColors[activeTheme];
      for (let i = 0; i < count; i += 1) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
        const spd = 28 + Math.random() * 78;
        sparkles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 20,
          size: 2 + Math.random() * 2.8,
          life: 0,
          maxLife: 0.65 + Math.random() * 0.6,
          color: colors[i % colors.length],
        });
      }
    };

    const launchFlyby = () => {
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      flyby.active = true;
      flyby.dir = dir;
      flyby.x = dir === 1 ? -120 : width + 120;
      flyby.y = Math.max(92, Math.min(165, height * 0.16));
      flyby.speed = 135 + Math.random() * 40;
      flyby.phase = Math.random() * Math.PI * 2;
      flyby.dropsRemaining = 3 + Math.floor(Math.random() * 2);
      flyby.nextDropX = dir === 1 ? width * 0.2 : width * 0.8;
      flybyCooldown = 40 + Math.random() * 22;

      // For Mid-Autumn, also release a festive cluster of glowing rising Kongming lanterns!
      if (activeTheme === "mid_autumn") {
        const count = 4;
        for (let i = 0; i < count; i += 1) {
          drops.push({
            x: width * (0.2 + i * 0.2) + (Math.random() - 0.5) * 40,
            y: height - 20 + Math.random() * 40,
            vx: (Math.random() - 0.5) * 14,
            vy: -(36 + Math.random() * 22),
            phase: Math.random() * Math.PI * 2,
            color1: i % 2 === 0 ? "#fb923c" : "#fbbf24",
            color2: "#fffbeb",
            size: 16 + Math.random() * 5,
            rising: true,
          });
        }
      }
      // For Spring Festival, trigger an opening celebratory firework right away!
      if (activeTheme === "spring_festival") {
        spawnSparkleBurst(width * (0.3 + Math.random() * 0.4), height * 0.22, 22);
      }
    };

    const syncParticleCount = () => {
      const cfg = settingsRef.current;
      const base = FESTIVAL_DENSITY_COUNTS[cfg.density] ?? 98;
      const target = cfg.particles ? (reducedMotion ? 22 : base) : 0;
      while (particles.length < target) {
        particles.push(createParticle(activeTheme, width, height, false));
      }
      if (particles.length > target) {
        particles.length = target;
      }
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(1.5, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      hangings = buildTopHangings(activeTheme, width);
      syncParticleCount();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (mouse.lastX !== -999) {
        mouse.vx = Math.max(-60, Math.min(60, (e.clientX - mouse.lastX) * 2.2));
      }
      mouse.lastX = e.clientX;
      mouse.x = e.clientX;
      mouse.y = e.clientY;

      if (settingsRef.current.topDecor && e.clientY < 80) {
        for (const b of hangings) {
          const dist = Math.hypot(e.clientX - b.x, e.clientY - (b.y + 12));
          if (dist < 46) {
            b.swayVel += Math.max(-0.45, Math.min(0.45, mouse.vx * 0.0085));
          }
        }
      }

      const now = performance.now();
      if (
        settingsRef.current.cornerDecor &&
        width >= 480 &&
        now - lastCornerSparkleAt > 550 &&
        Math.hypot(e.clientX - (width - 66), e.clientY - (height - 64)) < 50
      ) {
        lastCornerSparkleAt = now;
        spawnSparkleBurst(width - 66, height - 84, 12);
      }
    };

    const onSummon = () => {
      if (settingsRef.current.enabled) launchFlyby();
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener(FESTIVAL_SUMMON_EVENT, onSummon);

    let rafId = 0;
    let lastTs = performance.now();
    const MIN_FRAME_MS = 27; // ~36fps: smooth motion with ~45% lower GPU/compositor cost over glass layers

    const frame = (ts: number) => {
      rafId = window.requestAnimationFrame(frame);
      if (document.hidden) {
        lastTs = ts;
        return;
      }
      if (ts - lastTs < MIN_FRAME_MS) return;

      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const nowSec = ts / 1000;
      const cfg = settingsRef.current;
      const isDark = document.documentElement.dataset.theme === "dark";

      syncParticleCount();
      mouse.vx *= 0.9;
      ctx.clearRect(0, 0, width, height);

      // 1. Ambient Particles
      if (cfg.particles && particles.length > 0) {
        const wind = Math.sin(nowSec * 0.35) * 14;
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          const sway = Math.sin(nowSec * 1.15 + p.phase) * (10 + p.layer * 6);
          p.x += (p.vx + wind + sway) * dt;
          p.y += p.vy * dt;
          p.angle += p.spin * dt;

          const dx = p.x - mouse.x;
          const dy = p.y - mouse.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 8500 && d2 > 4) {
            const push = (1 - Math.sqrt(d2) / 92) * 85 * dt;
            p.x += (dx > 0 ? 1 : -1) * push + mouse.vx * 0.04;
          }

          const outBottom = p.vy > 0 && p.y > height - (cfg.bottomDecor ? 14 : 0);
          const outTop = p.vy < 0 && p.y < -20;
          if (outBottom || outTop) {
            if (outBottom && activeTheme === "christmas" && cfg.bottomDecor && pileGrowth < 16) {
              pileGrowth += 0.012;
            }
            particles[i] = createParticle(activeTheme, width, height, true);
            continue;
          }
          if (p.x < -20) p.x = width + 20;
          if (p.x > width + 20) p.x = -20;

          drawParticle(ctx, p, activeTheme, nowSec, isDark);
        }
      }

      // 2. Flyby Character & Dropped/Rising Props
      if (cfg.flyby && !reducedMotion) {
        if (!flyby.active) {
          flybyCooldown -= dt;
          if (flybyCooldown <= 0) launchFlyby();
        } else {
          flyby.x += flyby.dir * flyby.speed * dt;
          if (Math.random() < 0.45) {
            const pal = themeSparkleColors[activeTheme];
            sparkles.push({
              x: flyby.x - flyby.dir * 26 + (Math.random() - 0.5) * 10,
              y: flyby.y + Math.sin(nowSec * 3.4 + flyby.phase) * 7 + (Math.random() - 0.5) * 8,
              vx: -flyby.dir * (10 + Math.random() * 20),
              vy: 8 + Math.random() * 14,
              size: 1.6 + Math.random() * 2.2,
              life: 0,
              maxLife: 0.72 + Math.random() * 0.45,
              color: pal[Math.floor(Math.random() * pal.length)],
            });
          }

          if (
            flyby.dropsRemaining > 0 &&
            ((flyby.dir === 1 && flyby.x >= flyby.nextDropX) ||
              (flyby.dir === -1 && flyby.x <= flyby.nextDropX))
          ) {
            if (activeTheme === "spring_festival") {
              // Burst a colorful festive firework + drop a floating red packet!
              spawnSparkleBurst(flyby.x, flyby.y - 10, 20);
              drops.push({
                x: flyby.x,
                y: flyby.y + 12,
                vx: 0,
                vy: 46 + Math.random() * 18,
                phase: Math.random() * Math.PI * 2,
                color1: "#dc2626",
                color2: "#fde047",
                size: 14,
              });
            } else if (activeTheme === "mid_autumn") {
              // Drop shimmering golden osmanthus burst + release a glowing rising lantern
              spawnSparkleBurst(flyby.x, flyby.y, 12);
              drops.push({
                x: flyby.x,
                y: height - 18,
                vx: (Math.random() - 0.5) * 10,
                vy: -(38 + Math.random() * 18),
                phase: Math.random() * Math.PI * 2,
                color1: "#fb923c",
                color2: "#fffbeb",
                size: 16,
                rising: true,
              });
            } else {
              const pair =
                activeTheme === "halloween"
                  ? [
                      ["#f97316", "#fde047"],
                      ["#a855f7", "#f8fafc"],
                      ["#ec4899", "#fde047"],
                    ][Math.floor(Math.random() * 3)]
                  : [
                      ["#ef4444", "#fde047"],
                      ["#22c55e", "#fef08a"],
                      ["#3b82f6", "#f8fafc"],
                      ["#f59e0b", "#dc2626"],
                    ][Math.floor(Math.random() * 4)];
              drops.push({
                x: flyby.x,
                y: flyby.y + 12,
                vx: 0,
                vy: 48 + Math.random() * 20,
                phase: Math.random() * Math.PI * 2,
                color1: pair[0],
                color2: pair[1],
                size: 13 + Math.random() * 4,
              });
            }
            flyby.dropsRemaining -= 1;
            flyby.nextDropX += flyby.dir * (width * 0.22);
          }

          drawFlyby(ctx, activeTheme, flyby, nowSec, isDark);

          if ((flyby.dir === 1 && flyby.x > width + 180) || (flyby.dir === -1 && flyby.x < -180)) {
            flyby.active = false;
          }
        }
      }

      // Draw dropped / rising props
      for (let i = drops.length - 1; i >= 0; i -= 1) {
        const d = drops[i];
        d.y += d.vy * dt;
        d.x += (d.vx + Math.sin(nowSec * 2.2 + d.phase) * 16) * dt;
        if (d.rising) {
          if (d.y < -40) {
            drops.splice(i, 1);
            continue;
          }
        } else if (d.y >= height - (cfg.bottomDecor ? 20 : 12)) {
          spawnSparkleBurst(d.x, d.y, 10);
          drops.splice(i, 1);
          continue;
        }
        drawDropItem(ctx, activeTheme, d, nowSec);
      }

      // 3. Bottom Landscape & Mascot
      if (cfg.bottomDecor) {
        drawBottomDecor(ctx, activeTheme, width, height, pileGrowth, nowSec, mouse.x, mouse.y, isDark);
      }

      // 4. Bottom-Right Corner Feature
      if (cfg.cornerDecor) {
        drawCornerDecor(ctx, activeTheme, width, height, cfg.bottomDecor ? pileGrowth : 0, nowSec, isDark);
      }

      // 5. Top Hanging Decorations with spring-pendulum physics
      if (cfg.topDecor) {
        for (const b of hangings) {
          const force = -16 * b.sway - 2.8 * b.swayVel;
          b.swayVel += force * dt;
          b.sway += b.swayVel * dt;
        }
        drawTopDecor(ctx, activeTheme, width, hangings, nowSec, isDark);
      }

      // 6. Sparkle Particles
      for (let i = sparkles.length - 1; i >= 0; i -= 1) {
        const sp = sparkles[i];
        sp.life += dt;
        if (sp.life >= sp.maxLife) {
          sparkles.splice(i, 1);
          continue;
        }
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vy += 28 * dt;
        const t = 1 - sp.life / sp.maxLife;
        ctx.save();
        ctx.globalAlpha = t;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * t, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener(FESTIVAL_SUMMON_EVENT, onSummon);
    };
  }, [settings.enabled, settings.theme]);

  if (!settings.enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      className="christmas-decor-canvas"
      style={{ willChange: "transform", contain: "strict" }}
      aria-hidden="true"
    />
  );
}
