import {
  GRID_H,
  GRID_W,
  LIMITS,
  PACK_LIMITS,
  PACK_QR_PREFIX,
  PACK_SCHEMA_VERSION,
  QR_PREFIX,
  SCHEMA_VERSION,
  SCHEMA_VERSION_V2,
  SCHEMA_VERSION_V3,
  TILE_COUNT,
  type ActorKind,
  type ActorSpawn,
  type CodecErrorCode,
  type DecodePackResult,
  type DecodeResult,
  type EncodePackResult,
  type EncodeResult,
  type IconId,
  type PackData,
  type Rule,
  type RuleAction,
  type RuleSubject,
  type RuleTrigger,
  type StageData,
  type StageVersion,
  type ThemeId,
  type TitleId,
} from './types';
import { measureQrVersion } from './qr';

const BASE45_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

const BASE45_DECODE_TABLE = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE45_ALPHABET.length; i++) {
  BASE45_DECODE_TABLE[BASE45_ALPHABET.charCodeAt(i)] = i;
}

const MAX_THEME_ID_V1 = 3;
const MAX_THEME_ID_V3 = 4;
const MAX_ICON_ID_V1 = 7;
const MAX_ICON_ID_V2 = 15;
const MAX_TITLE_ID_V1 = 7;
const MAX_TITLE_ID_V2 = 15;
const MAX_TILE_ID_V1 = 7;
const MAX_TILE_ID_V3 = 8;
const MAX_ACTOR_KIND_V1 = 9;
const MAX_ACTOR_KIND_V2 = 12;
const MAX_ACTOR_PARAM = 15;
const MAX_RULE_SUBJECT = 1;
const MAX_RULE_TRIGGER_V1 = 7;
const MAX_RULE_TRIGGER_V2 = 10;
const MAX_RULE_TRIGGER_V3 = 11;
const MAX_RULE_ACTION_V1 = 6;
const MAX_RULE_ACTION_V2 = 7;
const MAX_SEED = 0xffff;

const MIN_FRAME_BYTES = 7; // 5-byte header + 2-byte CRC16
const MAX_INPUT_CHARS = 4096;

function isIntInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * CRC16-CCITT (FALSE): polynomial 0x1021, initial value 0xFFFF, no reflection, no final XOR.
 * Standard check vector: ASCII "123456789" -> 0x29B1.
 */
export function crc16Ccitt(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i]! << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

/**
 * RFC 9285 Base45 encoder.
 * Every output character belongs to the QR Alphanumeric charset (ISO/IEC 18004 Table 5).
 */
export function base45Encode(bytes: Uint8Array): string {
  const len = bytes.length;
  const out: string[] = [];

  for (let i = 0; i + 1 < len; i += 2) {
    const value = (bytes[i]! << 8) | bytes[i + 1]!;
    const c = value % 45;
    const q = (value - c) / 45;
    const d = q % 45;
    const e = (q - d) / 45;
    out.push(
      BASE45_ALPHABET.charAt(c),
      BASE45_ALPHABET.charAt(d),
      BASE45_ALPHABET.charAt(e),
    );
  }

  if ((len & 1) === 1) {
    const value = bytes[len - 1]!;
    const c = value % 45;
    const d = (value - c) / 45;
    out.push(BASE45_ALPHABET.charAt(c), BASE45_ALPHABET.charAt(d));
  }

  return out.join('');
}

/**
 * RFC 9285 Base45 decoder.
 * Rejects invalid characters, 1-char trailing remainders, and overflow values (>= 65536 or >= 256).
 */
