/**
 * Sunlit Handmade Toy Canvas2D Renderer for PaperBoing.
 *
 * Anchored to docs/concept/north_star_mockup.png:
 * - Warm sky gradients (4 themes), radial glowing sun/moon, drifting flat-bottom clouds,
 *   2-layer pastel rolling hills with seamless scenic side bleed.
 * - Chunky connected grass/soil islands, spotted mushrooms, sunny daisies, wobble crates,
 *   sliding platforms with track dots, cartoon spikes, wooden bridges, swirling portals,
 *   coil springs with bounce lines, glowing gemmed golden crown, stars, and chilis.
 * - Expressive P1 Green Frog & P2 Teal Sibling Frog with squash/stretch, tracking eyes,
 *   kicking webbed feet, speed wind lines, and iconic white/gold dotted parabolic trail.
 * - Client-side bounded particle FX driven strictly by SimEvent.
 */

import {
  ACTOR,
  FIXED_DT,
  GRID_H,
  GRID_W,
  LIMITS,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  TILE,
  TILE_COUNT,
  getGateFootprint,
  getSpringLaunchVelocity,
  isGateBridge,
  isGateSolid,
  tileIndex,
  type ActorKind,
  type EntityState,
  type MoverState,
  type PlayerState,
  type RuleTrigger,
  type SimEvent,
  type SimState,
  type StageData,
  type TileId,
} from '../core/types';
import { getThemeProfile, type ThemeProfile } from './themes';
import { drawWinterSnowLayer } from './weather';

export type StampTool =
  | { kind: 'tile'; tile: TileId }
  | { kind: 'actor'; actor: ActorKind; param?: number }
  | { kind: 'eraser' };

export interface RenderPrevSnapshot {
  players: ReadonlyArray<{ id: 0 | 1; x: number; y: number }>;
  movers: ReadonlyArray<{ x: number; y: number }>;
  critters: ReadonlyArray<{ x: number; y: number; alive: boolean }>;
}

export interface RenderOptions {
  mode: 'play' | 'edit';
  hoverCell: { gx: number; gy: number } | null;
  stampTool: StampTool;
  timeSec: number;
  snowEnabled?: boolean;
  alpha?: number; // 0..1 interpolation factor (default 1)
  prevSnapshot?: RenderPrevSnapshot | null;
  ghostTrail?: ReadonlyArray<{ x: number; y: number }>;
  stampBurst?: { col: number; row: number; age: number } | null;
  editMode?: boolean;
}

type ParticleStyle =
  | 'confetti'
  | 'spark'
  | 'dust'
  | 'ring'
  | 'bubble'
  | 'boingLine'
  | 'streak'
  | 'highFive';

interface FxParticle {
  style: ParticleStyle;
  x: number; // grid units
  y: number; // grid units
  vx: number;
  vy: number;
  size: number;
  angle: number;
  spin: number;
  color: string;
  life: number;
  maxLife: number;
}

interface StageViewport {
  cssW: number;
  cssH: number;
  tileSize: number;
  offsetX: number;
  offsetY: number;
  gridW: number;
  gridH: number;
}

const CONFETTI_COLORS = ['#FF5A5F', '#FFD43B', '#39C05E', '#38A6FF', '#A77BFA', '#FF9F43'];
const SPARK_COLORS = ['#FFD43B', '#FFF9D6', '#66DF82', '#5EADFA', '#FF836E'];
const STATIC_TILE_PAD_CSS = 8;
const MAX_GLOW_SPRITES = 32;
const MAX_SPRING_ARC_CACHE = 64;
const INTERP_SNAP_DIST = 1.5;

interface CachedCrateCoord {
  gx: number;
  gy: number;
  idx: number;
}

interface CachedCanvasRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function createEmptyParticle(): FxParticle {
  return {
    style: 'dust',
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    size: 0,
    angle: 0,
    spin: 0,
    color: '#FFFFFF',
    life: 0,
    maxLife: 1,
  };
}

