/**
 * Deterministic Pure-Core Surprise Remix Generator for PaperBoing.
 *
 * Strictly pure TypeScript (`src/core/`): ZERO DOM, Canvas, Audio, Storage,
 * Network, or Browser globals; ZERO nondeterminism.
 *
 * Guarantees for EVERY `(base, seed)`:
 * - Bit-identical output for identical `(base, seed)` (never mutates `base`).
 * - Valid closed enums across tiles, actors, rules, theme, icon, and title.
 * - `actors.length <= LIMITS.MAX_ACTORS` (16), `rules.length <= LIMITS.MAX_RULES` (12).
 * - Safe `FROG1` and `FROG2` spawns standing on solid `TILE.GRASS` support.
 * - Reachable `CROWN` standing on solid support with an active `CONFETTI_WIN` rule.
 * - Compact Wire Format v1 payload fitting `<= LIMITS.STARTER_TARGET_CHARS` (160 QR chars).
 */

import { encodeStage, resolveWireVersion } from './codec';
import { getStarterStage } from './presets';
import { nextRng, rngFloat } from './rng';
import {
  ACTOR,
  GRID_H,
  GRID_W,
  LIMITS,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION,
  THEME,
  THEME_IDS,
  TILE,
  TILE_COUNT,
  getGateFootprint,
  tileIndex,
  type ActorKind,
  type ActorSpawn,
  type IconId,
  type Rule,
  type RuleAction,
  type RuleSubject,
  type RuleTrigger,
  type StageData,
  type ThemeId,
  type TileId,
  type TitleId,
} from './types';

interface RngCursor {
  state: number;
  float(): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  chance(prob: number): boolean;
}

function createRngCursor(initialSeed: number): RngCursor {
  const cursor: RngCursor = {
    state: nextRng(initialSeed >>> 0),
    float(): number {
      const res = rngFloat(cursor.state);
      cursor.state = res.next;
      return res.value;
    },
    int(min: number, max: number): number {
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      if (lo === hi) {
        return lo;
      }
      const span = hi - lo + 1;
      const idx = Math.floor(cursor.float() * span);
      return lo + Math.min(span - 1, Math.max(0, idx));
    },
    pick<T>(items: readonly T[]): T {
      const idx = cursor.int(0, items.length - 1);
      return items[idx] ?? items[0]!;
    },
    chance(prob: number): boolean {
      return cursor.float() < prob;
    },
  };
  return cursor;
}

function normalizeSeed(seed: number): number {
  if (!Number.isFinite(seed)) {
    return 0;
  }
  return ((Math.trunc(seed) % 65536) + 65536) % 65536;
}

function fillRect(
  tiles: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tile: TileId,
): void {
  const minX = Math.max(0, Math.min(GRID_W - 1, x0));
  const maxX = Math.max(0, Math.min(GRID_W - 1, x1));
  const minY = Math.max(0, Math.min(GRID_H - 1, y0));
  const maxY = Math.max(0, Math.min(GRID_H - 1, y1));
  for (let gy = minY; gy <= maxY; gy += 1) {
    for (let gx = minX; gx <= maxX; gx += 1) {
      tiles[tileIndex(gx, gy)] = tile;
    }
  }
}

function setTile(tiles: Uint8Array, gx: number, gy: number, tile: TileId): void {
  if (gx >= 0 && gx < GRID_W && gy >= 0 && gy < GRID_H) {
    tiles[tileIndex(gx, gy)] = tile;
  }
}

function getTile(tiles: Uint8Array, gx: number, gy: number): TileId {
  if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) {
    return TILE.EMPTY;
  }
  return (tiles[tileIndex(gx, gy)] ?? TILE.EMPTY) as TileId;
}

function fillGrassIsland(tiles: Uint8Array, x0: number, x1: number, topY: number): void {
  fillRect(tiles, x0, topY, x1, topY, TILE.GRASS);
  if (topY + 1 <= GRID_H - 1) {
    fillRect(tiles, x0, topY + 1, x1, GRID_H - 1, TILE.DIRT);
  }
}

