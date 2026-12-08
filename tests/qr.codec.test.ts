import { describe, expect, it } from 'vitest';
import jsQRImport from 'jsqr';
import {
  base45Decode,
  base45Encode,
  crc16Ccitt,
  decodePack,
  decodeStage,
  encodePack,
  encodeStage,
  needsV2Encoding,
  needsV3Encoding,
  resolveWireVersion,
} from '../src/core/codec';
import { encodeQrMatrix, measureQrVersion } from '../src/core/qr';
import {
  CARD_PNG_HEIGHT,
  CARD_PNG_WIDTH,
  convertCanvasToCrayonLineArt,
  renderTradingCardPngCanvas,
} from '../src/qr/cardPng';
import { STARTER_PACK, STARTER_STAGES } from '../src/core/presets';
import {
  ACTOR,
  GRID_H,
  GRID_W,
  LIMITS,
  PACK_LIMITS,
  PACK_QR_PREFIX,
  QR_PREFIX,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION,
  SCHEMA_VERSION_V2,
  SCHEMA_VERSION_V3,
  THEME,
  TILE,
  TILE_COUNT,
  tileIndex,
  type ActorKind,
  type ActorSpawn,
  type CodecErrorCode,
  type IconId,
  type Rule,
  type RuleAction,
  type RuleSubject,
  type RuleTrigger,
  type StageData,
  type StageVersion,
  type TitleId,
} from '../src/core/types';
import { renderQrSvg, renderQrToCanvas, renderQrToRgba } from '../src/qr/cardSvg';
import {
  decodeAnyQrFromImageData,
  decodeQrFromFile,
  decodeQrFromImageData,
  startCameraScan,
} from '../src/qr/scanner';
import { encodeCameraUrl } from '../src/qr/urlCodec';

type JsQrFn = typeof jsQRImport;
const jsQR: JsQrFn =
  typeof jsQRImport === 'function'
    ? jsQRImport
    : (jsQRImport as unknown as { default: JsQrFn }).default;

function asciiBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i);
  }
  return out;
}

/** Deterministic Mulberry32 PRNG for reproducible fuzzing (zero Math.random). */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeStarterStage(): StageData {
  const tiles = new Uint8Array(TILE_COUNT);
  for (let gx = 0; gx < GRID_W; gx++) {
    tiles[tileIndex(gx, 8)] = TILE.GRASS;
    tiles[tileIndex(gx, 9)] = TILE.DIRT;
  }
  tiles[tileIndex(6, 6)] = TILE.GRASS;
  tiles[tileIndex(7, 6)] = TILE.GRASS;
  tiles[tileIndex(8, 6)] = TILE.GRASS;
  tiles[tileIndex(12, 4)] = TILE.GRASS;
  tiles[tileIndex(13, 4)] = TILE.GRASS;

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.MEADOW,
    iconId: 1,
    titleId: 0,
    twoPlayer: false,
    seed: 1337,
    tiles,
    actors: [
      { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
      { kind: ACTOR.SPRING, gx: 5, gy: 7, param: 2 },
      { kind: ACTOR.STAR, gx: 7, gy: 5, param: 0 },
      { kind: ACTOR.CROWN, gx: 12, gy: 3, param: 0 },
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
    ],
  };
}

function makeRichStage(rng: () => number, targetRuns: number, actorCount: number, ruleCount: number): StageData {
  const tiles = new Uint8Array(TILE_COUNT);
  // Create approximately `targetRuns` RLE bytes by alternating single cells then filling remainder
  const singleCells = Math.min(TILE_COUNT, Math.max(0, targetRuns - 5));
  for (let i = 0; i < singleCells; i++) {
    tiles[i] = (i % 7) + 1;
  }
  tiles.fill(0, singleCells, TILE_COUNT);

  const actors: ActorSpawn[] = [];
  for (let i = 0; i < actorCount; i++) {
    actors.push({
      kind: (i % 10) as ActorKind,
      gx: Math.floor(rng() * GRID_W),
      gy: Math.floor(rng() * GRID_H),
      param: Math.floor(rng() * 16),
    });
  }

  const rules: Rule[] = [];
  for (let i = 0; i < ruleCount; i++) {
    rules.push({
      subject: (i % 2) as RuleSubject,
      trigger: (i % 8) as RuleTrigger,
      action: (i % 7) as RuleAction,
      enabled: i % 3 !== 0,
    });
  }

  return {
    version: SCHEMA_VERSION,
    themeId: (Math.floor(rng() * 4) as 0 | 1 | 2 | 3),
    iconId: (Math.floor(rng() * 8) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7),
    titleId: (Math.floor(rng() * 8) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7),
    twoPlayer: rng() > 0.5,
    seed: Math.floor(rng() * 65536),
    tiles,
    actors,
    rules,
  };
}

function makeWorstCaseNoiseStage(): StageData {
  const rng = makeRng(0xdeadbeef);
  const tiles = new Uint8Array(TILE_COUNT);
  // Every adjacent cell differs -> 160 RLE runs -> forces 80-byte nibble pack
  for (let i = 0; i < TILE_COUNT; i++) {
    let t = Math.floor(rng() * 8);
    if (i > 0 && t === tiles[i - 1]) {
      t = (t + 1) % 8;
    }
    tiles[i] = t;
  }

  const actors: ActorSpawn[] = [];
  for (let i = 0; i < LIMITS.MAX_ACTORS; i++) {
    actors.push({
      kind: (i % 10) as ActorKind,
      gx: i % GRID_W,
      gy: i % GRID_H,
      param: (i * 3) % 16,
    });
  }

  const rules: Rule[] = [];
  for (let i = 0; i < LIMITS.MAX_RULES; i++) {
    rules.push({
      subject: (i % 2) as RuleSubject,
      trigger: (i % 8) as RuleTrigger,
      action: (i % 7) as RuleAction,
      enabled: (i & 1) === 0,
    });
  }

  return {
    version: SCHEMA_VERSION,
    themeId: THEME.CANDY,
    iconId: 7,
    titleId: 5,
    twoPlayer: true,
    seed: 65535,
    tiles,
    actors,
    rules,
  };
}

function wrapRawWithCrc(body: Uint8Array): string {
  const full = new Uint8Array(body.length + 2);
  full.set(body, 0);
  const crc = crc16Ccitt(body);
  full[body.length] = (crc >>> 8) & 0xff;
  full[body.length + 1] = crc & 0xff;
  return QR_PREFIX + base45Encode(full);
}

function expectStagesEqual(actual: StageData, expected: StageData): void {
  expect(actual.version).toBe(expected.version);
  expect(actual.themeId).toBe(expected.themeId);
  expect(actual.iconId).toBe(expected.iconId);
  expect(actual.titleId).toBe(expected.titleId);
  expect(actual.twoPlayer).toBe(expected.twoPlayer);
  expect(actual.locked).toBe(expected.locked);
  expect('locked' in actual).toBe(expected.locked === true);
  expect(actual.seed).toBe(expected.seed);
  expect(Array.from(actual.tiles)).toEqual(Array.from(expected.tiles));
  expect(actual.actors).toEqual(expected.actors);
  expect(actual.rules).toEqual(expected.rules);
}

