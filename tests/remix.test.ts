import { describe, expect, it } from 'vitest';
import { decodeStage, encodeStage, resolveWireVersion } from '../src/core/codec';
import { createSim, stepSim } from '../src/core/physics';
import { STARTER_STAGES, getStarterPackStage, getStarterStage } from '../src/core/presets';
import { encodeQrMatrix } from '../src/core/qr';
import { remixStage } from '../src/core/remix';
import {
  ACTOR,
  ACTOR_KINDS,
  GRID_H,
  GRID_W,
  INPUT,
  LIMITS,
  QR_PREFIX,
  RULE_ACTION,
  RULE_ACTIONS,
  RULE_SUBJECTS,
  RULE_TRIGGER,
  RULE_TRIGGERS,
  SCHEMA_VERSION,
  SCHEMA_VERSION_V2,
  SCHEMA_VERSION_V3,
  THEME,
  THEME_IDS,
  TILE,
  TILE_COUNT,
  TILE_IDS,
  getGateFootprint,
  tileIndex,
  type InputFrame,
  type SimState,
  type StageData,
} from '../src/core/types';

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

function serializeStage(stage: StageData): string {
  return JSON.stringify({
    version: stage.version,
    themeId: stage.themeId,
    iconId: stage.iconId,
    titleId: stage.titleId,
    twoPlayer: stage.twoPlayer,
    seed: stage.seed,
    tiles: Array.from(stage.tiles),
    actors: stage.actors.map((a) => ({ kind: a.kind, gx: a.gx, gy: a.gy, param: a.param })),
    rules: stage.rules.map((r) => ({
      subject: r.subject,
      trigger: r.trigger,
      action: r.action,
      enabled: r.enabled,
    })),
  });
}

function snapshotSim(state: SimState): string {
  return JSON.stringify({
    tick: state.tick,
    rngState: state.rngState,
    status: state.status,
    winTicks: state.winTicks,
    coinsCollected: state.coinsCollected,
    coinsTotal: state.coinsTotal,
    screenShake: state.screenShake,
    switchOn: state.switchOn,
    switchCooldownTicks: state.switchCooldownTicks,
    allStarsFired: state.allStarsFired,
    pressureHeld: state.pressureHeld,
    switchTouchMask: Array.from(state.switchTouchMask),
    players: state.players,
    entities: state.entities,
    movers: state.movers,
    crumbles: state.crumbles,
    ruleCooldowns: Array.from(state.ruleCooldowns),
    activeRuleGlow: Array.from(state.activeRuleGlow),
    bothReachTimers: Array.from(state.bothReachTimers),
    events: state.events,
  });
}