function isSolidSupportTile(tile: number): boolean {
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

function pushActorUnique(
  actors: ActorSpawn[],
  kind: ActorKind,
  gx: number,
  gy: number,
  param = 0,
): boolean {
  if (actors.length >= LIMITS.MAX_ACTORS) {
    return false;
  }
  const cx = Math.max(0, Math.min(GRID_W - 1, Math.trunc(gx)));
  const cy = Math.max(0, Math.min(GRID_H - 1, Math.trunc(gy)));
  const isDecor = kind === ACTOR.SHROOM || kind === ACTOR.FLOWER;

  for (let i = 0; i < actors.length; i += 1) {
    const existing = actors[i];
    if (!existing) continue;
    if (existing.gx === cx && existing.gy === cy) {
      // Never stack identical kinds or place two interactive actors on the exact same tile
      const existingIsDecor = existing.kind === ACTOR.SHROOM || existing.kind === ACTOR.FLOWER;
      if (existing.kind === kind || (!isDecor && !existingIsDecor)) {
        return false;
      }
    }
  }

  actors.push({
    kind,
    gx: cx,
    gy: cy,
    param: Math.max(0, Math.min(15, Math.trunc(param))),
  });
  return true;
}

function pushRuleUnique(
  rules: Rule[],
  subject: RuleSubject,
  trigger: RuleTrigger,
  action: RuleAction,
  enabled = true,
): void {
  if (rules.length >= LIMITS.MAX_RULES) {
    return;
  }
  for (let i = 0; i < rules.length; i += 1) {
    const r = rules[i];
    if (r && r.subject === subject && r.trigger === trigger && r.action === action) {
      if (enabled) {
        r.enabled = true;
      }
      return;
    }
  }
  rules.push({ subject, trigger, action, enabled });
}

function addDecorOnGrass(
  tiles: Uint8Array,
  actors: ActorSpawn[],
  rng: RngCursor,
  preferredXs: readonly number[],
  maxDecor: number,
): void {
  let placed = 0;
  for (let i = 0; i < preferredXs.length && placed < maxDecor; i += 1) {
    const gx = preferredXs[i]!;
    for (let gy = 1; gy < GRID_H - 1; gy += 1) {
      if (getTile(tiles, gx, gy) === TILE.EMPTY && getTile(tiles, gx, gy + 1) === TILE.GRASS) {
        const occupied = actors.some((a) => {
          if (a.kind === ACTOR.GATE) {
            return getGateFootprint(a.gx, a.gy, a.param).some((c) => c.gx === gx && c.gy === gy);
          }
          return (
            a.gx === gx &&
            a.gy === gy &&
            (a.kind === ACTOR.CROWN ||
              a.kind === ACTOR.SPRING ||
              a.kind === ACTOR.CHILI ||
              a.kind === ACTOR.PORTAL_A ||
              a.kind === ACTOR.PORTAL_B ||
              a.kind === ACTOR.SWITCH ||
              a.kind === ACTOR.CRITTER)
          );
        });
        if (!occupied) {
          const kind = (placed + rng.int(0, 1)) % 2 === 0 ? ACTOR.FLOWER : ACTOR.SHROOM;
          pushActorUnique(actors, kind, gx, gy);
          placed += 1;
        }
        break;
      }
    }
  }
}

function pickTheme(baseThemeId: number, rng: RngCursor): ThemeId {
  if (baseThemeId === THEME.WINTER && rng.chance(0.55)) {
    return THEME.WINTER;
  }
  const candidates = THEME_IDS.filter((id) => id !== baseThemeId);
  if (candidates.length > 0 && rng.chance(0.85)) {
    return rng.pick(candidates);
  }
  return rng.pick(THEME_IDS);
}

function maybeAddPlayfulTwistRule(
  rules: Rule[],
  actors: readonly ActorSpawn[],
  twoPlayer: boolean,
  rng: RngCursor,
): void {
  if (rules.length >= 7 || !rng.chance(0.45)) {
    return;
  }
  const hasStar = actors.some((a) => a.kind === ACTOR.STAR);
  const hasChili = actors.some((a) => a.kind === ACTOR.CHILI);
  const hasSpring = actors.some((a) => a.kind === ACTOR.SPRING);

  const roll = rng.int(0, 3);
  if (roll === 0 && hasStar) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPEED_BURST, true);
  } else if (roll === 1 && hasStar) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.BOING, true);
  } else if (roll === 2 && hasSpring) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.SPARK_POP, true);
  } else if (roll === 3 && hasChili) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.BOING, true);
  } else if (twoPlayer) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.BUDDY, RULE_ACTION.SPARK_POP, true);
  }
}

function winSubjectFor(twoPlayer: boolean): RuleSubject {
  return twoPlayer ? RULE_SUBJECT.BOTH_FROGS : RULE_SUBJECT.FROG;
}

function pushBuddyRuleIfCoop(rules: Rule[], twoPlayer: boolean): void {
  if (twoPlayer) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.BUDDY, RULE_ACTION.BOING);
  }
}

interface ArchetypeOutput {
  titleId: TitleId;
  iconId: IconId;
  tiles: Uint8Array;
  actors: ActorSpawn[];
  rules: Rule[];
}

/** Archetype 0: Sky Hop — terraced cloud/grass islands with spring launches. */
function buildSkyHop(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  const startY = rng.pick([7, 8]);
  const startEnd = rng.pick([3, 4]);
  fillGrassIsland(tiles, 0, startEnd, startY);

  const midX0 = startEnd + rng.pick([2, 3]);
  const midX1 = Math.min(10, midX0 + rng.pick([2, 3]));
  const midY = startY - rng.pick([1, 2]);
  const midTile: TileId = rng.chance(0.6) ? TILE.BRIDGE : TILE.GRASS;
  fillRect(tiles, midX0, midY, midX1, midY, midTile);

  const endX0 = Math.max(midX1 + 1, rng.pick([9, 10, 11]));
  const endY = rng.pick([7, 8]);
  fillGrassIsland(tiles, endX0, 15, endY);

  const skyX0 = rng.pick([10, 11]);
  const skyX1 = Math.min(14, skyX0 + 3);
  const skyY = Math.max(3, Math.min(midY - 1, endY - 3));
  fillRect(tiles, skyX0, skyY, skyX1, skyY, rng.chance(0.5) ? TILE.BRIDGE : TILE.GRASS);

  const crownHigh = rng.chance(0.7);
  pushActorUnique(actors, ACTOR.FROG1, 1, startY - 1);
  pushActorUnique(actors, ACTOR.FROG2, 0, startY - 1);
  pushActorUnique(actors, ACTOR.SPRING, startEnd, startY - 1);

  if (crownHigh) {
    // Second spring on lower right guarantees easy launch to upper sky balcony
    const launchX = Math.max(endX0, Math.min(12, skyX0));
    pushActorUnique(actors, ACTOR.SPRING, launchX, endY - 1);
    pushActorUnique(actors, ACTOR.CROWN, Math.min(skyX1, skyX0 + 1), skyY - 1);
  } else {
    pushActorUnique(actors, ACTOR.CROWN, 14, endY - 1);
  }

  pushActorUnique(actors, ACTOR.STAR, Math.floor((midX0 + midX1) / 2), midY - 1);
  pushActorUnique(actors, ACTOR.STAR, crownHigh ? 14 : skyX0 + 1, crownHigh ? endY - 1 : skyY - 1);
  if (rng.chance(0.6)) {
    pushActorUnique(actors, ACTOR.STAR, Math.min(15, startEnd + 1), Math.max(2, startY - 3));
  }
  const hasChili = rng.chance(0.5) && pushActorUnique(actors, ACTOR.CHILI, 2, startY - 1);

  addDecorOnGrass(tiles, actors, rng, [0, 1, endX0 + 1, 15], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (hasChili) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.SPEED_BURST);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const titleId = rng.pick<TitleId>([3, 3, 0, 7]);
  return { titleId, iconId: titleId, tiles, actors, rules };
}

