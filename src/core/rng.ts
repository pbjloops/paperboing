/**
 * Deterministic 32-bit seeded PRNG for PaperBoing pure core.
 */

const LCG_MUL = 1664525;
const LCG_INC = 1013904223;
const INV_UINT32 = 1 / 4294967296;

/**
 * Advances a 32-bit PRNG state deterministically.
 * Full 2^32 period LCG; handles seed = 0 safely with no fixed points.
 */
export function nextRng(state: number): number {
  const s = Number.isFinite(state) ? state >>> 0 : 0;
  return (Math.imul(s, LCG_MUL) + LCG_INC) >>> 0;
}

function avalanche32(x: number): number {
  let h = x >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Returns a uniformly distributed float in [0, 1) and the next PRNG state.
 */
export function rngFloat(state: number): { value: number; next: number } {
  const next = nextRng(state);
  const mixed = avalanche32(next);
  return { value: mixed * INV_UINT32, next };
}

/**
 * Returns a uniformly distributed float in [min, max) and the next PRNG state.
 */
export function rngRange(
  state: number,
  min: number,
  max: number,
): { value: number; next: number } {
  const { value, next } = rngFloat(state);
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (hi <= lo) {
    return { value: lo, next };
  }
  return { value: lo + value * (hi - lo), next };
}
