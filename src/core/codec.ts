import {
  GRID_H,
  GRID_W,
  LIMITS,
  QR_PREFIX,
  SCHEMA_VERSION,
  TILE_COUNT,
  type ActorKind,
  type ActorSpawn,
  type DecodeResult,
  type EncodeResult,
  type IconId,
  type Rule,
  type RuleAction,
  type RuleSubject,
  type RuleTrigger,
  type StageData,
  type ThemeId,
  type TitleId,
} from './types';

const BASE45_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

const BASE45_DECODE_TABLE = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE45_ALPHABET.length; i++) {
  BASE45_DECODE_TABLE[BASE45_ALPHABET.charCodeAt(i)] = i;
}

const MAX_THEME_ID = 3;
const MAX_ICON_ID = 7;
const MAX_TITLE_ID = 7;
const MAX_TILE_ID = 7;
const MAX_ACTOR_KIND = 9;
const MAX_ACTOR_PARAM = 15;
const MAX_RULE_SUBJECT = 1;
const MAX_RULE_TRIGGER = 7;
const MAX_RULE_ACTION = 6;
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
 * Encodes a PaperBoing StageData into Wire Format v1 + CRC16-CCITT + Base45 with `PB1:` prefix.
 * Enforces strict range validation and the 144-byte / 220-char QR V8-M Alphanumeric ceiling.
 */
