import { describe, expect, it } from 'vitest';
import {
  ACTOR,
  GRID_H,
  GRID_W,
  INPUT,
  LIMITS,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION,
  SCHEMA_VERSION_V2,
  SCHEMA_VERSION_V3,
  THEME,
  TILE,
  TILE_COUNT,
  cloneStage,
  getGateFootprint,
  getGateSpan,
  getSpringLaunchVelocity,
  isGateBridge,
  isGateOpen,
  isGateSolid,
  tileIndex,
  type ActorKind,
  type IconId,
  type InputFrame,
  type RuleAction,
  type RuleSubject,
  type RuleTrigger,
  type SimState,
  type StageData,
  type TitleId,
} from '../src/core/types';
import { nextRng, rngFloat, rngRange } from '../src/core/rng';
import {
  createSim,
  findSafeSpawn,
  getGateFootprint as physicsGetGateFootprint,
  getSpringLaunchVelocity as physicsGetSpringLaunchVelocity,
  isGateBridge as physicsIsGateBridge,
  isGateOpen as physicsIsGateOpen,
  isGateSolid as physicsIsGateSolid,
  stepSim,
} from '../src/core/physics';
import { applyTriggers } from '../src/core/rules_vm';
import { STARTER_PACK, STARTER_STAGES, getStarterStage } from '../src/core/presets';

function snapshotState(state: SimState): string {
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

function assertStateFiniteAndBounded(state: SimState): void {
  expect(Number.isFinite(state.tick)).toBe(true);
  expect(Number.isFinite(state.rngState)).toBe(true);
  expect(Number.isFinite(state.screenShake)).toBe(true);
  expect(Number.isFinite(state.switchCooldownTicks)).toBe(true);
  expect(state.switchTouchMask.length).toBe(LIMITS.MAX_ENTITIES);
  expect(state.entities.length).toBeLessThanOrEqual(LIMITS.MAX_ENTITIES);

  for (const p of state.players) {
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.vx)).toBe(true);
    expect(Number.isFinite(p.vy)).toBe(true);
    expect(Number.isFinite(p.squashX)).toBe(true);
    expect(Number.isFinite(p.squashY)).toBe(true);
    expect(p.trail.length).toBeLessThanOrEqual(LIMITS.MAX_TRAIL_POINTS);
    for (const pt of p.trail) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
  }
  for (const e of state.entities) {
    expect(Number.isFinite(e.x)).toBe(true);
    expect(Number.isFinite(e.y)).toBe(true);
    expect(Number.isFinite(e.vx)).toBe(true);
    expect(Number.isFinite(e.vy)).toBe(true);
  }
  for (const m of state.movers) {
    expect(Number.isFinite(m.x)).toBe(true);
    expect(Number.isFinite(m.y)).toBe(true);
    expect(Number.isFinite(m.phase)).toBe(true);
  }
}

function makeFlatStage(overrides?: Partial<StageData>): StageData {
  const tiles = new Uint8Array(TILE_COUNT);
  for (let gx = 0; gx < GRID_W; gx += 1) {
    tiles[tileIndex(gx, 8)] = TILE.GRASS;
    tiles[tileIndex(gx, 9)] = TILE.DIRT;
  }
  return {
    version: SCHEMA_VERSION,
    themeId: THEME.MEADOW,
    iconId: 0,
    titleId: 0,
    twoPlayer: false,
    seed: 42,
    tiles,
    actors: [{ kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 }],
    rules: [],
    ...overrides,
  };
}

describe('core/rng deterministic PRNG', () => {
  it('handles seed=0 safely and produces repeatable uniform floats in [0, 1)', () => {
    const s1 = nextRng(0);
    expect(s1).not.toBe(0);
    expect(nextRng(0)).toBe(s1);

    let state = 0;
    let sum = 0;
    const n = 2000;
    for (let i = 0; i < n; i += 1) {
      const res = rngFloat(state);
      expect(res.value).toBeGreaterThanOrEqual(0);
      expect(res.value).toBeLessThan(1);
      sum += res.value;
      state = res.next;
    }
    const mean = sum / n;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);

    const ranged = rngRange(12345, -5, 10);
    expect(ranged.value).toBeGreaterThanOrEqual(-5);
    expect(ranged.value).toBeLessThan(10);
    expect(rngRange(12345, -5, 10)).toEqual(ranged);
  });
});

describe('core/presets starter micro-games', () => {
  it('all 3 starters construct cleanly within LIMITS and clone safely', () => {
    expect(STARTER_STAGES.length).toBe(3);

    for (let i = 0; i < STARTER_STAGES.length; i += 1) {
      const stage = getStarterStage(i);
      expect(stage.version).toBe(SCHEMA_VERSION);
      expect(stage.tiles.length).toBe(TILE_COUNT);
      expect(stage.actors.length).toBeLessThanOrEqual(LIMITS.MAX_ACTORS);
      expect(stage.rules.length).toBeLessThanOrEqual(LIMITS.MAX_RULES);

      const sim = createSim(stage);
      expect(sim.players.length).toBe(stage.twoPlayer ? 2 : 1);
      assertStateFiniteAndBounded(sim);

      // Mutation isolation check
      stage.tiles[0] = TILE.SPIKE;
      expect(STARTER_STAGES[i]?.tiles[0]).toBe(TILE.EMPTY);
    }

    // Safe wrapping on out-of-range indices
    expect(getStarterStage(-1).titleId).toBe(STARTER_STAGES[2]?.titleId);
    expect(getStarterStage(99).titleId).toBe(STARTER_STAGES[0]?.titleId);
  });

  it('Starter 1 ("Spring Crown"): holding INPUT.RIGHT launches off Spring (2,7) into Crown win', () => {
    const stage = getStarterStage(0);
    const sim = createSim(stage);

    let sawBoing = false;
    let sawWinEvent = false;
    let sawTrail = false;
    let winTick = -1;

    for (let t = 0; t < 180; t += 1) {
      stepSim(sim, stage, { p1: INPUT.RIGHT, p2: 0 });
      assertStateFiniteAndBounded(sim);

      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
        if (ev.type === 'win') sawWinEvent = true;
      }
      if ((sim.players[0]?.trail.length ?? 0) > 0) {
        sawTrail = true;
      }
      if (sim.status === 'won' && winTick < 0) {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawBoing).toBe(true);
    expect(sawTrail).toBe(true);
    expect(sawWinEvent).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(20);
    expect(winTick).toBeLessThan(150); // Wins crisply within ~2.5s!
  });

  it('Starter 2 ("Chili Dash"): chili boost + crate crumble + spring vault reaches Crown', () => {
    const stage = getStarterStage(1);
    const sim = createSim(stage);

    let sawSpeed = false;
    let sawCrumble = false;
    let sawBoing = false;

    for (let t = 0; t < 240; t += 1) {
      const p1 = sim.players[0];
      // Steer naturally toward Crown (14, 5) once over the finish ledge
      const move = p1 && p1.x > 14.3 ? INPUT.LEFT : INPUT.RIGHT;
      stepSim(sim, stage, { p1: move, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'speed') sawSpeed = true;
        if (ev.type === 'sfx' && ev.sound === 'crumble') sawCrumble = true;
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
      }
      if (sim.status === 'won') break;
    }

    expect(sawSpeed).toBe(true);
    expect(sawCrumble).toBe(true);
    expect(sawBoing).toBe(true);
    expect(sim.status).toBe('won');
  });

  it('Starter 3 ("Portal Buddies"): flat side-bump does not misfire BUDDY, downward head-landing boings, and portal respects cooldown', () => {
    const stage = getStarterStage(2);
    const sim = createSim(stage);
    expect(sim.players.length).toBe(2);

    // 1. P1 walks horizontally past P2 on flat ground (y=7) -> MUST NOT trigger BUDDY -> BOING (ruleIndex === 1)
    let sawFlatSideBumpBoing = false;
    let overlappedHorizontally = false;
    for (let t = 0; t < 20; t += 1) {
      stepSim(sim, stage, { p1: INPUT.RIGHT, p2: 0 });
      const p0 = sim.players[0]!;
      const p1 = sim.players[1]!;
      if (Math.abs(p0.x - p1.x) < 0.6) {
        overlappedHorizontally = true;
      }
      if (sim.events.some((e) => e.type === 'ruleFired' && e.ruleIndex === 1)) {
        sawFlatSideBumpBoing = true;
      }
    }
    expect(overlappedHorizontally).toBe(true);
    expect(sawFlatSideBumpBoing).toBe(false);

    // 2. P1 falls downward onto P2's head -> DOES trigger BUDDY -> BOING (ruleIndex === 1)
    const simHead = createSim(stage);
    const h0 = simHead.players[0]!;
    h0.x = 2;
    h0.y = 5.6;
    h0.vy = 2.0;
    h0.grounded = false;

    let sawHeadLandingBoing = false;
    for (let t = 0; t < 25; t += 1) {
      stepSim(simHead, stage, { p1: 0, p2: 0 });
      if (simHead.events.some((e) => e.type === 'ruleFired' && e.ruleIndex === 1)) {
        sawHeadLandingBoing = true;
        expect(simHead.players[0]!.vy).toBeLessThan(-10);
        expect(simHead.players[1]!.squashX).toBeGreaterThan(1.2);
        expect(simHead.players[1]!.squashY).toBeLessThan(0.8);
        break;
      }
    }
    expect(sawHeadLandingBoing).toBe(true);

    // 3. Place P1 directly at Portal A (5,7) -> teleports to Portal B (2,3) with 24-tick cooldown
    const simPortal = createSim(stage);
    const p1 = simPortal.players[0];
    expect(p1).toBeDefined();
    if (p1) {
      p1.x = 5;
      p1.y = 7;
    }
    stepSim(simPortal, stage, { p1: 0, p2: 0 });
    expect(simPortal.players[0]?.x).toBe(2);
    expect(simPortal.players[0]?.y).toBe(3);
    expect(simPortal.players[0]?.portalCdTicks).toBe(LIMITS.PORTAL_COOLDOWN_TICKS);
  });
});

