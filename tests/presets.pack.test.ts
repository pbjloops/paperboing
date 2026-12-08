import { describe, expect, it, vi } from 'vitest';
import {
  ACTOR,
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
  tileIndex,
  type SimEvent,
  type SimState,
  type StageData,
} from '../src/core/types';
import { decodePack, decodeStage, encodePack, encodeStage } from '../src/core/codec';
import { encodeQrMatrix } from '../src/core/qr';
import { encodeCameraUrl } from '../src/qr/urlCodec';
import { createSim, findSafeSpawn, stepSim } from '../src/core/physics';
import {
  CURATED_PACKS,
  STARTER_PACK,
  STARTER_STAGES,
  getCuratedPackStages,
  getStarterPackStage,
  getStarterStage,
} from '../src/core/presets';
import { ToySynth, type AudioContextLike, type ToySfxId } from '../src/audio/synth';

function assertFiniteSim(state: SimState): void {
  expect(Number.isFinite(state.tick)).toBe(true);
  expect(Number.isFinite(state.rngState)).toBe(true);
  expect(Number.isFinite(state.screenShake)).toBe(true);
  for (const p of state.players) {
    expect(Number.isFinite(p.x)).toBe(true);
    expect(Number.isFinite(p.y)).toBe(true);
    expect(Number.isFinite(p.vx)).toBe(true);
    expect(Number.isFinite(p.vy)).toBe(true);
  }
  for (const m of state.movers) {
    expect(Number.isFinite(m.x)).toBe(true);
    expect(Number.isFinite(m.y)).toBe(true);
  }
}

interface MockOscRecord {
  type: OscillatorType;
  startedAt: number | null;
  stoppedAt: number | null;
  initialFreq: number | null;
  connected: boolean;
}

