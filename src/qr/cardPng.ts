/**
 * Pure Canvas2D Trading-Card PNG Renderer & Exporter for PaperBoing.
 *
 * Zero `data:image/svg+xml` canvas taint risk, zero external URLs, zero imports
 * from `pictograms.ts` or `strings.ts`. Renders side-by-side Front + Back 55:85
 * trading cards (`1320 x 980` px) with crisp integer-pixel `#000000`-on-`#FFFFFF`
 * QR modules and >= 4-module quiet zone so exported PNGs re-scan reliably.
 */

import type { IconId, QrMatrix, StageData } from '../core/types';
import type { QrLinkMode } from './urlCodec';

export interface CardPngOptions {
  stage: StageData;
  title: string;
  qrMatrix: QrMatrix;
  qrMode: QrLinkMode;
  thumbCanvas: HTMLCanvasElement;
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

function drawCardShell(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Soft warm tactile drop shadow (pure geometry, no shadowBlur dependency)
  ctx.save();
  roundedRectPath(ctx, x, y + 10, CARD_WIDTH, CARD_HEIGHT, CARD_RADIUS);
  ctx.fillStyle = 'rgba(72, 54, 34, 0.14)';
  ctx.fill();

  // Warm cream card stock
  roundedRectPath(ctx, x, y, CARD_WIDTH, CARD_HEIGHT, CARD_RADIUS);
  ctx.fillStyle = '#FFFBF2';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#DFCDB2';
  ctx.stroke();

  // Subtle inner cream frame line
  roundedRectPath(ctx, x + 12, y + 12, CARD_WIDTH - 24, CARD_HEIGHT - 24, CARD_RADIUS - 8);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#F2E5CF';
  ctx.stroke();
  ctx.restore();
}

function drawEmblemIcon(
  ctx: CanvasRenderingContext2D,
  iconId: IconId,
  cx: number,
  cy: number,
  radius: number,
): void {
  const bg = ICON_PASTEL_BG[iconId] ?? ICON_PASTEL_BG[0];
  const scale = radius / 22;

  ctx.save();
  // Pastel emblem circle
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = Math.max(2, radius * 0.08);
  ctx.strokeStyle = '#E2D3BC';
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
        ctx.fillStyle = '#39C05E';
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = '#1B4332';
        ctx.stroke();
      }
      drawOval(ctx, 0, 3.5, 13.8, 10.2);
      ctx.fillStyle = '#39C05E';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#1B4332';
      ctx.stroke();