describe('core/physics determinism & mechanics', () => {
  it('produces bit-identical SimState snapshots over 600 ticks across independent runs', () => {
    const stageA = getStarterStage(2); // Rich 2P stage with portals, springs, chili, stars
    const stageB = cloneStage(stageA);

    const simA = createSim(stageA);
    const simB = createSim(stageB);

    const inputs: InputFrame[] = [];
    let rng = 987654321;
    for (let t = 0; t < 600; t += 1) {
      rng = nextRng(rng);
      const p1 = (rng >>> 0) & 0x0f;
      rng = nextRng(rng);
      const p2 = (rng >>> 0) & 0x0f;
      inputs.push({ p1, p2 });
    }

    for (let t = 0; t < 600; t += 1) {
      const frame = inputs[t] ?? { p1: 0, p2: 0 };
      stepSim(simA, stageA, frame);
      stepSim(simB, stageB, frame);
      if (t % 60 === 59) {
        expect(snapshotState(simA)).toBe(snapshotState(simB));
      }
    }

    expect(snapshotState(simA)).toBe(snapshotState(simB));
  });

  it('findSafeSpawn avoids solid tiles and falls back to (1, 6) on an all-solid stage', () => {
    const allSolid = makeFlatStage();
    allSolid.tiles.fill(TILE.GRASS);
    expect(findSafeSpawn(allSolid, 8, 5)).toEqual({ x: 1, y: 6 });

    const buried = makeFlatStage();
    buried.tiles[tileIndex(5, 7)] = TILE.DIRT;
    const safe = findSafeSpawn(buried, 5, 7);
    expect(buried.tiles[tileIndex(safe.x, safe.y)]).toBe(TILE.EMPTY);
  });

  it('respawns cleanly within <= 24 ticks on OOB fall without softlock', () => {
    const emptyTiles = new Uint8Array(TILE_COUNT);
    emptyTiles[tileIndex(1, 8)] = TILE.GRASS;
    const stage = makeFlatStage({ tiles: emptyTiles });
    const sim = createSim(stage);

    let sawRespawn = false;
    for (let t = 0; t < 180; t += 1) {
      stepSim(sim, stage, { p1: INPUT.RIGHT, p2: 0 });
      if (sim.events.some((e) => e.type === 'respawn')) {
        sawRespawn = true;
        expect(sim.players[0]?.respawnTicks).toBeGreaterThan(0);
        expect(sim.players[0]?.respawnTicks).toBeLessThanOrEqual(24);
        break;
      }
    }
    expect(sawRespawn).toBe(true);
    expect(sim.players[0]?.x).toBe(sim.players[0]?.spawnX);
    expect(sim.players[0]?.y).toBe(sim.players[0]?.spawnY);
  });

  it('carries player smoothly on moving platforms and supports one-way bridges', () => {
    const tiles = new Uint8Array(TILE_COUNT);
    tiles[tileIndex(5, 7)] = TILE.MOVER_H;
    tiles[tileIndex(2, 6)] = TILE.BRIDGE;
    tiles[tileIndex(2, 8)] = TILE.GRASS;

    const stage = makeFlatStage({
      tiles,
      actors: [{ kind: ACTOR.FROG1, gx: 5, gy: 6, param: 0 }],
    });
    const sim = createSim(stage);
    const startX = sim.players[0]?.x ?? 0;

    for (let t = 0; t < 30; t += 1) {
      stepSim(sim, stage, { p1: 0, p2: 0 });
    }
    expect(sim.players[0]?.grounded).toBe(true);
    expect(Math.abs((sim.players[0]?.x ?? 0) - startX)).toBeGreaterThan(0.5);

    // Verify jumping UP through a one-way bridge succeeds and lands on top
    const bridgeStage = makeFlatStage({
      tiles,
      actors: [{ kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 }],
    });
    const bSim = createSim(bridgeStage);
    for (let t = 0; t < 55; t += 1) {
      stepSim(bSim, bridgeStage, { p1: t < 30 ? INPUT.JUMP : 0, p2: 0 });
    }
    expect(bSim.players[0]?.y).toBeCloseTo(5, 1);
    expect(bSim.players[0]?.grounded).toBe(true);
  });
});

