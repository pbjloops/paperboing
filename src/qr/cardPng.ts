/**
 * Pure Canvas2D Trading-Card PNG Renderer & Exporter for PaperBoing.
 *
 * Zero `data:image/svg+xml` canvas taint risk, zero external URLs, zero imports
 * from `pictograms.ts` or `strings.ts`. Renders side-by-side Front + Back 55:85
 * trading cards (`1320 x 980` px) with crisp integer-pixel `#000000`-on-`#FFFFFF`
 * QR modules and >= 4-module quiet zone so exported PNGs re-scan reliably.
 */

import { THEME, type IconId, type QrMatrix, type StageData } from '../core/types';
import { drawCrayonSceneCanvas } from './crayonArt';
import type { QrLinkMode } from './urlCodec';

export interface CardPngOptions {
  stage: StageData;
  title: string;
  qrMatrix: QrMatrix;
  qrMode: QrLinkMode;
  thumbCanvas: HTMLCanvasElement;
  inkSaver?: boolean;
}

export interface QrPlateGeometry {
  plateX: number;
  plateY: number;
  plateSize: number;
  quietZone: number;
  modulePx: number;
  qrDrawSize: number;
  originX: number;
  originY: number;
}

export const CARD_PNG_WIDTH = 1320;
export const CARD_PNG_HEIGHT = 980;
export const CARD_WIDTH = 550;
export const CARD_HEIGHT = 850; // Exact 55:85 trading-card aspect ratio

const FRONT_CARD_X = 80;
const BACK_CARD_X = 690;
const CARD_Y = 65;
const CARD_RADIUS = 32;

const QR_PLATE_SIZE = 468;
const QR_PLATE_X = BACK_CARD_X + Math.floor((CARD_WIDTH - QR_PLATE_SIZE) / 2); // 731
const QR_PLATE_Y = CARD_Y + 141; // 206
const QR_QUIET_ZONE = 4;

const ICON_PASTEL_BG: Record<IconId, string> = {
  0: '#E2F7E9', // Green Frog
  1: '#FFE8E3', // Chili
  2: '#E3EEFF', // Portal
  3: '#FFF5CC', // Crown
  4: '#FFF7D6', // Star
  5: '#FFEEDB', // Spring
  6: '#DCF6FA', // Both Frogs
  7: '#FDE8E6', // Mushroom
  8: '#E5F2FF', // Switch
  9: '#FFEAE6', // Beetle
  10: '#FFF2DC', // Bridge
  11: '#E6EEF8', // Gate
  12: '#E8FAEC', // Flower
  13: '#FCEFD9', // Crate
  14: '#E4F4FF', // Cloud
  15: '#F1ECFF', // Rocket
};

const CARD_FONT_FAMILY =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

/**
 * Computes exact integer-pixel QR placement inside the Back Card pure-white plate.
 * Guarantees `>= 4`-module quiet zone and exact integer module pixel dimensions.
 */