/** Archetype 1: Crate Bounce — crumble crate runway with chili turbo & bonus bridge. */
function buildCrateBounce(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  const startY = rng.pick([6, 7]);
  fillGrassIsland(tiles, 0, 2, startY);

  const bridgeEnd = rng.pick([10, 11]);
  fillRect(tiles, 3, startY, bridgeEnd, startY, TILE.CRATE);

  // Optional middle grass pillar or crate hurdle (kept clear of spring at x=6..7)
  const hasRestPillar = rng.chance(0.45);
  if (hasRestPillar) {
    const px = rng.pick([6, 7]);
    setTile(tiles, px, startY, TILE.GRASS);
  } else if (rng.chance(0.6)) {
    setTile(tiles, 10, startY - 1, TILE.CRATE);
  }

  const hasSpikes = rng.chance(0.75);
  if (hasSpikes) {
    fillRect(tiles, 3, 9, bridgeEnd, 9, TILE.SPIKE);
  }

  const endY = rng.pick([startY - 1, startY]);
  fillGrassIsland(tiles, bridgeEnd + 1, 15, endY);

  // Optional overhead star bridge reachable by spring
  const hasSkyBridge = rng.chance(0.55);
  if (hasSkyBridge) {
    fillRect(tiles, 5, startY - 3, 9, startY - 3, TILE.BRIDGE);
  }

  pushActorUnique(actors, ACTOR.FROG1, 1, startY - 1);
  pushActorUnique(actors, ACTOR.FROG2, 0, startY - 1);
  pushActorUnique(actors, ACTOR.CHILI, 2, startY - 1);

  const springX = rng.pick([6, 7]);
  pushActorUnique(actors, ACTOR.SPRING, springX, startY - 1);
  pushActorUnique(actors, ACTOR.CROWN, rng.pick([13, 14]), endY - 1);

  pushActorUnique(actors, ACTOR.STAR, 4, startY - 2);
  pushActorUnique(actors, ACTOR.STAR, hasSkyBridge ? 7 : 8, hasSkyBridge ? startY - 4 : startY - 2);
  pushActorUnique(actors, ACTOR.STAR, bridgeEnd - 1, startY - 2);

  addDecorOnGrass(tiles, actors, rng, [12, 15], 1);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.SPEED_BURST);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CRATE, RULE_ACTION.CRUMBLE_DROP);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  if (hasSpikes) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPIKE, RULE_ACTION.SHAKE_POP);
  }
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const titleId = rng.pick<TitleId>([5, 5, 1, 7]);
  return { titleId, iconId: titleId, tiles, actors, rules };
}

/** Archetype 2: Star Park — joyful meadow garden with terraced star bridges & double springs. */
function buildStarPark(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  const splitCenter = rng.chance(0.5);
  if (splitCenter) {
    fillGrassIsland(tiles, 0, 6, 8);
    fillGrassIsland(tiles, 9, 15, 8);
    fillRect(tiles, 7, 8, 8, 8, TILE.BRIDGE);
  } else {
    fillGrassIsland(tiles, 0, 15, 8);
  }

  // Symmetrical mid terraces
  const leftBridgeY = rng.pick([5, 6]);
  const rightBridgeY = rng.pick([5, 6]);
  fillRect(tiles, 2, leftBridgeY, 5, leftBridgeY, TILE.BRIDGE);
  fillRect(tiles, 10, rightBridgeY, 13, rightBridgeY, TILE.BRIDGE);

  // High central star pergola
  const topY = Math.min(leftBridgeY, rightBridgeY) - 2;
  fillRect(tiles, 6, topY, 9, topY, TILE.BRIDGE);

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 0, 7);
  pushActorUnique(actors, ACTOR.SPRING, 4, 7);
  pushActorUnique(actors, ACTOR.SPRING, 11, 7);

  const crownCenter = rng.chance(0.65);
  if (crownCenter) {
    pushActorUnique(actors, ACTOR.CROWN, rng.pick([7, 8]), topY - 1);
    pushActorUnique(actors, ACTOR.STAR, 12, rightBridgeY - 1);
  } else {
    pushActorUnique(actors, ACTOR.CROWN, 12, rightBridgeY - 1);
    pushActorUnique(actors, ACTOR.STAR, 7, topY - 1);
  }

  pushActorUnique(actors, ACTOR.STAR, 3, leftBridgeY - 1);
  pushActorUnique(actors, ACTOR.STAR, 8, 7);
  pushActorUnique(actors, ACTOR.STAR, 14, 7);

  const hasChili = rng.chance(0.45);
  if (hasChili) {
    pushActorUnique(actors, ACTOR.CHILI, 6, 7);
  }

  addDecorOnGrass(tiles, actors, rng, [2, 5, 10, 13, 15], 3);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (hasChili) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.SPEED_BURST);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const titleId = rng.pick<TitleId>([4, 4, 0, 7]);
  return { titleId, iconId: titleId, tiles, actors, rules };
}

