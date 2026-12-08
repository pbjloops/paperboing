/**
 * Stateless Deterministic 2-Layer Snowfall Renderer for PaperBoing.
 *
 * Zero heap allocations per frame, completely outside `LIMITS.MAX_PARTICLES`:
 * - Positions are pure functions of `(stage.seed, flakeIdx, timeSec)`.
 * - 36 flake seeds (24 back + 12 front) are precomputed into a cached `Float32Array` per `stage.seed`.
 * - Flake draws are batched into 2–3 `globalAlpha` paths with zero per-frame `rgba(...)` strings.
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
const TOTAL_FLAKE_COUNT = BACK_FLAKE_COUNT + FRONT_FLAKE_COUNT;
// Per flake: [u0, v0, fallRate, swayFreq, phase, baseRadius, alphaBucket]
const FLAKE_STRIDE = 7;
const MAX_CACHED_SEEDS = 32;

const BACK_BUCKET_ALPHAS = [0.38, 0.45, 0.52] as const;
const FRONT_BUCKET_ALPHAS = [0.68, 0.75] as const;

const seedCache = new Map<number, Float32Array>();
let lastSeedKey = Number.NaN;
let lastSeedData: Float32Array | null = null;

// Reusable scratch buffers for batched draw passes (zero per-frame allocations)
const scratchX = new Float32Array(BACK_FLAKE_COUNT);
const scratchY = new Float32Array(BACK_FLAKE_COUNT);
const scratchR = new Float32Array(BACK_FLAKE_COUNT);
const scratchBucket = new Uint8Array(BACK_FLAKE_COUNT);

function hash01(seed: number, index: number, salt: number): number {
  let h = ((seed | 0) ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function getFlakeTable(seed: number): Float32Array {
  const key = seed | 0;
  if (lastSeedData !== null && key === lastSeedKey) {
    return lastSeedData;
  }
  const existing = seedCache.get(key);
  if (existing) {
    lastSeedKey = key;
    lastSeedData = existing;
    return existing;
  }

  const data = new Float32Array(TOTAL_FLAKE_COUNT * FLAKE_STRIDE);

  // Back layer: indices 0..23
  for (let i = 0; i < BACK_FLAKE_COUNT; i++) {
    const off = i * FLAKE_STRIDE;
    const u0 = hash01(key, i, 32);
    const v0 = hash01(key, i, 33);
    const sz = hash01(key, i, 34);
    const spd = hash01(key, i, 35);
    const ph = hash01(key, i, 36) * Math.PI * 2;
    data[off] = u0;
    data[off + 1] = v0;
    data[off + 2] = 0.03 + spd * 0.022; // fallRate
    data[off + 3] = 0.75 + spd * 0.4; // swayFreq
    data[off + 4] = ph;
    data[off + 5] = 1.4 + sz * 1.15; // baseRadius
    data[off + 6] = sz < 0.3333 ? 0 : sz < 0.6667 ? 1 : 2;
  }

  // Front layer: indices 24..35
  for (let i = 0; i < FRONT_FLAKE_COUNT; i++) {
    const off = (BACK_FLAKE_COUNT + i) * FLAKE_STRIDE;
    const u0 = hash01(key, i, 98);
    const v0 = hash01(key, i, 99);
    const sz = hash01(key, i, 100);
    const spd = hash01(key, i, 101);
    const ph = hash01(key, i, 102) * Math.PI * 2;
    data[off] = u0;
    data[off + 1] = v0;
    data[off + 2] = 0.055 + spd * 0.032; // fallRate
    data[off + 3] = 1.15 + spd * 0.5; // swayFreq
    data[off + 4] = ph;
    data[off + 5] = 2.1 + sz * 1.45; // baseRadius
    data[off + 6] = sz < 0.5 ? 0 : 1;
  }

  if (seedCache.size >= MAX_CACHED_SEEDS) {
    seedCache.clear();
  }
  seedCache.set(key, data);
  lastSeedKey = key;
  lastSeedData = data;
  return data;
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
  const startFlake = isFront ? BACK_FLAKE_COUNT : 0;

  // Freeze drift in Edit mode or when user prefers reduced motion
  const freeze = opts.mode === 'edit' || opts.reducedMotion;
  const effTime = freeze ? 1.2 : timeSec;
  const alphaScale = opts.mode === 'edit' ? 0.42 : opts.reducedMotion ? 0.65 : 1;

  const scale = Math.max(0.6, vp.tileSize / 44);
  const w = vp.cssW;
  const h = vp.cssH;
  const swayAmp = (isFront ? 14 : 9) * scale;
  const windDrift = isFront ? 0.014 : 0.008;

  const table = getFlakeTable(seed);

  for (let i = 0; i < count; i++) {
    const off = (startFlake + i) * FLAKE_STRIDE;
    const u0 = table[off]!;
    const v0 = table[off + 1]!;
    const fallRate = table[off + 2]!;
    const swayFreq = table[off + 3]!;
    const ph = table[off + 4]!;
    const baseRadius = table[off + 5]!;
    const bucket = table[off + 6]!;

    let yFrac = (v0 + effTime * fallRate) % 1;
    if (yFrac < 0) yFrac += 1;
    let xBase = (u0 + effTime * windDrift) % 1;
    if (xBase < 0) xBase += 1;

    scratchX[i] = xBase * w + Math.sin(effTime * swayFreq + ph) * swayAmp;
    scratchY[i] = yFrac * h;
    scratchR[i] = baseRadius * scale;
    scratchBucket[i] = bucket;
  }

  ctx.save();
  const baseGlobalAlpha = ctx.globalAlpha;

  if (isFront) {
    // Batched subtle frosty rim pass for all 12 foreground flakes (zero rgba strings)
    const rimDy = 0.6 * scale;
    const rimDr = 0.7 * scale;
    ctx.fillStyle = '#7DB2D8';
    ctx.globalAlpha = baseGlobalAlpha * 0.3 * alphaScale;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const px = scratchX[i]!;
      const py = scratchY[i]! + rimDy;
      const r = scratchR[i]! + rimDr;
      ctx.moveTo(px + r, py);
      ctx.arc(px, py, r, 0, Math.PI * 2);
    }
    ctx.fill();

    // Batched crisp white foreground cores across 2 globalAlpha paths
    ctx.fillStyle = '#FFFFFF';
    for (let b = 0; b < FRONT_BUCKET_ALPHAS.length; b++) {
      let hasAny = false;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        if (scratchBucket[i] !== b) continue;
        hasAny = true;
        const px = scratchX[i]!;
        const py = scratchY[i]!;
        const r = scratchR[i]!;
        ctx.moveTo(px + r, py);
        ctx.arc(px, py, r, 0, Math.PI * 2);
      }
      if (hasAny) {
        ctx.globalAlpha = baseGlobalAlpha * FRONT_BUCKET_ALPHAS[b]! * alphaScale;
        ctx.fill();
      }
    }
  } else {
    // Batched background snow flakes across 3 globalAlpha paths
    ctx.fillStyle = '#FFFFFF';
    for (let b = 0; b < BACK_BUCKET_ALPHAS.length; b++) {
      let hasAny = false;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        if (scratchBucket[i] !== b) continue;
        hasAny = true;
        const px = scratchX[i]!;
        const py = scratchY[i]!;
        const r = scratchR[i]!;
        ctx.moveTo(px + r, py);
        ctx.arc(px, py, r, 0, Math.PI * 2);
      }
      if (hasAny) {
        ctx.globalAlpha = baseGlobalAlpha * BACK_BUCKET_ALPHAS[b]! * alphaScale;
        ctx.fill();
      }
    }
  }

  ctx.restore();
}
