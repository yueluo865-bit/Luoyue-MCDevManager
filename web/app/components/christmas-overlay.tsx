"use client";

import { useEffect, useRef } from "react";
import {
  CHRISTMAS_SUMMON_SANTA_EVENT,
  SNOWFALL_DENSITY_OPTIONS,
  type ChristmasDecorSettings,
} from "../../lib/christmas-decor";

interface Flake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  phase: number;
  spin: number;
  angle: number;
  crystal: boolean;
  layer: 0 | 1 | 2;
}

interface GarlandBulb {
  x: number;
  y: number;
  color: string;
  glow: string;
  phase: number;
  speed: number;
  sway: number;
  swayVel: number;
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

interface DroppedGift {
  x: number;
  y: number;
  vy: number;
  phase: number;
  boxColor: string;
  ribbonColor: string;
  size: number;
}

interface SantaFlight {
  active: boolean;
  dir: 1 | -1;
  x: number;
  y: number;
  speed: number;
  phase: number;
  nextDropX: number;
  dropsRemaining: number;
}

const BULB_PALETTE = [
  { color: "#ff5a67", glow: "rgba(255, 90, 103, 0.72)" },
  { color: "#ffd166", glow: "rgba(255, 209, 102, 0.78)" },
  { color: "#34d399", glow: "rgba(52, 211, 153, 0.72)" },
  { color: "#60a5fa", glow: "rgba(96, 165, 250, 0.72)" },
  { color: "#fb923c", glow: "rgba(251, 146, 60, 0.75)" },
];

const GIFT_PALETTE = [
  { box: "#ef4444", ribbon: "#fde047" },
  { box: "#22c55e", ribbon: "#fef08a" },
  { box: "#3b82f6", ribbon: "#f8fafc" },
  { box: "#f59e0b", ribbon: "#dc2626" },
  { box: "#ec4899", ribbon: "#fef08a" },
];

// Public-domain traditional holiday melodies (MIDI note, beats) for optional gentle music-box chimes
const HOLIDAY_MELODIES: Array<Array<[number, number]>> = [
  // Jingle Bells (chorus)
  [
    [64, 1], [64, 1], [64, 2],
    [64, 1], [64, 1], [64, 2],
    [64, 1], [67, 1], [60, 1.5], [62, 0.5], [64, 4],
    [65, 1], [65, 1], [65, 1.5], [65, 0.5],
    [65, 1], [64, 1], [64, 1], [64, 0.5], [64, 0.5],
    [64, 1], [62, 1], [62, 1], [64, 1], [62, 2], [67, 2],
    [0, 2],
  ],
  // We Wish You a Merry Christmas
  [
    [62, 1], [67, 1], [67, 0.5], [69, 0.5], [67, 0.5], [66, 0.5], [64, 1], [64, 1],
    [64, 1], [69, 1], [69, 0.5], [71, 0.5], [69, 0.5], [67, 0.5], [66, 1], [62, 1],
    [62, 1], [71, 1], [71, 0.5], [72, 0.5], [71, 0.5], [69, 0.5], [67, 1], [64, 1],
    [62, 0.5], [62, 0.5], [64, 1], [69, 1], [66, 1], [67, 3],
    [0, 2],
  ],
  // Silent Night (opening)
  [
    [67, 1.5], [69, 0.5], [67, 1], [64, 3],
    [67, 1.5], [69, 0.5], [67, 1], [64, 3],
    [74, 2], [74, 1], [71, 3],
    [72, 2], [72, 1], [67, 3],
    [0, 2],
  ],
];

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function createFlake(w: number, h: number, spawnAtTop: boolean): Flake {
  const r = Math.random();
  const layer: 0 | 1 | 2 = r < 0.45 ? 0 : r < 0.8 ? 1 : 2;
  const radius =
    layer === 0
      ? 1.2 + Math.random() * 1.4
      : layer === 1
        ? 2.4 + Math.random() * 2.0
        : 4.0 + Math.random() * 2.8;
  const vy =
    layer === 0
      ? 20 + Math.random() * 18
      : layer === 1
        ? 36 + Math.random() * 24
        : 54 + Math.random() * 30;
  return {
    x: Math.random() * w,
    y: spawnAtTop ? -radius * 2 - Math.random() * 40 : Math.random() * h,
    vx: (Math.random() - 0.5) * 14,
    vy,
    radius,
    alpha: layer === 0 ? 0.55 + Math.random() * 0.25 : 0.78 + Math.random() * 0.22,
    phase: Math.random() * Math.PI * 2,
    spin: (Math.random() - 0.5) * 1.2,
    angle: Math.random() * Math.PI * 2,
    crystal: layer === 2 && Math.random() < 0.72,
    layer,
  };
}

function buildGarlandBulbs(width: number): GarlandBulb[] {
  const swags = Math.max(3, Math.round(width / 230));
  const swagW = width / swags;
  const bulbs: GarlandBulb[] = [];
  let idx = 0;

  for (let s = 0; s < swags; s += 1) {
    const startX = s * swagW;
    const count = 4;
    for (let i = 1; i <= count; i += 1) {
      const t = i / (count + 1);
      const x = startX + t * swagW;
      // Parabolic catenary droop: max 24px at center of swag
      const droop = 4 * t * (1 - t) * 22;
      const palette = BULB_PALETTE[idx % BULB_PALETTE.length];
      bulbs.push({
        x,
        y: 8 + droop,
        color: palette.color,
        glow: palette.glow,
        phase: Math.random() * Math.PI * 2,
        speed: 1.5 + Math.random() * 1.7,
        sway: 0,
        swayVel: 0,
      });
      idx += 1;
    }
  }
  return bulbs;
}

function drawCrystalFlake(ctx: CanvasRenderingContext2D, r: number, isDark: boolean) {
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
    const branch = r * 0.34;
    ctx.moveTo(ca * mid, sa * mid);
    ctx.lineTo(ca * mid + Math.cos(a + 0.65) * branch, sa * mid + Math.sin(a + 0.65) * branch);
    ctx.moveTo(ca * mid, sa * mid);
    ctx.lineTo(ca * mid + Math.cos(a - 0.65) * branch, sa * mid + Math.sin(a - 0.65) * branch);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.arc(0, 0, Math.max(0.9, r * 0.2), 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
}

function drawGarland(
  ctx: CanvasRenderingContext2D,
  width: number,
  bulbs: GarlandBulb[],
  nowSec: number,
  isDark: boolean,
) {
  const swags = Math.max(3, Math.round(width / 230));
  const swagW = width / swags;

  // 1. Pine evergreen garland swag + dark wire cord
  ctx.save();
  for (let s = 0; s < swags; s += 1) {
    const x0 = s * swagW;
    const x1 = x0 + swagW;
    const cx = x0 + swagW * 0.5;
    const cy = 50;

    // Fluffy evergreen bough shadow
    ctx.beginPath();
    ctx.moveTo(x0, 5);
    ctx.quadraticCurveTo(cx, cy, x1, 5);
    ctx.strokeStyle = isDark ? "rgba(18, 66, 40, 0.92)" : "rgba(26, 94, 56, 0.85)";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.stroke();

    // Pine needle accent strokes along curve
    const steps = 24;
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const mt = 1 - t;
      const px = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
      const py = mt * mt * 5 + 2 * mt * t * cy + t * t * 5;
      const dir = i % 2 === 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + dir * 4.5, py + 5.5);
      ctx.strokeStyle = i % 5 === 0
        ? "rgba(255, 255, 255, 0.72)"
        : i % 2 === 0
          ? "#257a4a"
          : "#195c36";
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Fine cord line
    ctx.beginPath();
    ctx.moveTo(x0, 4);
    ctx.quadraticCurveTo(cx, cy - 2, x1, 4);
    ctx.strokeStyle = isDark ? "rgba(12, 36, 22, 0.95)" : "rgba(18, 52, 33, 0.8)";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Small festive red bow at swag joints (except edges)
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
  }

  // 2. Hanging glowing bulbs with pendulum sway
  for (const b of bulbs) {
    const twinkle = 0.62 + 0.38 * Math.sin(nowSec * b.speed + b.phase);
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.sway);

    // Bulb glow halo
    const glowR = (isDark ? 20 : 15) * (0.85 + twinkle * 0.25);
    const grad = ctx.createRadialGradient(0, 9, 1, 0, 9, glowR);
    grad.addColorStop(0, b.glow);
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.globalAlpha = twinkle * (isDark ? 0.9 : 0.62);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 9, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Socket cap
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#3f3f46";
    ctx.fillRect(-2.4, 0, 4.8, 3.8);

    // Glass bulb body
    ctx.beginPath();
    ctx.ellipse(0, 8.8, 4.3, 6.2, 0, 0, Math.PI * 2);
    ctx.fillStyle = b.color;
    ctx.fill();

    // Specular highlight
    ctx.beginPath();
    ctx.ellipse(-1.4, 7.2, 1.3, 2.3, -0.2, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.55 + twinkle * 0.35})`;
    ctx.fill();

    ctx.restore();
  }
  ctx.restore();
}

function drawSnowPileAndSnowman(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pileGrowth: number,
  nowSec: number,
  mouseX: number,
  mouseY: number,
  isDark: boolean,
) {
  const baseH = 14 + Math.min(18, pileGrowth);

  ctx.save();
  // Back gentle snow ridge
  ctx.beginPath();
  ctx.moveTo(0, height);
  for (let x = 0; x <= width + 20; x += 24) {
    const wave =
      Math.sin(x * 0.0045 + 0.6) * 7 +
      Math.cos(x * 0.011) * 4;
    ctx.lineTo(x, height - (baseH + 5 + wave));
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fillStyle = isDark ? "rgba(205, 224, 245, 0.24)" : "rgba(218, 232, 248, 0.72)";
  ctx.fill();

  // Front crisp snowdrift
  ctx.beginPath();
  ctx.moveTo(0, height);
  for (let x = 0; x <= width + 20; x += 20) {
    const wave =
      Math.sin(x * 0.006 + 2.1) * 6 +
      Math.cos(x * 0.015 + 1.2) * 3;
    ctx.lineTo(x, height - (baseH + wave));
  }
  ctx.lineTo(width, height);
  ctx.closePath();
  const snowGrad = ctx.createLinearGradient(0, height - baseH - 12, 0, height);
  if (isDark) {
    snowGrad.addColorStop(0, "rgba(235, 245, 255, 0.85)");
    snowGrad.addColorStop(1, "rgba(195, 215, 238, 0.92)");
  } else {
    snowGrad.addColorStop(0, "rgba(255, 255, 255, 0.96)");
    snowGrad.addColorStop(1, "rgba(228, 239, 252, 0.95)");
  }
  ctx.fillStyle = snowGrad;
  ctx.fill();

  // Soft icy ridge rim so snowbank pops cleanly on white backgrounds
  ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.45)" : "rgba(155, 192, 232, 0.52)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Cute Mini Snowman (SnowBuddy) on bottom-left snowbank
  if (width >= 520) {
    const sx = 54;
    const sy = height - baseH - 4;
    const dist = Math.hypot(mouseX - sx, mouseY - (sy - 26));
    const waveBoost = dist < 110 ? 0.55 : 0.14;
    const armWave = Math.sin(nowSec * (dist < 110 ? 9 : 2.4)) * waveBoost;

    ctx.save();
    ctx.translate(sx, sy);

    // Shadow
    ctx.fillStyle = isDark ? "rgba(0, 0, 0, 0.28)" : "rgba(130, 165, 205, 0.35)";
    ctx.beginPath();
    ctx.ellipse(0, 2, 16, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Bottom body snowball
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = isDark ? "rgba(180, 205, 235, 0.5)" : "rgba(165, 195, 225, 0.72)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, -11, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Twig arms
    ctx.strokeStyle = "#7c4a28";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    // Left arm
    ctx.beginPath();
    ctx.moveTo(-12, -14);
    ctx.lineTo(-23, -21 + armWave * 8);
    ctx.stroke();
    // Right waving arm
    ctx.save();
    ctx.translate(12, -14);
    ctx.rotate(-0.45 + armWave);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(13, -7);
    ctx.moveTo(9, -5);
    ctx.lineTo(12, -10);
    ctx.stroke();
    ctx.restore();

    // Coal buttons
    ctx.fillStyle = "#27272a";
    ctx.beginPath();
    ctx.arc(0, -14, 1.6, 0, Math.PI * 2);
    ctx.arc(0, -8, 1.6, 0, Math.PI * 2);
    ctx.fill();

    // Head snowball
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = isDark ? "rgba(180, 205, 235, 0.5)" : "rgba(165, 195, 225, 0.72)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, -31, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Red cozy scarf
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.roundRect(-9.5, -23.5, 19, 4.2, 2);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(4, -20.5, 4.2, 10.5, 2);
    ctx.fill();

    // Eyes & carrot nose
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

    // Top hat
    ctx.fillStyle = "#1f2937";
    ctx.beginPath();
    ctx.roundRect(-11, -41.5, 22, 3, 1.5);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-7.5, -51.5, 15, 10.5, 2);
    ctx.fill();
    ctx.fillStyle = "#dc2626";
    ctx.fillRect(-7.5, -43.5, 15, 2.2);

    ctx.restore();
  }

  ctx.restore();
}

function drawChristmasTree(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pileGrowth: number,
  nowSec: number,
  isDark: boolean,
) {
  if (width < 480) return;
  const tx = width - 64;
  const ty = height - (10 + Math.min(18, pileGrowth));

  ctx.save();
  ctx.translate(tx, ty);

  // Soft ground shadow
  ctx.fillStyle = isDark ? "rgba(0, 0, 0, 0.34)" : "rgba(120, 155, 195, 0.28)";
  ctx.beginPath();
  ctx.ellipse(0, 1, 36, 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // Trunk
  ctx.fillStyle = "#6b3e26";
  ctx.fillRect(-6, -16, 12, 17);

  // 4 layered evergreen tiers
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

    // Snow frost trim along bottom tips
    ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-tier.w + 3, tier.y - 1);
    ctx.quadraticCurveTo(0, tier.y + 3.5, tier.w - 3, tier.y - 1);
    ctx.stroke();
  }

  // Twinkling ornaments on the tree
  const lights = [
    { x: -16, y: -22, c: "#ff5a67", p: 0.2 },
    { x: 14, y: -20, c: "#ffd166", p: 1.5 },
    { x: -3, y: -28, c: "#60a5fa", p: 2.8 },
    { x: -12, y: -42, c: "#ffd166", p: 0.9 },
    { x: 11, y: -40, c: "#ff5a67", p: 3.1 },
    { x: 0, y: -52, c: "#34d399", p: 4.2 },
    { x: -7, y: -62, c: "#fb923c", p: 2.1 },
    { x: 7, y: -64, c: "#60a5fa", p: 5.0 },
    { x: 0, y: -76, c: "#ffd166", p: 1.1 },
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
    ctx.arc(l.x, l.y, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Golden Topper Star
  const starPulse = 0.72 + 0.28 * Math.sin(nowSec * 2.8);
  const starGlow = ctx.createRadialGradient(0, -98, 1, 0, -98, 18);
  starGlow.addColorStop(0, "rgba(255, 224, 102, 0.92)");
  starGlow.addColorStop(1, "rgba(255, 224, 102, 0)");
  ctx.globalAlpha = starPulse;
  ctx.fillStyle = starGlow;
  ctx.beginPath();
  ctx.arc(0, -98, 18, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = 1;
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

  // Mini wrapped gift boxes at tree base
  const miniGifts = [
    { x: -24, w: 13, h: 10, box: "#ef4444", rib: "#fde047" },
    { x: 10, w: 14, h: 11, box: "#3b82f6", rib: "#ffffff" },
    { x: -8, w: 11, h: 9, box: "#f59e0b", rib: "#dc2626" },
  ];
  for (const g of miniGifts) {
    ctx.fillStyle = g.box;
    ctx.beginPath();
    ctx.roundRect(g.x, -g.h + 1, g.w, g.h, 2);
    ctx.fill();
    ctx.fillStyle = g.rib;
    ctx.fillRect(g.x + g.w / 2 - 1.2, -g.h + 1, 2.4, g.h);
    ctx.fillRect(g.x, -g.h / 2, g.w, 2);
  }

  ctx.restore();
}

function drawSantaSleigh(
  ctx: CanvasRenderingContext2D,
  santa: SantaFlight,
  nowSec: number,
  isDark: boolean,
) {
  ctx.save();
  ctx.translate(santa.x, santa.y + Math.sin(nowSec * 3.4 + santa.phase) * 7);
  ctx.scale(santa.dir, 1);

  // Reins line
  ctx.strokeStyle = isDark ? "rgba(255, 225, 130, 0.72)" : "rgba(180, 118, 42, 0.72)";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(8, 2);
  ctx.quadraticCurveTo(32, 9, 54, -2);
  ctx.stroke();

  // Sleigh runner
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(-26, 13);
  ctx.lineTo(12, 13);
  ctx.quadraticCurveTo(21, 13, 21, 5);
  ctx.stroke();

  // Sleigh body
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

  // Gift sack inside sleigh
  ctx.fillStyle = "#b45309";
  ctx.beginPath();
  ctx.ellipse(-14, -6, 8, 6.5, -0.2, 0, Math.PI * 2);
  ctx.fill();

  // Santa hat + head + white beard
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
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(-4.5, -20, 2, 0, Math.PI * 2);
  ctx.fill();

  // Reindeer (lead Rudolph!)
  const gallop = Math.sin(nowSec * 12) * 3.5;
  ctx.save();
  ctx.translate(58, -1);
  // Body
  ctx.fillStyle = "#8d5524";
  ctx.beginPath();
  ctx.ellipse(0, 0, 11, 5.2, -0.08, 0, Math.PI * 2);
  ctx.fill();
  // Legs
  ctx.strokeStyle = "#6f3f19";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-6, 4);
  ctx.lineTo(-10 - gallop, 11);
  ctx.moveTo(6, 4);
  ctx.lineTo(10 + gallop, 11);
  ctx.stroke();
  // Head & neck
  ctx.fillStyle = "#8d5524";
  ctx.beginPath();
  ctx.ellipse(12, -6, 5.2, 3.6, -0.2, 0, Math.PI * 2);
  ctx.fill();
  // Antlers
  ctx.strokeStyle = "#d6b588";
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(10, -9);
  ctx.lineTo(7, -17);
  ctx.moveTo(8.5, -13);
  ctx.lineTo(13, -15);
  ctx.stroke();
  // Rudolph's glowing red nose
  const noseGlow = ctx.createRadialGradient(17.5, -6, 0.5, 17.5, -6, 8);
  noseGlow.addColorStop(0, "rgba(255, 59, 48, 0.95)");
  noseGlow.addColorStop(1, "rgba(255, 59, 48, 0)");
  ctx.fillStyle = noseGlow;
  ctx.beginPath();
  ctx.arc(17.5, -6, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#ff3b30";
  ctx.beginPath();
  ctx.arc(17.5, -6, 2.1, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
  ctx.restore();
}

function drawDroppedGift(ctx: CanvasRenderingContext2D, gift: DroppedGift, nowSec: number) {
  const sway = Math.sin(nowSec * 3 + gift.phase) * 0.22;
  ctx.save();
  ctx.translate(gift.x, gift.y);
  ctx.rotate(sway);

  // Tiny white parachute
  ctx.strokeStyle = "rgba(180, 195, 215, 0.8)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-8, -14);
  ctx.lineTo(-3, -2);
  ctx.moveTo(8, -14);
  ctx.lineTo(3, -2);
  ctx.stroke();

  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.beginPath();
  ctx.arc(0, -14, 10, Math.PI, 0);
  ctx.closePath();
  ctx.fill();

  // Gift box
  const s = gift.size;
  ctx.fillStyle = gift.boxColor;
  ctx.beginPath();
  ctx.roundRect(-s / 2, -2, s, s, 2.5);
  ctx.fill();
  ctx.fillStyle = gift.ribbonColor;
  ctx.fillRect(-1.3, -2, 2.6, s);
  ctx.fillRect(-s / 2, -2 + s / 2 - 1.3, s, 2.6);

  ctx.restore();
}

export function ChristmasOverlay({ settings }: { settings: ChristmasDecorSettings }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Optional gentle Web Audio API music-box synthesizer (default OFF)
  useEffect(() => {
    if (!settings.enabled || !settings.music) return;
    if (typeof window === "undefined") return;

    const AudioCtx =
      window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    let audioCtx: AudioContext | null = null;
    let timerId: number | null = null;
    let stopped = false;
    let songIdx = 0;
    let noteIdx = 0;

    const ensureAudio = () => {
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === "suspended") {
        void audioCtx.resume().catch(() => {});
      }
    };

    const playNext = () => {
      if (stopped) return;
      if (document.hidden) {
        timerId = window.setTimeout(playNext, 500);
        return;
      }
      const song = HOLIDAY_MELODIES[songIdx % HOLIDAY_MELODIES.length];
      const [midi, beats] = song[noteIdx % song.length];
      noteIdx += 1;
      if (noteIdx >= song.length) {
        noteIdx = 0;
        songIdx = (songIdx + 1) % HOLIDAY_MELODIES.length;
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
        gain.gain.linearRampToValueAtTime(0.065, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.min(1.6, beats * 0.42 + 0.45));

        overtoneGain.gain.setValueAtTime(0.0001, now);
        overtoneGain.gain.linearRampToValueAtTime(0.018, now + 0.01);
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

      timerId = window.setTimeout(playNext, Math.max(180, Math.round(beats * 360)));
    };

    ensureAudio();
    const unlock = () => ensureAudio();
    window.addEventListener("pointerdown", unlock, { passive: true });
    timerId = window.setTimeout(playNext, 250);

    return () => {
      stopped = true;
      window.removeEventListener("pointerdown", unlock);
      if (timerId !== null) window.clearTimeout(timerId);
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
      }
    };
  }, [settings.enabled, settings.music]);

  // Main Canvas 2D SnowTale Scene Loop
  useEffect(() => {
    if (!settings.enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const flakes: Flake[] = [];
    let bulbs: GarlandBulb[] = [];
    const sparkles: Sparkle[] = [];
    const gifts: DroppedGift[] = [];
    let pileGrowth = 3;

    const mouse = { x: -999, y: -999, vx: 0, lastX: -999 };
    let lastTreeSparkleAt = 0;

    const santa: SantaFlight = {
      active: false,
      dir: 1,
      x: -140,
      y: 112,
      speed: 145,
      phase: 0,
      nextDropX: 0,
      dropsRemaining: 0,
    };
    let santaCooldown = 14;

    const launchSanta = () => {
      const dir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      santa.active = true;
      santa.dir = dir;
      santa.x = dir === 1 ? -120 : width + 120;
      santa.y = Math.max(92, Math.min(165, height * 0.16));
      santa.speed = 135 + Math.random() * 40;
      santa.phase = Math.random() * Math.PI * 2;
      santa.dropsRemaining = 3 + Math.floor(Math.random() * 2);
      santa.nextDropX = dir === 1 ? width * 0.2 : width * 0.8;
      santaCooldown = 42 + Math.random() * 22;
    };

    const spawnSparkleBurst = (x: number, y: number, count = 12) => {
      const colors = ["#fde047", "#ff5a67", "#34d399", "#60a5fa", "#ffffff"];
      for (let i = 0; i < count; i += 1) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
        const spd = 25 + Math.random() * 65;
        sparkles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 20,
          size: 1.8 + Math.random() * 2.6,
          life: 0,
          maxLife: 0.65 + Math.random() * 0.55,
          color: colors[i % colors.length],
        });
      }
    };

    const syncFlakeCount = () => {
      const cfg = settingsRef.current;
      const preset = SNOWFALL_DENSITY_OPTIONS.find((o) => o.id === cfg.density);
      const target = cfg.snowfall ? (reducedMotion ? 24 : (preset?.flakeCount ?? 105)) : 0;
      while (flakes.length < target) {
        flakes.push(createFlake(width, height, false));
      }
      if (flakes.length > target) {
        flakes.length = target;
      }
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bulbs = buildGarlandBulbs(width);
      syncFlakeCount();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (mouse.lastX !== -999) {
        mouse.vx = Math.max(-60, Math.min(60, (e.clientX - mouse.lastX) * 2.2));
      }
      mouse.lastX = e.clientX;
      mouse.x = e.clientX;
      mouse.y = e.clientY;

      // Gently jostle nearby hanging garland bulbs
      if (settingsRef.current.garland && e.clientY < 75) {
        for (const b of bulbs) {
          const dist = Math.hypot(e.clientX - b.x, e.clientY - (b.y + 8));
          if (dist < 42) {
            b.swayVel += Math.max(-0.45, Math.min(0.45, mouse.vx * 0.008));
          }
        }
      }

      // Friendly sparkle when hovering over the corner Christmas tree
      const now = performance.now();
      if (
        settingsRef.current.tree &&
        width >= 480 &&
        now - lastTreeSparkleAt > 550 &&
        Math.hypot(e.clientX - (width - 64), e.clientY - (height - 62)) < 48
      ) {
        lastTreeSparkleAt = now;
        spawnSparkleBurst(width - 64, height - 92, 10);
      }
    };

    const onSummonSanta = () => {
      if (settingsRef.current.enabled) {
        launchSanta();
      }
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener(CHRISTMAS_SUMMON_SANTA_EVENT, onSummonSanta);

    let rafId = 0;
    let lastTs = performance.now();

    const frame = (ts: number) => {
      rafId = window.requestAnimationFrame(frame);
      if (document.hidden) {
        lastTs = ts;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const nowSec = ts / 1000;
      const cfg = settingsRef.current;
      const isDark = document.documentElement.dataset.theme === "dark";

      syncFlakeCount();
      mouse.vx *= 0.9;

      ctx.clearRect(0, 0, width, height);

      // 1. Update & Draw Snowfall
      if (cfg.snowfall && flakes.length > 0) {
        const wind = Math.sin(nowSec * 0.35) * 16;
        for (let i = 0; i < flakes.length; i += 1) {
          const f = flakes[i];
          const sway = Math.sin(nowSec * 1.15 + f.phase) * (10 + f.layer * 7);
          f.x += (f.vx + wind + sway) * dt;
          f.y += f.vy * dt;
          f.angle += f.spin * dt;

          // Subtle cursor breeze push
          const dx = f.x - mouse.x;
          const dy = f.y - mouse.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 8500 && d2 > 4) {
            const push = (1 - Math.sqrt(d2) / 92) * 85 * dt;
            f.x += (dx > 0 ? 1 : -1) * push + mouse.vx * 0.04;
          }

          if (f.y > height - (cfg.snowPile ? 14 : 0)) {
            if (cfg.snowPile && pileGrowth < 18) {
              pileGrowth += 0.012;
            }
            flakes[i] = createFlake(width, height, true);
            continue;
          }
          if (f.x < -16) f.x = width + 16;
          if (f.x > width + 16) f.x = -16;

          ctx.save();
          ctx.globalAlpha = f.alpha;
          ctx.translate(f.x, f.y);
          if (f.crystal) {
            ctx.rotate(f.angle);
            drawCrystalFlake(ctx, f.radius, isDark);
          } else {
            ctx.beginPath();
            ctx.arc(0, 0, f.radius, 0, Math.PI * 2);
            ctx.fillStyle = "#ffffff";
            ctx.fill();
            if (!isDark) {
              ctx.strokeStyle = "rgba(130, 178, 230, 0.55)";
              ctx.lineWidth = 0.8;
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      }

      // 2. Update & Draw Santa Sleigh + Dropped Gifts
      if (cfg.santa && !reducedMotion) {
        if (!santa.active) {
          santaCooldown -= dt;
          if (santaCooldown <= 0) {
            launchSanta();
          }
        } else {
          santa.x += santa.dir * santa.speed * dt;
          // Golden stardust trail
          if (Math.random() < 0.45) {
            sparkles.push({
              x: santa.x - santa.dir * 26 + (Math.random() - 0.5) * 10,
              y: santa.y + Math.sin(nowSec * 3.4 + santa.phase) * 7 + (Math.random() - 0.5) * 8,
              vx: -santa.dir * (10 + Math.random() * 20),
              vy: 8 + Math.random() * 14,
              size: 1.5 + Math.random() * 2,
              life: 0,
              maxLife: 0.75 + Math.random() * 0.45,
              color: Math.random() < 0.5 ? "#fde047" : "#ffffff",
            });
          }

          // Drop mini gift parachutes along the way
          if (
            santa.dropsRemaining > 0 &&
            ((santa.dir === 1 && santa.x >= santa.nextDropX) ||
              (santa.dir === -1 && santa.x <= santa.nextDropX))
          ) {
            const pal = GIFT_PALETTE[Math.floor(Math.random() * GIFT_PALETTE.length)];
            gifts.push({
              x: santa.x,
              y: santa.y + 12,
              vy: 48 + Math.random() * 22,
              phase: Math.random() * Math.PI * 2,
              boxColor: pal.box,
              ribbonColor: pal.ribbon,
              size: 13 + Math.random() * 4,
            });
            santa.dropsRemaining -= 1;
            santa.nextDropX += santa.dir * (width * 0.22);
          }

          drawSantaSleigh(ctx, santa, nowSec, isDark);

          if ((santa.dir === 1 && santa.x > width + 180) || (santa.dir === -1 && santa.x < -180)) {
            santa.active = false;
          }
        }
      }

      // Draw parachuting gifts
      for (let i = gifts.length - 1; i >= 0; i -= 1) {
        const g = gifts[i];
        g.y += g.vy * dt;
        g.x += Math.sin(nowSec * 2.2 + g.phase) * 18 * dt;
        if (g.y >= height - (cfg.snowPile ? 20 : 12)) {
          spawnSparkleBurst(g.x, g.y, 10);
          gifts.splice(i, 1);
          continue;
        }
        drawDroppedGift(ctx, g, nowSec);
      }

      // 3. Bottom Snowdrift Pile & Cute Snowman
      if (cfg.snowPile) {
        drawSnowPileAndSnowman(ctx, width, height, pileGrowth, nowSec, mouse.x, mouse.y, isDark);
      }

      // 4. Corner Glowing Christmas Tree
      if (cfg.tree) {
        drawChristmasTree(ctx, width, height, cfg.snowPile ? pileGrowth : 0, nowSec, isDark);
      }

      // 5. Top Draping Pine Garland & Twinkling Bulbs (spring-pendulum physics)
      if (cfg.garland) {
        for (const b of bulbs) {
          const force = -16 * b.sway - 2.8 * b.swayVel;
          b.swayVel += force * dt;
          b.sway += b.swayVel * dt;
        }
        drawGarland(ctx, width, bulbs, nowSec, isDark);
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
      window.removeEventListener(CHRISTMAS_SUMMON_SANTA_EVENT, onSummonSanta);
    };
  }, [settings.enabled]);

  if (!settings.enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      className="christmas-decor-canvas"
      aria-hidden="true"
    />
  );
}
