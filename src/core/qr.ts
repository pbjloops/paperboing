import type { QrMatrix } from './types';

/**
 * Pure TypeScript ISO/IEC 18004 QR Code encoder for ECC Level M, Versions 1..22.
 * Zero DOM, Canvas, Browser, or external dependencies; 100% deterministic.
 *
 * Uses Alphanumeric mode (0010) whenever every character is in the 45-char QR
 * Alphanumeric table (which covers 100% of `PB1:` + RFC 9285 Base45 payloads),
 * 2-segment ISO/IEC 18004 [Byte prefix + Alphanumeric suffix] packing when it
 * saves bits (ideal for Camera Link URLs ending in `#PB1:...`), and UTF-8 Byte
 * mode (0100) otherwise.
 */

export type QrEncodingMode = 'alnum' | 'byte' | 'byte+alnum';

export interface QrVersionMeasure {
  readonly version: number;
  readonly bits: number;
  readonly capacityBits: number;
  readonly mode: QrEncodingMode;
  readonly bytePrefixBytes: number;
  readonly alnumSuffixChars: number;
}

const ALNUM_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const ALNUM_TABLE = new Int8Array(128).fill(-1);
for (let i = 0; i < ALNUM_CHARSET.length; i++) {
  ALNUM_TABLE[ALNUM_CHARSET.charCodeAt(i)] = i;
}

interface VersionSpecM {
  readonly version: number;
  readonly totalCodewords: number;
  readonly ecPerBlock: number;
  readonly g1Blocks: number;
  readonly g1Data: number;
  readonly g2Blocks: number;
  readonly g2Data: number;
  readonly alignCoords: readonly number[];
}

// ISO/IEC 18004 Table 9 (ECC Level M) & Annex E Table E.1 (Versions 1..22)
const VERSION_SPECS_M: readonly VersionSpecM[] = [
  { version: 1, totalCodewords: 26, ecPerBlock: 10, g1Blocks: 1, g1Data: 16, g2Blocks: 0, g2Data: 0, alignCoords: [] },
  { version: 2, totalCodewords: 44, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, alignCoords: [6, 18] },
  { version: 3, totalCodewords: 70, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, alignCoords: [6, 22] },
  { version: 4, totalCodewords: 100, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, alignCoords: [6, 26] },
  { version: 5, totalCodewords: 134, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, alignCoords: [6, 30] },
  { version: 6, totalCodewords: 172, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, alignCoords: [6, 34] },
  { version: 7, totalCodewords: 196, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, alignCoords: [6, 22, 38] },
  { version: 8, totalCodewords: 242, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, alignCoords: [6, 24, 42] },
  { version: 9, totalCodewords: 292, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, alignCoords: [6, 26, 46] },
  { version: 10, totalCodewords: 346, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, alignCoords: [6, 28, 50] },
  { version: 11, totalCodewords: 404, ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51, alignCoords: [6, 30, 54] },
  { version: 12, totalCodewords: 466, ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37, alignCoords: [6, 32, 58] },
  { version: 13, totalCodewords: 532, ecPerBlock: 22, g1Blocks: 8, g1Data: 37, g2Blocks: 1, g2Data: 38, alignCoords: [6, 34, 62] },
  { version: 14, totalCodewords: 581, ecPerBlock: 24, g1Blocks: 4, g1Data: 40, g2Blocks: 5, g2Data: 41, alignCoords: [6, 26, 46, 66] },
  { version: 15, totalCodewords: 655, ecPerBlock: 24, g1Blocks: 5, g1Data: 41, g2Blocks: 5, g2Data: 42, alignCoords: [6, 26, 48, 70] },
  { version: 16, totalCodewords: 733, ecPerBlock: 28, g1Blocks: 7, g1Data: 45, g2Blocks: 3, g2Data: 46, alignCoords: [6, 26, 50, 74] },
  { version: 17, totalCodewords: 815, ecPerBlock: 28, g1Blocks: 10, g1Data: 46, g2Blocks: 1, g2Data: 47, alignCoords: [6, 30, 54, 78] },
  { version: 18, totalCodewords: 901, ecPerBlock: 26, g1Blocks: 9, g1Data: 43, g2Blocks: 4, g2Data: 44, alignCoords: [6, 30, 56, 82] },
  { version: 19, totalCodewords: 991, ecPerBlock: 26, g1Blocks: 3, g1Data: 44, g2Blocks: 11, g2Data: 45, alignCoords: [6, 30, 58, 86] },
  { version: 20, totalCodewords: 1085, ecPerBlock: 26, g1Blocks: 3, g1Data: 41, g2Blocks: 13, g2Data: 42, alignCoords: [6, 34, 62, 90] },
  { version: 21, totalCodewords: 1156, ecPerBlock: 26, g1Blocks: 17, g1Data: 42, g2Blocks: 0, g2Data: 0, alignCoords: [6, 28, 50, 72, 94] },
  { version: 22, totalCodewords: 1258, ecPerBlock: 28, g1Blocks: 17, g1Data: 46, g2Blocks: 0, g2Data: 0, alignCoords: [6, 26, 50, 74, 98] },
];

