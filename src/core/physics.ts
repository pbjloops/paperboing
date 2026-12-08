/**
 * Deterministic 60Hz pure-core platformer physics for PaperBoing.
 * Coordinate space: tile units 0..16 x 0..10 (1 tile = 1.0 unit).
 * PlayerState.x/y, EntityState.x/y, MoverState.x/y use 1x1 cell top-left coordinates.
 * Player hitbox (w=0.68, h=0.72) is centered horizontally and bottom-aligned to y + 1.0.
 */

import {
  ACTOR,
  FIXED_DT,
  GRID_H,
  GRID_W,
  INPUT,
  LIMITS,
  RULE_ACTION,
  RULE_TRIGGER,
  TILE,
  TILE_COUNT,
  getGateFootprint,
  getGateSpan,
  getSpringLaunchVelocity,
  isGateBridge,
  isGateOpen,
  isGateSolid,
  tileIndex,
  type ActorKind,
  type CrumbleState,
  type EntityState,
  type GridCell,
  type InputFrame,
  type MoverState,
  type PlayerState,
  type RuleTrigger,
  type SimState,
  type StageData,
} from './types';
import { nextRng } from './rng';
import { applyTriggers, type TriggerHit } from './rules_vm';

export {
  getGateSpan,
  getGateFootprint,
  isGateBridge,
  isGateOpen,
  isGateSolid,
  getSpringLaunchVelocity,
  type GridCell,
};

// Hitbox offsets inside a 1x1 player cell [x, x+1] x [y, y+1]
const HB_W = 0.68;
const HB_H = 0.72;
const HB_LEFT = (1 - HB_W) * 0.5; // 0.16
const HB_RIGHT = 1 - HB_LEFT; // 0.84
const HB_TOP = 1 - HB_H; // 0.28
const HB_BOTTOM = 1.0;

// Joyful toy-platformer kinematics (tiles/s and tiles/s^2)
const GRAVITY = 18.5;
const MAX_FALL_VY = 14.5;
const MAX_RUN_VX = 6.4;
const TURBO_RUN_VX = 9.6;
const GROUND_ACCEL = 42.0;
const TURBO_GROUND_ACCEL = 54.0;
const AIR_ACCEL = 24.0;
const TURBO_AIR_ACCEL = 32.0;
const GROUND_DECEL = 38.0;
const AIR_DECEL = 5.5;
const ICE_ACCEL = 15.0;
const TURBO_ICE_ACCEL = 22.0;
const ICE_DECEL = 3.8;
const ICE_OVERSPEED_DECAY = 3.2;
const AIR_OVERSPEED_DECAY = 0.8;
const GROUND_OVERSPEED_DECAY = 18.0;
const CRITTER_ICE_SPEED_MULT = 1.5;
const JUMP_VY = -9.3;
const TURBO_JUMP_VY = -10.2;
const COYOTE_TICKS = 6;
const JUMP_BUF_TICKS = 6;

const CRUMBLE_RESPAWN_TICKS = 150; // 2.5s at 60Hz
const OOB_RESPAWN_TICKS = 20;
const MOVER_SPEED = 1.8;
const MOVER_AMP = 1.5;
const TRAIL_MAX_AGE = 34;

// Critter patrol kinematics & hitbox
const CRITTER_GENTLE_SPEED = 1.6;
const CRITTER_BRISK_SPEED = 3.0;
const CRIT_LEFT = 0.14;
const CRIT_RIGHT = 0.86;
const CRIT_TOP = 0.28;
const CRIT_BOTTOM = 1.0;

// Switch anti-jitter debounce
const SWITCH_DEBOUNCE_TICKS = 12;

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

function clampGridX(x: number): number {
  return Math.max(0, Math.min(GRID_W - 1, Math.floor(x)));
}

function clampGridY(y: number): number {
  return Math.max(0, Math.min(GRID_H - 1, Math.floor(y)));
}

function getTileSafe(stage: StageData, gx: number, gy: number): number {
  if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) {
    return TILE.EMPTY;
  }
  const idx = tileIndex(gx, gy);
  if (idx < 0 || idx >= stage.tiles.length) {
    return TILE.EMPTY;
  }
  return stage.tiles[idx] ?? TILE.EMPTY;
}

function isSpawnBlockedTile(tile: number): boolean {
  return (
    tile === TILE.GRASS ||
    tile === TILE.DIRT ||
    tile === TILE.CRATE ||
    tile === TILE.MOVER_H ||
    tile === TILE.MOVER_V ||
    tile === TILE.SPIKE ||
    tile === TILE.ICE
  );
}

function isSupportTile(tile: number): boolean {
  return (
    tile === TILE.GRASS ||
    tile === TILE.DIRT ||
    tile === TILE.CRATE ||
    tile === TILE.BRIDGE ||
    tile === TILE.MOVER_H ||
    tile === TILE.MOVER_V ||
    tile === TILE.ICE
  );
}

function isStandingOnIce(
  stage: StageData,
  x: number,
  y: number,
  leftOff: number,
  rightOff: number,
  bottomOff: number,
): boolean {
  const belowGy = Math.floor(y + bottomOff + 0.05);
  if (belowGy < 0 || belowGy >= GRID_H) {
    return false;
  }
  const centerGx = clampGridX(x + 0.5);
  const centerTile = getTileSafe(stage, centerGx, belowGy);
  if (centerTile === TILE.ICE) {
    return true;
  }
  if (centerTile !== TILE.EMPTY && centerTile !== TILE.MOVER_H && centerTile !== TILE.MOVER_V) {
    return false;
  }
  const minGx = clampGridX(x + leftOff + 0.04);
  const maxGx = clampGridX(x + rightOff - 0.04);
  for (let gx = minGx; gx <= maxGx; gx += 1) {
    if (getTileSafe(stage, gx, belowGy) === TILE.ICE) {
      return true;
    }
  }
  return false;
}

function buildStageGateSolidMap(stage: StageData, switchOn: boolean): Uint8Array {
  const map = new Uint8Array(TILE_COUNT);
  const actorLimit = Math.min(stage.actors.length, LIMITS.MAX_ACTORS);
  for (let i = 0; i < actorLimit; i += 1) {
    const actor = stage.actors[i];
    if (!actor || actor.kind !== ACTOR.GATE) {
      continue;
    }
    const param = (actor.param | 0) & 0x0f;
    if (!isGateSolid(param, switchOn)) {
      continue;
    }
    const gx = Number.isFinite(actor.gx) ? Math.max(0, Math.min(GRID_W - 1, Math.round(actor.gx))) : 0;
    const gy = Number.isFinite(actor.gy) ? Math.max(0, Math.min(GRID_H - 1, Math.round(actor.gy))) : 0;
    const cells = getGateFootprint(gx, gy, param);
    for (let c = 0; c < cells.length; c += 1) {
      const cell = cells[c];
      if (cell) {
        map[tileIndex(cell.gx, cell.gy)] = 1;
      }
    }
  }
  return map;
}

/**
 * Finds a safe non-solid spawn cell near (preferX, preferY), avoiding solid tiles and solid gates.
 * Scans outward in increasing radius, preferring open air above supportive ground,
 * and falls back to (1, 6) if the entire stage is solid.
 */