export function base45Decode(str: string): Uint8Array | null {
  const len = str.length;
  const rem = len % 3;
  if (rem === 1) {
    return null;
  }

  const outLen = Math.floor(len / 3) * 2 + (rem === 2 ? 1 : 0);
  const out = new Uint8Array(outLen);
  let outPos = 0;

  let i = 0;
  for (; i + 2 < len; i += 3) {
    const c0 = str.charCodeAt(i);
    const c1 = str.charCodeAt(i + 1);
    const c2 = str.charCodeAt(i + 2);
    if (c0 >= 128 || c1 >= 128 || c2 >= 128) {
      return null;
    }
    const v0 = BASE45_DECODE_TABLE[c0]!;
    const v1 = BASE45_DECODE_TABLE[c1]!;
    const v2 = BASE45_DECODE_TABLE[c2]!;
    if (v0 < 0 || v1 < 0 || v2 < 0) {
      return null;
    }
    const value = v0 + v1 * 45 + v2 * 2025;
    if (value > 0xffff) {
      return null;
    }
    out[outPos++] = (value >>> 8) & 0xff;
    out[outPos++] = value & 0xff;
  }

  if (rem === 2) {
    const c0 = str.charCodeAt(i);
    const c1 = str.charCodeAt(i + 1);
    if (c0 >= 128 || c1 >= 128) {
      return null;
    }
    const v0 = BASE45_DECODE_TABLE[c0]!;
    const v1 = BASE45_DECODE_TABLE[c1]!;
    if (v0 < 0 || v1 < 0) {
      return null;
    }
    const value = v0 + v1 * 45;
    if (value > 0xff) {
      return null;
    }
    out[outPos++] = value;
  }

  return out;
}

function encodeTilesRle(tiles: Uint8Array): Uint8Array {
  const runs: number[] = [];
  let i = 0;
  while (i < TILE_COUNT) {
    const tile = tiles[i]!;
    let runLen = 1;
    while (i + runLen < TILE_COUNT && runLen < 32 && tiles[i + runLen] === tile) {
      runLen++;
    }
    runs.push(((tile & 0x07) << 5) | ((runLen - 1) & 0x1f));
    i += runLen;
  }
  return Uint8Array.from(runs);
}

function encodeTilesRleV3(tiles: Uint8Array): Uint8Array {
  const runs: number[] = [];
  let i = 0;
  while (i < TILE_COUNT) {
    const tile = tiles[i]!;
    let runLen = 1;
    while (i + runLen < TILE_COUNT && runLen < 16 && tiles[i + runLen] === tile) {
      runLen++;
    }
    runs.push(((tile & 0x0f) << 4) | ((runLen - 1) & 0x0f));
    i += runLen;
  }
  return Uint8Array.from(runs);
}

function encodeTilesNibble(tiles: Uint8Array): Uint8Array {
  const packed = new Uint8Array(TILE_COUNT / 2);
  for (let i = 0; i < packed.length; i++) {
    const hi = tiles[i * 2]! & 0x0f;
    const lo = tiles[i * 2 + 1]! & 0x0f;
    packed[i] = (hi << 4) | lo;
  }
  return packed;
}

/**
 * Returns true iff `stage` uses any v2 feature (`locked: true`, `iconId/titleId > 7`,
 * `actor.kind > 9`, `rule.trigger > 7`, or `rule.action > 6`).
 */