const DEFAULT_MAX_QR_VERSION = 10;
const HARD_MAX_QR_VERSION = 22;

function clampMaxVersion(maxVersion?: number): number {
  if (maxVersion === undefined || !Number.isFinite(maxVersion)) {
    return DEFAULT_MAX_QR_VERSION;
  }
  return Math.max(1, Math.min(HARD_MAX_QR_VERSION, Math.floor(maxVersion)));
}

// GF(256) lookup tables for primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) {
    return 0;
  }
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      const coeff = poly[j]!;
      next[j] = next[j]! ^ coeff;
      next[j + 1] = next[j + 1]! ^ gfMul(coeff, factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    for (let j = 0; j < ecCount - 1; j++) {
      rem[j] = rem[j + 1]!;
    }
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
      }
    }
  }
  return rem;
}

function isAlphanumeric(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 128 || ALNUM_TABLE[code]! < 0) {
      return false;
    }
  }
  return true;
}

/** Pure-TS UTF-8 encoder (avoids relying on TextEncoder in pure-core). */
function encodeUtf8(str: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >>> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(
        0xe0 | (cp >>> 12),
        0x80 | ((cp >>> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (cp >>> 18),
        0x80 | ((cp >>> 12) & 0x3f),
        0x80 | ((cp >>> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

class BitBuffer {
  private readonly bits: number[] = [];

  append(value: number, bitLength: number): void {
    for (let i = bitLength - 1; i >= 0; i--) {
      this.bits.push((value >>> i) & 1);
    }
  }

  get length(): number {
    return this.bits.length;
  }

  toBytes(targetBytes: number): Uint8Array {
    const capacityBits = targetBytes * 8;
    const terminatorLen = Math.min(4, capacityBits - this.bits.length);
    this.append(0, terminatorLen);

    const mod8 = this.bits.length & 7;
    if (mod8 !== 0) {
      this.append(0, 8 - mod8);
    }

    const bytes = new Uint8Array(targetBytes);
    const writtenBytes = this.bits.length >>> 3;
    for (let b = 0; b < writtenBytes; b++) {
      let val = 0;
      const base = b << 3;
      for (let k = 0; k < 8; k++) {
        val = (val << 1) | this.bits[base + k]!;
      }
      bytes[b] = val;
    }

    let padToggle = 0;
    for (let b = writtenBytes; b < targetBytes; b++) {
      bytes[b] = padToggle === 0 ? 0xec : 0x11;
      padToggle ^= 1;
    }

    return bytes;
  }
}

function dataCodewordCount(spec: VersionSpecM): number {
  return spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
}

interface QrEncodingPlan extends QrVersionMeasure {
  readonly spec: VersionSpecM;
  readonly prefixUtf8: Uint8Array | null;
  readonly alnumSuffix: string;
}

function alnumSegmentBits(charCount: number, version: number): number {
  const countBits = version <= 9 ? 9 : 11;
  return 4 + countBits + Math.floor(charCount / 2) * 11 + ((charCount & 1) !== 0 ? 6 : 0);
}

function byteSegmentBits(byteCount: number, version: number): number {
  const countBits = version <= 9 ? 8 : 16;
  return 4 + countBits + byteCount * 8;
}

function encodeAlnumSegment(buf: BitBuffer, str: string, version: number): void {
  buf.append(0b0010, 4);
  buf.append(str.length, version <= 9 ? 9 : 11);
  let idx = 0;
  for (; idx + 1 < str.length; idx += 2) {
    const v0 = ALNUM_TABLE[str.charCodeAt(idx)]!;
    const v1 = ALNUM_TABLE[str.charCodeAt(idx + 1)]!;
    buf.append(v0 * 45 + v1, 11);
  }
  if (idx < str.length) {
    buf.append(ALNUM_TABLE[str.charCodeAt(idx)]!, 6);
  }
}

function encodeByteSegment(buf: BitBuffer, bytes: Uint8Array, version: number): void {
  buf.append(0b0100, 4);
  buf.append(bytes.length, version <= 9 ? 8 : 16);
  for (let b = 0; b < bytes.length; b++) {
    buf.append(bytes[b]!, 8);
  }
}

function planQrEncoding(text: string, maxVersion = DEFAULT_MAX_QR_VERSION): QrEncodingPlan | null {
  const cappedMax = clampMaxVersion(maxVersion);
  if (isAlphanumeric(text)) {
    const charCount = text.length;
    for (let i = 0; i < VERSION_SPECS_M.length; i++) {
      const spec = VERSION_SPECS_M[i]!;
      if (spec.version > cappedMax) break;
      const capacityBits = dataCodewordCount(spec) * 8;
      const bits = alnumSegmentBits(charCount, spec.version);
      if (bits <= capacityBits) {
        return {
          spec,
          version: spec.version,
          bits,
          capacityBits,
          mode: 'alnum',
          bytePrefixBytes: 0,
          alnumSuffixChars: charCount,
          prefixUtf8: null,
          alnumSuffix: text,
        };
      }
    }
    return null;
  }

  // Scan backward from end for longest QR-Alphanumeric suffix (surrogate-safe:
  // UTF-16 surrogates and all multibyte code points fail `code < 128`).
  let splitIdx = text.length;
  while (splitIdx > 0) {
    const code = text.charCodeAt(splitIdx - 1);
    if (code < 128 && ALNUM_TABLE[code]! >= 0) {
      splitIdx -= 1;
    } else {
      break;
    }
  }

  const prefixUtf8 = encodeUtf8(text.slice(0, splitIdx));
  const B = prefixUtf8.length;
  const alnumSuffix = text.slice(splitIdx);
  const A = alnumSuffix.length;
  const totalBytes = B + A;

  for (let i = 0; i < VERSION_SPECS_M.length; i++) {
    const spec = VERSION_SPECS_M[i]!;
    if (spec.version > cappedMax) break;
    const capacityBits = dataCodewordCount(spec) * 8;
    const byteOnlyBits = byteSegmentBits(totalBytes, spec.version);
    const splitBits =
      B > 0 && A > 0
        ? byteSegmentBits(B, spec.version) + alnumSegmentBits(A, spec.version)
        : Number.POSITIVE_INFINITY;
    const useSplit = B > 0 && A > 0 && splitBits < byteOnlyBits;
    const requiredBits = useSplit ? splitBits : byteOnlyBits;

    if (requiredBits <= capacityBits) {
      if (useSplit) {
        return {
          spec,
          version: spec.version,
          bits: splitBits,
          capacityBits,
          mode: 'byte+alnum',
          bytePrefixBytes: B,
          alnumSuffixChars: A,
          prefixUtf8,
          alnumSuffix,
        };
      }
      const fullUtf8 = A === 0 ? prefixUtf8 : encodeUtf8(text);
      return {
        spec,
        version: spec.version,
        bits: byteOnlyBits,
        capacityBits,
        mode: 'byte',
        bytePrefixBytes: fullUtf8.length,
        alnumSuffixChars: 0,
        prefixUtf8: fullUtf8,
        alnumSuffix: '',
      };
    }
  }

  return null;
}

/**
 * Measures the minimum ISO/IEC 18004 ECC Level M QR version (1..maxVersion, default 10)
 * and bit budget for `text`, returning `null` if it exceeds that version's capacity. Never throws.
 */
export function measureQrVersion(
  text: string,
  maxVersion = DEFAULT_MAX_QR_VERSION,
): QrVersionMeasure | null {
  if (typeof text !== 'string') {
    return null;
  }
  const plan = planQrEncoding(text, maxVersion);
  if (!plan) {
    return null;
  }
  return {
    version: plan.version,
    bits: plan.bits,
    capacityBits: plan.capacityBits,
    mode: plan.mode,
    bytePrefixBytes: plan.bytePrefixBytes,
    alnumSuffixChars: plan.alnumSuffixChars,
  };
}

function selectVersionAndEncodeData(
  text: string,
  maxVersion = DEFAULT_MAX_QR_VERSION,
): { spec: VersionSpecM; dataBytes: Uint8Array } {
  const capped = clampMaxVersion(maxVersion);
  const plan = planQrEncoding(text, capped);
  if (!plan) {
    throw new RangeError(`QR payload exceeds Version ${capped}-M capacity`);
  }

  const capacityBytes = dataCodewordCount(plan.spec);
  const buf = new BitBuffer();

  if (plan.mode === 'alnum') {
    encodeAlnumSegment(buf, plan.alnumSuffix, plan.spec.version);
  } else if (plan.mode === 'byte') {
    encodeByteSegment(buf, plan.prefixUtf8!, plan.spec.version);
  } else {
    encodeByteSegment(buf, plan.prefixUtf8!, plan.spec.version);
    encodeAlnumSegment(buf, plan.alnumSuffix, plan.spec.version);
  }

  return { spec: plan.spec, dataBytes: buf.toBytes(capacityBytes) };
}

function interleaveBlocks(spec: VersionSpecM, dataBytes: Uint8Array): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i++) {
    const block = dataBytes.subarray(offset, offset + spec.g1Data);
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEcc(block, spec.ecPerBlock));
    offset += spec.g1Data;
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const block = dataBytes.subarray(offset, offset + spec.g2Data);
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEcc(block, spec.ecPerBlock));
    offset += spec.g2Data;
  }

  const out = new Uint8Array(spec.totalCodewords);
  let outPos = 0;

  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let col = 0; col < maxDataLen; col++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      const block = dataBlocks[b]!;
      if (col < block.length) {
        out[outPos++] = block[col]!;
      }
    }
  }

  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      out[outPos++] = ecBlocks[b]![col]!;
    }
  }

  return out;
}