export function encodeStage(stage: StageData): EncodeResult {
  if (!stage || typeof stage !== 'object') {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (stage.version !== SCHEMA_VERSION) {
    return { ok: false, code: 'UNSUPPORTED_VERSION' };
  }
  if (
    !isIntInRange(stage.themeId, 0, MAX_THEME_ID) ||
    !isIntInRange(stage.iconId, 0, MAX_ICON_ID) ||
    !isIntInRange(stage.titleId, 0, MAX_TITLE_ID) ||
    typeof stage.twoPlayer !== 'boolean' ||
    !isIntInRange(stage.seed, 0, MAX_SEED)
  ) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (!(stage.tiles instanceof Uint8Array) || stage.tiles.length !== TILE_COUNT) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  for (let i = 0; i < TILE_COUNT; i++) {
    if (!isIntInRange(stage.tiles[i]!, 0, MAX_TILE_ID)) {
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
      !isIntInRange(actor.kind, 0, MAX_ACTOR_KIND) ||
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
      !isIntInRange(rule.trigger, 0, MAX_RULE_TRIGGER) ||
      !isIntInRange(rule.action, 0, MAX_RULE_ACTION) ||
      typeof rule.enabled !== 'boolean'
    ) {
      return { ok: false, code: 'INVALID_DATA' };
    }
  }

  const rleTiles = encodeTilesRle(stage.tiles);
  const useRle = rleTiles.length < TILE_COUNT / 2;
  const tileBytes = useRle ? rleTiles : encodeTilesNibble(stage.tiles);

  const actorBytesLen = 1 + stage.actors.length * 2;
  const ruleBytesLen = stage.rules.length * 2;
  const totalBytes = 5 + tileBytes.length + actorBytesLen + ruleBytesLen + 2;

  if (totalBytes > LIMITS.MAX_RAW_BYTES) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const rawBytes = new Uint8Array(totalBytes);
  let offset = 0;

  // Header (5 bytes, big-endian)
  const flags = (stage.twoPlayer ? 1 : 0) | (useRle ? 2 : 0);
  rawBytes[offset++] = ((SCHEMA_VERSION & 0x0f) << 4) | (stage.themeId & 0x0f);
  rawBytes[offset++] = ((stage.iconId & 0x0f) << 4) | (stage.titleId & 0x0f);
  rawBytes[offset++] = ((flags & 0x0f) << 4) | (stage.rules.length & 0x0f);
  rawBytes[offset++] = (stage.seed >>> 8) & 0xff;
  rawBytes[offset++] = stage.seed & 0xff;

  // Tiles
  rawBytes.set(tileBytes, offset);
  offset += tileBytes.length;

  // Actors (1 + 2*N bytes)
  rawBytes[offset++] = stage.actors.length & 0xff;
  for (let i = 0; i < stage.actors.length; i++) {
    const actor = stage.actors[i]!;
    rawBytes[offset++] = ((actor.kind & 0x0f) << 4) | (actor.param & 0x0f);
    rawBytes[offset++] = ((actor.gx & 0x0f) << 4) | (actor.gy & 0x0f);
  }

  // Rules (2*R bytes)
  for (let i = 0; i < stage.rules.length; i++) {
    const rule = stage.rules[i]!;
    rawBytes[offset++] = ((rule.subject & 0x0f) << 4) | (rule.trigger & 0x0f);
    rawBytes[offset++] = ((rule.action & 0x0f) << 4) | ((rule.enabled ? 1 : 0) << 3);
  }

  // CRC16-CCITT (2 bytes, big-endian)
  const crc = crc16Ccitt(rawBytes.subarray(0, offset));
  rawBytes[offset++] = (crc >>> 8) & 0xff;
  rawBytes[offset++] = crc & 0xff;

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

  const version = (raw[0]! >>> 4) & 0x0f;
  if (version !== SCHEMA_VERSION) {
    return { ok: false, code: 'UNSUPPORTED_VERSION' };
  }

  if (raw.length > LIMITS.MAX_RAW_BYTES || trimmed.length > LIMITS.MAX_QR_CHARS) {
    return { ok: false, code: 'TOO_LARGE' };
  }

  const themeId = raw[0]! & 0x0f;
  const iconId = (raw[1]! >>> 4) & 0x0f;
  const titleId = raw[1]! & 0x0f;
  const flags = (raw[2]! >>> 4) & 0x0f;
  const ruleCount = raw[2]! & 0x0f;
  const seed = (raw[3]! << 8) | raw[4]!;

  if (
    themeId > MAX_THEME_ID ||
    iconId > MAX_ICON_ID ||
    titleId > MAX_TITLE_ID ||
    (flags & 0x0c) !== 0 ||
    ruleCount > LIMITS.MAX_RULES
  ) {
    return { ok: false, code: 'INVALID_DATA' };
  }

  const twoPlayer = (flags & 1) !== 0;
  const tileRle = (flags & 2) !== 0;

  let offset = 5;
  const tiles = new Uint8Array(TILE_COUNT);

  if (tileRle) {
    let cell = 0;
    while (cell < TILE_COUNT) {
      if (offset >= bodyLen) {
        return { ok: false, code: 'INVALID_RLE' };
      }
      const runByte = raw[offset++]!;
      const tile = (runByte >>> 5) & 0x07;
      const runLen = (runByte & 0x1f) + 1;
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
      const byte = raw[offset++]!;
      const hi = (byte >>> 4) & 0x0f;
      const lo = byte & 0x0f;
      if (hi > MAX_TILE_ID || lo > MAX_TILE_ID) {
        return { ok: false, code: 'INVALID_DATA' };
      }
      tiles[i * 2] = hi;
      tiles[i * 2 + 1] = lo;
    }
  }

  if (offset >= bodyLen) {
    return { ok: false, code: 'TRUNCATED' };
  }
  const actorCount = raw[offset++]!;
  if (actorCount > LIMITS.MAX_ACTORS) {
    return { ok: false, code: 'INVALID_DATA' };
  }
  if (offset + actorCount * 2 > bodyLen) {
    return { ok: false, code: 'TRUNCATED' };
  }

  const actors: ActorSpawn[] = [];
  for (let i = 0; i < actorCount; i++) {
    const b0 = raw[offset++]!;
    const b1 = raw[offset++]!;
    const kind = (b0 >>> 4) & 0x0f;
    const param = b0 & 0x0f;
    const gx = (b1 >>> 4) & 0x0f;
    const gy = b1 & 0x0f;
    if (kind > MAX_ACTOR_KIND || gx >= GRID_W || gy >= GRID_H) {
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
    const b0 = raw[offset++]!;
    const b1 = raw[offset++]!;
    const subject = (b0 >>> 4) & 0x0f;
    const trigger = b0 & 0x0f;
    const action = (b1 >>> 4) & 0x0f;
    const enabled = ((b1 >>> 3) & 1) === 1;
    const reserved = b1 & 0x07;
    if (
      subject > MAX_RULE_SUBJECT ||
      trigger > MAX_RULE_TRIGGER ||
      action > MAX_RULE_ACTION ||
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
    version: SCHEMA_VERSION,
    themeId: themeId as ThemeId,
    iconId: iconId as IconId,
    titleId: titleId as TitleId,
    twoPlayer,
    seed,
    tiles,
    actors,
    rules,
  };

  return {
    ok: true,
    stage,
    rawBytes: raw.length,
    qrChars: trimmed.length,
  };
}