export function computeQrPlateGeometry(matrixSize: number): QrPlateGeometry {
  const safeSize = Math.max(1, Math.floor(matrixSize));
  const totalModules = safeSize + QR_QUIET_ZONE * 2;
  const modulePx = Math.max(1, Math.floor(QR_PLATE_SIZE / totalModules));
  const qrDrawSize = totalModules * modulePx;
  const offset = Math.floor((QR_PLATE_SIZE - qrDrawSize) / 2);

  return {
    plateX: QR_PLATE_X,
    plateY: QR_PLATE_Y,
    plateSize: QR_PLATE_SIZE,
    quietZone: QR_QUIET_ZONE,
    modulePx,
    qrDrawSize,
    originX: QR_PLATE_X + offset,
    originY: QR_PLATE_Y + offset,
  };
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawOval(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.restore();
}

/**
 * Converts a color stage thumbnail canvas into crisp B&W coloring-book outlines
 * on pure `#FFFFFF` using a Sobel + RGB edge-outline filter (~85-95% pure white).
 * Guards `getImageData` / `putImageData` so headless mock canvases never crash.
 */
export function convertCanvasToCrayonLineArt(src: HTMLCanvasElement): HTMLCanvasElement {
  if (
    !src ||
    typeof document === 'undefined' ||
    !Number.isFinite(src.width) ||
    !Number.isFinite(src.height) ||
    src.width <= 0 ||
    src.height <= 0
  ) {
    return src;
  }

  const w = Math.floor(src.width);
  const h = Math.floor(src.height);
  const srcCtx = typeof src.getContext === 'function' ? src.getContext('2d') : null;
  if (!srcCtx || typeof srcCtx.getImageData !== 'function') {
    return src;
  }

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = typeof out.getContext === 'function' ? out.getContext('2d') : null;
  if (
    !outCtx ||
    typeof outCtx.createImageData !== 'function' ||
    typeof outCtx.putImageData !== 'function'
  ) {
    return src;
  }

  let srcImage: ImageData;
  try {
    srcImage = srcCtx.getImageData(0, 0, w, h);
  } catch {
    return src;
  }

  const srcData = srcImage.data;
  const lum = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
    const a = srcData[p + 3] ?? 255;
    if (a < 24) {
      lum[i] = 255;
    } else {
      const r = srcData[p] ?? 255;
      const g = srcData[p + 1] ?? 255;
      const b = srcData[p + 2] ?? 255;
      lum[i] = (77 * r + 150 * g + 29 * b) >> 8;
    }
  }

  const outImage = outCtx.createImageData(w, h);
  const outData = outImage.data;
  outData.fill(255); // Pure opaque #FFFFFF coloring paper

  const inkR = 30;
  const inkG = 41;
  const inkB = 59; // Crisp slate #1E293B

  for (let y = 1; y < h - 1; y++) {
    const rowPrev = (y - 1) * w;
    const rowCurr = y * w;
    const rowNext = (y + 1) * w;
    for (let x = 1; x < w - 1; x++) {
      // 3x3 Sobel gradient on luminance
      const tl = lum[rowPrev + x - 1]!;
      const tc = lum[rowPrev + x]!;
      const tr = lum[rowPrev + x + 1]!;
      const ml = lum[rowCurr + x - 1]!;
      const mr = lum[rowCurr + x + 1]!;
      const bl = lum[rowNext + x - 1]!;
      const bc = lum[rowNext + x]!;
      const br = lum[rowNext + x + 1]!;

      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const magL = Math.abs(gx) + Math.abs(gy);

      // Color-channel edge boost so isoluminant colored shapes still outline crisply
      const pL = (rowCurr + x - 1) * 4;
      const pR = (rowCurr + x + 1) * 4;
      const pT = (rowPrev + x) * 4;
      const pB = (rowNext + x) * 4;
      const dr = Math.abs(srcData[pR]! - srcData[pL]!) + Math.abs(srcData[pB]! - srcData[pT]!);
      const dg =
        Math.abs(srcData[pR + 1]! - srcData[pL + 1]!) +
        Math.abs(srcData[pB + 1]! - srcData[pT + 1]!);
      const db =
        Math.abs(srcData[pR + 2]! - srcData[pL + 2]!) +
        Math.abs(srcData[pB + 2]! - srcData[pT + 2]!);
      const magRgb = Math.max(dr, dg, db) * 2;

      const strength = Math.max(magL, magRgb);
      if (strength >= 78) {
        const outOff = (rowCurr + x) * 4;
        if (strength >= 112) {
          outData[outOff] = inkR;
          outData[outOff + 1] = inkG;
          outData[outOff + 2] = inkB;
        } else {
          const t = (strength - 78) / 34;
          outData[outOff] = Math.round(255 - (255 - inkR) * t);
          outData[outOff + 1] = Math.round(255 - (255 - inkG) * t);
          outData[outOff + 2] = Math.round(255 - (255 - inkB) * t);
        }
        outData[outOff + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outImage, 0, 0);
  return out;
}

function drawTinySnowflake(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  strokeColor: string,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3;
    const dx = Math.cos(a) * r;
    const dy = Math.sin(a) * r;
    ctx.beginPath();
    ctx.moveTo(-dx, -dy);
    ctx.lineTo(dx, dy);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
  ctx.fillStyle = strokeColor;
  ctx.fill();
  ctx.restore();
}

function drawCardShell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  inkSaver: boolean,
  isWinter: boolean,
): void {
  ctx.save();
  if (inkSaver) {
    // Pure #FFFFFF card stock with crisp #1E293B outline (zero heavy fill/shadow ink)
    roundedRectPath(ctx, x, y, CARD_WIDTH, CARD_HEIGHT, CARD_RADIUS);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#1E293B';
    ctx.stroke();

    roundedRectPath(ctx, x + 12, y + 12, CARD_WIDTH - 24, CARD_HEIGHT - 24, CARD_RADIUS - 8);
    ctx.lineWidth = isWinter ? 2.4 : 1.5;
    ctx.strokeStyle = isWinter ? '#1E293B' : '#CBD5E1';
    ctx.stroke();

    if (isWinter) {
      const inset = 28;
      for (const [cx, cy] of [
        [x + inset, y + inset],
        [x + CARD_WIDTH - inset, y + inset],
        [x + inset, y + CARD_HEIGHT - inset],
        [x + CARD_WIDTH - inset, y + CARD_HEIGHT - inset],
      ] as const) {
        drawTinySnowflake(ctx, cx, cy, 11, '#1E293B');
      }
    }
    ctx.restore();
    return;
  }

  // Soft warm tactile drop shadow (pure geometry, no shadowBlur dependency)
  roundedRectPath(ctx, x, y + 10, CARD_WIDTH, CARD_HEIGHT, CARD_RADIUS);
  ctx.fillStyle = 'rgba(72, 54, 34, 0.14)';
  ctx.fill();

  // Warm cream card stock (stays ink-light #FFFBF2 in Winter too!)
  roundedRectPath(ctx, x, y, CARD_WIDTH, CARD_HEIGHT, CARD_RADIUS);
  ctx.fillStyle = '#FFFBF2';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = isWinter ? '#7EB8E6' : '#DFCDB2';
  ctx.stroke();

  // Inner frame hairline (0.4mm frost-blue hairline in Winter)
  roundedRectPath(ctx, x + 12, y + 12, CARD_WIDTH - 24, CARD_HEIGHT - 24, CARD_RADIUS - 8);
  ctx.lineWidth = isWinter ? 3 : 2;
  ctx.strokeStyle = isWinter ? '#7EB8E6' : '#F2E5CF';
  ctx.stroke();

  if (isWinter) {
    const inset = 28;
    for (const [cx, cy] of [
      [x + inset, y + inset],
      [x + CARD_WIDTH - inset, y + inset],
      [x + inset, y + CARD_HEIGHT - inset],
      [x + CARD_WIDTH - inset, y + CARD_HEIGHT - inset],
    ] as const) {
      drawTinySnowflake(ctx, cx, cy, 11, '#7EB8E6');
    }
  }
  ctx.restore();
}

function drawEmblemIcon(
  ctx: CanvasRenderingContext2D,
  iconId: IconId,
  cx: number,
  cy: number,
  radius: number,
  inkSaver: boolean,
): void {
  const bg = inkSaver ? '#FFFFFF' : ICON_PASTEL_BG[iconId] ?? ICON_PASTEL_BG[0];
  const scale = radius / 22;
  const f = (color: string): string => (inkSaver ? '#FFFFFF' : color);
  const s = (color: string): string => (inkSaver ? '#1E293B' : color);

  ctx.save();
  // Emblem circle
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = Math.max(2, radius * 0.08);
  ctx.strokeStyle = inkSaver ? '#1E293B' : '#E2D3BC';
  ctx.stroke();

  // Normalized [-24..24] vector art coordinate space
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (iconId) {
    case 0: {
      // Green Frog
      for (const ex of [-8.5, 8.5]) {
        ctx.beginPath();
        ctx.arc(ex, -6.5, 5.8, 0, Math.PI * 2);
        ctx.fillStyle = f('#39C05E');
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = s('#1B4332');
        ctx.stroke();
      }
      drawOval(ctx, 0, 3.5, 13.8, 10.2);
      ctx.fillStyle = f('#39C05E');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#1B4332');
      ctx.stroke();

      if (!inkSaver) {
        drawOval(ctx, 0, 7.2, 9.2, 4.8);
        ctx.fillStyle = '#FFF6D6';
        ctx.fill();
      }

      for (const [ex, px] of [
        [-8.5, -7.8],
        [8.5, 7.8],
      ] as const) {
        ctx.beginPath();
        ctx.arc(ex, -6.5, 3.3, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, -6.3, 1.85, 0, Math.PI * 2);
        ctx.fillStyle = s('#1B4332');
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px - 0.8, -7.2, 0.85, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
      }

      if (!inkSaver) {
        for (const rx of [-9.2, 9.2]) {
          drawOval(ctx, rx, 4.2, 2.2, 1.3);
          ctx.fillStyle = 'rgba(249, 168, 155, 0.78)';
          ctx.fill();
        }
      }

      ctx.beginPath();
      ctx.moveTo(-6, 4.5);
      ctx.quadraticCurveTo(0, 9.6, 6, 4.5);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#1B4332');
      ctx.stroke();
      break;
    }

    case 1: {
      // Chili
      ctx.beginPath();
      ctx.moveTo(7, -10.5);
      ctx.bezierCurveTo(11, -7, 10, 2.5, 3.5, 9);
      ctx.bezierCurveTo(-2.5, 14.5, -10, 15.5, -13, 13.8);
      ctx.bezierCurveTo(-14.2, 13.1, -13.6, 11.5, -12, 10.8);
      ctx.bezierCurveTo(-7.5, 8.5, -4, 5.2, -1.5, 0.5);
      ctx.bezierCurveTo(1, -4, 2, -8.5, 4, -10.5);
      ctx.closePath();
      ctx.fillStyle = f('#EE4236');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#8A1C16');
      ctx.stroke();

      if (!inkSaver) {
        ctx.beginPath();
        ctx.moveTo(4.2, -5);
        ctx.quadraticCurveTo(2.4, 2, -3.2, 7.2);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#FF9B90';
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(2.5, -10.2);
      ctx.quadraticCurveTo(6.5, -13.5, 9.5, -9.8);
      ctx.lineTo(6.2, -7.2);
      ctx.closePath();
      ctx.fillStyle = f('#39C05E');
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = s('#1B5E2E');
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(6.8, -12);
      ctx.quadraticCurveTo(9, -15, 12.2, -14.2);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#1B5E2E');
      ctx.stroke();
      break;
    }

    case 2: {
      // Portal
      drawOval(ctx, 0, 0, 11.5, 15.5);
      ctx.fillStyle = f('#3B82F6');
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = s('#1E40AF');
      ctx.stroke();

      drawOval(ctx, 0, 0, 7.8, 11.4);
      ctx.fillStyle = f('#45C8F5');
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }

      drawOval(ctx, 0, 0, 4.2, 6.8);
      ctx.fillStyle = f('#EAF7FF');
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }

      // Tiny sparkles
      ctx.fillStyle = s('#FFD23F');
      ctx.beginPath();
      ctx.arc(10.5, -10.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-11, 10, 1.8, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 3: {
      // Crown
      ctx.beginPath();
      ctx.moveTo(-13, 10.5);
      ctx.lineTo(-15, -5.5);
      ctx.lineTo(-6.5, 1);
      ctx.lineTo(0, -10.5);
      ctx.lineTo(6.5, 1);
      ctx.lineTo(15, -5.5);
      ctx.lineTo(13, 10.5);
      ctx.closePath();
      ctx.fillStyle = f('#FFC933');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#8A540A');
      ctx.stroke();

      for (const [ox, oy, or] of [
        [-15, -6.5, 2.4],
        [0, -11.5, 2.8],
        [15, -6.5, 2.4],
      ] as const) {
        ctx.beginPath();
        ctx.arc(ox, oy, or, 0, Math.PI * 2);
        ctx.fillStyle = f('#FFD966');
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = s('#8A540A');
        ctx.stroke();
      }

      // Center diamond + side gems
      ctx.beginPath();
      ctx.moveTo(0, 0.5);
      ctx.lineTo(3.4, 4.3);
      ctx.lineTo(0, 8.1);
      ctx.lineTo(-3.4, 4.3);
      ctx.closePath();
      ctx.fillStyle = f('#EA483A');
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(-7.8, 5.4, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = f('#45C8F5');
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(7.8, 5.4, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = f('#39C05E');
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }
      break;
    }

    case 4: {
      // Star
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? 15.2 : 6.8;
        const px = Math.cos(angle) * r;
        const py = Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = f('#FFD23F');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#9C6009');
      ctx.stroke();

      ctx.fillStyle = s('#6E4208');
      ctx.beginPath();
      ctx.arc(-3.2, -0.5, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(3.2, -0.5, 1.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(-2.5, 3);
      ctx.quadraticCurveTo(0, 5.4, 2.5, 3);
      ctx.lineWidth = 1.9;
      ctx.strokeStyle = s('#6E4208');
      ctx.stroke();
      break;
    }

    case 5: {
      // Spring
      ctx.beginPath();
      ctx.moveTo(-7.5, -5.5);
      ctx.lineTo(7.5, -1);
      ctx.lineTo(-7.5, 4);
      ctx.lineTo(7.5, 8.5);
      ctx.lineTo(-7.5, 12);
      ctx.lineWidth = 5.4;
      ctx.strokeStyle = s('#94620B');
      ctx.stroke();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = f('#F7C62E');
      ctx.stroke();

      roundedRectPath(ctx, -13.5, -14, 27, 8.5, 4.2);
      ctx.fillStyle = f('#EE4D3A');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#8A2218');
      ctx.stroke();

      roundedRectPath(ctx, -11.5, 10.5, 23, 5.4, 2.7);
      ctx.fillStyle = f('#3A4352');
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = s('#24303F');
      ctx.stroke();
      break;
    }

    case 6: {
      // Both Frogs (Green + Teal co-op)
      const pairs: ReadonlyArray<{ x: number; body: string; ink: string }> = [
        { x: -7.5, body: '#39C05E', ink: '#1B4332' },
        { x: 7.5, body: '#29B6C9', ink: '#144A54' },
      ];
      for (const frog of pairs) {
        for (const eo of [-4.6, 4.6]) {
          ctx.beginPath();
          ctx.arc(frog.x + eo, -3.5, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = f(frog.body);
          ctx.fill();
          ctx.lineWidth = 1.9;
          ctx.strokeStyle = s(frog.ink);
          ctx.stroke();
        }
        drawOval(ctx, frog.x, 3.8, 8.6, 6.8);
        ctx.fillStyle = f(frog.body);
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = s(frog.ink);
        ctx.stroke();

        for (const eo of [-4.6, 4.6]) {
          ctx.beginPath();
          ctx.arc(frog.x + eo, -3.5, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(frog.x + eo, -3.4, 1, 0, Math.PI * 2);
          ctx.fillStyle = s(frog.ink);
          ctx.fill();
        }
      }
      // Spark between them
      ctx.beginPath();
      ctx.moveTo(0, -14.5);
      ctx.lineTo(1.8, -11);
      ctx.lineTo(5.3, -9.2);
      ctx.lineTo(1.8, -7.4);
      ctx.lineTo(0, -3.9);
      ctx.lineTo(-1.8, -7.4);
      ctx.lineTo(-5.3, -9.2);
      ctx.lineTo(-1.8, -11);
      ctx.closePath();
      ctx.fillStyle = f('#FFD23F');
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }
      break;
    }

    case 7: {
      // Mushroom
      roundedRectPath(ctx, -6, 1, 12, 13, 5);
      ctx.fillStyle = f('#FFF3D6');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#7D4E32');
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 2, 14.5, Math.PI, 0);
      ctx.quadraticCurveTo(14.5, 6, 0, 5.5);
      ctx.quadraticCurveTo(-14.5, 6, -14.5, 2);
      ctx.closePath();
      ctx.fillStyle = f('#E94B3C');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#8A2218');
      ctx.stroke();

      for (const [dx, dy, dr] of [
        [-6.5, -3.5, 2.7],
        [0.5, -7.5, 3.1],
        [7.5, -2.5, 2.4],
      ] as const) {
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fillStyle = inkSaver ? '#FFFFFF' : '#FFF9EC';
        ctx.fill();
        if (inkSaver) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#1E293B';
          ctx.stroke();
        }
      }
      break;
    }

    case 8: {
      // Switch (Toggle dome + slate base + emerald spark rays)
      for (const [x1, y1, x2, y2] of [
        [-7.2, -9.8, -9.8, -12.4],
        [0, -11.2, 0, -14.8],
        [7.2, -9.8, 9.8, -12.4],
      ] as const) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = s('#30C567');
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(0, 2.5, 10.2, Math.PI, 0);
      ctx.closePath();
      ctx.fillStyle = f('#EE4D3A');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#8A2218');
      ctx.stroke();

      if (!inkSaver) {
        ctx.beginPath();
        ctx.arc(0, 2.5, 6.8, Math.PI * 1.18, Math.PI * 1.52);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#FF9B8E';
        ctx.stroke();
      }

      roundedRectPath(ctx, -14.5, 2, 29, 9.5, 4.2);
      ctx.fillStyle = f('#4C5D73');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#2D3548');
      ctx.stroke();

      for (const rx of [-9.8, 9.8]) {
        ctx.beginPath();
        ctx.arc(rx, 6.75, 1.6, 0, Math.PI * 2);
        ctx.fillStyle = inkSaver ? '#1E293B' : '#CBD5E1';
        ctx.fill();
      }
      break;
    }

    case 9: {
      // Beetle (Cute domed ladybug critter)
      // Antennae
      ctx.beginPath();
      ctx.moveTo(7.8, -1);
      ctx.quadraticCurveTo(10.5, -8.2, 13.4, -10.4);
      ctx.moveTo(5.4, -1.8);
      ctx.quadraticCurveTo(6.8, -9.2, 8.6, -12.2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = s('#2D3548');
      ctx.stroke();

      for (const [ax, ay] of [
        [13.4, -10.4],
        [8.6, -12.2],
      ] as const) {
        ctx.beginPath();
        ctx.arc(ax, ay, 1.7, 0, Math.PI * 2);
        ctx.fillStyle = s('#2D3548');
        ctx.fill();
      }

      // 6 little legs
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = s('#2D3548');
      for (const lx of [-9.5, -5.5, -1.5, 2.5, 6.5, 10]) {
        ctx.beginPath();
        ctx.moveTo(lx, 8);
        ctx.lineTo(lx + (lx < 0 ? -0.8 : 0.8), 11.8);
        ctx.stroke();
      }

      // Red domed shell
      ctx.beginPath();
      ctx.arc(-1.8, 7.6, 12.2, Math.PI, 0);
      ctx.closePath();
      ctx.fillStyle = f('#EE4D3A');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#8A2218');
      ctx.stroke();

      // 3 polka dots
      for (const [dx, dy, dr] of [
        [-8, 2.6, 2.1],
        [-2.2, -1.2, 2.3],
        [3.2, 2.6, 1.9],
      ] as const) {
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fillStyle = inkSaver ? '#FFFFFF' : '#2D3548';
        ctx.fill();
        if (inkSaver) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#1E293B';
          ctx.stroke();
        }
      }

      // Head + big glossy eye + tiny smile
      ctx.beginPath();
      ctx.arc(9.2, 4.4, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = f('#3B475C');
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = s('#2D3548');
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(10.5, 3, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.3;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(11.1, 3.1, 1.2, 0, Math.PI * 2);
      ctx.fillStyle = s('#1E293B');
      ctx.fill();
      ctx.beginPath();
      ctx.arc(10.6, 2.4, 0.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(8.5, 6.8);
      ctx.quadraticCurveTo(10.5, 8.2, 12.2, 6.6);
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = inkSaver ? '#1E293B' : '#FFFBF2';
      ctx.stroke();
      break;
    }

    case 10: {
      // Bridge (Oak-gold plank deck + support posts + steel-emerald hinge hub)
      for (const px of [-11.5, 7]) {
        roundedRectPath(ctx, px, 2, 4.5, 10.5, 2);
        ctx.fillStyle = f('#B87638');
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = s('#6E3F19');
        ctx.stroke();
      }

      roundedRectPath(ctx, -15.5, -6.5, 31, 10.5, 4.2);
      ctx.fillStyle = f('#E8A652');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#6E3F19');
      ctx.stroke();

      ctx.lineWidth = 2.1;
      ctx.strokeStyle = s('#6E3F19');
      for (const sx of [-4.5, 5.2]) {
        ctx.beginPath();
        ctx.moveTo(sx, -6);
        ctx.lineTo(sx, 3.5);
        ctx.stroke();
      }

      if (!inkSaver) {
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#F8D9A8';
        ctx.beginPath();
        ctx.moveTo(-2, -3.5);
        ctx.lineTo(2.8, -3.5);
        ctx.moveTo(7.6, -3.5);
        ctx.lineTo(12.2, -3.5);
        ctx.stroke();
      }

      // Left pivot hinge hub with emerald gem
      ctx.beginPath();
      ctx.arc(-11.2, -1.2, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = f('#4A6B8A');
      ctx.fill();
      ctx.lineWidth = 2.1;
      ctx.strokeStyle = s('#243447');
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-11.2, -1.2, 2, 0, Math.PI * 2);
      ctx.fillStyle = f('#30C567');
      ctx.fill();
      if (inkSaver) {
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = '#1E293B';
        ctx.stroke();
      }
      break;
    }

    case 11: {
      // Gate (Steel-blue barred vault door + coral lock diamond)
      roundedRectPath(ctx, -13.5, -13.5, 27, 27, 5.5);
      ctx.fillStyle = f('#4A6B8A');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#243447');
      ctx.stroke();

      roundedRectPath(ctx, -9.2, -9.2, 18.4, 18.4, 3);
      ctx.fillStyle = inkSaver ? '#FFFFFF' : '#DCE7F3';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = s('#243447');
      ctx.stroke();

      for (const bx of [-4.6, 0, 4.6]) {
        ctx.beginPath();
        ctx.moveTo(bx, -9);
        ctx.lineTo(bx, 9);
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = s('#243447');
        ctx.stroke();
        if (!inkSaver) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#F2F7FC';
          ctx.stroke();
        }
      }

      roundedRectPath(ctx, -11.5, -2.5, 23, 5, 2);
      ctx.fillStyle = f('#5B7FA1');
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = s('#243447');
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, -4.4);
      ctx.lineTo(4.2, 0);
      ctx.lineTo(0, 4.4);
      ctx.lineTo(-4.2, 0);
      ctx.closePath();
      ctx.fillStyle = f('#EE4D3A');
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = s('#8A2218');
      ctx.stroke();
      break;
    }

    case 12: {
      // Flower (Meadow daisy matching ACTOR.FLOWER)
      ctx.beginPath();
      ctx.moveTo(0, 1.5);
      ctx.lineTo(0, 14.5);
      ctx.lineWidth = 3;
      ctx.strokeStyle = s('#2D9E4B');
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, 10.5);
      ctx.quadraticCurveTo(-7, 9.5, -8.2, 5.2);
      ctx.quadraticCurveTo(-3.5, 5, 0, 10.5);
      ctx.closePath();
      ctx.fillStyle = f('#39C05E');
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = s('#1E6B34');
      ctx.stroke();

      for (let i = 0; i < 5; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / 5;
        const px = Math.cos(angle) * 7.2;
        const py = -3.8 + Math.sin(angle) * 7.2;
        ctx.beginPath();
        ctx.arc(px, py, 4.6, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.lineWidth = 2.1;
        ctx.strokeStyle = s('#4A6857');
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(0, -3.8, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = f('#FFC933');
      ctx.fill();
      ctx.lineWidth = 2.1;
      ctx.strokeStyle = s('#9C6009');
      ctx.stroke();

      if (!inkSaver) {
        ctx.beginPath();
        ctx.arc(-1.5, -5.2, 1.3, 0, Math.PI * 2);
        ctx.fillStyle = '#FFF7C2';
        ctx.fill();
      }
      break;
    }

    case 13: {
      // Crate (Chunky wooden toy crate with cross-brace & corner nails)
      roundedRectPath(ctx, -13.5, -13.5, 27, 27, 4.5);
      ctx.fillStyle = f('#D9924C');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#7A481D');
      ctx.stroke();

      roundedRectPath(ctx, -9.2, -9.2, 18.4, 18.4, 2);
      ctx.fillStyle = f('#F0BE78');
      ctx.fill();
      ctx.lineWidth = 1.9;
      ctx.strokeStyle = s('#7A481D');
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-8.2, 8.2);
      ctx.lineTo(8.2, -8.2);
      ctx.lineWidth = 5.4;
      ctx.strokeStyle = s('#7A481D');
      ctx.stroke();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = f('#D9924C');
      ctx.stroke();

      for (const [nx, ny] of [
        [-11.2, -11.2],
        [11.2, -11.2],
        [-11.2, 11.2],
        [11.2, 11.2],
      ] as const) {
        ctx.beginPath();
        ctx.arc(nx, ny, 1.25, 0, Math.PI * 2);
        ctx.fillStyle = s('#7A481D');
        ctx.fill();
      }
      break;
    }

    case 14: {
      // Cloud (Fluffy smiling toy cloud)
      ctx.beginPath();
      ctx.moveTo(-10.5, 8.5);
      ctx.bezierCurveTo(-16.5, 8.5, -16.8, 1.5, -12, -0.5);
      ctx.bezierCurveTo(-12.5, -7, -6.5, -10.5, -2, -9.5);
      ctx.bezierCurveTo(3.5, -11, 10.5, -8, 10.5, -1.5);
      ctx.bezierCurveTo(16.5, -0.5, 16.5, 8.5, 10.5, 8.5);
      ctx.closePath();
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#4D7EAD');
      ctx.stroke();

      if (!inkSaver) {
        ctx.beginPath();
        ctx.moveTo(-9, 6);
        ctx.lineTo(9, 6);
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = '#CFE8FF';
        ctx.stroke();
      }

      for (const ex of [-4, 4]) {
        ctx.beginPath();
        ctx.arc(ex, 0.2, 1.65, 0, Math.PI * 2);
        ctx.fillStyle = s('#2D3548');
        ctx.fill();
      }

      ctx.beginPath();
      ctx.moveTo(-2.4, 3.4);
      ctx.quadraticCurveTo(0, 5.6, 2.4, 3.4);
      ctx.lineWidth = 1.9;
      ctx.strokeStyle = s('#2D3548');
      ctx.stroke();
      break;
    }

    case 15:
    default: {
      // Rocket (Playful cream & coral toy rocket with porthole & flame)
      // Flame
      ctx.beginPath();
      ctx.moveTo(-3.8, 8.5);
      ctx.quadraticCurveTo(-4.5, 13.5, 0, 16.2);
      ctx.quadraticCurveTo(4.5, 13.5, 3.8, 8.5);
      ctx.closePath();
      ctx.fillStyle = f('#FF8C32');
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = s('#B83B14');
      ctx.stroke();

      if (!inkSaver) {
        ctx.beginPath();
        ctx.moveTo(-1.8, 8.8);
        ctx.quadraticCurveTo(-2, 11.8, 0, 13.5);
        ctx.quadraticCurveTo(2, 11.8, 1.8, 8.8);
        ctx.closePath();
        ctx.fillStyle = '#FFD23F';
        ctx.fill();
      }

      // Left & right fins
      for (const dir of [-1, 1] as const) {
        ctx.beginPath();
        ctx.moveTo(dir * 5.8, 1);
        ctx.lineTo(dir * 12.2, 8.5);
        ctx.lineTo(dir * 11, 11.2);
        ctx.lineTo(dir * 5.4, 8);
        ctx.closePath();
        ctx.fillStyle = f('#EE4D3A');
        ctx.fill();
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = s('#8A2218');
        ctx.stroke();
      }

      // Fuselage
      ctx.beginPath();
      ctx.moveTo(0, -15.5);
      ctx.bezierCurveTo(6.8, -10.5, 7.6, -1, 6, 8.5);
      ctx.lineTo(-6, 8.5);
      ctx.bezierCurveTo(-7.6, -1, -6.8, -10.5, 0, -15.5);
      ctx.closePath();
      ctx.fillStyle = f('#FFFBF2');
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = s('#2D3548');
      ctx.stroke();

      // Coral nose cone
      ctx.beginPath();
      ctx.moveTo(0, -15.5);
      ctx.bezierCurveTo(3.4, -12.6, 5.2, -9.4, 5.7, -6.8);
      ctx.quadraticCurveTo(0, -5.5, -5.7, -6.8);
      ctx.bezierCurveTo(-5.2, -9.4, -3.4, -12.6, 0, -15.5);
      ctx.closePath();
      ctx.fillStyle = f('#EE4D3A');
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = s('#8A2218');
      ctx.stroke();

      // Porthole window
      ctx.beginPath();
      ctx.arc(0, 0.2, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = f('#45C8F5');
      ctx.fill();
      ctx.lineWidth = 2.1;
      ctx.strokeStyle = s('#2D3548');
      ctx.stroke();

      if (!inkSaver) {
        ctx.beginPath();
        ctx.arc(-1.2, -1, 1.1, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
      }
      break;
    }
  }

  ctx.restore();
}

function drawFrontCard(ctx: CanvasRenderingContext2D, opts: CardPngOptions): void {
  const inkSaver = Boolean(opts.inkSaver);
  const isWinter = opts.stage.themeId === THEME.WINTER;
  drawCardShell(ctx, FRONT_CARD_X, CARD_Y, inkSaver, isWinter);

  // Stage artwork frame
  const artX = FRONT_CARD_X + 28;
  const artY = CARD_Y + 28;
  const artW = CARD_WIDTH - 56; // 494
  const artH = 510;

  ctx.save();
  roundedRectPath(ctx, artX, artY, artW, artH, 22);
  ctx.fillStyle = inkSaver ? '#FFFFFF' : '#F4ECDD';
  ctx.fill();
  ctx.clip();

  if (inkSaver) {
    drawCrayonSceneCanvas(ctx, artX, artY, artW, artH, opts.stage);
  } else if (opts.thumbCanvas && opts.thumbCanvas.width > 0 && opts.thumbCanvas.height > 0) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(opts.thumbCanvas, artX, artY, artW, artH);
  }
  ctx.restore();

  // Crisp inner rim around artwork
  ctx.save();
  roundedRectPath(ctx, artX, artY, artW, artH, 22);
  ctx.lineWidth = 4;
  ctx.strokeStyle = inkSaver ? '#1E293B' : '#DFCEB4';
  ctx.stroke();

  // Optional 2P pill badge in top-right of stage art
  if (opts.stage.twoPlayer) {
    const pillW = 74;
    const pillH = 38;
    const pillX = artX + artW - pillW - 14;
    const pillY = artY + 14;
    roundedRectPath(ctx, pillX, pillY, pillW, pillH, 19);
    ctx.fillStyle = inkSaver ? '#FFFFFF' : '#6B5CE7';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#FFFBF2';
    ctx.stroke();

    ctx.fillStyle = inkSaver ? '#1E293B' : '#FFFFFF';
    ctx.font = `800 20px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('2P', pillX + pillW / 2, pillY + pillH / 2 + 1);
  }

  // Icon medallion straddling lower edge of artwork
  const centerX = FRONT_CARD_X + CARD_WIDTH / 2;
  const emblemY = artY + artH + 14;
  ctx.beginPath();
  ctx.arc(centerX, emblemY, 47, 0, Math.PI * 2);
  ctx.fillStyle = inkSaver ? '#FFFFFF' : '#FFFBF2';
  ctx.fill();
  drawEmblemIcon(ctx, opts.stage.iconId, centerX, emblemY, 41, inkSaver);

  if (inkSaver) {
    // Blank/colorable crayon title ribbon with crisp outline border & comfortable handwriting line (~7.5mm)
    const ribbonW = CARD_WIDTH - 84;
    const ribbonH = 74;
    const ribbonX = centerX - ribbonW / 2;
    const ribbonY = emblemY + 54;
    roundedRectPath(ctx, ribbonX, ribbonY, ribbonW, ribbonH, 18);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1E293B';
    ctx.stroke();

    const lineY = ribbonY + ribbonH - 18;
    ctx.fillStyle = '#64748B';
    for (let dx = ribbonX + 26; dx <= ribbonX + ribbonW - 26; dx += 12) {
      ctx.beginPath();
      ctx.arc(dx, lineY, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Colorable outline trio dots
    const dotsY = emblemY + 150;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(centerX + (i - 1) * 28, dotsY, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#1E293B';
      ctx.stroke();
    }
  } else {
    // Bold title
    const titleText = opts.title.trim() || 'PaperBoing';
    ctx.fillStyle = '#24303F';
    ctx.font = `800 34px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(titleText, centerX, emblemY + 86, CARD_WIDTH - 64);

    // Decorative tactile accent trio dots
    const dotsY = emblemY + 136;
    const dotColors = ['#39C05E', '#F7C62E', '#2E7CF6'];
    for (let i = 0; i < dotColors.length; i++) {
      ctx.beginPath();
      ctx.arc(centerX + (i - 1) * 26, dotsY, 6, 0, Math.PI * 2);
      ctx.fillStyle = dotColors[i]!;
      ctx.fill();
    }
  }

  // Minimal PaperBoing footer mark
  ctx.fillStyle = inkSaver ? '#1E293B' : '#8C7A64';
  ctx.font = `700 20px ${CARD_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PaperBoing', centerX, CARD_Y + CARD_HEIGHT - 40);
  ctx.restore();
}

function drawBackModeBadge(
  ctx: CanvasRenderingContext2D,
  centerX: number,
  centerY: number,
  qrMode: QrLinkMode,
  inkSaver: boolean,
): void {
  const pillW = 280;
  const pillH = 64;
  const x = centerX - pillW / 2;
  const y = centerY - pillH / 2;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  roundedRectPath(ctx, x, y, pillW, pillH, pillH / 2);
  if (qrMode === 'offline') {
    ctx.fillStyle = inkSaver ? '#FFFFFF' : '#EAF7EE';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#B8E3C6';
    ctx.stroke();

    // Left icon: Crisp vector paper airplane (Offline)
    const ax = centerX - 58;
    const ay = centerY;
    ctx.beginPath();
    ctx.moveTo(ax - 20, ay + 2);
    ctx.lineTo(ax + 18, ay - 13);
    ctx.lineTo(ax + 6, ay + 15);
    ctx.lineTo(ax - 3, ay + 5);
    ctx.closePath();
    ctx.fillStyle = inkSaver ? '#FFFFFF' : '#33B462';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#1B4332';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(ax - 3, ay + 5);
    ctx.lineTo(ax + 16, ay - 11);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#1B4332';
    ctx.stroke();

    // Center connector dots
    ctx.fillStyle = inkSaver ? '#1E293B' : '#6FB98A';
    for (const dx of [-14, 0, 14]) {
      ctx.beginPath();
      ctx.arc(centerX + dx, centerY, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Right icon: Mini card-scan reticle
    const rx = centerX + 58;
    const ry = centerY;
    ctx.lineWidth = 3;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#24303F';
    const b = 12;
    const c = 5;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(rx + sx * b, ry + sy * (b - c));
      ctx.lineTo(rx + sx * b, ry + sy * b);
      ctx.lineTo(rx + sx * (b - c), ry + sy * b);
      ctx.stroke();
    }
    ctx.fillStyle = inkSaver ? '#1E293B' : '#24303F';
    ctx.fillRect(rx - 5, ry - 5, 4, 4);
    ctx.fillRect(rx + 1, ry - 5, 4, 4);
    ctx.fillRect(rx - 5, ry + 1, 4, 4);
    ctx.fillRect(rx + 1, ry + 1, 4, 4);
  } else {
    ctx.fillStyle = inkSaver ? '#FFFFFF' : '#E6F2FF';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#B5D5F8';
    ctx.stroke();

    // Left icon: Crisp vector chain link (Camera Link)
    const lx = centerX - 58;
    const ly = centerY;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(-Math.PI / 4);
    ctx.lineWidth = 4;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#2B7DE9';
    roundedRectPath(ctx, -18, -6.5, 19, 13, 6.5);
    ctx.stroke();
    roundedRectPath(ctx, -1, -6.5, 19, 13, 6.5);
    ctx.stroke();
    ctx.restore();

    // Center chain dots
    ctx.fillStyle = inkSaver ? '#1E293B' : '#6FA7E8';
    for (const dx of [-14, 0, 14]) {
      ctx.beginPath();
      ctx.arc(centerX + dx, centerY, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Right icon: Mini phone camera badge
    const cx = centerX + 58;
    const cy = centerY;
    roundedRectPath(ctx, cx - 16, cy - 11, 32, 22, 6);
    ctx.fillStyle = inkSaver ? '#FFFFFF' : '#2B7DE9';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = inkSaver ? '#1E293B' : '#1B4988';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 6.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    if (inkSaver) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#1E293B';
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = inkSaver ? '#1E293B' : '#1B4988';
    ctx.fill();
  }

  ctx.restore();
}

function drawBackCard(ctx: CanvasRenderingContext2D, opts: CardPngOptions): void {
  const inkSaver = Boolean(opts.inkSaver);
  const isWinter = opts.stage.themeId === THEME.WINTER;
  drawCardShell(ctx, BACK_CARD_X, CARD_Y, inkSaver, isWinter);

  const centerX = BACK_CARD_X + CARD_WIDTH / 2;
  const bg = inkSaver ? '#FFFFFF' : ICON_PASTEL_BG[opts.stage.iconId] ?? ICON_PASTEL_BG[0];

  // Top iconId pill header
  ctx.save();
  const pillW = 168;
  const pillH = 68;
  const pillX = centerX - pillW / 2;
  const pillY = CARD_Y + 38;
  roundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = inkSaver ? '#1E293B' : '#E2D3BC';
  ctx.stroke();
  drawEmblemIcon(ctx, opts.stage.iconId, centerX, pillY + pillH / 2, 26, inkSaver);
  ctx.restore();

  // Crisp pure #FFFFFF QR plate + >=4-module quiet zone + integer #000000 modules
  const geom = computeQrPlateGeometry(opts.qrMatrix.size);

  // Subtle decorative outer rim strictly OUTSIDE the pure-white QR plate
  ctx.save();
  roundedRectPath(
    ctx,
    geom.plateX - 6,
    geom.plateY - 6,
    geom.plateSize + 12,
    geom.plateSize + 12,
    14,
  );
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = inkSaver ? 2.5 : 3;
  ctx.strokeStyle = inkSaver ? '#1E293B' : '#E2D3BC';
  ctx.stroke();

  // Exact integer pixel QR drawing (zero AA smoothing!)
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(geom.plateX, geom.plateY, geom.plateSize, geom.plateSize);

  ctx.fillStyle = '#000000';
  const size = opts.qrMatrix.size;
  const modules = opts.qrMatrix.modules;
  const modPx = geom.modulePx;
  const qz = geom.quietZone;

  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    const py = geom.originY + (qz + y) * modPx;
    let x = 0;
    while (x < size) {
      if (modules[rowOff + x] === 1) {
        const startX = x;
        while (x < size && modules[rowOff + x] === 1) {
          x++;
        }
        ctx.fillRect(geom.originX + (qz + startX) * modPx, py, (x - startX) * modPx, modPx);
      } else {
        x++;
      }
    }
  }
  ctx.restore();

  // Vector mode badge (Offline airplane / Camera Link chain dots)
  drawBackModeBadge(ctx, centerX, geom.plateY + geom.plateSize + 82, opts.qrMode, inkSaver);

  // Human-readable short studio URL beneath the static QR plate
  ctx.save();
  ctx.fillStyle = inkSaver ? '#1E293B' : '#8C7A64';
  ctx.font = `700 19px ${CARD_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PaperBoing · pbjloops.org/b', centerX, CARD_Y + CARD_HEIGHT - 40);
  ctx.restore();
}

/**
 * Renders side-by-side Front + Back PaperBoing trading cards onto a fresh
 * `1320 x 980` HTMLCanvasElement using pure Canvas2D drawing.
 */
export function renderTradingCardPngCanvas(opts: CardPngOptions): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_PNG_WIDTH;
  canvas.height = CARD_PNG_HEIGHT;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return canvas;
  }

  const inkSaver = Boolean(opts.inkSaver);

  // Sheet backdrop: pure #FFFFFF in inkSaver mode, pale-oak desk in color mode
  ctx.fillStyle = inkSaver ? '#FFFFFF' : '#F3E7D4';
  ctx.fillRect(0, 0, CARD_PNG_WIDTH, CARD_PNG_HEIGHT);

  ctx.save();
  roundedRectPath(ctx, 20, 20, CARD_PNG_WIDTH - 40, CARD_PNG_HEIGHT - 40, 36);
  ctx.lineWidth = inkSaver ? 2 : 4;
  ctx.strokeStyle = inkSaver ? '#CBD5E1' : '#E4D3BA';
  ctx.stroke();
  ctx.restore();

  drawFrontCard(ctx, opts);
  drawBackCard(ctx, opts);

  return canvas;
}

/**
 * Triggers a browser PNG download for the rendered trading card canvas via
 * `canvas.toBlob` (with `toDataURL` fallback), revoking the ObjectURL after 2000ms.
 * Never throws.
 */
export function downloadTradingCardPng(canvas: HTMLCanvasElement, filename: string): boolean {
  try {
    if (!canvas || typeof document === 'undefined') {
      return false;
    }

    const safeName = filename.trim() || 'paperboing-card.png';

    const triggerAnchor = (href: string): void => {
      const a = document.createElement('a');
      a.href = href;
      a.download = safeName;
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    };

    if (
      typeof canvas.toBlob === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      canvas.toBlob((blob) => {
        try {
          if (!blob) {
            if (typeof canvas.toDataURL === 'function') {
              triggerAnchor(canvas.toDataURL('image/png'));
            }
            return;
          }
          const objectUrl = URL.createObjectURL(blob);
          triggerAnchor(objectUrl);
          if (typeof URL.revokeObjectURL === 'function') {
            setTimeout(() => {
              try {
                URL.revokeObjectURL(objectUrl);
              } catch {
                // Ignore revoke errors
              }
            }, 2000);
          }
        } catch {
          // Never throw asynchronously
        }
      }, 'image/png');
      return true;
    }

    if (typeof canvas.toDataURL === 'function') {
      triggerAnchor(canvas.toDataURL('image/png'));
      return true;
    }

    return false;
  } catch {
    return false;
  }
}