/** 15-bit BCH format info for ECC Level M (00) + mask (0..7), XORed with 0x5412. */
function computeFormatBitsM(mask: number): number {
  const data = (0b00 << 3) | (mask & 0x07);
  let rem = data << 10;
  for (let bit = 14; bit >= 10; bit--) {
    if (((rem >>> bit) & 1) !== 0) {
      rem ^= 0x537 << (bit - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
}

/** 18-bit Golay version info for Versions 7..10 (generator polynomial 0x1F25). */
function computeVersionBits(version: number): number {
  let rem = version << 12;
  for (let bit = 17; bit >= 12; bit--) {
    if (((rem >>> bit) & 1) !== 0) {
      rem ^= 0x1f25 << (bit - 12);
    }
  }
  return (version << 12) | rem;
}

function setFunctionModule(
  modules: Uint8Array,
  isFunction: Uint8Array,
  size: number,
  x: number,
  y: number,
  dark: boolean,
): void {
  const idx = y * size + x;
  modules[idx] = dark ? 1 : 0;
  isFunction[idx] = 1;
}

function drawFinderPattern(
  modules: Uint8Array,
  isFunction: Uint8Array,
  size: number,
  originX: number,
  originY: number,
): void {
  for (let dy = -1; dy <= 7; dy++) {
    const y = originY + dy;
    if (y < 0 || y >= size) continue;
    for (let dx = -1; dx <= 7; dx++) {
      const x = originX + dx;
      if (x < 0 || x >= size) continue;
      const inFinder = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
      const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      const dark = inFinder && dist !== 2;
      setFunctionModule(modules, isFunction, size, x, y, dark);
    }
  }
}

function drawAlignmentPattern(
  modules: Uint8Array,
  isFunction: Uint8Array,
  size: number,
  cx: number,
  cy: number,
): void {
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const dist = Math.max(Math.abs(dx), Math.abs(dy));
      setFunctionModule(modules, isFunction, size, cx + dx, cy + dy, dist !== 1);
    }
  }
}

function drawFormatInfo(modules: Uint8Array, size: number, mask: number): void {
  const bits = computeFormatBitsM(mask);

  // Copy 1: around top-left finder
  const tlX = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < 8; i++) {
    const bit = (bits >>> (14 - i)) & 1;
    modules[8 * size + tlX[i]!] = bit;
  }
  const tlY = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < 7; i++) {
    const bit = (bits >>> (6 - i)) & 1;
    modules[tlY[i]! * size + 8] = bit;
  }

  // Copy 2: bottom-left (bits 14..8) and top-right (bits 7..0)
  for (let i = 0; i < 7; i++) {
    const bit = (bits >>> (14 - i)) & 1;
    modules[(size - 1 - i) * size + 8] = bit;
  }
  for (let i = 0; i < 8; i++) {
    const bit = (bits >>> (7 - i)) & 1;
    modules[8 * size + (size - 8 + i)] = bit;
  }
}