export function findSafeSpawn(
  stage: StageData,
  preferX: number,
  preferY: number,
  switchOn = false,
): { x: number; y: number } {
  const px = Number.isFinite(preferX) ? Math.max(0, Math.min(GRID_W - 1, Math.round(preferX))) : 1;
  const py = Number.isFinite(preferY) ? Math.max(0, Math.min(GRID_H - 1, Math.round(preferY))) : 6;
  const gateSolidMap = buildStageGateSolidMap(stage, switchOn);

  const isCellBlocked = (gx: number, gy: number): boolean =>
    isSpawnBlockedTile(getTileSafe(stage, gx, gy)) || gateSolidMap[tileIndex(gx, gy)] === 1;

  const isCellSupport = (gx: number, gy: number): boolean =>
    isSupportTile(getTileSafe(stage, gx, gy)) || gateSolidMap[tileIndex(gx, gy)] === 1;

  if (!isCellBlocked(px, py)) {
    return { x: px, y: py };
  }

  const maxRadius = Math.max(GRID_W, GRID_H);
  let fallbackOpen: { x: number; y: number } | null = null;

  for (let r = 1; r <= maxRadius; r += 1) {
    // Check upward first so buried spawns pop neatly onto the surface
    for (let dy = -r; dy <= r; dy += 1) {
      const gy = py + dy;
      if (gy < 0 || gy >= GRID_H) {
        continue;
      }
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) {
          continue;
        }
        const gx = px + dx;
        if (gx < 0 || gx >= GRID_W) {
          continue;
        }
        if (isCellBlocked(gx, gy)) {
          continue;
        }
        if (gy + 1 < GRID_H && isCellSupport(gx, gy + 1)) {
          return { x: gx, y: gy };
        }
        if (!fallbackOpen) {
          fallbackOpen = { x: gx, y: gy };
        }
      }
    }
  }

  return fallbackOpen ?? { x: 1, y: 6 };
}

function makePlayer(
  stage: StageData,
  id: 0 | 1,
  preferX: number,
  preferY: number,
): PlayerState {
  const safe = findSafeSpawn(stage, preferX, preferY, false);
  const belowTile = safe.y + 1 < GRID_H ? getTileSafe(stage, safe.x, safe.y + 1) : TILE.EMPTY;
  const gateSolidMap = buildStageGateSolidMap(stage, false);
  const grounded =
    isSupportTile(belowTile) ||
    (safe.y + 1 < GRID_H && gateSolidMap[tileIndex(safe.x, safe.y + 1)] === 1);

  return {
    id,
    x: safe.x,
    y: safe.y,
    vx: 0,
    vy: 0,
    spawnX: safe.x,
    spawnY: safe.y,
    facing: 1,
    grounded,
    coyoteTicks: grounded ? COYOTE_TICKS : 0,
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
}

/**
 * Constructs a fresh deterministic simulation state from a StageData definition.
 */
export function createSim(stage: StageData): SimState {
  const actorLimit = Math.min(stage.actors.length, LIMITS.MAX_ACTORS);
  let p1PreferX = 1;
  let p1PreferY = 7;
  let hasP1 = false;
  let p2PreferX = 0;
  let p2PreferY = 7;
  let hasP2 = false;

  const entities: EntityState[] = [];
  let coinsTotal = 0;
  let nextEntityId = 1;

  for (let i = 0; i < actorLimit; i += 1) {
    const actor = stage.actors[i];
    if (!actor) {
      continue;
    }
    const gx = Number.isFinite(actor.gx) ? Math.max(0, Math.min(GRID_W - 1, Math.round(actor.gx))) : 0;
    const gy = Number.isFinite(actor.gy) ? Math.max(0, Math.min(GRID_H - 1, Math.round(actor.gy))) : 0;

    if (actor.kind === ACTOR.FROG1) {
      if (!hasP1) {
        p1PreferX = gx;
        p1PreferY = gy;
        hasP1 = true;
      }
      continue;
    }
    if (actor.kind === ACTOR.FROG2) {
      if (!hasP2) {
        p2PreferX = gx;
        p2PreferY = gy;
        hasP2 = true;
      }
      continue;
    }

    if (entities.length >= LIMITS.MAX_ENTITIES) {
      continue;
    }

    if (actor.kind === ACTOR.STAR) {
      coinsTotal += 1;
    }

    const param = (actor.param | 0) & 0x0f;
    let initVx = 0;
    if (actor.kind === ACTOR.CRITTER) {
      const speed = (param & 1) !== 0 ? CRITTER_BRISK_SPEED : CRITTER_GENTLE_SPEED;
      const dir = (param & 4) !== 0 ? -1 : 1;
      initVx = dir * speed;
    }

    entities.push({
      id: nextEntityId,
      kind: actor.kind,
      gx,
      gy,
      x: gx,
      y: gy,
      vx: initVx,
      vy: 0,
      active: true,
      animTicks: 0,
      cooldownTicks: 0,
      param,
    });
    nextEntityId += 1;
  }

  if (!hasP2) {
    p2PreferX = p1PreferX > 0 ? p1PreferX - 1 : Math.min(GRID_W - 1, p1PreferX + 1);
    p2PreferY = p1PreferY;
  }

  const players: PlayerState[] = [makePlayer(stage, 0, p1PreferX, p1PreferY)];
  if (stage.twoPlayer) {
    players.push(makePlayer(stage, 1, p2PreferX, p2PreferY));
  }

  const movers: MoverState[] = [];
  const crumbles: CrumbleState[] = [];
  const tileLimit = Math.min(stage.tiles.length, TILE_COUNT);

  for (let idx = 0; idx < tileLimit; idx += 1) {
    const tile = stage.tiles[idx] ?? TILE.EMPTY;
    const gx = idx % GRID_W;
    const gy = Math.floor(idx / GRID_W);

    if (tile === TILE.MOVER_H || tile === TILE.MOVER_V) {
      movers.push({
        gx,
        gy,
        axis: tile === TILE.MOVER_H ? 0 : 1,
        x: gx,
        y: gy,
        prevX: gx,
        prevY: gy,
        phase: 0,
      });
    } else if (tile === TILE.CRATE) {
      crumbles.push({
        gx,
        gy,
        state: 0,
        timer: 0,
      });
    }
  }

  const bothReachTimers = new Int32Array(LIMITS.MAX_RULES * 2);
  bothReachTimers.fill(-1);

  return {
    tick: 0,
    rngState: nextRng(((stage.seed | 0) >>> 0) ^ 0xa5a51337),
    status: 'playing',
    winTicks: 0,
    coinsCollected: 0,
    coinsTotal,
    screenShake: 0,
    switchOn: false,
    switchCooldownTicks: 0,
    allStarsFired: false,
    pressureHeld: false,
    switchTouchMask: new Uint8Array(LIMITS.MAX_ENTITIES),
    players,
    entities,
    movers,
    crumbles,
    ruleCooldowns: new Uint16Array(LIMITS.MAX_RULES * 2),
    activeRuleGlow: new Uint8Array(LIMITS.MAX_RULES),
    bothReachTimers,
    events: [],
  };
}

function buildCrumbleMap(crumbles: readonly CrumbleState[]): Uint8Array {
  // 0 = no crumble or solid, 1 = shaking (solid), 2 = gone (non-solid)
  const map = new Uint8Array(TILE_COUNT);
  for (let i = 0; i < crumbles.length; i += 1) {
    const c = crumbles[i];
    if (c && c.gx >= 0 && c.gx < GRID_W && c.gy >= 0 && c.gy < GRID_H) {
      map[tileIndex(c.gx, c.gy)] = c.state;
    }
  }
  return map;
}

function buildGateSolidMap(entities: readonly EntityState[], switchOn: boolean): Uint8Array {
  const map = new Uint8Array(TILE_COUNT);
  for (let i = 0; i < entities.length; i += 1) {
    const ent = entities[i];
    if (!ent || !ent.active || ent.kind !== ACTOR.GATE) {
      continue;
    }
    if (!isGateSolid(ent.param, switchOn)) {
      continue;
    }
    const cells = getGateFootprint(ent.gx, ent.gy, ent.param);
    for (let c = 0; c < cells.length; c += 1) {
      const cell = cells[c];
      if (cell) {
        map[tileIndex(cell.gx, cell.gy)] = 1;
      }
    }
  }
  return map;
}

function isSolidTile(
  stage: StageData,
  crumbleMap: Uint8Array,
  gateSolidMap: Uint8Array,
  gx: number,
  gy: number,
): boolean {
  if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) {
    return false;
  }
  const idx = tileIndex(gx, gy);
  if (gateSolidMap[idx] === 1) {
    return true;
  }
  const tile = idx < stage.tiles.length ? (stage.tiles[idx] ?? TILE.EMPTY) : TILE.EMPTY;
  if (tile === TILE.GRASS || tile === TILE.DIRT || tile === TILE.SPIKE || tile === TILE.ICE) {
    return true;
  }
  if (tile === TILE.CRATE) {
    return (crumbleMap[idx] ?? 0) !== 2;
  }
  return false;
}