describe('CRC16-CCITT & RFC 9285 Base45', () => {
  it('matches the standard CRC16-CCITT check vector "123456789" -> 0x29B1', () => {
    expect(crc16Ccitt(asciiBytes('123456789'))).toBe(0x29b1);
    expect(crc16Ccitt(new Uint8Array(0))).toBe(0xffff);
  });

  it('matches RFC 9285 Section 4 test vectors', () => {
    expect(base45Encode(asciiBytes('AB'))).toBe('BB8');
    expect(base45Encode(asciiBytes('Hello!!'))).toBe('%69 VD92EX0');
    expect(base45Encode(asciiBytes('base-45'))).toBe('UJCLQE7W581');
    expect(base45Encode(asciiBytes('ietf!'))).toBe('QED8WEX0');

    expect(Array.from(base45Decode('BB8')!)).toEqual(Array.from(asciiBytes('AB')));
    expect(Array.from(base45Decode('%69 VD92EX0')!)).toEqual(Array.from(asciiBytes('Hello!!')));
    expect(Array.from(base45Decode('UJCLQE7W581')!)).toEqual(Array.from(asciiBytes('base-45')));
    expect(Array.from(base45Decode('QED8WEX0')!)).toEqual(Array.from(asciiBytes('ietf!')));
  });

  it('handles Base45 binary edge cases and rejects invalid/overflow strings', () => {
    expect(base45Encode(new Uint8Array(0))).toBe('');
    expect(Array.from(base45Decode('')!)).toEqual([]);

    const edgeCases = [
      new Uint8Array([0]),
      new Uint8Array([255]),
      new Uint8Array([0, 0]),
      new Uint8Array([255, 255]),
      new Uint8Array([0, 255, 128]),
      Uint8Array.from({ length: 256 }, (_, i) => i),
    ];
    for (const buf of edgeCases) {
      const enc = base45Encode(buf);
      const dec = base45Decode(enc);
      expect(dec).not.toBeNull();
      expect(Array.from(dec!)).toEqual(Array.from(buf));
    }

    // Valid exact max boundaries: 65535 = 15 + 16*45 + 32*2025 = "FGW", 255 = 30 + 5*45 = "U5"
    expect(Array.from(base45Decode('FGW')!)).toEqual([255, 255]);
    expect(Array.from(base45Decode('U5')!)).toEqual([255]);

    // Invalid overflow boundaries: 65536 = "GGW", 256 = "V5", max ":::"
    expect(base45Decode('GGW')).toBeNull();
    expect(base45Decode('F$W')).toBeNull();
    expect(base45Decode('V5')).toBeNull();
    expect(base45Decode(':::')).toBeNull();
    expect(base45Decode('::')).toBeNull();

    // Invalid 1-char tail & invalid charset
    expect(base45Decode('A')).toBeNull();
    expect(base45Decode('BB8X')).toBeNull();
    expect(base45Decode('bb8')).toBeNull();
    expect(base45Decode('BB!')).toBeNull();
    expect(base45Decode('BB\n')).toBeNull();
    expect(base45Decode('Ü00')).toBeNull();
  });
});