function drawVersionInfo(
  modules: Uint8Array,
  isFunction: Uint8Array,
  size: number,
  version: number,
): void {
  if (version < 7) {
    return;
  }
  const bits = computeVersionBits(version);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) === 1;
    const a = Math.floor(i / 3);
    const b = size - 11 + (i % 3);
    // Bottom-left 6x3 block
    setFunctionModule(modules, isFunction, size, a, b, dark);
    // Top-right 3x6 block
    setFunctionModule(modules, isFunction, size, b, a, dark);
  }
}

function buildBaseMatrix(
  spec: VersionSpecM,
  codewords: Uint8Array,
): { size: number; modules: Uint8Array; isFunction: Uint8Array } {
  const size = 17 + 4 * spec.version;
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  // 1. Finder patterns + separators
  drawFinderPattern(modules, isFunction, size, 0, 0);
  drawFinderPattern(modules, isFunction, size, size - 7, 0);
  drawFinderPattern(modules, isFunction, size, 0, size - 7);

  // 2. Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = (i & 1) === 0;
    setFunctionModule(modules, isFunction, size, i, 6, dark);
    setFunctionModule(modules, isFunction, size, 6, i, dark);
  }

  // 3. Alignment patterns (V2..V10)
  const coords = spec.alignCoords;
  if (coords.length > 0) {
    const first = coords[0]!;
    const last = coords[coords.length - 1]!;
    for (let iy = 0; iy < coords.length; iy++) {
      const cy = coords[iy]!;
      for (let ix = 0; ix < coords.length; ix++) {
        const cx = coords[ix]!;
        const hitsFinder =
          (cx === first && cy === first) ||
          (cx === first && cy === last) ||
          (cx === last && cy === first);
        if (!hitsFinder) {
          drawAlignmentPattern(modules, isFunction, size, cx, cy);
        }
      }
    }
  }

  // 4. Reserve format information modules + dark module
  for (let x = 0; x <= 8; x++) {
    isFunction[8 * size + x] = 1;
  }
  for (let y = 0; y <= 8; y++) {
    isFunction[y * size + 8] = 1;
  }
  for (let x = size - 8; x < size; x++) {
    isFunction[8 * size + x] = 1;
  }
  for (let y = size - 7; y < size; y++) {
    isFunction[y * size + 8] = 1;
  }
  setFunctionModule(modules, isFunction, size, 8, 4 * spec.version + 9, true);

  // 5. Version information (V7..V10)
  drawVersionInfo(modules, isFunction, size, spec.version);

  // 6. Zigzag codeword bit placement (right-to-left 2-col strips, skipping col 6)
  const totalBits = codewords.length * 8;
  let bitIdx = 0;
  let goingUp = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }
    for (let step = 0; step < size; step++) {
      const y = goingUp ? size - 1 - step : step;
      for (let colOffset = 0; colOffset < 2; colOffset++) {
        const x = right - colOffset;
        const idx = y * size + x;
        if (isFunction[idx] === 0) {
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          modules[idx] = bit;
        }
      }
    }
    goingUp = !goingUp;
  }

  return { size, modules, isFunction };
}

