import type { QrMatrix } from '../core/types';

function clampInt(value: number | undefined, fallback: number, min: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.floor(value));
}

/**
 * Renders a QrMatrix into a crisp standalone SVG string.
 * Enforces pure #000000 modules on #FFFFFF background, default 4-module quiet zone,
 * and `shape-rendering="crispEdges"` with contiguous horizontal paths (zero AA seams).
 */
export function renderQrSvg(
  matrix: QrMatrix,
  opts?: { quietZone?: number; sizePx?: number },
): string {
  const quietZone = clampInt(opts?.quietZone, 4, 0);
  const size = matrix.size;
  const total = size + quietZone * 2;
  const dim =
    opts?.sizePx !== undefined && Number.isFinite(opts.sizePx) && opts.sizePx > 0
      ? Math.round(opts.sizePx)
      : total * 4;

  const pathParts: string[] = [];
  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    let x = 0;
    while (x < size) {
      if (matrix.modules[rowOff + x] === 1) {
        const startX = x;
        while (x < size && matrix.modules[rowOff + x] === 1) {
          x++;
        }
        const runLen = x - startX;
        pathParts.push(`M${quietZone + startX} ${quietZone + y}h${runLen}v1h-${runLen}z`);
      } else {
        x++;
      }
    }
  }

  const d = pathParts.join('');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
    `width="${dim}" height="${dim}" shape-rendering="crispEdges" role="img">` +
    `<rect width="${total}" height="${total}" fill="#FFFFFF" shape-rendering="crispEdges"/>` +
    `<path d="${d}" fill="#000000" shape-rendering="crispEdges"/>` +
    `</svg>`
  );
}

/**
 * Renders a QrMatrix onto an HTMLCanvasElement using crisp integer pixel scaling,
 * `imageSmoothingEnabled = false`, and pure #000000 on #FFFFFF.
 */
export function renderQrToCanvas(
  canvas: HTMLCanvasElement,
  matrix: QrMatrix,
  opts?: { quietZone?: number; scale?: number },
): void {
  const quietZone = clampInt(opts?.quietZone, 4, 0);
  const scale = clampInt(opts?.scale, 6, 1);
  const size = matrix.size;
  const total = size + quietZone * 2;
  const pxSize = total * scale;

  canvas.width = pxSize;
  canvas.height = pxSize;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, pxSize, pxSize);

  ctx.fillStyle = '#000000';
  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    const py = (quietZone + y) * scale;
    let x = 0;
    while (x < size) {
      if (matrix.modules[rowOff + x] === 1) {
        const startX = x;
        while (x < size && matrix.modules[rowOff + x] === 1) {
          x++;
        }
        ctx.fillRect((quietZone + startX) * scale, py, (x - startX) * scale, scale);
      } else {
        x++;
      }
    }
  }
}

/**
 * Renders a QrMatrix into a pure RGBA pixel buffer (`Uint8ClampedArray`).
 * Works identically in Node/Vitest and browser environments (zero DOM required).
 */
export function renderQrToRgba(
  matrix: QrMatrix,
  opts?: { quietZone?: number; scale?: number },
): { data: Uint8ClampedArray; width: number; height: number } {
  const quietZone = clampInt(opts?.quietZone, 4, 0);
  const scale = clampInt(opts?.scale, 6, 1);
  const size = matrix.size;
  const total = size + quietZone * 2;
  const width = total * scale;
  const height = total * scale;

  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255); // Pure opaque #FFFFFF

  for (let my = 0; my < size; my++) {
    const rowOff = my * size;
    const basePy = (quietZone + my) * scale;
    for (let mx = 0; mx < size; mx++) {
      if (matrix.modules[rowOff + mx] !== 1) {
        continue;
      }
      const basePx = (quietZone + mx) * scale;
      for (let dy = 0; dy < scale; dy++) {
        let pIdx = ((basePy + dy) * width + basePx) * 4;
        for (let dx = 0; dx < scale; dx++) {
          data[pIdx] = 0;
          data[pIdx + 1] = 0;
          data[pIdx + 2] = 0;
          data[pIdx + 3] = 255;
          pIdx += 4;
        }
      }
    }
  }

  return { data, width, height };
}