describe('PaperBoing Binary v1 Stage Codec & Budget Limits', () => {
  it('round-trips a starter stage well within starter QR target (<= 160 chars)', () => {
    const stage = makeStarterStage();
    const enc = encodeStage(stage);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    expect(enc.qrText.startsWith(QR_PREFIX)).toBe(true);
    expect(enc.byteLength).toBeLessThanOrEqual(104);
    expect(enc.qrChars).toBeLessThanOrEqual(LIMITS.STARTER_TARGET_CHARS);
    expect((enc.rawBytes[2]! & 0x20) !== 0).toBe(true); // tileRle flag = 1

    const dec = decodeStage(`  ${enc.qrText}\n`);
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;

    expect(dec.rawBytes).toBe(enc.byteLength);
    expect(dec.qrChars).toBe(enc.qrChars);
    expectStagesEqual(dec.stage, stage);
  });

  it('meets hard mathematical worst-case ceiling (<= 144 B / <= 220 QR chars -> QR V8-M)', () => {
    const worst = makeWorstCaseNoiseStage();
    const enc = encodeStage(worst);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    // 5 header + 80 nibble tiles + (1 + 32) actors + 24 rules + 2 CRC = 144 raw bytes
    expect(enc.byteLength).toBe(144);
    expect(enc.byteLength).toBeLessThanOrEqual(LIMITS.MAX_RAW_BYTES);
    // 4 prefix + 216 Base45 = 220 QR chars (<= 221 V8-M Alphanumeric cap)
    expect(enc.qrChars).toBe(220);
    expect(enc.qrChars).toBeLessThanOrEqual(LIMITS.MAX_QR_CHARS);
    expect((enc.rawBytes[2]! & 0x20) === 0).toBe(true); // tileRle flag = 0 (nibble pack)

    const matrix = encodeQrMatrix(enc.qrText);
    expect(matrix.version).toBe(8);
    expect(matrix.size).toBe(49);

    const dec = decodeStage(enc.qrText);
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;
    expectStagesEqual(dec.stage, worst);
  });

  it('selects RLE when < 80 bytes and Nibble Pack when RLE >= 80 bytes', () => {
    const tiles79 = new Uint8Array(TILE_COUNT);
    // 78 runs of length 2 (=156 cells) + 1 run of length 4 (=4 cells) -> 79 RLE bytes
    for (let i = 0; i < 156; i++) {
      tiles79[i] = Math.floor(i / 2) % 2;
    }
    tiles79.fill(3, 156, 160);

    const stage79: StageData = { ...makeStarterStage(), tiles: tiles79, actors: [], rules: [] };
    const enc79 = encodeStage(stage79);
    expect(enc79.ok).toBe(true);
    if (enc79.ok) {
      expect((enc79.rawBytes[2]! & 0x20) !== 0).toBe(true); // RLE (79 < 80)
      expect(enc79.byteLength).toBe(5 + 79 + 1 + 2);
      const dec = decodeStage(enc79.qrText);
      expect(dec.ok).toBe(true);
      if (dec.ok) expectStagesEqual(dec.stage, stage79);
    }

    const tiles80 = new Uint8Array(TILE_COUNT);
    // 80 runs of length 2 (=160 cells) -> 80 RLE bytes -> picks nibble pack (80 B)
    for (let i = 0; i < 160; i++) {
      tiles80[i] = Math.floor(i / 2) % 2;
    }
    const stage80: StageData = { ...makeStarterStage(), tiles: tiles80, actors: [], rules: [] };
    const enc80 = encodeStage(stage80);
    expect(enc80.ok).toBe(true);
    if (enc80.ok) {
      expect((enc80.rawBytes[2]! & 0x20) === 0).toBe(true); // Nibble pack
      expect(enc80.byteLength).toBe(5 + 80 + 1 + 2);
      const dec = decodeStage(enc80.qrText);
      expect(dec.ok).toBe(true);
      if (dec.ok) expectStagesEqual(dec.stage, stage80);
    }
  });

  it('rejects out-of-range inputs cleanly in encodeStage', () => {
    const base = makeStarterStage();

    const tooManyActors = {
      ...base,
      actors: Array.from({ length: 17 }, () => ({ kind: ACTOR.STAR, gx: 1, gy: 1, param: 0 })),
    };
    expect(encodeStage(tooManyActors)).toEqual({ ok: false, code: 'TOO_LARGE' });

    const tooManyRules = {
      ...base,
      rules: Array.from({ length: 13 }, () => ({
        subject: RULE_SUBJECT.FROG,
        trigger: RULE_TRIGGER.STAR,
        action: RULE_ACTION.BOING,
        enabled: true,
      })),
    };
    expect(encodeStage(tooManyRules)).toEqual({ ok: false, code: 'TOO_LARGE' });

    const badVerZero = { ...base, version: 0 as unknown as StageVersion };
    expect(encodeStage(badVerZero)).toEqual({ ok: false, code: 'UNSUPPORTED_VERSION' });

    const badVerFour = { ...base, version: 4 as unknown as StageVersion };
    expect(encodeStage(badVerFour)).toEqual({ ok: false, code: 'UNSUPPORTED_VERSION' });

    const badLocked = { ...base, locked: 'yes' as unknown as boolean };
    expect(encodeStage(badLocked)).toEqual({ ok: false, code: 'INVALID_DATA' });

    const badTile = { ...base, tiles: new Uint8Array(TILE_COUNT).fill(9) };
    expect(encodeStage(badTile)).toEqual({ ok: false, code: 'INVALID_DATA' });

    const badActorKind = {
      ...base,
      actors: [{ kind: 13 as ActorKind, gx: 0, gy: 0, param: 0 }],
    };
    expect(encodeStage(badActorKind)).toEqual({ ok: false, code: 'INVALID_DATA' });

    const badActorGy = {
      ...base,
      actors: [{ kind: ACTOR.FROG1, gx: 0, gy: 10, param: 0 }],
    };
    expect(encodeStage(badActorGy)).toEqual({ ok: false, code: 'INVALID_DATA' });
  });

  it('Smart Emitter emits wire v1 for v1-only stages (even with version: 2) and auto-emits v2 for every v2 feature & locked: true', () => {
    const v1OnlyWithV2Meta: StageData = {
      ...makeStarterStage(),
      version: SCHEMA_VERSION_V2,
      // SPRING.param=1/2 & CROWN.param=1 are v1-compatible!
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.SPRING, gx: 5, gy: 7, param: 1 },
        { kind: ACTOR.CROWN, gx: 12, gy: 3, param: 1 },
      ],
    };
    expect(needsV2Encoding(v1OnlyWithV2Meta)).toBe(false);
    const encV1 = encodeStage(v1OnlyWithV2Meta);
    expect(encV1.ok).toBe(true);
    if (encV1.ok) {
      expect((encV1.rawBytes[0]! >>> 4) & 0x0f).toBe(SCHEMA_VERSION);
      const dec = decodeStage(encV1.qrText);
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        expect(dec.stage.version).toBe(SCHEMA_VERSION);
        expect('locked' in dec.stage).toBe(false);
      }
    }

    // locked: false still emits v1 and omits locked
    const unlockedFalse: StageData = { ...makeStarterStage(), locked: false };
    expect(needsV2Encoding(unlockedFalse)).toBe(false);
    const encUnlocked = encodeStage(unlockedFalse);
    expect(encUnlocked.ok).toBe(true);
    if (encUnlocked.ok) {
      expect((encUnlocked.rawBytes[0]! >>> 4) & 0x0f).toBe(SCHEMA_VERSION);
      expect((encUnlocked.rawBytes[2]! & 0x40) === 0).toBe(true);
    }

    // Every individual v2 trigger feature auto-selects wire v2
    const v2Triggers: Array<{ label: string; stage: StageData }> = [
      {
        label: 'iconId >= 8',
        stage: { ...makeStarterStage(), version: SCHEMA_VERSION_V2, iconId: 8 },
      },
      {
        label: 'titleId >= 8',
        stage: { ...makeStarterStage(), version: SCHEMA_VERSION_V2, titleId: 15 },
      },
      {
        label: 'ACTOR.SWITCH (10)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V2,
          actors: [...makeStarterStage().actors, { kind: ACTOR.SWITCH, gx: 3, gy: 7, param: 1 }],
        },
      },
      {
        label: 'ACTOR.GATE (11)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V2,
          actors: [...makeStarterStage().actors, { kind: ACTOR.GATE, gx: 8, gy: 7, param: 12 }],
        },
      },
      {
        label: 'ACTOR.CRITTER (12)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V2,
          actors: [...makeStarterStage().actors, { kind: ACTOR.CRITTER, gx: 6, gy: 7, param: 5 }],
        },
      },
      {
        label: 'RULE_TRIGGER.SWITCH (8)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V2,
          rules: [
            ...makeStarterStage().rules,
            {
              subject: RULE_SUBJECT.FROG,
              trigger: RULE_TRIGGER.SWITCH,
              action: RULE_ACTION.BOING,
              enabled: true,
            },
          ],
        },
      },
      {
        label: 'RULE_TRIGGER.ALL_STARS (9)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V2,
          rules: [
            ...makeStarterStage().rules,
            {
              subject: RULE_SUBJECT.FROG,
              trigger: RULE_TRIGGER.ALL_STARS,
              action: RULE_ACTION.CONFETTI_WIN,
              enabled: true,
            },
          ],
        },
      },
      {
        label: 'RULE_TRIGGER.CRITTER (10)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V2,
          rules: [
            ...makeStarterStage().rules,
            {
              subject: RULE_SUBJECT.FROG,
              trigger: RULE_TRIGGER.CRITTER,
              action: RULE_ACTION.BOING,
              enabled: true,
            },
          ],
        },
      },
      {
        label: 'RULE_ACTION.FLIP_SWITCH (7)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V2,
          rules: [
            ...makeStarterStage().rules,
            {
              subject: RULE_SUBJECT.FROG,
              trigger: RULE_TRIGGER.STAR,
              action: RULE_ACTION.FLIP_SWITCH,
              enabled: true,
            },
          ],
        },
      },
      {
        label: 'locked: true',
        stage: { ...makeStarterStage(), version: SCHEMA_VERSION_V2, locked: true },
      },
    ];

    for (const { label, stage } of v2Triggers) {
      expect(needsV2Encoding(stage), `${label} needsV2Encoding`).toBe(true);
      const enc = encodeStage(stage);
      expect(enc.ok, `${label} encodeStage`).toBe(true);
      if (!enc.ok) continue;
      expect((enc.rawBytes[0]! >>> 4) & 0x0f, `${label} wireVersion`).toBe(SCHEMA_VERSION_V2);
      const dec = decodeStage(enc.qrText);
      expect(dec.ok, `${label} decodeStage`).toBe(true);
      if (!dec.ok) continue;
      expectStagesEqual(dec.stage, stage);
    }

    // Worst-case 144B / 220-char v2 stage (full v2 enums + locked: true) -> QR V8-M round-trip
    const worstV1 = makeWorstCaseNoiseStage();
    const worstV2: StageData = {
      ...worstV1,
      version: SCHEMA_VERSION_V2,
      iconId: 15 as IconId,
      titleId: 15 as TitleId,
      locked: true,
      actors: worstV1.actors.map((a, i) => ({ ...a, kind: (i % 13) as ActorKind })),
      rules: worstV1.rules.map((r, i) => ({
        ...r,
        trigger: (i % 11) as RuleTrigger,
        action: (i % 8) as RuleAction,
      })),
    };
    const encWorstV2 = encodeStage(worstV2);
    expect(encWorstV2.ok).toBe(true);
    if (encWorstV2.ok) {
      expect(encWorstV2.byteLength).toBe(144);
      expect(encWorstV2.qrChars).toBe(220);
      expect((encWorstV2.rawBytes[0]! >>> 4) & 0x0f).toBe(SCHEMA_VERSION_V2);
      expect((encWorstV2.rawBytes[2]! & 0x40) !== 0).toBe(true); // flags bit 2 = locked
      const matrix = encodeQrMatrix(encWorstV2.qrText);
      expect(matrix.version).toBe(8);
      const decWorstV2 = decodeStage(encWorstV2.qrText);
      expect(decWorstV2.ok).toBe(true);
      if (decWorstV2.ok) {
        expectStagesEqual(decWorstV2.stage, worstV2);
      }
    }
  });

  it('Smart Emitter emits wire v3 (4-bit tile | 4-bit run RLE) ONLY for Winter/Ice/IceTrigger stages and preserves v1/v2 byte-identity', () => {
    // 1. Classic v1 and v2 stages with version=3 metadata MUST still auto-downgrade to v1 / v2 (byte-identical)
    const classicV1 = STARTER_PACK[0]!;
    const classicV1WithV3Meta: StageData = { ...classicV1, version: SCHEMA_VERSION_V3 };
    expect(needsV3Encoding(classicV1WithV3Meta)).toBe(false);
    expect(resolveWireVersion(classicV1WithV3Meta)).toBe(SCHEMA_VERSION);
    const encV1A = encodeStage(classicV1);
    const encV1B = encodeStage(classicV1WithV3Meta);
    expect(encV1A.ok && encV1B.ok).toBe(true);
    if (encV1A.ok && encV1B.ok) {
      expect(encV1B.qrText).toBe(encV1A.qrText);
      expect(Array.from(encV1B.rawBytes)).toEqual(Array.from(encV1A.rawBytes));
    }

    const classicV2 = STARTER_PACK[8]!;
    const classicV2WithV3Meta: StageData = { ...classicV2, version: SCHEMA_VERSION_V3 };
    expect(needsV3Encoding(classicV2WithV3Meta)).toBe(false);
    expect(resolveWireVersion(classicV2WithV3Meta)).toBe(SCHEMA_VERSION_V2);
    const encV2A = encodeStage(classicV2);
    const encV2B = encodeStage(classicV2WithV3Meta);
    expect(encV2A.ok && encV2B.ok).toBe(true);
    if (encV2A.ok && encV2B.ok) {
      expect(encV2B.qrText).toBe(encV2A.qrText);
      expect(Array.from(encV2B.rawBytes)).toEqual(Array.from(encV2A.rawBytes));
    }

    // 2. Every individual v3 trigger feature auto-selects wire v3 (same PB1: prefix)
    const iceTiles = new Uint8Array(makeStarterStage().tiles);
    iceTiles[tileIndex(5, 8)] = TILE.ICE;
    const v3Triggers: Array<{ label: string; stage: StageData }> = [
      {
        label: 'THEME.WINTER (4)',
        stage: { ...makeStarterStage(), version: SCHEMA_VERSION_V3, themeId: THEME.WINTER },
      },
      {
        label: 'TILE.ICE (8)',
        stage: { ...makeStarterStage(), version: SCHEMA_VERSION_V3, tiles: iceTiles },
      },
      {
        label: 'RULE_TRIGGER.ICE (11)',
        stage: {
          ...makeStarterStage(),
          version: SCHEMA_VERSION_V3,
          rules: [
            ...makeStarterStage().rules,
            {
              subject: RULE_SUBJECT.FROG,
              trigger: RULE_TRIGGER.ICE,
              action: RULE_ACTION.SPEED_BURST,
              enabled: true,
            },
          ],
        },
      },
    ];

    for (const { label, stage } of v3Triggers) {
      expect(needsV3Encoding(stage), `${label} needsV3Encoding`).toBe(true);
      expect(resolveWireVersion(stage), `${label} resolveWireVersion`).toBe(SCHEMA_VERSION_V3);
      const enc = encodeStage(stage);
      expect(enc.ok, `${label} encodeStage`).toBe(true);
      if (!enc.ok) continue;
      expect(enc.qrText.startsWith(QR_PREFIX)).toBe(true);
      expect((enc.rawBytes[0]! >>> 4) & 0x0f, `${label} wireVersion`).toBe(SCHEMA_VERSION_V3);
      // Byte 2 reserved flag bit 0x08 (bit 7 of byte 2 = 0x80) MUST remain 0
      expect((enc.rawBytes[2]! & 0x80) === 0, `${label} reserved bit 0x08 clear`).toBe(true);
      const dec = decodeStage(enc.qrText);
      expect(dec.ok, `${label} decodeStage`).toBe(true);
      if (!dec.ok) continue;
      expectStagesEqual(dec.stage, stage);
    }

    // 3. Worst-case 144B / 220-char v3 stage (noisy tiles including TILE.ICE, THEME.WINTER, RULE_TRIGGER.ICE, locked: true) -> nibble fallback & QR V8-M
    const worstV1 = makeWorstCaseNoiseStage();
    const worstV3Tiles = new Uint8Array(TILE_COUNT);
    for (let i = 0; i < TILE_COUNT; i++) {
      worstV3Tiles[i] = i % 2 === 0 ? TILE.ICE : ((i % 8) as number);
    }
    const worstV3: StageData = {
      ...worstV1,
      version: SCHEMA_VERSION_V3,
      themeId: THEME.WINTER,
      iconId: 15 as IconId,
      titleId: 15 as TitleId,
      locked: true,
      tiles: worstV3Tiles,
      actors: worstV1.actors.map((a, i) => ({ ...a, kind: (i % 13) as ActorKind })),
      rules: worstV1.rules.map((r, i) => ({
        ...r,
        trigger: (i % 12) as RuleTrigger,
        action: (i % 8) as RuleAction,
      })),
    };
    const encWorstV3 = encodeStage(worstV3);
    expect(encWorstV3.ok).toBe(true);
    if (encWorstV3.ok) {
      expect(encWorstV3.byteLength).toBe(144);
      expect(encWorstV3.qrChars).toBe(220);
      expect((encWorstV3.rawBytes[0]! >>> 4) & 0x0f).toBe(SCHEMA_VERSION_V3);
      expect((encWorstV3.rawBytes[2]! & 0x20) === 0).toBe(true); // nibble fallback
      expect((encWorstV3.rawBytes[2]! & 0x40) !== 0).toBe(true); // locked flag
      expect((encWorstV3.rawBytes[2]! & 0x80) === 0).toBe(true); // reserved bit 0x08 untouched
      const matrix = encodeQrMatrix(encWorstV3.qrText);
      expect(matrix.version).toBe(8);
      const decWorstV3 = decodeStage(encWorstV3.qrText);
      expect(decWorstV3.ok).toBe(true);
      if (decWorstV3.ok) {
        expectStagesEqual(decWorstV3.stage, worstV3);
      }
    }
  });
});

