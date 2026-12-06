/**
 * Built-in remixable 16x10 starter micro-games for PaperBoing.
 * Every starter fits well under LIMITS.MAX_ACTORS (16), LIMITS.MAX_RULES (12),
 * and LIMITS.STARTER_TARGET_CHARS (160 QR chars).
 */

import {
  ACTOR,
  GRID_H,
  GRID_W,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION,
  THEME,
  TILE,
  TILE_COUNT,
  cloneStage,
  tileIndex,
  type StageData,
  type TileId,
} from './types';

function makeGrid(): Uint8Array {
  return new Uint8Array(TILE_COUNT);
}

function fillRect(
  tiles: Uint8Array,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  tile: TileId,
): void {
  const minX = Math.max(0, x0);
  const maxX = Math.min(GRID_W - 1, x1);
  const minY = Math.max(0, y0);
  const maxY = Math.min(GRID_H - 1, y1);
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

function buildSpringCrown(): StageData {
  const tiles = makeGrid();
  // Left grass island x:0..4, y:8..9
  fillRect(tiles, 0, 8, 4, 8, TILE.GRASS);
  fillRect(tiles, 0, 9, 4, 9, TILE.DIRT);
  // Lower right island x:7..15, y:8..9
  fillRect(tiles, 7, 8, 15, 8, TILE.GRASS);
  fillRect(tiles, 7, 9, 15, 9, TILE.DIRT);
  // Floating upper grass platform x:10..13, y:5
  fillRect(tiles, 10, 5, 13, 5, TILE.GRASS);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.MEADOW,
    iconId: 0,
    titleId: 0,
    twoPlayer: false,
    seed: 101,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.FROG2, gx: 0, gy: 7, param: 0 },
      { kind: ACTOR.SPRING, gx: 2, gy: 7, param: 0 },
      { kind: ACTOR.CROWN, gx: 11, gy: 4, param: 0 },
      { kind: ACTOR.STAR, gx: 11, gy: 7, param: 0 },
      { kind: ACTOR.SHROOM, gx: 0, gy: 7, param: 0 },
      { kind: ACTOR.FLOWER, gx: 1, gy: 7, param: 0 },
    ],
    rules: [
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.SPRING,
        action: RULE_ACTION.BOING,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.CROWN,
        action: RULE_ACTION.CONFETTI_WIN,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.STAR,
        action: RULE_ACTION.SPARK_POP,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.BUDDY,
        action: RULE_ACTION.BOING,
        enabled: true,
      },
    ],
  };
}

function buildChiliDash(): StageData {
  const tiles = makeGrid();
  // Start ledge x:0..2, y:7..9
  fillRect(tiles, 0, 7, 2, 7, TILE.GRASS);
  fillRect(tiles, 0, 8, 2, 9, TILE.DIRT);
  // Crumble crate bridge x:3..11, y:7 + crate hurdle (10,6)
  fillRect(tiles, 3, 7, 11, 7, TILE.CRATE);
  setTile(tiles, 10, 6, TILE.CRATE);
  // Cartoon spikes lining pit floor x:3..11, y:9
  fillRect(tiles, 3, 9, 11, 9, TILE.SPIKE);
  // Finish ledge x:12..15, y:6..9
  fillRect(tiles, 12, 6, 15, 6, TILE.GRASS);
  fillRect(tiles, 12, 7, 15, 9, TILE.DIRT);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.SUNSET,
    iconId: 1,
    titleId: 1,
    twoPlayer: false,
    seed: 202,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 6, param: 0 },
      { kind: ACTOR.FROG2, gx: 0, gy: 6, param: 0 },
      { kind: ACTOR.CHILI, gx: 2, gy: 6, param: 0 },
      { kind: ACTOR.STAR, gx: 5, gy: 5, param: 0 },
      { kind: ACTOR.STAR, gx: 7, gy: 5, param: 0 },
      { kind: ACTOR.STAR, gx: 9, gy: 5, param: 0 },
      { kind: ACTOR.SPRING, gx: 8, gy: 6, param: 0 },
      { kind: ACTOR.CROWN, gx: 14, gy: 5, param: 0 },
    ],
    rules: [
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.CHILI,
        action: RULE_ACTION.SPEED_BURST,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.CRATE,
        action: RULE_ACTION.CRUMBLE_DROP,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.SPRING,
        action: RULE_ACTION.BOING,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.STAR,
        action: RULE_ACTION.SPARK_POP,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.SPIKE,
        action: RULE_ACTION.SHAKE_POP,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.CROWN,
        action: RULE_ACTION.CONFETTI_WIN,
        enabled: true,
      },
    ],
  };
}

function buildPortalBuddies(): StageData {
  const tiles = makeGrid();
  // Lower-left meadow x:0..5, y:8..9
  fillRect(tiles, 0, 8, 5, 8, TILE.GRASS);
  fillRect(tiles, 0, 9, 5, 9, TILE.DIRT);
  // Upper-left sky balcony x:1..4, y:4 (one-way bridge so players can jump up smoothly)
  fillRect(tiles, 1, 4, 4, 4, TILE.BRIDGE);
  // Lower-right garden x:7..15, y:8..9
  fillRect(tiles, 7, 8, 15, 8, TILE.GRASS);
  fillRect(tiles, 7, 9, 15, 9, TILE.DIRT);
  // Upper-right Crown gazebo x:11..15, y:4 (one-way wooden gazebo floor)
  fillRect(tiles, 11, 4, 15, 4, TILE.BRIDGE);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.MEADOW,
    iconId: 2,
    titleId: 2,
    twoPlayer: true,
    seed: 303,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.FROG2, gx: 2, gy: 7, param: 0 },
      { kind: ACTOR.SPRING, gx: 3, gy: 7, param: 0 },
      { kind: ACTOR.PORTAL_A, gx: 5, gy: 7, param: 0 },
      { kind: ACTOR.PORTAL_B, gx: 2, gy: 3, param: 0 },
      { kind: ACTOR.STAR, gx: 4, gy: 3, param: 0 },
      { kind: ACTOR.CHILI, gx: 8, gy: 7, param: 0 },
      { kind: ACTOR.SPRING, gx: 10, gy: 7, param: 0 },
      { kind: ACTOR.STAR, gx: 13, gy: 7, param: 0 },
      { kind: ACTOR.CROWN, gx: 13, gy: 3, param: 0 },
    ],
    rules: [
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.PORTAL,
        action: RULE_ACTION.TELEPORT,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.BUDDY,
        action: RULE_ACTION.BOING,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.BOTH_FROGS,
        trigger: RULE_TRIGGER.CROWN,
        action: RULE_ACTION.CONFETTI_WIN,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.SPRING,
        action: RULE_ACTION.BOING,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.CHILI,
        action: RULE_ACTION.SPEED_BURST,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.STAR,
        action: RULE_ACTION.SPARK_POP,
        enabled: true,
      },
    ],
  };
}

export const STARTER_STAGES: readonly StageData[] = [
  buildSpringCrown(),
  buildChiliDash(),
  buildPortalBuddies(),
];

/**
 * Returns a fresh cloned copy of a built-in starter stage, safely wrapped by index.
 */
export function getStarterStage(index: number): StageData {
  const count = STARTER_STAGES.length;
  const safeIndex = Number.isFinite(index)
    ? ((Math.trunc(index) % count) + count) % count
    : 0;
  const stage = STARTER_STAGES[safeIndex] ?? STARTER_STAGES[0];
  if (!stage) {
    return buildSpringCrown();
  }
  return cloneStage(stage);
}