function assertStageInvariants(stage: StageData): void {
  const expectedVersion = resolveWireVersion(stage);
  expect(stage.version).toBe(expectedVersion);
  expect(THEME_IDS).toContain(stage.themeId);
  expect(Number.isInteger(stage.iconId) && stage.iconId >= 0 && stage.iconId <= 15).toBe(true);
  expect(Number.isInteger(stage.titleId) && stage.titleId >= 0 && stage.titleId <= 15).toBe(true);
  expect(typeof stage.twoPlayer).toBe('boolean');
  expect(Number.isInteger(stage.seed) && stage.seed >= 0 && stage.seed <= 0xffff).toBe(true);

  expect(stage.tiles).toBeInstanceOf(Uint8Array);
  expect(stage.tiles.length).toBe(TILE_COUNT);
  for (let i = 0; i < TILE_COUNT; i += 1) {
    expect(TILE_IDS).toContain(stage.tiles[i]);
  }

  expect(stage.actors.length).toBeGreaterThanOrEqual(2);
  expect(stage.actors.length).toBeLessThanOrEqual(LIMITS.MAX_ACTORS);
  expect(stage.rules.length).toBeGreaterThanOrEqual(1);
  expect(stage.rules.length).toBeLessThanOrEqual(LIMITS.MAX_RULES);

  let frog1Count = 0;
  let crownCount = 0;
  let springCount = 0;
  let portalACount = 0;
  let portalBCount = 0;
  let switchCount = 0;
  let gateCount = 0;
  let critterCount = 0;

  for (const actor of stage.actors) {
    expect(ACTOR_KINDS).toContain(actor.kind);
    expect(Number.isInteger(actor.gx) && actor.gx >= 0 && actor.gx < GRID_W).toBe(true);
    expect(Number.isInteger(actor.gy) && actor.gy >= 0 && actor.gy < GRID_H).toBe(true);
    expect(Number.isInteger(actor.param) && actor.param >= 0 && actor.param <= 15).toBe(true);

    // Every actor sits in an open cell (never embedded inside solid terrain)
    expect(stage.tiles[tileIndex(actor.gx, actor.gy)]).toBe(TILE.EMPTY);

    if (actor.kind === ACTOR.FROG1 || actor.kind === ACTOR.FROG2) {
      if (actor.kind === ACTOR.FROG1) {
        frog1Count += 1;
      }
      expect(actor.gy + 1).toBeLessThan(GRID_H);
      const below = stage.tiles[tileIndex(actor.gx, actor.gy + 1)] ?? TILE.EMPTY;
      expect(isSolidSupportTile(below)).toBe(true);
    } else if (actor.kind === ACTOR.CROWN) {
      crownCount += 1;
    } else if (actor.kind === ACTOR.SPRING) {
      springCount += 1;
    } else if (actor.kind === ACTOR.PORTAL_A) {
      portalACount += 1;
    } else if (actor.kind === ACTOR.PORTAL_B) {
      portalBCount += 1;
    } else if (actor.kind === ACTOR.SWITCH) {
      switchCount += 1;
    } else if (actor.kind === ACTOR.GATE) {
      gateCount += 1;
      const footprint = getGateFootprint(actor.gx, actor.gy, actor.param);
      expect(footprint.length).toBeGreaterThan(0);
      for (const cell of footprint) {
        expect(stage.tiles[tileIndex(cell.gx, cell.gy)]).toBe(TILE.EMPTY);
      }
    } else if (actor.kind === ACTOR.CRITTER) {
      critterCount += 1;
      // Generated critters always use ledge-turn mode (param & 2 === 0)
      expect(actor.param & 2).toBe(0);
    }
  }

  expect(frog1Count).toBe(1);
  expect(crownCount).toBeGreaterThanOrEqual(1);
  if (portalACount > 0 || portalBCount > 0) {
    expect(portalACount).toBeGreaterThanOrEqual(1);
    expect(portalBCount).toBeGreaterThanOrEqual(1);
  }

  for (const rule of stage.rules) {
    expect(RULE_SUBJECTS).toContain(rule.subject);
    expect(RULE_TRIGGERS).toContain(rule.trigger);
    expect(RULE_ACTIONS).toContain(rule.action);
    expect(typeof rule.enabled).toBe('boolean');
  }

  const hasWinRule = stage.rules.some(
    (r) => r.enabled && r.trigger === RULE_TRIGGER.CROWN && r.action === RULE_ACTION.CONFETTI_WIN,
  );
  expect(hasWinRule).toBe(true);

  if (springCount > 0) {
    const hasSpringRule = stage.rules.some(
      (r) => r.enabled && r.trigger === RULE_TRIGGER.SPRING && r.action === RULE_ACTION.BOING,
    );
    expect(hasSpringRule).toBe(true);
  }

  if (portalACount > 0 && portalBCount > 0) {
    const hasPortalRule = stage.rules.some(
      (r) => r.enabled && r.trigger === RULE_TRIGGER.PORTAL && r.action === RULE_ACTION.TELEPORT,
    );
    expect(hasPortalRule).toBe(true);
  }

  if (switchCount > 0) {
    const hasSwitchRule = stage.rules.some(
      (r) => r.enabled && r.trigger === RULE_TRIGGER.SWITCH,
    );
    expect(hasSwitchRule).toBe(true);
  }

  if (critterCount > 0) {
    const hasCritterRule = stage.rules.some(
      (r) => r.enabled && r.trigger === RULE_TRIGGER.CRITTER,
    );
    expect(hasCritterRule).toBe(true);
  }

  if (gateCount > 0) {
    const hasFlipRule = stage.rules.some(
      (r) => r.enabled && r.action === RULE_ACTION.FLIP_SWITCH,
    );
    expect(hasFlipRule).toBe(true);
  }
}