describe('Frozen v0.1 Golden PB1: Backwards Compatibility Fixtures', () => {
  const V01_GOLDEN_FIXTURES = [
    {
      index: 0,
      name: 'Spring Crown',
      expectedBytes: 42,
      expectedChars: 67,
      expectedVersion: 4,
      qrText: 'PB1:112 O4CZC--3 J4M60Q60*Q8Y49N00812-24488676F8GW9I800A60FD00+0JPV',
    },
    {
      index: 1,
      name: 'Chili Dash',
      expectedBytes: 49,
      expectedChars: 78,
      expectedVersion: 4,
      qrText: 'PB1:4728 4%OP2.3F81%0098D321CEPN01NZ2-Z0B$4SYAU EG%IX/G$.ST25R49P01Y5BU6D%13S1',
    },
    {
      index: 2,
      name: 'Portal Buddies',
      expectedBytes: 54,
      expectedChars: 85,
      expectedVersion: 4,
      qrText:
        'PB1:Z12A$63/5G-3MVSY$S7-1+00OW8$49N00+12C3438C.7EP4658AY54%76Z88VT00+0B72800/H0FD0XOU',
    },
  ] as const;

  for (const fixture of V01_GOLDEN_FIXTURES) {
    it(`decodes v0.1 Golden "${fixture.name}", re-encodes bit-identically, and round-trips QR V${fixture.expectedVersion}-M`, () => {
      expect(fixture.qrText.length).toBe(fixture.expectedChars);

      const decoded = decodeStage(fixture.qrText);
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) return;

      expect(decoded.rawBytes).toBe(fixture.expectedBytes);
      expect(decoded.qrChars).toBe(fixture.expectedChars);

      // Exact match against current built-in starter stage
      const starter = STARTER_STAGES[fixture.index];
      expect(starter).toBeDefined();
      if (starter) {
        expectStagesEqual(decoded.stage, starter);
      }

      // Bit-identical re-encode backwards compatibility
      const reencoded = encodeStage(decoded.stage);
      expect(reencoded.ok).toBe(true);
      if (!reencoded.ok) return;
      expect(reencoded.qrText).toBe(fixture.qrText);
      expect(reencoded.byteLength).toBe(fixture.expectedBytes);
      expect(reencoded.qrChars).toBe(fixture.expectedChars);

      // QR ECC M Alphanumeric matrix & pixel-level jsQR scan round-trip
      const matrix = encodeQrMatrix(fixture.qrText);
      expect(matrix.version).toBe(fixture.expectedVersion);
      expect(matrix.size).toBe(17 + 4 * fixture.expectedVersion);

      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
      const scan = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
      expect(scan.ok).toBe(true);
      if (!scan.ok) return;
      expect(scan.qrText).toBe(fixture.qrText);
      expectStagesEqual(scan.stage, decoded.stage);
    });
  }
});

describe('Wave 4B + Winter 16-Level Starter Pack QR & Camera Link Round-Trip Audit', () => {
  it('encodes all 16 STARTER_PACK levels <= 160 QR chars (Winter <= 120, V<=7-M) and round-trips both Offline & Camera Link QR', () => {
    expect(STARTER_PACK.length).toBe(16);
    const sampleBase = 'https://paperboing.example/play/';

    for (let i = 0; i < STARTER_PACK.length; i++) {
      const stage = STARTER_PACK[i]!;
      const enc = encodeStage(stage);
      expect(enc.ok, `STARTER_PACK[${i}] encodeStage`).toBe(true);
      if (!enc.ok) continue;

      expect(enc.qrChars, `STARTER_PACK[${i}] <= 160 QR chars`).toBeLessThanOrEqual(
        LIMITS.STARTER_TARGET_CHARS,
      );
      if (i >= 12) {
        expect(enc.qrChars, `Winter STARTER_PACK[${i}] <= 120 QR chars`).toBeLessThanOrEqual(120);
      }
      expect((enc.rawBytes[0]! >>> 4) & 0x0f, `STARTER_PACK[${i}] wireVersion`).toBe(
        i < 8 ? SCHEMA_VERSION : i < 12 ? SCHEMA_VERSION_V2 : SCHEMA_VERSION_V3,
      );

      // 1. Pure Offline PB1: Alphanumeric QR V<=7-M -> RGBA -> decodeQrFromImageData
      const offlineMatrix = encodeQrMatrix(enc.qrText);
      expect(offlineMatrix.version, `STARTER_PACK[${i}] offline V<=7-M`).toBeLessThanOrEqual(7);
      const offlineRgba = renderQrToRgba(offlineMatrix, { quietZone: 4, scale: 5 });
      const offlineScan = decodeQrFromImageData(
        offlineRgba.data,
        offlineRgba.width,
        offlineRgba.height,
      );
      expect(offlineScan.ok, `STARTER_PACK[${i}] offline scan`).toBe(true);
      if (offlineScan.ok) {
        expect(offlineScan.qrText).toBe(enc.qrText);
        expectStagesEqual(offlineScan.stage, stage);
      }

      // 2. Camera Link URL-wrapped QR -> RGBA -> decodeQrFromImageData -> canonical raw PB1:
      const camRes = encodeCameraUrl(enc.qrText, sampleBase);
      expect(camRes.ok, `STARTER_PACK[${i}] encodeCameraUrl`).toBe(true);
      if (!camRes.ok) continue;
      expect(camRes.url.startsWith(`${sampleBase}#PB1:`)).toBe(true);

      const camMatrix = encodeQrMatrix(camRes.url);
      expect(camMatrix.version, `STARTER_PACK[${i}] camera link V<=10-M`).toBeLessThanOrEqual(10);
      const camRgba = renderQrToRgba(camMatrix, { quietZone: 4, scale: 5 });
      const camScan = decodeQrFromImageData(camRgba.data, camRgba.width, camRgba.height);
      expect(camScan.ok, `STARTER_PACK[${i}] camera link scan`).toBe(true);
      if (camScan.ok) {
        expect(camScan.qrText).toBe(enc.qrText);
        expectStagesEqual(camScan.stage, stage);
      }
    }
  });
});

