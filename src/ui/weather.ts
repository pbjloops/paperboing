/**
 * Stateless Deterministic 2-Layer Snowfall Renderer for PaperBoing.
 *
 * Zero heap allocations per frame, completely outside `LIMITS.MAX_PARTICLES`:
 * - Positions are pure functions of `(stage.seed, flakeIdx, timeSec)`.
 * - Background layer: 24 gentle slow flakes (`alpha 0.35..0.55`).
 * - Foreground layer: 12 soft crisp flakes (`alpha 0.65..0.78`).
 * - Edit mode freezes to faint static specks; `prefers-reduced-motion: reduce`
 *   freezes drift cleanly; Snow-Off disables drawing entirely.
 * - Printed card thumbnails render deterministic static snowfall at `timeSec = 1.2`.
 */

export interface WeatherViewport {
  cssW: number;
  cssH: number;
  tileSize: number;
}

export interface SnowRenderOptions {
  mode: 'play' | 'edit';
  reducedMotion: boolean;
  enabled: boolean;
}

const BACK_FLAKE_COUNT = 24;
const FRONT_FLAKE_COUNT = 12;

function hash01(seed: number, index: number, salt: number): number {
  let h = ((seed | 0) ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function drawWinterSnowLayer(
  ctx: CanvasRenderingContext2D,
  vp: WeatherViewport,
  seed: number,
  timeSec: number,
  layer: 'back' | 'front',
  opts: SnowRenderOptions,
): void {
  if (!opts.enabled || vp.cssW <= 0 || vp.cssH <= 0) {
    return;
  }

  const isFront = layer === 'front';
  const count = isFront ? FRONT_FLAKE_COUNT : BACK_FLAKE_COUNT;
  const saltBase = isFront ? 97 : 31;

  // Freeze drift in Edit mode or when user prefers reduced motion
  const freeze = opts.mode === 'edit' || opts.reducedMotion;
  const effTime = freeze ? 1.2 : timeSec;
  const alphaScale = opts.mode === 'edit' ? 0.42 : opts.reducedMotion ? 0.65 : 1;

  const scale = Math.max(0.6, vp.tileSize / 44);
  const w = vp.cssW;
  const h = vp.cssH;

  ctx.save();
  for (let i = 0; i < count; i++) {
    const u0 = hash01(seed, i, saltBase + 1);
    const v0 = hash01(seed, i, saltBase + 2);
    const sz = hash01(seed, i, saltBase + 3);
    const spd = hash01(seed, i, saltBase + 4);
    const ph = hash01(seed, i, saltBase + 5) * Math.PI * 2;

    const fallRate = isFront ? 0.055 + spd * 0.032 : 0.03 + spd * 0.022;
    const swayAmp = (isFront ? 14 : 9) * scale;
    const swayFreq = isFront ? 1.15 + spd * 0.5 : 0.75 + spd * 0.4;
    const windDrift = isFront ? 0.014 : 0.008;

    const yFrac = (v0 + effTime * fallRate) % 1;
    const xBase = (u0 + effTime * windDrift) % 1;
    const px = xBase * w + Math.sin(effTime * swayFreq + ph) * swayAmp;
    const py = yFrac * h;

    const radius = (isFront ? 2.1 + sz * 1.45 : 1.4 + sz * 1.15) * scale;
    const baseAlpha = isFront ? 0.65 + sz * 0.13 : 0.35 + sz * 0.2;
    const alpha = baseAlpha * alphaScale;

    // Subtle frosty rim on foreground flakes so they pop even over warm-parchment horizon
    if (isFront) {
      ctx.fillStyle = `rgba(125, 178, 216, ${(alpha * 0.42).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py + 0.6 * scale, radius + 0.7 * scale, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
