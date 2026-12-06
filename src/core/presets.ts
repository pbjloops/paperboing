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

function buildSkyHop(): StageData {
  const tiles = makeGrid();
  // Left starlight island x:0..3, y:8..9
  fillRect(tiles, 0, 8, 3, 8, TILE.GRASS);
  fillRect(tiles, 0, 9, 3, 9, TILE.DIRT);
  // Horizontal moving platform (slides x: 2.5..5.5)
  setTile(tiles, 4, 7, TILE.MOVER_H);
  // Mid-air rest bridge x:6..9, y:7
  fillRect(tiles, 6, 7, 9, 7, TILE.BRIDGE);
  // Vertical elevator platform (slides y: 3.5..6.5)
  setTile(tiles, 11, 5, TILE.MOVER_V);
  // High Crown balcony x:12..15, y:4
  fillRect(tiles, 12, 4, 15, 4, TILE.BRIDGE);
  // Lower right safety island x:12..15, y:8..9
  fillRect(tiles, 12, 8, 15, 8, TILE.GRASS);
  fillRect(tiles, 12, 9, 15, 9, TILE.DIRT);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.NIGHT,
    iconId: 3,
    titleId: 3,
    twoPlayer: false,
    seed: 404,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.FROG2, gx: 0, gy: 7, param: 0 },
      { kind: ACTOR.FLOWER, gx: 2, gy: 7, param: 0 },
      { kind: ACTOR.STAR, gx: 5, gy: 5, param: 0 },
      { kind: ACTOR.SPRING, gx: 8, gy: 6, param: 0 },
      { kind: ACTOR.STAR, gx: 11, gy: 3, param: 0 },
      { kind: ACTOR.SPRING, gx: 12, gy: 7, param: 0 },
      { kind: ACTOR.CROWN, gx: 14, gy: 3, param: 0 },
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
        trigger: RULE_TRIGGER.STAR,
        action: RULE_ACTION.SPARK_POP,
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
        trigger: RULE_TRIGGER.BUDDY,
        action: RULE_ACTION.BOING,
        enabled: true,
      },
    ],
  };
}

function buildStarPark(): StageData {
  const tiles = makeGrid();
  // Full welcoming candy park ground x:0..15, y:8..9
  fillRect(tiles, 0, 8, 15, 8, TILE.GRASS);
  fillRect(tiles, 0, 9, 15, 9, TILE.DIRT);
  // Middle one-way bridge terrace x:2..6, y:6
  fillRect(tiles, 2, 6, 6, 6, TILE.BRIDGE);
  // Upper-right portal terrace x:9..15, y:5
  fillRect(tiles, 9, 5, 15, 5, TILE.BRIDGE);
  // High top-left Crown pavilion x:1..5, y:3
  fillRect(tiles, 1, 3, 5, 3, TILE.BRIDGE);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.CANDY,
    iconId: 4,
    titleId: 4,
    twoPlayer: false,
    seed: 505,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.FROG2, gx: 0, gy: 7, param: 0 },
      { kind: ACTOR.FLOWER, gx: 3, gy: 7, param: 0 },
      { kind: ACTOR.STAR, gx: 4, gy: 5, param: 0 },
      { kind: ACTOR.SPRING, gx: 5, gy: 7, param: 0 },
      { kind: ACTOR.STAR, gx: 11, gy: 4, param: 0 },
      { kind: ACTOR.PORTAL_A, gx: 14, gy: 4, param: 0 },
      { kind: ACTOR.PORTAL_B, gx: 2, gy: 2, param: 0 },
      { kind: ACTOR.CROWN, gx: 4, gy: 2, param: 0 },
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
        trigger: RULE_TRIGGER.CROWN,
        action: RULE_ACTION.CONFETTI_WIN,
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

function buildCrateBounce(): StageData {
  const tiles = makeGrid();
  // Start ledge x:0..3, y:7..9
  fillRect(tiles, 0, 7, 3, 7, TILE.GRASS);
  fillRect(tiles, 0, 8, 3, 9, TILE.DIRT);
  // First crumbling crate bridge x:4..7, y:7
  fillRect(tiles, 4, 7, 7, 7, TILE.CRATE);
  // Middle pillar x:8..9, y:7..9
  fillRect(tiles, 8, 7, 9, 7, TILE.GRASS);
  fillRect(tiles, 8, 8, 9, 9, TILE.DIRT);
  // High crumbling crate bridge x:10..12, y:5
  fillRect(tiles, 10, 5, 12, 5, TILE.CRATE);
  // Finish ledge x:13..15, y:5..9
  fillRect(tiles, 13, 5, 15, 5, TILE.GRASS);
  fillRect(tiles, 13, 6, 15, 9, TILE.DIRT);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.SUNSET,
    iconId: 5,
    titleId: 5,
    twoPlayer: false,
    seed: 606,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 6, param: 0 },
      { kind: ACTOR.FROG2, gx: 0, gy: 6, param: 0 },
      { kind: ACTOR.CHILI, gx: 2, gy: 6, param: 0 },
      { kind: ACTOR.STAR, gx: 5, gy: 6, param: 0 },
      { kind: ACTOR.STAR, gx: 7, gy: 6, param: 0 },
      { kind: ACTOR.SPRING, gx: 9, gy: 6, param: 0 },
      { kind: ACTOR.STAR, gx: 11, gy: 4, param: 0 },
      { kind: ACTOR.CROWN, gx: 14, gy: 4, param: 0 },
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
        trigger: RULE_TRIGGER.CROWN,
        action: RULE_ACTION.CONFETTI_WIN,
        enabled: true,
      },
    ],
  };
}