describe('core/rules_vm bounds, cooldowns & all actions', () => {
  it('enforces MAX_RULE_FIRES_PER_TICK and prevents portal ping-pong loops', () => {
    const stage = makeFlatStage({
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_A, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_B, gx: 6, gy: 7, param: 0 },
      ],
      rules: Array.from({ length: LIMITS.MAX_RULES }, () => ({
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.PORTAL,
        action: RULE_ACTION.TELEPORT,
        enabled: true,
      })),
    });

    const sim = createSim(stage);
    let teleportCount = 0;
    for (let t = 0; t < 60; t += 1) {
      stepSim(sim, stage, { p1: 0, p2: 0 });
      const fired = sim.events.filter((e) => e.type === 'ruleFired');
      expect(fired.length).toBeLessThanOrEqual(LIMITS.MAX_RULE_FIRES_PER_TICK);
      teleportCount += sim.events.filter((e) => e.type === 'sfx' && e.sound === 'teleport').length;
    }

    // Standing still in the destination portal MUST NOT ping-pong back and forth!
    expect(teleportCount).toBe(1);
    expect(sim.players[0]?.x).toBe(6);
    expect(sim.players[0]?.portalLockId).toBeGreaterThan(0);
  });

  it('keeps frog calm when standing still in exit portal and allows re-entry after stepping out or jumping out', () => {
    const stage = makeFlatStage({
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 10, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_A, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_B, gx: 6, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.PORTAL,
          action: RULE_ACTION.TELEPORT,
          enabled: true,
        },
      ],
    });

    const sim = createSim(stage);
    let teleports = 0;

    // 1. P1 enters Portal A (2,7) -> teleports to Portal B (6,7), then stands still for 180 ticks (3 full seconds)
    for (let t = 0; t < 180; t += 1) {
      stepSim(sim, stage, { p1: 0, p2: 0 });
      teleports += sim.events.filter((e) => e.type === 'sfx' && e.sound === 'teleport').length;
    }
    expect(teleports).toBe(1);
    expect(sim.players[0]!.x).toBeCloseTo(6, 2);
    expect(sim.players[0]!.grounded).toBe(true);
    expect(sim.players[0]!.portalCdTicks).toBe(0);
    expect(sim.players[0]!.portalLockId).toBeGreaterThan(0);

    // 2. P1 walks out to the right of Portal B -> portalLockId clears
    for (let t = 0; t < 20; t += 1) {
      stepSim(sim, stage, { p1: INPUT.RIGHT, p2: 0 });
    }
    expect(sim.players[0]!.x).toBeGreaterThan(7.0);
    expect(sim.players[0]!.portalLockId).toBe(0);

    // 3. P1 walks back left into Portal B -> teleports back to Portal A (2,7)!
    let sawReturnTeleport = false;
    for (let t = 0; t < 40; t += 1) {
      stepSim(sim, stage, { p1: INPUT.LEFT, p2: 0 });
      if (sim.events.some((e) => e.type === 'sfx' && e.sound === 'teleport')) {
        sawReturnTeleport = true;
        break;
      }
    }
    expect(sawReturnTeleport).toBe(true);
    expect(sim.players[0]!.x).toBeCloseTo(2, 1);

    // 4. Stand still after returning to Portal A (kill horizontal drift first) -> stays at Portal A forever
    sim.players[0]!.vx = 0;
    let extraTeleports = 0;
    for (let t = 0; t < 120; t += 1) {
      stepSim(sim, stage, { p1: 0, p2: 0 });
      extraTeleports += sim.events.filter((e) => e.type === 'sfx' && e.sound === 'teleport').length;
    }
    expect(extraTeleports).toBe(0);
    expect(sim.players[0]!.x).toBeCloseTo(2, 2);

    // 5. Jump straight up out of Portal A and land back in -> unlocks mid-air and teleports back to Portal B!
    let sawJumpReentry = false;
    for (let t = 0; t < 90; t += 1) {
      stepSim(sim, stage, { p1: t < 18 ? INPUT.JUMP : 0, p2: 0 });
      if (sim.events.some((e) => e.type === 'sfx' && e.sound === 'teleport')) {
        sawJumpReentry = true;
        break;
      }
    }
    expect(sawJumpReentry).toBe(true);
    expect(sim.players[0]!.x).toBeCloseTo(6, 1);

    // 6. 2P independence: P1 locked at Portal B (6,7) does NOT block P2 from walking left into Portal B -> Portal A
    let p2Teleported = false;
    for (let t = 0; t < 60; t += 1) {
      stepSim(sim, stage, { p1: 0, p2: INPUT.LEFT });
      if (sim.events.some((e) => e.type === 'ruleFired' && e.playerId === 1)) {
        p2Teleported = true;
        break;
      }
    }
    expect(p2Teleported).toBe(true);
    expect(sim.players[1]!.x).toBeCloseTo(2, 1);
    expect(sim.players[0]!.x).toBeCloseTo(6, 1);
  });

  it('BOTH_FROGS requires both players within 72 ticks in 2P and falls back cleanly in 1P', () => {
    const baseStage = makeFlatStage({
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 5, gy: 7, param: 0 },
        { kind: ACTOR.CROWN, gx: 2, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.BOTH_FROGS,
          trigger: RULE_TRIGGER.CROWN,
          action: RULE_ACTION.CONFETTI_WIN,
          enabled: true,
        },
      ],
    });

    // 2P: P1 touches Crown alone -> must NOT win yet
    const sim2p = createSim(baseStage);
    for (let t = 0; t < 20; t += 1) {
      stepSim(sim2p, baseStage, { p1: INPUT.RIGHT, p2: 0 });
    }
    expect(sim2p.status).toBe('playing');

    // Now P2 walks left onto Crown within 72 ticks -> WINS!
    for (let t = 0; t < 50; t += 1) {
      stepSim(sim2p, baseStage, { p1: 0, p2: INPUT.LEFT });
      if (sim2p.status === 'won') break;
    }
    expect(sim2p.status).toBe('won');

    // 1P: Same BOTH_FROGS rule fires immediately for solo frog (never softlocks!)
    const stage1p = cloneStage(baseStage);
    stage1p.twoPlayer = false;
    const sim1p = createSim(stage1p);
    for (let t = 0; t < 30; t += 1) {
      stepSim(sim1p, stage1p, { p1: INPUT.RIGHT, p2: 0 });
      if (sim1p.status === 'won') break;
    }
    expect(sim1p.status).toBe('won');
  });

  it('handles unpaired portal blink-hop, crumble cycle, spark collect, and shakePop safely', () => {
    // Unpaired portal blink-hop
    const blinkStage = makeFlatStage({
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_A, gx: 2, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.PORTAL,
          action: RULE_ACTION.TELEPORT,
          enabled: true,
        },
      ],
    });
    const bSim = createSim(blinkStage);
    stepSim(bSim, blinkStage, { p1: 0, p2: 0 });
    expect(bSim.players[0]?.x).toBe(5); // +3 tiles right!
    expect(bSim.players[0]?.portalCdTicks).toBe(LIMITS.PORTAL_COOLDOWN_TICKS);

    // Crumble drop -> wobbles 21 ticks -> gone 150 ticks -> pops back solid!
    const tiles = new Uint8Array(TILE_COUNT);
    tiles[tileIndex(2, 8)] = TILE.CRATE;
    const cStage = makeFlatStage({
      tiles,
      actors: [{ kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 }],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.CRATE,
          action: RULE_ACTION.CRUMBLE_DROP,
          enabled: true,
        },
      ],
    });
    const cSim = createSim(cStage);
    stepSim(cSim, cStage, { p1: 0, p2: 0 });
    expect(cSim.crumbles[0]?.state).toBe(1);
    for (let t = 0; t < 25; t += 1) stepSim(cSim, cStage, { p1: 0, p2: 0 });
    expect(cSim.crumbles[0]?.state).toBe(2);
    for (let t = 0; t < 155; t += 1) stepSim(cSim, cStage, { p1: 0, p2: 0 });
    expect(cSim.crumbles[0]?.state).toBe(0);

    // Direct applyTriggers cap check when flooded with 30 hits in one tick
    const capStage = makeFlatStage({
      rules: Array.from({ length: LIMITS.MAX_RULES }, () => ({
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.STAR,
        action: RULE_ACTION.SPARK_POP,
        enabled: true,
      })),
    });
    const capSim = createSim(capStage);
    const floodHits = Array.from({ length: 30 }, () => ({
      playerId: 0 as const,
      trigger: RULE_TRIGGER.STAR,
      gx: 3,
      gy: 7,
    }));
    applyTriggers(capSim, capStage, floodHits);
    const firedCount = capSim.events.filter((e) => e.type === 'ruleFired').length;
    expect(firedCount).toBeLessThanOrEqual(LIMITS.MAX_RULE_FIRES_PER_TICK);

    // SPARK_POP collects Star and increments coinsCollected
    const starStage = makeFlatStage({
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.STAR, gx: 2, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.STAR,
          action: RULE_ACTION.SPARK_POP,
          enabled: true,
        },
      ],
    });
    const starSim = createSim(starStage);
    expect(starSim.coinsTotal).toBe(1);
    stepSim(starSim, starStage, { p1: 0, p2: 0 });
    expect(starSim.coinsCollected).toBe(1);
    expect(starSim.entities[0]?.active).toBe(false);
    expect(starSim.activeRuleGlow[0]).toBe(24);

    // SHAKE_POP sets screenShake=12 and triggers harmless bubble respawn
    const spikeTiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      spikeTiles[tileIndex(gx, 8)] = TILE.GRASS;
    }
    spikeTiles[tileIndex(3, 7)] = TILE.SPIKE;
    const spikeStage = makeFlatStage({
      tiles: spikeTiles,
      actors: [{ kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 }],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SPIKE,
          action: RULE_ACTION.SHAKE_POP,
          enabled: true,
        },
      ],
    });
    const spikeSim = createSim(spikeStage);
    let sawShakeRespawn = false;
    for (let t = 0; t < 40; t += 1) {
      stepSim(spikeSim, spikeStage, { p1: INPUT.RIGHT, p2: 0 });
      if (spikeSim.events.some((e) => e.type === 'sfx' && e.sound === 'shakePop')) {
        sawShakeRespawn = true;
        expect(spikeSim.screenShake).toBe(12);
        expect(spikeSim.players[0]?.respawnTicks).toBe(20);
        expect(spikeSim.players[0]?.x).toBe(spikeSim.players[0]?.spawnX);
        break;
      }
    }
    expect(sawShakeRespawn).toBe(true);

    // Chili deactivates on SPEED_BURST and respawns playfully after 180 ticks
    const chiliStage = makeFlatStage({
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.CHILI, gx: 2, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.CHILI,
          action: RULE_ACTION.SPEED_BURST,
          enabled: true,
        },
      ],
    });
    const chiliSim = createSim(chiliStage);
    stepSim(chiliSim, chiliStage, { p1: 0, p2: 0 });
    expect(chiliSim.players[0]?.speedTicks).toBe(150);
    expect(chiliSim.entities[0]?.active).toBe(false);
    for (let t = 0; t < 180; t += 1) {
      stepSim(chiliSim, chiliStage, { p1: 0, p2: 0 });
    }
    expect(chiliSim.entities[0]?.active).toBe(true);

    // 1P INPUT.ACTION mid-air triggers RULE_TRIGGER.BUDDY
    const actionStage = makeFlatStage({
      actors: [{ kind: ACTOR.FROG1, gx: 2, gy: 5, param: 0 }],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.BUDDY,
          action: RULE_ACTION.BOING,
          enabled: true,
        },
      ],
    });
    const actionSim = createSim(actionStage);
    stepSim(actionSim, actionStage, { p1: INPUT.ACTION, p2: 0 });
    expect(actionSim.events.some((e) => e.type === 'sfx' && e.sound === 'boing')).toBe(true);
  });

  it('CROWN.param === 1 Star-Lock stays locked until all stars are collected and unlocks immediately when coinsTotal === 0', () => {
    // Case 1: 2 stars + locked Crown (param: 1)
    const lockedStage = makeFlatStage({
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.CROWN, gx: 2, gy: 7, param: 1 },
        { kind: ACTOR.STAR, gx: 6, gy: 7, param: 0 },
        { kind: ACTOR.STAR, gx: 9, gy: 7, param: 0 },
      ],
      rules: [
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
    });

    const sim = createSim(lockedStage);
    expect(sim.coinsTotal).toBe(2);
    const crownEnt = sim.entities.find((e) => e.kind === ACTOR.CROWN)!;
    expect(crownEnt.param).toBe(1);

    // Touching locked Crown emits scanErr + ring once and sets animTicks = 18 without winning
    stepSim(sim, lockedStage, { p1: 0, p2: 0 });
    expect(sim.status).toBe('playing');
    expect(crownEnt.animTicks).toBe(18);
    expect(sim.events).toContainEqual({ type: 'sfx', sound: 'scanErr' });
    expect(sim.events).toContainEqual({
      type: 'fx',
      kind: 'ring',
      x: crownEnt.x + 0.5,
      y: crownEnt.y + 0.5,
      color: 0,
    });
    expect(sim.events.some((e) => e.type === 'ruleFired')).toBe(false);

    // Next tick while animTicks > 0 must stay silent (no audio spam) and still not win
    stepSim(sim, lockedStage, { p1: 0, p2: 0 });
    expect(sim.status).toBe('playing');
    expect(sim.events.some((e) => e.type === 'sfx' && e.sound === 'scanErr')).toBe(false);

    // Defense-in-depth: direct applyTriggers on locked Crown must also refuse CONFETTI_WIN
    applyTriggers(sim, lockedStage, [
      { playerId: 0, trigger: RULE_TRIGGER.CROWN, gx: crownEnt.gx, gy: crownEnt.gy, entityId: crownEnt.id },
    ]);
    expect(sim.status).toBe('playing');

    // Collect Star 1 (coinsCollected = 1 < 2) -> Crown STILL locked
    sim.players[0]!.x = 6;
    sim.players[0]!.y = 7;
    stepSim(sim, lockedStage, { p1: 0, p2: 0 });
    expect(sim.coinsCollected).toBe(1);

    sim.players[0]!.x = 2;
    sim.players[0]!.y = 7;
    stepSim(sim, lockedStage, { p1: 0, p2: 0 });
    expect(sim.status).toBe('playing');

    // Wait out STAR rule cooldown, then collect Star 2 (coinsCollected = 2 === coinsTotal)
    for (let t = 0; t < LIMITS.RULE_COOLDOWN_TICKS; t += 1) {
      stepSim(sim, lockedStage, { p1: 0, p2: 0 });
    }
    sim.players[0]!.x = 9;
    sim.players[0]!.y = 7;
    stepSim(sim, lockedStage, { p1: 0, p2: 0 });
    expect(sim.coinsCollected).toBe(2);

    // Now Crown unlocks and wins!
    sim.players[0]!.x = 2;
    sim.players[0]!.y = 7;
    stepSim(sim, lockedStage, { p1: 0, p2: 0 });
    expect(sim.status).toBe('won');
    expect(sim.events.some((e) => e.type === 'win')).toBe(true);

    // Case 2: 2P BOTH_FROGS + locked Crown must NOT record premature bothReachTimers check-in
    const coopLockedStage = makeFlatStage({
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 6, gy: 7, param: 0 },
        { kind: ACTOR.CROWN, gx: 2, gy: 7, param: 1 },
        { kind: ACTOR.STAR, gx: 9, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.BOTH_FROGS,
          trigger: RULE_TRIGGER.CROWN,
          action: RULE_ACTION.CONFETTI_WIN,
          enabled: true,
        },
      ],
    });
    const coopLockedSim = createSim(coopLockedStage);
    stepSim(coopLockedSim, coopLockedStage, { p1: 0, p2: 0 });
    expect(coopLockedSim.status).toBe('playing');
    expect(coopLockedSim.bothReachTimers[0]).toBe(-1);

    // Case 3: 0 stars + CROWN.param === 1 -> unlocks immediately (zero softlock!)
    const zeroStarStage = makeFlatStage({
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.CROWN, gx: 2, gy: 7, param: 1 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.CROWN,
          action: RULE_ACTION.CONFETTI_WIN,
          enabled: true,
        },
      ],
    });
    const zeroSim = createSim(zeroStarStage);
    expect(zeroSim.coinsTotal).toBe(0);
    stepSim(zeroSim, zeroStarStage, { p1: 0, p2: 0 });
    expect(zeroSim.status).toBe('won');
  });

  it('2P Buddy Warp on INPUT.ACTION respects grounded partner, distSq > 4, 60-tick cooldown, coinsCollected, and determinism', () => {
    const stage = makeFlatStage({
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 8, gy: 7, param: 0 },
        { kind: ACTOR.STAR, gx: 1, gy: 7, param: 0 },
      ],
      rules: [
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
    });

    const sim = createSim(stage);
    // Collect star first so coinsCollected === 1
    stepSim(sim, stage, { p1: 0, p2: 0 });
    expect(sim.coinsCollected).toBe(1);

    // Partner airborne -> MUST NOT warp
    sim.players[1]!.grounded = false;
    sim.players[1]!.y = 5;
    stepSim(sim, stage, { p1: INPUT.ACTION, p2: 0 });
    expect(sim.players[0]!.x).toBeCloseTo(1, 2);
    expect(sim.players[0]!.portalCdTicks).toBe(0);

    // Partner grounded but respawning -> MUST NOT warp
    sim.players[1]!.grounded = true;
    sim.players[1]!.y = 7;
    sim.players[1]!.respawnTicks = 5;
    stepSim(sim, stage, { p1: INPUT.ACTION, p2: 0 });
    expect(sim.players[0]!.x).toBeCloseTo(1, 2);
    expect(sim.players[0]!.portalCdTicks).toBe(0);

    // Partner grounded & awake, but within distSq <= 4 (dx = 2, dy = 0 -> distSq = 4) -> MUST NOT warp
    sim.players[1]!.respawnTicks = 0;
    sim.players[1]!.x = 3;
    sim.players[1]!.y = 7;
    sim.players[0]!.x = 1;
    sim.players[0]!.y = 7;
    stepSim(sim, stage, { p1: INPUT.ACTION, p2: 0 });
    expect(sim.players[0]!.x).toBeCloseTo(1, 2);
    expect(sim.players[0]!.portalCdTicks).toBe(0);

    // Partner grounded & awake with distSq > 4 (dx = 7, dy = 0 -> distSq = 49) -> WARPS!
    sim.players[1]!.x = 8;
    sim.players[1]!.y = 7;
    sim.players[0]!.x = 1;
    sim.players[0]!.y = 7;
    sim.players[0]!.trail = [{ x: 1.5, y: 7.5, age: 1 }];
    stepSim(sim, stage, { p1: INPUT.ACTION, p2: 0 });

    const p0 = sim.players[0]!;
    expect(p0.x).toBe(8);
    expect(p0.y).toBe(7);
    expect(p0.vx).toBe(0);
    expect(p0.vy).toBe(0);
    expect(p0.grounded).toBe(false);
    expect(p0.portalCdTicks).toBe(60);
    expect(p0.squashX).toBe(0.78);
    expect(p0.squashY).toBe(1.24);
    expect(p0.trail).toEqual([]);
    expect(sim.coinsCollected).toBe(1); // Coins preserved!
    expect(sim.events).toContainEqual({ type: 'sfx', sound: 'shakePop' });
    expect(sim.events).toContainEqual({ type: 'fx', kind: 'bubble', x: 1.5, y: 7.5 });
    expect(sim.events).toContainEqual({ type: 'fx', kind: 'bubble', x: 8.5, y: 7.5 });
    expect(sim.events.some((e) => e.type === 'ruleFired')).toBe(false);

    // Cooldown: holding ACTION for 59 ticks with P2 far away MUST NOT re-warp
    sim.players[1]!.x = 14;
    sim.players[1]!.y = 7;
    sim.players[1]!.grounded = true;
    for (let t = 0; t < 59; t += 1) {
      stepSim(sim, stage, { p1: INPUT.ACTION, p2: 0 });
      expect(sim.players[0]!.x).toBe(8);
    }
    expect(sim.players[0]!.portalCdTicks).toBe(1);

    // Tick 60: portalCdTicks hits 0 -> P1 warps to P2 at x=14!
    stepSim(sim, stage, { p1: INPUT.ACTION, p2: 0 });
    expect(sim.players[0]!.x).toBe(14);
    expect(sim.players[0]!.portalCdTicks).toBe(60);

    // P2 warping to P1 emits pitch: 1.18 and simultaneous both-press meets instead of swapping
    const sim2 = createSim(stage);
    stepSim(sim2, stage, { p1: 0, p2: INPUT.ACTION });
    expect(sim2.players[1]!.x).toBe(1);
    expect(sim2.players[1]!.portalCdTicks).toBe(60);
    expect(sim2.events).toContainEqual({ type: 'sfx', sound: 'shakePop', pitch: 1.18 });

    const simBoth = createSim(stage);
    stepSim(simBoth, stage, { p1: INPUT.ACTION, p2: INPUT.ACTION });
    expect(simBoth.players[0]!.x).toBe(8);
    expect(simBoth.players[1]!.x).toBe(8); // P2 stayed at 8 instead of swapping back to 1!

    // Determinism across two independent runs using Buddy Warp
    const detA = createSim(stage);
    const detB = createSim(cloneStage(stage));
    const script: InputFrame[] = [
      { p1: INPUT.ACTION, p2: 0 },
      { p1: INPUT.RIGHT, p2: INPUT.LEFT },
      { p1: INPUT.RIGHT | INPUT.JUMP, p2: INPUT.ACTION },
      { p1: INPUT.ACTION, p2: INPUT.RIGHT },
    ];
    for (let t = 0; t < 120; t += 1) {
      const f = script[t % script.length]!;
      stepSim(detA, stage, f);
      stepSim(detB, stage, f);
    }
    expect(snapshotState(detA)).toBe(snapshotState(detB));
  });
});