function createMockAudio(opts?: { minimal?: boolean }) {
  const oscillators: MockOscRecord[] = [];
  let gainCreates = 0;
  let bufferSourceCreates = 0;

  const makeParam = (onSet?: (v: number) => void) => {
    const param = {
      value: 0,
      setValueAtTime: vi.fn((val: number) => {
        param.value = val;
        if (onSet) onSet(val);
      }),
      linearRampToValueAtTime: vi.fn((val: number) => {
        param.value = val;
      }),
      exponentialRampToValueAtTime: vi.fn((val: number) => {
        expect(val).toBeGreaterThan(0);
        param.value = val;
      }),
    };
    return param;
  };

  const ctx: AudioContextLike = {
    currentTime: 2.0,
    state: 'running',
    sampleRate: 44100,
    destination: { connect: vi.fn() },
    createOscillator: vi.fn(() => {
      const rec: MockOscRecord = {
        type: 'sine',
        startedAt: null,
        stoppedAt: null,
        initialFreq: null,
        connected: false,
      };
      oscillators.push(rec);
      const freq = makeParam((v) => {
        if (rec.initialFreq === null) rec.initialFreq = v;
      });
      return {
        get type() {
          return rec.type;
        },
        set type(next: OscillatorType) {
          rec.type = next;
        },
        frequency: freq,
        connect: vi.fn(() => {
          rec.connected = true;
        }),
        start: vi.fn((when?: number) => {
          rec.startedAt = when ?? 0;
        }),
        stop: vi.fn((when?: number) => {
          rec.stoppedAt = when ?? 0;
        }),
      };
    }),
    createGain: vi.fn(() => {
      gainCreates++;
      return { gain: makeParam(), connect: vi.fn() };
    }),
  };

  if (!opts?.minimal) {
    ctx.createBiquadFilter = vi.fn(() => ({
      type: 'lowpass' as BiquadFilterType,
      frequency: makeParam(),
      Q: makeParam(),
      connect: vi.fn(),
    }));
    ctx.createBuffer = vi.fn((_ch: number, length: number) => {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    });
    ctx.createBufferSource = vi.fn(() => {
      bufferSourceCreates++;
      return {
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
    });
  }

  return {
    ctx,
    oscillators,
    get gainCreates() {
      return gainCreates;
    },
    get bufferSourceCreates() {
      return bufferSourceCreates;
    },
    reset() {
      oscillators.length = 0;
      gainCreates = 0;
      bufferSourceCreates = 0;
    },
  };
}

describe('16-Level Starter Pack (12 Classic + 4 Winter) invariants & QR budgets', () => {
  it('keeps STARTER_STAGES length 3 and byte-identical to STARTER_PACK[0..2]', () => {
    expect(STARTER_STAGES.length).toBe(3);
    expect(STARTER_PACK.length).toBe(16);

    for (let i = 0; i < 3; i += 1) {
      const sLegacy = getStarterStage(i);
      const sPack = getStarterPackStage(i);
      expect(sPack).toEqual(sLegacy);

      const encLegacy = encodeStage(sLegacy);
      const encPack = encodeStage(sPack);
      expect(encLegacy.ok).toBe(true);
      expect(encPack.ok).toBe(true);
      if (encLegacy.ok && encPack.ok) {
        expect(encPack.qrText).toBe(encLegacy.qrText);
        expect(encPack.rawBytes).toEqual(encLegacy.rawBytes);
      }
    }

    // Safe modulo wrap & mutation isolation
    expect(getStarterPackStage(-1).titleId).toBe(15);
    expect(getStarterPackStage(16).titleId).toBe(0);
    expect(getStarterPackStage(NaN).titleId).toBe(0);

    const cloned = getStarterPackStage(8);
    cloned.tiles[0] = TILE.SPIKE;
    expect(STARTER_PACK[8]?.tiles[0]).toBe(TILE.EMPTY);
  });

  it('validates metadata, QR V<=7-M & Camera Link V<=8-M round-trip, safe spawns, gate footprints, and 600-tick stability for all 16 stages', () => {
    const sampleBase = 'https://paperboing.example/play/';
    for (let i = 0; i < STARTER_PACK.length; i += 1) {
      const stage = getStarterPackStage(i);
      expect(stage.version).toBe(
        i < 8 ? SCHEMA_VERSION : i < 12 ? SCHEMA_VERSION_V2 : SCHEMA_VERSION_V3,
      );
      expect(stage.titleId).toBe(i);
      expect(stage.iconId).toBe(i);
      expect(stage.tiles.length).toBe(TILE_COUNT);
      expect(stage.actors.length).toBeLessThanOrEqual(LIMITS.MAX_ACTORS);
      expect(stage.rules.length).toBeLessThanOrEqual(LIMITS.MAX_RULES);

      // Encode -> Decode exact round-trip & QR V<=7-M
      const encoded = encodeStage(stage);
      expect(encoded.ok, `starter ${i} encode failed`).toBe(true);
      if (!encoded.ok) continue;

      expect(encoded.qrChars, `starter ${i} qrChars=${encoded.qrChars}`).toBeLessThanOrEqual(
        LIMITS.STARTER_TARGET_CHARS,
      );
      expect(encoded.qrChars, `starter ${i} Camera Link budget`).toBeLessThanOrEqual(120);

      const decoded = decodeStage(encoded.qrText);
      expect(decoded.ok, `starter ${i} decode failed`).toBe(true);
      if (decoded.ok) {
        expect(decoded.stage).toEqual(stage);
      }

      const matrix = encodeQrMatrix(encoded.qrText);
      expect(matrix.version, `starter ${i} QR version=${matrix.version}`).toBeLessThanOrEqual(7);

      // Camera Link V<=8-M budget check for v2 showcase cards (#9..#12)
      const cam = encodeCameraUrl(encoded.qrText, sampleBase);
      expect(cam.ok, `starter ${i} encodeCameraUrl`).toBe(true);
      if (cam.ok && i >= 8) {
        const camMatrix = encodeQrMatrix(cam.url);
        expect(camMatrix.version, `starter ${i} Camera Link version`).toBeLessThanOrEqual(8);
      }

      // Safe frog spawns (never inside solid tiles/gates) and open Gate footprints
      for (const actor of stage.actors) {
        if (actor.kind === ACTOR.FROG1 || actor.kind === ACTOR.FROG2) {
          const safe = findSafeSpawn(stage, actor.gx, actor.gy);
          expect(safe, `starter ${i} frog spawn (${actor.gx},${actor.gy})`).toEqual({
            x: actor.gx,
            y: actor.gy,
          });
        } else if (actor.kind === ACTOR.GATE) {
          const cells = getGateFootprint(actor.gx, actor.gy, actor.param);
          expect(cells.length).toBeGreaterThan(0);
          for (const cell of cells) {
            expect(stage.tiles[tileIndex(cell.gx, cell.gy)]).toBe(TILE.EMPTY);
          }
        }
      }

      // 600-tick zero-NaN / zero-throw stability
      const sim = createSim(stage);
      assertFiniteSim(sim);
      for (let t = 0; t < 600; t += 1) {
        const p1 = t % 40 < 20 ? INPUT.RIGHT : INPUT.LEFT | (t % 17 === 0 ? INPUT.JUMP : 0);
        const p2 = stage.twoPlayer ? (t % 30 < 15 ? INPUT.RIGHT : INPUT.JUMP) : 0;
        stepSim(sim, stage, { p1, p2 });
        if (t % 60 === 59) assertFiniteSim(sim);
      }
      assertFiniteSim(sim);
    }
  });
});

describe('Deterministic playthrough proofs for all 5 new levels (STARTER_PACK[3..7])', () => {
  it('Index 3 ("Sky Hop"): rides movers + spring bounce to high Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(3);
    expect(stage.themeId).toBe(THEME.NIGHT);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.seed).toBe(404);
    expect(stage.tiles.includes(TILE.MOVER_H)).toBe(true);
    expect(stage.tiles.includes(TILE.MOVER_V)).toBe(true);

    const sim = createSim(stage);
    let sawBoing = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      let mask: number = INPUT.RIGHT;
      // Hop smoothly from left island onto MOVER_H and from bridge toward Spring
      if (p1.grounded && p1.x > 2.3 && p1.x < 3.6) {
        mask |= INPUT.JUMP;
      } else if (p1.grounded && p1.x > 5.5 && p1.x < 6.8) {
        mask |= INPUT.JUMP;
      }
      if (p1.x > 14.3) {
        mask = INPUT.LEFT;
      }
      stepSim(sim, stage, { p1: mask, p2: 0 });
      if (sim.events.some((e) => e.type === 'sfx' && e.sound === 'boing')) sawBoing = true;
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawBoing).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 4 ("Star Park"): spring bounce -> Portal A -> Portal B -> Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(4);
    expect(stage.themeId).toBe(THEME.CANDY);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.seed).toBe(505);

    const sim = createSim(stage);
    let sawBoing = false;
    let sawTeleport = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      stepSim(sim, stage, { p1: INPUT.RIGHT, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
        if (ev.type === 'sfx' && ev.sound === 'teleport') sawTeleport = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawBoing).toBe(true);
    expect(sawTeleport).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 5 ("Crate Bounce"): chili sprint + crumbling crates + spring vault to Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(5);
    expect(stage.themeId).toBe(THEME.SUNSET);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.seed).toBe(606);

    const sim = createSim(stage);
    let sawSpeed = false;
    let sawCrumble = false;
    let sawBoing = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      const mask = p1.x > 14.3 ? INPUT.LEFT : INPUT.RIGHT;
      stepSim(sim, stage, { p1: mask, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'speed') sawSpeed = true;
        if (ev.type === 'sfx' && ev.sound === 'crumble') sawCrumble = true;
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawSpeed).toBe(true);
    expect(sawCrumble).toBe(true);
    expect(sawBoing).toBe(true);
    expect(
      sim.status,
      `Cracking Lake ended at x=${sim.players[0]!.x.toFixed(2)}, y=${sim.players[0]!.y.toFixed(2)}, respawn=${sim.players[0]!.respawnTicks}`,
    ).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 6 ("Twin Leap"): 2P co-op buddy boing + springs bring BOTH frogs to Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(6);
    expect(stage.themeId).toBe(THEME.NIGHT);
    expect(stage.twoPlayer).toBe(true);
    expect(stage.seed).toBe(707);

    const sim = createSim(stage);
    expect(sim.players.length).toBe(2);

    let sawBoing = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      const p2 = sim.players[1]!;

      const steerToCrown = (p: typeof p1): number => {
        if (p.y <= 4.5) {
          if (p.x < 12.7) return INPUT.RIGHT;
          if (p.x > 13.3) return INPUT.LEFT;
          return 0;
        }
        // On lower ground: steer toward the spring at (10,7) once on right island
        if (p.x > 10.6 && p.y > 5.5) return INPUT.LEFT;
        return INPUT.RIGHT;
      };

      stepSim(sim, stage, { p1: steerToCrown(p1), p2: steerToCrown(p2) });
      if (sim.events.some((e) => e.type === 'sfx' && e.sound === 'boing')) sawBoing = true;
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawBoing).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 7 ("My Card"): remixable candy playground reaches Crown cleanly within <= 360 ticks', () => {
    const stage = getStarterPackStage(7);
    expect(stage.themeId).toBe(THEME.CANDY);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.seed).toBe(808);

    const sim = createSim(stage);
    let sawSpeed = false;
    let sawBoing = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      let mask: number = INPUT.RIGHT;
      if (p1.y <= 4.5 && p1.x > 13.4) {
        mask = INPUT.LEFT;
      } else if (p1.y > 5.5 && p1.x > 10.6) {
        mask = INPUT.LEFT;
      }
      stepSim(sim, stage, { p1: mask, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'speed') sawSpeed = true;
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawSpeed).toBe(true);
    expect(sawBoing).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });
});