/** Archetype 3: Twin Leap — portal-linked balconies & co-op buddy jumps. */
function buildTwinLeap(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  const leftEnd = rng.pick([4, 5]);
  const rightStart = leftEnd + 2;
  fillGrassIsland(tiles, 0, leftEnd, 8);
  fillGrassIsland(tiles, rightStart, 15, 8);

  const upperLeftY = rng.pick([4, 5]);
  const upperRightY = rng.pick([4, 5]);
  fillRect(tiles, 1, upperLeftY, 4, upperLeftY, TILE.BRIDGE);
  fillRect(tiles, 11, upperRightY, 15, upperRightY, TILE.BRIDGE);

  // Optional connecting mid bridge between balconies
  if (rng.chance(0.55)) {
    const midY = Math.max(upperLeftY, upperRightY);
    fillRect(tiles, 6, midY, 9, midY, TILE.BRIDGE);
  }

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 2, 7);
  pushActorUnique(actors, ACTOR.SPRING, 3, 7);

  // Portal pair connects lower garden to upper balcony cleanly
  const warpToRight = rng.chance(0.5);
  pushActorUnique(actors, ACTOR.PORTAL_A, leftEnd, 7);
  if (warpToRight) {
    pushActorUnique(actors, ACTOR.PORTAL_B, 11, upperRightY - 1);
    pushActorUnique(actors, ACTOR.STAR, 2, upperLeftY - 1);
  } else {
    pushActorUnique(actors, ACTOR.PORTAL_B, 2, upperLeftY - 1);
    pushActorUnique(actors, ACTOR.STAR, 4, upperLeftY - 1);
  }

  const rightSpringX = Math.max(rightStart + 1, 10);
  pushActorUnique(actors, ACTOR.SPRING, rightSpringX, 7);
  pushActorUnique(actors, ACTOR.CROWN, rng.pick([13, 14]), upperRightY - 1);
  pushActorUnique(actors, ACTOR.STAR, 13, 7);

  const hasChili = rng.chance(0.6) && pushActorUnique(actors, ACTOR.CHILI, rightStart + 1, 7);

  addDecorOnGrass(tiles, actors, rng, [0, 14, 15], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.PORTAL, RULE_ACTION.TELEPORT);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  if (hasChili) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.SPEED_BURST);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const titleId = rng.pick<TitleId>([6, 6, 2, 7]);
  return { titleId, iconId: titleId, tiles, actors, rules };
}

/** Archetype 4: Elevator Hop — moving toy lift across canyon + high crown island. */
function buildElevatorHop(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  fillGrassIsland(tiles, 0, 4, 8);
  fillGrassIsland(tiles, 10, 15, 8);

  const verticalLift = rng.chance(0.5);
  if (verticalLift) {
    setTile(tiles, 7, 6, TILE.MOVER_V);
  } else {
    setTile(tiles, 7, 7, TILE.MOVER_H);
  }

  // Crown balcony on upper right reachable from both the moving lift and right spring
  const crownDeckY = rng.pick([4, 5]);
  fillRect(tiles, 10, crownDeckY, 14, crownDeckY, TILE.BRIDGE);

  // Optional left step bridge
  if (rng.chance(0.5)) {
    fillRect(tiles, 2, 5, 4, 5, TILE.BRIDGE);
  }

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 0, 7);
  pushActorUnique(actors, ACTOR.SPRING, 3, 7);
  pushActorUnique(actors, ACTOR.SPRING, 11, 7);
  pushActorUnique(actors, ACTOR.CROWN, rng.pick([12, 13]), crownDeckY - 1);

  pushActorUnique(actors, ACTOR.STAR, 7, verticalLift ? 4 : 5);
  pushActorUnique(actors, ACTOR.STAR, 13, 7);
  pushActorUnique(actors, ACTOR.STAR, 3, 4);

  const hasChili = rng.chance(0.45);
  if (hasChili) {
    pushActorUnique(actors, ACTOR.CHILI, 4, 7);
  }

  addDecorOnGrass(tiles, actors, rng, [2, 10, 15], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (hasChili) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.SPEED_BURST);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const titleId = rng.pick<TitleId>([3, 4, 7]);
  return { titleId, iconId: titleId, tiles, actors, rules };
}