export class StageRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  // Fixed-size preallocated circular ring buffer for O(1) particle emission (zero Array.shift)
  private readonly particleRing: FxParticle[] = Array.from(
    { length: LIMITS.MAX_PARTICLES },
    createEmptyParticle,
  );
  private particleHead = 0;
  private particleCount = 0;
  private fxSeed = 1337;
  private lastTwoPlayer = false;
  private lastRules: StageData['rules'] = [];
  private lastPlayerCoords: Array<{ x: number; y: number }> = [];
  private lastDustColor = '#FFF4E2';

  // Performance caches: crumble state table, ResizeObserver viewport/rect cache, sky gradient cache
  private readonly crumbleStateTable = new Uint8Array(TILE_COUNT);
  private cachedCssW = 0;
  private cachedCssH = 0;
  private cachedRect: CachedCanvasRect | null = null;
  private lastRenderMode: 'play' | 'edit' | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private cachedSkyKey = '';
  private cachedSkyGrad: CanvasGradient | null = null;

  // Offscreen static-layer caches (sky + hills, and side-bleed + static tiles)
  private staticBgCanvas: HTMLCanvasElement | null = null;
  private staticBgCtx: CanvasRenderingContext2D | null = null;
  private staticBgKey = '';
  private staticTilesCanvas: HTMLCanvasElement | null = null;
  private staticTilesCtx: CanvasRenderingContext2D | null = null;
  private staticTilesKey = '';
  private staticTilesPadPx = STATIC_TILE_PAD_CSS;
  private staticCacheValid = false;
  private readonly cachedTilesSnapshot = new Uint8Array(TILE_COUNT);
  private cachedCrateCoords: CachedCrateCoord[] = [];
  private offscreenCanvasUnavailable = false;

  // Reusable pre-rendered radial glow sprites & cached spring preview trajectories
  private readonly glowSpriteCache = new Map<string, HTMLCanvasElement>();
  private readonly springArcCache = new Map<string, ReadonlyArray<{ x: number; y: number }>>();
  private lastSpringBlockingSig = '';
  private cachedGateSolidSet = new Set<number>();

  // Accessibility: live prefers-reduced-motion: reduce tracking
  private reducedMotion = false;
  private motionMql: MediaQueryList | null = null;
  private readonly onMotionChangeBound: (e: MediaQueryListEvent) => void;

  private lastVp: StageViewport = {
    cssW: 640,
    cssH: 400,
    tileSize: 40,
    offsetX: 0,
    offsetY: 0,
    gridW: 640,
    gridH: 400,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false }) ?? canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    this.ctx = ctx;

    this.onMotionChangeBound = (e) => {
      this.reducedMotion = e.matches;
    };
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        this.motionMql = window.matchMedia('(prefers-reduced-motion: reduce)');
        this.reducedMotion = this.motionMql.matches;
        if (typeof this.motionMql.addEventListener === 'function') {
          this.motionMql.addEventListener('change', this.onMotionChangeBound);
        }
      } catch {
        // Ignore matchMedia errors in restricted test environments
      }
    }

    if (typeof ResizeObserver !== 'undefined') {
      try {
        this.resizeObserver = new ResizeObserver((entries) => {
          const entry = entries[0];
          if (!entry) return;
          this.invalidateRectCache();
          const w = Math.round(entry.contentRect.width);
          const h = Math.round(entry.contentRect.height);
          if (w > 0 && h > 0 && (w !== this.cachedCssW || h !== this.cachedCssH)) {
            this.cachedCssW = w;
            this.cachedCssH = h;
            this.cachedSkyKey = '';
            this.cachedSkyGrad = null;
            this.invalidateStaticCache();
          }
        });
        this.resizeObserver.observe(this.canvas);
      } catch {
        this.resizeObserver = null;
      }
    }
  }

  public destroy(): void {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.motionMql && typeof this.motionMql.removeEventListener === 'function') {
      this.motionMql.removeEventListener('change', this.onMotionChangeBound);
      this.motionMql = null;
    }
    this.staticBgCanvas = null;
    this.staticBgCtx = null;
    this.staticTilesCanvas = null;
    this.staticTilesCtx = null;
    this.glowSpriteCache.clear();
    this.springArcCache.clear();
    this.cachedRect = null;
  }

  public isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  public invalidateStaticCache(): void {
    this.staticCacheValid = false;
    this.staticBgKey = '';
    this.staticTilesKey = '';
    this.springArcCache.clear();
    this.lastSpringBlockingSig = '';
  }

  public invalidateRectCache(): void {
    this.cachedRect = null;
  }

  public invalidateViewport(): void {
    this.cachedCssW = 0;
    this.cachedCssH = 0;
    this.cachedSkyKey = '';
    this.cachedSkyGrad = null;
    this.invalidateRectCache();
    this.invalidateStaticCache();
  }

  private nextFxRand(): number {
    // Lightweight deterministic-style visual PRNG for client particles
    this.fxSeed = (Math.imul(this.fxSeed, 1664525) + 1013904223) >>> 0;
    return this.fxSeed / 4294967296;
  }

  public clearParticles(): void {
    this.particleHead = 0;
    this.particleCount = 0;
  }

  public consumeEvents(events: readonly SimEvent[]): void {
    const bubbleEvents: Array<{ x: number; y: number }> = [];
    let hasRespawn = false;
    let hasBuddyHighFiveRule = false;

    for (const ev of events) {
      if (ev.type === 'respawn') {
        hasRespawn = true;
      } else if (ev.type === 'fx' && ev.kind === 'bubble') {
        bubbleEvents.push({ x: ev.x, y: ev.y });
      } else if (ev.type === 'ruleFired' && ev.action === RULE_ACTION.BOING && this.lastTwoPlayer) {
        const rule = this.lastRules[ev.ruleIndex];
        if (rule && rule.trigger === RULE_TRIGGER.BUDDY) {
          hasBuddyHighFiveRule = true;
        }
      }
    }

    const isPairedBuddyWarp = bubbleEvents.length >= 2 && !hasRespawn;
    if (isPairedBuddyWarp) {
      for (let i = 0; i + 1 < bubbleEvents.length; i += 2) {
        const from = bubbleEvents[i];
        const to = bubbleEvents[i + 1];
        if (from && to) {
          this.spawnBuddyWarpFx(from.x, from.y, to.x, to.y);
        }
      }
      if (bubbleEvents.length % 2 === 1) {
        const last = bubbleEvents[bubbleEvents.length - 1];
        if (last) {
          this.spawnFx('bubble', last.x, last.y);
        }
      }
    }

    for (const ev of events) {
      if (ev.type === 'fx') {
        if (isPairedBuddyWarp && ev.kind === 'bubble') {
          continue;
        }
        this.spawnFx(ev.kind, ev.x, ev.y);
        if (
          ev.kind === 'boingLines' &&
          this.lastTwoPlayer &&
          (hasBuddyHighFiveRule || this.isNearBothBuddies(ev.x, ev.y))
        ) {
          this.spawnBuddyHighFiveFx(ev.x, ev.y);
        }
      } else if (ev.type === 'win') {
        this.spawnWinConfetti();
      } else if (ev.type === 'respawn') {
        this.spawnFx('bubble', ev.x, ev.y);
      }
    }
  }

  private isNearBothBuddies(x: number, y: number): boolean {
    if (this.lastPlayerCoords.length < 2) return false;
    const p0 = this.lastPlayerCoords[0];
    const p1 = this.lastPlayerCoords[1];
    if (!p0 || !p1) return false;
    const d0 = Math.hypot(p0.x + 0.5 - x, p0.y + 0.5 - y);
    const d1 = Math.hypot(p1.x + 0.5 - x, p1.y + 0.5 - y);
    return d0 < 1.65 && d1 < 1.65;
  }

  private spawnBuddyHighFiveFx(x: number, y: number): void {
    // Expanding sunny gold celebration ring
    this.pushParticle({
      style: 'ring',
      x,
      y: y - 0.25,
      vx: 0,
      vy: 0,
      size: 0.2,
      angle: 0,
      spin: 0,
      color: '#FFD43B',
      life: 0,
      maxLife: 0.44,
    });

    // Emerald, teal & gold buddy sparkles
    const buddyColors = ['#39C05E', '#29B6C9', '#FFD43B', '#FF6B7A', '#FFFFFF'];
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8 + this.nextFxRand() * 0.25;
      const sp = 2.0 + this.nextFxRand() * 2.0;
      this.pushParticle({
        style: 'spark',
        x,
        y: y - 0.25,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 1.3,
        size: 0.19 + this.nextFxRand() * 0.08,
        angle: a,
        spin: (this.nextFxRand() - 0.5) * 7,
        color: buddyColors[i % buddyColors.length] ?? '#FFD43B',
        life: 0,
        maxLife: 0.52 + this.nextFxRand() * 0.18,
      });
    }

    // Floating celebratory high-five heart pop!
    this.pushParticle({
      style: 'highFive',
      x,
      y: y - 0.45,
      vx: (this.nextFxRand() - 0.5) * 0.6,
      vy: -2.1,
      size: 0.34,
      angle: 0,
      spin: 0,
      color: '#FF6B7A',
      life: 0,
      maxLife: 0.68,
    });
  }

  private spawnBuddyWarpFx(x0: number, y0: number, x1: number, y1: number): void {
    const twinColors = ['#59D5E6', '#63DD80', '#A8F3FF'];

    // Shimmering twin rings at departure & arrival
    this.pushParticle({
      style: 'ring',
      x: x0,
      y: y0,
      vx: 0,
      vy: 0,
      size: 0.24,
      angle: 0,
      spin: 0,
      color: '#59D5E6',
      life: 0,
      maxLife: 0.45,
    });
    this.pushParticle({
      style: 'ring',
      x: x1,
      y: y1,
      vx: 0,
      vy: 0,
      size: 0.24,
      angle: 0,
      spin: 0,
      color: '#63DD80',
      life: 0,
      maxLife: 0.48,
    });

    // Emerald & teal iridescent bubbles bursting at both endpoints
    const points: ReadonlyArray<[number, number]> = [
      [x0, y0],
      [x1, y1],
    ];
    for (const [bx, by] of points) {
      for (let i = 0; i < 6; i++) {
        this.pushParticle({
          style: 'bubble',
          x: bx + (this.nextFxRand() - 0.5) * 0.65,
          y: by + (this.nextFxRand() - 0.5) * 0.55,
          vx: (this.nextFxRand() - 0.5) * 1.6,
          vy: -1.1 - this.nextFxRand() * 1.6,
          size: 0.16 + this.nextFxRand() * 0.14,
          angle: this.nextFxRand() * Math.PI * 2,
          spin: 0,
          color: twinColors[i % twinColors.length] ?? '#59D5E6',
          life: 0,
          maxLife: 0.66 + this.nextFxRand() * 0.24,
        });
      }
    }

    // Playful shimmering bubble-zip arc connecting departure -> buddy destination
    const trailSteps = 5;
    for (let i = 1; i <= trailSteps; i++) {
      const frac = i / (trailSteps + 1);
      const arcLift = Math.sin(frac * Math.PI) * 0.45;
      this.pushParticle({
        style: 'bubble',
        x: x0 + (x1 - x0) * frac,
        y: y0 + (y1 - y0) * frac - arcLift,
        vx: (this.nextFxRand() - 0.5) * 0.45,
        vy: -0.7 - this.nextFxRand() * 0.6,
        size: 0.13 + Math.sin(frac * Math.PI) * 0.08,
        angle: frac * Math.PI * 2,
        spin: 0,
        color: i % 2 === 0 ? '#63DD80' : '#59D5E6',
        life: 0,
        maxLife: 0.48 + frac * 0.2,
      });
    }
  }

  public stepParticles(dt: number): void {
    const cap = this.particleRing.length;
    if (this.particleCount === 0 || cap === 0) return;

    let newCount = 0;
    const head = this.particleHead;
    for (let i = 0; i < this.particleCount; i++) {
      const readSlot = (head + i) % cap;
      const p = this.particleRing[readSlot];
      if (!p) continue;
      p.life += dt;
      if (p.life >= p.maxLife) continue;

      if (p.style === 'confetti') {
        p.vy += 4.2 * dt;
        p.vx *= 0.985;
        p.x += (p.vx + Math.sin(p.life * 8 + p.angle) * 0.6) * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
      } else if (p.style === 'dust' || p.style === 'spark') {
        p.vy += 3.5 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
      } else if (p.style === 'bubble') {
        p.vy -= 1.4 * dt;
        p.x += (p.vx + Math.sin(p.life * 10 + p.angle) * 0.4) * dt;
        p.y += p.vy * dt;
      } else if (p.style === 'highFive') {
        p.vy *= 0.94;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      } else if (p.style === 'boingLine' || p.style === 'streak') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      const writeSlot = (head + newCount) % cap;
      if (writeSlot !== readSlot) {
        const swap = this.particleRing[writeSlot]!;
        this.particleRing[writeSlot] = p;
        this.particleRing[readSlot] = swap;
      }
      newCount++;
    }
    this.particleCount = newCount;
    if (newCount === 0) {
      this.particleHead = 0;
    }
  }

  private pushParticle(p: FxParticle): void {
    const cap = this.particleRing.length;
    if (cap === 0) return;

    let slotIdx: number;
    if (this.particleCount < cap) {
      slotIdx = (this.particleHead + this.particleCount) % cap;
      this.particleCount++;
    } else {
      // O(1) ring eviction: overwrite oldest slot and advance head
      slotIdx = this.particleHead;
      this.particleHead = (this.particleHead + 1) % cap;
    }

    const dst = this.particleRing[slotIdx];
    if (!dst) return;
    dst.style = p.style;
    dst.x = p.x;
    dst.y = p.y;
    dst.vx = p.vx;
    dst.vy = p.vy;
    dst.size = p.size;
    dst.angle = p.angle;
    dst.spin = p.spin;
    dst.color = p.color;
    dst.life = p.life;
    dst.maxLife = p.maxLife;
  }

  private spawnFx(kind: string, x: number, y: number): void {
    switch (kind) {
      case 'boingLines': {
        const angles = [-Math.PI * 0.78, -Math.PI * 0.5, -Math.PI * 0.22];
        for (const a of angles) {
          this.pushParticle({
            style: 'boingLine',
            x: x + Math.cos(a) * 0.35,
            y: y - 0.35 + Math.sin(a) * 0.2,
            vx: Math.cos(a) * 2.2,
            vy: Math.sin(a) * 2.2,
            size: 0.32,
            angle: a,
            spin: 0,
            color: '#FFFFFF',
            life: 0,
            maxLife: 0.28,
          });
        }
        break;
      }
      case 'confetti': {
        this.spawnWinConfetti();
        break;
      }
      case 'spark': {
        for (let i = 0; i < 10; i++) {
          const a = (Math.PI * 2 * i) / 10 + this.nextFxRand() * 0.3;
          const sp = 1.8 + this.nextFxRand() * 2.4;
          this.pushParticle({
            style: 'spark',
            x,
            y,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 1.2,
            size: 0.18 + this.nextFxRand() * 0.1,
            angle: this.nextFxRand() * Math.PI,
            spin: (this.nextFxRand() - 0.5) * 8,
            color: SPARK_COLORS[i % SPARK_COLORS.length] ?? '#FFD43B',
            life: 0,
            maxLife: 0.48 + this.nextFxRand() * 0.2,
          });
        }
        break;
      }
      case 'burst': {
        for (let i = 0; i < 8; i++) {
          const a = (Math.PI * 2 * i) / 8;
          this.pushParticle({
            style: 'streak',
            x,
            y,
            vx: Math.cos(a) * 3.8,
            vy: Math.sin(a) * 2.6,
            size: 0.28,
            angle: a,
            spin: 0,
            color: i % 2 === 0 ? '#FF8A3D' : '#FFD43B',
            life: 0,
            maxLife: 0.32,
          });
        }
        break;
      }
      case 'dust': {
        for (let i = 0; i < 6; i++) {
          this.pushParticle({
            style: 'dust',
            x: x + (this.nextFxRand() - 0.5) * 0.5,
            y: y + (this.nextFxRand() - 0.5) * 0.25,
            vx: (this.nextFxRand() - 0.5) * 2.0,
            vy: -0.6 - this.nextFxRand() * 1.4,
            size: 0.14 + this.nextFxRand() * 0.1,
            angle: 0,
            spin: 0,
            color: this.lastDustColor,
            life: 0,
            maxLife: 0.4 + this.nextFxRand() * 0.15,
          });
        }
        break;
      }
      case 'ring': {
        this.pushParticle({
          style: 'ring',
          x,
          y,
          vx: 0,
          vy: 0,
          size: 0.25,
          angle: 0,
          spin: 0,
          color: '#7DD4FF',
          life: 0,
          maxLife: 0.42,
        });
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI * 2 * i) / 6;
          this.pushParticle({
            style: 'spark',
            x,
            y,
            vx: Math.cos(a) * 2.2,
            vy: Math.sin(a) * 2.2,
            size: 0.16,
            angle: a,
            spin: 5,
            color: '#FFFFFF',
            life: 0,
            maxLife: 0.38,
          });
        }
        break;
      }
      case 'bubble':
      case 'shake': {
        for (let i = 0; i < 7; i++) {
          this.pushParticle({
            style: 'bubble',
            x: x + (this.nextFxRand() - 0.5) * 0.7,
            y: y + (this.nextFxRand() - 0.5) * 0.6,
            vx: (this.nextFxRand() - 0.5) * 1.5,
            vy: -1.0 - this.nextFxRand() * 1.6,
            size: 0.15 + this.nextFxRand() * 0.14,
            angle: this.nextFxRand() * Math.PI * 2,
            spin: 0,
            color: '#9CEBFF',
            life: 0,
            maxLife: 0.65 + this.nextFxRand() * 0.25,
          });
        }
        break;
      }
    }
  }

  public spawnWinConfetti(): void {
    for (let i = 0; i < 42; i++) {
      this.pushParticle({
        style: 'confetti',
        x: 1 + this.nextFxRand() * (GRID_W - 2),
        y: -0.4 + this.nextFxRand() * 2.2,
        vx: (this.nextFxRand() - 0.5) * 3.2,
        vy: 0.5 + this.nextFxRand() * 1.6,
        size: 0.16 + this.nextFxRand() * 0.1,
        angle: this.nextFxRand() * Math.PI * 2,
        spin: (this.nextFxRand() - 0.5) * 12,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length] ?? '#FFD43B',
        life: 0,
        maxLife: 1.8 + this.nextFxRand() * 1.1,
      });
    }
  }

  public clientToGrid(clientX: number, clientY: number): { gx: number; gy: number } | null {
    let rect = this.cachedRect;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      const live = this.canvas.getBoundingClientRect();
      if (live.width <= 0 || live.height <= 0) return null;
      rect = { left: live.left, top: live.top, width: live.width, height: live.height };
      this.cachedRect = rect;
    }
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const vp = this.computeViewport(rect.width, rect.height);
    const gx = Math.floor((x - vp.offsetX) / vp.tileSize);
    const gy = Math.floor((y - vp.offsetY) / vp.tileSize);
    if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) return null;
    return { gx, gy };
  }

  private computeViewport(cssW: number, cssH: number): StageViewport {
    const tileSize = Math.min(cssW / GRID_W, cssH / GRID_H);
    const gridW = tileSize * GRID_W;
    const gridH = tileSize * GRID_H;
    const offsetX = Math.floor((cssW - gridW) / 2);
    const offsetY = Math.floor((cssH - gridH) / 2);
    return { cssW, cssH, tileSize, offsetX, offsetY, gridW, gridH };
  }

  public render(stage: StageData, sim: SimState, opts: RenderOptions): void {
    if (this.lastRenderMode !== null && this.lastRenderMode !== opts.mode) {
      // Switching Play <-> Edit can shift canvas top offset when the stamp bar toggles
      this.invalidateRectCache();
    }
    this.lastRenderMode = opts.mode;

    let cssW = this.cachedCssW;
    let cssH = this.cachedCssH;
    if (cssW <= 0 || cssH <= 0) {
      const rect = this.canvas.getBoundingClientRect();
      cssW = Math.round(rect.width);
      cssH = Math.round(rect.height);
      if (cssW > 0 && cssH > 0) {
        this.cachedCssW = cssW;
        this.cachedCssH = cssH;
        this.cachedRect = {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    cssW = Math.max(160, cssW);
    cssH = Math.max(100, cssH);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.cachedSkyKey = '';
      this.cachedSkyGrad = null;
      this.invalidateStaticCache();
    }

    const vp = this.computeViewport(cssW, cssH);
    this.lastVp = vp;
    this.lastTwoPlayer = stage.twoPlayer;
    this.lastRules = stage.rules;
    this.lastPlayerCoords.length = sim.players.length;
    for (let i = 0; i < sim.players.length; i++) {
      const p = sim.players[i]!;
      const slot = this.lastPlayerCoords[i];
      if (slot) {
        slot.x = p.x;
        slot.y = p.y;
      } else {
        this.lastPlayerCoords[i] = { x: p.x, y: p.y };
      }
    }
    this.lastDustColor = getThemeProfile(stage.themeId).dustColor;

    this.ctx.save();
    if (typeof this.ctx.setTransform === 'function') {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else {
      this.ctx.scale(dpr, dpr);
    }
    this.drawScene(this.ctx, vp, stage, sim, opts, true, dpr, true);
    this.ctx.restore();
  }

  /**
   * Renders a clean thumbnail (without edit grid or ghost cursor) directly onto
   * another canvas for the live QR Trading Card Front preview and Print sheet.
   */
  public renderThumbnailToCanvas(
    target: HTMLCanvasElement,
    stage: StageData,
    sim: SimState,
    widthPx: number,
    heightPx: number,
  ): void {
    target.width = widthPx;
    target.height = heightPx;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    const tileSize = Math.min(widthPx / GRID_W, heightPx / GRID_H);
    const gridW = tileSize * GRID_W;
    const gridH = tileSize * GRID_H;
    const offsetX = Math.floor((widthPx - gridW) / 2);
    // Bottom-align grid on taller portrait cards so all 16 columns fit edge-to-edge with tall sky above
    const offsetY = Math.floor(heightPx - gridH);
    const vp: StageViewport = {
      cssW: widthPx,
      cssH: heightPx,
      tileSize,
      offsetX,
      offsetY,
      gridW,
      gridH,
    };
    ctx.save();
    this.drawScene(
      ctx,
      vp,
      stage,
      sim,
      {
        mode: 'play',
        hoverCell: null,
        stampTool: { kind: 'eraser' },
        timeSec: 1.2,
      },
      false,
      1,
      false,
    );
    ctx.restore();
  }

  public getLastViewport(): StageViewport {
    return this.lastVp;
  }

  private createOffscreenSurface(
    widthPx: number,
    heightPx: number,
    opaque: boolean,
  ): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
    if (this.offscreenCanvasUnavailable || typeof document === 'undefined') {
      return null;
    }
    try {
      const c = document.createElement('canvas');
      c.width = widthPx;
      c.height = heightPx;
      const g = opaque ? (c.getContext('2d', { alpha: false }) ?? c.getContext('2d')) : c.getContext('2d');
      if (!g || typeof g.setTransform !== 'function') {
        this.offscreenCanvasUnavailable = true;
        return null;
      }
      return { canvas: c, ctx: g };
    } catch {
      this.offscreenCanvasUnavailable = true;
      return null;
    }
  }

  private drawRadialGlow(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    radius: number,
    innerColor: string,
    outerColor: string,
    innerStopFrac: number,
  ): void {
    if (radius <= 0.5) return;
    const bucketR = Math.max(32, Math.min(128, Math.ceil(radius / 32) * 32));
    const stopKey = Math.round(Math.max(0, Math.min(0.9, innerStopFrac)) * 100);
    const key = `${innerColor}|${outerColor}|${stopKey}|${bucketR}`;

    let sprite = this.glowSpriteCache.get(key);
    if (!sprite && !this.offscreenCanvasUnavailable) {
      const surface = this.createOffscreenSurface(bucketR * 2, bucketR * 2, false);
      if (surface && typeof surface.ctx.createRadialGradient === 'function') {
        const g = surface.ctx;
        const grad = g.createRadialGradient(
          bucketR,
          bucketR,
          bucketR * (stopKey / 100),
          bucketR,
          bucketR,
          bucketR,
        );
        grad.addColorStop(0, innerColor);
        grad.addColorStop(1, outerColor);
        g.fillStyle = grad;
        g.fillRect(0, 0, bucketR * 2, bucketR * 2);
        if (this.glowSpriteCache.size >= MAX_GLOW_SPRITES) {
          this.glowSpriteCache.clear();
        }
        this.glowSpriteCache.set(key, surface.canvas);
        sprite = surface.canvas;
      }
    }

    if (sprite) {
      ctx.drawImage(sprite, cx - radius, cy - radius, radius * 2, radius * 2);
      return;
    }

    // Headless/mock fallback when offscreen canvas is unavailable
    if (typeof ctx.createRadialGradient === 'function') {
      const grad = ctx.createRadialGradient(cx, cy, radius * innerStopFrac, cx, cy, radius);
      grad.addColorStop(0, innerColor);
      grad.addColorStop(1, outerColor);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = innerColor;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private tilesMatchSnapshot(tiles: Uint8Array): boolean {
    if (tiles.length !== TILE_COUNT) return false;
    for (let i = 0; i < TILE_COUNT; i++) {
      if (tiles[i] !== this.cachedTilesSnapshot[i]) return false;
    }
    return true;
  }

  private ensureStaticLayers(
    vp: StageViewport,
    stage: StageData,
    pal: ThemeProfile,
    dpr: number,
  ): boolean {
    if (this.offscreenCanvasUnavailable) return false;

    const targetW = Math.round(vp.cssW * dpr);
    const targetH = Math.round(vp.cssH * dpr);
    const padPx = Math.round(STATIC_TILE_PAD_CSS * dpr);
    const bgKey = `${pal.id}:${vp.cssW}:${vp.cssH}:${dpr}:${vp.offsetX}:${vp.offsetY}:${vp.tileSize.toFixed(3)}`;
    const tilesKey = `${bgKey}:${stage.seed}`;

    // 1. Static Sky + Rolling Hills layer
    if (!this.staticBgCanvas || !this.staticBgCtx) {
      const surf = this.createOffscreenSurface(targetW, targetH, true);
      if (!surf) return false;
      this.staticBgCanvas = surf.canvas;
      this.staticBgCtx = surf.ctx;
      this.staticBgKey = '';
    }
    if (!this.staticCacheValid || this.staticBgKey !== bgKey) {
      if (this.staticBgCanvas.width !== targetW || this.staticBgCanvas.height !== targetH) {
        this.staticBgCanvas.width = targetW;
        this.staticBgCanvas.height = targetH;
      }
      const bgCtx = this.staticBgCtx;
      bgCtx.save();
      bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawStaticSkyAndHills(bgCtx, vp, pal);
      bgCtx.restore();
      this.staticBgKey = bgKey;
    }

    // 2. Static Side-Bleed + Static Tiles (DIRT, GRASS, SPIKE, BRIDGE, ICE)
    const tilesW = targetW + padPx * 2;
    const tilesH = targetH + padPx * 2;
    if (!this.staticTilesCanvas || !this.staticTilesCtx) {
      const surf = this.createOffscreenSurface(tilesW, tilesH, false);
      if (!surf) return false;
      this.staticTilesCanvas = surf.canvas;
      this.staticTilesCtx = surf.ctx;
      this.staticTilesKey = '';
    }

    const tilesNeedRebuild =
      !this.staticCacheValid ||
      this.staticTilesKey !== tilesKey ||
      !this.tilesMatchSnapshot(stage.tiles);

    if (tilesNeedRebuild) {
      if (this.staticTilesCanvas.width !== tilesW || this.staticTilesCanvas.height !== tilesH) {
        this.staticTilesCanvas.width = tilesW;
        this.staticTilesCanvas.height = tilesH;
      }
      this.staticTilesPadPx = padPx;
      const tCtx = this.staticTilesCtx;
      tCtx.save();
      tCtx.setTransform(1, 0, 0, 1, 0, 0);
      tCtx.clearRect(0, 0, tilesW, tilesH);
      tCtx.setTransform(dpr, 0, 0, dpr, padPx, padPx);
      tCtx.translate(vp.offsetX, vp.offsetY);
      this.drawSideBleedTerrain(tCtx, vp, stage, pal);
      this.drawStaticTiles(tCtx, vp, stage, pal);
      tCtx.restore();

      // Snapshot tiles & pre-index dynamic CRATE tiles
      const len = Math.min(TILE_COUNT, stage.tiles.length);
      for (let i = 0; i < len; i++) {
        this.cachedTilesSnapshot[i] = stage.tiles[i]!;
      }
      this.cachedCrateCoords = [];
      for (let gy = 0; gy < GRID_H; gy++) {
        for (let gx = 0; gx < GRID_W; gx++) {
          const idx = tileIndex(gx, gy);
          if ((stage.tiles[idx] as TileId) === TILE.CRATE) {
            this.cachedCrateCoords.push({ gx, gy, idx });
          }
        }
      }
      this.staticTilesKey = tilesKey;
      this.staticCacheValid = true;
    }

    return true;
  }

  private resolveInterpolatedPos(
    currX: number,
    currY: number,
    prevX: number,
    prevY: number,
    alpha: number,
  ): { x: number; y: number } {
    if (alpha >= 1 || Math.hypot(currX - prevX, currY - prevY) > INTERP_SNAP_DIST) {
      return { x: currX, y: currY };
    }
    return {
      x: prevX + (currX - prevX) * alpha,
      y: prevY + (currY - prevY) * alpha,
    };
  }

  private resolvePlayerRenderPos(
    player: PlayerState,
    prevPlayers: RenderPrevSnapshot['players'] | undefined,
    alpha: number,
  ): { x: number; y: number } {
    if (!prevPlayers || alpha >= 1) {
      return { x: player.x, y: player.y };
    }
    for (let i = 0; i < prevPlayers.length; i++) {
      const pp = prevPlayers[i];
      if (pp && pp.id === player.id) {
        return this.resolveInterpolatedPos(player.x, player.y, pp.x, pp.y, alpha);
      }
    }
    return { x: player.x, y: player.y };
  }

  private drawScene(
    ctx: CanvasRenderingContext2D,
    vp: StageViewport,
    stage: StageData,
    sim: SimState,
    opts: RenderOptions,
    includeParticles: boolean,
    dpr: number,
    useStaticCache: boolean,
  ): void {
    const pal = getThemeProfile(stage.themeId);
    const reduced = includeParticles && this.reducedMotion;
    const t = opts.timeSec;
    const ambientT = reduced ? 1.2 : t;
    const snowActive = pal.hasSnow && (opts.snowEnabled ?? true);
    const isEdit = opts.mode === 'edit' || Boolean(opts.editMode);
    const effectiveMode: 'play' | 'edit' = isEdit ? 'edit' : 'play';
    const rawAlpha = opts.alpha ?? 1;
    const alpha = rawAlpha <= 0 ? 0 : rawAlpha >= 1 ? 1 : rawAlpha;
    const prevSnapshot = !isEdit && alpha < 1 ? (opts.prevSnapshot ?? null) : null;

    // Gentle damped screen shake (capped <= 5px, suppressed under prefers-reduced-motion)
    let shakeX = 0;
    let shakeY = 0;
    if (!reduced && !isEdit && sim.screenShake > 0) {
      const amp = Math.min(5, sim.screenShake * 0.42);
      shakeX = Math.sin(t * 55) * amp;
      shakeY = Math.cos(t * 47) * amp * 0.7;
    }

    const staticReady =
      useStaticCache &&
      typeof ctx.setTransform === 'function' &&
      this.ensureStaticLayers(vp, stage, pal, dpr);

    // 1. Static Sky + Rolling Hills (cached offscreen on main canvas) + Dynamic Sky Accents
    if (staticReady && this.staticBgCanvas) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.staticBgCanvas, 0, 0);
      ctx.restore();
    } else {
      this.drawStaticSkyAndHills(ctx, vp, pal);
    }
    this.drawDynamicSkyAccents(ctx, vp, pal, ambientT);

    // 1b. Stateless background winter snowfall (behind terrain & actors)
    if (snowActive) {
      drawWinterSnowLayer(ctx, vp, stage.seed, t, 'back', {
        mode: effectiveMode,
        reducedMotion: reduced,
        enabled: true,
      });
    }

    // 2 & 3. Static Side-Bleed + Static Tiles (offscreen blit when cached, else direct)
    if (staticReady && this.staticTilesCanvas) {
      const padPx = this.staticTilesPadPx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(
        this.staticTilesCanvas,
        -padPx + Math.round(shakeX * dpr),
        -padPx + Math.round(shakeY * dpr),
      );
      ctx.restore();
    }

    ctx.save();
    ctx.translate(vp.offsetX + shakeX, vp.offsetY + shakeY);

    // Prepare crumble state table for dynamic CRATE tiles
    this.crumbleStateTable.fill(0);
    for (let i = 0; i < sim.crumbles.length; i++) {
      const c = sim.crumbles[i];
      if (c && c.gx >= 0 && c.gx < GRID_W && c.gy >= 0 && c.gy < GRID_H) {
        this.crumbleStateTable[tileIndex(c.gx, c.gy)] = c.state;
      }
    }

    if (staticReady) {
      // Only draw animated/crumbling CRATE tiles on the dynamic pass
      for (let i = 0; i < this.cachedCrateCoords.length; i++) {
        const cr = this.cachedCrateCoords[i]!;
        const crumbleState = this.crumbleStateTable[cr.idx] ?? 0;
        this.drawCrateTile(ctx, cr.gx * vp.tileSize, cr.gy * vp.tileSize, vp.tileSize, crumbleState, t, pal);
      }
    } else {
      this.drawSideBleedTerrain(ctx, vp, stage, pal);
      this.drawStaticTiles(ctx, vp, stage, pal);
      for (let gy = 0; gy < GRID_H; gy++) {
        for (let gx = 0; gx < GRID_W; gx++) {
          if (this.getTile(stage, gx, gy) === TILE.CRATE) {
            const crumbleState = this.crumbleStateTable[tileIndex(gx, gy)] ?? 0;
            this.drawCrateTile(ctx, gx * vp.tileSize, gy * vp.tileSize, vp.tileSize, crumbleState, t, pal);
          }
        }
      }
    }

    // 4. Moving platforms & their subtle tracks (smoothly interpolated at 60/120Hz)
    this.drawMovers(ctx, vp.tileSize, sim.movers, prevSnapshot?.movers, alpha);

    // 4b. Edit-mode subtle dashed tethers (Star -> Locked Crown, Switch -> Gate) behind actors
    if (isEdit) {
      this.drawEditStarTethers(ctx, vp.tileSize, stage, ambientT);
      this.drawEditSwitchTethers(ctx, vp.tileSize, stage, ambientT);
    }

    // 4c. Mario Maker-style Last-Run Frog Ghost Trail in Build/Edit mode
    if (isEdit && opts.ghostTrail && opts.ghostTrail.length > 0) {
      this.drawGhostTrail(ctx, vp.tileSize, opts.ghostTrail, pal);
    }

    // 5. Stage Actors (Gate, Shroom, Flower, Switch, Spring, Portal, Star, Chili, Critter, Crown)
    this.drawEntities(
      ctx,
      vp.tileSize,
      sim.entities,
      ambientT,
      effectiveMode,
      sim.coinsCollected,
      sim.coinsTotal,
      sim.switchOn,
      sim.pressureHeld,
      pal,
      prevSnapshot?.critters,
      alpha,
    );

    // 6. Dotted Parabolic Jump Trails (behind frogs)
    for (const player of sim.players) {
      this.drawTrail(ctx, vp.tileSize, player);
    }

    // 7. Expressive P1 & P2 Frogs (interpolated prev -> curr with warp/respawn snap)
    const crownEnt = sim.entities.find((e) => e.kind === ACTOR.CROWN && e.active);
    const isWon = sim.status === 'won';
    for (const player of sim.players) {
      const pos = this.resolvePlayerRenderPos(player, prevSnapshot?.players, alpha);
      this.drawFrog(ctx, vp.tileSize, player, crownEnt, ambientT, isWon, pal, pos.x, pos.y);
    }

    // 7a. Top-edge offscreen arrows whenever a frog arcs above the top of the stage (y < 0)
    if (!isEdit) {
      for (const player of sim.players) {
        const pos = this.resolvePlayerRenderPos(player, prevSnapshot?.players, alpha);
        if (pos.y < 0) {
          this.drawOffscreenArrow(ctx, vp.tileSize, player, ambientT, pos.x, pos.y);
        }
      }
    }

    // 7b. 2P Half-Triggered BOTH_FROGS Countdown & Waiting-Frog Cue
    if (!isEdit && stage.twoPlayer && sim.status === 'playing' && sim.players.length > 1) {
      this.drawBothFrogsCue(ctx, vp.tileSize, stage, sim, ambientT, prevSnapshot?.players, alpha);
    }

    // 8. Client-side particle FX
    if (includeParticles && this.particleCount > 0) {
      this.drawParticles(ctx, vp.tileSize);
    }

    // 8a. Tactile stamp placement pop/dust burst animation
    if (opts.stampBurst && opts.stampBurst.age >= 0 && opts.stampBurst.age < 1) {
      this.drawStampBurst(ctx, vp.tileSize, opts.stampBurst, pal);
    }

    ctx.restore();

    // 8b. Stateless foreground winter snowfall (spans full canvas, behind Edit grid)
    if (snowActive) {
      drawWinterSnowLayer(ctx, vp, stage.seed, t, 'front', {
        mode: effectiveMode,
        reducedMotion: reduced,
        enabled: true,
      });
    }

    // 9. Edit-mode outer paper veil + faint dotted grid + ghost stamp preview
    if (isEdit) {
      this.drawEditPaperVeil(ctx, vp, pal);
      ctx.save();
      ctx.translate(vp.offsetX + shakeX, vp.offsetY + shakeY);
      this.drawEditOverlay(ctx, vp.tileSize, stage, opts.hoverCell, opts.stampTool, pal, ambientT);
      ctx.restore();
    }
  }

  private drawStaticSkyAndHills(
    ctx: CanvasRenderingContext2D,
    vp: StageViewport,
    pal: ThemeProfile,
  ): void {
    const { cssW, cssH, tileSize, offsetY } = vp;

    // Cached sky gradient on primary canvas
    let sky: CanvasGradient;
    if (ctx === this.ctx) {
      const key = `${pal.id}:${cssH}`;
      if (this.cachedSkyGrad && this.cachedSkyKey === key) {
        sky = this.cachedSkyGrad;
      } else {
        sky = ctx.createLinearGradient(0, 0, 0, cssH);
        sky.addColorStop(0, pal.skyTop);
        sky.addColorStop(0.58, pal.skyMid);
        sky.addColorStop(1, pal.skyBot);
        this.cachedSkyKey = key;
        this.cachedSkyGrad = sky;
      }
    } else {
      sky = ctx.createLinearGradient(0, 0, 0, cssH);
      sky.addColorStop(0, pal.skyTop);
      sky.addColorStop(0.58, pal.skyMid);
      sky.addColorStop(1, pal.skyBot);
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, cssW, cssH);

    // 2-Layer Pastel Rolling Hills spanning full canvas width
    const groundY = offsetY + vp.gridH;
    // Far hill layer
    ctx.fillStyle = pal.hillFar;
    ctx.beginPath();
    ctx.moveTo(0, cssH);
    ctx.lineTo(0, groundY - tileSize * 2.2);
    ctx.bezierCurveTo(
      cssW * 0.18,
      groundY - tileSize * 3.1,
      cssW * 0.34,
      groundY - tileSize * 1.9,
      cssW * 0.52,
      groundY - tileSize * 2.6,
    );
    ctx.bezierCurveTo(
      cssW * 0.72,
      groundY - tileSize * 3.4,
      cssW * 0.88,
      groundY - tileSize * 2.1,
      cssW,
      groundY - tileSize * 2.5,
    );
    ctx.lineTo(cssW, cssH);
    ctx.closePath();
    ctx.fill();

    // Near hill layer
    ctx.fillStyle = pal.hillNear;
    ctx.beginPath();
    ctx.moveTo(0, cssH);
    ctx.lineTo(0, groundY - tileSize * 1.45);
    ctx.bezierCurveTo(
      cssW * 0.22,
      groundY - tileSize * 2.15,
      cssW * 0.42,
      groundY - tileSize * 1.25,
      cssW * 0.64,
      groundY - tileSize * 2.05,
    );
    ctx.bezierCurveTo(
      cssW * 0.82,
      groundY - tileSize * 2.55,
      cssW * 0.92,
      groundY - tileSize * 1.75,
      cssW,
      groundY - tileSize * 1.85,
    );
    ctx.lineTo(cssW, cssH);
    ctx.closePath();
    ctx.fill();
  }

  private drawDynamicSkyAccents(
    ctx: CanvasRenderingContext2D,
    vp: StageViewport,
    pal: ThemeProfile,
    t: number,
  ): void {
    const { cssW, cssH, tileSize, offsetX, offsetY } = vp;

    // Night twinkling stars
    if (pal.isNight) {
      const starCoords: ReadonlyArray<[number, number, number]> = [
        [0.12, 0.14, 1.0],
        [0.27, 0.22, 0.7],
        [0.41, 0.11, 1.1],
        [0.58, 0.19, 0.8],
        [0.73, 0.13, 1.0],
        [0.86, 0.24, 0.9],
        [0.93, 0.12, 0.7],
      ];
      ctx.save();
      ctx.fillStyle = '#FFF9D6';
      for (let i = 0; i < starCoords.length; i++) {
        const sc = starCoords[i];
        if (!sc) continue;
        ctx.globalAlpha = 0.45 + 0.45 * Math.sin(t * 2.4 + i * 1.7);
        ctx.beginPath();
        ctx.arc(sc[0] * cssW, sc[1] * cssH, 2.2 * sc[2], 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Glowing Sun / Moon in upper-left (pre-rendered radial glow sprite, zero per-frame gradient)
    const skyOffset = offsetY > tileSize ? offsetY * 0.35 : offsetY;
    const sunX = offsetX + tileSize * 1.85;
    const sunY = skyOffset + tileSize * 1.95;
    const sunR = tileSize * 0.72;
    const haloR = sunR * (2.2 + 0.08 * Math.sin(t * 1.8));

    this.drawRadialGlow(ctx, sunX, sunY, haloR, pal.sunHalo, 'rgba(255, 249, 214, 0)', 0.14);

    ctx.fillStyle = pal.sunCore;
    ctx.beginPath();
    ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
    ctx.fill();

    if (pal.isNight) {
      // Cozy crescent bite
      ctx.fillStyle = pal.skyTop;
      ctx.beginPath();
      ctx.arc(sunX + sunR * 0.38, sunY - sunR * 0.14, sunR * 0.78, 0, Math.PI * 2);
      ctx.fill();
    }

    // Slowly drifting flat-bottom fluffy clouds (3 clouds matching mockup)
    const cloudSpecs: ReadonlyArray<[number, number, number, number]> = [
      [0.18, 0.16, 1.05, 0.008],
      [0.54, 0.13, 0.9, 0.006],
      [0.85, 0.18, 0.85, 0.007],
    ];
    for (const [baseFrac, yFrac, scale, speed] of cloudSpecs) {
      const wrap = ((baseFrac + t * speed) % 1.24) - 0.12;
      this.drawCloud(ctx, wrap * cssW, skyOffset + yFrac * vp.gridH, tileSize * scale, pal);
    }
  }

  private drawCloud(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    s: number,
    pal: ThemeProfile,
  ): void {
    const w = s * 2.1;
    const h = s * 0.68;
    const baseY = cy + h * 0.35;

    ctx.save();
    ctx.fillStyle = pal.cloudFill;
    ctx.beginPath();
    ctx.moveTo(cx - w * 0.45, baseY);
    ctx.arc(cx - w * 0.28, baseY - h * 0.2, h * 0.32, Math.PI * 0.5, Math.PI * 1.45);
    ctx.arc(cx - w * 0.04, baseY - h * 0.42, h * 0.48, Math.PI * 1.05, Math.PI * 1.92);
    ctx.arc(cx + w * 0.24, baseY - h * 0.24, h * 0.36, Math.PI * 1.2, Math.PI * 0.5);
    ctx.closePath();
    ctx.fill();

    // Soft underside flat rim
    ctx.fillStyle = pal.cloudShade;
    ctx.fillRect(cx - w * 0.42, baseY - h * 0.09, w * 0.84, h * 0.09);
    ctx.restore();
  }

  private isEarthTile(t: TileId | undefined): boolean {
    return t === TILE.GRASS || t === TILE.DIRT;
  }

  private getTile(stage: StageData, gx: number, gy: number): TileId {
    if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) return TILE.EMPTY;
    return (stage.tiles[tileIndex(gx, gy)] ?? TILE.EMPTY) as TileId;
  }

  private drawSideBleedTerrain(
    ctx: CanvasRenderingContext2D,
    vp: StageViewport,
    stage: StageData,
    pal: ThemeProfile,
  ): void {
    const { tileSize, offsetX, offsetY, gridW, gridH, cssW, cssH } = vp;
    const leftBleed = Math.max(0, offsetX) + 8;
    const rightBleed = Math.max(0, cssW - (offsetX + gridW)) + 8;
    const bottomBleed = Math.max(0, cssH - (offsetY + gridH)) + 8;
    const hasLeftMargin = offsetX > 0;
    const hasRightMargin = cssW - (offsetX + gridW) > 0;
    const hasBottomMargin = cssH - (offsetY + gridH) > 0;

    for (let gy = 0; gy < GRID_H; gy++) {
      const leftTile = this.getTile(stage, 0, gy);
      if (this.isEarthTile(leftTile)) {
        const leftHasD = gy === GRID_H - 1 ? true : this.isEarthTile(this.getTile(stage, 0, gy + 1));
        this.drawBleedSoilBlock(
          ctx,
          -leftBleed,
          gy * tileSize,
          leftBleed + 1.5,
          tileSize,
          leftTile === TILE.GRASS && !leftHasD,
          !leftHasD,
          gy,
          -1,
          pal,
        );
      } else if (leftTile === TILE.ICE && hasLeftMargin) {
        const leftHasD =
          gy === GRID_H - 1 || this.getTile(stage, 0, gy + 1) !== TILE.EMPTY;
        for (let bx = -1; (bx + 1) * tileSize > -leftBleed; bx--) {
          this.drawIceTile(ctx, bx * tileSize, gy * tileSize, tileSize, true, true, leftHasD);
        }
      } else if (leftTile === TILE.BRIDGE && hasLeftMargin) {
        for (let bx = -1; (bx + 1) * tileSize > -leftBleed; bx--) {
          this.drawBridgeTile(ctx, bx * tileSize, gy * tileSize, tileSize, pal);
        }
      }

      const rightTile = this.getTile(stage, GRID_W - 1, gy);
      if (this.isEarthTile(rightTile)) {
        const rightHasD =
          gy === GRID_H - 1 ? true : this.isEarthTile(this.getTile(stage, GRID_W - 1, gy + 1));
        this.drawBleedSoilBlock(
          ctx,
          GRID_W * tileSize - 1.5,
          gy * tileSize,
          rightBleed + 1.5,
          tileSize,
          rightTile === TILE.GRASS && !rightHasD,
          !rightHasD,
          gy,
          1,
          pal,
        );
      } else if (rightTile === TILE.ICE && hasRightMargin) {
        const rightHasD =
          gy === GRID_H - 1 || this.getTile(stage, GRID_W - 1, gy + 1) !== TILE.EMPTY;
        for (let bx = GRID_W; bx * tileSize < GRID_W * tileSize + rightBleed; bx++) {
          this.drawIceTile(ctx, bx * tileSize, gy * tileSize, tileSize, true, true, rightHasD);
        }
      } else if (rightTile === TILE.BRIDGE && hasRightMargin) {
        for (let bx = GRID_W; bx * tileSize < GRID_W * tileSize + rightBleed; bx++) {
          this.drawBridgeTile(ctx, bx * tileSize, gy * tileSize, tileSize, pal);
        }
      }
    }

    // Bottom soil bleed whenever taller viewports leave extra margin below row GRID_H - 1
    if (hasBottomMargin) {
      const botY = GRID_H * tileSize;
      const rimLw = Math.max(2, tileSize * 0.055);
      for (let gx = 0; gx < GRID_W; gx++) {
        const botTile = this.getTile(stage, gx, GRID_H - 1);
        if (!this.isEarthTile(botTile)) continue;
        const hasL = gx === 0 ? true : this.isEarthTile(this.getTile(stage, gx - 1, GRID_H - 1));
        const hasR =
          gx === GRID_W - 1 ? true : this.isEarthTile(this.getTile(stage, gx + 1, GRID_H - 1));
        const x = gx === 0 ? -leftBleed : gx * tileSize;
        const right =
          gx === GRID_W - 1
            ? GRID_W * tileSize + rightBleed
            : (gx + 1) * tileSize + (hasR ? 0.6 : 0);

        ctx.fillStyle = pal.soilMain;
        ctx.fillRect(x, botY - 1, right - x, bottomBleed + 2);

        if (!hasL || !hasR) {
          ctx.save();
          ctx.strokeStyle = pal.soilRim;
          ctx.lineWidth = rimLw;
          if (!hasL) {
            ctx.beginPath();
            ctx.moveTo(gx * tileSize + 1, botY - 1);
            ctx.lineTo(gx * tileSize + 1, botY + bottomBleed);
            ctx.stroke();
          }
          if (!hasR) {
            ctx.beginPath();
            ctx.moveTo((gx + 1) * tileSize - 1, botY - 1);
            ctx.lineTo((gx + 1) * tileSize - 1, botY + bottomBleed);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }
  }

  private drawBleedSoilBlock(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    isFloatingLedge: boolean,
    drawBottomRim: boolean,
    gy: number,
    sideSign: -1 | 1,
    pal: ThemeProfile,
  ): void {
    const soilH = isFloatingLedge ? h * 0.72 : h + 0.6;
    ctx.fillStyle = pal.soilMain;
    ctx.fillRect(x, y, w, soilH);

    // Continue subtle deterministic organic pebbles into the outer soil margin
    ctx.fillStyle = pal.soilPebble;
    const cols = Math.max(1, Math.ceil(w / h));
    for (let c = 0; c < cols; c++) {
      const cellX = sideSign < 0 ? -(c + 1) * h : (GRID_W + c) * h;
      const hash = ((c + 3) * 73 + gy * 131 + (sideSign < 0 ? 7 : 19)) & 15;
      const px = cellX + h * (0.3 + (hash % 4) * 0.12);
      if (px >= x && px <= x + w) {
        ctx.beginPath();
        ctx.ellipse(px, y + soilH * 0.62, h * 0.13, h * 0.08, 0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (drawBottomRim) {
      ctx.save();
      ctx.strokeStyle = pal.soilRim;
      ctx.lineWidth = Math.max(2, h * 0.055);
      ctx.beginPath();
      ctx.moveTo(x, y + soilH - 1);
      ctx.lineTo(x + w, y + soilH - 1);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawStaticTiles(
    ctx: CanvasRenderingContext2D,
    vp: StageViewport,
    stage: StageData,
    pal: ThemeProfile,
  ): void {
    const s = vp.tileSize;
    const leftBleed = Math.max(0, vp.offsetX) + 8;
    const rightBleed = Math.max(0, vp.cssW - (vp.offsetX + vp.gridW)) + 8;

    // Pass 1: Connected soil & grass islands (drawn per-tile with neighbor-aware rounded corners)
    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const tile = this.getTile(stage, gx, gy);
        if (tile === TILE.GRASS || tile === TILE.DIRT) {
          this.drawEarthTile(ctx, gx, gy, s, tile, stage, pal);
        }
      }
    }

    // Pass 2: Overhanging grass/snow caps on top of TILE.GRASS (grouped across horizontal runs, seamlessly bleeding to edges!)
    for (let gy = 0; gy < GRID_H; gy++) {
      let gx = 0;
      while (gx < GRID_W) {
        if (this.getTile(stage, gx, gy) !== TILE.GRASS) {
          gx++;
          continue;
        }
        const startX = gx;
        while (gx < GRID_W && this.getTile(stage, gx, gy) === TILE.GRASS) {
          gx++;
        }
        const endX = gx - 1;
        this.drawGrassCapRun(ctx, startX, endX, gy, s, leftBleed, rightBleed, pal);
      }
    }

    // Pass 3: Static Spikes (Icicles in Winter), Bridges, and Glassy Ice tiles (CRATE is drawn dynamically)
    for (let gy = 0; gy < GRID_H; gy++) {
      for (let gx = 0; gx < GRID_W; gx++) {
        const tile = this.getTile(stage, gx, gy);
        if (tile === TILE.SPIKE) {
          this.drawSpikeTile(ctx, gx * s, gy * s, s, pal);
        } else if (tile === TILE.BRIDGE) {
          this.drawBridgeTile(ctx, gx * s, gy * s, s, pal);
        } else if (tile === TILE.ICE) {
          const hasL = gx === 0 ? true : this.getTile(stage, gx - 1, gy) === TILE.ICE;
          const hasR = gx === GRID_W - 1 ? true : this.getTile(stage, gx + 1, gy) === TILE.ICE;
          const hasD =
            gy === GRID_H - 1 ||
            this.getTile(stage, gx, gy + 1) !== TILE.EMPTY;
          this.drawIceTile(ctx, gx * s, gy * s, s, hasL, hasR, hasD);
        }
      }
    }
  }

  private drawEarthTile(
    ctx: CanvasRenderingContext2D,
    gx: number,
    gy: number,
    s: number,
    tile: TileId,
    stage: StageData,
    pal: ThemeProfile,
  ): void {
    const x = gx * s;
    const y = gy * s;
    const hasL = gx === 0 ? true : this.isEarthTile(this.getTile(stage, gx - 1, gy));
    const hasR = gx === GRID_W - 1 ? true : this.isEarthTile(this.getTile(stage, gx + 1, gy));
    const hasU = gy > 0 && this.isEarthTile(this.getTile(stage, gx, gy - 1));
    const hasD = gy === GRID_H - 1 ? true : this.isEarthTile(this.getTile(stage, gx, gy + 1));

    const r = s * 0.24;
    const rTL = !hasL && !hasU ? r : 0;
    const rTR = !hasR && !hasU ? r : 0;
    const rBR = !hasR && !hasD ? r : 0;
    const rBL = !hasL && !hasD ? r : 0;

    // For floating grass ledges without dirt below, make soil body sleek & rounded
    const isFloatingLedge = tile === TILE.GRASS && !hasD;
    const h = isFloatingLedge ? s * 0.72 : s + 0.6;
    const w = s + (hasR ? 0.6 : 0);

    ctx.save();
    ctx.fillStyle = pal.soilMain;
    this.roundedRectPath(ctx, x, y, w, h, rTL, rTR, rBR, rBL);
    ctx.fill();

    // Subtle organic pebbles inside soil (deterministic from gx, gy)
    const hash = (gx * 73 + gy * 131) & 15;
    ctx.fillStyle = pal.soilPebble;
    ctx.beginPath();
    ctx.ellipse(
      x + s * (0.28 + (hash % 4) * 0.12),
      y + h * 0.62,
      s * 0.13,
      s * 0.08,
      0.2,
      0,
      Math.PI * 2,
    );
    ctx.fill();
    if (!isFloatingLedge) {
      ctx.beginPath();
      ctx.ellipse(
        x + s * (0.68 - (hash % 3) * 0.1),
        y + h * 0.34,
        s * 0.09,
        s * 0.06,
        -0.3,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // Exposed outer borders in warm soil rim ink
    ctx.strokeStyle = pal.soilRim;
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (!hasL) {
      ctx.beginPath();
      ctx.moveTo(x + 1, y + (tile === TILE.GRASS ? s * 0.28 : rTL));
      ctx.lineTo(x + 1, y + h - rBL);
      ctx.stroke();
    }
    if (!hasR) {
      ctx.beginPath();
      ctx.moveTo(x + s - 1, y + (tile === TILE.GRASS ? s * 0.28 : rTR));
      ctx.lineTo(x + s - 1, y + h - rBR);
      ctx.stroke();
    }
    if (!hasD) {
      ctx.beginPath();
      ctx.moveTo(x + rBL, y + h - 1);
      ctx.lineTo(x + s - rBR, y + h - 1);
      ctx.stroke();
    }
    // Rounded corner arcs on floating bottoms
    if (rBL > 0) {
      ctx.beginPath();
      ctx.arc(x + rBL + 1, y + h - rBL - 1, rBL, Math.PI * 0.5, Math.PI);
      ctx.stroke();
    }
    if (rBR > 0) {
      ctx.beginPath();
      ctx.arc(x + s - rBR - 1, y + h - rBR - 1, rBR, 0, Math.PI * 0.5);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawGrassCapRun(
    ctx: CanvasRenderingContext2D,
    startX: number,
    endX: number,
    gy: number,
    s: number,
    leftBleed: number,
    rightBleed: number,
    pal: ThemeProfile,
  ): void {
    const extendsLeft = startX === 0;
    const extendsRight = endX === GRID_W - 1;
    const overhang = s * 0.08;
    const x = extendsLeft ? -leftBleed : startX * s - overhang;
    const right = extendsRight ? GRID_W * s + rightBleed : (endX + 1) * s + overhang;
    const w = right - x;
    const y = gy * s - s * 0.02;
    const capH = s * 0.36;
    const rad = capH * 0.48;
    const rL = extendsLeft ? 0 : rad;
    const rR = extendsRight ? 0 : rad;

    ctx.save();
    // Main bright-green / crisp-snow overhanging cap (seamless into side bleed at outer edges)
    ctx.fillStyle = pal.grassMain;
    this.roundedRectPath(ctx, x, y, w, capH, rL, rR, rR, rL);
    ctx.fill();

    // Top bright highlight band
    const hiX = extendsLeft ? x : x + rad * 0.45;
    const hiRight = extendsRight ? right : right - rad * 0.45;
    const hiW = Math.max(4, hiRight - hiX);
    ctx.fillStyle = pal.grassHi;
    this.roundedRectPath(
      ctx,
      hiX,
      y + capH * 0.14,
      hiW,
      capH * 0.34,
      rL * 0.4,
      rR * 0.4,
      rR * 0.4,
      rL * 0.4,
    );
    ctx.fill();

    // Crisp white specular pill glint inside the playable run
    const glintX = extendsLeft ? startX * s + s * 0.16 : x + rad * 0.65;
    const runPixelW = (endX - startX + 1) * s;
    const glintW = Math.min(s * 0.52, runPixelW * 0.28);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
    this.roundedRectPath(
      ctx,
      glintX,
      y + capH * 0.18,
      glintW,
      capH * 0.2,
      capH * 0.1,
      capH * 0.1,
      capH * 0.1,
      capH * 0.1,
    );
    ctx.fill();

    // Tinted dark-green / icy-blue outline
    ctx.strokeStyle = pal.grassRim;
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.lineJoin = 'round';
    this.roundedRectPath(ctx, x, y, w, capH, rL, rR, rR, rL);
    ctx.stroke();
    ctx.restore();
  }

  private drawCrateTile(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    s: number,
    crumbleState: number,
    t: number,
    pal: ThemeProfile,
  ): void {
    ctx.save();
    if (crumbleState === 2) {
      // Gone — show friendly dotted regeneration outline so kids know it pops back!
      ctx.strokeStyle = pal.isWinter ? 'rgba(84, 152, 198, 0.48)' : 'rgba(122, 75, 36, 0.38)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 4]);
      this.roundedRectPath(ctx, x + 3, y + 3, s - 6, s - 6, s * 0.16, s * 0.16, s * 0.16, s * 0.16);
      ctx.stroke();
      ctx.restore();
      return;
    }

    let jx = 0;
    let jy = 0;
    if (crumbleState === 1) {
      jx = Math.sin(t * 70) * s * 0.07;
      jy = Math.cos(t * 62) * s * 0.04;
    }

    const pad = s * 0.05;
    const rx = x + pad + jx;
    const ry = y + pad + jy;
    const rw = s - pad * 2;
    const rh = s - pad * 2;
    const rad = s * 0.16;

    if (pal.isWinter) {
      // Winter theme: Cracking Thin Ice floe
      ctx.fillStyle = '#B8ECFF';
      this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
      ctx.fill();

      const inset = s * 0.12;
      ctx.fillStyle = '#8CD8F8';
      this.roundedRectPath(
        ctx,
        rx + inset,
        ry + inset,
        rw - inset * 2,
        rh - inset * 2,
        rad * 0.4,
        rad * 0.4,
        rad * 0.4,
        rad * 0.4,
      );
      ctx.fill();

      // Crisp frost highlight strip
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fillRect(rx + s * 0.12, ry + s * 0.08, rw * 0.44, s * 0.08);

      // Jagged fracture crack lines across the ice floe
      ctx.strokeStyle = crumbleState === 1 ? '#1A4B70' : '#2C6F9A';
      ctx.lineWidth = Math.max(1.8, s * 0.048);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(rx + rw * 0.22, ry + rh * 0.18);
      ctx.lineTo(rx + rw * 0.48, ry + rh * 0.46);
      ctx.lineTo(rx + rw * 0.36, ry + rh * 0.62);
      ctx.lineTo(rx + rw * 0.72, ry + rh * 0.82);
      ctx.moveTo(rx + rw * 0.48, ry + rh * 0.46);
      ctx.lineTo(rx + rw * 0.76, ry + rh * 0.32);
      ctx.stroke();

      // Outline
      ctx.strokeStyle = '#2A6B94';
      ctx.lineWidth = Math.max(2, s * 0.055);
      this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Outer wooden frame
    ctx.fillStyle = '#E0A25E';
    this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
    ctx.fill();

    // Inner recessed wood face
    const inset = s * 0.14;
    ctx.fillStyle = '#C98541';
    this.roundedRectPath(
      ctx,
      rx + inset,
      ry + inset,
      rw - inset * 2,
      rh - inset * 2,
      rad * 0.4,
      rad * 0.4,
      rad * 0.4,
      rad * 0.4,
    );
    ctx.fill();

    // Diagonal cross brace
    ctx.strokeStyle = '#EBB778';
    ctx.lineWidth = Math.max(3, s * 0.11);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(rx + inset + 2, ry + inset + 2);
    ctx.lineTo(rx + rw - inset - 2, ry + rh - inset - 2);
    ctx.stroke();

    // Specular glint
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.fillRect(rx + s * 0.12, ry + s * 0.07, rw * 0.36, s * 0.07);

    // Outline
    ctx.strokeStyle = '#7A4B24';
    ctx.lineWidth = Math.max(2, s * 0.055);
    this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
    ctx.stroke();
    ctx.restore();
  }

  private drawSpikeTile(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    s: number,
    pal: ThemeProfile,
  ): void {
    ctx.save();
    const baseY = y + s - s * 0.12;
    const tipY = y + s * 0.24;
    const count = 3;
    const w = s / count;

    const spikeFill = pal.isWinter ? '#5EA5E6' : '#8B52B8';
    const spikeHi = pal.isWinter ? '#BBE8FF' : '#B77CE6';
    const spikeStroke = pal.isWinter ? '#234B7A' : '#4E2A6E';

    // 3 plump rounded cartoon spikes (icicles in Winter, berry-purple in Classic)
    for (let i = 0; i < count; i++) {
      const sx = x + i * w;
      const cx = sx + w * 0.5;
      ctx.fillStyle = spikeFill;
      ctx.beginPath();
      ctx.moveTo(sx + w * 0.08, baseY);
      ctx.quadraticCurveTo(cx, tipY - s * 0.06, sx + w * 0.92, baseY);
      ctx.closePath();
      ctx.fill();

      // Lighter highlight facet
      ctx.fillStyle = spikeHi;
      ctx.beginPath();
      ctx.moveTo(sx + w * 0.2, baseY - 2);
      ctx.quadraticCurveTo(cx - w * 0.05, tipY + s * 0.04, cx, baseY - 2);
      ctx.closePath();
      ctx.fill();

      // Outline
      ctx.strokeStyle = spikeStroke;
      ctx.lineWidth = Math.max(1.8, s * 0.05);
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(sx + w * 0.08, baseY);
      ctx.quadraticCurveTo(cx, tipY - s * 0.06, sx + w * 0.92, baseY);
      ctx.closePath();
      ctx.stroke();
    }

    // Neat slate base bar
    ctx.fillStyle = pal.isWinter ? '#334E6B' : '#3A4352';
    this.roundedRectPath(ctx, x + 2, baseY - s * 0.04, s - 4, s * 0.15, 4, 4, 4, 4);
    ctx.fill();
    ctx.restore();
  }

  private drawBridgeTile(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    s: number,
    pal: ThemeProfile,
  ): void {
    ctx.save();
    const h = s * 0.3;
    const rad = h * 0.42;

    // Warm wooden plank deck at top of tile (snow-dusted highlight in Winter)
    ctx.fillStyle = pal.isWinter ? '#C58A52' : '#D99B52';
    this.roundedRectPath(ctx, x + 1, y + 1, s - 2, h, rad, rad, rad, rad);
    ctx.fill();

    // Top highlight (frosty snow dusting in Winter)
    ctx.fillStyle = pal.isWinter ? '#F4FBFF' : '#F2C17D';
    ctx.fillRect(x + rad, y + 2.5, Math.max(4, s - rad * 2), h * 0.32);

    // Plank seam divider
    ctx.strokeStyle = pal.isWinter ? '#5A3A29' : '#7A4B24';
    ctx.lineWidth = Math.max(1.8, s * 0.05);
    this.roundedRectPath(ctx, x + 1, y + 1, s - 2, h, rad, rad, rad, rad);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + s * 0.5, y + 2);
    ctx.lineTo(x + s * 0.5, y + h);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Faceted chamfered glassy Ice block (`TILE.ICE = 8`, works in any theme):
   * Glacial cyan `#7AD7F7`, 3 crisp white diagonal glass-sheen slashes (`///`),
   * and tiny icicle teeth along exposed bottom edges (`!hasD`).
   */
  private drawIceTile(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    s: number,
    hasL: boolean,
    hasR: boolean,
    hasD: boolean,
  ): void {
    ctx.save();
    const r = s * 0.18;
    const rTL = hasL ? 0 : r;
    const rTR = hasR ? 0 : r;
    const rBR = hasR ? 0 : r * 0.85;
    const rBL = hasL ? 0 : r * 0.85;
    const w = s + (hasR ? 0.6 : 0);
    const h = s + 0.4;

    // Main glacial cyan body
    ctx.fillStyle = '#7AD7F7';
    this.roundedRectPath(ctx, x, y, w, h, rTL, rTR, rBR, rBL);
    ctx.fill();

    // Top bright crystal chamfer bevel
    ctx.fillStyle = '#C7F2FF';
    this.roundedRectPath(
      ctx,
      x + (hasL ? 0 : s * 0.05),
      y + s * 0.04,
      w - (hasL ? 0 : s * 0.05) - (hasR ? 0 : s * 0.05),
      s * 0.24,
      rTL * 0.6,
      rTR * 0.6,
      2,
      2,
    );
    ctx.fill();

    // Lower glacial shadow facet
    ctx.fillStyle = '#4FB5E0';
    this.roundedRectPath(
      ctx,
      x + (hasL ? 0 : s * 0.04),
      y + s * 0.72,
      w - (hasL ? 0 : s * 0.04) - (hasR ? 0 : s * 0.04),
      s * 0.24,
      2,
      2,
      rBR * 0.6,
      rBL * 0.6,
    );
    ctx.fill();

    // 3 crisp white diagonal glass-sheen slashes (///) — geometry bounded strictly inside tile (zero clip)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.86)';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, s * 0.065);
    ctx.beginPath();
    ctx.moveTo(x + s * 0.16, y + s * 0.44);
    ctx.lineTo(x + s * 0.44, y + s * 0.16);
    ctx.moveTo(x + s * 0.34, y + s * 0.74);
    ctx.lineTo(x + s * 0.76, y + s * 0.24);
    ctx.stroke();

    ctx.lineWidth = Math.max(1.5, s * 0.042);
    ctx.beginPath();
    ctx.moveTo(x + s * 0.64, y + s * 0.78);
    ctx.lineTo(x + s * 0.86, y + s * 0.52);
    ctx.stroke();

    // Crisp outer crystal border (skipping shared horizontal seams for smooth ice ponds)
    ctx.strokeStyle = '#1E5F8A';
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x + (hasL ? 0 : rTL), y + 1);
    ctx.lineTo(x + s - (hasR ? 0 : rTR), y + 1);
    ctx.moveTo(x + (hasL ? 0 : rBL), y + s - 1);
    ctx.lineTo(x + s - (hasR ? 0 : rBR), y + s - 1);
    if (!hasL) {
      ctx.moveTo(x + 1, y + rTL);
      ctx.lineTo(x + 1, y + s - rBL);
    }
    if (!hasR) {
      ctx.moveTo(x + s - 1, y + rTR);
      ctx.lineTo(x + s - 1, y + s - rBR);
    }
    ctx.stroke();

    // Tiny icicle teeth hanging off exposed bottom edge (!hasD)
    if (!hasD) {
      const teeth: ReadonlyArray<[number, number, number]> = [
        [0.2, 0.14, 0.22],
        [0.5, 0.16, 0.28],
        [0.8, 0.13, 0.19],
      ];
      for (const [fx, fw, fh] of teeth) {
        const tx = x + s * fx;
        const tw = s * fw;
        const th = s * fh;
        ctx.fillStyle = '#B8EEFF';
        ctx.strokeStyle = '#1E5F8A';
        ctx.lineWidth = Math.max(1.4, s * 0.038);
        ctx.beginPath();
        ctx.moveTo(tx - tw * 0.5, y + s - 1);
        ctx.lineTo(tx, y + s + th);
        ctx.lineTo(tx + tw * 0.5, y + s - 1);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawMovers(
    ctx: CanvasRenderingContext2D,
    s: number,
    movers: readonly MoverState[],
    prevMovers?: RenderPrevSnapshot['movers'],
    alpha = 1,
  ): void {
    for (let i = 0; i < movers.length; i++) {
      const m = movers[i]!;
      const pm = prevMovers && i < prevMovers.length ? prevMovers[i] : undefined;
      const pos = pm
        ? this.resolveInterpolatedPos(m.x, m.y, pm.x, pm.y, alpha)
        : { x: m.x, y: m.y };

      ctx.save();
      // Subtle dotted track rail showing motion path
      ctx.strokeStyle = 'rgba(36, 48, 63, 0.22)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([4, 6]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (m.axis === 0) {
        ctx.moveTo((m.gx - 1.5 + 0.5) * s, (m.gy + 0.3) * s);
        ctx.lineTo((m.gx + 1.5 + 0.5) * s, (m.gy + 0.3) * s);
      } else {
        ctx.moveTo((m.gx + 0.5) * s, (m.gy - 1.5 + 0.3) * s);
        ctx.lineTo((m.gx + 0.5) * s, (m.gy + 1.5 + 0.3) * s);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Chunky toy moving platform
      const px = pos.x * s + 1;
      const py = pos.y * s + 1;
      const pw = s - 2;
      const ph = s * 0.52;
      const rad = ph * 0.42;

      ctx.fillStyle = '#FF9F43';
      this.roundedRectPath(ctx, px, py, pw, ph, rad, rad, rad, rad);
      ctx.fill();

      ctx.fillStyle = '#FFD08A';
      this.roundedRectPath(
        ctx,
        px + 4,
        py + 3,
        pw - 8,
        ph * 0.34,
        rad * 0.4,
        rad * 0.4,
        rad * 0.4,
        rad * 0.4,
      );
      ctx.fill();

      ctx.strokeStyle = '#A85814';
      ctx.lineWidth = Math.max(2, s * 0.055);
      this.roundedRectPath(ctx, px, py, pw, ph, rad, rad, rad, rad);
      ctx.stroke();

      // Tiny direction arrow dot in center
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(px + pw * 0.5, py + ph * 0.52, s * 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawEditStarTethers(
    ctx: CanvasRenderingContext2D,
    s: number,
    stage: StageData,
    t: number,
  ): void {
    const lockedCrown = stage.actors.find((a) => a.kind === ACTOR.CROWN && a.param === 1);
    if (!lockedCrown) return;

    const crownX = (lockedCrown.gx + 0.5) * s;
    const crownY = (lockedCrown.gy + 0.5) * s;

    ctx.save();
    for (const a of stage.actors) {
      if (a.kind !== ACTOR.STAR) continue;
      const sx = (a.gx + 0.5) * s;
      const sy = (a.gy + 0.5) * s;
      const mx = (sx + crownX) * 0.5;
      const my = (sy + crownY) * 0.5 - Math.min(s * 0.75, Math.hypot(crownX - sx, crownY - sy) * 0.14);

      // Soft cream backing dash for clarity across light/dark skies
      ctx.strokeStyle = 'rgba(255, 251, 242, 0.58)';
      ctx.lineWidth = Math.max(3.5, s * 0.095);
      ctx.lineCap = 'round';
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -t * 16;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(mx, my, crownX, crownY);
      ctx.stroke();

      // Golden animated tether dash flowing Star -> Locked Crown
      ctx.strokeStyle = 'rgba(235, 165, 24, 0.85)';
      ctx.lineWidth = Math.max(2, s * 0.055);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(mx, my, crownX, crownY);
      ctx.stroke();

      // Tiny golden endpoint anchor pip on the Star
      ctx.setLineDash([]);
      ctx.fillStyle = '#FFD43B';
      ctx.strokeStyle = '#995E0E';
      ctx.lineWidth = Math.max(1.4, s * 0.035);
      ctx.beginPath();
      ctx.arc(sx, sy, s * 0.085, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawEditSwitchTethers(
    ctx: CanvasRenderingContext2D,
    s: number,
    stage: StageData,
    t: number,
  ): void {
    const switches = stage.actors.filter((a) => a.kind === ACTOR.SWITCH);
    const gates = stage.actors.filter((a) => a.kind === ACTOR.GATE);
    if (switches.length === 0 || gates.length === 0) return;

    ctx.save();
    for (const sw of switches) {
      const sx = (sw.gx + 0.5) * s;
      const sy = (sw.gy + 0.72) * s;
      for (const gate of gates) {
        const cells = getGateFootprint(gate.gx, gate.gy, gate.param);
        if (cells.length === 0) continue;
        let sumX = 0;
        let sumY = 0;
        for (const c of cells) {
          sumX += c.gx + 0.5;
          sumY += c.gy + 0.5;
        }
        const gx = (sumX / cells.length) * s;
        const gy = (sumY / cells.length) * s;
        const mx = (sx + gx) * 0.5;
        const my = (sy + gy) * 0.5 - Math.min(s * 0.85, Math.hypot(gx - sx, gy - sy) * 0.16);

        // Soft cream backing dash for legibility over every sky & terrain theme
        ctx.strokeStyle = 'rgba(255, 251, 242, 0.58)';
        ctx.lineWidth = Math.max(3.5, s * 0.095);
        ctx.lineCap = 'round';
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -t * 16;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(mx, my, gx, gy);
        ctx.stroke();

        // Sky-teal animated tether dash flowing Switch -> Gate
        ctx.strokeStyle = 'rgba(41, 182, 201, 0.88)';
        ctx.lineWidth = Math.max(2, s * 0.055);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(mx, my, gx, gy);
        ctx.stroke();
      }

      // Crisp sky-teal anchor pip on the Switch
      ctx.setLineDash([]);
      ctx.fillStyle = '#3FA9F5';
      ctx.strokeStyle = '#1E5585';
      ctx.lineWidth = Math.max(1.4, s * 0.035);
      ctx.beginPath();
      ctx.arc(sx, sy, s * 0.085, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawEntities(
    ctx: CanvasRenderingContext2D,
    s: number,
    entities: readonly EntityState[],
    t: number,
    mode: 'play' | 'edit',
    coinsCollected: number,
    coinsTotal: number,
    switchOn: boolean,
    pressureHeld: boolean,
    pal: ThemeProfile,
    prevCritters?: RenderPrevSnapshot['critters'],
    alpha = 1,
  ): void {
    // Pass 1: Gates & Drawbridges underneath critters/switches/collectibles
    for (const ent of entities) {
      if (ent.kind === ACTOR.GATE && ent.active) {
        this.drawGate(ctx, s, ent.gx, ent.gy, ent.param, switchOn, mode, t, pal.isWinter);
      }
    }

    // Pass 2: All remaining stage actors
    let critterIdx = 0;
    for (const ent of entities) {
      const cx = (ent.x + 0.5) * s;
      const cy = (ent.y + 0.5) * s;

      switch (ent.kind) {
        case ACTOR.SHROOM:
          this.drawShroom(ctx, cx, (ent.y + 1) * s, s);
          break;
        case ACTOR.FLOWER:
          this.drawFlower(ctx, cx, (ent.y + 1) * s, s, t + ent.gx);
          break;
        case ACTOR.SWITCH:
          this.drawSwitch(
            ctx,
            cx,
            (ent.y + 1) * s,
            s,
            ent.param,
            switchOn,
            pressureHeld,
            ent.animTicks,
            mode,
            t,
          );
          break;
        case ACTOR.SPRING:
          this.drawSpring(ctx, cx, (ent.y + 1) * s, s, ent.animTicks, ent.param);
          break;
        case ACTOR.PORTAL_A:
          this.drawPortal(ctx, cx, cy, s, '#2E8BE6', '#8AD8FF', t);
          break;
        case ACTOR.PORTAL_B:
          this.drawPortal(ctx, cx, cy, s, '#EA5B44', '#FFB385', -t * 1.1);
          break;
        case ACTOR.STAR:
          if (ent.active) {
            this.drawStar(ctx, cx, cy + Math.sin(t * 3.4 + ent.gx) * s * 0.08, s, t);
          }
          break;
        case ACTOR.CHILI:
          this.drawChili(
            ctx,
            cx,
            cy + Math.sin(t * 3.8 + ent.gx) * s * 0.07,
            s,
            ent.active ? 1 : 0.28,
          );
          break;
        case ACTOR.CRITTER: {
          const prevC =
            prevCritters && critterIdx < prevCritters.length ? prevCritters[critterIdx] : undefined;
          critterIdx++;
          if (ent.active) {
            const pos =
              prevC && prevC.alive === ent.active
                ? this.resolveInterpolatedPos(ent.x, ent.y, prevC.x, prevC.y, alpha)
                : { x: ent.x, y: ent.y };
            this.drawCritter(
              ctx,
              (pos.x + 0.5) * s,
              (pos.y + 1) * s,
              s,
              ent.param,
              ent.vx,
              ent.animTicks,
              mode,
              t,
              ent.id,
            );
          }
          break;
        }
        case ACTOR.CROWN:
          if (ent.active) {
            const isStarLocked =
              ent.param === 1 &&
              (mode === 'edit' || (coinsTotal > 0 && coinsCollected < coinsTotal));
            this.drawCrown(
              ctx,
              cx,
              cy + Math.sin(t * 3.0) * s * 0.09,
              s,
              t,
              isStarLocked,
              ent.animTicks,
              mode === 'play' ? coinsCollected : 0,
              mode === 'play' ? coinsTotal : 0,
            );
          }
          break;
        default:
          break;
      }
    }
  }

  private drawShroom(ctx: CanvasRenderingContext2D, cx: number, bottomY: number, s: number): void {
    ctx.save();
    // Cream stem
    ctx.fillStyle = '#FFF4DE';
    ctx.strokeStyle = '#5E3828';
    ctx.lineWidth = Math.max(1.8, s * 0.048);
    this.roundedRectPath(ctx, cx - s * 0.14, bottomY - s * 0.34, s * 0.28, s * 0.34, 4, 4, 3, 3);
    ctx.fill();
    ctx.stroke();

    // Red spotted dome cap
    ctx.fillStyle = '#EE4D3A';
    ctx.beginPath();
    ctx.arc(cx, bottomY - s * 0.28, s * 0.28, Math.PI, 0);
    ctx.closePath();
    ctx.fill();

    // White polka dots
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(cx - s * 0.1, bottomY - s * 0.4, s * 0.055, 0, Math.PI * 2);
    ctx.arc(cx + s * 0.1, bottomY - s * 0.37, s * 0.045, 0, Math.PI * 2);
    ctx.fill();

    // Cap outline
    ctx.beginPath();
    ctx.arc(cx, bottomY - s * 0.28, s * 0.28, Math.PI, 0);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  private drawFlower(
    ctx: CanvasRenderingContext2D,
    cx: number,
    bottomY: number,
    s: number,
    t: number,
  ): void {
    ctx.save();
    const sway = Math.sin(t * 2.6) * s * 0.04;
    const headX = cx + sway;
    const headY = bottomY - s * 0.34;

    // Green stem
    ctx.strokeStyle = '#2B9A4A';
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, bottomY - 1);
    ctx.quadraticCurveTo(cx + sway * 0.5, bottomY - s * 0.18, headX, headY);
    ctx.stroke();

    // 5 crisp white petals
    ctx.fillStyle = '#FFFFFF';
    for (let i = 0; i < 5; i++) {
      const a = (Math.PI * 2 * i) / 5;
      ctx.beginPath();
      ctx.arc(
        headX + Math.cos(a) * s * 0.085,
        headY + Math.sin(a) * s * 0.085,
        s * 0.065,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // Sunny golden center
    ctx.fillStyle = '#FFC933';
    ctx.beginPath();
    ctx.arc(headX, headY, s * 0.068, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawSpring(
    ctx: CanvasRenderingContext2D,
    cx: number,
    bottomY: number,
    s: number,
    animTicks: number,
    param = 0,
  ): void {
    ctx.save();
    // 3-Phase elastic recoil (animTicks 18 -> 0):
    // 18..15 snappy squash, 14..10 tall pop overshoot + pop lines, 9..1 damped wobble
    let stretchY = 1.0;
    let widthScale = 1.0;
    let showPopLines = false;
    if (animTicks >= 15) {
      // Phase 1: Snappy compression squash (18 -> 15)
      const squashFactor = animTicks === 18 ? 0.66 : animTicks >= 16 ? 0.56 : 0.62;
      stretchY = squashFactor;
      widthScale = 1.0 + (1.0 - squashFactor) * 0.42;
    } else if (animTicks >= 10) {
      // Phase 2: Tall pop overshoot (14 -> 10)
      const popT = (animTicks - 10) / 4; // 1 -> 0
      const peak = Math.sin((1 - popT * 0.75) * Math.PI * 0.65);
      stretchY = 1.18 + peak * 0.24; // peaks at 1.42
      widthScale = 1.0 - (stretchY - 1.0) * 0.28;
      showPopLines = true;
    } else if (animTicks > 0) {
      // Phase 3: Damped elastic wobble (+/- 24%)
      const decay = animTicks / 9;
      stretchY = 1.0 + Math.sin(decay * Math.PI * 2.5) * 0.24 * decay;
      widthScale = 1.0 - (stretchY - 1.0) * 0.26;
    }

    const mode = (param | 0) & 0x0f;
    const tiltRad = mode === 1 ? (22 * Math.PI) / 180 : mode === 2 ? (-22 * Math.PI) / 180 : 0;

    const baseW = s * 0.78;
    const baseH = s * 0.16;
    const coilBottom = bottomY - baseH + 1;
    const coilH = s * 0.46 * stretchY;
    const capH = s * 0.22;
    const capY = coilBottom - coilH - capH + 2;
    const capW = s * 0.86 * widthScale;
    const ink = '#2D3548';

    // Tilted coil + red bumper (pivots cleanly at top of flat slate base)
    ctx.save();
    if (tiltRad !== 0) {
      ctx.translate(cx, coilBottom);
      ctx.rotate(tiltRad);
      ctx.translate(-cx, -coilBottom);
    }

    // Yellow zig-zag coil
    const zigW = s * 0.26 * widthScale;
    const pts: ReadonlyArray<[number, number]> = [
      [cx - zigW, coilBottom],
      [cx + zigW, coilBottom - coilH * 0.33],
      [cx - zigW, coilBottom - coilH * 0.66],
      [cx + zigW, coilBottom - coilH],
    ];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Dark outline behind coil
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(5.5, s * 0.18);
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();

    // Bright yellow coil fill
    ctx.strokeStyle = '#F7C62E';
    ctx.lineWidth = Math.max(3.2, s * 0.11);
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.stroke();

    // Chunky red bumper top cap
    ctx.fillStyle = '#EE4D3A';
    ctx.strokeStyle = '#8C2318';
    ctx.lineWidth = Math.max(2, s * 0.055);
    this.roundedRectPath(
      ctx,
      cx - capW * 0.5,
      capY,
      capW,
      capH,
      capH * 0.48,
      capH * 0.48,
      capH * 0.4,
      capH * 0.4,
    );
    ctx.fill();
    ctx.stroke();

    if (tiltRad !== 0) {
      // Crisp white launch-direction chevron centered on angled bumper
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2.2, s * 0.06);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.11, capY + capH * 0.68);
      ctx.lineTo(cx, capY + capH * 0.28);
      ctx.lineTo(cx + s * 0.11, capY + capH * 0.68);
      ctx.stroke();
    } else {
      // Glossy white specular pill on upright bumper
      ctx.fillStyle = 'rgba(255, 255, 255, 0.62)';
      this.roundedRectPath(
        ctx,
        cx - capW * 0.34,
        capY + capH * 0.18,
        capW * 0.44,
        capH * 0.25,
        capH * 0.12,
        capH * 0.12,
        capH * 0.12,
        capH * 0.12,
      );
      ctx.fill();
    }

    // 3 crisp white radial bounce-pop lines during Phase 2 overshoot!
    if (showPopLines) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.lineWidth = Math.max(2.2, s * 0.058);
      const popOffsets: ReadonlyArray<[number, number, number, number]> = [
        [-0.36, -0.14, -0.54, -0.34],
        [0, -0.22, 0, -0.46],
        [0.36, -0.14, 0.54, -0.34],
      ];
      for (const [x1, y1, x2, y2] of popOffsets) {
        ctx.beginPath();
        ctx.moveTo(cx + x1 * s, capY + y1 * s);
        ctx.lineTo(cx + x2 * s, capY + y2 * s);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Flat slate base stays anchored on the ground
    ctx.fillStyle = '#3A4352';
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(2, s * 0.05);
    this.roundedRectPath(ctx, cx - baseW * 0.5, bottomY - baseH, baseW, baseH, 5, 5, 4, 4);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private drawSwitch(
    ctx: CanvasRenderingContext2D,
    cx: number,
    bottomY: number,
    s: number,
    param: number,
    switchOn: boolean,
    pressureHeld: boolean,
    animTicks: number,
    mode: 'play' | 'edit',
    t: number,
  ): void {
    ctx.save();
    const isPressure = (param & 1) !== 0;
    const isActive = mode === 'play' && (isPressure ? pressureHeld || switchOn : switchOn);
    const lw = Math.max(2, s * 0.055);
    const ink = '#2D3548';

    if (isPressure) {
      // Pressure-Hold Pad: wide flat cobalt pad (OFF) -> flush emerald pad w/ pulse ring (ON)
      const baseW = s * 0.9;
      const baseH = s * 0.16;
      const baseY = bottomY - baseH;
      const padW = s * 0.72;
      const padH = isActive ? s * 0.1 : s * 0.2;
      const padY = baseY - padH + s * 0.03;

      if (isActive) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 7.5);
        ctx.strokeStyle = `rgba(48, 197, 103, ${(0.42 + pulse * 0.35).toFixed(2)})`;
        ctx.lineWidth = Math.max(2, s * 0.055);
        ctx.beginPath();
        ctx.ellipse(cx, padY + padH * 0.4, s * (0.44 + pulse * 0.07), s * 0.14, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Active/inactive pressure plate top
      ctx.fillStyle = isActive ? '#30C567' : '#3FA9F5';
      ctx.strokeStyle = isActive ? '#1B6B38' : '#1E5585';
      ctx.lineWidth = lw;
      this.roundedRectPath(ctx, cx - padW * 0.5, padY, padW, padH, s * 0.08, s * 0.08, 3, 3);
      ctx.fill();
      ctx.stroke();

      // Top highlight pill
      ctx.fillStyle = isActive ? '#85F0AA' : '#9AD8FF';
      this.roundedRectPath(
        ctx,
        cx - padW * 0.36,
        padY + padH * 0.18,
        padW * 0.55,
        Math.max(2.2, padH * 0.24),
        3,
        3,
        3,
        3,
      );
      ctx.fill();

      // Subtle downward chevron cue when unpressed (CVD-safe shape cue)
      if (!isActive) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(1.8, s * 0.048);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.09, padY + padH * 0.42);
        ctx.lineTo(cx, padY + padH * 0.72);
        ctx.lineTo(cx + s * 0.09, padY + padH * 0.42);
        ctx.stroke();
      }

      // Slate tray base + side metallic rivets
      ctx.fillStyle = '#4C5D73';
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw;
      this.roundedRectPath(ctx, cx - baseW * 0.5, baseY, baseW, baseH, 5, 5, 4, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#CBD8E6';
      ctx.beginPath();
      ctx.arc(cx - baseW * 0.38, baseY + baseH * 0.52, s * 0.036, 0, Math.PI * 2);
      ctx.arc(cx + baseW * 0.38, baseY + baseH * 0.52, s * 0.036, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Toggle Dome Switch: tall coral dome (OFF) -> half-depressed glowing emerald dome (ON)
      const baseW = s * 0.82;
      const baseH = s * 0.2;
      const baseY = bottomY - baseH;
      const domeRx = s * 0.29;
      const domeRy = isActive ? s * 0.19 : s * 0.34;
      const domeBaseY = baseY + s * 0.03;

      if (isActive) {
        const glowR = s * (0.56 + 0.05 * Math.sin(t * 5));
        this.drawRadialGlow(
          ctx,
          cx,
          domeBaseY - domeRy * 0.4,
          glowR,
          'rgba(48, 197, 103, 0.46)',
          'rgba(48, 197, 103, 0)',
          0.11,
        );
      }

      // Click pulse ring on recent flip
      if (animTicks > 0) {
        const p = 1 - Math.min(1, animTicks / 14);
        ctx.strokeStyle = isActive
          ? `rgba(48, 197, 103, ${(0.75 * (1 - p)).toFixed(2)})`
          : `rgba(238, 77, 58, ${(0.75 * (1 - p)).toFixed(2)})`;
        ctx.lineWidth = Math.max(2, s * 0.055);
        ctx.beginPath();
        ctx.arc(cx, domeBaseY - domeRy * 0.5, s * (0.28 + p * 0.32), Math.PI, 0);
        ctx.stroke();
      }

      // Dome body
      ctx.fillStyle = isActive ? '#30C567' : '#EE4D3A';
      ctx.strokeStyle = isActive ? '#1B6B38' : '#8C2318';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.ellipse(cx, domeBaseY, domeRx, domeRy, 0, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glossy specular highlight arc on dome
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = Math.max(2, s * 0.052);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.ellipse(cx, domeBaseY, domeRx * 0.68, domeRy * 0.72, 0, Math.PI * 1.15, Math.PI * 1.5);
      ctx.stroke();

      // Chunky beveled slate base
      ctx.fillStyle = '#4C5D73';
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw;
      this.roundedRectPath(ctx, cx - baseW * 0.5, baseY, baseW, baseH, 5, 5, 4, 4);
      ctx.fill();
      ctx.stroke();

      // Base top metallic highlight + rivets
      ctx.fillStyle = '#7E93AD';
      ctx.fillRect(cx - baseW * 0.38, baseY + 2, baseW * 0.76, Math.max(2, baseH * 0.24));
      ctx.fillStyle = '#CBD8E6';
      ctx.beginPath();
      ctx.arc(cx - baseW * 0.36, baseY + baseH * 0.56, s * 0.036, 0, Math.PI * 2);
      ctx.arc(cx + baseW * 0.36, baseY + baseH * 0.56, s * 0.036, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawGate(
    ctx: CanvasRenderingContext2D,
    s: number,
    gx: number,
    gy: number,
    param: number,
    switchOn: boolean,
    mode: 'play' | 'edit',
    t: number,
    isWinter = false,
  ): void {
    const cells = getGateFootprint(gx, gy, param);
    if (cells.length === 0) return;

    let minGx = cells[0]!.gx;
    let maxGx = cells[0]!.gx;
    let minGy = cells[0]!.gy;
    let maxGy = cells[0]!.gy;
    for (const c of cells) {
      if (c.gx < minGx) minGx = c.gx;
      if (c.gx > maxGx) maxGx = c.gx;
      if (c.gy < minGy) minGy = c.gy;
      if (c.gy > maxGy) maxGy = c.gy;
    }

    const x = minGx * s;
    const y = minGy * s;
    const w = (maxGx - minGx + 1) * s;
    const h = (maxGy - minGy + 1) * s;
    const bridge = isGateBridge(param);
    const solid = isGateSolid(param, switchOn);
    const lw = Math.max(2, s * 0.055);
    const ink = '#2D3548';

    ctx.save();
    if (!bridge) {
      // Vertical Gate Door (1x1 or 1x2)
      const padX = s * 0.09;
      const padY = s * 0.04;
      const rx = x + padX;
      const ry = y + padY;
      const rw = w - padX * 2;
      const rh = h - padY * 2;
      const rad = s * 0.14;

      if (mode === 'edit' || solid) {
        // Solid steel-blue rounded frame
        ctx.fillStyle = '#4A6B8A';
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw;
        this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
        ctx.fill();

        // Top steel sheen
        ctx.fillStyle = '#85A7C7';
        this.roundedRectPath(ctx, rx + 3, ry + 2.5, rw - 6, Math.max(3, s * 0.09), 3, 3, 3, 3);
        ctx.fill();

        // Recessed dark-steel interior
        const inset = s * 0.12;
        const ix = rx + inset;
        const iy = ry + inset;
        const iw = Math.max(4, rw - inset * 2);
        const ih = Math.max(4, rh - inset * 2);
        ctx.fillStyle = '#344C66';
        this.roundedRectPath(ctx, ix, iy, iw, ih, rad * 0.4, rad * 0.4, rad * 0.4, rad * 0.4);
        ctx.fill();
        ctx.stroke();

        // 3 cream-silver vertical bars with bold ink outlines
        const barW = Math.max(3, iw * 0.16);
        for (let b = 0; b < 3; b++) {
          const bx = ix + iw * (0.2 + b * 0.3) - barW * 0.5;
          ctx.fillStyle = '#E6EEF6';
          ctx.fillRect(bx, iy + 1, barW, ih - 2);
          ctx.strokeStyle = ink;
          ctx.lineWidth = Math.max(1.5, s * 0.036);
          ctx.strokeRect(bx, iy + 1, barW, ih - 2);
        }

        // Mid cross-rail on tall 1x2 doors
        if (maxGy > minGy) {
          const railH = s * 0.18;
          ctx.fillStyle = '#4A6B8A';
          ctx.strokeStyle = ink;
          ctx.lineWidth = lw;
          this.roundedRectPath(ctx, rx + 2, y + h * 0.5 - railH * 0.5, rw - 4, railH, 4, 4, 4, 4);
          ctx.fill();
          ctx.stroke();
        }

        // Outer frame crisp stroke
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw;
        this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
        ctx.stroke();

        // Center coral lock diamond gem (emerald-tinted when bit 0 inverted in Edit)
        const gemCx = x + w * 0.5;
        const gemCy = y + h * 0.5;
        const gemR = s * 0.14;
        ctx.fillStyle = (param & 1) !== 0 ? '#30C567' : '#EE4D3A';
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(gemCx, gemCy - gemR);
        ctx.lineTo(gemCx + gemR, gemCy);
        ctx.lineTo(gemCx, gemCy + gemR);
        ctx.lineTo(gemCx - gemR, gemCy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(gemCx - gemR * 0.25, gemCy - gemR * 0.25, gemR * 0.24, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Open Door in Play mode: translucent sky-mint + emerald dashed outline + retracted socket caps
        ctx.fillStyle = 'rgba(122, 232, 180, 0.18)';
        this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
        ctx.fill();

        ctx.strokeStyle = '#30C567';
        ctx.lineWidth = lw;
        ctx.setLineDash([5, 4]);
        this.roundedRectPath(ctx, rx, ry, rw, rh, rad, rad, rad, rad);
        ctx.stroke();
        ctx.setLineDash([]);

        // Retracted top & bottom socket caps
        const capH = s * 0.14;
        ctx.fillStyle = '#4A6B8A';
        ctx.strokeStyle = ink;
        ctx.lineWidth = lw;
        this.roundedRectPath(ctx, rx, ry, rw, capH, 4, 4, 3, 3);
        ctx.fill();
        ctx.stroke();
        this.roundedRectPath(ctx, rx, ry + rh - capH, rw, capH, 3, 3, 4, 4);
        ctx.fill();
        ctx.stroke();
      }
    } else {
      // Horizontal Drawbridge (2x1 or 3x1)
      const deckY = y + s * 0.04;
      const deckH = s * 0.42;
      const deckX = x + s * 0.04;
      const deckW = w - s * 0.08;
      const rad = s * 0.12;
      const hingeX = x + s * 0.18;
      const hingeY = deckY + deckH * 0.5;
      const hingeR = s * 0.17;

      const drawOakDeck = (alpha: number, gemColor: string): void => {
        ctx.save();
        ctx.globalAlpha *= alpha;

        // Winter Freeze/Thaw Ice Bridge OR Classic Oak Drawbridge
        ctx.fillStyle = isWinter ? '#7AD7F7' : '#E0A25E';
        this.roundedRectPath(ctx, deckX, deckY, deckW, deckH, rad, rad, rad * 0.7, rad * 0.7);
        ctx.fill();

        // Top highlight strip
        ctx.fillStyle = isWinter ? '#D8F7FF' : '#FCE09B';
        this.roundedRectPath(
          ctx,
          deckX + s * 0.16,
          deckY + s * 0.04,
          Math.max(6, deckW - s * 0.24),
          deckH * 0.28,
          3,
          3,
          3,
          3,
        );
        ctx.fill();

        // Lower trim girder
        const girderH = deckH * 0.26;
        ctx.fillStyle = isWinter ? '#3E8BB8' : '#4A6B8A';
        ctx.fillRect(deckX + s * 0.08, deckY + deckH - girderH, deckW - s * 0.16, girderH);

        // Tile plank / crystal facet dividers
        ctx.strokeStyle = isWinter ? '#1E5F8A' : '#7A4B24';
        ctx.lineWidth = Math.max(1.8, s * 0.045);
        for (let col = minGx + 1; col <= maxGx; col++) {
          const sx = col * s;
          ctx.beginPath();
          ctx.moveTo(sx, deckY + 2);
          ctx.lineTo(sx, deckY + deckH - 2);
          ctx.stroke();
        }

        // Bold outer deck ink outline (>= 2px for Crayon B&W)
        ctx.strokeStyle = isWinter ? '#1E5F8A' : ink;
        ctx.lineWidth = lw;
        this.roundedRectPath(ctx, deckX, deckY, deckW, deckH, rad, rad, rad * 0.7, rad * 0.7);
        ctx.stroke();

        // Left pivot hinge hub + status gem
        ctx.fillStyle = isWinter ? '#3E8BB8' : '#4A6B8A';
        ctx.strokeStyle = isWinter ? '#1E5F8A' : ink;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(hingeX, hingeY, hingeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = gemColor;
        ctx.beginPath();
        ctx.arc(hingeX, hingeY, hingeR * 0.48, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      if (mode === 'edit') {
        // Dashed deploy footprint outline + 0.78 alpha deck so full span reads immediately
        ctx.strokeStyle = isWinter ? 'rgba(46, 139, 198, 0.75)' : 'rgba(74, 107, 138, 0.72)';
        ctx.lineWidth = lw;
        ctx.setLineDash([5, 4]);
        this.roundedRectPath(ctx, x + 2, y + 2, w - 4, s - 4, s * 0.12, s * 0.12, s * 0.12, s * 0.12);
        ctx.stroke();
        ctx.setLineDash([]);
        drawOakDeck(0.78, '#30C567');
      } else if (solid) {
        drawOakDeck(1.0, '#30C567');
      } else {
        // Retracted Drawbridge / Thawed Ice Bridge in Play mode
        ctx.fillStyle = isWinter ? 'rgba(122, 215, 247, 0.2)' : 'rgba(224, 162, 94, 0.16)';
        this.roundedRectPath(ctx, deckX, deckY, deckW, deckH, rad, rad, rad * 0.7, rad * 0.7);
        ctx.fill();

        ctx.strokeStyle = isWinter ? '#4CA2D4' : '#4A6B8A';
        ctx.lineWidth = lw;
        ctx.setLineDash([5, 4]);
        this.roundedRectPath(ctx, deckX, deckY, deckW, deckH, rad, rad, rad * 0.7, rad * 0.7);
        ctx.stroke();
        ctx.setLineDash([]);

        // Solid left pivot hinge hub with gently pulsing coral gem
        ctx.fillStyle = isWinter ? '#3E8BB8' : '#4A6B8A';
        ctx.strokeStyle = isWinter ? '#1E5F8A' : ink;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(hingeX, hingeY, hingeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        const pulse = 0.72 + 0.28 * Math.sin(t * 4.5);
        ctx.fillStyle = '#EE4D3A';
        ctx.globalAlpha *= pulse;
        ctx.beginPath();
        ctx.arc(hingeX, hingeY, hingeR * 0.48, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawCritter(
    ctx: CanvasRenderingContext2D,
    cx: number,
    bottomY: number,
    s: number,
    param: number,
    vx: number,
    animTicks: number,
    mode: 'play' | 'edit',
    t: number,
    id: number,
  ): void {
    ctx.save();
    const isBrisk = (param & 1) !== 0;
    const facing: -1 | 1 = vx < -0.01 ? -1 : vx > 0.01 ? 1 : (param & 4) !== 0 ? -1 : 1;

    // Bottom-anchored elastic trampoline squash on animTicks (18 -> 0)
    let scaleX = 1;
    let scaleY = 1;
    if (animTicks >= 13) {
      const k = (animTicks - 13) / 5;
      scaleX = 1.24 + k * 0.12;
      scaleY = 0.66 - k * 0.08;
    } else if (animTicks >= 7) {
      const k = Math.sin(((animTicks - 7) / 6) * Math.PI);
      scaleX = 1 - k * 0.14;
      scaleY = 1 + k * 0.18;
    } else if (animTicks > 0) {
      const decay = animTicks / 7;
      const wobble = Math.sin(decay * Math.PI * 2) * 0.12 * decay;
      scaleX = 1 - wobble;
      scaleY = 1 + wobble;
    }

    const isHappySquash = animTicks > 4;
    const walkFreq = isBrisk ? 24 : 14;
    const walk = mode === 'play' ? Math.sin(t * walkFreq + id * 1.3) : 0;
    const bobY = mode === 'play' ? -Math.abs(walk) * s * 0.032 : 0;
    const antBob = Math.sin(t * (isBrisk ? 11 : 7) + id) * s * 0.04;
    const lw = Math.max(2, s * 0.055);
    const ink = '#2D3548';

    ctx.translate(cx, bottomY);
    ctx.scale(facing * scaleX, scaleY);

    // Subtle speed streaks behind brisk beetle while patrolling in Play mode
    if (isBrisk && mode === 'play') {
      ctx.strokeStyle = 'rgba(255, 224, 110, 0.8)';
      ctx.lineWidth = Math.max(1.8, s * 0.048);
      ctx.lineCap = 'round';
      for (let i = 0; i < 2; i++) {
        const ly = -s * (0.24 + i * 0.18) + bobY;
        const lx = -s * (0.44 + ((t * 10 + i * 0.4) % 0.22));
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx - s * 0.2, ly);
        ctx.stroke();
      }
    }

    // 6 cute wiggling little legs
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(2.2, s * 0.058);
    ctx.lineCap = 'round';
    const legXs = [-0.26, -0.06, 0.14];
    for (let i = 0; i < legXs.length; i++) {
      const lx = legXs[i]! * s;
      const step = (i % 2 === 0 ? walk : -walk) * s * 0.045;
      ctx.beginPath();
      ctx.moveTo(lx, -s * 0.13 + bobY);
      ctx.lineTo(lx + step, -s * 0.01);
      ctx.stroke();
    }

    // 2 bobbing antennae
    ctx.strokeStyle = ink;
    ctx.lineWidth = Math.max(1.9, s * 0.048);
    ctx.beginPath();
    ctx.moveTo(s * 0.24, -s * 0.45 + bobY);
    ctx.quadraticCurveTo(s * 0.34, -s * 0.64 + bobY + antBob, s * 0.43, -s * 0.62 + bobY + antBob);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(s * 0.17, -s * 0.48 + bobY);
    ctx.quadraticCurveTo(s * 0.24, -s * 0.67 + bobY - antBob, s * 0.34, -s * 0.68 + bobY - antBob);
    ctx.stroke();

    ctx.fillStyle = isBrisk ? '#FFD23F' : '#EE4D3A';
    ctx.beginPath();
    ctx.arc(s * 0.43, -s * 0.62 + bobY + antBob, s * 0.045, 0, Math.PI * 2);
    ctx.arc(s * 0.34, -s * 0.68 + bobY - antBob, s * 0.042, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cream belly rim
    ctx.fillStyle = '#FFF4DE';
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.ellipse(-s * 0.02, -s * 0.14 + bobY, s * 0.36, s * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Domed ladybug / speed beetle shell
    const shellBaseY = -s * 0.15 + bobY;
    const shellRx = s * 0.38;
    const shellRy = isBrisk ? s * 0.38 : s * 0.42;
    ctx.fillStyle = isBrisk ? '#F59E2D' : '#EE4D3A';
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.ellipse(-s * 0.02, shellBaseY, shellRx, shellRy, 0, Math.PI, 0);
    ctx.closePath();
    ctx.fill();

    // Shell highlight curve
    ctx.strokeStyle = isBrisk ? '#FFD23F' : '#FF8E80';
    ctx.lineWidth = Math.max(2.2, s * 0.055);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(-s * 0.04, shellBaseY, shellRx * 0.78, shellRy * 0.78, 0, Math.PI * 1.15, Math.PI * 1.56);
    ctx.stroke();

    // Shell pattern: 3 slate polka dots (Gentle) vs golden racing chevrons (Brisk)
    if (isBrisk) {
      ctx.strokeStyle = '#FFF6B8';
      ctx.lineWidth = Math.max(2.4, s * 0.064);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-s * 0.25, -s * 0.4 + bobY);
      ctx.lineTo(-s * 0.13, -s * 0.31 + bobY);
      ctx.lineTo(-s * 0.25, -s * 0.22 + bobY);
      ctx.moveTo(-s * 0.1, -s * 0.42 + bobY);
      ctx.lineTo(s * 0.03, -s * 0.31 + bobY);
      ctx.lineTo(-s * 0.1, -s * 0.21 + bobY);
      ctx.stroke();
    } else {
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(-s * 0.22, -s * 0.32 + bobY, s * 0.062, 0, Math.PI * 2);
      ctx.arc(-s * 0.05, -s * 0.43 + bobY, s * 0.066, 0, Math.PI * 2);
      ctx.arc(-s * 0.04, -s * 0.24 + bobY, s * 0.054, 0, Math.PI * 2);
      ctx.fill();
    }

    // Re-stroke shell rim crisply
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.ellipse(-s * 0.02, shellBaseY, shellRx, shellRy, 0, Math.PI, 0);
    ctx.closePath();
    ctx.stroke();

    // Friendly slate head in front
    ctx.fillStyle = '#3A4352';
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.ellipse(s * 0.24, -s * 0.29 + bobY, s * 0.16, s * 0.18, 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glossy white eye (or happy ^ ^ eye during bounce squash!)
    const eyeX = s * 0.29;
    const eyeY = -s * 0.33 + bobY;
    if (isHappySquash) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = Math.max(2, s * 0.055);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(eyeX, eyeY + s * 0.02, s * 0.065, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(eyeX, eyeY, s * 0.088, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(eyeX + s * 0.024, eyeY + s * 0.005, s * 0.046, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(eyeX - s * 0.008, eyeY - s * 0.028, s * 0.022, 0, Math.PI * 2);
      ctx.fill();
    }

    // Tiny friendly smile
    ctx.strokeStyle = '#FFF4DE';
    ctx.lineWidth = Math.max(1.6, s * 0.042);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(s * 0.28, -s * 0.23 + bobY, s * 0.06, 0.12 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();

    ctx.restore();
  }

  private drawCrown(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    s: number,
    t: number,
    isStarLocked = false,
    animTicks = 0,
    coinsCollected = 0,
    coinsTotal = 0,
  ): void {
    ctx.save();
    // Gentle rattle when bumping a Star-Locked Crown
    const rattleX =
      isStarLocked && animTicks > 0
        ? Math.sin(animTicks * 1.65) * s * 0.09 * Math.min(1, animTicks / 18)
        : 0;
    const drawCx = cx + rattleX;

    // Soft warm golden glow halo (pre-rendered glow sprite, calmer while Star-Locked)
    const glowR = s * (0.76 + 0.06 * Math.sin(t * 4));
    this.drawRadialGlow(
      ctx,
      drawCx,
      cy,
      glowR,
      isStarLocked ? 'rgba(245, 182, 35, 0.34)' : 'rgba(255, 214, 68, 0.58)',
      'rgba(255, 214, 68, 0)',
      0.13,
    );

    const w = s * 0.84;
    const h = s * 0.58;
    const left = drawCx - w * 0.5;
    const right = drawCx + w * 0.5;
    const top = cy - h * 0.45;
    const bot = cy + h * 0.48;

    ctx.save();
    if (isStarLocked) {
      ctx.globalAlpha = 0.84;
    }

    // 3-point chunky golden crown body
    ctx.fillStyle = '#FFC933';
    ctx.strokeStyle = '#995E0E';
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(left + w * 0.08, bot);
    ctx.lineTo(left, top + h * 0.12);
    ctx.lineTo(left + w * 0.27, top + h * 0.48);
    ctx.lineTo(drawCx, top);
    ctx.lineTo(right - w * 0.27, top + h * 0.48);
    ctx.lineTo(right, top + h * 0.12);
    ctx.lineTo(right - w * 0.08, bot);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Crown bottom band
    ctx.fillStyle = '#F2AA1D';
    ctx.fillRect(left + w * 0.1, bot - h * 0.2, w * 0.8, h * 0.16);

    // Tip pearls
    ctx.fillStyle = '#FFF5B8';
    const tips: ReadonlyArray<[number, number]> = [
      [left, top + h * 0.12],
      [drawCx, top],
      [right, top + h * 0.12],
    ];
    for (const [tx, ty] of tips) {
      ctx.beginPath();
      ctx.arc(tx, ty, s * 0.065, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Center ruby diamond
    ctx.fillStyle = '#EA483A';
    ctx.beginPath();
    ctx.moveTo(drawCx, cy - h * 0.06);
    ctx.lineTo(drawCx + s * 0.09, cy + h * 0.1);
    ctx.lineTo(drawCx, cy + h * 0.26);
    ctx.lineTo(drawCx - s * 0.09, cy + h * 0.1);
    ctx.closePath();
    ctx.fill();

    // Side cyan gems
    ctx.fillStyle = '#45C8F5';
    ctx.beginPath();
    ctx.arc(drawCx - w * 0.25, cy + h * 0.14, s * 0.065, 0, Math.PI * 2);
    ctx.arc(drawCx + w * 0.25, cy + h * 0.14, s * 0.065, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    if (isStarLocked) {
      // Golden translucent padlock bubble + dashed lock ring
      const ringR = s * 0.56;
      ctx.fillStyle = 'rgba(255, 224, 130, 0.22)';
      ctx.beginPath();
      ctx.arc(drawCx, cy, ringR, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(224, 152, 24, 0.9)';
      ctx.lineWidth = Math.max(2.2, s * 0.058);
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(drawCx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Soft bubble sheen arc
      ctx.strokeStyle = 'rgba(255, 251, 230, 0.78)';
      ctx.lineWidth = Math.max(1.8, s * 0.045);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(drawCx, cy, ringR * 0.84, Math.PI * 1.12, Math.PI * 1.48);
      ctx.stroke();

      // Mini chunky golden padlock badge at bottom-right of ring
      this.drawMiniPadlock(ctx, drawCx + s * 0.36, cy + s * 0.29, s * 0.36);

      // Star progress pips pill right above the locked Crown in Play mode
      if (coinsTotal > 0) {
        this.drawCrownStarPips(ctx, drawCx, cy - ringR - s * 0.18, s, coinsCollected, coinsTotal);
      }
    } else {
      // Twinkling 4-point white sparkles around unlocked crown
      this.drawSparkle4(
        ctx,
        drawCx - w * 0.56,
        cy - h * 0.28,
        s * 0.13 * (0.7 + 0.3 * Math.sin(t * 5)),
        '#FFFFFF',
      );
      this.drawSparkle4(
        ctx,
        drawCx + w * 0.55,
        cy - h * 0.36,
        s * 0.11 * (0.7 + 0.3 * Math.cos(t * 5.6)),
        '#FFF9D6',
      );
    }

    ctx.restore();
  }

  private drawMiniPadlock(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    size: number,
  ): void {
    ctx.save();
    // Crisp cream backing badge
    ctx.fillStyle = '#FFFBF2';
    ctx.strokeStyle = '#995E0E';
    ctx.lineWidth = Math.max(1.6, size * 0.1);
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.66, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Metal shackle arch
    const shackleR = size * 0.24;
    ctx.strokeStyle = '#4C5D73';
    ctx.lineWidth = Math.max(2, size * 0.15);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy - size * 0.14, shackleR, Math.PI, 0);
    ctx.stroke();

    // Golden padlock body
    const bw = size * 0.72;
    const bh = size * 0.52;
    const bx = cx - bw * 0.5;
    const by = cy - size * 0.1;
    ctx.fillStyle = '#F5B623';
    ctx.strokeStyle = '#8C520B';
    ctx.lineWidth = Math.max(1.5, size * 0.09);
    this.roundedRectPath(ctx, bx, by, bw, bh, size * 0.14, size * 0.14, size * 0.14, size * 0.14);
    ctx.fill();
    ctx.stroke();

    // Warm espresso keyhole dot (never pure black)
    ctx.fillStyle = '#5C3B0D';
    ctx.beginPath();
    ctx.arc(cx, by + bh * 0.44, size * 0.095, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - size * 0.04, by + bh * 0.46, size * 0.08, bh * 0.28);
    ctx.restore();
  }

  private drawCrownStarPips(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    s: number,
    collected: number,
    total: number,
  ): void {
    const pipCount = Math.min(total, 8);
    const filledCount =
      total <= 8
        ? Math.min(collected, pipCount)
        : Math.min(pipCount, Math.floor((collected / total) * pipCount));
    const pipR = s * 0.085;
    const spacing = s * 0.22;
    const pillW = pipCount * spacing + s * 0.18;
    const pillH = s * 0.28;
    const px = cx - pillW * 0.5;
    const py = Math.max(3, cy - pillH * 0.5);

    ctx.save();
    ctx.fillStyle = 'rgba(255, 251, 242, 0.94)';
    ctx.strokeStyle = '#B87A14';
    ctx.lineWidth = Math.max(1.5, s * 0.04);
    this.roundedRectPath(ctx, px, py, pillW, pillH, pillH * 0.5, pillH * 0.5, pillH * 0.5, pillH * 0.5);
    ctx.fill();
    ctx.stroke();

    const startX = cx - ((pipCount - 1) * spacing) * 0.5;
    const dotY = py + pillH * 0.5;
    for (let i = 0; i < pipCount; i++) {
      const dx = startX + i * spacing;
      const isLit = i < filledCount;
      ctx.beginPath();
      ctx.arc(dx, dotY, pipR, 0, Math.PI * 2);
      if (isLit) {
        ctx.fillStyle = '#FFD43B';
        ctx.strokeStyle = '#995E0E';
        ctx.lineWidth = Math.max(1.3, s * 0.032);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = '#EADCC6';
        ctx.strokeStyle = '#A67C37';
        ctx.lineWidth = Math.max(1.2, s * 0.028);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawStar(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    s: number,
    t: number,
  ): void {
    ctx.save();
    // Pulsing soft radial golden halo (pre-rendered glow sprite, zero per-frame gradient)
    const haloR = s * (0.64 + 0.07 * Math.sin(t * 3.8 + cx * 0.03));
    this.drawRadialGlow(
      ctx,
      cx,
      cy,
      haloR,
      'rgba(255, 214, 68, 0.52)',
      'rgba(255, 214, 68, 0)',
      0.125,
    );

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.sin(t * 2.5) * 0.12);
    const outer = s * 0.38;
    const inner = s * 0.19;

    const traceStar = (): void => {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const a = -Math.PI / 2 + (Math.PI * i) / 5;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    ctx.fillStyle = '#FFD43B';
    traceStar();
    ctx.fill();

    // Pure-geometry jewel facet gloss sweep every 2.4s (zero ctx.clip)
    const sweepCycle = (t + cx * 0.01) % 2.4;
    if (sweepCycle < 0.58) {
      const p = sweepCycle / 0.58;
      const pulse = Math.sin(p * Math.PI);
      const v = (i: number): [number, number] => {
        const r = i % 2 === 0 ? outer * 0.92 : inner * 0.94;
        const a = -Math.PI / 2 + (Math.PI * i) / 5;
        return [Math.cos(a) * r, Math.sin(a) * r];
      };
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      // Upper-left star facet highlight
      const leftAlpha = Math.max(0, Math.sin(Math.min(1, p * 1.45) * Math.PI)) * 0.52;
      if (leftAlpha > 0.02) {
        const [x8, y8] = v(8);
        const [x9, y9] = v(9);
        const [x0, y0] = v(0);
        ctx.globalAlpha = leftAlpha;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(x8, y8);
        ctx.lineTo(x9, y9);
        ctx.lineTo(x0, y0);
        ctx.closePath();
        ctx.fill();
      }
      // Upper-right star facet highlight trailing behind
      const rightT = Math.max(0, Math.min(1, (p - 0.25) / 0.75));
      const rightAlpha = Math.sin(rightT * Math.PI) * 0.46;
      if (rightAlpha > 0.02) {
        const [x0, y0] = v(0);
        const [x1, y1] = v(1);
        const [x2, y2] = v(2);
        ctx.globalAlpha = rightAlpha;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.closePath();
        ctx.fill();
      }
      // Sleek inner diagonal glint pill strictly within star core
      const shift = (-0.42 + p * 0.84) * inner;
      ctx.globalAlpha = pulse * 0.72;
      ctx.rotate(-0.55);
      ctx.beginPath();
      ctx.ellipse(shift, 0, inner * 0.22, inner * 0.76, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Crisp warm outline
    ctx.strokeStyle = '#B06A0C';
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.lineJoin = 'round';
    traceStar();
    ctx.stroke();

    // Specular dot
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.beginPath();
    ctx.arc(-s * 0.07, -s * 0.08, s * 0.055, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 2 staggered twinkling 4-point mini-sparkles around star
    const sp1 = 0.5 + 0.5 * Math.sin(t * 5.2 + cx * 0.07);
    const sp2 = 0.5 + 0.5 * Math.sin(t * 5.2 + cx * 0.07 + 2.1);
    if (sp1 > 0.25) {
      this.drawSparkle4(ctx, cx - s * 0.36, cy - s * 0.26, s * 0.11 * sp1, '#FFFFFF');
    }
    if (sp2 > 0.25) {
      this.drawSparkle4(ctx, cx + s * 0.35, cy + s * 0.22, s * 0.1 * sp2, '#FFF6B8');
    }
    ctx.restore();
  }

  private drawChili(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    s: number,
    alpha: number,
  ): void {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);

    // Curved bright-red chili pepper
    ctx.fillStyle = '#F04438';
    ctx.strokeStyle = '#8C1D18';
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(s * 0.14, -s * 0.24);
    ctx.quadraticCurveTo(s * 0.34, s * 0.08, -s * 0.28, s * 0.28);
    ctx.quadraticCurveTo(-s * 0.06, s * 0.04, -s * 0.06, -s * 0.22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Glossy highlight curve
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = Math.max(2, s * 0.05);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(s * 0.12, -s * 0.1);
    ctx.quadraticCurveTo(s * 0.14, s * 0.04, -s * 0.05, s * 0.14);
    ctx.stroke();

    // Green stem cap
    ctx.fillStyle = '#39C05E';
    ctx.strokeStyle = '#1E7037';
    ctx.lineWidth = Math.max(1.8, s * 0.048);
    ctx.beginPath();
    ctx.arc(s * 0.05, -s * 0.23, s * 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(s * 0.08, -s * 0.32);
    ctx.quadraticCurveTo(s * 0.18, -s * 0.42, s * 0.24, -s * 0.36);
    ctx.stroke();
    ctx.restore();
  }

  private drawPortal(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    s: number,
    outerColor: string,
    innerColor: string,
    t: number,
  ): void {
    ctx.save();
    ctx.translate(cx, cy);
    const rx = s * 0.36;
    const ry = s * 0.46;

    // Soft outer glow
    ctx.fillStyle = outerColor;
    ctx.globalAlpha = 0.24;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 1.25, ry * 1.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Outer ring
    ctx.fillStyle = outerColor;
    ctx.strokeStyle = '#24303F';
    ctx.lineWidth = Math.max(2, s * 0.055);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner bright core
    ctx.fillStyle = innerColor;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.68, ry * 0.72, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rotating swirl arcs
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(2, s * 0.06);
    ctx.lineCap = 'round';
    for (let i = 0; i < 2; i++) {
      const a = t * 3.4 + i * Math.PI;
      ctx.beginPath();
      ctx.arc(0, 0, rx * 0.46, a, a + Math.PI * 0.7);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawTrail(ctx: CanvasRenderingContext2D, s: number, player: PlayerState): void {
    const pts = player.trail;
    if (pts.length === 0) return;

    const isP2 = player.id === 1;
    ctx.save();
    const len = pts.length;
    for (let i = 0; i < len; i++) {
      const pt = pts[i];
      if (!pt) continue;
      // Use pt.age so newer dots are bigger & brighter.
      const freshness = Math.max(0.15, Math.min(1, 1 - pt.age / 22));
      const radius = (2.1 + freshness * 3.5) * (s / 44);
      const isAccent = i % 2 === 1;
      const px = pt.x * s;
      const py = pt.y * s;

      ctx.globalAlpha = 0.2 + freshness * 0.75;
      if (isP2) {
        // CVD-safe P2 teal parabolic trail: alternating bright teal diamonds & crisp white dots
        if (isAccent) {
          const dr = radius * 1.18;
          ctx.fillStyle = '#29B6C9';
          ctx.strokeStyle = '#144A54';
          ctx.lineWidth = Math.max(1.1, s * 0.028);
          ctx.beginPath();
          ctx.moveTo(px, py - dr);
          ctx.lineTo(px + dr, py);
          ctx.lineTo(px, py + dr);
          ctx.lineTo(px - dr, py);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
          ctx.beginPath();
          ctx.arc(px, py - dr * 0.2, dr * 0.28, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = '#E6FBFF';
          ctx.strokeStyle = 'rgba(20, 74, 84, 0.5)';
          ctx.lineWidth = Math.max(1, s * 0.022);
          ctx.beginPath();
          ctx.arc(px, py, radius * 0.94, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      } else {
        // Iconic P1 alternating crisp white & warm gold circular dots
        ctx.fillStyle = isAccent ? '#FFD644' : '#FFFFFF';
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();

        if (isAccent) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
          ctx.beginPath();
          ctx.arc(px - radius * 0.25, py - radius * 0.25, radius * 0.35, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  private drawFrog(
    ctx: CanvasRenderingContext2D,
    s: number,
    p: PlayerState,
    crown: EntityState | undefined,
    t: number,
    isWon: boolean,
    pal?: ThemeProfile,
    renderX = p.x,
    renderY = p.y,
  ): void {
    ctx.save();
    // PlayerState.x,y is 1x1 tile top-left; feet sit on (renderY + 1.0) * s, center at (renderX + 0.5) * s
    const cx = (renderX + 0.5) * s;
    const danceBounce = isWon ? -Math.abs(Math.sin(t * 7.5 + p.id * 0.9)) * s * 0.26 : 0;
    const bottomY = (renderY + 1.0) * s + danceBounce;

    const isP2 = p.id === 1;
    const bodyColor = isP2 ? '#29B6C9' : '#39C05E';
    const bodyHi = isP2 ? '#59D5E6' : '#63DD80';
    const bellyColor = isP2 ? '#FFF8DE' : '#FFF6D6';
    const inkColor = isP2 ? '#144A54' : '#1B4332';

    const isIdle = p.grounded && Math.abs(p.vx) < 0.25 && !isWon;
    const blinkCycle = (t + p.id * 1.7) % 3.6;
    const isBlinking = isIdle && blinkCycle < 0.14;

    // Speed-burst golden wind lines behind frog
    if (p.speedTicks > 0) {
      ctx.strokeStyle = 'rgba(255, 214, 68, 0.85)';
      ctx.lineWidth = Math.max(2, s * 0.06);
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const ly = bottomY - s * (0.25 + i * 0.22);
        const lx = cx - p.facing * s * (0.45 + ((t * 14 + i * 0.3) % 0.4));
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx - p.facing * s * 0.36, ly);
        ctx.stroke();
      }
    }

    ctx.translate(cx, bottomY);

    // Joyful victory dance tilt OR subtle airborne directional lean
    if (isWon) {
      const danceTilt = Math.sin(t * 7.5 + p.id * 0.9) * 0.14;
      ctx.rotate(danceTilt);
    } else if (!p.grounded) {
      const lean = Math.max(-0.28, Math.min(0.28, p.vx * 0.045));
      ctx.rotate(lean);
    }

    // Bottom-center squash and stretch (+ gentle +/- 2.5% idle breathing)
    let breathX = 1;
    let breathY = 1;
    if (isIdle) {
      const breath = Math.sin(t * 2.6 + p.id * 1.4) * 0.025;
      breathX = 1 + breath;
      breathY = 1 - breath;
    } else if (isWon) {
      const hop = Math.abs(Math.sin(t * 7.5 + p.id * 0.9));
      breathX = 1.05 - hop * 0.09;
      breathY = 0.95 + hop * 0.1;
    }
    ctx.scale(p.squashX * breathX * p.facing, p.squashY * breathY);

    const lw = Math.max(2, s * 0.055);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = lw;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const airStretch = !p.grounded && !isWon;
    const walkPhase = p.grounded && !isWon && Math.abs(p.vx) > 0.25 ? Math.sin(t * 18) : 0;

    // Back waving arm during Victory Dance!
    if (isWon) {
      const backWave = Math.sin(t * 15 + p.id) * 0.32;
      ctx.save();
      ctx.translate(-s * 0.28, -s * 0.48);
      ctx.rotate(-0.85 + backWave);
      ctx.fillStyle = bodyColor;
      ctx.beginPath();
      ctx.ellipse(-s * 0.1, -s * 0.04, s * 0.15, s * 0.075, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Back leg + kicking webbed foot
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    if (airStretch) {
      ctx.moveTo(-s * 0.2, -s * 0.24);
      ctx.lineTo(-s * 0.44, -s * 0.02);
      ctx.lineTo(-s * 0.34, s * 0.06);
      ctx.lineTo(-s * 0.14, -s * 0.14);
    } else {
      ctx.ellipse(-s * 0.24 + walkPhase * s * 0.06, -s * 0.12, s * 0.16, s * 0.11, -0.2, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Main plump frog torso
    ctx.fillStyle = bodyColor;
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.38, s * 0.36, s * 0.33, 0, 0, Math.PI * 2);
    ctx.fill();

    // Soft top highlight on frog back
    ctx.fillStyle = bodyHi;
    ctx.beginPath();
    ctx.ellipse(-s * 0.05, -s * 0.54, s * 0.22, s * 0.11, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Cream belly patch
    ctx.fillStyle = bellyColor;
    ctx.beginPath();
    ctx.ellipse(s * 0.08, -s * 0.33, s * 0.22, s * 0.19, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Torso ink outline
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.38, s * 0.36, s * 0.33, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Front arm: raised waving during Victory Dance, reaching forward mid-air, cozy walk on ground
    ctx.fillStyle = bodyColor;
    if (isWon) {
      const frontWave = Math.sin(t * 15 + p.id + Math.PI) * 0.34;
      ctx.save();
      ctx.translate(s * 0.28, -s * 0.48);
      ctx.rotate(-0.85 + frontWave);
      ctx.beginPath();
      ctx.ellipse(s * 0.11, -s * 0.03, s * 0.15, s * 0.075, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.beginPath();
      if (airStretch) {
        ctx.ellipse(s * 0.34, -s * 0.44, s * 0.14, s * 0.075, -0.35, 0, Math.PI * 2);
      } else {
        ctx.ellipse(s * 0.22 - walkPhase * s * 0.05, -s * 0.12, s * 0.14, s * 0.095, 0.15, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();
    }

    // Perched glossy eyes on top of head
    const eyeY = -s * 0.68;
    const eyes: ReadonlyArray<[number, number]> = [
      [-s * 0.11, eyeY],
      [s * 0.15, eyeY],
    ];
    // Eye tracking direction (toward crown or velocity)
    let lookX = 0.03;
    let lookY = p.vy < -1 ? -0.025 : p.vy > 2 ? 0.025 : 0;
    if (crown && Math.abs(p.vx) < 0.2 && p.grounded) {
      const dx = (crown.x - p.x) * p.facing;
      const dy = crown.y - p.y;
      const dist = Math.hypot(dx, dy) || 1;
      lookX = (dx / dist) * 0.04;
      lookY = (dy / dist) * 0.035;
    }

    for (const [ex, ey] of eyes) {
      // Green/teal eye socket bump
      ctx.fillStyle = bodyColor;
      ctx.beginPath();
      ctx.arc(ex, ey, s * 0.155, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (isWon) {
        // Happy ^ ^ smiling eyes!
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(ex + s * 0.01, ey, s * 0.115, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = inkColor;
        ctx.lineWidth = Math.max(2, s * 0.052);
        ctx.beginPath();
        ctx.arc(ex + s * 0.01, ey + s * 0.03, s * 0.068, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
        ctx.lineWidth = lw;
      } else if (isBlinking) {
        // Cute closed eyelid dome + curved lash line
        ctx.fillStyle = bodyHi;
        ctx.beginPath();
        ctx.arc(ex, ey, s * 0.118, Math.PI, 0);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = inkColor;
        ctx.lineWidth = Math.max(1.9, s * 0.048);
        ctx.beginPath();
        ctx.arc(ex + s * 0.01, ey - s * 0.01, s * 0.078, Math.PI * 0.15, Math.PI * 0.85);
        ctx.stroke();
        ctx.lineWidth = lw;
      } else {
        // Glossy white sclera
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(ex + s * 0.01, ey, s * 0.115, 0, Math.PI * 2);
        ctx.fill();

        // Dark pupil
        ctx.fillStyle = '#1B2A38';
        ctx.beginPath();
        ctx.arc(ex + s * (0.02 + lookX), ey + s * lookY, s * 0.058, 0, Math.PI * 2);
        ctx.fill();

        // White specular glint dot
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(ex - s * 0.015, ey - s * 0.035, s * 0.028, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Floating golden celebration sparkle above head/hat during Victory Dance
    if (isWon) {
      const hasHat = Boolean(pal?.isWinter) || isP2;
      const sparkBaseY = hasHat ? -s * 1.14 : -s * 0.98;
      const sparkBob = Math.sin(t * 6.5 + p.id) * s * 0.06;
      const sparkR = s * (0.12 + 0.03 * Math.sin(t * 9 + p.id));
      this.drawSparkle4(ctx, s * 0.03, sparkBaseY + sparkBob, sparkR, '#FFD43B');
      this.drawSparkle4(ctx, s * 0.25, sparkBaseY + s * 0.1 - sparkBob * 0.6, sparkR * 0.55, '#FFFFFF');
    }

    // Rosy cheek blush
    ctx.fillStyle = isWon ? 'rgba(255, 114, 134, 0.62)' : 'rgba(255, 128, 144, 0.48)';
    ctx.beginPath();
    ctx.ellipse(s * 0.2, -s * 0.44, s * 0.055, s * 0.035, 0, 0, Math.PI * 2);
    ctx.fill();

    // Expressive mouth (joyful open grin during victory dance / mid-air / speed, cozy smile on ground)
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = Math.max(1.8, s * 0.045);
    if (isWon || airStretch || p.speedTicks > 0) {
      ctx.fillStyle = '#EA5B6E';
      ctx.beginPath();
      ctx.arc(s * 0.1, -s * 0.46, s * 0.1, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(s * 0.09, -s * 0.49, s * 0.11, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }

    // Clean Frog Hats (Winter knitted pom-pom beanies for P1 & P2; classic sporty cap for P2)
    if (pal?.isWinter) {
      ctx.save();
      const bob = Math.sin(t * 6 + Math.abs(p.vx) * 0.8 + (isP2 ? 1.3 : 0)) * s * 0.025;
      const hatFill = isP2 ? '#F5A623' : '#E5443A';
      const hatStroke = isP2 ? '#8C520B' : '#7A1D17';
      ctx.fillStyle = hatFill;
      ctx.strokeStyle = hatStroke;
      ctx.lineWidth = Math.max(1.8, s * 0.048);
      ctx.beginPath();
      ctx.arc(s * 0.01, -s * 0.78, s * 0.23, Math.PI * 1.02, -Math.PI * 0.02);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Cream knitted cuff band
      ctx.fillStyle = '#FFF7E8';
      ctx.strokeStyle = hatStroke;
      this.roundedRectPath(
        ctx,
        -s * 0.23,
        -s * 0.84,
        s * 0.48,
        s * 0.11,
        s * 0.05,
        s * 0.05,
        s * 0.05,
        s * 0.05,
      );
      ctx.fill();
      ctx.stroke();

      // Fluffy white pom-pom
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = hatStroke;
      ctx.beginPath();
      ctx.arc(s * 0.01 + bob, -s * 1.03, s * 0.095, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (isP2) {
      // P2 Classic Hat: Clean sunny-coral toy cap with forward brim (CVD-safe distinct silhouette, zero face clutter!)
      ctx.save();
      const capStroke = '#7A2D14';
      ctx.lineWidth = Math.max(1.8, s * 0.048);
      ctx.lineJoin = 'round';

      // Rounded cap crown dome
      ctx.fillStyle = '#FF7A45';
      ctx.strokeStyle = capStroke;
      ctx.beginPath();
      ctx.arc(s * 0.01, -s * 0.78, s * 0.22, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Sunny-gold top button
      ctx.fillStyle = '#FFD43B';
      ctx.beginPath();
      ctx.arc(s * 0.01, -s * 1.0, s * 0.048, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Crisp forward cap visor/brim
      ctx.fillStyle = '#FFD43B';
      this.roundedRectPath(
        ctx,
        -s * 0.22,
        -s * 0.83,
        s * 0.56,
        s * 0.095,
        s * 0.045,
        s * 0.045,
        s * 0.045,
        s * 0.045,
      );
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Playful cyan respawn bubble
    if (p.respawnTicks > 0) {
      ctx.fillStyle = 'rgba(138, 224, 255, 0.35)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, -s * 0.42, s * 0.58, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Top-edge offscreen indicator arrow whenever a frog arcs above the ceiling (`y < 0`),
   * pinned cleanly inside the top edge at the frog's X with CVD-safe P1/P2 badges.
   */
  private drawOffscreenArrow(
    ctx: CanvasRenderingContext2D,
    s: number,
    p: PlayerState,
    t: number,
    renderX = p.x,
    renderY = p.y,
  ): void {
    const isP2 = p.id === 1;
    const fill = isP2 ? '#29B6C9' : '#39C05E';
    const rim = isP2 ? '#144A54' : '#1B4332';

    const ax = Math.max(s * 0.56, Math.min((GRID_W - 0.56) * s, (renderX + 0.5) * s));
    const scale = Math.max(0.76, Math.min(1.0, 1 - Math.abs(renderY) * 0.06));
    const bob = Math.sin(t * 9 + p.id * 1.4) * s * 0.035;
    const r = s * 0.28 * scale;
    const cy = s * 0.4 + bob;
    const tipY = Math.max(3, cy - r * 1.48);

    ctx.save();
    // Warm cream halo behind badge for contrast on any sky theme
    ctx.fillStyle = 'rgba(255, 251, 242, 0.92)';
    ctx.beginPath();
    ctx.moveTo(ax, tipY - 2.5);
    ctx.lineTo(ax + r * 0.92, cy - r * 0.18);
    ctx.arc(ax, cy, r + 2.5, -0.18, Math.PI + 0.18);
    ctx.closePath();
    ctx.fill();

    // Teardrop / upward pointer badge body
    ctx.fillStyle = fill;
    ctx.strokeStyle = rim;
    ctx.lineWidth = Math.max(2, s * 0.05);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(ax, tipY);
    ctx.lineTo(ax + r * 0.78, cy - r * 0.2);
    ctx.arc(ax, cy, r, -0.2, Math.PI + 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // P2 tangerine-coral CVD-safe bottom accent bar
    if (isP2) {
      ctx.strokeStyle = '#FF7A45';
      ctx.lineWidth = Math.max(2.2, s * 0.06);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ax - r * 0.45, cy + r * 0.56);
      ctx.lineTo(ax + r * 0.45, cy + r * 0.56);
      ctx.stroke();
    }

    // Crisp white upward chevron inside badge
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(2.2, s * 0.062 * scale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(ax - r * 0.42, cy + r * 0.1);
    ctx.lineTo(ax, cy - r * 0.36);
    ctx.lineTo(ax + r * 0.42, cy + r * 0.1);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 2P Half-Triggered BOTH_FROGS visual cue:
   * Draws a pulsing radial countdown arc + twin-dot 1/2 badge around matching trigger object(s)
   * when exactly ONE frog has checked in within BOTH_REACH_WINDOW_TICKS, plus a subtle
   * pulsing halo ring around the waiting buddy frog.
   */
  private drawBothFrogsCue(
    ctx: CanvasRenderingContext2D,
    s: number,
    stage: StageData,
    sim: SimState,
    t: number,
    prevPlayers?: RenderPrevSnapshot['players'],
    alpha = 1,
  ): void {
    const waitingFrogIds = new Set<0 | 1>();
    const ruleCount = Math.min(stage.rules.length, LIMITS.MAX_RULES);

    for (let ruleIdx = 0; ruleIdx < ruleCount; ruleIdx++) {
      const rule = stage.rules[ruleIdx];
      if (!rule || !rule.enabled || rule.subject !== RULE_SUBJECT.BOTH_FROGS) continue;

      const t0 = sim.bothReachTimers[ruleIdx * 2] ?? -1;
      const t1 = sim.bothReachTimers[ruleIdx * 2 + 1] ?? -1;
      const p0Active = t0 >= 0 && sim.tick - t0 <= LIMITS.BOTH_REACH_WINDOW_TICKS;
      const p1Active = t1 >= 0 && sim.tick - t1 <= LIMITS.BOTH_REACH_WINDOW_TICKS;
      if (p0Active === p1Active) continue;

      const checkedId: 0 | 1 = p0Active ? 0 : 1;
      const waitingId: 0 | 1 = checkedId === 0 ? 1 : 0;
      const checkedTick = p0Active ? t0 : t1;
      const remaining = Math.max(
        0,
        Math.min(1, 1 - (sim.tick - checkedTick) / LIMITS.BOTH_REACH_WINDOW_TICKS),
      );
      const checkedColor = checkedId === 0 ? '#39C05E' : '#29B6C9';
      const waitingColor = waitingId === 0 ? '#39C05E' : '#29B6C9';
      const checkedFrog = sim.players[checkedId];

      waitingFrogIds.add(waitingId);

      const targets = this.findTriggerCueTargets(stage, sim, rule.trigger, checkedFrog);
      const pulse = 1 + 0.06 * Math.sin(t * 9);

      for (const target of targets) {
        const tx = target.x * s;
        const ty = target.y * s;
        const r = s * 0.62 * pulse;

        ctx.save();
        // Soft cream backing ring
        ctx.strokeStyle = 'rgba(255, 251, 242, 0.75)';
        ctx.lineWidth = Math.max(4, s * 0.11);
        ctx.beginPath();
        ctx.arc(tx, ty, r, 0, Math.PI * 2);
        ctx.stroke();

        // Pulsing radial countdown arc in checked-in frog's color
        ctx.strokeStyle = checkedColor;
        ctx.lineWidth = Math.max(3, s * 0.085);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(tx, ty, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remaining);
        ctx.stroke();

        // Twin-dot 1/2 pill badge right above the trigger
        const badgeW = s * 0.72;
        const badgeH = s * 0.34;
        const bx = tx - badgeW * 0.5;
        const by = Math.max(4, ty - r - badgeH - s * 0.08);
        ctx.fillStyle = '#FFFBF2';
        ctx.strokeStyle = '#24303F';
        ctx.lineWidth = Math.max(1.5, s * 0.04);
        this.roundedRectPath(ctx, bx, by, badgeW, badgeH, badgeH * 0.5, badgeH * 0.5, badgeH * 0.5, badgeH * 0.5);
        ctx.fill();
        ctx.stroke();

        const dotR = badgeH * 0.28;
        const dotY = by + badgeH * 0.5;
        const leftDotX = tx - badgeW * 0.21;
        const rightDotX = tx + badgeW * 0.21;

        // P1 dot (left) & P2 dot (right)
        const dots: ReadonlyArray<{ x: number; filled: boolean; color: string }> = [
          { x: leftDotX, filled: checkedId === 0, color: '#39C05E' },
          { x: rightDotX, filled: checkedId === 1, color: '#29B6C9' },
        ];
        for (const d of dots) {
          if (d.filled) {
            ctx.fillStyle = d.color;
            ctx.beginPath();
            ctx.arc(d.x, dotY, dotR, 0, Math.PI * 2);
            ctx.fill();
          } else {
            ctx.strokeStyle = waitingColor;
            ctx.lineWidth = Math.max(1.6, s * 0.045);
            ctx.globalAlpha = 0.55 + 0.45 * Math.abs(Math.sin(t * 7));
            ctx.beginPath();
            ctx.arc(d.x, dotY, dotR * 0.9, 0, Math.PI * 2);
            ctx.stroke();
            ctx.globalAlpha = 1;
          }
        }

        ctx.restore();
      }
    }

    // Subtle pulsing ring halo around the waiting buddy frog
    for (const waitingId of waitingFrogIds) {
      const wf = sim.players[waitingId];
      if (!wf) continue;
      const wPos = this.resolvePlayerRenderPos(wf, prevPlayers, alpha);
      const color = waitingId === 0 ? '#39C05E' : '#29B6C9';
      const fx = (wPos.x + 0.5) * s;
      const fy = (wPos.y + 0.52) * s;
      const pulse = 0.5 + 0.5 * Math.sin(t * 8);
      const r = s * (0.58 + pulse * 0.14);

      ctx.save();
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.35 + pulse * 0.45;
      ctx.lineWidth = Math.max(2.4, s * 0.065);
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(fx, fy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private findTriggerCueTargets(
    stage: StageData,
    sim: SimState,
    trigger: RuleTrigger,
    checkedFrog: PlayerState | undefined,
  ): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    const matchEntKind = (kind: ActorKind): boolean => {
      switch (trigger) {
        case RULE_TRIGGER.CROWN:
          return kind === ACTOR.CROWN;
        case RULE_TRIGGER.STAR:
          return kind === ACTOR.STAR;
        case RULE_TRIGGER.SPRING:
          return kind === ACTOR.SPRING;
        case RULE_TRIGGER.CHILI:
          return kind === ACTOR.CHILI;
        case RULE_TRIGGER.PORTAL:
          return kind === ACTOR.PORTAL_A || kind === ACTOR.PORTAL_B;
        case RULE_TRIGGER.SWITCH:
          return kind === ACTOR.SWITCH;
        case RULE_TRIGGER.ALL_STARS:
          return kind === ACTOR.STAR;
        case RULE_TRIGGER.CRITTER:
          return kind === ACTOR.CRITTER;
        default:
          return false;
      }
    };

    for (const ent of sim.entities) {
      if (ent.active && matchEntKind(ent.kind)) {
        out.push({ x: ent.x + 0.5, y: ent.y + 0.5 });
      }
    }
    if (out.length > 0) return out;

    if (trigger === RULE_TRIGGER.BUDDY && checkedFrog) {
      return [{ x: checkedFrog.x + 0.5, y: checkedFrog.y + 0.5 }];
    }

    if ((trigger === RULE_TRIGGER.CRATE || trigger === RULE_TRIGGER.SPIKE) && checkedFrog) {
      const targetTile = trigger === RULE_TRIGGER.CRATE ? TILE.CRATE : TILE.SPIKE;
      let bestDist = Infinity;
      let bestPos: { x: number; y: number } | null = null;
      for (let gy = 0; gy < GRID_H; gy++) {
        for (let gx = 0; gx < GRID_W; gx++) {
          if (this.getTile(stage, gx, gy) === targetTile) {
            const d = Math.hypot(gx - checkedFrog.x, gy - checkedFrog.y);
            if (d < bestDist) {
              bestDist = d;
              bestPos = { x: gx + 0.5, y: gy + 0.5 };
            }
          }
        }
      }
      if (bestPos) return [bestPos];
    }

    return out;
  }

  private drawParticles(ctx: CanvasRenderingContext2D, s: number): void {
    const cap = this.particleRing.length;
    if (this.particleCount === 0 || cap === 0) return;

    ctx.save();
    for (let i = 0; i < this.particleCount; i++) {
      const p = this.particleRing[(this.particleHead + i) % cap];
      if (!p) continue;
      const progress = p.life / p.maxLife;
      const alpha = Math.max(0, 1 - progress);
      const px = p.x * s;
      const py = p.y * s;

      ctx.save();
      ctx.globalAlpha = alpha;
      if (p.style === 'confetti') {
        ctx.translate(px, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * s * 0.5, -p.size * s * 0.3, p.size * s, p.size * s * 0.58);
      } else if (p.style === 'spark') {
        this.drawSparkle4(ctx, px, py, p.size * s * (1 - progress * 0.4), p.color);
      } else if (p.style === 'dust') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, p.size * s * (0.7 + progress * 0.7), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.style === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2, s * 0.07 * alpha);
        ctx.beginPath();
        ctx.arc(px, py, (p.size + progress * 0.9) * s, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.style === 'bubble') {
        ctx.fillStyle = p.color;
        ctx.globalAlpha = alpha * 0.46;
        ctx.beginPath();
        ctx.arc(px, py, p.size * s, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(px, py, p.size * s, 0, Math.PI * 2);
        ctx.stroke();
        // Specular shimmer glint on bubble
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(px - p.size * s * 0.32, py - p.size * s * 0.32, p.size * s * 0.22, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.style === 'highFive') {
        const popScale = Math.min(1.18, 0.55 + progress * 2.4) * (1 - progress * 0.25);
        const hr = p.size * s * popScale;
        ctx.translate(px, py);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = '#FFFBF2';
        ctx.lineWidth = Math.max(2, s * 0.055);
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(0, hr * 0.65);
        ctx.bezierCurveTo(-hr * 1.05, hr * 0.05, -hr * 0.95, -hr * 0.8, 0, -hr * 0.22);
        ctx.bezierCurveTo(hr * 0.95, -hr * 0.8, hr * 1.05, hr * 0.05, 0, hr * 0.65);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Tiny golden high-five sparkle beside heart
        this.drawSparkle4(ctx, hr * 0.72, -hr * 0.55, hr * 0.34, '#FFD43B');
      } else if (p.style === 'boingLine' || p.style === 'streak') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(2.4, s * 0.065);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(p.angle) * p.size * s, py + Math.sin(p.angle) * p.size * s);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * Soft warm cream/paper veil outside the buildable 16x10 stage bounds in Edit mode,
   * plus a crisp tactile paper border frame so kids immediately see the exact stage edges.
   */
  private drawEditPaperVeil(
    ctx: CanvasRenderingContext2D,
    vp: StageViewport,
    pal: ThemeProfile,
  ): void {
    const { cssW, cssH, offsetX, offsetY, gridW, gridH } = vp;
    const rightX = offsetX + gridW;
    const botY = offsetY + gridH;

    ctx.save();
    ctx.fillStyle = pal.isNight ? 'rgba(255, 248, 232, 0.24)' : 'rgba(255, 250, 240, 0.56)';
    // Top margin
    if (offsetY > 0) {
      ctx.fillRect(0, 0, cssW, offsetY);
    }
    // Bottom margin
    if (botY < cssH) {
      ctx.fillRect(0, botY, cssW, cssH - botY);
    }
    // Left margin
    if (offsetX > 0) {
      ctx.fillRect(0, offsetY, offsetX, gridH);
    }
    // Right margin
    if (rightX < cssW) {
      ctx.fillRect(rightX, offsetY, cssW - rightX, gridH);
    }

    // Crisp warm tactile border framing the buildable [0..GRID_W] x [0..GRID_H] stage
    ctx.strokeStyle = pal.isNight ? 'rgba(255, 248, 232, 0.62)' : 'rgba(255, 251, 242, 0.9)';
    ctx.lineWidth = 3;
    ctx.strokeRect(offsetX + 0.5, offsetY + 0.5, gridW - 1, gridH - 1);

    ctx.strokeStyle = pal.isNight ? 'rgba(24, 36, 64, 0.45)' : 'rgba(138, 102, 62, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(offsetX + 0.5, offsetY + 0.5, gridW - 1, gridH - 1);
    ctx.restore();
  }

  /**
   * Mario Maker-style Last-Run Frog Ghost Trail shown in Build/Edit mode:
   * faint translucent dotted arc + miniature frog ghost footprints from the last Play run.
   */
  private drawGhostTrail(
    ctx: CanvasRenderingContext2D,
    s: number,
    trail: ReadonlyArray<{ x: number; y: number }>,
    pal: ThemeProfile,
  ): void {
    const len = trail.length;
    if (len === 0) return;

    ctx.save();
    // 1. Batched faint dotted arc connecting continuous segments (breaks on warps/respawns > 2.2 tiles)
    if (len >= 2) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([Math.max(3, s * 0.08), Math.max(5, s * 0.14)]);

      ctx.beginPath();
      let prev = trail[0]!;
      ctx.moveTo(prev.x * s, prev.y * s);
      for (let i = 1; i < len; i++) {
        const pt = trail[i]!;
        if (Math.hypot(pt.x - prev.x, pt.y - prev.y) > 2.2) {
          ctx.moveTo(pt.x * s, pt.y * s);
        } else {
          ctx.lineTo(pt.x * s, pt.y * s);
        }
        prev = pt;
      }

      // Soft cream backing for contrast on both bright and twilight themes
      ctx.strokeStyle = pal.isNight ? 'rgba(255, 251, 242, 0.24)' : 'rgba(255, 251, 242, 0.52)';
      ctx.lineWidth = Math.max(3, s * 0.085);
      ctx.stroke();

      // Translucent emerald frog-path dash
      ctx.strokeStyle = pal.isNight ? 'rgba(116, 232, 164, 0.46)' : 'rgba(57, 192, 94, 0.44)';
      ctx.lineWidth = Math.max(1.8, s * 0.048);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 2. Spaced translucent frog footprints & miniature ghost frog pips
    let lastDrawX = -999;
    let lastDrawY = -999;
    let pipIndex = 0;
    const minDist = 0.55;

    for (let i = 0; i < len; i++) {
      const pt = trail[i]!;
      const isLast = i === len - 1;
      if (!isLast && Math.hypot(pt.x - lastDrawX, pt.y - lastDrawY) < minDist) {
        continue;
      }
      lastDrawX = pt.x;
      lastDrawY = pt.y;

      const frac = len > 1 ? i / (len - 1) : 1;
      const alpha = 0.22 + frac * 0.34;
      const px = pt.x * s;
      const py = pt.y * s;

      if (pipIndex % 3 === 0 || isLast) {
        // Translucent mini ghost-frog silhouette pip (oval body + two tiny eye bumps)
        const r = s * (isLast ? 0.14 : 0.105);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#39C05E';
        ctx.strokeStyle = 'rgba(255, 251, 242, 0.85)';
        ctx.lineWidth = Math.max(1.2, s * 0.032);
        ctx.beginPath();
        ctx.arc(px - r * 0.48, py - r * 0.72, r * 0.42, 0, Math.PI * 2);
        ctx.arc(px + r * 0.48, py - r * 0.72, r * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(px, py, r * 1.15, r * 0.88, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        // Subtle translucent cream-rimmed trail dot
        const dr = s * 0.062;
        ctx.globalAlpha = alpha * 0.9;
        ctx.fillStyle = '#FFFBF2';
        ctx.beginPath();
        ctx.arc(px, py, dr * 1.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#5AD67C';
        ctx.beginPath();
        ctx.arc(px, py, dr * 0.82, 0, Math.PI * 2);
        ctx.fill();
      }
      pipIndex++;
    }

    ctx.restore();
  }

  /**
   * Subtle tactile LEGO-snap placement pop ring & dust puffs when stamping a cell.
   */
  private drawStampBurst(
    ctx: CanvasRenderingContext2D,
    s: number,
    burst: { col: number; row: number; age: number },
    pal: ThemeProfile,
  ): void {
    const age = Math.max(0, Math.min(1, burst.age));
    const inv = 1 - age;
    const easeOut = 1 - inv * inv;
    const cx = (burst.col + 0.5) * s;
    const cy = (burst.row + 0.5) * s;

    ctx.save();
    // Expanding rounded pop square frame
    const boxSize = s * (0.94 + easeOut * 0.34);
    const half = boxSize * 0.5;
    const rad = Math.max(4, s * 0.16);
    ctx.globalAlpha = inv * 0.72;
    ctx.strokeStyle = '#FFD43B';
    ctx.lineWidth = Math.max(2, s * 0.06 * (0.5 + inv * 0.5));
    this.roundedRectPath(ctx, cx - half, cy - half, boxSize, boxSize, rad, rad, rad, rad);
    ctx.stroke();

    // 6 soft radial dust puffs
    const puffDist = s * (0.34 + easeOut * 0.36);
    const puffR = Math.max(1.5, s * 0.105 * (1 - age * 0.62));
    ctx.globalAlpha = inv * 0.78;
    ctx.fillStyle = pal.dustColor;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6 + 0.35;
      const px = cx + Math.cos(a) * puffDist;
      const py = cy + Math.sin(a) * puffDist;
      ctx.moveTo(px + puffR, py);
      ctx.arc(px, py, puffR, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
  }

  private drawEditOverlay(
    ctx: CanvasRenderingContext2D,
    s: number,
    stage: StageData,
    hoverCell: { gx: number; gy: number } | null,
    tool: StampTool,
    pal: ThemeProfile,
    t: number,
  ): void {
    ctx.save();
    // Crisp soft dotted 16x10 grid — batched into a single beginPath() + stroke()
    ctx.strokeStyle = pal.isNight ? 'rgba(255, 255, 255, 0.16)' : 'rgba(36, 48, 63, 0.14)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    const gridHpx = GRID_H * s;
    const gridWpx = GRID_W * s;
    for (let x = 0; x <= GRID_W; x++) {
      const gxPos = x * s + 0.5;
      ctx.moveTo(gxPos, 0);
      ctx.lineTo(gxPos, gridHpx);
    }
    for (let y = 0; y <= GRID_H; y++) {
      const gyPos = y * s + 0.5;
      ctx.moveTo(0, gyPos);
      ctx.lineTo(gridWpx, gyPos);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Show subtle spawn indicators for Frog1 / Frog2 in Edit mode
    for (const a of stage.actors) {
      if (a.kind === ACTOR.FROG1 || (a.kind === ACTOR.FROG2 && stage.twoPlayer)) {
        ctx.strokeStyle = a.kind === ACTOR.FROG1 ? '#39C05E' : '#29B6C9';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        this.roundedRectPath(ctx, a.gx * s + 2, a.gy * s + 2, s - 4, s - 4, 6, 6, 6, 6);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Live Dotted Spring-Arc Preview for every placed Spring (alpha 0.45) using cached trajectories
    const hoverIsSpring =
      hoverCell !== null && tool.kind === 'actor' && tool.actor === ACTOR.SPRING;
    const hasAnySpring = hoverIsSpring || stage.actors.some((a) => a.kind === ACTOR.SPRING);
    if (hasAnySpring) {
      this.ensureSpringBlockingCache(stage);
    }
    for (const a of stage.actors) {
      if (a.kind === ACTOR.SPRING) {
        if (hoverIsSpring && hoverCell && hoverCell.gx === a.gx && hoverCell.gy === a.gy) {
          continue;
        }
        this.drawSpringArcPreview(ctx, s, stage, a.gx, a.gy, a.param, 0.45, t);
      }
    }

    // Live Dotted Spring-Arc Preview for hovered Spring ghost (alpha 0.72)
    if (hoverIsSpring && hoverCell) {
      this.drawSpringArcPreview(ctx, s, stage, hoverCell.gx, hoverCell.gy, tool.param ?? 0, 0.72, t);
    }

    // Hover cell ghost preview
    if (hoverCell) {
      const hx = hoverCell.gx * s;
      const hy = hoverCell.gy * s;
      if (tool.kind === 'eraser') {
        ctx.fillStyle = 'rgba(234, 91, 68, 0.22)';
        ctx.strokeStyle = '#EA5B44';
        ctx.lineWidth = 2.5;
        this.roundedRectPath(ctx, hx + 2, hy + 2, s - 4, s - 4, 8, 8, 8, 8);
        ctx.fill();
        ctx.stroke();
      } else {
        const hoverParam = tool.kind === 'actor' ? (tool.param ?? 0) : 0;
        if (tool.kind === 'actor' && tool.actor === ACTOR.GATE) {
          const cells = getGateFootprint(hoverCell.gx, hoverCell.gy, hoverParam);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.strokeStyle = '#F5B623';
          ctx.lineWidth = 2.5;
          for (const c of cells) {
            this.roundedRectPath(ctx, c.gx * s + 2, c.gy * s + 2, s - 4, s - 4, 8, 8, 8, 8);
            ctx.fill();
            ctx.stroke();
          }
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
          ctx.strokeStyle = '#F5B623';
          ctx.lineWidth = 2.5;
          this.roundedRectPath(ctx, hx + 2, hy + 2, s - 4, s - 4, 8, 8, 8, 8);
          ctx.fill();
          ctx.stroke();
        }

        ctx.globalAlpha = 0.65;
        if (tool.kind === 'tile') {
          if (tool.tile === TILE.GRASS || tool.tile === TILE.DIRT) {
            ctx.fillStyle = pal.soilMain;
            this.roundedRectPath(ctx, hx + 3, hy + 3, s - 6, s - 6, 6, 6, 6, 6);
            ctx.fill();
            if (tool.tile === TILE.GRASS) {
              ctx.fillStyle = pal.grassMain;
              this.roundedRectPath(ctx, hx + 2, hy + 2, s - 4, s * 0.34, 6, 6, 6, 6);
              ctx.fill();
            }
          } else if (tool.tile === TILE.CRATE) {
            this.drawCrateTile(ctx, hx, hy, s, 0, t, pal);
          } else if (tool.tile === TILE.SPIKE) {
            this.drawSpikeTile(ctx, hx, hy, s, pal);
          } else if (tool.tile === TILE.BRIDGE) {
            this.drawBridgeTile(ctx, hx, hy, s, pal);
          } else if (tool.tile === TILE.ICE) {
            this.drawIceTile(ctx, hx, hy, s, false, false, false);
          } else if (tool.tile === TILE.MOVER_H || tool.tile === TILE.MOVER_V) {
            this.drawMovers(ctx, s, [
              {
                gx: hoverCell.gx,
                gy: hoverCell.gy,
                axis: tool.tile === TILE.MOVER_H ? 0 : 1,
                x: hoverCell.gx,
                y: hoverCell.gy,
                prevX: hoverCell.gx,
                prevY: hoverCell.gy,
                phase: 0,
              },
            ]);
          }
        } else {
          const cx = (hoverCell.gx + 0.5) * s;
          const cy = (hoverCell.gy + 0.5) * s;
          if (tool.actor === ACTOR.SPRING) {
            this.drawSpring(ctx, cx, (hoverCell.gy + 1) * s, s, 0, hoverParam);
          } else if (tool.actor === ACTOR.CROWN) {
            const existingCrown = stage.actors.find((a) => a.kind === ACTOR.CROWN);
            const starLocked =
              tool.param !== undefined ? (tool.param & 1) !== 0 : existingCrown?.param === 1;
            this.drawCrown(ctx, cx, cy, s, t, starLocked);
          } else if (tool.actor === ACTOR.STAR) this.drawStar(ctx, cx, cy, s, t);
          else if (tool.actor === ACTOR.CHILI) this.drawChili(ctx, cx, cy, s, 1);
          else if (tool.actor === ACTOR.PORTAL_A) this.drawPortal(ctx, cx, cy, s, '#2E8BE6', '#8AD8FF', t);
          else if (tool.actor === ACTOR.PORTAL_B) this.drawPortal(ctx, cx, cy, s, '#EA5B44', '#FFB385', t);
          else if (tool.actor === ACTOR.SHROOM) this.drawShroom(ctx, cx, (hoverCell.gy + 1) * s, s);
          else if (tool.actor === ACTOR.FLOWER) this.drawFlower(ctx, cx, (hoverCell.gy + 1) * s, s, t);
          else if (tool.actor === ACTOR.SWITCH) {
            this.drawSwitch(ctx, cx, (hoverCell.gy + 1) * s, s, hoverParam, false, false, 0, 'edit', t);
          } else if (tool.actor === ACTOR.GATE) {
            this.drawGate(ctx, s, hoverCell.gx, hoverCell.gy, hoverParam, false, 'edit', t, pal.isWinter);
          } else if (tool.actor === ACTOR.CRITTER) {
            this.drawCritter(ctx, cx, (hoverCell.gy + 1) * s, s, hoverParam, 0, 0, 'edit', t, 0);
          } else if (tool.actor === ACTOR.FROG1 || tool.actor === ACTOR.FROG2) {
            const ghostPlayer: PlayerState = {
              id: tool.actor === ACTOR.FROG2 ? 1 : 0,
              x: hoverCell.gx,
              y: hoverCell.gy,
              vx: 0,
              vy: 0,
              spawnX: hoverCell.gx,
              spawnY: hoverCell.gy,
              facing: 1,
              grounded: true,
              coyoteTicks: 0,
              jumpBufTicks: 0,
              squashX: 1,
              squashY: 1,
              speedTicks: 0,
              portalCdTicks: 0,
              portalLockId: 0,
              respawnTicks: 0,
              prevJump: false,
              trail: [],
            };
            this.drawFrog(ctx, s, ghostPlayer, undefined, t, false, pal);
          }
        }
      }
    }
    ctx.restore();
  }

  private computeStageBlockingSignature(stage: StageData): string {
    let h = 0x811c9dc5;
    const tiles = stage.tiles;
    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i]!;
      const solidBit =
        tile === TILE.GRASS ||
        tile === TILE.DIRT ||
        tile === TILE.CRATE ||
        tile === TILE.SPIKE ||
        tile === TILE.ICE
          ? 1
          : 0;
      h ^= solidBit + (i & 15);
      h = Math.imul(h, 0x01000193);
    }
    let gateSig = '';
    for (let i = 0; i < stage.actors.length; i++) {
      const a = stage.actors[i]!;
      if (a.kind === ACTOR.GATE && isGateSolid(a.param, false)) {
        gateSig += `|${a.gx},${a.gy},${a.param}`;
      }
    }
    return `${h >>> 0}${gateSig}`;
  }

  private ensureSpringBlockingCache(stage: StageData): void {
    const sig = this.computeStageBlockingSignature(stage);
    if (sig === this.lastSpringBlockingSig) return;
    this.lastSpringBlockingSig = sig;
    this.springArcCache.clear();
    this.cachedGateSolidSet.clear();
    for (const a of stage.actors) {
      if (a.kind === ACTOR.GATE && isGateSolid(a.param, false)) {
        for (const c of getGateFootprint(a.gx, a.gy, a.param)) {
          this.cachedGateSolidSet.add(tileIndex(c.gx, c.gy));
        }
      }
    }
  }

  private getSpringArcTrajectory(
    stage: StageData,
    springGx: number,
    springGy: number,
    mode: number,
  ): ReadonlyArray<{ x: number; y: number }> {
    const key = `${springGx}:${springGy}:${mode}`;
    const cached = this.springArcCache.get(key);
    if (cached) return cached;

    const launch =
      mode === 1 || mode === 2
        ? getSpringLaunchVelocity(mode, 0, 1)
        : { vx: 0, vy: -12.6 };

    const gateSolidSet = this.cachedGateSolidSet;
    const isBlocked = (gx: number, gy: number): boolean => {
      if (gateSolidSet.has(tileIndex(gx, gy))) return true;
      const tile = this.getTile(stage, gx, gy);
      return (
        tile === TILE.GRASS ||
        tile === TILE.DIRT ||
        tile === TILE.CRATE ||
        tile === TILE.SPIKE ||
        tile === TILE.ICE
      );
    };

    const GRAVITY = 18.5;
    const MAX_FALL_VY = 14.5;
    const AIR_DECEL = 5.5;
    const maxTicks = 96;

    const traj: Array<{ x: number; y: number }> = [];
    let px = springGx + 0.5;
    let py = springGy + 0.45;
    let vx = launch.vx;
    let vy = launch.vy;
    traj.push({ x: px, y: py });

    for (let tick = 1; tick <= maxTicks; tick++) {
      const decelStep = AIR_DECEL * FIXED_DT;
      if (Math.abs(vx) <= decelStep) {
        vx = 0;
      } else {
        vx -= Math.sign(vx) * decelStep;
      }
      vy = Math.min(vy + GRAVITY * FIXED_DT, MAX_FALL_VY);
      px += vx * FIXED_DT;
      py += vy * FIXED_DT;

      if (px < 0.05 || px > GRID_W - 0.05 || py > GRID_H - 0.05) {
        break;
      }
      if (tick > 4 && py >= 0 && py < GRID_H) {
        if (isBlocked(Math.floor(px), Math.floor(py))) {
          break;
        }
      }
      traj.push({ x: px, y: py });
      // Upright vertical spring stops cleanly at apex to avoid double-drawing descending dots
      if (mode !== 1 && mode !== 2 && vy >= 0) {
        break;
      }
    }

    if (this.springArcCache.size >= MAX_SPRING_ARC_CACHE) {
      this.springArcCache.clear();
    }
    this.springArcCache.set(key, traj);
    return traj;
  }

  /**
   * Edit-mode live dotted spring parabola preview:
   * Integrates exact 60Hz kinematics via getSpringLaunchVelocity(param, 0, 1) for angled springs
   * (1 ↗ / 2 ↖) and { vx: 0, vy: -12.6 } for upright (0 ↑) with GRAVITY=18.5 & AIR_DECEL=5.5,
   * clipping cleanly at solid tiles, initially-solid gates, or stage bounds.
   * Trajectories are cached per stage blocking signature + spring coordinates/mode.
   */
  private drawSpringArcPreview(
    ctx: CanvasRenderingContext2D,
    s: number,
    stage: StageData,
    springGx: number,
    springGy: number,
    springParam: number,
    alpha: number,
    t: number,
  ): void {
    const mode = (springParam | 0) & 0x0f;
    const traj = this.getSpringArcTrajectory(stage, springGx, springGy, mode);
    if (traj.length < 2) return;

    ctx.save();
    const tickStride = 4.6;
    const phase = (t * 2.2) % 1;
    const maxDots = 18;

    for (let i = 0; i < maxDots; i++) {
      const fIdx = (i + phase) * tickStride;
      const idx0 = Math.floor(fIdx);
      if (idx0 >= traj.length - 1) break;
      const frac = fIdx - idx0;
      const p0 = traj[idx0]!;
      const p1 = traj[idx0 + 1]!;
      const dx = p0.x + (p1.x - p0.x) * frac;
      const dy = p0.y + (p1.y - p0.y) * frac;
      if (dy < -0.25) continue;

      const progress = i / maxDots;
      const fade = Math.max(0.22, 1 - progress * 0.7);
      const radius = (2.6 + (1 - progress) * 1.4) * (s / 44);
      const isGold = i % 2 === 1;

      // Soft dark rim for readability over bright clouds/sky
      ctx.globalAlpha = alpha * fade * 0.28;
      ctx.fillStyle = '#24303F';
      ctx.beginPath();
      ctx.arc(dx * s, dy * s + 0.8, radius + 0.8, 0, Math.PI * 2);
      ctx.fill();

      // Alternating crisp white & warm gold dots
      ctx.globalAlpha = alpha * fade;
      ctx.fillStyle = isGold ? '#FFD644' : '#FFFFFF';
      ctx.beginPath();
      ctx.arc(dx * s, dy * s, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSparkle4(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    color: string,
  ): void {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.quadraticCurveTo(cx, cy, cx + r, cy);
    ctx.quadraticCurveTo(cx, cy, cx, cy + r);
    ctx.quadraticCurveTo(cx, cy, cx - r, cy);
    ctx.quadraticCurveTo(cx, cy, cx, cy - r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private roundedRectPath(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    rTL: number,
    rTR: number,
    rBR: number,
    rBL: number,
  ): void {
    ctx.beginPath();
    ctx.moveTo(x + rTL, y);
    ctx.lineTo(x + w - rTR, y);
    if (rTR > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + rTR);
    ctx.lineTo(x + w, y + h - rBR);
    if (rBR > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - rBR, y + h);
    ctx.lineTo(x + rBL, y + h);
    if (rBL > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - rBL);
    ctx.lineTo(x, y + rTL);
    if (rTL > 0) ctx.quadraticCurveTo(x, y, x + rTL, y);
    ctx.closePath();
  }
}