describe('Deterministic playthrough proofs for v2.0 levels (STARTER_PACK[8..11], #9..#12)', () => {
  it('Index 8 (#9 "Switch Vault"): closed door blocks entry, switch opens vault, 3 stars unlock Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(8);
    expect(stage.version).toBe(SCHEMA_VERSION_V2);
    expect(stage.themeId).toBe(THEME.SUNSET);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.seed).toBe(909);

    // Proof 1: Running straight right without flipping switch is blocked by closed 1x2 Gate at x=10
    const blockedSim = createSim(stage);
    for (let t = 0; t < 120; t += 1) {
      stepSim(blockedSim, stage, { p1: INPUT.RIGHT, p2: 0 });
    }
    expect(blockedSim.switchOn).toBe(false);
    expect(blockedSim.players[0]!.x).toBeLessThan(9.3);
    expect(blockedSim.status).toBe('playing');

    // Proof 2: Full deterministic playthrough
    const sim = createSim(stage);
    let sawSwitchClick = false;
    let phase = 0; // 0: jump onto y=6 balcony & hit switch+star1; 1: jump to roof y=5 & get star2; 2: drop left to ground; 3: enter vault -> star3 + crown
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      let mask = 0;

      if (phase === 0) {
        mask = INPUT.RIGHT;
        // Full jump onto y=6 balcony (hold JUMP while ascending)
        if ((p1.grounded && p1.y > 6.5 && p1.x >= 1.0 && p1.x <= 2.4) || (!p1.grounded && p1.vy < 0)) {
          mask |= INPUT.JUMP;
        }
        if (sim.switchOn && sim.coinsCollected >= 1 && p1.grounded && p1.y < 5.5) {
          phase = 1;
        }
      } else if (phase === 1) {
        mask = INPUT.RIGHT;
        // Full jump from y=6 balcony right onto y=5 Vault roof (hold JUMP while ascending)
        if ((p1.grounded && p1.y > 4.5 && p1.x >= 6.4) || (!p1.grounded && p1.vy < 0)) {
          mask |= INPUT.JUMP;
        }
        if (sim.coinsCollected >= 2) {
          phase = 2;
        }
      } else if (phase === 2) {
        // Step left off Vault roof (x=10, y=5), then steer right to drop neatly into courtyard x=8..9 onto ground y=7
        mask = p1.y <= 4.5 ? INPUT.LEFT : INPUT.RIGHT;
        if (p1.grounded && p1.y >= 6.9) {
          phase = 3;
        }
      } else {
        mask = INPUT.RIGHT;
      }

      stepSim(sim, stage, { p1: mask, p2: 0 });
      if (sim.events.some((e) => e.type === 'sfx' && e.sound === 'switchClick')) {
        sawSwitchClick = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawSwitchClick).toBe(true);
    expect(sim.switchOn).toBe(true);
    expect(sim.coinsCollected).toBe(3);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 9 (#10 "Critter Boing"): ↗ Spring -> Critter bounce -> ↖ Spring reaches Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(9);
    expect(stage.version).toBe(SCHEMA_VERSION_V2);
    expect(stage.themeId).toBe(THEME.MEADOW);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.seed).toBe(1010);

    const sim = createSim(stage);
    let sawBoing = false;
    let sawCritterBoop = false;
    let reachedMidBalcony = false;
    let hitLeftSpring = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      const critter = sim.entities.find((e) => e.kind === ACTOR.CRITTER)!;
      let mask = 0;

      if (!reachedMidBalcony) {
        if (p1.x < 5.5) {
          // Run into ↗ Spring at (2,7)
          mask = INPUT.RIGHT;
        } else if (p1.y <= 4.1 && p1.grounded && p1.x >= 10.5) {
          reachedMidBalcony = true;
          mask = INPUT.RIGHT;
        } else if (p1.y < 5.2 && p1.vy < 0 && p1.x >= 9.0) {
          // Rising from critter bounce: steer onto mid balcony (x:11..15, y:5)
          mask = INPUT.RIGHT;
        } else {
          // Chase patrolling critter on runway to bounce onto mid balcony
          mask = p1.x < critter.x - 0.1 ? INPUT.RIGHT : p1.x > critter.x + 0.1 ? INPUT.LEFT : 0;
        }
      } else if (!hitLeftSpring) {
        // Walk right into ↖ Spring at (14,4)
        mask = INPUT.RIGHT;
        if (p1.vx < -5 && p1.vy < -5) {
          hitLeftSpring = true;
        }
      } else {
        // Steer left toward Crown (6,2) on upper balcony (x:4..9, y:3)
        mask = p1.x > 6.2 ? INPUT.LEFT : p1.x < 5.8 ? INPUT.RIGHT : 0;
      }

      stepSim(sim, stage, { p1: mask, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
        if (ev.type === 'sfx' && ev.sound === 'critterBoop') sawCritterBoop = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawBoing).toBe(true);
    expect(sawCritterBoop).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 10 (#11 "Star Bridge"): collecting all 3 left-side stars deploys drawbridges via ALL_STARS -> FLIP_SWITCH and wins within <= 360 ticks', () => {
    const stage = getStarterPackStage(10);
    expect(stage.version).toBe(SCHEMA_VERSION_V2);
    expect(stage.themeId).toBe(THEME.NIGHT);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.seed).toBe(1111);

    const sim = createSim(stage);
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      let mask = 0;

      if (!sim.allStarsFired) {
        if (sim.coinsCollected === 0) {
          // Walk right to Star 1 at (4,7)
          mask = INPUT.RIGHT;
        } else if (sim.coinsCollected === 1) {
          // Full jump up to mid terrace y=6 and grab Star 2 at (2,5)
          mask = p1.x > 2.1 ? INPUT.LEFT : p1.x < 1.9 ? INPUT.RIGHT : 0;
          if ((p1.grounded && p1.y > 5.5) || (!p1.grounded && p1.vy < 0)) {
            mask |= INPUT.JUMP;
          }
        } else {
          // Full jump up to top perch y=4 and grab Star 3 at (1,3)
          mask = p1.x > 1.1 ? INPUT.LEFT : p1.x < 0.9 ? INPUT.RIGHT : 0;
          if ((p1.grounded && p1.y > 3.5) || (!p1.grounded && p1.vy < 0)) {
            mask |= INPUT.JUMP;
          }
        }
      } else {
        // Both drawbridges (5..7,5) and (9..11,4) are now solid! Cross chasm right to Crown (14,3)
        mask = INPUT.RIGHT;
        if (
          (p1.grounded && ((p1.x >= 6.6 && p1.x <= 7.8) || (p1.x >= 10.6 && p1.x <= 11.8))) ||
          (!p1.grounded && p1.vy < 0)
        ) {
          mask |= INPUT.JUMP;
        }
      }

      stepSim(sim, stage, { p1: mask, p2: 0 });
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sim.coinsCollected).toBe(3);
    expect(sim.allStarsFired).toBe(true);
    expect(sim.switchOn).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 11 (#12 "Hold the Bridge"): deterministically winnable in BOTH 2P co-op (hold plate) AND 1P solo (auto-latch) within <= 360 ticks', () => {
    const stage2p = getStarterPackStage(11);
    expect(stage2p.version).toBe(SCHEMA_VERSION_V2);
    expect(stage2p.themeId).toBe(THEME.CANDY);
    expect(stage2p.twoPlayer).toBe(true);
    expect(stage2p.seed).toBe(1212);

    // 1. 2P Co-op playthrough: P2 holds Pressure-Hold plate (3,7) while P1 crosses both deployed drawbridges to Crown (14,5)
    const sim2p = createSim(stage2p);
    expect(sim2p.players.length).toBe(2);
    let saw2pPressureHeld = false;
    let win2pTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim2p.players[0]!;
      const p2 = sim2p.players[1]!;

      // P2 walks onto pressure plate (3,7) and holds still
      const p2Mask = p2.x < 2.95 ? INPUT.RIGHT : p2.x > 3.15 ? INPUT.LEFT : 0;

      // Once bridge is deployed, P1 runs right and hops the 1-tile +1-height gaps at x=8 and x=12
      let p1Mask = 0;
      if (sim2p.switchOn) {
        p1Mask = INPUT.RIGHT;
        if (
          (p1.grounded && ((p1.x >= 6.6 && p1.x <= 7.8) || (p1.x >= 10.6 && p1.x <= 11.8))) ||
          (!p1.grounded && p1.vy < 0)
        ) {
          p1Mask |= INPUT.JUMP;
        }
      }

      stepSim(sim2p, stage2p, { p1: p1Mask, p2: p2Mask });
      if (sim2p.pressureHeld) saw2pPressureHeld = true;
      if (sim2p.status === 'won') {
        win2pTick = sim2p.tick;
        break;
      }
    }

    expect(saw2pPressureHeld).toBe(true);
    expect(sim2p.switchOn).toBe(true);
    expect(sim2p.status).toBe('won');
    expect(win2pTick).toBeGreaterThan(0);
    expect(win2pTick).toBeLessThanOrEqual(360);

    // 2. 1P Solo playthrough ({ ...stage, twoPlayer: false }): P1 steps on plate -> auto-latches -> crosses solo!
    const stage1p = cloneStage(stage2p);
    stage1p.twoPlayer = false;
    const sim1p = createSim(stage1p);
    expect(sim1p.players.length).toBe(1);
    let stayedLatchedAfterStepOff = false;
    let win1pTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim1p.players[0]!;
      let p1Mask: number = INPUT.RIGHT;
      if (
        (p1.grounded && ((p1.x >= 6.6 && p1.x <= 7.8) || (p1.x >= 10.6 && p1.x <= 11.8))) ||
        (!p1.grounded && p1.vy < 0)
      ) {
        p1Mask |= INPUT.JUMP;
      }

      stepSim(sim1p, stage1p, { p1: p1Mask, p2: 0 });
      if (p1.x > 5.0 && sim1p.switchOn && !sim1p.pressureHeld) {
        stayedLatchedAfterStepOff = true;
      }
      if (sim1p.status === 'won') {
        win1pTick = sim1p.tick;
        break;
      }
    }

    expect(stayedLatchedAfterStepOff).toBe(true);
    expect(sim1p.status).toBe('won');
    expect(win1pTick).toBeGreaterThan(0);
    expect(win1pTick).toBeLessThanOrEqual(360);
  });
});