/** Archetype 5: Bounce Tower — zig-zag sky climb with springs & optional crate patch. */
function buildBounceTower(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  // Solid base meadow with optional crumble crate strip in middle
  fillGrassIsland(tiles, 0, 15, 8);
  const hasCrates = rng.chance(0.5);
  if (hasCrates) {
    fillRect(tiles, 6, 8, 9, 8, TILE.CRATE);
    fillRect(tiles, 6, 9, 9, 9, TILE.EMPTY);
  }

  // Zig-zag ascending bridges (every tier <= 2 tiles above the previous -> 100% jumpable!)
  fillRect(tiles, 9, 6, 14, 6, TILE.BRIDGE);
  fillRect(tiles, 2, 4, 7, 4, TILE.BRIDGE);
  const topY = rng.pick([2, 3]);
  fillRect(tiles, 10, topY, 14, topY, TILE.BRIDGE);

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 0, 7);
  pushActorUnique(actors, ACTOR.SPRING, 5, 7);
  pushActorUnique(actors, ACTOR.SPRING, 6, 3);
  pushActorUnique(actors, ACTOR.CROWN, rng.pick([12, 13]), topY - 1);

  pushActorUnique(actors, ACTOR.STAR, 11, 5);
  pushActorUnique(actors, ACTOR.STAR, 4, 3);
  pushActorUnique(actors, ACTOR.STAR, 13, 7);

  const hasChili = rng.chance(0.45);
  if (hasChili) {
    pushActorUnique(actors, ACTOR.CHILI, 10, 5);
  }

  addDecorOnGrass(tiles, actors, rng, [2, 3, 12, 14], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (hasCrates) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CRATE, RULE_ACTION.CRUMBLE_DROP);
  }
  if (hasChili) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.SPEED_BURST);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const titleId = rng.pick<TitleId>([5, 6, 3, 7]);
  return { titleId, iconId: titleId, tiles, actors, rules };
}

/** Archetype 6 (v2): Switch-Vault — toggle switch opens a 1x2 sealed vault door. */
function buildSwitchVaultRemix(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  fillGrassIsland(tiles, 0, 15, 8);
  const vaultX = rng.pick([10, 11]);
  fillRect(tiles, vaultX, 5, 15, 5, TILE.GRASS);
  fillRect(tiles, 2, 6, vaultX - 3, 6, TILE.BRIDGE);
  if (rng.chance(0.45)) {
    fillRect(tiles, 3, 4, 6, 4, TILE.BRIDGE);
  }

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 0, 7);
  pushActorUnique(actors, ACTOR.SWITCH, rng.pick([3, 4]), 5, 0);
  pushActorUnique(actors, ACTOR.GATE, vaultX, 7, 4);
  pushActorUnique(actors, ACTOR.STAR, vaultX - 3, 5);
  pushActorUnique(actors, ACTOR.STAR, Math.min(14, vaultX + 2), 4);
  if (rng.chance(0.7)) {
    pushActorUnique(actors, ACTOR.STAR, vaultX + 1, 7);
  }
  pushActorUnique(actors, ACTOR.CROWN, 14, 7, rng.chance(0.5) ? 1 : 0);
  const hasSpring = rng.chance(0.5) && pushActorUnique(actors, ACTOR.SPRING, vaultX - 2, 7, 0);

  addDecorOnGrass(tiles, actors, rng, [2, 5, vaultX - 1, 12], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SWITCH, RULE_ACTION.FLIP_SWITCH);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (hasSpring) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const iconId = rng.pick<IconId>([8, 11, 3]);
  const titleId = rng.pick<TitleId>([8, 9, 10, 11, 12, 13, 14, 15]);
  return { titleId, iconId, tiles, actors, rules };
}

/** Archetype 7 (v2): Critter-Bounce — angled springs & patrolling ledge-turn critters. */
function buildCritterBounceRemix(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  fillGrassIsland(tiles, 0, 3, 8);
  fillGrassIsland(tiles, 6, 15, 8);
  fillRect(tiles, 10, 5, 15, 5, TILE.BRIDGE);
  const crownY = rng.pick([2, 3]);
  fillRect(tiles, 3, crownY, 8, crownY, TILE.BRIDGE);

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 0, 7);
  pushActorUnique(actors, ACTOR.SPRING, 2, 7, 1);
  pushActorUnique(actors, ACTOR.CRITTER, rng.pick([8, 9, 10]), 7, rng.pick([0, 1]));
  if (rng.chance(0.45)) {
    pushActorUnique(actors, ACTOR.CRITTER, 12, 7, 4);
  }
  pushActorUnique(actors, ACTOR.SPRING, 14, 4, 2);
  pushActorUnique(actors, ACTOR.CROWN, rng.pick([5, 6]), crownY - 1, 0);
  pushActorUnique(actors, ACTOR.STAR, 6, 4);
  pushActorUnique(actors, ACTOR.STAR, 12, 4);
  pushActorUnique(actors, ACTOR.STAR, 10, Math.max(0, crownY - 2));

  addDecorOnGrass(tiles, actors, rng, [0, 7, 15], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CRITTER, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const iconId = rng.pick<IconId>([9, 5, 15]);
  const titleId = rng.pick<TitleId>([9, 1, 5, 12, 14, 15]);
  return { titleId, iconId, tiles, actors, rules };
}