describe('Pure-TS ISO/IEC 18004 QR Encoder (ECC M, V1..V10) verified by jsqr', () => {
  it('encodes and decodes EVERY version V1-M through V10-M bit-for-bit in Alphanumeric mode', () => {
    // Exact Alphanumeric capacities for V1-M .. V10-M:
    // V1:20, V2:38, V3:61, V4:90, V5:122, V6:154, V7:178, V8:221, V9:262, V10:311
    const alnumChars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
    const versionTargets: Array<{ version: number; length: number }> = [
      { version: 1, length: 20 },
      { version: 2, length: 38 },
      { version: 3, length: 61 },
      { version: 4, length: 90 },
      { version: 5, length: 122 },
      { version: 6, length: 154 },
      { version: 7, length: 178 },
      { version: 8, length: 221 },
      { version: 9, length: 262 },
      { version: 10, length: 311 },
    ];

    for (const { version, length } of versionTargets) {
      let text = 'PB1:';
      while (text.length < length) {
        text += alnumChars[(text.length * 7 + version * 13) % alnumChars.length]!;
      }

      const matrix = encodeQrMatrix(text);
      expect(matrix.version).toBe(version);
      expect(matrix.size).toBe(17 + 4 * version);
      expect(matrix.modules.length).toBe(matrix.size * matrix.size);

      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 4 });
      const decoded = jsQR(rgba.data, rgba.width, rgba.height, { inversionAttempts: 'dontInvert' });
      expect(decoded).not.toBeNull();
      expect(decoded!.version).toBe(version);
      expect(decoded!.data).toBe(text);
    }
  });

  it('supports UTF-8 Byte mode fallback and rejects > V10-M payloads', () => {
    const text = 'PaperBoing: Froesche & Spielkarten! 123';
    const matrix = encodeQrMatrix(text);
    expect(matrix.version).toBeGreaterThanOrEqual(2);
    const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
    const decoded = jsQR(rgba.data, rgba.width, rgba.height);
    expect(decoded).not.toBeNull();
    expect(decoded!.data).toBe(text);

    expect(() => encodeQrMatrix('A'.repeat(312))).toThrow(RangeError);
  });

  it('measureQrVersion reports V1..V8-M (<=1232 bits), V9..V10-M (1233..1728 bits), and null (>1728 bits)', () => {
    // Pure Alphanumeric PB1: <= 221 chars fits <= V8-M (1232 bits)
    const v8Alnum = measureQrVersion('PB1:' + 'A'.repeat(217));
    expect(v8Alnum).not.toBeNull();
    expect(v8Alnum!.mode).toBe('alnum');
    expect(v8Alnum!.version).toBe(8);
    expect(v8Alnum!.bits).toBeLessThanOrEqual(1232);
    expect(v8Alnum!.capacityBits).toBe(1232);
    expect(v8Alnum!.bytePrefixBytes).toBe(0);
    expect(v8Alnum!.alnumSuffixChars).toBe(221);

    // V9..V10-M range (1233..1728 bits): 2-segment Camera Link URL
    const v9Url = measureQrVersion('https://paperboing.example/play/#' + 'PB1:' + 'A'.repeat(180));
    expect(v9Url).not.toBeNull();
    expect(v9Url!.mode).toBe('byte+alnum');
    expect(v9Url!.version).toBeGreaterThanOrEqual(9);
    expect(v9Url!.version).toBeLessThanOrEqual(10);
    expect(v9Url!.bits).toBeGreaterThan(1232);
    expect(v9Url!.bits).toBeLessThanOrEqual(1728);
    expect(v9Url!.bytePrefixBytes).toBeGreaterThan(0);
    expect(v9Url!.alnumSuffixChars).toBeGreaterThan(0);

    // > 1728 bits returns null cleanly without throwing
    expect(measureQrVersion('A'.repeat(312))).toBeNull();
    expect(measureQrVersion('https://paperboing.example/' + 'a'.repeat(250))).toBeNull();
  });

  it('renderTradingCardPngCanvas({ inkSaver: true }) and convertCanvasToCrayonLineArt produce B&W crayon front with pure #000000 QR back', () => {
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const fillStyles: string[] = [];
    const strokeStyles: string[] = [];
    let smoothingAfterQr = true;

    const makeMockCtx = (opts?: { withImageData?: boolean; w?: number; h?: number }) => {
      const w = opts?.w ?? 16;
      const h = opts?.h ?? 16;
      const pixels = new Uint8ClampedArray(w * h * 4);
      // Left half bright sky (220, 240, 255), right half dark grass (20, 80, 40) -> strong vertical edge
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const dark = x >= w / 2;
          pixels[i] = dark ? 20 : 220;
          pixels[i + 1] = dark ? 80 : 240;
          pixels[i + 2] = dark ? 40 : 255;
          pixels[i + 3] = 255;
        }
      }
      let lastPut: Uint8ClampedArray | null = null;
      const ctx: Record<string, unknown> = {
        _fillStyle: '',
        _strokeStyle: '',
        imageSmoothingEnabled: true,
        lineWidth: 1,
        lineCap: 'butt',
        lineJoin: 'miter',
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        get fillStyle() {
          return String(this._fillStyle);
        },
        set fillStyle(v: string) {
          this._fillStyle = v;
          if (typeof v === 'string') fillStyles.push(v);
        },
        get strokeStyle() {
          return String(this._strokeStyle);
        },
        set strokeStyle(v: string) {
          this._strokeStyle = v;
          if (typeof v === 'string') strokeStyles.push(v);
        },
        save: () => {},
        restore: () => {},
        beginPath: () => {},
        closePath: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        bezierCurveTo: () => {},
        arc: () => {},
        ellipse: () => {},
        clip: () => {},
        translate: () => {},
        rotate: () => {},
        scale: () => {},
        setLineDash: () => {},
        measureText: () => ({ width: 60 }),
        fill: () => {},
        stroke: () => {},
        fillRect: () => {
          if (ctx._fillStyle === '#000000') {
            smoothingAfterQr = Boolean(ctx.imageSmoothingEnabled);
          }
        },
        strokeRect: () => {},
        fillText: () => {},
        drawImage: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        getLastPut: () => lastPut,
      };
      if (opts?.withImageData) {
        ctx.getImageData = () => ({ data: pixels, width: w, height: h });
        ctx.createImageData = (cw: number, ch: number) => ({
          data: new Uint8ClampedArray(cw * ch * 4),
          width: cw,
          height: ch,
        });
        ctx.putImageData = (img: { data: Uint8ClampedArray }) => {
          lastPut = img.data;
        };
      }
      return ctx;
    };

    const createdCanvases: Array<{ width: number; height: number; ctx: Record<string, unknown> }> = [];
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        createElement: () => {
          const ctx = makeMockCtx({ withImageData: true, w: 12, h: 12 });
          const canvas = {
            width: 0,
            height: 0,
            getContext: () => ctx,
          };
          createdCanvases.push({ width: 0, height: 0, ctx });
          return canvas;
        },
      },
    });

    try {
      // 1. convertCanvasToCrayonLineArt produces pure #FFFFFF background + #1E293B edge ink
      const srcCtx = makeMockCtx({ withImageData: true, w: 12, h: 12 });
      const srcCanvas = {
        width: 12,
        height: 12,
        getContext: () => srcCtx,
      } as unknown as HTMLCanvasElement;
      const lineArt = convertCanvasToCrayonLineArt(srcCanvas);
      expect(lineArt.width).toBe(12);
      expect(lineArt.height).toBe(12);
      const outPixels = (
        createdCanvases[createdCanvases.length - 1]!.ctx.getLastPut as () => Uint8ClampedArray | null
      )();
      expect(outPixels).not.toBeNull();
      let whiteCount = 0;
      let inkCount = 0;
      for (let i = 0; i < outPixels!.length; i += 4) {
        const r = outPixels![i];
        const g = outPixels![i + 1];
        const b = outPixels![i + 2];
        if (r === 255 && g === 255 && b === 255) whiteCount++;
        if (r === 0x1e && g === 0x29 && b === 0x3b) inkCount++;
      }
      expect(whiteCount).toBeGreaterThan(20);
      expect(inkCount).toBeGreaterThan(4);

      // 2. renderTradingCardPngCanvas with inkSaver: true
      const stage = makeStarterStage();
      const enc = encodeStage(stage);
      expect(enc.ok).toBe(true);
      if (!enc.ok) return;
      const matrix = encodeQrMatrix(enc.qrText);

      const pngCanvas = renderTradingCardPngCanvas({
        stage,
        title: 'Bouncy Crown',
        qrMatrix: matrix,
        qrMode: 'offline',
        thumbCanvas: srcCanvas,
        inkSaver: true,
      });

      expect(pngCanvas.width).toBe(CARD_PNG_WIDTH);
      expect(pngCanvas.height).toBe(CARD_PNG_HEIGHT);
      expect(fillStyles).toContain('#FFFFFF');
      expect(fillStyles).toContain('#000000'); // Back QR modules remain pure #000000
      expect(strokeStyles).toContain('#1E293B'); // Crisp B&W crayon outlines
      expect(smoothingAfterQr).toBe(false); // Crisp integer QR pixels
    } finally {
      if (prevDoc === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        Object.defineProperty(globalThis, 'document', {
          configurable: true,
          writable: true,
          value: prevDoc,
        });
      }
    }
  });
});