function maskCondition(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return ((y + x) & 1) === 0;
    case 1:
      return (y & 1) === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (y + x) % 3 === 0;
    case 4:
      return ((Math.floor(y / 2) + Math.floor(x / 3)) & 1) === 0;
    case 5:
      return ((y * x) & 1) + ((y * x) % 3) === 0;
    case 6:
      return ((((y * x) & 1) + ((y * x) % 3)) & 1) === 0;
    case 7:
      return ((((y + x) & 1) + ((y * x) % 3)) & 1) === 0;
    default:
      return false;
  }
}

function applyMask(
  baseModules: Uint8Array,
  isFunction: Uint8Array,
  size: number,
  mask: number,
): Uint8Array {
  const masked = new Uint8Array(baseModules);
  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    for (let x = 0; x < size; x++) {
      const idx = rowOff + x;
      if (isFunction[idx] === 0 && maskCondition(mask, x, y)) {
        masked[idx] = masked[idx]! ^ 1;
      }
    }
  }
  drawFormatInfo(masked, size, mask);
  return masked;
}

const FINDER_PATTERN_A = 0b10111010000;
const FINDER_PATTERN_B = 0b00001011101;
const FINDER_PATTERN_MASK = 0x7ff;

/** Evaluates ISO/IEC 18004 Table 11 penalty score (Rules 1..4). */
function computePenalty(modules: Uint8Array, size: number): number {
  let penalty = 0;
  let darkCount = 0;

  // Rule 1 & Rule 3 along rows
  for (let y = 0; y < size; y++) {
    const rowOff = y * size;
    let runColor = modules[rowOff]!;
    let runLen = 1;
    let bitWindow = runColor;
    darkCount += runColor;

    for (let x = 1; x < size; x++) {
      const bit = modules[rowOff + x]!;
      darkCount += bit;

      if (bit === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) {
          penalty += 3 + (runLen - 5);
        }
        runColor = bit;
        runLen = 1;
      }

      bitWindow = ((bitWindow << 1) | bit) & FINDER_PATTERN_MASK;
      if (x >= 10 && (bitWindow === FINDER_PATTERN_A || bitWindow === FINDER_PATTERN_B)) {
        penalty += 40;
      }
    }
    if (runLen >= 5) {
      penalty += 3 + (runLen - 5);
    }
  }

  // Rule 1 & Rule 3 along columns
  for (let x = 0; x < size; x++) {
    let runColor = modules[x]!;
    let runLen = 1;
    let bitWindow = runColor;

    for (let y = 1; y < size; y++) {
      const bit = modules[y * size + x]!;
      if (bit === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) {
          penalty += 3 + (runLen - 5);
        }
        runColor = bit;
        runLen = 1;
      }

      bitWindow = ((bitWindow << 1) | bit) & FINDER_PATTERN_MASK;
      if (y >= 10 && (bitWindow === FINDER_PATTERN_A || bitWindow === FINDER_PATTERN_B)) {
        penalty += 40;
      }
    }
    if (runLen >= 5) {
      penalty += 3 + (runLen - 5);
    }
  }

  // Rule 2: 2x2 same-color blocks
  for (let y = 0; y < size - 1; y++) {
    const r0 = y * size;
    const r1 = r0 + size;
    for (let x = 0; x < size - 1; x++) {
      const c = modules[r0 + x]!;
      if (c === modules[r0 + x + 1]! && c === modules[r1 + x]! && c === modules[r1 + x + 1]!) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark module ratio balance
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

/**
 * Encodes `text` into a standard ISO/IEC 18004 QR Code matrix at ECC Level M (Versions 1..22, default cap 10).
 * Automatically uses Alphanumeric mode, 2-segment Byte+Alphanumeric packing, or UTF-8 Byte mode.
 */
export function encodeQrMatrix(text: string, opts?: { maxVersion?: number }): QrMatrix {
  const { spec, dataBytes } = selectVersionAndEncodeData(text, opts?.maxVersion);
  const codewords = interleaveBlocks(spec, dataBytes);
  const { size, modules: baseModules, isFunction } = buildBaseMatrix(spec, codewords);

  let bestModules = applyMask(baseModules, isFunction, size, 0);
  let bestPenalty = computePenalty(bestModules, size);

  for (let mask = 1; mask < 8; mask++) {
    const candidate = applyMask(baseModules, isFunction, size, mask);
    const penalty = computePenalty(candidate, size);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = candidate;
    }
  }

  return {
    version: spec.version,
    size,
    modules: bestModules,
  };
}