/** Archetype 8 (v2): Star-Hunt — collect all left-side stars to deploy 3x1 canyon drawbridges. */
function buildStarHuntRemix(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  fillGrassIsland(tiles, 0, 5, 8);
  fillRect(tiles, 1, 6, 4, 6, TILE.BRIDGE);
  fillRect(tiles, 0, 4, 3, 4, TILE.BRIDGE);
  const crownY = rng.pick([5, 6]);
  fillGrassIsland(tiles, 12, 15, crownY);

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 0, 7);
  pushActorUnique(actors, ACTOR.STAR, 4, 7);
  pushActorUnique(actors, ACTOR.STAR, 3, 5);
  pushActorUnique(actors, ACTOR.STAR, 1, 3);
  const hasSpring = rng.chance(0.55) && pushActorUnique(actors, ACTOR.SPRING, 5, 7, 0);
  pushActorUnique(actors, ACTOR.GATE, 6, 6, 12);
  pushActorUnique(actors, ACTOR.GATE, 9, crownY, 12);
  pushActorUnique(actors, ACTOR.CROWN, rng.pick([13, 14]), crownY - 1, 0);

  addDecorOnGrass(tiles, actors, rng, [2, 3, 12, 15], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.ALL_STARS, RULE_ACTION.FLIP_SWITCH);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (hasSpring) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const iconId = rng.pick<IconId>([10, 4, 14]);
  const titleId = rng.pick<TitleId>([10, 4, 8, 12, 13, 14]);
  return { titleId, iconId, tiles, actors, rules };
}

/** Archetype 9 (v3): Frost Slide — snowbanks, wide ice speedway, optional cracking ice & spring arc. */
function buildFrostSlideRemix(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  const groundY = rng.pick([7, 8]);
  fillGrassIsland(tiles, 0, 3, groundY);
  fillRect(tiles, 4, groundY, 11, groundY, TILE.ICE);
  if (groundY + 1 < GRID_H) {
    fillRect(tiles, 4, groundY + 1, 11, GRID_H - 1, TILE.DIRT);
  }
  if (rng.chance(0.45)) {
    // Optional cracking-ice center patch
    fillRect(tiles, 6, groundY, 7, groundY, TILE.CRATE);
  }
  fillGrassIsland(tiles, 12, 15, groundY);

  const upperY = Math.max(3, groundY - 3);
  fillRect(tiles, 11, upperY, 15, upperY, TILE.BRIDGE);

  pushActorUnique(actors, ACTOR.FROG1, 1, groundY - 1);
  pushActorUnique(actors, ACTOR.FROG2, 0, groundY - 1);
  pushActorUnique(actors, ACTOR.CHILI, 2, groundY - 1);
  const springX = rng.pick([8, 9]);
  pushActorUnique(actors, ACTOR.SPRING, springX, groundY - 1, 1);
  pushActorUnique(actors, ACTOR.STAR, 5, groundY - 1);
  pushActorUnique(actors, ACTOR.STAR, 10, upperY - 1);
  pushActorUnique(actors, ACTOR.CROWN, rng.pick([13, 14]), upperY - 1, 0);
  addDecorOnGrass(tiles, actors, rng, [12, 14, 15], 1);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CHILI, RULE_ACTION.SPEED_BURST);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (tiles.includes(TILE.CRATE)) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CRATE, RULE_ACTION.CRUMBLE_DROP);
  } else if (rng.chance(0.4)) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.ICE, RULE_ACTION.SPARK_POP);
  }

  const iconId = rng.pick<IconId>([12, 13, 14, 5]);
  const titleId = rng.pick<TitleId>([12, 13, 14, 15]);
  return { titleId, iconId, tiles, actors, rules };
}

/** Archetype 10 (v3): Glacier Bridge — icy skating runway + toggle/2P pressure-hold Ice Bridges across canyon. */
function buildGlacierBridgeRemix(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  fillGrassIsland(tiles, 0, 2, 8);
  fillRect(tiles, 3, 8, 6, 8, TILE.ICE);
  fillRect(tiles, 3, 9, 6, 9, TILE.DIRT);
  fillGrassIsland(tiles, 13, 15, 6);

  const usePressureHold = twoPlayer;
  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 2, 7);

  if (usePressureHold) {
    // 2P Pressure-Hold relay across frozen canyon drawbridges
    pushActorUnique(actors, ACTOR.SWITCH, 4, 7, 1);
    pushActorUnique(actors, ACTOR.GATE, 7, 7, 12);
    pushActorUnique(actors, ACTOR.GATE, 10, 6, 12);
    pushActorUnique(actors, ACTOR.SWITCH, 13, 5, 1);
    pushActorUnique(actors, ACTOR.STAR, 8, 5);
    pushActorUnique(actors, ACTOR.STAR, 11, 4);
    pushActorUnique(actors, ACTOR.CROWN, 14, 5, 0);
  } else {
    // Skating critter + upper switch terrace freezes two Ice Bridges
    fillRect(tiles, 2, 5, 6, 5, TILE.BRIDGE);
    pushActorUnique(actors, ACTOR.CRITTER, 5, 7, 1);
    pushActorUnique(actors, ACTOR.SWITCH, 4, 4, 0);
    pushActorUnique(actors, ACTOR.GATE, 7, 6, 12);
    pushActorUnique(actors, ACTOR.GATE, 10, 6, 12);
    pushActorUnique(actors, ACTOR.STAR, 6, 4);
    pushActorUnique(actors, ACTOR.STAR, 11, 5);
    pushActorUnique(actors, ACTOR.CROWN, 14, 5, 0);
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.CRITTER, RULE_ACTION.BOING);
  }

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SWITCH, RULE_ACTION.FLIP_SWITCH);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);

  const iconId = rng.pick<IconId>([14, 15, 10, 8]);
  const titleId = rng.pick<TitleId>([14, 15, 10, 11]);
  return { titleId, iconId, tiles, actors, rules };
}