function isPlayerBoxClear(
  stage: StageData,
  crumbleMap: Uint8Array,
  gateSolidMap: Uint8Array,
  px: number,
  py: number,
): boolean {
  const xL = px + HB_LEFT;
  const xR = px + HB_RIGHT;
  const yT = py + HB_TOP;
  const yB = py + HB_BOTTOM;
  if (xL < -0.001 || xR > GRID_W + 0.001 || yT < -1.5 || yB > GRID_H + 0.001) {
    return false;
  }
  const minGx = Math.floor(xL + 0.03);
  const maxGx = Math.floor(xR - 0.03);
  const minGy = Math.floor(yT + 0.03);
  const maxGy = Math.floor(yB - 0.03);
  for (let gy = minGy; gy <= maxGy; gy += 1) {
    if (gy < 0 || gy >= GRID_H) continue;
    for (let gx = minGx; gx <= maxGx; gx += 1) {
      if (gx < 0 || gx >= GRID_W) continue;
      if (isSolidTile(stage, crumbleMap, gateSolidMap, gx, gy)) {
        return false;
      }
    }
  }
  return true;
}

/**
 * 4-Tier Deterministic Anti-Crush Pop-Out when a solid Gate overlaps a player hitbox:
 * 1) Pop UP onto top of overlapping gate (drawbridge materializing under falling frog)
 * 2) Pop laterally to closer clear side (1x2 door closing on frog)
 * 3) Local open-cell spiral search radius 1..3
 * 4) Safe spawn fallback + bubble FX
 */
function resolveGateAntiCrush(
  state: SimState,
  stage: StageData,
  crumbleMap: Uint8Array,
  gateSolidMap: Uint8Array,
  player: PlayerState,
): void {
  const minGx = Math.floor(player.x + HB_LEFT + 0.03);
  const maxGx = Math.floor(player.x + HB_RIGHT - 0.03);
  const minGy = Math.floor(player.y + HB_TOP + 0.03);
  const maxGy = Math.floor(player.y + HB_BOTTOM - 0.03);

  let overlapsGate = false;
  let minGateGx = GRID_W;
  let maxGateGx = -1;
  let minGateGy = GRID_H;

  for (let gy = minGy; gy <= maxGy; gy += 1) {
    if (gy < 0 || gy >= GRID_H) continue;
    for (let gx = minGx; gx <= maxGx; gx += 1) {
      if (gx < 0 || gx >= GRID_W) continue;
      if (gateSolidMap[tileIndex(gx, gy)] === 1) {
        overlapsGate = true;
        if (gx < minGateGx) minGateGx = gx;
        if (gx > maxGateGx) maxGateGx = gx;
        if (gy < minGateGy) minGateGy = gy;
      }
    }
  }

  if (!overlapsGate) {
    return;
  }

  // Tier 1: Pop UP onto top of overlapping gate
  const upY = minGateGy - HB_BOTTOM;
  if (isPlayerBoxClear(stage, crumbleMap, gateSolidMap, player.x, upY)) {
    player.y = upY;
    player.grounded = true;
    player.vy = Math.min(player.vy, 0);
    return;
  }

  // Tier 2: Pop laterally to closer clear side
  const leftX = minGateGx - HB_RIGHT;
  const rightX = maxGateGx + 1 - HB_LEFT;
  const candidates =
    Math.abs(player.x - leftX) <= Math.abs(player.x - rightX)
      ? [leftX, rightX]
      : [rightX, leftX];
  for (let i = 0; i < candidates.length; i += 1) {
    const cx = candidates[i]!;
    if (isPlayerBoxClear(stage, crumbleMap, gateSolidMap, cx, player.y)) {
      player.x = cx;
      player.vx = 0;
      return;
    }
  }

  // Tier 3: Deterministic local open-cell spiral search radius 1..3
  const centerGx = clampGridX(player.x + 0.5);
  const centerGy = clampGridY(player.y + 0.5);
  for (let r = 1; r <= 3; r += 1) {
    for (let dy = -r; dy <= r; dy += 1) {
      const gy = centerGy + dy;
      if (gy < 0 || gy >= GRID_H) continue;
      for (let dx = -r; dx <= r; dx += 1) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const gx = centerGx + dx;
        if (gx < 0 || gx >= GRID_W) continue;
        if (isPlayerBoxClear(stage, crumbleMap, gateSolidMap, gx, gy)) {
          player.x = gx;
          player.y = gy;
          player.vx = 0;
          player.vy = 0;
          player.grounded = false;
          return;
        }
      }
    }
  }

  // Tier 4: Fallback to safe spawn + bubble FX
  const safe = findSafeSpawn(stage, player.spawnX, player.spawnY, state.switchOn);
  player.x = safe.x;
  player.y = safe.y;
  player.vx = 0;
  player.vy = 0;
  player.grounded = false;
  state.events.push({ type: 'fx', kind: 'bubble', x: player.x + 0.5, y: player.y + 0.5 });
}