function buildTwinLeap(): StageData {
  const tiles = makeGrid();
  // Left co-op start meadow x:0..5, y:8..9
  fillRect(tiles, 0, 8, 5, 8, TILE.GRASS);
  fillRect(tiles, 0, 9, 5, 9, TILE.DIRT);
  // Horizontal mover across the central gap
  setTile(tiles, 7, 7, TILE.MOVER_H);
  // Right garden x:9..15, y:8..9
  fillRect(tiles, 9, 8, 15, 8, TILE.GRASS);
  fillRect(tiles, 9, 9, 15, 9, TILE.DIRT);
  // Upper co-op Crown bridge x:10..15, y:5
  fillRect(tiles, 10, 5, 15, 5, TILE.BRIDGE);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.NIGHT,
    iconId: 6,
    titleId: 6,
    twoPlayer: true,
    seed: 707,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.FROG2, gx: 2, gy: 7, param: 0 },
      { kind: ACTOR.SHROOM, gx: 0, gy: 7, param: 0 },
      { kind: ACTOR.SPRING, gx: 4, gy: 7, param: 0 },
      { kind: ACTOR.STAR, gx: 7, gy: 5, param: 0 },
      { kind: ACTOR.SPRING, gx: 10, gy: 7, param: 0 },
      { kind: ACTOR.STAR, gx: 11, gy: 4, param: 0 },
      { kind: ACTOR.CROWN, gx: 13, gy: 4, param: 0 },
    ],
    rules: [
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
        trigger: RULE_TRIGGER.STAR,
        action: RULE_ACTION.SPARK_POP,
        enabled: true,
      },
    ],
  };
}

function buildMyCard(): StageData {
  const tiles = makeGrid();
  // Left playground grass island x:0..6, y:8..9
  fillRect(tiles, 0, 8, 6, 8, TILE.GRASS);
  fillRect(tiles, 0, 9, 6, 9, TILE.DIRT);
  // Playful horizontal mover x:8, y:7
  setTile(tiles, 8, 7, TILE.MOVER_H);
  // Right grass island x:10..15, y:8..9
  fillRect(tiles, 10, 8, 15, 8, TILE.GRASS);
  fillRect(tiles, 10, 9, 15, 9, TILE.DIRT);
  // Upper Crown wooden bridge x:11..15, y:5
  fillRect(tiles, 11, 5, 15, 5, TILE.BRIDGE);

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.CANDY,
    iconId: 7,
    titleId: 7,
    twoPlayer: false,
    seed: 808,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.FROG2, gx: 0, gy: 7, param: 0 },
      { kind: ACTOR.SHROOM, gx: 0, gy: 7, param: 0 },
      { kind: ACTOR.FLOWER, gx: 2, gy: 7, param: 0 },
      { kind: ACTOR.CHILI, gx: 3, gy: 7, param: 0 },
      { kind: ACTOR.SPRING, gx: 5, gy: 7, param: 0 },
      { kind: ACTOR.STAR, gx: 8, gy: 5, param: 0 },
      { kind: ACTOR.SPRING, gx: 10, gy: 7, param: 0 },
      { kind: ACTOR.CROWN, gx: 13, gy: 4, param: 0 },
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
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.CROWN,
        action: RULE_ACTION.CONFETTI_WIN,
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

export const STARTER_STAGES: readonly StageData[] = [
  buildSpringCrown(),
  buildChiliDash(),
  buildPortalBuddies(),
];

export const STARTER_PACK: readonly StageData[] = [
  ...STARTER_STAGES,
  buildSkyHop(),
  buildStarPark(),
  buildCrateBounce(),
  buildTwinLeap(),
  buildMyCard(),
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

/**
 * Returns a fresh cloned copy of any stage from the 8-level Starter Pack, safely wrapped by index.
 */
export function getStarterPackStage(index: number): StageData {
  const count = STARTER_PACK.length;
  const safeIndex = Number.isFinite(index)
    ? ((Math.trunc(index) % count) + count) % count
    : 0;
  const stage = STARTER_PACK[safeIndex] ?? STARTER_PACK[0];
  if (!stage) {
    return buildSpringCrown();
  }
  return cloneStage(stage);
}