describe('Deterministic playthrough proofs for Winter Special v2.1 levels (STARTER_PACK[12..15], #13..#16)', () => {
  it('Index 12 (#13 "Frost Slide"): chili glide over ice pond + right-arc spring reaches Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(12);
    expect(stage.version).toBe(SCHEMA_VERSION_V3);
    expect(stage.themeId).toBe(THEME.WINTER);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.tiles.includes(TILE.ICE)).toBe(true);

    const sim = createSim(stage);
    let sawSpeed = false;
    let sawBoing = false;
    let sawSkate = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      const mask = p1.x > 14.3 ? INPUT.LEFT : INPUT.RIGHT;
      stepSim(sim, stage, { p1: mask, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'speed') sawSpeed = true;
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
        if (ev.type === 'sfx' && ev.sound === 'skate') sawSkate = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawSpeed).toBe(true);
    expect(sawBoing).toBe(true);
    expect(sawSkate).toBe(true);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 13 (#14 "Cracking Lake"): chili sprint across cracking thin ice & icy spring reaches Crown within <= 360 ticks', () => {
    const stage = getStarterPackStage(13);
    expect(stage.version).toBe(SCHEMA_VERSION_V3);
    expect(stage.themeId).toBe(THEME.WINTER);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.tiles.includes(TILE.ICE)).toBe(true);
    expect(stage.tiles.includes(TILE.CRATE)).toBe(true);

    const sim = createSim(stage);
    let sawSpeed = false;
    let sawCrumble = false;
    let sawBoing = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      let mask: number = p1.x > 14.3 ? INPUT.LEFT : INPUT.RIGHT;
      // Full jump up from y=7 ice onto y=6 finish snowbank at x=12 (hold JUMP while ascending)
      if (
        (p1.grounded && p1.x >= 10.2 && p1.x <= 11.9 && p1.y >= 5.5) ||
        (!p1.grounded && p1.vy < 0 && p1.x >= 10.2 && p1.x <= 12.2)
      ) {
        mask |= INPUT.JUMP;
      }
      stepSim(sim, stage, { p1: mask, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'speed') sawSpeed = true;
        if (ev.type === 'sfx' && ev.sound === 'crumble') sawCrumble = true;
        if (ev.type === 'sfx' && ev.sound === 'boing') sawBoing = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawSpeed).toBe(true);
    expect(sawCrumble).toBe(true);
    expect(sawBoing).toBe(true);
    expect(
      sim.status,
      `Cracking Lake ended at x=${sim.players[0]!.x.toFixed(2)}, y=${sim.players[0]!.y.toFixed(2)}, respawn=${sim.players[0]!.respawnTicks}`,
    ).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 14 (#15 "Freeze the Bridge"): bounces off skating Critter -> flips Switch -> freezes Ice Bridges -> collects all Stars -> wins within <= 360 ticks', () => {
    const stage = getStarterPackStage(14);
    expect(stage.version).toBe(SCHEMA_VERSION_V3);
    expect(stage.themeId).toBe(THEME.WINTER);
    expect(stage.twoPlayer).toBe(false);
    expect(stage.tiles.includes(TILE.ICE)).toBe(true);

    const sim = createSim(stage);
    let sawCritterBoop = false;
    let sawSwitchClick = false;
    let winTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim.players[0]!;
      const critter = sim.entities.find((e) => e.kind === ACTOR.CRITTER)!;
      let mask = 0;

      if (!sim.switchOn) {
        if (p1.y <= 4.3 && p1.grounded) {
          // On Switch terrace y=5 -> walk toward Switch at (4,4)
          mask = p1.x < 3.9 ? INPUT.RIGHT : p1.x > 4.2 ? INPUT.LEFT : 0;
        } else if (p1.y < 5.2 && p1.vy < 0) {
          // Rising from critter boing -> steer onto Switch terrace x:2..6
          mask = p1.x < 4.0 ? INPUT.RIGHT : p1.x > 4.6 ? INPUT.LEFT : 0;
        } else {
          // Intercept skating Critter on ice rink x:3..7
          mask = p1.x < critter.x - 0.15 ? INPUT.RIGHT : p1.x > critter.x + 0.15 ? INPUT.LEFT : 0;
        }
      } else {
        // Ice bridges frozen at (7..8,6) & (10..12,5): run right, grab Star (6,4), hop onto (10..12,5) for Star (11,4) and Crown (14,4)
        mask = INPUT.RIGHT;
        if (
          (p1.grounded && p1.x >= 7.8 && p1.x <= 9.2) ||
          (!p1.grounded && p1.vy < 0 && p1.x >= 7.8 && p1.x <= 10.6)
        ) {
          mask |= INPUT.JUMP;
        }
      }

      stepSim(sim, stage, { p1: mask, p2: 0 });
      for (const ev of sim.events) {
        if (ev.type === 'sfx' && ev.sound === 'critterBoop') sawCritterBoop = true;
        if (ev.type === 'sfx' && ev.sound === 'switchClick') sawSwitchClick = true;
      }
      if (sim.status === 'won') {
        winTick = sim.tick;
        break;
      }
    }

    expect(sawCritterBoop).toBe(true);
    expect(sawSwitchClick).toBe(true);
    expect(sim.switchOn).toBe(true);
    expect(sim.coinsCollected).toBe(2);
    expect(sim.status).toBe('won');
    expect(winTick).toBeGreaterThan(0);
    expect(winTick).toBeLessThanOrEqual(360);
  });

  it('Index 15 (#16 "Sled Buddies"): deterministically winnable in BOTH 2P co-op relay (BOTH_FROGS Crown) AND 1P solo auto-latch within <= 360 ticks', () => {
    const stage2p = getStarterPackStage(15);
    expect(stage2p.version).toBe(SCHEMA_VERSION_V3);
    expect(stage2p.themeId).toBe(THEME.WINTER);
    expect(stage2p.twoPlayer).toBe(true);
    expect(stage2p.tiles.includes(TILE.ICE)).toBe(true);

    // 1. 2P Co-op relay: P2 holds lower pressure plate (9,7) while P1 takes Portal A (14,7) -> Portal B (2,3) -> crosses Ice Bridge (6..8,4) -> holds upper plate (10,3), then P2 teleports & joins P1 at Crown (13,3)!
    const sim2p = createSim(stage2p);
    expect(sim2p.players.length).toBe(2);
    let sawTeleport = false;
    let win2pTick = -1;

    for (let t = 0; t < 360; t += 1) {
      const p1 = sim2p.players[0]!;
      const p2 = sim2p.players[1]!;

      const p1OnUpper = p1.y <= 3.6;
      const p1OnUpperPlate = p1OnUpper && p1.x >= 9.6 && p1.x <= 10.6;
      const p2OnUpper = p2.y <= 3.6;
      const p2CrossedBridge = p2OnUpper && p2.x >= 9.2;

      let p1Mask = 0;
      if (!p1OnUpper) {
        // Sprint right to Portal A at (14,7)
        p1Mask = INPUT.RIGHT;
      } else if (!p2CrossedBridge) {
        // Wait for lower plate to freeze Ice Bridge, cross to upper plate (10,3), and hold it for P2!
        if (p1.x < 5.0 && !sim2p.switchOn) {
          p1Mask = p1.x < 3.6 ? INPUT.RIGHT : p1.x > 4.2 ? INPUT.LEFT : 0;
        } else if (p1.x < 9.95) {
          p1Mask = INPUT.RIGHT;
        } else if (p1.x > 10.2) {
          p1Mask = INPUT.LEFT;
        }
      } else {
        // Both frogs on right glacier -> go to Crown (13,3)
        p1Mask = p1.x < 12.9 ? INPUT.RIGHT : p1.x > 13.2 ? INPUT.LEFT : 0;
      }

      let p2Mask = 0;
      if (!p2OnUpper) {
        if (!p1OnUpperPlate) {
          // Hold lower pressure plate (9,7) until P1 reaches upper plate (10,3)
          p2Mask = p2.x < 8.85 ? INPUT.RIGHT : p2.x > 9.15 ? INPUT.LEFT : 0;
        } else {
          // P1 is holding upper plate -> P2 sprints right to Portal A (14,7)!
          p2Mask = INPUT.RIGHT;
        }
      } else {
        // P2 is on upper glacier -> cross Ice Bridge and join P1 at Crown (13,3)!
        p2Mask = p2.x < 12.9 ? INPUT.RIGHT : p2.x > 13.2 ? INPUT.LEFT : 0;
      }

      stepSim(sim2p, stage2p, { p1: p1Mask, p2: p2Mask });
      if (sim2p.events.some((e) => e.type === 'sfx' && e.sound === 'teleport')) sawTeleport = true;
      if (sim2p.status === 'won') {
        win2pTick = sim2p.tick;
        break;
      }
    }

    expect(sawTeleport).toBe(true);
    expect(sim2p.status).toBe('won');
    expect(win2pTick).toBeGreaterThan(0);
    expect(win2pTick).toBeLessThanOrEqual(360);

    // 2. 1P Solo playthrough: P1 steps on lower plate (9,7) -> auto-latches Ice Bridge -> Portal A -> crosses Ice Bridge -> Crown (13,3)!
    const stage1p = cloneStage(stage2p);
    stage1p.twoPlayer = false;
    const sim1p = createSim(stage1p);
    expect(sim1p.players.length).toBe(1);
    let saw1pSwitchOn = false;
    let win1pTick = -1;

    for (let t = 0; t < 360; t += 1) {
      stepSim(sim1p, stage1p, { p1: INPUT.RIGHT, p2: 0 });
      if (sim1p.switchOn) saw1pSwitchOn = true;
      if (sim1p.status === 'won') {
        win1pTick = sim1p.tick;
        break;
      }
    }

    expect(saw1pSwitchOn).toBe(true);
    expect(sim1p.status).toBe('won');
    expect(win1pTick).toBeGreaterThan(0);
    expect(win1pTick).toBeLessThanOrEqual(360);
  });
});