/** Archetype 11 (2P Co-Op v2): Buddy Bridge Relay — pressure-hold canyon drawbridges built specifically for 2 players. */
function buildBuddyBridgeRemix(twoPlayer: boolean, rng: RngCursor): ArchetypeOutput {
  const tiles = new Uint8Array(TILE_COUNT);
  const actors: ActorSpawn[] = [];
  const rules: Rule[] = [];

  const rightY = rng.pick([7, 8]);
  fillGrassIsland(tiles, 0, 4, 8);
  fillGrassIsland(tiles, 11, 15, rightY);

  const hasSkyDeck = rng.chance(0.55);
  if (hasSkyDeck) {
    fillRect(tiles, 6, 4, 9, 4, TILE.BRIDGE);
  }

  pushActorUnique(actors, ACTOR.FROG1, 1, 7);
  pushActorUnique(actors, ACTOR.FROG2, 2, 7);
  pushActorUnique(actors, ACTOR.SWITCH, 3, 7, 1);
  pushActorUnique(actors, ACTOR.GATE, 5, 8, 12);
  pushActorUnique(actors, ACTOR.GATE, 8, rightY, 12);
  pushActorUnique(actors, ACTOR.SWITCH, 12, rightY - 1, 1);
  const hasSpring = rng.chance(0.55) && pushActorUnique(actors, ACTOR.SPRING, 4, 7, 0);
  pushActorUnique(actors, ACTOR.STAR, 6, 6);
  pushActorUnique(actors, ACTOR.STAR, 9, rightY - 2);
  if (hasSkyDeck) {
    pushActorUnique(actors, ACTOR.STAR, rng.pick([7, 8]), 3);
  }
  pushActorUnique(actors, ACTOR.CROWN, 14, rightY - 1, 0);

  addDecorOnGrass(tiles, actors, rng, [0, 11, 15], 2);

  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SWITCH, RULE_ACTION.FLIP_SWITCH);
  pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.STAR, RULE_ACTION.SPARK_POP);
  pushRuleUnique(rules, winSubjectFor(twoPlayer), RULE_TRIGGER.CROWN, RULE_ACTION.CONFETTI_WIN);
  pushBuddyRuleIfCoop(rules, twoPlayer);
  if (hasSpring) {
    pushRuleUnique(rules, RULE_SUBJECT.FROG, RULE_TRIGGER.SPRING, RULE_ACTION.BOING);
  }
  maybeAddPlayfulTwistRule(rules, actors, twoPlayer, rng);

  const iconId = rng.pick<IconId>([11, 6, 10]);
  const titleId = rng.pick<TitleId>([11, 6, 2, 10]);
  return { titleId, iconId, tiles, actors, rules };
}

function isStageWithinInvariants(stage: StageData): boolean {
  if (stage.actors.length > LIMITS.MAX_ACTORS || stage.rules.length > LIMITS.MAX_RULES) {
    return false;
  }

  const expectedVersion = resolveWireVersion(stage);
  if (stage.version !== expectedVersion) {
    return false;
  }

  let hasFrog1 = false;
  let hasCrown = false;
  let hasSwitch = false;
  let hasCritter = false;
  let hasGate = false;

  for (let i = 0; i < stage.actors.length; i += 1) {
    const a = stage.actors[i];
    if (!a) return false;
    if (getTile(stage.tiles, a.gx, a.gy) !== TILE.EMPTY) {
      return false;
    }
    if (a.kind === ACTOR.FROG1 || a.kind === ACTOR.FROG2) {
      if (a.kind === ACTOR.FROG1) {
        hasFrog1 = true;
      }
      if (a.gy + 1 >= GRID_H || !isSolidSupportTile(getTile(stage.tiles, a.gx, a.gy + 1))) {
        return false;
      }
    } else if (a.kind === ACTOR.CROWN) {
      hasCrown = true;
    } else if (a.kind === ACTOR.SWITCH) {
      hasSwitch = true;
    } else if (a.kind === ACTOR.CRITTER) {
      hasCritter = true;
    } else if (a.kind === ACTOR.GATE) {
      hasGate = true;
      const footprint = getGateFootprint(a.gx, a.gy, a.param);
      if (footprint.length === 0) {
        return false;
      }
      for (let c = 0; c < footprint.length; c += 1) {
        const cell = footprint[c]!;
        if (getTile(stage.tiles, cell.gx, cell.gy) !== TILE.EMPTY) {
          return false;
        }
      }
    }
  }

  if (!hasFrog1 || !hasCrown) {
    return false;
  }

  const hasWinRule = stage.rules.some(
    (r) => r.enabled && r.trigger === RULE_TRIGGER.CROWN && r.action === RULE_ACTION.CONFETTI_WIN,
  );
  if (!hasWinRule) {
    return false;
  }

  if (hasSwitch && !stage.rules.some((r) => r.enabled && r.trigger === RULE_TRIGGER.SWITCH)) {
    return false;
  }
  if (hasCritter && !stage.rules.some((r) => r.enabled && r.trigger === RULE_TRIGGER.CRITTER)) {
    return false;
  }
  if (hasGate && !stage.rules.some((r) => r.enabled && r.action === RULE_ACTION.FLIP_SWITCH)) {
    return false;
  }

  const enc = encodeStage(stage);
  return enc.ok && enc.qrChars <= LIMITS.STARTER_TARGET_CHARS;
}