describe('Wave 4B v2 mechanics: SWITCH, GATE, ALL_STARS, CRITTER, Angled SPRING & Star Retention', () => {
  it('produces 600-tick bit-identical SimState snapshots across v2 stages (Switch, Gate, Critter, All-Stars, Angled Spring)', () => {
    for (const idx of [8, 9, 10, 11]) {
      const stageA = cloneStage(STARTER_PACK[idx]!);
      const stageB = cloneStage(STARTER_PACK[idx]!);
      const simA = createSim(stageA);
      const simB = createSim(stageB);

      let rng = 0x9e3779b9 ^ (idx * 7919);
      for (let t = 0; t < 600; t += 1) {
        rng = nextRng(rng);
        const p1 = (rng >>> 0) & 0x0f;
        rng = nextRng(rng);
        const p2 = (rng >>> 0) & 0x0f;
        stepSim(simA, stageA, { p1, p2 });
        stepSim(simB, stageB, { p1, p2 });
        if (t % 120 === 119) {
          expect(snapshotState(simA)).toBe(snapshotState(simB));
        }
      }
      expect(snapshotState(simA)).toBe(snapshotState(simB));
    }
  });

  it('Toggle Switch: rising-edge anti-jitter debounce, 2P same-tick non-cancellation, and duplicate-rule non-cancellation', () => {
    const stage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 4, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 4, gy: 7, param: 0 },
        { kind: ACTOR.SWITCH, gx: 4, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SWITCH,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SWITCH,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
      ],
    });

    const sim = createSim(stage);
    expect(sim.switchOn).toBe(false);

    // Tick 1: both P1 and P2 touch switch simultaneously + 2 duplicate rules -> flips ONCE to true (no cancel-out!)
    stepSim(sim, stage, { p1: 0, p2: 0 });
    expect(sim.switchOn).toBe(true);
    expect(sim.switchCooldownTicks).toBe(8);
    expect(sim.events.filter((e) => e.type === 'sfx' && e.sound === 'switchClick')).toEqual([
      { type: 'sfx', sound: 'switchClick', pitch: 1.12 },
    ]);

    // Standing on switch for 30 ticks MUST NOT re-flip
    for (let t = 0; t < 30; t += 1) {
      stepSim(sim, stage, { p1: 0, p2: 0 });
      expect(sim.switchOn).toBe(true);
    }

    // Step off for 1 tick and immediately jump back on while entity debounce (12 ticks) is still active -> wait first test quick re-entry
    const singleStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [
        { kind: ACTOR.FROG1, gx: 4, gy: 7, param: 0 },
        { kind: ACTOR.SWITCH, gx: 4, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SWITCH,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
      ],
    });
    const sSim = createSim(singleStage);
    stepSim(sSim, singleStage, { p1: 0, p2: 0 });
    expect(sSim.switchOn).toBe(true);
    // Step off on tick 2 (entity cooldownTicks now 11)
    sSim.players[0]!.x = 8;
    stepSim(sSim, singleStage, { p1: 0, p2: 0 });
    // Step right back on at tick 3 (debounce still > 0 -> must NOT jitter-flip!)
    sSim.players[0]!.x = 4;
    stepSim(sSim, singleStage, { p1: 0, p2: 0 });
    expect(sSim.switchOn).toBe(true);

    // Wait out debounce while off, then step back on -> flips cleanly OFF with pitch 0.88!
    sSim.players[0]!.x = 8;
    for (let t = 0; t < 14; t += 1) {
      stepSim(sSim, singleStage, { p1: 0, p2: 0 });
    }
    sSim.players[0]!.x = 4;
    stepSim(sSim, singleStage, { p1: 0, p2: 0 });
    expect(sSim.switchOn).toBe(false);
    expect(sSim.events).toContainEqual({ type: 'sfx', sound: 'switchClick', pitch: 0.88 });
  });

  it('Pressure-Hold Switch: 2P hold, seamless P1<->P2 handoff, step-off release, cooldown self-recovery, and 1P auto-latch', () => {
    const stage2p = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 9, gy: 7, param: 0 },
        { kind: ACTOR.SWITCH, gx: 4, gy: 7, param: 1 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SWITCH,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
      ],
    });

    const sim = createSim(stage2p);
    // P1 steps on pressure plate -> switchOn=true, pressureHeld=true
    sim.players[0]!.x = 4;
    stepSim(sim, stage2p, { p1: 0, p2: 0 });
    expect(sim.switchOn).toBe(true);
    expect(sim.pressureHeld).toBe(true);
    expect(sim.events).toContainEqual({ type: 'sfx', sound: 'switchClick', pitch: 1.12 });

    // Seamless P1 -> P2 handoff: P2 steps on, next tick P1 steps off -> stays ON with zero clicks!
    sim.players[1]!.x = 4;
    stepSim(sim, stage2p, { p1: 0, p2: 0 });
    expect(sim.switchOn).toBe(true);
    expect(sim.pressureHeld).toBe(true);
    expect(sim.events.some((e) => e.type === 'sfx' && e.sound === 'switchClick')).toBe(false);

    sim.players[0]!.x = 1;
    stepSim(sim, stage2p, { p1: 0, p2: 0 });
    expect(sim.switchOn).toBe(true);
    expect(sim.pressureHeld).toBe(true);
    expect(sim.events.some((e) => e.type === 'sfx' && e.sound === 'switchClick')).toBe(false);

    // P2 steps off -> releases cleanly with pitch 0.88!
    sim.players[1]!.x = 9;
    stepSim(sim, stage2p, { p1: 0, p2: 0 });
    expect(sim.switchOn).toBe(false);
    expect(sim.pressureHeld).toBe(false);
    expect(sim.events).toContainEqual({ type: 'sfx', sound: 'switchClick', pitch: 0.88 });

    // Rapid step-back-on by P1 during RULE_COOLDOWN_TICKS -> self-recovers cleanly as soon as cooldown expires!
    sim.players[0]!.x = 4;
    for (let t = 0; t < 15; t += 1) {
      stepSim(sim, stage2p, { p1: 0, p2: 0 });
      if (sim.switchOn) break;
    }
    expect(sim.switchOn).toBe(true);
    expect(sim.pressureHeld).toBe(true);

    // 1P Pressure-Hold auto-latches (stays switchOn=true after stepping off!)
    const stage1p = cloneStage(stage2p);
    stage1p.twoPlayer = false;
    const sim1p = createSim(stage1p);
    sim1p.players[0]!.x = 4;
    stepSim(sim1p, stage1p, { p1: 0, p2: 0 });
    expect(sim1p.switchOn).toBe(true);
    expect(sim1p.pressureHeld).toBe(true);

    sim1p.players[0]!.x = 1;
    stepSim(sim1p, stage1p, { p1: 0, p2: 0 });
    expect(sim1p.switchOn).toBe(true); // Auto-latched in 1P!
    expect(sim1p.pressureHeld).toBe(false); // Visual depression resets cleanly
  });

  it('GATE helpers truth table, re-exports, solid blocking, 4-tier Anti-Crush Pop-Out, and portal/findSafeSpawn gate avoidance', () => {
    // Re-export identity check between types.ts and physics.ts
    expect(physicsGetGateFootprint).toBe(getGateFootprint);
    expect(physicsIsGateBridge).toBe(isGateBridge);
    expect(physicsIsGateOpen).toBe(isGateOpen);
    expect(physicsIsGateSolid).toBe(isGateSolid);
    expect(physicsGetSpringLaunchVelocity).toBe(getSpringLaunchVelocity);

    // Footprint geometry + boundary clipping
    expect(getGateSpan(0)).toBe(0);
    expect(getGateSpan(4)).toBe(1);
    expect(getGateSpan(8)).toBe(2);
    expect(getGateSpan(12)).toBe(3);
    expect(getGateFootprint(10, 7, 0)).toEqual([{ gx: 10, gy: 7 }]);
    expect(getGateFootprint(10, 7, 4)).toEqual([
      { gx: 10, gy: 7 },
      { gx: 10, gy: 6 },
    ]);
    expect(getGateFootprint(10, 0, 4)).toEqual([{ gx: 10, gy: 0 }]); // clipped at gy<0
    expect(getGateFootprint(5, 5, 8)).toEqual([
      { gx: 5, gy: 5 },
      { gx: 6, gy: 5 },
    ]);
    expect(getGateFootprint(5, 5, 12)).toEqual([
      { gx: 5, gy: 5 },
      { gx: 6, gy: 5 },
      { gx: 7, gy: 5 },
    ]);
    expect(getGateFootprint(14, 5, 12)).toEqual([
      { gx: 14, gy: 5 },
      { gx: 15, gy: 5 },
    ]); // clipped at gx>=16

    // Polarity truth table: doors solid when switchOn=false; bridges solid when switchOn=true; bit 0 inverts
    expect(isGateBridge(0)).toBe(false);
    expect(isGateBridge(4)).toBe(false);
    expect(isGateBridge(8)).toBe(true);
    expect(isGateBridge(12)).toBe(true);
    expect(isGateOpen(0, false)).toBe(false);
    expect(isGateOpen(0, true)).toBe(true);
    expect(isGateOpen(1, false)).toBe(true);
    expect(isGateOpen(1, true)).toBe(false);
    // Normal doors (0, 4): solid OFF, ghost ON
    expect(isGateSolid(0, false)).toBe(true);
    expect(isGateSolid(0, true)).toBe(false);
    expect(isGateSolid(4, false)).toBe(true);
    expect(isGateSolid(4, true)).toBe(false);
    // Inverted doors (1, 5): ghost OFF, solid ON (pop-up doors)
    expect(isGateSolid(1, false)).toBe(false);
    expect(isGateSolid(5, true)).toBe(true);
    // Normal drawbridges (8, 12): ghost OFF, solid ON
    expect(isGateSolid(8, false)).toBe(false);
    expect(isGateSolid(8, true)).toBe(true);
    expect(isGateSolid(12, false)).toBe(false);
    expect(isGateSolid(12, true)).toBe(true);
    // Inverted trapdoors (9, 13): solid OFF, ghost ON
    expect(isGateSolid(9, false)).toBe(true);
    expect(isGateSolid(13, true)).toBe(false);

    // Solid door collision blocking when switchOn=false vs passing through when switchOn=true
    const doorStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [
        { kind: ACTOR.FROG1, gx: 6, gy: 7, param: 0 },
        { kind: ACTOR.GATE, gx: 8, gy: 7, param: 4 }, // 1x2 closed door
      ],
    });
    const dSim = createSim(doorStage);
    for (let t = 0; t < 40; t += 1) {
      stepSim(dSim, doorStage, { p1: INPUT.RIGHT, p2: 0 });
    }
    expect(dSim.players[0]!.x).toBeLessThan(7.2); // Blocked before gx=8!
    dSim.switchOn = true;
    for (let t = 0; t < 40; t += 1) {
      stepSim(dSim, doorStage, { p1: INPUT.RIGHT, p2: 0 });
    }
    expect(dSim.players[0]!.x).toBeGreaterThan(9.0); // Walked right through open gate!

    // Anti-Crush Tier 1: Drawbridge materializing under falling frog pops UP smoothly onto deck
    const bridgeCrushStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.GATE, gx: 5, gy: 5, param: 12 }, // 3x1 drawbridge at (5..7, 5)
        { kind: ACTOR.STAR, gx: 6, gy: 4, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.STAR,
          action: RULE_ACTION.SPARK_POP,
          enabled: true,
        },
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.ALL_STARS,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
      ],
    });
    const bSim = createSim(bridgeCrushStage);
    bSim.players[0]!.x = 6.0;
    bSim.players[0]!.y = 4.35; // Overlapping (6,5) AND touching Star (6,4) -> ALL_STARS deploys drawbridge on same tick!
    bSim.players[0]!.vy = 2.0;
    stepSim(bSim, bridgeCrushStage, { p1: 0, p2: 0 });
    expect(bSim.switchOn).toBe(true);
    expect(bSim.players[0]!.y).toBe(4.0); // Popped cleanly onto top of drawbridge (5 - 1.0)
    expect(bSim.players[0]!.grounded).toBe(true);
    expect(bSim.players[0]!.vy).toBeLessThanOrEqual(0);

    // Anti-Crush Tier 2: 1x2 door closing on frog under roof pops laterally to closer clear side
    const roofTiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      roofTiles[tileIndex(gx, 8)] = TILE.GRASS;
      roofTiles[tileIndex(gx, 9)] = TILE.DIRT;
    }
    for (let gx = 9; gx <= 12; gx += 1) {
      roofTiles[tileIndex(gx, 5)] = TILE.GRASS;
    }
    const doorCrushStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      tiles: roofTiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.GATE, gx: 10, gy: 7, param: 4 }, // 1x2 door at (10,7)+(10,6)
      ],
    });
    const dcSim = createSim(doorCrushStage);
    dcSim.players[0]!.x = 10.12; // Slightly closer to right exit (10.84) than left (9.16)
    dcSim.players[0]!.y = 7.0;
    stepSim(dcSim, doorCrushStage, { p1: 0, p2: 0 });
    expect(dcSim.players[0]!.x).toBeGreaterThanOrEqual(10.8);

    // Anti-Crush Tier 3 & Tier 4: boxed-in cavity pops to nearby open cell; all-solid+gate falls back to safe spawn + bubble FX
    const boxedTiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      boxedTiles[tileIndex(gx, 8)] = TILE.GRASS;
    }
    boxedTiles[tileIndex(4, 7)] = TILE.GRASS;
    boxedTiles[tileIndex(6, 7)] = TILE.GRASS;
    boxedTiles[tileIndex(5, 6)] = TILE.GRASS;
    const boxedStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      tiles: boxedTiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.GATE, gx: 5, gy: 7, param: 0 }, // 1x1 door boxed on left, right, top, bottom!
      ],
    });
    const boxSim = createSim(boxedStage);
    boxSim.players[0]!.x = 5;
    boxSim.players[0]!.y = 7;
    stepSim(boxSim, boxedStage, { p1: 0, p2: 0 });
    expect(boxSim.players[0]!.x !== 5 || boxSim.players[0]!.y !== 7).toBe(true);
    assertStateFiniteAndBounded(boxSim);

    // Tier 4 fallback: surround frog with solid tiles out to radius 4 except spawn (1,7)
    const wallTiles = new Uint8Array(TILE_COUNT).fill(TILE.GRASS);
    wallTiles[tileIndex(1, 7)] = TILE.EMPTY;
    wallTiles[tileIndex(10, 5)] = TILE.EMPTY;
    const tier4Stage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      tiles: wallTiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.GATE, gx: 10, gy: 5, param: 0 },
      ],
    });
    const t4Sim = createSim(tier4Stage);
    t4Sim.players[0]!.x = 10;
    t4Sim.players[0]!.y = 5;
    stepSim(t4Sim, tier4Stage, { p1: 0, p2: 0 });
    expect(t4Sim.players[0]!.x).toBe(1);
    expect(t4Sim.players[0]!.y).toBe(7);
    expect(t4Sim.events.some((e) => e.type === 'fx' && e.kind === 'bubble')).toBe(true);

    // findSafeSpawn & Portal gate avoidance
    const gateSpawnStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.GATE, gx: 8, gy: 7, param: 4 }, // solid (8,7)+(8,6) when switchOn=false
      ],
    });
    expect(findSafeSpawn(gateSpawnStage, 8, 7, false)).not.toEqual({ x: 8, y: 7 });
    expect(findSafeSpawn(gateSpawnStage, 8, 7, true)).toEqual({ x: 8, y: 7 });

    // Paired portal sitting inside a closed 1x2 gate avoids warping into closed gate
    const portalGateStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_A, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_B, gx: 10, gy: 7, param: 0 },
        { kind: ACTOR.GATE, gx: 10, gy: 7, param: 4 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.PORTAL,
          action: RULE_ACTION.TELEPORT,
          enabled: true,
        },
      ],
    });
    const pgSim = createSim(portalGateStage);
    stepSim(pgSim, portalGateStage, { p1: 0, p2: 0 });
    const destGx = Math.round(pgSim.players[0]!.x);
    const destGy = Math.round(pgSim.players[0]!.y);
    expect(!(destGx === 10 && (destGy === 7 || destGy === 6))).toBe(true);
  });

  it('ALL_STARS: same-tick trigger, 0-star no-op, once-only latch, shared 2P pool, and MAX_RULE_FIRES_PER_TICK cap', () => {
    // 1. Same-tick trigger on collecting last star + once-only latch
    const stage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 6, gy: 7, param: 0 },
        { kind: ACTOR.STAR, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.STAR, gx: 6, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.STAR,
          action: RULE_ACTION.SPARK_POP,
          enabled: true,
        },
        {
          subject: RULE_SUBJECT.BOTH_FROGS,
          trigger: RULE_TRIGGER.ALL_STARS,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
      ],
    });
    const sim = createSim(stage);
    stepSim(sim, stage, { p1: 0, p2: 0 });
    expect(sim.coinsCollected).toBe(2);
    expect(sim.allStarsFired).toBe(true);
    expect(sim.switchOn).toBe(true); // Fired on the EXACT same tick!

    // Subsequent ticks MUST NOT fire ALL_STARS again
    for (let t = 0; t < 20; t += 1) {
      stepSim(sim, stage, { p1: 0, p2: 0 });
      expect(sim.switchOn).toBe(true);
    }

    // 2. 0-star stage -> strict no-op
    const zeroStarStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [{ kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 }],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.ALL_STARS,
          action: RULE_ACTION.CONFETTI_WIN,
          enabled: true,
        },
      ],
    });
    const zSim = createSim(zeroStarStage);
    stepSim(zSim, zeroStarStage, { p1: 0, p2: 0 });
    expect(zSim.allStarsFired).toBe(false);
    expect(zSim.status).toBe('playing');

    // 3. Respects MAX_RULE_FIRES_PER_TICK=16 cap combined with normal hits
    const capStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.STAR, gx: 2, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.STAR,
          action: RULE_ACTION.SPARK_POP,
          enabled: true,
        },
        ...Array.from({ length: LIMITS.MAX_RULES - 1 }, () => ({
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.ALL_STARS,
          action: RULE_ACTION.SPARK_POP,
          enabled: true,
        })),
      ],
    });
    const capSim = createSim(capStage);
    stepSim(capSim, capStage, { p1: 0, p2: 0 });
    expect(capSim.events.filter((e) => e.type === 'ruleFired').length).toBeLessThanOrEqual(
      LIMITS.MAX_RULE_FIRES_PER_TICK,
    );
  });

  it('CRITTER: gentle/brisk speeds, facing, wall/gate/spike/edge/ledge turns, wall-only OOB respawn, and CRITTER->BOING + critterBoop', () => {
    // 1. Speed & initial facing check
    const speedStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      actors: [
        { kind: ACTOR.FROG1, gx: 0, gy: 7, param: 0 },
        { kind: ACTOR.CRITTER, gx: 4, gy: 7, param: 0 }, // gentle 1.6 right
        { kind: ACTOR.CRITTER, gx: 10, gy: 7, param: 5 }, // brisk 3.0 left (bit0=1, bit2=4)
      ],
    });
    const spSim = createSim(speedStage);
    const gentle = spSim.entities[0]!;
    const brisk = spSim.entities[1]!;
    expect(gentle.vx).toBeCloseTo(1.6, 5);
    expect(brisk.vx).toBeCloseTo(-3.0, 5);
    for (let t = 0; t < 30; t += 1) {
      stepSim(spSim, speedStage, { p1: 0, p2: 0 });
    }
    expect(gentle.x).toBeCloseTo(4.8, 1);
    expect(brisk.x).toBeCloseTo(8.5, 1);

    // 2. Ledge-turn (param=0) stays on 3-tile island; Wall-only (param=2) walks off & OOB-respawns at (gx, gy)
    const islandTiles = new Uint8Array(TILE_COUNT);
    for (let gx = 4; gx <= 6; gx += 1) {
      islandTiles[tileIndex(gx, 8)] = TILE.GRASS;
    }
    islandTiles[tileIndex(1, 8)] = TILE.GRASS;
    const ledgeStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      tiles: islandTiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.CRITTER, gx: 5, gy: 7, param: 1 }, // brisk ledge-turn
        { kind: ACTOR.CRITTER, gx: 5, gy: 7, param: 3 }, // brisk wall-only (param & 2 === 2)
      ],
    });
    const lSim = createSim(ledgeStage);
    const ledgeCrit = lSim.entities[0]!;
    const wallCrit = lSim.entities[1]!;
    let sawWallCritFall = false;
    let sawWallCritRespawn = false;
    for (let t = 0; t < 180; t += 1) {
      stepSim(lSim, ledgeStage, { p1: 0, p2: 0 });
      expect(ledgeCrit.y).toBeCloseTo(7, 1);
      expect(ledgeCrit.x).toBeGreaterThanOrEqual(3.8);
      expect(ledgeCrit.x).toBeLessThanOrEqual(6.2);
      if (wallCrit.y > 8.5) sawWallCritFall = true;
      if (sawWallCritFall && wallCrit.y === 7 && wallCrit.x === 5) sawWallCritRespawn = true;
    }
    expect(sawWallCritFall).toBe(true);
    expect(sawWallCritRespawn).toBe(true);

    // 3. Closed-gate & spike wall turn
    const turnTiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      turnTiles[tileIndex(gx, 8)] = TILE.GRASS;
    }
    turnTiles[tileIndex(3, 7)] = TILE.SPIKE;
    const turnStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      tiles: turnTiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 0, gy: 7, param: 0 },
        { kind: ACTOR.CRITTER, gx: 5, gy: 7, param: 1 }, // brisk right
        { kind: ACTOR.GATE, gx: 7, gy: 7, param: 0 }, // closed door on right
      ],
    });
    const tSim = createSim(turnStage);
    const c = tSim.entities[0]!;
    let turnedAtGate = false;
    let turnedAtSpike = false;
    for (let t = 0; t < 180; t += 1) {
      stepSim(tSim, turnStage, { p1: 0, p2: 0 });
      if (c.vx < 0) turnedAtGate = true;
      if (turnedAtGate && c.vx > 0) turnedAtSpike = true;
      expect(c.x).toBeGreaterThan(3.5);
      expect(c.x).toBeLessThan(6.5);
    }
    expect(turnedAtGate).toBe(true);
    expect(turnedAtSpike).toBe(true);

    // 4. CRITTER -> BOING: standstill vertical hop, squash animTicks=18, emits boing + critterBoop (P2 pitch 1.16)
    const boingStage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 5, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 10, gy: 7, param: 0 },
        { kind: ACTOR.CRITTER, gx: 5, gy: 7, param: 0 },
        { kind: ACTOR.CRITTER, gx: 10, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.CRITTER,
          action: RULE_ACTION.BOING,
          enabled: true,
        },
      ],
    });
    const cbSim = createSim(boingStage);
    stepSim(cbSim, boingStage, { p1: 0, p2: 0 });
    expect(cbSim.players[0]!.vy).toBe(-12.6);
    expect(cbSim.players[0]!.vx).toBe(0); // Standstill vertical hop preserved!
    expect(cbSim.entities[0]!.animTicks).toBe(18);
    expect(cbSim.events).toContainEqual({ type: 'sfx', sound: 'boing' });
    expect(cbSim.events).toContainEqual({ type: 'sfx', sound: 'critterBoop' });
    expect(cbSim.events).toContainEqual({ type: 'sfx', sound: 'critterBoop', pitch: 1.16 });
  });

  it('Non-Punitive Star Retention preserves stars, allStarsFired, and switchOn across SHAKE_POP & OOB (while releasing 2P pressure plate)', () => {
    const tiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx <= 6; gx += 1) {
      tiles[tileIndex(gx, 8)] = TILE.GRASS;
    }
    tiles[tileIndex(5, 7)] = TILE.SPIKE;
    const stage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      tiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.STAR, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.SWITCH, gx: 3, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.STAR,
          action: RULE_ACTION.SPARK_POP,
          enabled: true,
        },
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SWITCH,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.ALL_STARS,
          action: RULE_ACTION.SPARK_POP,
          enabled: true,
        },
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SPIKE,
          action: RULE_ACTION.SHAKE_POP,
          enabled: true,
        },
      ],
    });
    const sim = createSim(stage);
    // Run right across Star (2,7), Switch (3,7), and into Spike (5,7) -> SHAKE_POP
    let sawShakePop = false;
    for (let t = 0; t < 80; t += 1) {
      stepSim(sim, stage, { p1: INPUT.RIGHT, p2: 0 });
      if (sim.events.some((e) => e.type === 'sfx' && e.sound === 'shakePop')) {
        sawShakePop = true;
        break;
      }
    }
    expect(sawShakePop).toBe(true);
    expect(sim.coinsCollected).toBe(1);
    expect(sim.entities[0]!.active).toBe(false);
    expect(sim.allStarsFired).toBe(true);
    expect(sim.switchOn).toBe(true);

    // OOB fall also strictly preserves stars, allStarsFired, and switchOn
    sim.players[0]!.respawnTicks = 0;
    sim.players[0]!.x = 12;
    sim.players[0]!.y = GRID_H + 2;
    stepSim(sim, stage, { p1: 0, p2: 0 });
    expect(sim.events.some((e) => e.type === 'respawn')).toBe(true);
    expect(sim.coinsCollected).toBe(1);
    expect(sim.entities[0]!.active).toBe(false);
    expect(sim.allStarsFired).toBe(true);
    expect(sim.switchOn).toBe(true);

    // 2P pressure-hold plate releases if holding frog respawns from spike
    const p2Stage = makeFlatStage({
      version: SCHEMA_VERSION_V2,
      twoPlayer: true,
      actors: [
        { kind: ACTOR.FROG1, gx: 4, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.SWITCH, gx: 4, gy: 7, param: 1 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SWITCH,
          action: RULE_ACTION.FLIP_SWITCH,
          enabled: true,
        },
      ],
    });
    const p2Sim = createSim(p2Stage);
    stepSim(p2Sim, p2Stage, { p1: 0, p2: 0 });
    expect(p2Sim.switchOn).toBe(true);
    expect(p2Sim.pressureHeld).toBe(true);
    // Holding frog enters respawn
    p2Sim.players[0]!.respawnTicks = 10;
    stepSim(p2Sim, p2Stage, { p1: 0, p2: 0 });
    expect(p2Sim.switchOn).toBe(false);
    expect(p2Sim.pressureHeld).toBe(false);
  });

  it('Angled SPRING (param 0/1/2/>=3): exact #7 velocities, facing updates, and 100% v1 parity for 0 & >=3', () => {
    expect(getSpringLaunchVelocity(1, 0, -1)).toEqual({ vx: 8.4, vy: -10.8 });
    expect(getSpringLaunchVelocity(2, 6, 1)).toEqual({ vx: -8.4, vy: -10.8 });
    expect(getSpringLaunchVelocity(0, 0, 1)).toEqual({ vx: 2.2, vy: -12.6 });
    expect(getSpringLaunchVelocity(0, 0, -1)).toEqual({ vx: -2.2, vy: -12.6 });
    expect(getSpringLaunchVelocity(0, 3.0, 1)).toEqual({ vx: 9.2, vy: -12.6 });
    expect(getSpringLaunchVelocity(0, -10.5, 1)).toEqual({ vx: -10.5, vy: -12.6 });
    expect(getSpringLaunchVelocity(7, 0, 1)).toEqual({ vx: 2.2, vy: -12.6 }); // >=3 safe fallback

    // In-sim angled springs update facing and exact vx/vy
    const rightStage = makeFlatStage({
      actors: [
        { kind: ACTOR.FROG1, gx: 4, gy: 7, param: 0 },
        { kind: ACTOR.SPRING, gx: 4, gy: 7, param: 1 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SPRING,
          action: RULE_ACTION.BOING,
          enabled: true,
        },
      ],
    });
    const rSim = createSim(rightStage);
    rSim.players[0]!.facing = -1;
    stepSim(rSim, rightStage, { p1: 0, p2: 0 });
    expect(rSim.players[0]!.vx).toBe(8.4);
    expect(rSim.players[0]!.vy).toBe(-10.8);
    expect(rSim.players[0]!.facing).toBe(1);

    const leftStage = cloneStage(rightStage);
    leftStage.actors[1]!.param = 2;
    const lSim = createSim(leftStage);
    lSim.players[0]!.facing = 1;
    stepSim(lSim, leftStage, { p1: 0, p2: 0 });
    expect(lSim.players[0]!.vx).toBe(-8.4);
    expect(lSim.players[0]!.vy).toBe(-10.8);
    expect(lSim.players[0]!.facing).toBe(-1);
  });
});

