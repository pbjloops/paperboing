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
  THEME,
  TILE,
  TILE_COUNT,
  cloneStage,
  tileIndex,
  type ActorKind,
  type InputFrame,
  type RuleAction,
  type RuleSubject,
  type RuleTrigger,
  type SimState,
  type StageData,
} from '../src/core/types';
import { nextRng, rngFloat, rngRange } from '../src/core/rng';
import { createSim, findSafeSpawn, stepSim } from '../src/core/physics';
import { applyTriggers } from '../src/core/rules_vm';
import { STARTER_STAGES, getStarterStage } from '../src/core/presets';

function snapshotState(state: SimState): string {
  return JSON.stringify({
    tick: state.tick,
    rngState: state.rngState,
    status: state.status,
    winTicks: state.winTicks,
    coinsCollected: state.coinsCollected,
    coinsTotal: state.coinsTotal,
    screenShake: state.screenShake,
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

    // With PORTAL_COOLDOWN_TICKS = 24, at most 3 teleports can happen in 60 ticks
    expect(teleportCount).toBeGreaterThanOrEqual(1);
    expect(teleportCount).toBeLessThanOrEqual(3);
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

describe('adversarial fuzz gate (220 stages x 300 ticks)', () => {
  it('survives 220 adversarial stages x 300 ticks with 0 throws, 0 NaN, and strict bounds', () => {
    const stageCount = 220;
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
      } else {
        for (let i = 0; i < TILE_COUNT; i += 1) {
          tiles[i] = nextInt(100) < 42 ? nextInt(8) : TILE.EMPTY;
        }
      }

      const actorCount = s === 4 ? LIMITS.MAX_ACTORS : nextInt(LIMITS.MAX_ACTORS + 1);
      const actors = [];
      for (let a = 0; a < actorCount; a += 1) {
        const kind: ActorKind =
          s === 4
            ? ((a % 2 === 0 ? ACTOR.PORTAL_A : ACTOR.PORTAL_B) as ActorKind)
            : (nextInt(10) as ActorKind);
        actors.push({
          kind,
          gx: s === 4 ? 2 + (a % 2) : nextInt(GRID_W),
          gy: s === 4 ? 5 : nextInt(GRID_H),
          param: nextInt(16),
        });
      }

      const ruleCount = s < 6 ? LIMITS.MAX_RULES : nextInt(LIMITS.MAX_RULES + 1);
      const rules = [];
      for (let r = 0; r < ruleCount; r += 1) {
        rules.push({
          subject: nextInt(2) as RuleSubject,
          trigger: nextInt(8) as RuleTrigger,
          action: nextInt(7) as RuleAction,
          enabled: nextInt(10) > 0,
        });
      }

      const stage: StageData = {
        version: SCHEMA_VERSION,
        themeId: nextInt(4) as 0 | 1 | 2 | 3,
        iconId: nextInt(8) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7,
        titleId: nextInt(8) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7,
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