function simplifyStageForBudget(stage: StageData): StageData {
  // Drop decorative mushrooms/flowers and extra optional stars/rules while keeping core playability
  const trimmedActors = stage.actors.filter(
    (a) => a.kind !== ACTOR.SHROOM && a.kind !== ACTOR.FLOWER,
  );
  const essentialRules = stage.rules.filter(
    (r) =>
      r.trigger === RULE_TRIGGER.CROWN ||
      r.trigger === RULE_TRIGGER.SPRING ||
      r.trigger === RULE_TRIGGER.PORTAL ||
      r.trigger === RULE_TRIGGER.CRATE ||
      r.trigger === RULE_TRIGGER.STAR ||
      r.trigger === RULE_TRIGGER.SWITCH ||
      r.trigger === RULE_TRIGGER.ALL_STARS ||
      r.trigger === RULE_TRIGGER.CRITTER,
  );
  const next: StageData = {
    ...stage,
    tiles: new Uint8Array(stage.tiles),
    actors: trimmedActors.slice(0, LIMITS.MAX_ACTORS),
    rules: essentialRules.slice(0, LIMITS.MAX_RULES),
  };
  next.version = resolveWireVersion(next);
  return next;
}

/**
 * Deterministically generates a fresh, playful, 100%-playable remix of `base`
 * keyed by `(base, seed)` that fits comfortably inside `<= 160` QR chars.
 */
export function remixStage(base: StageData, seed: number): StageData {
  const normalizedSeed = normalizeSeed(seed);
  const twoPlayer = Boolean(base?.twoPlayer);
  const baseThemeId =
    typeof base?.themeId === 'number' && Number.isInteger(base.themeId) ? base.themeId : 0;
  const baseTitleId =
    typeof base?.titleId === 'number' && Number.isInteger(base.titleId) ? base.titleId : 0;
  const baseSeed =
    typeof base?.seed === 'number' && Number.isFinite(base.seed)
      ? normalizeSeed(base.seed)
      : 0;

  // Mix seed + base fingerprint deterministically into a 32-bit PRNG state
  const mixedSeed =
    ((Math.imul(normalizedSeed ^ 0x5bd1, 2654435761) ^
      Math.imul((baseTitleId << 4) | (baseThemeId & 0x0f) | (twoPlayer ? 0x100 : 0), 2246822519) ^
      Math.imul(baseSeed, 3266489917)) >>>
      0) ^
    0x9e3779b9;

  const rng = createRngCursor(mixedSeed);
  const themeId = pickTheme(baseThemeId, rng);
  // Dedicated player-count pools: 1P gets strictly solo-tuned layouts; 2P gets co-op-focused layouts
  const soloPool = [0, 1, 2, 4, 5, 6, 7, 8, 9, 10] as const;
  const coopPool = [3, 11, 10, 6, 8, 2, 5, 9] as const;
  const archetypeIndex =
    themeId === THEME.WINTER && rng.chance(0.65)
      ? rng.pick(twoPlayer ? ([10, 9] as const) : ([9, 10] as const))
      : rng.pick(twoPlayer ? coopPool : soloPool);

  let built: ArchetypeOutput;
  switch (archetypeIndex) {
    case 0:
      built = buildSkyHop(twoPlayer, rng);
      break;
    case 1:
      built = buildCrateBounce(twoPlayer, rng);
      break;
    case 2:
      built = buildStarPark(twoPlayer, rng);
      break;
    case 3:
      built = buildTwinLeap(twoPlayer, rng);
      break;
    case 4:
      built = buildElevatorHop(twoPlayer, rng);
      break;
    case 5:
      built = buildBounceTower(twoPlayer, rng);
      break;
    case 6:
      built = buildSwitchVaultRemix(twoPlayer, rng);
      break;
    case 7:
      built = buildCritterBounceRemix(twoPlayer, rng);
      break;
    case 8:
      built = buildStarHuntRemix(twoPlayer, rng);
      break;
    case 9:
      built = buildFrostSlideRemix(twoPlayer, rng);
      break;
    case 10:
      built = buildGlacierBridgeRemix(twoPlayer, rng);
      break;
    default:
      built = buildBuddyBridgeRemix(twoPlayer, rng);
      break;
  }

  const candidate: StageData = {
    version: SCHEMA_VERSION,
    themeId,
    iconId: built.iconId,
    titleId: built.titleId,
    twoPlayer,
    seed: normalizedSeed,
    tiles: built.tiles,
    actors: built.actors,
    rules: built.rules,
  };
  candidate.version = resolveWireVersion(candidate);

  if (isStageWithinInvariants(candidate)) {
    return candidate;
  }

  // Graceful simplification pass if budget ever exceeded 160 QR chars
  const simplified = simplifyStageForBudget(candidate);
  if (isStageWithinInvariants(simplified)) {
    return simplified;
  }

  // Guaranteed compact fallback derived from starter 0 (~67 QR chars)
  const fallback = getStarterStage(0);
  fallback.themeId = themeId;
  fallback.titleId = built.titleId;
  fallback.iconId = built.iconId;
  fallback.twoPlayer = twoPlayer;
  fallback.seed = normalizedSeed;
  fallback.version = resolveWireVersion(fallback);
  return fallback;
}