describe('adversarial fuzz gate (240 stages x 300 ticks, full v1+v2 enums)', () => {
  it('survives 240 adversarial stages x 300 ticks with 0 throws, 0 NaN, and strict bounds', () => {
    const stageCount = 240;
    const ticksPerStage = 300;
    let rng = 0x12345678;

    const nextInt = (max: number): number => {
      rng = nextRng(rng);
      return (rng >>> 0) % max;
    };

    for (let s = 0; s < stageCount; s += 1) {
      const tiles = new Uint8Array(TILE_COUNT);

      if (s === 0) {
        // Adversarial case 0: all-solid wall
        tiles.fill(TILE.GRASS);
      } else if (s === 1) {
        // Adversarial case 1: all-spike pit
        tiles.fill(TILE.SPIKE);
      } else if (s === 2) {
        // Adversarial case 2: all-crate crumble grid
        tiles.fill(TILE.CRATE);
      } else if (s === 3) {
        // Adversarial case 3: all-empty void
        tiles.fill(TILE.EMPTY);
      } else if (s === 5) {
        // Adversarial case 5: all-gate trap room
        tiles.fill(TILE.EMPTY);
        for (let gx = 0; gx < GRID_W; gx += 1) {
          tiles[tileIndex(gx, 8)] = TILE.GRASS;
        }
      } else if (s === 6) {
        // Adversarial case 6: switch-spam arena
        for (let gx = 0; gx < GRID_W; gx += 1) {
          tiles[tileIndex(gx, 8)] = TILE.GRASS;
        }
      } else if (s === 7) {
        // Adversarial case 7: critter-pit with spikes & ledges
        for (let gx = 0; gx < GRID_W; gx += 1) {
          tiles[tileIndex(gx, 8)] = gx % 4 === 0 ? TILE.EMPTY : gx % 5 === 0 ? TILE.SPIKE : TILE.GRASS;
        }
      } else {
        for (let i = 0; i < TILE_COUNT; i += 1) {
          tiles[i] = nextInt(100) < 42 ? nextInt(8) : TILE.EMPTY;
        }
      }

      const actorCount = s >= 4 && s <= 7 ? LIMITS.MAX_ACTORS : nextInt(LIMITS.MAX_ACTORS + 1);
      const actors = [];
      for (let a = 0; a < actorCount; a += 1) {
        let kind: ActorKind;
        let gx = nextInt(GRID_W);
        let gy = nextInt(GRID_H);
        let param = nextInt(16);

        if (s === 4) {
          kind = (a % 2 === 0 ? ACTOR.PORTAL_A : ACTOR.PORTAL_B) as ActorKind;
          gx = 2 + (a % 2);
          gy = 5;
        } else if (s === 5) {
          // Dense gates + switch right on top of frogs
          kind = a === 0 ? ACTOR.SWITCH : ACTOR.GATE;
          gx = a % 6;
          gy = 7;
          param = (a % 4) * 4 + (a % 2);
        } else if (s === 6) {
          kind = a % 3 === 0 ? ACTOR.SWITCH : a % 3 === 1 ? ACTOR.GATE : ACTOR.STAR;
          gx = 1 + (a % 5);
          gy = 7;
        } else if (s === 7) {
          kind = ACTOR.CRITTER;
          gx = a % GRID_W;
          gy = 6;
          param = a & 7;
        } else {
          kind = nextInt(13) as ActorKind;
        }

        actors.push({ kind, gx, gy, param });
      }

      const ruleCount = s < 8 ? LIMITS.MAX_RULES : nextInt(LIMITS.MAX_RULES + 1);
      const rules = [];
      for (let r = 0; r < ruleCount; r += 1) {
        if (s === 5 || s === 6) {
          rules.push({
            subject: (r % 2) as RuleSubject,
            trigger: (r % 3 === 0 ? RULE_TRIGGER.SWITCH : RULE_TRIGGER.ALL_STARS) as RuleTrigger,
            action: RULE_ACTION.FLIP_SWITCH as RuleAction,
            enabled: true,
          });
        } else {
          rules.push({
            subject: nextInt(2) as RuleSubject,
            trigger: nextInt(11) as RuleTrigger,
            action: nextInt(8) as RuleAction,
            enabled: nextInt(10) > 0,
          });
        }
      }

      const stage: StageData = {
        version: s % 3 === 0 ? SCHEMA_VERSION : SCHEMA_VERSION_V2,
        themeId: nextInt(4) as 0 | 1 | 2 | 3,
        iconId: nextInt(16) as IconId,
        titleId: nextInt(16) as TitleId,
        twoPlayer: s % 2 === 0,
        seed: nextInt(65536),
        tiles,
        actors,
        rules,
      };

      const sim = createSim(stage);
      assertStateFiniteAndBounded(sim);

      for (let t = 0; t < ticksPerStage; t += 1) {
        const p1 = nextInt(16);
        const p2 = nextInt(16);
        stepSim(sim, stage, { p1, p2 });
        if (t % 50 === 49) {
          assertStateFiniteAndBounded(sim);
        }
      }
      assertStateFiniteAndBounded(sim);
    }
  });
});