export function needsV2Encoding(stage: StageData): boolean {
  if (stage.locked === true) {
    return true;
  }
  if (stage.iconId > MAX_ICON_ID_V1 || stage.titleId > MAX_TITLE_ID_V1) {
    return true;
  }
  for (let i = 0; i < stage.actors.length; i++) {
    const actor = stage.actors[i];
    if (actor && actor.kind > MAX_ACTOR_KIND_V1) {
      return true;
    }
  }
  for (let i = 0; i < stage.rules.length; i++) {
    const rule = stage.rules[i];
    if (rule && (rule.trigger > MAX_RULE_TRIGGER_V1 || rule.action > MAX_RULE_ACTION_V1)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true iff `stage` uses any v3 feature (`themeId > 3`, `tileId > 7`,
 * or `rule.trigger >= 11`).
 */
export function needsV3Encoding(stage: StageData): boolean {
  if (stage.themeId > MAX_THEME_ID_V1) {
    return true;
  }
  if (stage.tiles instanceof Uint8Array) {
    for (let i = 0; i < stage.tiles.length; i++) {
      if ((stage.tiles[i] ?? 0) > MAX_TILE_ID_V1) {
        return true;
      }
    }
  }
  if (Array.isArray(stage.rules)) {
    for (let i = 0; i < stage.rules.length; i++) {
      const rule = stage.rules[i];
      if (rule && rule.trigger > MAX_RULE_TRIGGER_V2) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Resolves the minimal wire schema version needed for `stage`:
 * - v3 if any v3 feature (`themeId > 3`, `tileId > 7`, `trigger >= 11`) is used,
 * - v2 if any v2 feature (`locked: true`, `iconId/titleId > 7`, `actor.kind > 9`, `trigger > 7`, `action > 6`) is used,
 * - v1 otherwise (100% byte-identical to v0.1).
 */
export function resolveWireVersion(stage: StageData): StageVersion {
  if (needsV3Encoding(stage)) {
    return SCHEMA_VERSION_V3;
  }
  if (needsV2Encoding(stage)) {
    return SCHEMA_VERSION_V2;
  }
  return SCHEMA_VERSION;
}

type EncodeBodyResult =
  | { ok: true; body: Uint8Array }
  | { ok: false; code: CodecErrorCode };

type DecodeBodyResult =
  | { ok: true; stage: StageData }
  | { ok: false; code: CodecErrorCode };

function encodeStageBody(stage: StageData): EncodeBodyResult {
  if (!stage || typeof stage !== 'object') {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (
    stage.version !== SCHEMA_VERSION &&
    stage.version !== SCHEMA_VERSION_V2 &&
    stage.version !== SCHEMA_VERSION_V3
  ) {
    return { ok: false, code: 'UNSUPPORTED_VERSION' };
  }
  if (stage.locked !== undefined && typeof stage.locked !== 'boolean') {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (
    !isIntInRange(stage.themeId, 0, MAX_THEME_ID_V3) ||
    !isIntInRange(stage.iconId, 0, MAX_ICON_ID_V2) ||
    !isIntInRange(stage.titleId, 0, MAX_TITLE_ID_V2) ||
    typeof stage.twoPlayer !== 'boolean' ||
    !isIntInRange(stage.seed, 0, MAX_SEED)
  ) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (!(stage.tiles instanceof Uint8Array) || stage.tiles.length !== TILE_COUNT) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  for (let i = 0; i < TILE_COUNT; i++) {
    if (!isIntInRange(stage.tiles[i]!, 0, MAX_TILE_ID_V3)) {
      return { ok: false, code: 'INVALID_DATA' };
    }
  }
  if (!Array.isArray(stage.actors) || !Array.isArray(stage.rules)) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (stage.actors.length > LIMITS.MAX_ACTORS || stage.rules.length > LIMITS.MAX_RULES) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  for (let i = 0; i < stage.actors.length; i++) {
    const actor = stage.actors[i]!;
    if (
      !actor ||
      !isIntInRange(actor.kind, 0, MAX_ACTOR_KIND_V2) ||
      !isIntInRange(actor.param, 0, MAX_ACTOR_PARAM) ||
      !isIntInRange(actor.gx, 0, GRID_W - 1) ||
      !isIntInRange(actor.gy, 0, GRID_H - 1)
    ) {
      return { ok: false, code: 'INVALID_DATA' };
    }
  }

  for (let i = 0; i < stage.rules.length; i++) {
    const rule = stage.rules[i]!;
    if (
      !rule ||
      !isIntInRange(rule.subject, 0, MAX_RULE_SUBJECT) ||
      !isIntInRange(rule.trigger, 0, MAX_RULE_TRIGGER_V3) ||
      !isIntInRange(rule.action, 0, MAX_RULE_ACTION_V2) ||
      typeof rule.enabled !== 'boolean'
    ) {
      return { ok: false, code: 'INVALID_DATA' };
    }
  }

  const wireVersion: StageVersion = resolveWireVersion(stage);

  const rleTiles =
    wireVersion === SCHEMA_VERSION_V3
      ? encodeTilesRleV3(stage.tiles)
      : encodeTilesRle(stage.tiles);
  const useRle = rleTiles.length < TILE_COUNT / 2;
  const tileBytes = useRle ? rleTiles : encodeTilesNibble(stage.tiles);

  const actorBytesLen = 1 + stage.actors.length * 2;
  const ruleBytesLen = stage.rules.length * 2;
  const bodyLen = 5 + tileBytes.length + actorBytesLen + ruleBytesLen;

  if (bodyLen + 2 > LIMITS.MAX_RAW_BYTES) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const body = new Uint8Array(bodyLen);
  let offset = 0;

  // Header (5 bytes, big-endian)
  const flags = (stage.twoPlayer ? 1 : 0) | (useRle ? 2 : 0) | (stage.locked === true ? 4 : 0);
  body[offset++] = ((wireVersion & 0x0f) << 4) | (stage.themeId & 0x0f);
  body[offset++] = ((stage.iconId & 0x0f) << 4) | (stage.titleId & 0x0f);
  body[offset++] = ((flags & 0x0f) << 4) | (stage.rules.length & 0x0f);
  body[offset++] = (stage.seed >>> 8) & 0xff;
  body[offset++] = stage.seed & 0xff;

  // Tiles
  body.set(tileBytes, offset);
  offset += tileBytes.length;

  // Actors (1 + 2*N bytes)
  body[offset++] = stage.actors.length & 0xff;
  for (let i = 0; i < stage.actors.length; i++) {
    const actor = stage.actors[i]!;
    body[offset++] = ((actor.kind & 0x0f) << 4) | (actor.param & 0x0f);
    body[offset++] = ((actor.gx & 0x0f) << 4) | (actor.gy & 0x0f);
  }

  // Rules (2*R bytes)
  for (let i = 0; i < stage.rules.length; i++) {
    const rule = stage.rules[i]!;
    body[offset++] = ((rule.subject & 0x0f) << 4) | (rule.trigger & 0x0f);
    body[offset++] = ((rule.action & 0x0f) << 4) | ((rule.enabled ? 1 : 0) << 3);
  }

  return { ok: true, body };
}

function decodeStageBody(body: Uint8Array): DecodeBodyResult {
  if (body.length < 5) {
    return { ok: false, code: 'TRUNCATED' };
  }
  if (body.length + 2 > LIMITS.MAX_RAW_BYTES) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const version = (body[0]! >>> 4) & 0x0f;
  if (
    version !== SCHEMA_VERSION &&
    version !== SCHEMA_VERSION_V2 &&
    version !== SCHEMA_VERSION_V3
  ) {
    return { ok: false, code: 'UNSUPPORTED_VERSION' };
  }

  const isV2OrHigher = version >= SCHEMA_VERSION_V2;
  const isV3 = version === SCHEMA_VERSION_V3;
  const maxThemeId = isV3 ? MAX_THEME_ID_V3 : MAX_THEME_ID_V1;
  const maxTileId = isV3 ? MAX_TILE_ID_V3 : MAX_TILE_ID_V1;
  const maxIconId = isV2OrHigher ? MAX_ICON_ID_V2 : MAX_ICON_ID_V1;
  const maxTitleId = isV2OrHigher ? MAX_TITLE_ID_V2 : MAX_TITLE_ID_V1;
  const maxActorKind = isV2OrHigher ? MAX_ACTOR_KIND_V2 : MAX_ACTOR_KIND_V1;
  const maxRuleTrigger = isV3
    ? MAX_RULE_TRIGGER_V3
    : isV2OrHigher
      ? MAX_RULE_TRIGGER_V2
      : MAX_RULE_TRIGGER_V1;
  const maxRuleAction = isV2OrHigher ? MAX_RULE_ACTION_V2 : MAX_RULE_ACTION_V1;
  const reservedFlagsMask = isV2OrHigher ? 0x08 : 0x0c;

  const themeId = body[0]! & 0x0f;
  const iconId = (body[1]! >>> 4) & 0x0f;
  const titleId = body[1]! & 0x0f;
  const flags = (body[2]! >>> 4) & 0x0f;
  const ruleCount = body[2]! & 0x0f;
  const seed = (body[3]! << 8) | body[4]!;

  if (
    themeId > maxThemeId ||
    iconId > maxIconId ||
    titleId > maxTitleId ||
    (flags & reservedFlagsMask) !== 0 ||
    ruleCount > LIMITS.MAX_RULES
  ) {
    return { ok: false, code: 'INVALID_DATA' };
  }

  const twoPlayer = (flags & 1) !== 0;
  const tileRle = (flags & 2) !== 0;
  const locked = isV2OrHigher && (flags & 4) !== 0;

  let offset = 5;
  const bodyLen = body.length;
  const tiles = new Uint8Array(TILE_COUNT);

  if (tileRle) {
    let cell = 0;
    while (cell < TILE_COUNT) {
      if (offset >= bodyLen) {
        return { ok: false, code: 'INVALID_RLE' };
      }
      const runByte = body[offset++]!;
      const tile = isV3 ? (runByte >>> 4) & 0x0f : (runByte >>> 5) & 0x07;
      const runLen = isV3 ? (runByte & 0x0f) + 1 : (runByte & 0x1f) + 1;
      if (tile > maxTileId) {
        return { ok: false, code: 'INVALID_DATA' };
      }
      if (cell + runLen > TILE_COUNT) {
        return { ok: false, code: 'INVALID_RLE' };
      }
      tiles.fill(tile, cell, cell + runLen);
      cell += runLen;
    }
  } else {
    const nibbleBytes = TILE_COUNT / 2;
    if (offset + nibbleBytes > bodyLen) {
      return { ok: false, code: 'TRUNCATED' };
    }
    for (let i = 0; i < nibbleBytes; i++) {
      const byte = body[offset++]!;
      const hi = (byte >>> 4) & 0x0f;
      const lo = byte & 0x0f;
      if (hi > maxTileId || lo > maxTileId) {
        return { ok: false, code: 'INVALID_DATA' };
      }
      tiles[i * 2] = hi;
      tiles[i * 2 + 1] = lo;
    }
  }

  if (offset >= bodyLen) {
    return { ok: false, code: 'TRUNCATED' };
  }
  const actorCount = body[offset++]!;
  if (actorCount > LIMITS.MAX_ACTORS) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (offset + actorCount * 2 > bodyLen) {
    return { ok: false, code: 'TRUNCATED' };
  }

  const actors: ActorSpawn[] = [];
  for (let i = 0; i < actorCount; i++) {
    const b0 = body[offset++]!;
    const b1 = body[offset++]!;
    const kind = (b0 >>> 4) & 0x0f;
    const param = b0 & 0x0f;
    const gx = (b1 >>> 4) & 0x0f;
    const gy = b1 & 0x0f;
    if (kind > maxActorKind || gx >= GRID_W || gy >= GRID_H) {
      return { ok: false, code: 'INVALID_DATA' };
    }
    actors.push({
      kind: kind as ActorKind,
      param,
      gx,
      gy,
    });
  }

  if (offset + ruleCount * 2 > bodyLen) {
    return { ok: false, code: 'TRUNCATED' };
  }

  const rules: Rule[] = [];
  for (let i = 0; i < ruleCount; i++) {
    const b0 = body[offset++]!;
    const b1 = body[offset++]!;
    const subject = (b0 >>> 4) & 0x0f;
    const trigger = b0 & 0x0f;
    const action = (b1 >>> 4) & 0x0f;
    const enabled = ((b1 >>> 3) & 1) === 1;
    const reserved = b1 & 0x07;
    if (
      subject > MAX_RULE_SUBJECT ||
      trigger > maxRuleTrigger ||
      action > maxRuleAction ||
      reserved !== 0
    ) {
      return { ok: false, code: 'INVALID_DATA' };
    }
    rules.push({
      subject: subject as RuleSubject,
      trigger: trigger as RuleTrigger,
      action: action as RuleAction,
      enabled,
    });
  }

  if (offset !== bodyLen) {
    return { ok: false, code: 'INVALID_DATA' };
  }

  const stage: StageData = {
    version: version as StageVersion,
    themeId: themeId as ThemeId,
    iconId: iconId as IconId,
    titleId: titleId as TitleId,
    twoPlayer,
    seed,
    tiles,
    actors,
    rules,
  };
  if (locked) {
    stage.locked = true;
  }

  return { ok: true, stage };
}

/**
 * Encodes a PaperBoing StageData into Smart Wire Format v1/v2/v3 + CRC16-CCITT + Base45 with `PB1:` prefix.
 * Emits wire v1/v2 whenever only v1/v2 features are used (keeping existing cards 100% byte-identical),
 * and automatically emits wire v3 (4-bit tile + 4-bit runLen RLE) when any v3 feature is present.
 * Enforces strict range validation and the 144-byte / 220-char QR V8-M Alphanumeric ceiling.
 */
export function encodeStage(stage: StageData): EncodeResult {
  const bodyRes = encodeStageBody(stage);
  if (!bodyRes.ok) {
    return bodyRes;
  }

  const body = bodyRes.body;
  const totalBytes = body.length + 2;
  const rawBytes = new Uint8Array(totalBytes);
  rawBytes.set(body, 0);

  // CRC16-CCITT (2 bytes, big-endian)
  const crc = crc16Ccitt(body);
  rawBytes[body.length] = (crc >>> 8) & 0xff;
  rawBytes[body.length + 1] = crc & 0xff;

  const qrText = QR_PREFIX + base45Encode(rawBytes);
  const qrChars = qrText.length;

  if (qrChars > LIMITS.MAX_QR_CHARS) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  return {
    ok: true,
    qrText,
    rawBytes,
    byteLength: rawBytes.length,
    qrChars,
  };
}

/**
 * Decodes a PaperBoing `PB1:` QR payload string into a validated StageData.
 * Never throws: any corrupt, truncated, oversized, or non-PaperBoing input returns `{ ok: false, code }`.
 */
export function decodeStage(qrText: string): DecodeResult {
  if (typeof qrText !== 'string') {
    return { ok: false, code: 'BAD_PREFIX' };
  }

  const trimmed = qrText.trim();
  if (!trimmed.startsWith(QR_PREFIX)) {
    return { ok: false, code: 'BAD_PREFIX' };
  }

  if (trimmed.length > MAX_INPUT_CHARS) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const payload = trimmed.slice(QR_PREFIX.length);
  const raw = base45Decode(payload);
  if (raw === null) {
    return { ok: false, code: 'BAD_BASE45' };
  }

  if (raw.length < MIN_FRAME_BYTES) {
    return { ok: false, code: 'TRUNCATED' };
  }

  const bodyLen = raw.length - 2;
  const storedCrc = (raw[bodyLen]! << 8) | raw[bodyLen + 1]!;
  const computedCrc = crc16Ccitt(raw.subarray(0, bodyLen));
  if (computedCrc !== storedCrc) {
    return { ok: false, code: 'CRC_MISMATCH' };
  }

  if (raw.length > LIMITS.MAX_RAW_BYTES || trimmed.length > LIMITS.MAX_QR_CHARS) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const bodyRes = decodeStageBody(raw.subarray(0, bodyLen));
  if (!bodyRes.ok) {
    return bodyRes;
  }

  return {
    ok: true,
    stage: bodyRes.stage,
    rawBytes: raw.length,
    qrChars: trimmed.length,
  };
}

/**
 * Encodes an ordered Map Pack (2..9 stages) into `PBP1:` + RFC 9285 Base45 + shared CRC16-CCITT.
 * Measures QR ECC M fit for small 55mm card (V<=12) and Pack Cover / Screen (V<=22).
 */
export function encodePack(pack: {
  iconId: IconId;
  titleId: TitleId;
  stages: readonly StageData[];
}): EncodePackResult {
  if (!pack || typeof pack !== 'object' || !Array.isArray(pack.stages)) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (!isIntInRange(pack.iconId, 0, MAX_ICON_ID_V2) || !isIntInRange(pack.titleId, 0, MAX_TITLE_ID_V2)) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  const count = pack.stages.length;
  if (count < PACK_LIMITS.MIN_STAGES || count > PACK_LIMITS.MAX_STAGES) {
    return { ok: false, code: 'INVALID_DATA' };
  }

  const bodies: Uint8Array[] = [];
  let totalBodyLen = 2; // 2-byte pack header

  for (let i = 0; i < count; i++) {
    const st = pack.stages[i];
    if (!st) {
      return { ok: false, code: 'INVALID_DATA' };
    }
    const bodyRes = encodeStageBody(st);
    if (!bodyRes.ok) {
      return bodyRes;
    }
    bodies.push(bodyRes.body);
    totalBodyLen += 1 + bodyRes.body.length;
  }

  const totalBytes = totalBodyLen + 2; // +2 CRC16
  if (totalBytes > PACK_LIMITS.MAX_RAW_BYTES) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const rawBytes = new Uint8Array(totalBytes);
  let offset = 0;
  rawBytes[offset++] = ((PACK_SCHEMA_VERSION & 0x0f) << 4) | (pack.iconId & 0x0f);
  rawBytes[offset++] = ((pack.titleId & 0x0f) << 4) | (count & 0x0f);

  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i]!;
    rawBytes[offset++] = b.length & 0xff;
    rawBytes.set(b, offset);
    offset += b.length;
  }

  const crc = crc16Ccitt(rawBytes.subarray(0, offset));
  rawBytes[offset++] = (crc >>> 8) & 0xff;
  rawBytes[offset++] = crc & 0xff;

  const qrText = PACK_QR_PREFIX + base45Encode(rawBytes);
  const measure = measureQrVersion(qrText, PACK_LIMITS.MAX_COVER_QR_VERSION);
  const qrVersion = measure ? measure.version : null;

  return {
    ok: true,
    qrText,
    rawBytes,
    byteLength: rawBytes.length,
    qrChars: qrText.length,
    qrVersion,
    fitsCardQr: qrVersion !== null && qrVersion <= PACK_LIMITS.MAX_CARD_QR_VERSION,
    fitsCoverQr: qrVersion !== null && qrVersion <= PACK_LIMITS.MAX_COVER_QR_VERSION,
  };
}

/**
 * Decodes a `PBP1:` Map Pack payload into a validated PackData. Never throws.
 */
export function decodePack(qrText: string): DecodePackResult {
  if (typeof qrText !== 'string') {
    return { ok: false, code: 'BAD_PREFIX' };
  }

  const trimmed = qrText.trim();
  if (!trimmed.startsWith(PACK_QR_PREFIX)) {
    return { ok: false, code: 'BAD_PREFIX' };
  }

  if (trimmed.length > MAX_INPUT_CHARS) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const payload = trimmed.slice(PACK_QR_PREFIX.length);
  const raw = base45Decode(payload);
  if (raw === null) {
    return { ok: false, code: 'BAD_BASE45' };
  }

  if (raw.length < 4) {
    return { ok: false, code: 'TRUNCATED' };
  }

  const bodyLen = raw.length - 2;
  const storedCrc = (raw[bodyLen]! << 8) | raw[bodyLen + 1]!;
  const computedCrc = crc16Ccitt(raw.subarray(0, bodyLen));
  if (computedCrc !== storedCrc) {
    return { ok: false, code: 'CRC_MISMATCH' };
  }

  if (raw.length > PACK_LIMITS.MAX_RAW_BYTES) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const packVersion = (raw[0]! >>> 4) & 0x0f;
  if (packVersion !== PACK_SCHEMA_VERSION) {
    return { ok: false, code: 'UNSUPPORTED_VERSION' };
  }

  const iconId = (raw[0]! & 0x0f) as IconId;
  const titleId = ((raw[1]! >>> 4) & 0x0f) as TitleId;
  const stageCount = raw[1]! & 0x0f;

  if (stageCount < PACK_LIMITS.MIN_STAGES || stageCount > PACK_LIMITS.MAX_STAGES) {
    return { ok: false, code: 'INVALID_DATA' };
  }

  let offset = 2;
  const stages: StageData[] = [];
  for (let i = 0; i < stageCount; i++) {
    if (offset >= bodyLen) {
      return { ok: false, code: 'TRUNCATED' };
    }
    const len = raw[offset++]!;
    if (len < 5) {
      return { ok: false, code: 'TRUNCATED' };
    }
    if (len + 2 > LIMITS.MAX_RAW_BYTES) {
      return { ok: false, code: 'TOO_LARGE' };
    }
    if (offset + len > bodyLen) {
      return { ok: false, code: 'TRUNCATED' };
    }
    const stageRes = decodeStageBody(raw.subarray(offset, offset + len));
    if (!stageRes.ok) {
      return stageRes;
    }
    stages.push(stageRes.stage);
    offset += len;
  }

  if (offset !== bodyLen) {
    return { ok: false, code: 'INVALID_DATA' };
  }

  const pack: PackData = {
    version: PACK_SCHEMA_VERSION,
    iconId,
    titleId,
    stages,
  };

  return {
    ok: true,
    pack,
    rawBytes: raw.length,
    qrChars: trimmed.length,
  };
}