function stepCritters(
  state: SimState,
  stage: StageData,
  crumbleMap: Uint8Array,
  gateSolidMap: Uint8Array,
): void {
  for (let i = 0; i < state.entities.length; i += 1) {
    const ent = state.entities[i];
    if (!ent || !ent.active || ent.kind !== ACTOR.CRITTER) {
      continue;
    }

    const speed = (ent.param & 1) !== 0 ? CRITTER_BRISK_SPEED : CRITTER_GENTLE_SPEED;
    const initDir: -1 | 1 = (ent.param & 4) !== 0 ? -1 : 1;
    const dir: -1 | 1 = ent.vx < 0 ? -1 : ent.vx > 0 ? 1 : initDir;
    const ledgeTurn = (ent.param & 2) === 0;
    ent.vx = dir * speed;

    // Gravity & floor landing
    const prevBottom = ent.y + CRIT_BOTTOM;
    ent.vy = Math.min(ent.vy + GRAVITY * FIXED_DT, MAX_FALL_VY);
    ent.y += ent.vy * FIXED_DT;

    let grounded = false;
    const minGxY = clampGridX(ent.x + CRIT_LEFT + 0.02);
    const maxGxY = clampGridX(ent.x + CRIT_RIGHT - 0.02);
    if (ent.vy >= 0) {
      const bottomGy = Math.floor(ent.y + CRIT_BOTTOM);
      if (bottomGy >= 0 && bottomGy < GRID_H) {
        for (let gx = minGxY; gx <= maxGxY; gx += 1) {
          const tile = getTileSafe(stage, gx, bottomGy);
          const solid = isSolidTile(stage, crumbleMap, gateSolidMap, gx, bottomGy);
          const oneWayBridge = tile === TILE.BRIDGE && prevBottom <= bottomGy + 0.18;
          if (solid || oneWayBridge) {
            ent.y = bottomGy - CRIT_BOTTOM;
            ent.vy = 0;
            grounded = true;
            break;
          }
        }
      }
    }

    // Wall-only critter OOB fall -> respawn cleanly at anchor (ent.gx, ent.gy)
    if (ent.y > GRID_H + 1.5) {
      ent.x = ent.gx;
      ent.y = ent.gy;
      ent.vx = initDir * speed;
      ent.vy = 0;
      ent.animTicks = 12;
      continue;
    }

    // NaN / Infinity guard
    if (
      !Number.isFinite(ent.x) ||
      !Number.isFinite(ent.y) ||
      !Number.isFinite(ent.vx) ||
      !Number.isFinite(ent.vy)
    ) {
      ent.x = ent.gx;
      ent.y = ent.gy;
      ent.vx = initDir * speed;
      ent.vy = 0;
      continue;
    }

    // Horizontal advance with bounds, wall/closed-gate/spike turn, and ledge-turn probe
    const onIce =
      grounded && isStandingOnIce(stage, ent.x, ent.y, CRIT_LEFT, CRIT_RIGHT, CRIT_BOTTOM);
    const effectiveSpeed = onIce ? speed * CRITTER_ICE_SPEED_MULT : speed;
    ent.vx = dir * effectiveSpeed;
    const nextX = ent.x + ent.vx * FIXED_DT;
    let turnAround = false;

    if (dir > 0 && nextX + CRIT_RIGHT >= GRID_W) {
      ent.x = GRID_W - CRIT_RIGHT;
      turnAround = true;
    } else if (dir < 0 && nextX + CRIT_LEFT <= 0) {
      ent.x = -CRIT_LEFT;
      turnAround = true;
    }

    if (!turnAround) {
      const yTop = ent.y + CRIT_TOP + 0.04;
      const yBot = ent.y + CRIT_BOTTOM - 0.04;
      if (yBot > 0 && yTop < GRID_H) {
        const minGyX = clampGridY(yTop);
        const maxGyX = clampGridY(yBot);
        const leadGx = dir > 0 ? Math.floor(nextX + CRIT_RIGHT) : Math.floor(nextX + CRIT_LEFT);
        if (leadGx >= 0 && leadGx < GRID_W) {
          for (let gy = minGyX; gy <= maxGyX; gy += 1) {
            if (isSolidTile(stage, crumbleMap, gateSolidMap, leadGx, gy)) {
              if (dir > 0 && ent.x + CRIT_RIGHT <= leadGx + 0.05) {
                ent.x = leadGx - CRIT_RIGHT;
              } else if (dir < 0 && ent.x + CRIT_LEFT >= leadGx + 0.95) {
                ent.x = leadGx + 1 - CRIT_LEFT;
              }
              turnAround = true;
              break;
            }
          }
        }
      }
    }

    if (!turnAround && ledgeTurn && grounded) {
      const probeX = dir > 0 ? nextX + CRIT_RIGHT : nextX + CRIT_LEFT;
      const probeGx = Math.floor(probeX);
      const belowGy = Math.floor(ent.y + CRIT_BOTTOM + 0.08);
      let safeSupport = false;
      if (probeGx >= 0 && probeGx < GRID_W && belowGy >= 0 && belowGy < GRID_H) {
        const belowTile = getTileSafe(stage, probeGx, belowGy);
        if (belowTile !== TILE.SPIKE) {
          safeSupport =
            isSolidTile(stage, crumbleMap, gateSolidMap, probeGx, belowGy) ||
            belowTile === TILE.BRIDGE;
        }
      }
      if (!safeSupport) {
        turnAround = true;
      }
    }

    if (turnAround) {
      ent.vx = -dir * effectiveSpeed;
    } else {
      ent.x = clamp(nextX, -CRIT_LEFT, GRID_W - CRIT_RIGHT);
    }
  }
}

function hasEnabledSwitchFlipRule(stage: StageData): boolean {
  const ruleCount = Math.min(stage.rules.length, LIMITS.MAX_RULES);
  for (let i = 0; i < ruleCount; i += 1) {
    const r = stage.rules[i];
    if (r && r.enabled && r.trigger === RULE_TRIGGER.SWITCH && r.action === RULE_ACTION.FLIP_SWITCH) {
      return true;
    }
  }
  return false;
}

function findReleasedPressurePlate(state: SimState): EntityState | undefined {
  let fallback: EntityState | undefined;
  for (let eIdx = 0; eIdx < state.entities.length; eIdx += 1) {
    const ent = state.entities[eIdx];
    if (!ent || !ent.active || ent.kind !== ACTOR.SWITCH || (ent.param & 1) === 0) {
      continue;
    }
    if (!fallback) {
      fallback = ent;
    }
    if (eIdx < LIMITS.MAX_ENTITIES && (state.switchTouchMask[eIdx] ?? 0) !== 0) {
      return ent;
    }
  }
  return fallback;
}

function actorToTrigger(kind: ActorKind): RuleTrigger | null {
  switch (kind) {
    case ACTOR.SPRING:
      return RULE_TRIGGER.SPRING;
    case ACTOR.CROWN:
      return RULE_TRIGGER.CROWN;
    case ACTOR.STAR:
      return RULE_TRIGGER.STAR;
    case ACTOR.CHILI:
      return RULE_TRIGGER.CHILI;
    case ACTOR.PORTAL_A:
    case ACTOR.PORTAL_B:
      return RULE_TRIGGER.PORTAL;
    default:
      return null;
  }
}