describe('End-to-End QR Image Pipeline (encodeStage -> QR -> RGBA -> jsqr scanner)', () => {
  it('round-trips stages across QR Versions 3, 5, 7, and 8 identically', () => {
    const rng = makeRng(0x12345678);

    // Craft stages targeting QR V3-M (<=61), V5-M (<=122), V7-M (<=178), and V8-M (<=221)
    const v3Stage = makeStarterStage(); // ~46 chars -> V3-M
    const v5Stage = makeRichStage(rng, 40, 8, 6); // ~110 chars -> V5-M
    const v7Stage = makeRichStage(rng, 62, 12, 10); // ~169 chars -> V7-M
    const v8Stage = makeWorstCaseNoiseStage(); // 220 chars -> V8-M

    const cases: Array<{ label: string; stage: StageData; expectedVersion: number }> = [
      { label: 'starter (V3-M)', stage: v3Stage, expectedVersion: 3 },
      { label: 'rich (V5-M)', stage: v5Stage, expectedVersion: 5 },
      { label: 'dense (V7-M)', stage: v7Stage, expectedVersion: 7 },
      { label: 'worst-case (V8-M)', stage: v8Stage, expectedVersion: 8 },
    ];

    for (const { stage, expectedVersion } of cases) {
      const encoded = encodeStage(stage);
      expect(encoded.ok).toBe(true);
      if (!encoded.ok) continue;

      const matrix = encodeQrMatrix(encoded.qrText);
      expect(matrix.version).toBe(expectedVersion);

      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
      const scan = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
      expect(scan.ok).toBe(true);
      if (!scan.ok) continue;

      expect(scan.qrText).toBe(encoded.qrText);
      expect(scan.rawBytes).toBe(encoded.byteLength);
      expect(scan.qrChars).toBe(encoded.qrChars);
      expectStagesEqual(scan.stage, stage);
    }
  });

  it('decodes low-contrast washed-out and inverted QR images via fallback passes', () => {
    const stage = makeStarterStage();
    const enc = encodeStage(stage);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const matrix = encodeQrMatrix(enc.qrText);
    const clean = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });

    // Washed-out dim photo: black -> 112, white -> 148
    const dim = new Uint8ClampedArray(clean.data.length);
    for (let i = 0; i < clean.data.length; i += 4) {
      const v = clean.data[i] === 0 ? 112 : 148;
      dim[i] = v;
      dim[i + 1] = v;
      dim[i + 2] = v;
      dim[i + 3] = 255;
    }
    const dimScan = decodeQrFromImageData(dim, clean.width, clean.height);
    expect(dimScan.ok).toBe(true);
    if (dimScan.ok) {
      expectStagesEqual(dimScan.stage, stage);
    }

    // Inverted QR (white modules on black background)
    const inv = new Uint8ClampedArray(clean.data.length);
    for (let i = 0; i < clean.data.length; i += 4) {
      const v = 255 - clean.data[i]!;
      inv[i] = v;
      inv[i + 1] = v;
      inv[i + 2] = v;
      inv[i + 3] = 255;
    }
    const invScan = decodeQrFromImageData(inv, clean.width, clean.height);
    expect(invScan.ok).toBe(true);
    if (invScan.ok) {
      expectStagesEqual(invScan.stage, stage);
    }
  });

  it('returns calm typed ScanResult errors for non-PaperBoing QR and blank images', () => {
    const urlMatrix = encodeQrMatrix('HTTPS://EXAMPLE.COM/NOT-PAPERBOING');
    const urlRgba = renderQrToRgba(urlMatrix, { quietZone: 4, scale: 4 });
    expect(decodeQrFromImageData(urlRgba.data, urlRgba.width, urlRgba.height)).toEqual({
      ok: false,
      code: 'BAD_PREFIX',
    });

    const blank = new Uint8ClampedArray(64 * 64 * 4).fill(255);
    expect(decodeQrFromImageData(blank, 64, 64)).toEqual({
      ok: false,
      code: 'NO_QR_FOUND',
    });

    expect(decodeQrFromImageData(new Uint8ClampedArray(0), 0, 0)).toEqual({
      ok: false,
      code: 'NO_QR_FOUND',
    });
  });

  it('renders crisp #000000-on-#FFFFFF SVG & RGBA with >=4 quiet zone', () => {
    const enc = encodeStage(makeStarterStage());
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const matrix = encodeQrMatrix(enc.qrText);
    const svg = renderQrSvg(matrix, { sizePx: 200 });
    const total = matrix.size + 8;

    expect(svg).toContain(`viewBox="0 0 ${total} ${total}"`);
    expect(svg).toContain('width="200" height="200"');
    expect(svg).toContain('fill="#FFFFFF"');
    expect(svg).toContain('fill="#000000"');
    expect(svg).toContain('shape-rendering="crispEdges"');

    const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 3 });
    expect(rgba.width).toBe(total * 3);
    expect(rgba.height).toBe(total * 3);

    // Top-left quiet zone corner pixel must be pure opaque white
    expect([rgba.data[0], rgba.data[1], rgba.data[2], rgba.data[3]]).toEqual([255, 255, 255, 255]);
    // Finder top-left module (mx=0, my=0) at (4*3, 4*3) must be pure opaque black
    const finderIdx = (12 * rgba.width + 12) * 4;
    expect([
      rgba.data[finderIdx],
      rgba.data[finderIdx + 1],
      rgba.data[finderIdx + 2],
      rgba.data[finderIdx + 3],
    ]).toEqual([0, 0, 0, 255]);
  });

  it('renders crisp integer pixels onto a 2D canvas with imageSmoothingEnabled=false', () => {
    const enc = encodeStage(makeStarterStage());
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const matrix = encodeQrMatrix(enc.qrText);
    const rects: Array<{ fillStyle: string; x: number; y: number; w: number; h: number }> = [];
    const mockCtx = {
      imageSmoothingEnabled: true,
      fillStyle: '',
      fillRect(x: number, y: number, w: number, h: number) {
        rects.push({ fillStyle: this.fillStyle, x, y, w, h });
      },
    };
    const mockCanvas = {
      width: 0,
      height: 0,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    renderQrToCanvas(mockCanvas, matrix, { quietZone: 4, scale: 5 });

    const expectedPx = (matrix.size + 8) * 5;
    expect(mockCanvas.width).toBe(expectedPx);
    expect(mockCanvas.height).toBe(expectedPx);
    expect(mockCtx.imageSmoothingEnabled).toBe(false);
    expect(rects[0]).toEqual({
      fillStyle: '#FFFFFF',
      x: 0,
      y: 0,
      w: expectedPx,
      h: expectedPx,
    });
    expect(rects.length).toBeGreaterThan(20);
    for (let i = 1; i < rects.length; i++) {
      expect(rects[i]!.fillStyle).toBe('#000000');
      expect(rects[i]!.x % 5).toBe(0);
      expect(rects[i]!.y % 5).toBe(0);
      expect(rects[i]!.w % 5).toBe(0);
      expect(rects[i]!.h).toBe(5);
    }
  });

  it('handles decodeQrFromFile and startCameraScan gracefully when browser APIs are unavailable', async () => {
    const fileRes = await decodeQrFromFile(null as unknown as File);
    expect(fileRes).toEqual({ ok: false, code: 'IMAGE_LOAD_FAILED' });

    const errors: string[] = [];
    const handle = await startCameraScan(
      {} as unknown as HTMLVideoElement,
      () => {},
      (code) => errors.push(code),
    );
    expect(errors).toEqual(['CAMERA_UNAVAILABLE']);
    expect(() => handle.stop()).not.toThrow();
  });
});

