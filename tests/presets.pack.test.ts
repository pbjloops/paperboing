import { describe, expect, it, vi } from 'vitest';
import {
  ACTOR,
  INPUT,
  LIMITS,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION,
  THEME,
  TILE,
  TILE_COUNT,
  tileIndex,
  type SimEvent,
  type SimState,
  type StageData,
} from '../src/core/types';
import { decodeStage, encodeStage } from '../src/core/codec';
import { encodeQrMatrix } from '../src/core/qr';
import { createSim, findSafeSpawn, stepSim } from '../src/core/physics';
import {
  STARTER_PACK,
  STARTER_STAGES,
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

describe('8-Level Starter Pack invariants & QR budgets', () => {
  it('keeps STARTER_STAGES length 3 and byte-identical to STARTER_PACK[0..2]', () => {
    expect(STARTER_STAGES.length).toBe(3);
    expect(STARTER_PACK.length).toBe(8);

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
    expect(getStarterPackStage(-1).titleId).toBe(7);
    expect(getStarterPackStage(8).titleId).toBe(0);
    expect(getStarterPackStage(NaN).titleId).toBe(0);

    const cloned = getStarterPackStage(4);
    cloned.tiles[0] = TILE.SPIKE;
    expect(STARTER_PACK[4]?.tiles[0]).toBe(TILE.EMPTY);
  });

  it('validates metadata, QR V<=7-M round-trip, safe spawns, and 600-tick stability for all 8 stages', () => {
    for (let i = 0; i < STARTER_PACK.length; i += 1) {
      const stage = getStarterPackStage(i);
      expect(stage.version).toBe(SCHEMA_VERSION);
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

      // Safe frog spawns (never inside solid tiles)
      for (const actor of stage.actors) {
        if (actor.kind === ACTOR.FROG1 || actor.kind === ACTOR.FROG2) {
          const safe = findSafeSpawn(stage, actor.gx, actor.gy);
          expect(safe, `starter ${i} frog spawn (${actor.gx},${actor.gy})`).toEqual({
            x: actor.gx,
            y: actor.gy,
          });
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
    expect(sim.status).toBe('won');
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

  it('plays cardFlip, diceRattle, and polished win fanfare cleanly on full & minimal AudioContext mocks', () => {
    const newSounds: readonly ToySfxId[] = ['cardFlip', 'diceRattle', 'win'];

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