function pushUniqueTileHit(
  hits: TriggerHit[],
  playerId: 0 | 1,
  trigger: RuleTrigger,
  gx: number,
  gy: number,
): void {
  for (let i = 0; i < hits.length; i += 1) {
    const existing = hits[i];
    if (
      existing &&
      existing.playerId === playerId &&
      existing.trigger === trigger &&
      existing.gx === gx &&
      existing.gy === gy
    ) {
      return;
    }
  }
  hits.push({ playerId, trigger, gx, gy });
}

function stepWonCelebration(
  state: SimState,
  stage: StageData,
  crumbleMap: Uint8Array,
  gateSolidMap: Uint8Array,
): void {
  state.winTicks += 1;
  for (let i = 0; i < state.players.length; i += 1) {
    const p = state.players[i];
    if (!p) continue;
    p.squashX += (1 - p.squashX) * 0.18;
    p.squashY += (1 - p.squashY) * 0.18;
    p.vx *= 0.85;
    p.vy = Math.min(p.vy + GRAVITY * FIXED_DT, MAX_FALL_VY);
    const prevBottom = p.y + HB_BOTTOM;
    p.y += p.vy * FIXED_DT;

    const minGx = clampGridX(p.x + HB_LEFT + 0.04);
    const maxGx = clampGridX(p.x + HB_RIGHT - 0.04);
    const footGy = clampGridY(p.y + HB_BOTTOM);
    if (p.vy >= 0 && footGy >= 0 && footGy < GRID_H) {
      for (let gx = minGx; gx <= maxGx; gx += 1) {
        const tile = getTileSafe(stage, gx, footGy);
        const solid = isSolidTile(stage, crumbleMap, gateSolidMap, gx, footGy);
        const bridge = tile === TILE.BRIDGE && prevBottom <= footGy + 0.18;
        if (solid || bridge) {
          if (p.y + HB_BOTTOM >= footGy) {
            p.y = footGy - HB_BOTTOM;
            p.vy = 0;
            p.grounded = true;
            break;
          }
        }
      }
    }

    for (let t = p.trail.length - 1; t >= 0; t -= 1) {
      const pt = p.trail[t];
      if (!pt) continue;
      pt.age += 1;
      if (pt.age > TRAIL_MAX_AGE) {
        p.trail.splice(t, 1);
      }
    }
  }
}

/**
 * Advances the simulation by exactly one fixed 60Hz tick.
 */