describe('Winter Special v2.1: TILE.ICE Physics, Skating Critters & RULE_TRIGGER.ICE', () => {
  function makeFlatRunwayStage(floorTile: number, extraRules: StageData['rules'] = []): StageData {
    const tiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < GRID_W; gx += 1) {
      tiles[tileIndex(gx, 8)] = floorTile;
      tiles[tileIndex(gx, 9)] = TILE.DIRT;
    }
    return {
      version: SCHEMA_VERSION_V3,
      themeId: THEME.WINTER,
      iconId: 12,
      titleId: 12,
      twoPlayer: false,
      seed: 1313,
      tiles,
      actors: [{ kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 }],
      rules: extraRules,
    };
  }

  it('gives TILE.ICE smooth low-friction glide compared to snappy GRASS braking, and emits skate SFX', () => {
    const grassStage = makeFlatRunwayStage(TILE.GRASS);
    const iceStage = makeFlatRunwayStage(TILE.ICE);
    const grassSim = createSim(grassStage);
    const iceSim = createSim(iceStage);

    // Accelerate right for 30 ticks
    for (let t = 0; t < 30; t += 1) {
      stepSim(grassSim, grassStage, { p1: INPUT.RIGHT, p2: 0 });
      stepSim(iceSim, iceStage, { p1: INPUT.RIGHT, p2: 0 });
    }
    const grassXAtRelease = grassSim.players[0]!.x;
    const iceXAtRelease = iceSim.players[0]!.x;

    // Release input and coast for 30 ticks
    let sawSkate = false;
    for (let t = 0; t < 30; t += 1) {
      stepSim(grassSim, grassStage, { p1: 0, p2: 0 });
      stepSim(iceSim, iceStage, { p1: 0, p2: 0 });
      if (iceSim.events.some((e) => e.type === 'sfx' && e.sound === 'skate')) {
        sawSkate = true;
      }
    }

    const grassSlideDist = grassSim.players[0]!.x - grassXAtRelease;
    const iceSlideDist = iceSim.players[0]!.x - iceXAtRelease;
    expect(iceSlideDist).toBeGreaterThan(grassSlideDist * 2.5);
    expect(iceSlideDist).toBeGreaterThan(1.0);
    expect(sawSkate).toBe(true);
  });

  it('boosts patrolling Critter speed by ~1.5x when walking on TILE.ICE', () => {
    const grassStage = makeFlatRunwayStage(TILE.GRASS);
    grassStage.actors.push({ kind: ACTOR.CRITTER, gx: 4, gy: 7, param: 0 });
    const iceStage = makeFlatRunwayStage(TILE.ICE);
    iceStage.actors.push({ kind: ACTOR.CRITTER, gx: 4, gy: 7, param: 0 });

    const grassSim = createSim(grassStage);
    const iceSim = createSim(iceStage);

    for (let t = 0; t < 60; t += 1) {
      stepSim(grassSim, grassStage, { p1: 0, p2: 0 });
      stepSim(iceSim, iceStage, { p1: 0, p2: 0 });
    }

    const grassCritter = grassSim.entities.find((e) => e.kind === ACTOR.CRITTER)!;
    const iceCritter = iceSim.entities.find((e) => e.kind === ACTOR.CRITTER)!;
    const grassDx = grassCritter.x - 4;
    const iceDx = iceCritter.x - 4;

    expect(iceDx).toBeGreaterThan(grassDx * 1.4);
    expect(iceDx).toBeLessThan(grassDx * 1.6);
  });

  it('fires RULE_TRIGGER.ICE (11) cleanly with SPEED_BURST, BOING, and SPARK_POP (bounded by cooldown)', () => {
    const stage = makeFlatRunwayStage(TILE.ICE, [
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.ICE,
        action: RULE_ACTION.SPEED_BURST,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.ICE,
        action: RULE_ACTION.BOING,
        enabled: true,
      },
      {
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.ICE,
        action: RULE_ACTION.SPARK_POP,
        enabled: true,
      },
    ]);

    const sim = createSim(stage);
    let firedRules = 0;
    let sawSpeed = false;
    let sawBoing = false;
    let sawSpark = false;

    for (let t = 0; t < 20; t += 1) {
      stepSim(sim, stage, { p1: INPUT.RIGHT, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'ruleFired') firedRules += 1;
        if (ev.type === 'sfx' && ev.sound === 'speed') sawSpeed = true;
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
        if (ev.type === 'sfx' && ev.sound === 'spark') sawSpark = true;
      }
    }

    expect(firedRules).toBeGreaterThanOrEqual(3);
    expect(sawSpeed).toBe(true);
    expect(sawBoing).toBe(true);
    expect(sawSpark).toBe(true);
    expect(sim.players[0]!.speedTicks).toBeGreaterThan(0);
    expect(sim.players[0]!.vy).toBeLessThan(0);
  });
});