      drawOval(ctx, 0, 7.2, 9.2, 4.8);
      ctx.fillStyle = '#FFF6D6';
      ctx.fill();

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
        ctx.fillStyle = '#1B4332';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px - 0.8, -7.2, 0.85, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
      }

      for (const rx of [-9.2, 9.2]) {
        drawOval(ctx, rx, 4.2, 2.2, 1.3);
        ctx.fillStyle = 'rgba(249, 168, 155, 0.78)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.moveTo(-6, 4.5);
      ctx.quadraticCurveTo(0, 9.6, 6, 4.5);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#1B4332';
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
      ctx.fillStyle = '#EE4236';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#8A1C16';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(4.2, -5);
      ctx.quadraticCurveTo(2.4, 2, -3.2, 7.2);
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#FF9B90';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(2.5, -10.2);
      ctx.quadraticCurveTo(6.5, -13.5, 9.5, -9.8);
      ctx.lineTo(6.2, -7.2);
      ctx.closePath();
      ctx.fillStyle = '#39C05E';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#1B5E2E';
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(6.8, -12);
      ctx.quadraticCurveTo(9, -15, 12.2, -14.2);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#1B5E2E';
      ctx.stroke();
      break;
    }

    case 2: {
      // Portal
      drawOval(ctx, 0, 0, 11.5, 15.5);
      ctx.fillStyle = '#3B82F6';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#1E40AF';
      ctx.stroke();

      drawOval(ctx, 0, 0, 7.8, 11.4);
      ctx.fillStyle = '#45C8F5';
      ctx.fill();

      drawOval(ctx, 0, 0, 4.2, 6.8);
      ctx.fillStyle = '#EAF7FF';
      ctx.fill();

      // Tiny gold sparkles
      ctx.fillStyle = '#FFD23F';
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
      ctx.fillStyle = '#FFC933';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#8A540A';
      ctx.stroke();

      for (const [ox, oy, or] of [
        [-15, -6.5, 2.4],
        [0, -11.5, 2.8],
        [15, -6.5, 2.4],
      ] as const) {
        ctx.beginPath();
        ctx.arc(ox, oy, or, 0, Math.PI * 2);
        ctx.fillStyle = '#FFD966';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#8A540A';
        ctx.stroke();
      }

      // Center ruby diamond + side gems
      ctx.beginPath();
      ctx.moveTo(0, 0.5);
      ctx.lineTo(3.4, 4.3);
      ctx.lineTo(0, 8.1);
      ctx.lineTo(-3.4, 4.3);
      ctx.closePath();
      ctx.fillStyle = '#EA483A';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(-7.8, 5.4, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = '#45C8F5';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(7.8, 5.4, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = '#39C05E';
      ctx.fill();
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
      ctx.fillStyle = '#FFD23F';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#9C6009';
      ctx.stroke();

      ctx.fillStyle = '#6E4208';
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
      ctx.strokeStyle = '#6E4208';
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
      ctx.strokeStyle = '#94620B';
      ctx.stroke();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#F7C62E';
      ctx.stroke();

      roundedRectPath(ctx, -13.5, -14, 27, 8.5, 4.2);
      ctx.fillStyle = '#EE4D3A';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#8A2218';
      ctx.stroke();

      roundedRectPath(ctx, -11.5, 10.5, 23, 5.4, 2.7);
      ctx.fillStyle = '#3A4352';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#24303F';
      ctx.stroke();
      break;
    }

    case 6: {
      // Both Frogs (Green + Teal co-op)
      const pairs: ReadonlyArray<{ x: number; body: string; ink: string }> = [
        { x: -7.5, body: '#39C05E', ink: '#1B4332' },
        { x: 7.5, body: '#29B6C9', ink: '#144A54' },
      ];
      for (const f of pairs) {
        for (const eo of [-4.6, 4.6]) {
          ctx.beginPath();
          ctx.arc(f.x + eo, -3.5, 3.6, 0, Math.PI * 2);
          ctx.fillStyle = f.body;
          ctx.fill();
          ctx.lineWidth = 1.9;
          ctx.strokeStyle = f.ink;
          ctx.stroke();
        }
        drawOval(ctx, f.x, 3.8, 8.6, 6.8);
        ctx.fillStyle = f.body;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = f.ink;
        ctx.stroke();

        for (const eo of [-4.6, 4.6]) {
          ctx.beginPath();
          ctx.arc(f.x + eo, -3.5, 1.8, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(f.x + eo, -3.4, 1, 0, Math.PI * 2);
          ctx.fillStyle = f.ink;
          ctx.fill();
        }
      }
      // Gold spark between them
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
      ctx.fillStyle = '#FFD23F';
      ctx.fill();
      break;
    }

    case 7:
    default: {
      // Mushroom
      roundedRectPath(ctx, -6, 1, 12, 13, 5);
      ctx.fillStyle = '#FFF3D6';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#7D4E32';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 2, 14.5, Math.PI, 0);
      ctx.quadraticCurveTo(14.5, 6, 0, 5.5);
      ctx.quadraticCurveTo(-14.5, 6, -14.5, 2);
      ctx.closePath();
      ctx.fillStyle = '#E94B3C';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#8A2218';
      ctx.stroke();

      ctx.fillStyle = '#FFF9EC';
      for (const [dx, dy, dr] of [
        [-6.5, -3.5, 2.7],
        [0.5, -7.5, 3.1],
        [7.5, -2.5, 2.4],
      ] as const) {
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
  }

  ctx.restore();
}

function drawFrontCard(ctx: CanvasRenderingContext2D, opts: CardPngOptions): void {
  drawCardShell(ctx, FRONT_CARD_X, CARD_Y);

  // Stage artwork frame
  const artX = FRONT_CARD_X + 28;
  const artY = CARD_Y + 28;
  const artW = CARD_WIDTH - 56; // 494
  const artH = 510;

  ctx.save();
  roundedRectPath(ctx, artX, artY, artW, artH, 22);
  ctx.fillStyle = '#F4ECDD';
  ctx.fill();
  ctx.clip();

  if (opts.thumbCanvas && opts.thumbCanvas.width > 0 && opts.thumbCanvas.height > 0) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(opts.thumbCanvas, artX, artY, artW, artH);
  }
  ctx.restore();

  // Crisp inner rim around artwork
  ctx.save();
  roundedRectPath(ctx, artX, artY, artW, artH, 22);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#DFCEB4';
  ctx.stroke();

  // Optional 2P pill badge in top-right of stage art
  if (opts.stage.twoPlayer) {
    const pillW = 74;
    const pillH = 38;
    const pillX = artX + artW - pillW - 14;
    const pillY = artY + 14;
    roundedRectPath(ctx, pillX, pillY, pillW, pillH, 19);
    ctx.fillStyle = '#6B5CE7';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#FFFBF2';
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 20px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('2P', pillX + pillW / 2, pillY + pillH / 2 + 1);
  }

  // Pastel iconId medallion straddling lower edge of artwork
  const centerX = FRONT_CARD_X + CARD_WIDTH / 2;
  const emblemY = artY + artH + 14;
  ctx.beginPath();
  ctx.arc(centerX, emblemY, 47, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFBF2';
  ctx.fill();
  drawEmblemIcon(ctx, opts.stage.iconId, centerX, emblemY, 41);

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

  // Minimal PaperBoing footer mark
  ctx.fillStyle = '#8C7A64';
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
    ctx.fillStyle = '#EAF7EE';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#B8E3C6';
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
    ctx.fillStyle = '#33B462';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = '#1B4332';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(ax - 3, ay + 5);
    ctx.lineTo(ax + 16, ay - 11);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#1B4332';
    ctx.stroke();

    // Center connector dots
    ctx.fillStyle = '#6FB98A';
    for (const dx of [-14, 0, 14]) {
      ctx.beginPath();
      ctx.arc(centerX + dx, centerY, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Right icon: Mini card-scan reticle
    const rx = centerX + 58;
    const ry = centerY;
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#24303F';
    // 4 corner brackets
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
    ctx.fillStyle = '#24303F';
    ctx.fillRect(rx - 5, ry - 5, 4, 4);
    ctx.fillRect(rx + 1, ry - 5, 4, 4);
    ctx.fillRect(rx - 5, ry + 1, 4, 4);
    ctx.fillRect(rx + 1, ry + 1, 4, 4);
  } else {
    ctx.fillStyle = '#E6F2FF';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#B5D5F8';
    ctx.stroke();

    // Left icon: Crisp vector chain link (Camera Link)
    const lx = centerX - 58;
    const ly = centerY;
    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(-Math.PI / 4);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#2B7DE9';
    roundedRectPath(ctx, -18, -6.5, 19, 13, 6.5);
    ctx.stroke();
    roundedRectPath(ctx, -1, -6.5, 19, 13, 6.5);
    ctx.stroke();
    ctx.restore();

    // Center chain dots
    ctx.fillStyle = '#6FA7E8';
    for (const dx of [-14, 0, 14]) {
      ctx.beginPath();
      ctx.arc(centerX + dx, centerY, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Right icon: Mini phone camera badge
    const cx = centerX + 58;
    const cy = centerY;
    roundedRectPath(ctx, cx - 16, cy - 11, 32, 22, 6);
    ctx.fillStyle = '#2B7DE9';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#1B4988';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 6.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#1B4988';
    ctx.fill();
  }

  ctx.restore();
}

function drawBackCard(ctx: CanvasRenderingContext2D, opts: CardPngOptions): void {
  drawCardShell(ctx, BACK_CARD_X, CARD_Y);

  const centerX = BACK_CARD_X + CARD_WIDTH / 2;
  const bg = ICON_PASTEL_BG[opts.stage.iconId] ?? ICON_PASTEL_BG[0];

  // Top pastel iconId pill header
  ctx.save();
  const pillW = 168;
  const pillH = 68;
  const pillX = centerX - pillW / 2;
  const pillY = CARD_Y + 38;
  roundedRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#E2D3BC';
  ctx.stroke();
  drawEmblemIcon(ctx, opts.stage.iconId, centerX, pillY + pillH / 2, 26);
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
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#E2D3BC';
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
  drawBackModeBadge(ctx, centerX, geom.plateY + geom.plateSize + 82, opts.qrMode);

  // Minimal PaperBoing footer mark
  ctx.save();
  ctx.fillStyle = '#8C7A64';
  ctx.font = `700 20px ${CARD_FONT_FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PaperBoing', centerX, CARD_Y + CARD_HEIGHT - 40);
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

  // Pale-oak desk backdrop with soft framing
  ctx.fillStyle = '#F3E7D4';
  ctx.fillRect(0, 0, CARD_PNG_WIDTH, CARD_PNG_HEIGHT);

  ctx.save();
  roundedRectPath(ctx, 20, 20, CARD_PNG_WIDTH - 40, CARD_PNG_HEIGHT - 40, 36);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#E4D3BA';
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