export function stepSim(state: SimState, stage: StageData, input: InputFrame): SimState {
  state.tick += 1;
  state.events = [];

  if (state.screenShake > 0) {
    state.screenShake = Math.max(0, state.screenShake - 1);
  }
  if (state.switchCooldownTicks > 0) {
    state.switchCooldownTicks = Math.max(0, state.switchCooldownTicks - 1);
  }

  for (let i = 0; i < state.ruleCooldowns.length; i += 1) {
    const v = state.ruleCooldowns[i] ?? 0;
    if (v > 0) {
      state.ruleCooldowns[i] = v - 1;
    }
  }
  for (let i = 0; i < state.activeRuleGlow.length; i += 1) {
    const v = state.activeRuleGlow[i] ?? 0;
    if (v > 0) {
      state.activeRuleGlow[i] = v - 1;
    }
  }

  // Advance entity animations & cooldowns (chili respawns + switch anti-jitter)
  for (let i = 0; i < state.entities.length; i += 1) {
    const ent = state.entities[i];
    if (!ent) continue;
    if (ent.animTicks > 0) {
      ent.animTicks -= 1;
    }
    if (ent.cooldownTicks > 0) {
      ent.cooldownTicks -= 1;
      if (!ent.active && ent.cooldownTicks === 0) {
        ent.active = true;
        ent.animTicks = 12;
      }
    }
  }

  // Advance crumble crates (0 solid -> 1 wobbling -> 2 gone -> 0 solid)
  for (let i = 0; i < state.crumbles.length; i += 1) {
    const c = state.crumbles[i];
    if (!c) continue;
    if (c.state === 1) {
      c.timer -= 1;
      if (c.timer <= 0) {
        c.state = 2;
        c.timer = CRUMBLE_RESPAWN_TICKS;
        state.events.push({ type: 'fx', kind: 'dust', x: c.gx + 0.5, y: c.gy + 0.5 });
      }
    } else if (c.state === 2) {
      c.timer -= 1;
      if (c.timer <= 0) {
        c.state = 0;
        c.timer = 0;
        state.events.push({ type: 'fx', kind: 'spark', x: c.gx + 0.5, y: c.gy + 0.5, color: 2 });
      }
    }
  }

  const crumbleMap = buildCrumbleMap(state.crumbles);
  const gateSolidMap = buildGateSolidMap(state.entities, state.switchOn);

  if (state.status === 'won') {
    stepWonCelebration(state, stage, crumbleMap, gateSolidMap);
    return state;
  }

  // Advance moving platforms
  for (let i = 0; i < state.movers.length; i += 1) {
    const m = state.movers[i];
    if (!m) continue;
    m.prevX = m.x;
    m.prevY = m.y;
    m.phase += FIXED_DT * MOVER_SPEED;
    const offset = Math.sin(m.phase) * MOVER_AMP;
    if (m.axis === 0) {
      m.x = clamp(m.gx + offset, 0, GRID_W - 1);
      m.y = m.gy;
    } else {
      m.x = m.gx;
      m.y = clamp(m.gy + offset, 0, GRID_H - 1);
    }
  }

  // Advance patrolling critters
  stepCritters(state, stage, crumbleMap, gateSolidMap);

  const hits: TriggerHit[] = [];
  const nextSwitchTouchMask = new Uint8Array(LIMITS.MAX_ENTITIES);
  let anyPressureNow = false;

  // Step each player
  for (let pIdx = 0; pIdx < state.players.length; pIdx += 1) {
    const player = state.players[pIdx];
    if (!player) continue;

    const mask = player.id === 0 ? input.p1 | 0 : input.p2 | 0;
    const left = (mask & INPUT.LEFT) !== 0;
    const right = (mask & INPUT.RIGHT) !== 0;
    const jump = (mask & INPUT.JUMP) !== 0;
    const action = (mask & INPUT.ACTION) !== 0;

    // Squash/stretch springback
    player.squashX += (1 - player.squashX) * 0.22;
    player.squashY += (1 - player.squashY) * 0.22;
    if (Math.abs(player.squashX - 1) < 0.002) player.squashX = 1;
    if (Math.abs(player.squashY - 1) < 0.002) player.squashY = 1;

    if (player.speedTicks > 0) player.speedTicks -= 1;
    if (player.portalCdTicks > 0) player.portalCdTicks -= 1;

    if (player.respawnTicks > 0) {
      player.respawnTicks -= 1;
      player.prevJump = jump;
      continue;
    }

    // 2P Buddy Warp on INPUT.ACTION: bubble-zip to grounded partner (60-tick cooldown, preserves coins)
    if (state.players.length >= 2 && action && player.portalCdTicks === 0) {
      const partner = state.players[player.id === 0 ? 1 : 0];
      if (partner && partner.grounded && partner.respawnTicks === 0) {
        const dx = partner.x - player.x;
        const dy = partner.y - player.y;
        if (dx * dx + dy * dy > 4) {
          const oldX = player.x;
          const oldY = player.y;
          player.x = partner.x;
          player.y = partner.y;
          player.vx = 0;
          player.vy = 0;
          player.grounded = false;
          player.coyoteTicks = 0;
          player.jumpBufTicks = 0;
          player.portalCdTicks = 60;
          player.portalLockId = partner.portalLockId;
          player.squashX = 0.78;
          player.squashY = 1.24;
          player.trail = [];
          player.prevJump = jump;
          state.events.push(
            { type: 'sfx', sound: 'shakePop', ...(player.id === 1 ? { pitch: 1.18 } : {}) },
            { type: 'fx', kind: 'bubble', x: oldX + 0.5, y: oldY + 0.5 },
            { type: 'fx', kind: 'bubble', x: player.x + 0.5, y: player.y + 0.5 },
          );
          continue;
        }
      }
    }

    // Carry player if riding a moving platform from last tick
    const startX = player.x;
    if (player.grounded && state.movers.length > 0) {
      const pBottom = player.y + HB_BOTTOM;
      for (let mIdx = 0; mIdx < state.movers.length; mIdx += 1) {
        const m = state.movers[mIdx];
        if (!m) continue;
        const horizOverlap =
          player.x + HB_RIGHT - 0.04 > m.prevX && player.x + HB_LEFT + 0.04 < m.prevX + 1;
        if (horizOverlap && Math.abs(pBottom - m.prevY) <= 0.1) {
          player.x += m.x - m.prevX;
          player.y += m.y - m.prevY;
          break;
        }
      }
    }

    // Pre-move Anti-Crush Pop-Out if a solid gate overlaps the player
    resolveGateAntiCrush(state, stage, crumbleMap, gateSolidMap, player);

    // Horizontal acceleration / deceleration
    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    if (dir !== 0) {
      player.facing = dir as -1 | 1;
    }

    const turbo = player.speedTicks > 0;
    const onIce =
      player.grounded &&
      isStandingOnIce(stage, player.x, player.y, HB_LEFT, HB_RIGHT, HB_BOTTOM);
    const maxVx = turbo ? TURBO_RUN_VX : MAX_RUN_VX;
    const accel = player.grounded
      ? onIce
        ? turbo
          ? TURBO_ICE_ACCEL
          : ICE_ACCEL
        : turbo
          ? TURBO_GROUND_ACCEL
          : GROUND_ACCEL
      : turbo
        ? TURBO_AIR_ACCEL
        : AIR_ACCEL;
    const decel = player.grounded ? (onIce ? ICE_DECEL : GROUND_DECEL) : AIR_DECEL;

    if (dir !== 0) {
      const sameDirOverspeed =
        (dir > 0 && player.vx > maxVx) || (dir < 0 && player.vx < -maxVx);
      if (sameDirOverspeed) {
        const decay =
          (player.grounded
            ? onIce
              ? ICE_OVERSPEED_DECAY
              : GROUND_OVERSPEED_DECAY
            : AIR_OVERSPEED_DECAY) * FIXED_DT;
        if (dir > 0) {
          player.vx = Math.max(maxVx, player.vx - decay);
        } else {
          player.vx = Math.min(-maxVx, player.vx + decay);
        }
      } else {
        const target = dir * maxVx;
        const step = accel * FIXED_DT;
        if (player.vx < target) {
          player.vx = Math.min(target, player.vx + step);
        } else if (player.vx > target) {
          player.vx = Math.max(target, player.vx - step);
        }
      }
    } else {
      const step = decel * FIXED_DT;
      if (Math.abs(player.vx) <= step) {
        player.vx = 0;
      } else {
        player.vx -= Math.sign(player.vx) * step;
      }
    }

    // Jump buffer, coyote time & variable jump height
    const jumpJustPressed = jump && !player.prevJump;
    const jumpJustReleased = !jump && player.prevJump;
    player.prevJump = jump;

    if (jumpJustPressed) {
      player.jumpBufTicks = JUMP_BUF_TICKS;
    } else if (player.jumpBufTicks > 0) {
      player.jumpBufTicks -= 1;
    }

    if (player.grounded) {
      player.coyoteTicks = COYOTE_TICKS;
    } else if (player.coyoteTicks > 0) {
      player.coyoteTicks -= 1;
    }

    if (player.jumpBufTicks > 0 && player.coyoteTicks > 0) {
      player.vy = turbo ? TURBO_JUMP_VY : JUMP_VY;
      player.grounded = false;
      player.coyoteTicks = 0;
      player.jumpBufTicks = 0;
      player.squashX = 0.8;
      player.squashY = 1.24;
      state.events.push(
        { type: 'sfx', sound: 'jump', ...(player.id === 1 ? { pitch: 1.18 } : {}) },
        { type: 'fx', kind: 'dust', x: player.x + 0.5, y: player.y + 0.96 },
      );
    } else if (jumpJustReleased && player.vy < -4.0 && player.vy > -10.5) {
      player.vy *= 0.6;
    }

    // 1P mid-air ACTION triggers RULE_TRIGGER.BUDDY safely
    if (state.players.length === 1 && action && !player.grounded && player.vy > -2.5) {
      hits.push({
        playerId: player.id,
        trigger: RULE_TRIGGER.BUDDY,
        gx: clampGridX(player.x + 0.5),
        gy: clampGridY(player.y + 0.5),
      });
    }

    // Gravity
    player.vy = Math.min(player.vy + GRAVITY * FIXED_DT, MAX_FALL_VY);

    // Axis-separated movement: X axis
    player.x += player.vx * FIXED_DT;
    const totalDx = player.x - startX;
    if (player.x + HB_LEFT < 0) {
      player.x = -HB_LEFT;
      if (player.vx < 0) player.vx = 0;
    } else if (player.x + HB_RIGHT > GRID_W) {
      player.x = GRID_W - HB_RIGHT;
      if (player.vx > 0) player.vx = 0;
    }

    const yTopX = player.y + HB_TOP + 0.04;
    const yBotX = player.y + HB_BOTTOM - 0.04;
    if (yBotX > 0 && yTopX < GRID_H) {
      const minGyX = clampGridY(yTopX);
      const maxGyX = clampGridY(yBotX);

      if (totalDx > 0) {
        const rightGx = Math.floor(player.x + HB_RIGHT);
        if (rightGx >= 0 && rightGx < GRID_W) {
          for (let gy = minGyX; gy <= maxGyX; gy += 1) {
            if (isSolidTile(stage, crumbleMap, gateSolidMap, rightGx, gy)) {
              player.x = rightGx - HB_RIGHT;
              if (player.vx > 0) player.vx = 0;
              break;
            }
          }
        }
      } else if (totalDx < 0) {
        const leftGx = Math.floor(player.x + HB_LEFT);
        if (leftGx >= 0 && leftGx < GRID_W) {
          for (let gy = minGyX; gy <= maxGyX; gy += 1) {
            if (isSolidTile(stage, crumbleMap, gateSolidMap, leftGx, gy)) {
              player.x = leftGx + 1 - HB_LEFT;
              if (player.vx < 0) player.vx = 0;
              break;
            }
          }
        }
      }
    }

    // Axis-separated movement: Y axis
    const prevBottom = player.y + HB_BOTTOM;
    const wasGrounded = player.grounded;
    player.y += player.vy * FIXED_DT;
    player.grounded = false;

    const minGxY = clampGridX(player.x + HB_LEFT + 0.04);
    const maxGxY = clampGridX(player.x + HB_RIGHT - 0.04);

    if (player.vy >= 0) {
      const bottomGy = Math.floor(player.y + HB_BOTTOM);
      if (bottomGy >= 0 && bottomGy < GRID_H) {
        for (let gx = minGxY; gx <= maxGxY; gx += 1) {
          const tile = getTileSafe(stage, gx, bottomGy);
          const solid = isSolidTile(stage, crumbleMap, gateSolidMap, gx, bottomGy);
          const oneWayBridge = tile === TILE.BRIDGE && prevBottom <= bottomGy + 0.18;
          if (solid || oneWayBridge) {
            player.y = bottomGy - HB_BOTTOM;
            player.vy = 0;
            player.grounded = true;
            break;
          }
        }
      }

      // Dynamic moving platform landing (one-way top)
      for (let mIdx = 0; mIdx < state.movers.length; mIdx += 1) {
        const m = state.movers[mIdx];
        if (!m) continue;
        const horizOverlap =
          player.x + HB_RIGHT - 0.04 > m.x && player.x + HB_LEFT + 0.04 < m.x + 1;
        if (horizOverlap && prevBottom <= m.y + 0.22 && player.y + HB_BOTTOM >= m.y) {
          player.y = m.y - HB_BOTTOM;
          player.vy = 0;
          player.grounded = true;
          break;
        }
      }
    } else {
      const topGy = Math.floor(player.y + HB_TOP);
      if (topGy >= 0 && topGy < GRID_H) {
        for (let gx = minGxY; gx <= maxGxY; gx += 1) {
          if (isSolidTile(stage, crumbleMap, gateSolidMap, gx, topGy)) {
            player.y = topGy + 1 - HB_TOP;
            player.vy = 0;
            break;
          }
        }
      }
    }

    // Soft ceiling clamp so extreme upward bounces never lose the frog
    if (player.y < -1.5) {
      player.y = -1.5;
      if (player.vy < 0) player.vy = 0;
    }

    // NaN / Infinity safety guard
    if (
      !Number.isFinite(player.x) ||
      !Number.isFinite(player.y) ||
      !Number.isFinite(player.vx) ||
      !Number.isFinite(player.vy)
    ) {
      const safe = findSafeSpawn(stage, player.spawnX, player.spawnY, state.switchOn);
      player.x = safe.x;
      player.y = safe.y;
      player.vx = 0;
      player.vy = 0;
      player.grounded = false;
    }

    // Landing feedback & gentle step rhythm
    const nowOnIce =
      player.grounded &&
      isStandingOnIce(stage, player.x, player.y, HB_LEFT, HB_RIGHT, HB_BOTTOM);
    if (!wasGrounded && player.grounded) {
      player.squashX = 1.24;
      player.squashY = 0.78;
      state.events.push(
        { type: 'sfx', sound: nowOnIce ? 'skate' : 'step' },
        { type: 'fx', kind: 'dust', x: player.x + 0.5, y: player.y + 0.96 },
      );
    } else if (
      player.grounded &&
      nowOnIce &&
      Math.abs(player.vx) > 2.2 &&
      (!onIce || state.tick % 14 === 0)
    ) {
      state.events.push({ type: 'sfx', sound: 'skate' });
    } else if (player.grounded && !nowOnIce && Math.abs(player.vx) > 2.2 && state.tick % 14 === 0) {
      state.events.push({ type: 'sfx', sound: 'step' });
    }

    // OOB fall -> joyful instant bubble respawn (<= 24 ticks, zero softlock, preserves stars & switchOn!)
    if (player.y > GRID_H + 1.5) {
      const safe = findSafeSpawn(stage, player.spawnX, player.spawnY, state.switchOn);
      player.spawnX = safe.x;
      player.spawnY = safe.y;
      player.x = safe.x;
      player.y = safe.y;
      player.vx = 0;
      player.vy = 0;
      player.grounded = false;
      player.coyoteTicks = 0;
      player.jumpBufTicks = 0;
      player.speedTicks = 0;
      player.portalLockId = 0;
      player.respawnTicks = OOB_RESPAWN_TICKS;
      player.squashX = 1.25;
      player.squashY = 0.78;
      player.trail = [];
      state.events.push(
        { type: 'sfx', sound: 'shakePop' },
        { type: 'fx', kind: 'bubble', x: player.x + 0.5, y: player.y + 0.5 },
        { type: 'respawn', playerId: player.id, x: player.x + 0.5, y: player.y + 0.5 },
      );
      continue;
    }

    // Dotted parabolic trail ring buffer (<= LIMITS.MAX_TRAIL_POINTS)
    for (let t = player.trail.length - 1; t >= 0; t -= 1) {
      const pt = player.trail[t];
      if (!pt) continue;
      pt.age += 1;
      if (pt.age > TRAIL_MAX_AGE) {
        player.trail.splice(t, 1);
      }
    }
    const speedSq = player.vx * player.vx + player.vy * player.vy;
    if ((!player.grounded || speedSq > 46) && state.tick % 3 === 0) {
      player.trail.push({
        x: player.x + 0.5,
        y: player.y + 0.58,
        age: 0,
      });
      while (player.trail.length > LIMITS.MAX_TRAIL_POINTS) {
        player.trail.shift();
      }
    }

    // Detect touched Crate & Spike tiles (expanded slightly to include standing surface & side bumps)
    const tMinGx = clampGridX(player.x + HB_LEFT - 0.05);
    const tMaxGx = clampGridX(player.x + HB_RIGHT + 0.05);
    const tMinGy = clampGridY(player.y + HB_TOP - 0.04);
    const tMaxGy = clampGridY(player.y + HB_BOTTOM + 0.06);

    for (let gy = tMinGy; gy <= tMaxGy; gy += 1) {
      for (let gx = tMinGx; gx <= tMaxGx; gx += 1) {
        const tile = getTileSafe(stage, gx, gy);
        if (tile === TILE.CRATE) {
          const cState = crumbleMap[tileIndex(gx, gy)] ?? 0;
          if (cState === 0) {
            pushUniqueTileHit(hits, player.id, RULE_TRIGGER.CRATE, gx, gy);
          }
        } else if (tile === TILE.SPIKE) {
          pushUniqueTileHit(hits, player.id, RULE_TRIGGER.SPIKE, gx, gy);
        } else if (tile === TILE.ICE) {
          pushUniqueTileHit(hits, player.id, RULE_TRIGGER.ICE, gx, gy);
        }
      }
    }

    // Detect touched Entities (Spring, Crown, Star, Chili, Portals, Switch, Critter)
    const pLeft = player.x + HB_LEFT;
    const pRight = player.x + HB_RIGHT;
    const pTop = player.y + HB_TOP;
    const pBottom = player.y + HB_BOTTOM;
    let touchingLockedPortal = false;

    for (let eIdx = 0; eIdx < state.entities.length; eIdx += 1) {
      const ent = state.entities[eIdx];
      if (!ent || !ent.active) continue;

      if (ent.kind === ACTOR.SWITCH) {
        const eLeft = ent.x + 0.1;
        const eRight = ent.x + 0.9;
        const eTop = ent.y + 0.35;
        const eBottom = ent.y + 1.0;
        if (pRight > eLeft && pLeft < eRight && pBottom > eTop && pTop < eBottom) {
          const bit = 1 << player.id;
          if (eIdx < LIMITS.MAX_ENTITIES) {
            nextSwitchTouchMask[eIdx] = (nextSwitchTouchMask[eIdx] ?? 0) | bit;
          }
          const isPressure = (ent.param & 1) !== 0;
          if (isPressure) {
            anyPressureNow = true;
          }
          if (!isPressure || state.players.length === 1) {
            // Toggle switch (1P/2P) OR 1P Pressure-Hold auto-latch: rising-edge + debounce
            const wasTouching =
              eIdx < LIMITS.MAX_ENTITIES && ((state.switchTouchMask[eIdx] ?? 0) & bit) !== 0;
            if (!wasTouching && ent.cooldownTicks === 0) {
              hits.push({
                playerId: player.id,
                trigger: RULE_TRIGGER.SWITCH,
                gx: ent.gx,
                gy: ent.gy,
                entityId: ent.id,
              });
              ent.cooldownTicks = SWITCH_DEBOUNCE_TICKS;
              ent.animTicks = 14;
            }
          } else if (!state.pressureHeld) {
            // 2P Pressure-Hold engagement (retries automatically if rule cooldown active)
            hits.push({
              playerId: player.id,
              trigger: RULE_TRIGGER.SWITCH,
              gx: ent.gx,
              gy: ent.gy,
              entityId: ent.id,
            });
            ent.animTicks = 14;
          }
        }
        continue;
      }

      if (ent.kind === ACTOR.CRITTER) {
        const eLeft = ent.x + 0.1;
        const eRight = ent.x + 0.9;
        const eTop = ent.y + 0.28;
        const eBottom = ent.y + 1.0;
        if (pRight > eLeft && pLeft < eRight && pBottom > eTop && pTop < eBottom) {
          hits.push({
            playerId: player.id,
            trigger: RULE_TRIGGER.CRITTER,
            gx: clampGridX(ent.x + 0.5),
            gy: clampGridY(ent.y + 0.5),
            entityId: ent.id,
          });
        }
        continue;
      }

      const trigger = actorToTrigger(ent.kind);
      if (trigger === null) continue;

      const pad = ent.kind === ACTOR.CROWN ? 0.06 : 0.12;
      const eLeft = ent.x + pad;
      const eRight = ent.x + 1 - pad;
      const eTop = ent.y + pad;
      const eBottom = ent.y + 1 - (ent.kind === ACTOR.SPRING ? 0.02 : pad);

      if (pRight > eLeft && pLeft < eRight && pBottom > eTop && pTop < eBottom) {
        if (
          (ent.kind === ACTOR.PORTAL_A || ent.kind === ACTOR.PORTAL_B) &&
          player.portalLockId === ent.id
        ) {
          touchingLockedPortal = true;
          continue;
        }

        // CROWN.param === 1 Star-Lock: locked until all stars collected (0-star stages stay unlocked)
        if (
          ent.kind === ACTOR.CROWN &&
          ent.param === 1 &&
          state.coinsTotal > 0 &&
          state.coinsCollected < state.coinsTotal
        ) {
          if (ent.animTicks === 0) {
            ent.animTicks = 18;
            state.events.push(
              { type: 'sfx', sound: 'scanErr' },
              { type: 'fx', kind: 'ring', x: ent.x + 0.5, y: ent.y + 0.5, color: 0 },
            );
          }
          continue;
        }

        hits.push({
          playerId: player.id,
          trigger,
          gx: ent.gx,
          gy: ent.gy,
          entityId: ent.id,
        });
      }
    }

    if (player.portalLockId !== 0 && !touchingLockedPortal) {
      player.portalLockId = 0;
    }
  }

  // 2P Buddy-touch detection (downward head-landing only; flat side-bumps never misfire)
  if (state.players.length >= 2) {
    const p0 = state.players[0];
    const p1 = state.players[1];
    if (p0 && p1 && p0.respawnTicks === 0 && p1.respawnTicks === 0) {
      const pad = 0.06;
      const overlapX = p0.x + HB_RIGHT + pad > p1.x + HB_LEFT && p0.x + HB_LEFT - pad < p1.x + HB_RIGHT;
      const overlapY = p0.y + HB_BOTTOM + pad > p1.y + HB_TOP && p0.y + HB_TOP - pad < p1.y + HB_BOTTOM;
      if (overlapX && overlapY) {
        const upper = p0.y <= p1.y ? p0 : p1;
        const lower = upper === p0 ? p1 : p0;
        if (upper.vy >= 0 && upper.y + HB_BOTTOM <= lower.y + HB_TOP + 0.35) {
          hits.push({
            playerId: upper.id,
            trigger: RULE_TRIGGER.BUDDY,
            gx: clampGridX(upper.x + 0.5),
            gy: clampGridY(upper.y + 0.5),
          });
        }
      }
    }
  }

  const prevSwitchOn = state.switchOn;
  const wasPressureHeld = state.pressureHeld;
  const hasSwitchFlipRule = hasEnabledSwitchFlipRule(stage);

  // Single-pass bounded Rule VM execution (including same-tick ALL_STARS evaluation)
  applyTriggers(state, stage, hits);

  // Update pressure-plate hold/release state
  if (state.players.length >= 2) {
    if (anyPressureNow) {
      if (!wasPressureHeld) {
        state.pressureHeld = state.switchOn || !hasSwitchFlipRule;
      }
    } else if (wasPressureHeld) {
      state.pressureHeld = false;
      if (state.switchOn && hasSwitchFlipRule) {
        state.switchOn = false;
        state.switchCooldownTicks = 4;
        const plate = findReleasedPressurePlate(state);
        state.events.push(
          { type: 'sfx', sound: 'switchClick', pitch: 0.88 },
          {
            type: 'fx',
            kind: 'ring',
            x: plate ? plate.gx + 0.5 : 0.5,
            y: plate ? plate.gy + 0.5 : 0.5,
            color: 0,
          },
        );
      }
    }
  } else {
    // 1P visual depression only (switchOn auto-latches via toggle rule, never auto-releases)
    state.pressureHeld = anyPressureNow;
  }

  // Commit switch touch mask for next tick rising-edge debounce
  state.switchTouchMask.set(nextSwitchTouchMask);

  // Immediate post-flip Anti-Crush Pop-Out whenever switchOn toggled/released this tick
  if (state.switchOn !== prevSwitchOn) {
    const updatedGateMap = buildGateSolidMap(state.entities, state.switchOn);
    for (let pIdx = 0; pIdx < state.players.length; pIdx += 1) {
      const player = state.players[pIdx];
      if (!player || player.respawnTicks > 0) continue;
      resolveGateAntiCrush(state, stage, crumbleMap, updatedGateMap, player);
    }
  }

  return state;
}