describe('Distinct P1/P2 jump & boing pitches and ToySynth Wave 3 polish', () => {
  it('emits untouched pitch for P1 and brighter pitch for P2 on jump (1.18) and boing (1.22)', () => {
    const tiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < 16; gx += 1) {
      tiles[tileIndex(gx, 8)] = TILE.GRASS;
    }

    const stage: StageData = {
      version: SCHEMA_VERSION,
      themeId: THEME.MEADOW,
      iconId: 0,
      titleId: 0,
      twoPlayer: true,
      seed: 123,
      tiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 8, gy: 7, param: 0 },
        { kind: ACTOR.SPRING, gx: 4, gy: 7, param: 0 },
        { kind: ACTOR.SPRING, gx: 10, gy: 7, param: 0 },
      ],
      rules: [
        {
          subject: RULE_SUBJECT.FROG,
          trigger: RULE_TRIGGER.SPRING,
          action: RULE_ACTION.BOING,
          enabled: true,
        },
      ],
    };

    // Jump test: both P1 and P2 jump on tick 1
    const jumpSim = createSim(stage);
    stepSim(jumpSim, stage, { p1: INPUT.JUMP, p2: INPUT.JUMP });
    const jumpEvents = jumpSim.events.filter(
      (e): e is Extract<SimEvent, { type: 'sfx' }> => e.type === 'sfx' && e.sound === 'jump',
    );
    expect(jumpEvents.length).toBe(2);
    expect(jumpEvents[0]).toEqual({ type: 'sfx', sound: 'jump' });
    expect('pitch' in jumpEvents[0]!).toBe(false);
    expect(jumpEvents[1]).toEqual({ type: 'sfx', sound: 'jump', pitch: 1.18 });

    // Boing test: both P1 and P2 walk right onto their springs
    const boingSim = createSim(stage);
    let p1Boing: Extract<SimEvent, { type: 'sfx' }> | undefined;
    let p2Boing: Extract<SimEvent, { type: 'sfx' }> | undefined;
    for (let t = 0; t < 40; t += 1) {
      stepSim(boingSim, stage, { p1: INPUT.RIGHT, p2: INPUT.RIGHT });
      for (const ev of boingSim.events) {
        if (ev.type === 'sfx' && ev.sound === 'boing') {
          if (ev.pitch === undefined) p1Boing = ev;
          else p2Boing = ev;
        }
      }
      if (p1Boing && p2Boing) break;
    }
    expect(p1Boing).toEqual({ type: 'sfx', sound: 'boing' });
    expect('pitch' in p1Boing!).toBe(false);
    expect(p2Boing).toEqual({ type: 'sfx', sound: 'boing', pitch: 1.22 });
  });

  it('plays cardFlip, diceRattle, switchClick, critterBoop, and polished win fanfare cleanly on full & minimal AudioContext mocks', () => {
    const newSounds: readonly ToySfxId[] = [
      'cardFlip',
      'diceRattle',
      'switchClick',
      'critterBoop',
      'win',
    ];

    for (const minimal of [false, true]) {
      const env = createMockAudio({ minimal });
      const synth = new ToySynth(env.ctx);
      synth.setMuted(false);

      for (const sfx of newSounds) {
        env.reset();
        expect(() => synth.play(sfx)).not.toThrow();
        expect(env.oscillators.length, `${sfx} (minimal=${minimal}) oscillators`).toBeGreaterThan(0);
        expect(env.gainCreates, `${sfx} (minimal=${minimal}) gains`).toBeGreaterThan(0);
        for (const osc of env.oscillators) {
          expect(osc.connected).toBe(true);
          expect(osc.startedAt).not.toBeNull();
          expect(osc.stoppedAt).not.toBeNull();
          expect(osc.stoppedAt!).toBeGreaterThan(osc.startedAt!);
        }
      }

      // switchClick & critterBoop: 2 oscillators each, 0 buffers on both full and minimal mocks
      env.reset();
      synth.play('switchClick', 1.12);
      expect(env.oscillators.length).toBe(2);
      expect(env.bufferSourceCreates).toBe(0);

      env.reset();
      synth.play('critterBoop', 1.16);
      expect(env.oscillators.length).toBe(2);
      expect(env.bufferSourceCreates).toBe(0);

      if (!minimal) {
        // cardFlip should trigger noise swish + snap oscillator
        env.reset();
        synth.play('cardFlip');
        expect(env.bufferSourceCreates).toBe(1);
        expect(env.oscillators.length).toBe(1);

        // diceRattle should trigger 4 tumbles (2 oscillators each = 8 oscillators)
        env.reset();
        synth.play('diceRattle');
        expect(env.oscillators.length).toBe(8);
      }
    }
  });

  it('plays two simultaneous 2P boing events with 0.025s stagger and distinct pitches', () => {
    const env = createMockAudio();
    const synth = new ToySynth(env.ctx);
    synth.setMuted(false);
    env.reset();

    synth.playEvents([
      { type: 'sfx', sound: 'boing' },
      { type: 'sfx', sound: 'boing', pitch: 1.22 },
      { type: 'sfx', sound: 'boing', pitch: 1.4 }, // 3rd should be capped
    ]);

    // Each boing uses 2 oscillators -> 2 boings = 4 oscillators (never 6)
    expect(env.oscillators.length).toBe(4);
    // First boing starts at t=2.0, second staggered at t=2.025
    expect(env.oscillators[0]?.startedAt).toBeCloseTo(2.0, 5);
    expect(env.oscillators[2]?.startedAt).toBeCloseTo(2.025, 5);
    // Second boing has higher pitch (1.22x)
    expect(env.oscillators[2]!.initialFreq!).toBeCloseTo(
      env.oscillators[0]!.initialFreq! * 1.22,
      2,
    );
  });
});

describe('Built-in Adventure Packs (CURATED_PACKS)', () => {
  it('validates all 4 curated packs, encodes each into PBP1: <= V14-M, and round-trips cleanly', () => {
    expect(CURATED_PACKS.length).toBe(4);
    for (const def of CURATED_PACKS) {
      const stages = getCuratedPackStages(def.id);
      expect(stages.length).toBe(def.stageIndices.length);
      expect(stages.length).toBeGreaterThanOrEqual(2);

      const enc = encodePack({ iconId: def.iconId, titleId: def.titleId, stages });
      expect(enc.ok, `curated pack ${def.id} encodePack`).toBe(true);
      if (!enc.ok) continue;

      expect(enc.fitsCoverQr).toBe(true);
      expect(enc.qrVersion).not.toBeNull();
      expect(enc.qrVersion!).toBeLessThanOrEqual(14);

      const dec = decodePack(enc.qrText);
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        expect(dec.pack.stages.length).toBe(stages.length);
      }
    }
    expect(getCuratedPackStages('unknown-pack')).toEqual([]);
  });
});