describe('Pure-Core Surprise Remix Generator (src/core/remix.ts)', () => {
  it('is 100% deterministic across seeds and never mutates the base stage', () => {
    for (let starterIdx = 0; starterIdx < STARTER_STAGES.length; starterIdx += 1) {
      const base = getStarterStage(starterIdx);
      const beforeSnapshot = serializeStage(base);

      for (const seed of [0, 1, 17, 251, 1337, 42424, 65535]) {
        const a = remixStage(base, seed);
        const b = remixStage(base, seed);
        expect(serializeStage(a)).toBe(serializeStage(b));

        const encA = encodeStage(a);
        const encB = encodeStage(b);
        expect(encA.ok && encB.ok).toBe(true);
        if (encA.ok && encB.ok) {
          expect(encA.qrText).toBe(encB.qrText);
        }
      }

      // Base stage must remain completely untouched
      expect(serializeStage(base)).toBe(beforeSnapshot);
    }
  });

  it('normalizes edge-case seeds safely and preserves twoPlayer mode', () => {
    const base1P = getStarterStage(0);
    const base2P = getStarterStage(2);

    for (const edgeSeed of [-999, -1, 0, 65536, 131073, 42.9, Number.NaN, Number.POSITIVE_INFINITY]) {
      const r1 = remixStage(base1P, edgeSeed);
      const r2 = remixStage(base2P, edgeSeed);
      assertStageInvariants(r1);
      assertStageInvariants(r2);
      expect(r1.twoPlayer).toBe(false);
      expect(r2.twoPlayer).toBe(true);
    }
  });

  it('guarantees <= 160 QR chars, V<=7-M, exact codec round-trip, and gameplay invariants across 60 seeds x all 3 starters', () => {
    const seenThemes = new Set<number>();
    const seenTitles = new Set<number>();
    const seenQrPayloads = new Set<string>();
    const seenVersions = new Set<number>();
    let sawSwitchVault = false;
    let sawCritterBounce = false;
    let sawStarHunt = false;
    let sawIceTile = false;
    let maxQrChars = 0;

    for (let starterIdx = 0; starterIdx < STARTER_STAGES.length; starterIdx += 1) {
      const base = getStarterStage(starterIdx);

      for (let i = 0; i < 60; i += 1) {
        const seed = (i * 1091 + starterIdx * 37 + 19) & 0xffff;
        const remixed = remixStage(base, seed);

        assertStageInvariants(remixed);
        expect(remixed.seed).toBe(seed);
        expect(remixed.twoPlayer).toBe(base.twoPlayer);
        seenVersions.add(remixed.version);

        const hasSwitch = remixed.actors.some((a) => a.kind === ACTOR.SWITCH);
        const hasGate = remixed.actors.some((a) => a.kind === ACTOR.GATE);
        const hasCritter = remixed.actors.some((a) => a.kind === ACTOR.CRITTER);
        const hasAllStars = remixed.rules.some((r) => r.trigger === RULE_TRIGGER.ALL_STARS);
        if (hasSwitch && hasGate) sawSwitchVault = true;
        if (hasCritter) sawCritterBounce = true;
        if (hasAllStars && hasGate) sawStarHunt = true;
        if (remixed.tiles.includes(TILE.ICE)) sawIceTile = true;

        const encoded = encodeStage(remixed);
        expect(encoded.ok).toBe(true);
        if (!encoded.ok) continue;

        expect(encoded.qrText.startsWith(QR_PREFIX)).toBe(true);
        expect(encoded.byteLength).toBeLessThanOrEqual(LIMITS.MAX_RAW_BYTES);
        expect(encoded.qrChars).toBeLessThanOrEqual(LIMITS.STARTER_TARGET_CHARS);
        if (encoded.qrChars > maxQrChars) {
          maxQrChars = encoded.qrChars;
        }

        // Exact encode/decode round-trip
        const decoded = decodeStage(encoded.qrText);
        expect(decoded.ok).toBe(true);
        if (!decoded.ok) continue;
        expect(serializeStage(decoded.stage)).toBe(serializeStage(remixed));

        // Spot-check QR matrix version <= 7 on every 6th stage for speed
        if (i % 6 === 0) {
          const matrix = encodeQrMatrix(encoded.qrText);
          expect(matrix.version).toBeLessThanOrEqual(7);
        }

        seenThemes.add(remixed.themeId);
        seenTitles.add(remixed.titleId);
        seenQrPayloads.add(encoded.qrText);
      }
    }

    expect(maxQrChars).toBeLessThanOrEqual(LIMITS.STARTER_TARGET_CHARS);
    expect(seenThemes.size).toBe(THEME_IDS.length);
    expect(seenTitles.size).toBeGreaterThanOrEqual(8);
    expect(seenQrPayloads.size).toBe(180);
    expect(seenVersions.has(SCHEMA_VERSION)).toBe(true);
    expect(seenVersions.has(SCHEMA_VERSION_V2)).toBe(true);
    expect(seenVersions.has(SCHEMA_VERSION_V3)).toBe(true);
    expect(sawSwitchVault).toBe(true);
    expect(sawCritterBounce).toBe(true);
    expect(sawStarHunt).toBe(true);
    expect(sawIceTile).toBe(true);
  });

  it('retains Winter theme frequently when remixing a Winter starter and supports 2P icy glacier bridges', () => {
    const winterBase = getStarterPackStage(12);
    const winterCoop = getStarterPackStage(15);
    let winterThemeHits = 0;
    let iceHits = 0;
    let coopIceBridgeHits = 0;

    for (let i = 0; i < 40; i += 1) {
      const seed = (i * 271 + 41) & 0xffff;
      const r1 = remixStage(winterBase, seed);
      assertStageInvariants(r1);
      if (r1.themeId === THEME.WINTER) winterThemeHits += 1;
      if (r1.tiles.includes(TILE.ICE)) iceHits += 1;

      const r2 = remixStage(winterCoop, seed);
      assertStageInvariants(r2);
      expect(r2.twoPlayer).toBe(true);
      if (r2.tiles.includes(TILE.ICE) && r2.actors.some((a) => a.kind === ACTOR.GATE)) {
        coopIceBridgeHits += 1;
      }
    }

    expect(winterThemeHits).toBeGreaterThanOrEqual(12);
    expect(iceHits).toBeGreaterThan(0);
    expect(coopIceBridgeHits).toBeGreaterThan(0);
  });

  it('strictly separates 1P solo pools from 2P co-op pools (zero Buddy/Both-Frogs clutter in 1P; dedicated co-op layouts in 2P)', () => {
    const base1P = getStarterStage(0);
    const base2P = getStarterStage(2);

    let saw2PPressureRelay = false;
    let saw2PPortalLeap = false;

    for (let i = 0; i < 60; i += 1) {
      const seed = (i * 977 + 13) & 0xffff;

      const r1 = remixStage(base1P, seed);
      assertStageInvariants(r1);
      expect(r1.twoPlayer).toBe(false);
      // 1P remixes must never include 2P-only rules or 2P pressure-hold switches
      expect(r1.rules.some((r) => r.trigger === RULE_TRIGGER.BUDDY)).toBe(false);
      expect(r1.rules.some((r) => r.subject === 1)).toBe(false);
      expect(r1.actors.some((a) => a.kind === ACTOR.SWITCH && (a.param & 1) === 1)).toBe(false);

      const r2 = remixStage(base2P, seed);
      assertStageInvariants(r2);
      expect(r2.twoPlayer).toBe(true);
      // 2P remixes must always include co-op Both-Frogs win rule & Buddy interaction
      expect(
        r2.rules.some(
          (r) =>
            r.enabled &&
            r.subject === 1 &&
            r.trigger === RULE_TRIGGER.CROWN &&
            r.action === RULE_ACTION.CONFETTI_WIN,
        ),
      ).toBe(true);
      expect(r2.rules.some((r) => r.enabled && r.trigger === RULE_TRIGGER.BUDDY)).toBe(true);

      if (r2.actors.some((a) => a.kind === ACTOR.SWITCH && (a.param & 1) === 1)) {
        saw2PPressureRelay = true;
      }
      if (r2.actors.some((a) => a.kind === ACTOR.PORTAL_A)) {
        saw2PPortalLeap = true;
      }
    }

    expect(saw2PPressureRelay).toBe(true);
    expect(saw2PPortalLeap).toBe(true);
  });

  it('passes 180-tick deterministic stepSim smoke test with 0 throws and 0 NaN across remixed stages', () => {
    const sampleSeeds = [0, 7, 23, 55, 108, 251, 509, 1021, 4093, 9999, 32767, 65535];

    for (let starterIdx = 0; starterIdx < STARTER_STAGES.length; starterIdx += 1) {
      const base = getStarterStage(starterIdx);

      for (const seed of sampleSeeds) {
        const stage = remixStage(base, seed);
        let simA = createSim(stage);
        let simB = createSim(stage);

        expect(simA.players.length).toBe(stage.twoPlayer ? 2 : 1);
        for (const p of simA.players) {
          expect(p.grounded).toBe(true);
        }

        for (let tick = 0; tick < 180; tick += 1) {
          const frame: InputFrame = {
            p1:
              (tick % 60 < 40 ? INPUT.RIGHT : INPUT.LEFT) |
              (tick % 24 === 0 || tick % 24 === 1 ? INPUT.JUMP : 0) |
              (tick % 45 === 10 ? INPUT.ACTION : 0),
            p2:
              (tick % 50 < 35 ? INPUT.RIGHT : INPUT.LEFT) |
              (tick % 30 === 5 ? INPUT.JUMP : 0),
          };

          simA = stepSim(simA, stage, frame);
          simB = stepSim(simB, stage, frame);

          expect(Number.isFinite(simA.tick)).toBe(true);
          expect(Number.isFinite(simA.rngState)).toBe(true);
          expect(Number.isFinite(simA.screenShake)).toBe(true);
          expect(simA.entities.length).toBeLessThanOrEqual(LIMITS.MAX_ENTITIES);

          for (const p of simA.players) {
            expect(Number.isFinite(p.x)).toBe(true);
            expect(Number.isFinite(p.y)).toBe(true);
            expect(Number.isFinite(p.vx)).toBe(true);
            expect(Number.isFinite(p.vy)).toBe(true);
            expect(Number.isFinite(p.squashX)).toBe(true);
            expect(Number.isFinite(p.squashY)).toBe(true);
            expect(p.trail.length).toBeLessThanOrEqual(LIMITS.MAX_TRAIL_POINTS);
          }
          for (const m of simA.movers) {
            expect(Number.isFinite(m.x)).toBe(true);
            expect(Number.isFinite(m.y)).toBe(true);
          }
        }

        // Exact bit-identical determinism after 180 ticks
        expect(snapshotSim(simA)).toBe(snapshotSim(simB));
      }
    }
  });
});