describe('Codec Fuzz & Adversarial Payload Resilience (1,500+ cases, 0 throws)', () => {
  const validCodes = new Set<CodecErrorCode>([
    'BAD_PREFIX',
    'BAD_BASE45',
    'TRUNCATED',
    'UNSUPPORTED_VERSION',
    'CRC_MISMATCH',
    'INVALID_RLE',
    'INVALID_DATA',
    'TOO_LARGE',
  ]);

  it('returns specific typed error codes for crafted malformed valid-CRC frames', () => {
    // BAD_PREFIX
    expect(decodeStage('')).toEqual({ ok: false, code: 'BAD_PREFIX' });
    expect(decodeStage('pb1:0000')).toEqual({ ok: false, code: 'BAD_PREFIX' });
    expect(decodeStage('https://example.com')).toEqual({ ok: false, code: 'BAD_PREFIX' });

    // BAD_BASE45
    expect(decodeStage('PB1:a')).toEqual({ ok: false, code: 'BAD_BASE45' });
    expect(decodeStage('PB1::::')).toEqual({ ok: false, code: 'BAD_BASE45' });
    expect(decodeStage('PB1:A')).toEqual({ ok: false, code: 'BAD_BASE45' });

    // TRUNCATED (< 7 bytes)
    expect(decodeStage(QR_PREFIX + base45Encode(new Uint8Array([1, 2, 3, 4, 5])))).toEqual({
      ok: false,
      code: 'TRUNCATED',
    });

    // UNSUPPORTED_VERSION (version = 0 and version = 4)
    expect(decodeStage(wrapRawWithCrc(new Uint8Array([0x00, 0, 0x20, 0, 0, 0x1f, 0])))).toEqual({
      ok: false,
      code: 'UNSUPPORTED_VERSION',
    });
    expect(decodeStage(wrapRawWithCrc(new Uint8Array([0x40, 0, 0x20, 0, 0, 0x1f, 0])))).toEqual({
      ok: false,
      code: 'UNSUPPORTED_VERSION',
    });

    // INVALID_RLE: RLE sum < 160
    expect(
      decodeStage(wrapRawWithCrc(new Uint8Array([0x10, 0, 0x20, 0, 0, 0x1f, 0x1f]))),
    ).toEqual({ ok: false, code: 'INVALID_RLE' });

    // INVALID_RLE: RLE sum > 160 (5 runs of 32 = 160, make 4*32 + 1*31 + 1*10 = 169)
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x10, 0, 0x20, 0, 0, 31, 31, 31, 31, 30, 9, 0])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_RLE' });

    // INVALID_DATA: bad themeId (4)
    expect(
      decodeStage(wrapRawWithCrc(new Uint8Array([0x14, 0, 0x20, 0, 0, 31, 31, 31, 31, 31, 0]))),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });

    // v1 STRICT BOUNDS: rejects iconId>=8, titleId>=8, flags&0x0c (including bit 2 locked), kind>=10, trigger>=8, action>=7
    expect(
      decodeStage(wrapRawWithCrc(new Uint8Array([0x10, 0x80, 0x20, 0, 0, 31, 31, 31, 31, 31, 0]))),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(wrapRawWithCrc(new Uint8Array([0x10, 0x08, 0x20, 0, 0, 31, 31, 31, 31, 31, 0]))),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(wrapRawWithCrc(new Uint8Array([0x10, 0x00, 0x60, 0, 0, 31, 31, 31, 31, 31, 0]))),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x10, 0, 0x20, 0, 0, 31, 31, 31, 31, 31, 1, 0xa0, 0x00])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x10, 0, 0x21, 0, 0, 31, 31, 31, 31, 31, 0, 0x08, 0x08])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x10, 0, 0x21, 0, 0, 31, 31, 31, 31, 31, 0, 0x00, 0x78])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });

    // v2 STRICT BOUNDS: accepts max v2 bounds + locked flag bit 2 (0x04 -> 0x60 with RLE)
    const validV2Locked = decodeStage(
      wrapRawWithCrc(
        new Uint8Array([0x23, 0xff, 0x61, 0x12, 0x34, 31, 31, 31, 31, 31, 1, 0xcf, 0x57, 0x0a, 0x78]),
      ),
    );
    expect(validV2Locked.ok).toBe(true);
    if (validV2Locked.ok) {
      expect(validV2Locked.stage.version).toBe(2);
      expect(validV2Locked.stage.iconId).toBe(15);
      expect(validV2Locked.stage.titleId).toBe(15);
      expect(validV2Locked.stage.locked).toBe(true);
      expect(validV2Locked.stage.actors[0]).toEqual({ kind: 12, param: 15, gx: 5, gy: 7 });
      expect(validV2Locked.stage.rules[0]).toEqual({
        subject: 0,
        trigger: 10,
        action: 7,
        enabled: true,
      });
    }

    // v2 unlocked omits locked property
    const validV2Unlocked = decodeStage(
      wrapRawWithCrc(new Uint8Array([0x20, 0x88, 0x20, 0, 0, 31, 31, 31, 31, 31, 0])),
    );
    expect(validV2Unlocked.ok).toBe(true);
    if (validV2Unlocked.ok) {
      expect(validV2Unlocked.stage.version).toBe(2);
      expect('locked' in validV2Unlocked.stage).toBe(false);
    }

    // v2 rejects kind=13, trigger=11, action=8, flags&0x08, rule reserved bits
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x20, 0, 0x20, 0, 0, 31, 31, 31, 31, 31, 1, 0xd0, 0x00])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x20, 0, 0x21, 0, 0, 31, 31, 31, 31, 31, 0, 0x0b, 0x08])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x20, 0, 0x21, 0, 0, 31, 31, 31, 31, 31, 0, 0x00, 0x88])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(wrapRawWithCrc(new Uint8Array([0x20, 0, 0xa0, 0, 0, 31, 31, 31, 31, 31, 0]))),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x20, 0, 0x21, 0, 0, 31, 31, 31, 31, 31, 0, 0x00, 0x09])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });

    // v3 STRICT BOUNDS: accepts themeId=4, TILE.ICE=8 (4-bit RLE: 10 runs of 16 = 160), trigger=11, rejects themeId=5, tile=9, trigger=12, flags&0x08
    const validV3IceRle = decodeStage(
      wrapRawWithCrc(
        new Uint8Array([
          0x34,
          0xff,
          0x61,
          0x12,
          0x34,
          // 10 runs of 16 TILE.ICE (tile=8 -> 0x80 | 15 = 0x8f) = 160 cells
          0x8f, 0x8f, 0x8f, 0x8f, 0x8f, 0x8f, 0x8f, 0x8f, 0x8f, 0x8f,
          0,
          0x0b,
          0x28,
        ]),
      ),
    );
    expect(validV3IceRle.ok).toBe(true);
    if (validV3IceRle.ok) {
      expect(validV3IceRle.stage.version).toBe(3);
      expect(validV3IceRle.stage.themeId).toBe(THEME.WINTER);
      expect(validV3IceRle.stage.locked).toBe(true);
      expect(validV3IceRle.stage.tiles[0]).toBe(TILE.ICE);
      expect(validV3IceRle.stage.tiles[159]).toBe(TILE.ICE);
      expect(validV3IceRle.stage.rules[0]).toEqual({
        subject: 0,
        trigger: RULE_TRIGGER.ICE,
        action: RULE_ACTION.SPEED_BURST,
        enabled: true,
      });
    }
    // v3 rejects themeId=5, tileId=9, trigger=12, flags&0x08
    expect(
      decodeStage(
        wrapRawWithCrc(
          new Uint8Array([0x35, 0, 0x20, 0, 0, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0]),
        ),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(
          new Uint8Array([0x34, 0, 0x20, 0, 0, 0x9f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0]),
        ),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(
          new Uint8Array([0x34, 0, 0x21, 0, 0, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0, 0x0c, 0x08]),
        ),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
    expect(
      decodeStage(
        wrapRawWithCrc(
          new Uint8Array([0x34, 0, 0xa0, 0, 0, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0x0f, 0]),
        ),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });

    // INVALID_DATA: trailing garbage byte with valid CRC
    expect(
      decodeStage(
        wrapRawWithCrc(new Uint8Array([0x10, 0, 0x20, 0, 0, 31, 31, 31, 31, 31, 0, 0x99])),
      ),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });

    // TOO_LARGE: > 144 raw bytes with valid CRC
    const hugeBody = new Uint8Array(150);
    hugeBody[0] = 0x10;
    expect(decodeStage(wrapRawWithCrc(hugeBody))).toEqual({ ok: false, code: 'TOO_LARGE' });
  });

  it('survives 1,500+ corrupted, bit-flipped, truncated, and random payloads with 0 throws', () => {
    const rng = makeRng(0x5eedcafe);
    const alnum = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
    const baseEnc = encodeStage(makeWorstCaseNoiseStage());
    expect(baseEnc.ok).toBe(true);
    if (!baseEnc.ok) return;

    let checked = 0;

    // 1. Every single-byte flip on valid raw bytes -> must fail with CRC_MISMATCH (or INVALID)
    for (let i = 0; i < baseEnc.rawBytes.length; i++) {
      const mutated = new Uint8Array(baseEnc.rawBytes);
      mutated[i] = mutated[i]! ^ (1 << (i % 8));
      const res = decodeStage(QR_PREFIX + base45Encode(mutated));
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('CRC_MISMATCH');
      }
      checked++;
    }

    // 2. Every truncation prefix of valid QR string
    for (let len = 0; len < baseEnc.qrText.length; len++) {
      const res = decodeStage(baseEnc.qrText.slice(0, len));
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(validCodes.has(res.code)).toBe(true);
      }
      checked++;
    }

    // 3. 600 random character mutations on valid QR strings
    for (let t = 0; t < 600; t++) {
      const chars = baseEnc.qrText.split('');
      const flips = 1 + Math.floor(rng() * 5);
      for (let f = 0; f < flips; f++) {
        const idx = Math.floor(rng() * chars.length);
        chars[idx] = rng() < 0.8
          ? alnum[Math.floor(rng() * alnum.length)]!
          : String.fromCharCode(32 + Math.floor(rng() * 95));
      }
      const mutatedStr = chars.join('');
      if (mutatedStr === baseEnc.qrText) continue;
      const res = decodeStage(mutatedStr);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(validCodes.has(res.code)).toBe(true);
      }
      checked++;
    }

    // 4. 600 random valid-CRC binary payloads fuzzing the parser deeply
    for (let t = 0; t < 600; t++) {
      const bodyLen = Math.floor(rng() * 145);
      const body = new Uint8Array(bodyLen);
      for (let i = 0; i < bodyLen; i++) {
        body[i] = Math.floor(rng() * 256);
      }
      // Bias version across v1 (0x10), v2 (0x20), and v3 (0x30) so we reach RLE/nibble/actor/rule parsers deeply
      if (bodyLen > 0 && rng() < 0.75) {
        const r = rng();
        const verNibble = r < 0.34 ? 0x10 : r < 0.67 ? 0x20 : 0x30;
        body[0] = verNibble | (body[0]! & 0x0f);
      }
      const res = decodeStage(wrapRawWithCrc(body));
      if (!res.ok) {
        expect(validCodes.has(res.code)).toBe(true);
      } else {
        // If a random payload happened to be completely valid, re-encoding must succeed!
        expect(encodeStage(res.stage).ok).toBe(true);
      }
      checked++;
    }

    expect(checked).toBeGreaterThanOrEqual(1500);
  });
});

describe('Map Pack Binary Codec (PBP1:) & V11..V22 QR Pixel Round-Trip', () => {
  it('round-trips 2, 4, 6, and 9 mixed v1/v2/v3 stages cleanly through encodePack/decodePack', () => {
    for (const count of [2, 4, 6, 9] as const) {
      const stages = [
        STARTER_PACK[0]!,
        STARTER_PACK[3]!,
        STARTER_PACK[8]!, // v2
        STARTER_PACK[10]!, // v2
        STARTER_PACK[12]!, // v3
        STARTER_PACK[13]!, // v3
        STARTER_PACK[14]!, // v3
        STARTER_PACK[15]!, // v3
        STARTER_PACK[4]!,
      ].slice(0, count);

      const enc = encodePack({ iconId: 11, titleId: 7, stages });
      expect(enc.ok, `encodePack(${count}) failed`).toBe(true);
      if (!enc.ok) continue;

      expect(enc.qrText.startsWith(PACK_QR_PREFIX)).toBe(true);
      expect(enc.byteLength).toBeLessThanOrEqual(PACK_LIMITS.MAX_RAW_BYTES);
      expect(enc.fitsCoverQr).toBe(true);
      expect(enc.qrVersion).not.toBeNull();
      expect(enc.qrVersion!).toBeLessThanOrEqual(PACK_LIMITS.MAX_COVER_QR_VERSION);

      const dec = decodePack(enc.qrText);
      expect(dec.ok).toBe(true);
      if (!dec.ok) continue;

      expect(dec.pack.iconId).toBe(11);
      expect(dec.pack.titleId).toBe(7);
      expect(dec.pack.stages.length).toBe(count);
      for (let i = 0; i < count; i++) {
        expectStagesEqual(dec.pack.stages[i]!, stages[i]!);
      }
    }
  });

  it('rejects corrupt CRC, bad prefix, unsupported version, and invalid stage counts without throwing', () => {
    const valid = encodePack({
      iconId: 2,
      titleId: 5,
      stages: [STARTER_PACK[0]!, STARTER_PACK[1]!],
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;

    // Bad prefix
    expect(decodePack('PB1:ABC')).toEqual({ ok: false, code: 'BAD_PREFIX' });
    expect(decodePack('')).toEqual({ ok: false, code: 'BAD_PREFIX' });

    // CRC corruption
    const flipped = new Uint8Array(valid.rawBytes);
    flipped[1] = flipped[1]! ^ 0x01;
    expect(decodePack(PACK_QR_PREFIX + base45Encode(flipped))).toEqual({
      ok: false,
      code: 'CRC_MISMATCH',
    });

    // Unsupported pack version (version = 2)
    const badVer = new Uint8Array(valid.rawBytes.subarray(0, valid.rawBytes.length - 2));
    badVer[0] = (2 << 4) | (badVer[0]! & 0x0f);
    const badVerCrc = crc16Ccitt(badVer);
    const badVerFull = new Uint8Array(badVer.length + 2);
    badVerFull.set(badVer, 0);
    badVerFull[badVer.length] = (badVerCrc >>> 8) & 0xff;
    badVerFull[badVer.length + 1] = badVerCrc & 0xff;
    expect(decodePack(PACK_QR_PREFIX + base45Encode(badVerFull))).toEqual({
      ok: false,
      code: 'UNSUPPORTED_VERSION',
    });

    // Invalid count (< 2 and > 9)
    expect(encodePack({ iconId: 0, titleId: 0, stages: [STARTER_PACK[0]!] })).toEqual({
      ok: false,
      code: 'INVALID_DATA',
    });
    expect(
      encodePack({
        iconId: 0,
        titleId: 0,
        stages: Array.from({ length: 10 }, () => STARTER_PACK[0]!),
      }),
    ).toEqual({ ok: false, code: 'INVALID_DATA' });
  });

  it('round-trips 2-map, 4-map, and 9-map PBP1: QR matrices (V11..V22) through renderQrToRgba -> jsQR', () => {
    for (const count of [2, 4, 9] as const) {
      const stages = STARTER_PACK.slice(0, count);
      const enc = encodePack({ iconId: 4, titleId: 9, stages });
      expect(enc.ok).toBe(true);
      if (!enc.ok) continue;
      expect(enc.fitsCoverQr).toBe(true);

      const matrix = encodeQrMatrix(enc.qrText, { maxVersion: PACK_LIMITS.MAX_COVER_QR_VERSION });
      expect(matrix.version).toBeGreaterThanOrEqual(1);
      expect(matrix.version).toBeLessThanOrEqual(PACK_LIMITS.MAX_COVER_QR_VERSION);
      if (count === 9) {
        expect(matrix.version).toBeGreaterThanOrEqual(11);
      }

      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 6 });
      const scanned = decodeAnyQrFromImageData(rgba.data, rgba.width, rgba.height);
      expect(scanned.ok, `jsQR pixel scan failed for ${count}-map V${matrix.version}`).toBe(true);
      if (!scanned.ok || scanned.kind !== 'pack') continue;

      expect(scanned.qrText).toBe(enc.qrText);
      expect(scanned.pack.iconId).toBe(4);
      expect(scanned.pack.titleId).toBe(9);
      expect(scanned.pack.stages.length).toBe(count);
      for (let i = 0; i < count; i++) {
        expectStagesEqual(scanned.pack.stages[i]!, stages[i]!);
      }
    }
  });
});
