import { afterEach, describe, expect, it, vi } from 'vitest';
import { base45Encode, decodeStage, encodePack, encodeStage } from '../src/core/codec';
import { STARTER_PACK, STARTER_STAGES } from '../src/core/presets';
import { encodeQrMatrix, measureQrVersion } from '../src/core/qr';
import {
  ACTOR,
  GRID_W,
  PACK_LIMITS,
  QR_PREFIX,
  RULE_ACTION,
  RULE_SUBJECT,
  RULE_TRIGGER,
  SCHEMA_VERSION,
  THEME,
  TILE,
  TILE_COUNT,
  cloneStage,
  tileIndex,
  type IconId,
  type StageData,
} from '../src/core/types';
import { renderQrToRgba } from '../src/qr/cardSvg';
import {
  CARD_HEIGHT,
  CARD_PNG_HEIGHT,
  CARD_PNG_WIDTH,
  CARD_WIDTH,
  computeQrPlateGeometry,
  downloadTradingCardPng,
  renderTradingCardPngCanvas,
} from '../src/qr/cardPng';
import {
  decodeAnyQrFromImageData,
  decodeQrFromImageData,
  downscaleRgba,
} from '../src/qr/scanner';
import {
  CAMERA_LINK_LIMITS,
  clearLocationHashSafely,
  decodeAnyQrPayload,
  decodeQrPayload,
  encodeCameraUrl,
  encodePackCameraUrl,
  escapeBase45ForFragment,
  resolvePublicQrBase,
  utf8ByteLength,
} from '../src/qr/urlCodec';

const TEST_BASE = 'https://boing.example/play/';

function expectStagesEqual(actual: StageData, expected: StageData): void {
  expect(actual.version).toBe(expected.version);
  expect(actual.themeId).toBe(expected.themeId);
  expect(actual.iconId).toBe(expected.iconId);
  expect(actual.titleId).toBe(expected.titleId);
  expect(actual.twoPlayer).toBe(expected.twoPlayer);
  expect(actual.locked).toBe(expected.locked);
  expect(actual.seed).toBe(expected.seed);
  expect(Array.from(actual.tiles)).toEqual(Array.from(expected.tiles));
  expect(actual.actors).toEqual(expected.actors);
  expect(actual.rules).toEqual(expected.rules);
}

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgba(color: string): [number, number, number, number] {
  const c = color.trim().toLowerCase();
  if (c === '#000' || c === '#000000') return [0, 0, 0, 255];
  if (c === '#fff' || c === '#ffffff') return [255, 255, 255, 255];
  if (c.startsWith('#') && c.length === 7) {
    return [
      Number.parseInt(c.slice(1, 3), 16),
      Number.parseInt(c.slice(3, 5), 16),
      Number.parseInt(c.slice(5, 7), 16),
      255,
    ];
  }
  return [243, 231, 212, 255];
}

/**
 * Lightweight Canvas2D mock that genuinely rasterizes `fillRect` into an RGBA buffer
 * while tracking draw calls, text, and `imageSmoothingEnabled` state.
 */
function createRasterMockCanvas(initialW = 1, initialH = 1) {
  let width = initialW;
  let height = initialH;
  let pixels = new Uint8ClampedArray(width * height * 4);
  const fillRectCalls: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    fillStyle: string;
    smoothing: boolean;
  }> = [];
  const texts: string[] = [];
  let drawImageCount = 0;

  const resize = () => {
    pixels = new Uint8ClampedArray(Math.max(1, width) * Math.max(1, height) * 4);
  };

  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    imageSmoothingEnabled: true,
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    clip() {},
    translate() {},
    scale() {},
    rotate() {},
    fill() {},
    stroke() {},
    strokeRect() {},
    drawImage() {
      drawImageCount++;
    },
    fillText(text: string) {
      texts.push(text);
    },
    fillRect(x: number, y: number, w: number, h: number) {
      fillRectCalls.push({
        x,
        y,
        w,
        h,
        fillStyle: String(this.fillStyle),
        smoothing: this.imageSmoothingEnabled,
      });
      const [r, g, b, a] = hexToRgba(String(this.fillStyle));
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(width, Math.ceil(x + w));
      const y1 = Math.min(height, Math.ceil(y + h));
      for (let py = y0; py < y1; py++) {
        const rowOff = py * width;
        for (let px = x0; px < x1; px++) {
          const o = (rowOff + px) * 4;
          pixels[o] = r;
          pixels[o + 1] = g;
          pixels[o + 2] = b;
          pixels[o + 3] = a;
        }
      }
    },
  };

  const canvas = {
    get width() {
      return width;
    },
    set width(v: number) {
      width = v;
      resize();
    },
    get height() {
      return height;
    },
    set height(v: number) {
      height = v;
      resize();
    },
    getContext(kind: string) {
      return kind === '2d' ? ctx : null;
    },
    toDataURL: () => 'data:image/png;base64,AAAA',
    toBlob: (cb: (blob: Blob | null) => void) => cb(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })),
  };

  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    getPixels: () => pixels,
    fillRectCalls,
    texts,
    getDrawImageCount: () => drawImageCount,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('URL QR Codec (urlCodec.ts)', () => {
  it('counts UTF-8 bytes accurately across ASCII, Latin, BMP, and surrogate pairs', () => {
    expect(utf8ByteLength('')).toBe(0);
    expect(utf8ByteLength('PB1:ABC')).toBe(7);
    expect(utf8ByteLength('Frösche')).toBe(8); // ö = 2 bytes
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('🐸')).toBe(4);
  });

  it('escapes % before spaces and preserves fragment-safe Base45 punctuation', () => {
    const raw = 'PB1:4728 4%OP2.3F81%00$*+-./:';
    const escaped = escapeBase45ForFragment(raw);
    expect(escaped).toBe('PB1:4728%204%25OP2.3F81%2500$*+-./:');
    expect(decodeURIComponent(escaped)).toBe(raw);
  });

  it('round-trips all 3 frozen starters (including Chili Dash with % and spaces) through Camera Link QR -> RGBA -> scanner', () => {
    expect(STARTER_STAGES.length).toBe(3);

    for (let i = 0; i < STARTER_STAGES.length; i++) {
      const stage = STARTER_STAGES[i]!;
      const encoded = encodeStage(stage);
      expect(encoded.ok).toBe(true);
      if (!encoded.ok) continue;

      if (i === 1) {
        // Starter 2 (Chili Dash) specifically contains literal '%' and ' ' in Base45!
        expect(encoded.qrText).toContain('%');
        expect(encoded.qrText).toContain(' ');
      }

      const camUrl = encodeCameraUrl(encoded.qrText, TEST_BASE);
      expect(camUrl.ok).toBe(true);
      if (!camUrl.ok) continue;

      expect(camUrl.url.startsWith(`${TEST_BASE}#PB1:`)).toBe(true);
      expect(camUrl.url).not.toContain(' ');
      expect(camUrl.fitsRecommended).toBe(true);
      expect(camUrl.fitsHardCap).toBe(true);
      expect(camUrl.byteLength).toBeLessThanOrEqual(CAMERA_LINK_LIMITS.RECOMMENDED_MAX_BYTES);

      // Encode Camera Link URL into Byte-mode QR matrix -> RGBA -> decodeQrFromImageData
      const matrix = encodeQrMatrix(camUrl.url);
      expect(matrix.version).toBeLessThanOrEqual(8);

      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
      const scan = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
      expect(scan.ok).toBe(true);
      if (!scan.ok) continue;

      // Scanner MUST normalize qrText back to canonical raw PB1:... (host-free!)
      expect(scan.qrText).toBe(encoded.qrText);
      expect(scan.rawBytes).toBe(encoded.byteLength);
      expect(scan.qrChars).toBe(encoded.qrChars);
      expectStagesEqual(scan.stage, stage);
    }
  });

  it('round-trips all 16 STARTER_PACK levels (including v2 #9..#12 & v3 Winter #13..#16, V<=8-M safe) and a v2 locked:true stage through Camera Link QR -> RGBA -> scanner', () => {
    expect(STARTER_PACK.length).toBe(16);

    for (let i = 0; i < STARTER_PACK.length; i++) {
      const stage = STARTER_PACK[i]!;
      const encoded = encodeStage(stage);
      expect(encoded.ok, `STARTER_PACK[${i}] encode`).toBe(true);
      if (!encoded.ok) continue;

      const camUrl = encodeCameraUrl(encoded.qrText, TEST_BASE);
      expect(camUrl.ok, `STARTER_PACK[${i}] Camera Link`).toBe(true);
      if (!camUrl.ok) continue;

      expect(camUrl.url.startsWith(`${TEST_BASE}#PB1:`)).toBe(true);
      expect(camUrl.fitsRecommended, `STARTER_PACK[${i}] must fit V<=8-M`).toBe(true);
      expect(camUrl.version, `STARTER_PACK[${i}] QR version <= 8`).toBeLessThanOrEqual(8);

      const matrix = encodeQrMatrix(camUrl.url);
      expect(matrix.version).toBeLessThanOrEqual(8);

      const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
      const scan = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
      expect(scan.ok, `STARTER_PACK[${i}] scan`).toBe(true);
      if (!scan.ok) continue;

      expect(scan.qrText).toBe(encoded.qrText);
      expectStagesEqual(scan.stage, stage);
    }

    // Verify v2 locked:true stage preserves locked:true through Camera Link URL -> RGBA -> scanner
    const lockedStage = cloneStage(STARTER_PACK[8]!); // #9 Switch Vault (v2)
    lockedStage.locked = true;
    const lockedEnc = encodeStage(lockedStage);
    expect(lockedEnc.ok).toBe(true);
    if (!lockedEnc.ok) return;

    const lockedCam = encodeCameraUrl(lockedEnc.qrText, TEST_BASE);
    expect(lockedCam.ok).toBe(true);
    if (!lockedCam.ok) return;
    expect(lockedCam.version).toBeLessThanOrEqual(8);

    const lockedMatrix = encodeQrMatrix(lockedCam.url);
    const lockedRgba = renderQrToRgba(lockedMatrix, { quietZone: 4, scale: 5 });
    const lockedScan = decodeQrFromImageData(lockedRgba.data, lockedRgba.width, lockedRgba.height);
    expect(lockedScan.ok).toBe(true);
    if (!lockedScan.ok) return;

    expect(lockedScan.qrText).toBe(lockedEnc.qrText);
    expect(lockedScan.stage.version).toBe(2);
    expect(lockedScan.stage.locked).toBe(true);
    expectStagesEqual(lockedScan.stage, lockedStage);
  });

  it('decodes raw PB1, #PB1, #PB1%3A, URL fragments, /PB1 paths, and hand-pasted space-only %20 forms', () => {
    const chili = STARTER_STAGES[1]!;
    const enc = encodeStage(chili);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    // 1. Raw PB1:...
    const rawRes = decodeQrPayload(`  ${enc.qrText}  `);
    expect(rawRes.ok).toBe(true);
    if (rawRes.ok) {
      expect(rawRes.source).toBe('raw');
      expect(rawRes.qrText).toBe(enc.qrText);
      expectStagesEqual(rawRes.stage, chili);
    }

    // 2. Standard escaped Camera Link URL fragment (#PB1:...)
    const urlRes = encodeCameraUrl(enc.qrText, TEST_BASE);
    expect(urlRes.ok).toBe(true);
    if (!urlRes.ok) return;
    const decUrl = decodeQrPayload(urlRes.url);
    expect(decUrl.ok).toBe(true);
    if (decUrl.ok) {
      expect(decUrl.source).toBe('url');
      expect(decUrl.qrText).toBe(enc.qrText);
      expectStagesEqual(decUrl.stage, chili);
    }

    // 3. Hash-only #PB1:... (escaped) and #PB1%3A... / #PB1%3a... (encoded colon)
    const escapedFrag = escapeBase45ForFragment(enc.qrText);
    for (const variant of [
      `#${escapedFrag}`,
      `#${escapedFrag.replace('PB1:', 'PB1%3A')}`,
      `#${escapedFrag.replace('PB1:', 'PB1%3a')}`,
      `${TEST_BASE}#${escapedFrag.replace('PB1:', 'PB1%3A')}`,
      `#${enc.qrText}`, // Unescaped raw fragment with literal spaces + %
    ]) {
      const dec = decodeQrPayload(variant);
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        expect(dec.source).toBe('url');
        expect(dec.qrText).toBe(enc.qrText);
        expectStagesEqual(dec.stage, chili);
      }
    }

    // 4. Path-wrapped /PB1:... and /PB1%3A... (stopping cleanly at ?query or #hash)
    for (const pathVariant of [
      `${TEST_BASE}${escapedFrag}`,
      `${TEST_BASE}${escapedFrag.replace('PB1:', 'PB1%3A')}?ref=card#top`,
      `/${escapedFrag}`,
      `/${escapedFrag.replace('PB1:', 'PB1%3a')}?foo=1`,
    ]) {
      const dec = decodeQrPayload(pathVariant);
      expect(dec.ok).toBe(true);
      if (dec.ok) {
        expect(dec.source).toBe('url');
        expect(dec.qrText).toBe(enc.qrText);
        expectStagesEqual(dec.stage, chili);
      }
    }

    // 5. Hand-pasted fragment where browser ONLY escaped space -> %20 (leaving %OP and %00 raw!)
    const spaceOnly = `${TEST_BASE}#${enc.qrText.replace(/ /g, '%20')}`;
    const decSpaceOnly = decodeQrPayload(spaceOnly);
    expect(decSpaceOnly.ok).toBe(true);
    if (decSpaceOnly.ok) {
      expect(decSpaceOnly.source).toBe('url');
      expect(decSpaceOnly.qrText).toBe(enc.qrText);
      expectStagesEqual(decSpaceOnly.stage, chili);
    }

    // 6. Corrupt CRC (flip a raw CRC byte -> valid Base45, invalid CRC16), truncated, non-PaperBoing URL
    const mutatedRaw = new Uint8Array(enc.rawBytes);
    mutatedRaw[mutatedRaw.length - 1] = mutatedRaw[mutatedRaw.length - 1]! ^ 0x01;
    const corruptPb1 = QR_PREFIX + base45Encode(mutatedRaw);
    const corruptUrl = encodeCameraUrl(corruptPb1, TEST_BASE);
    expect(corruptUrl.ok).toBe(true);
    if (corruptUrl.ok) {
      expect(decodeQrPayload(corruptUrl.url)).toEqual({ ok: false, code: 'CRC_MISMATCH' });
    }

    expect(decodeQrPayload(`${TEST_BASE}#PB1:BAD`)).toEqual({ ok: false, code: 'TRUNCATED' });
    expect(decodeQrPayload(`${TEST_BASE}#PB1%3ABAD`)).toEqual({ ok: false, code: 'TRUNCATED' });
    expect(decodeQrPayload('https://example.com/not-paperboing')).toEqual({
      ok: false,
      code: 'BAD_PREFIX',
    });
    expect(decodeQrPayload('https://example.com/#pb1:lowercase')).toEqual({
      ok: false,
      code: 'BAD_PREFIX',
    });
    expect(decodeQrPayload('')).toEqual({ ok: false, code: 'BAD_PREFIX' });
    expect(decodeQrPayload(null as unknown as string)).toEqual({ ok: false, code: 'BAD_PREFIX' });
  });

  it('round-trips PBJLoops production & short URL-hash QRs (#PB1:<base45> and bare #<base45>) within <=220B & V<=8-M', () => {
    const prodBase = 'https://paperboing.pbjloops.org/';
    const shortBase = 'https://pbjloops.org/b';

    for (let i = 0; i < STARTER_PACK.length; i++) {
      const stage = STARTER_PACK[i]!;
      const enc = encodeStage(stage);
      expect(enc.ok).toBe(true);
      if (!enc.ok) continue;

      // 1. Official Cloudflare Pages subdomain (#PB1:<base45>)
      const prodCam = encodeCameraUrl(enc.qrText, prodBase);
      expect(prodCam.ok, `STARTER_PACK[${i}] prodBase`).toBe(true);
      if (prodCam.ok) {
        expect(prodCam.byteLength, `STARTER_PACK[${i}] <= 220B`).toBeLessThanOrEqual(220);
        expect(prodCam.version, `STARTER_PACK[${i}] V<=8-M`).toBeLessThanOrEqual(8);
        const matrix = encodeQrMatrix(prodCam.url);
        const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
        const scan = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
        expect(scan.ok).toBe(true);
        if (scan.ok) {
          expect(scan.qrText).toBe(enc.qrText);
          expectStagesEqual(scan.stage, stage);
        }
      }

      // 2. Short print redirect URL (https://pbjloops.org/b#PB1:<base45>)
      const shortCam = encodeCameraUrl(enc.qrText, shortBase);
      expect(shortCam.ok, `STARTER_PACK[${i}] shortBase`).toBe(true);
      if (shortCam.ok) {
        expect(shortCam.byteLength).toBeLessThanOrEqual(220);
        expect(shortCam.version).toBeLessThanOrEqual(8);
        const dec = decodeQrPayload(shortCam.url);
        expect(dec.ok).toBe(true);
        if (dec.ok) {
          expect(dec.qrText).toBe(enc.qrText);
        }
      }
    }

    // 3. Bare URL-hash Base45 without explicit PB1: prefix (https://paperboing.pbjloops.org/#<base45>)
    const chili = STARTER_STAGES[1]!;
    const chiliEnc = encodeStage(chili);
    expect(chiliEnc.ok).toBe(true);
    if (!chiliEnc.ok) return;

    const bareBase45 = chiliEnc.qrText.slice(QR_PREFIX.length);
    const bareUrl = `${prodBase}#${escapeBase45ForFragment(bareBase45)}`;
    expect(utf8ByteLength(bareUrl)).toBeLessThanOrEqual(220);

    const decBare = decodeQrPayload(bareUrl);
    expect(decBare.ok).toBe(true);
    if (decBare.ok) {
      expect(decBare.source).toBe('url');
      expect(decBare.qrText).toBe(chiliEnc.qrText);
      expectStagesEqual(decBare.stage, chili);
    }

    // Full QR image scan round-trip of bare URL-hash Base45
    const bareMatrix = encodeQrMatrix(bareUrl);
    expect(bareMatrix.version).toBeLessThanOrEqual(8);
    const bareRgba = renderQrToRgba(bareMatrix, { quietZone: 4, scale: 5 });
    const bareScan = decodeQrFromImageData(bareRgba.data, bareRgba.width, bareRgba.height);
    expect(bareScan.ok).toBe(true);
    if (bareScan.ok) {
      expect(bareScan.qrText).toBe(chiliEnc.qrText);
      expectStagesEqual(bareScan.stage, chili);
    }
  });

  it('enforces exact Camera Link bit/version thresholds (<=1232 V8-M, 1233..1728 V9-V10-M, >1728 TOO_LONG, and NO_BASE)', () => {
    expect(CAMERA_LINK_LIMITS).toEqual({
      RECOMMENDED_MAX_VERSION: 8,
      HARD_MAX_VERSION: 10,
      RECOMMENDED_MAX_BITS: 1232,
      HARD_MAX_BITS: 1728,
      RECOMMENDED_MAX_BYTES: 152,
      HARD_MAX_BYTES: 213,
    });

    const starter0 = encodeStage(STARTER_STAGES[0]!);
    expect(starter0.ok).toBe(true);
    if (!starter0.ok) return;

    // Without override and without window/env in Node -> NO_BASE
    expect(resolvePublicQrBase()).toBeNull();
    expect(encodeCameraUrl(starter0.qrText)).toEqual({
      ok: false,
      reason: 'NO_BASE',
      byteLength: 0,
    });

    // Prefix 'https://a.example/#' is 19 bytes (Byte segment at V<=9: 4+8+19*8 = 164 bits; at V10: 4+16+19*8 = 172 bits).
    // Suffix 'PB1:' + 'A'.repeat(N) is all QR-Alphanumeric -> 2-segment [Byte 19, Alnum A]:
    const shortBase = 'https://a.example/';

    // Exact V8-M max with B=19: A=191 -> 164 + (4+9+95*11+6) = 1228 <= 1232 bits (210 bytes total!)
    const payloadV8 = 'PB1:' + 'A'.repeat(187);
    const resV8 = encodeCameraUrl(payloadV8, shortBase);
    expect(resV8).toEqual({
      ok: true,
      url: `${shortBase}#${payloadV8}`,
      byteLength: 210,
      version: 8,
      bits: 1228,
      capacityBits: 1232,
      fitsRecommended: true,
      fitsHardCap: true,
    });
    if (resV8.ok) {
      expect(encodeQrMatrix(resV8.url).version).toBe(8);
    }

    // One char past V8-M: A=192 -> 164 + (4+9+96*11) = 1233 > 1232 bits -> V9-M (1456 bits)
    const payloadV9 = 'PB1:' + 'A'.repeat(188);
    const resV9 = encodeCameraUrl(payloadV9, shortBase);
    expect(resV9).toEqual({
      ok: true,
      url: `${shortBase}#${payloadV9}`,
      byteLength: 211,
      version: 9,
      bits: 1233,
      capacityBits: 1456,
      fitsRecommended: false,
      fitsHardCap: true,
    });
    if (resV9.ok) {
      expect(encodeQrMatrix(resV9.url).version).toBe(9);
    }

    // Exact V10-M max with B=19: A=280 -> 172 + (4+11+140*11) = 1727 <= 1728 bits (299 bytes total!)
    const payloadV10 = 'PB1:' + 'A'.repeat(276);
    const resV10 = encodeCameraUrl(payloadV10, shortBase);
    expect(resV10).toEqual({
      ok: true,
      url: `${shortBase}#${payloadV10}`,
      byteLength: 299,
      version: 10,
      bits: 1727,
      capacityBits: 1728,
      fitsRecommended: false,
      fitsHardCap: true,
    });
    if (resV10.ok) {
      // Exact V10-M 2-segment ceiling — MUST NOT throw RangeError!
      expect(encodeQrMatrix(resV10.url).version).toBe(10);
    }

    // One char past V10-M: A=281 -> 172 + (4+11+140*11+6) = 1733 > 1728 bits -> TOO_LONG
    const payloadTooLong = 'PB1:' + 'A'.repeat(277);
    expect(measureQrVersion(`${shortBase}#${payloadTooLong}`)).toBeNull();
    expect(encodeCameraUrl(payloadTooLong, shortBase)).toEqual({
      ok: false,
      reason: 'TOO_LONG',
      byteLength: 300,
    });
  });

  it('packs >152 B rich Camera Link URL into V8-M via 2-segment [Byte, Alnum] and round-trips through jsQR', () => {
    // Build a dense playable stage whose PB1: payload is ~145-160 chars so URL > 170 chars (> legacy 152 B)
    const tiles = new Uint8Array(TILE_COUNT);
    for (let gx = 0; gx < GRID_W; gx++) {
      tiles[tileIndex(gx, 8)] = gx % 3 === 0 ? TILE.CRATE : TILE.GRASS;
      tiles[tileIndex(gx, 9)] = gx % 2 === 0 ? TILE.DIRT : TILE.GRASS;
    }
    for (let i = 0; i < 42; i++) {
      const gx = (i * 3) % GRID_W;
      const gy = 2 + (i % 5);
      tiles[tileIndex(gx, gy)] = (i % 7) + 1;
    }

    const richStage: StageData = {
      version: SCHEMA_VERSION,
      themeId: THEME.CANDY,
      iconId: 4,
      titleId: 3,
      twoPlayer: true,
      seed: 9001,
      tiles,
      actors: [
        { kind: ACTOR.FROG1, gx: 1, gy: 7, param: 0 },
        { kind: ACTOR.FROG2, gx: 2, gy: 7, param: 0 },
        { kind: ACTOR.SPRING, gx: 4, gy: 7, param: 1 },
        { kind: ACTOR.STAR, gx: 6, gy: 5, param: 0 },
        { kind: ACTOR.STAR, gx: 9, gy: 4, param: 0 },
        { kind: ACTOR.CHILI, gx: 7, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_A, gx: 10, gy: 7, param: 0 },
        { kind: ACTOR.PORTAL_B, gx: 3, gy: 2, param: 0 },
        { kind: ACTOR.CROWN, gx: 14, gy: 3, param: 1 },
      ],
      rules: [
        { subject: RULE_SUBJECT.FROG, trigger: RULE_TRIGGER.SPRING, action: RULE_ACTION.BOING, enabled: true },
        { subject: RULE_SUBJECT.FROG, trigger: RULE_TRIGGER.STAR, action: RULE_ACTION.SPARK_POP, enabled: true },
        { subject: RULE_SUBJECT.FROG, trigger: RULE_TRIGGER.CHILI, action: RULE_ACTION.SPEED_BURST, enabled: true },
        { subject: RULE_SUBJECT.FROG, trigger: RULE_TRIGGER.PORTAL, action: RULE_ACTION.TELEPORT, enabled: true },
        { subject: RULE_SUBJECT.BOTH_FROGS, trigger: RULE_TRIGGER.CROWN, action: RULE_ACTION.CONFETTI_WIN, enabled: true },
      ],
    };

    const enc = encodeStage(richStage);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const camRes = encodeCameraUrl(enc.qrText, TEST_BASE);
    expect(camRes.ok).toBe(true);
    if (!camRes.ok) return;

    // Must exceed legacy 152 B Byte-only V8 limit yet STILL fit V8-M thanks to 2-segment packing!
    expect(camRes.byteLength).toBeGreaterThan(165);
    expect(camRes.byteLength).toBeLessThanOrEqual(205);
    expect(camRes.version).toBe(8);
    expect(camRes.fitsRecommended).toBe(true);
    expect(camRes.bits).toBeLessThanOrEqual(CAMERA_LINK_LIMITS.RECOMMENDED_MAX_BITS);

    const measure = measureQrVersion(camRes.url);
    expect(measure).not.toBeNull();
    expect(measure!.mode).toBe('byte+alnum');
    expect(measure!.bytePrefixBytes).toBe(utf8ByteLength(`${TEST_BASE}#`));
    expect(measure!.alnumSuffixChars).toBe(camRes.url.length - `${TEST_BASE}#`.length);

    // Full QR matrix -> RGBA -> jsQR decode round-trip back to canonical StageData
    const matrix = encodeQrMatrix(camRes.url);
    expect(matrix.version).toBe(8);
    expect(matrix.size).toBe(49);

    const rgba = renderQrToRgba(matrix, { quietZone: 4, scale: 5 });
    const scan = decodeQrFromImageData(rgba.data, rgba.width, rgba.height);
    expect(scan.ok).toBe(true);
    if (!scan.ok) return;

    expect(scan.qrText).toBe(enc.qrText);
    expectStagesEqual(scan.stage, richStage);
  });

  it('measures alnum, byte, byte+alnum, and surrogate-pair prefixes accurately without throwing', () => {
    // Pure Alphanumeric
    const alnum = measureQrVersion('PB1:HELLO WORLD 123');
    expect(alnum).toEqual({
      version: 1,
      bits: 4 + 9 + 9 * 11 + 6,
      capacityBits: 128,
      mode: 'alnum',
      bytePrefixBytes: 0,
      alnumSuffixChars: 19,
    });

    // Short trailing alnum suffix (<=5 chars) stays single Byte segment because split overhead is larger
    const shortSuffix = measureQrVersion('https://a.de/123');
    expect(shortSuffix).not.toBeNull();
    expect(shortSuffix!.mode).toBe('byte');
    expect(shortSuffix!.bytePrefixBytes).toBe(16);
    expect(shortSuffix!.alnumSuffixChars).toBe(0);

    // UTF-8 emoji surrogate-pair prefix + Alphanumeric suffix never splits surrogate pairs
    const emojiUrl = 'https://boing.example/🐸/#PB1:ABCDEF0123456789';
    const emojiMeasure = measureQrVersion(emojiUrl);
    expect(emojiMeasure).not.toBeNull();
    expect(emojiMeasure!.mode).toBe('byte+alnum');
    expect(emojiMeasure!.bytePrefixBytes).toBe(utf8ByteLength('https://boing.example/🐸/#'));
    expect(emojiMeasure!.alnumSuffixChars).toBe('PB1:ABCDEF0123456789'.length);

    // Emoji+alnum QR matrix encodes and round-trips through jsQR cleanly
    const emojiMatrix = encodeQrMatrix(emojiUrl);
    expect(emojiMatrix.version).toBe(emojiMeasure!.version);
    const emojiRgba = renderQrToRgba(emojiMatrix, { quietZone: 4, scale: 5 });
    // decodeQrFromImageData extracts #PB1:... (will fail CRC on fake payload, proving jsQR decoded the full URL)
    const emojiScan = decodeQrFromImageData(emojiRgba.data, emojiRgba.width, emojiRgba.height);
    expect(emojiScan.ok).toBe(false);
    if (!emojiScan.ok) {
      expect(emojiScan.code).not.toBe('NO_QR_FOUND');
      expect(emojiScan.code).not.toBe('BAD_PREFIX');
    }

    // Over V10-M returns null without throwing
    expect(measureQrVersion('A'.repeat(312))).toBeNull();
    expect(measureQrVersion('a'.repeat(214))).toBeNull();
  });

  it('resolves window.location cleanly for http:/https:, ignores file:, and clears hash safely', () => {
    const replaceState = vi.fn();

    // HTTPS with index.html + query + hash
    vi.stubGlobal('window', {
      location: {
        protocol: 'https:',
        origin: 'https://kids.example',
        pathname: '/paperboing/index.html',
        search: '?lang=de',
        hash: '#PB1:TEST',
      },
      history: { replaceState },
    });

    expect(resolvePublicQrBase()).toBe('https://kids.example/paperboing/');
    expect(resolvePublicQrBase('https://override.example/game/?x=1#old')).toBe(
      'https://override.example/game/',
    );

    clearLocationHashSafely();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/paperboing/index.html?lang=de');

    // file: protocol must return null and NOT call replaceState
    replaceState.mockClear();
    vi.stubGlobal('window', {
      location: {
        protocol: 'file:',
        origin: 'null',
        pathname: '/Users/kid/paperboing/index.html',
        search: '',
        hash: '#PB1:TEST',
      },
      history: { replaceState },
    });

    expect(resolvePublicQrBase()).toBeNull();
    clearLocationHashSafely();
    expect(replaceState).not.toHaveBeenCalled();

    // Sandboxed replaceState throwing SecurityError must be swallowed cleanly
    vi.stubGlobal('window', {
      location: {
        protocol: 'http:',
        origin: 'http://127.0.0.1:5173',
        pathname: '/',
        search: '',
        hash: '#PB1:TEST',
      },
      history: {
        replaceState: () => {
          throw new Error('SecurityError');
        },
      },
    });
    expect(() => clearLocationHashSafely()).not.toThrow();
  });
});

describe('Multi-Scale RGBA Scanner (scanner.ts)', () => {
  it('downscales RGBA buffers deterministically with box averaging', () => {
    // 4x4 checkerboard of black (0) and white (255) -> 2x2 averages every 2x2 block to ~128
    const w = 4;
    const h = 4;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = (x + y) % 2 === 0 ? 0 : 255;
        const o = (y * w + x) * 4;
        src[o] = v;
        src[o + 1] = v;
        src[o + 2] = v;
        src[o + 3] = 255;
      }
    }

    const half = downscaleRgba(src, w, h, 0.5);
    expect(half.width).toBe(2);
    expect(half.height).toBe(2);
    for (let i = 0; i < 4; i++) {
      expect(half.data[i * 4]).toBe(128);
      expect(half.data[i * 4 + 3]).toBe(255);
    }

    // Scale >= 1 returns original buffer untouched
    const same = downscaleRgba(src, w, h, 1.0);
    expect(same.data).toBe(src);
    expect(same.width).toBe(w);
    expect(same.height).toBe(h);
  });

  it('decodes high-res 1400x1000 low-contrast noisy Camera Link card photo via multi-scale + contrast stretch', () => {
    const stage = STARTER_STAGES[1]!; // Chili Dash
    const enc = encodeStage(stage);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const camUrl = encodeCameraUrl(enc.qrText, TEST_BASE);
    expect(camUrl.ok).toBe(true);
    if (!camUrl.ok) return;

    const matrix = encodeQrMatrix(camUrl.url);
    const qrRgba = renderQrToRgba(matrix, { quietZone: 4, scale: 12 });

    // Embed inside a 1400x1000 warm-tinted low-contrast photo frame with mild sensor grain
    const photoW = 1400;
    const photoH = 1000;
    const photo = new Uint8ClampedArray(photoW * photoH * 4);
    const rng = makeRng(0x20260401);

    // Fill warm oak desk background
    for (let i = 0; i < photoW * photoH; i++) {
      const n = Math.floor((rng() - 0.5) * 14);
      const o = i * 4;
      photo[o] = 212 + n;
      photo[o + 1] = 198 + n;
      photo[o + 2] = 178 + n;
      photo[o + 3] = 255;
    }

    // Composite washed-out low-contrast QR (ink ~96, paper ~154) with fine salt-and-pepper dust
    const ox = Math.floor((photoW - qrRgba.width) / 2);
    const oy = Math.floor((photoH - qrRgba.height) / 2);
    for (let y = 0; y < qrRgba.height; y++) {
      for (let x = 0; x < qrRgba.width; x++) {
        const srcIdx = (y * qrRgba.width + x) * 4;
        const isDark = qrRgba.data[srcIdx]! < 128;
        const grain = Math.floor((rng() - 0.5) * 18);
        const lum = (isDark ? 98 : 156) + grain;
        const dstIdx = ((oy + y) * photoW + (ox + x)) * 4;
        photo[dstIdx] = lum;
        photo[dstIdx + 1] = lum;
        photo[dstIdx + 2] = lum - 4;
        photo[dstIdx + 3] = 255;
      }
    }

    const res = decodeQrFromImageData(photo, photoW, photoH, { multiScale: true });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.qrText).toBe(enc.qrText);
    expectStagesEqual(res.stage, stage);
  });

  it('recovers a high-res halftone-dithered QR via multi-scale box downscaling even when 1x fails', () => {
    const stage = STARTER_STAGES[0]!;
    const enc = encodeStage(stage);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const matrix = encodeQrMatrix(enc.qrText);
    // Render large 12px/module QR where dark modules have alternating 1px white halftone lines
    // (simulates inkjet/screen moire at native 1.0x resolution that box downscaling averages cleanly)
    const qr = renderQrToRgba(matrix, { quietZone: 4, scale: 14 });
    const dithered = new Uint8ClampedArray(qr.data.length);
    for (let y = 0; y < qr.height; y++) {
      for (let x = 0; x < qr.width; x++) {
        const o = (y * qr.width + x) * 4;
        const isDark = qr.data[o]! === 0;
        const v = isDark && (x % 2 === 0 || y % 2 === 0) ? 20 : 245;
        dithered[o] = v;
        dithered[o + 1] = v;
        dithered[o + 2] = v;
        dithered[o + 3] = 255;
      }
    }

    // Multi-scale box averaging smooths 1px halftone gaps cleanly
    const multi = decodeQrFromImageData(dithered, qr.width, qr.height, { multiScale: true });
    expect(multi.ok).toBe(true);
    if (multi.ok) {
      expect(multi.qrText).toBe(enc.qrText);
      expectStagesEqual(multi.stage, stage);
    }

    // Fast single-scale camera mode still decodes crisp Camera Link QRs
    const camUrl = encodeCameraUrl(enc.qrText, TEST_BASE);
    expect(camUrl.ok).toBe(true);
    if (camUrl.ok) {
      const crisp = renderQrToRgba(encodeQrMatrix(camUrl.url), { quietZone: 4, scale: 5 });
      const fast = decodeQrFromImageData(crisp.data, crisp.width, crisp.height, {
        multiScale: false,
      });
      expect(fast.ok).toBe(true);
      if (fast.ok) {
        expect(fast.qrText).toBe(enc.qrText);
      }
    }
  });
});

describe('Pure Canvas2D Trading-Card PNG Renderer (cardPng.ts)', () => {
  it('computes exact integer QR plate geometry with >=4 quiet zone across QR V1..V10', () => {
    expect(CARD_PNG_WIDTH).toBe(1320);
    expect(CARD_PNG_HEIGHT).toBe(980);
    expect(CARD_WIDTH / CARD_HEIGHT).toBeCloseTo(55 / 85, 6);

    for (let version = 1; version <= 10; version++) {
      const size = 17 + 4 * version;
      const g = computeQrPlateGeometry(size);
      expect(g.quietZone).toBeGreaterThanOrEqual(4);
      expect(Number.isInteger(g.modulePx)).toBe(true);
      expect(g.modulePx).toBeGreaterThanOrEqual(7);
      expect(Number.isInteger(g.originX)).toBe(true);
      expect(Number.isInteger(g.originY)).toBe(true);
      expect(g.qrDrawSize).toBe((size + g.quietZone * 2) * g.modulePx);
      expect(g.qrDrawSize).toBeLessThanOrEqual(g.plateSize);
      expect(g.originX).toBeGreaterThanOrEqual(g.plateX);
      expect(g.originY).toBeGreaterThanOrEqual(g.plateY);
    }
  });

  it('renders crisp 1320x980 Front+Back cards whose rasterized Back QR round-trips directly through decodeQrFromImageData', () => {
    const createdMocks: Array<ReturnType<typeof createRasterMockCanvas>> = [];
    vi.stubGlobal('document', {
      createElement(tag: string) {
        if (tag === 'canvas') {
          const m = createRasterMockCanvas();
          createdMocks.push(m);
          return m.canvas;
        }
        return {};
      },
    });

    const stage = cloneStage(STARTER_STAGES[2]!); // Portal Buddies (2P)
    const enc = encodeStage(stage);
    expect(enc.ok).toBe(true);
    if (!enc.ok) return;

    const camUrl = encodeCameraUrl(enc.qrText, TEST_BASE);
    expect(camUrl.ok).toBe(true);
    if (!camUrl.ok) return;

    const thumbMock = createRasterMockCanvas(372, 392);

    // Test both 'offline' and 'camera' modes and all 16 iconIds 0..15 (Color + Crayon B&W)
    for (let icon = 0; icon < 16; icon++) {
      const s = cloneStage(stage);
      s.iconId = icon as IconId;
      const qrMode = icon % 2 === 0 ? 'offline' : 'camera';
      const inkSaver = icon >= 8 && icon % 2 === 1;
      const payload = qrMode === 'offline' ? enc.qrText : camUrl.url;
      const matrix = encodeQrMatrix(payload);

      const outCanvas = renderTradingCardPngCanvas({
        stage: s,
        title: 'Portal Buddies',
        qrMatrix: matrix,
        qrMode,
        inkSaver,
        thumbCanvas: thumbMock.canvas,
      });

      expect(outCanvas.width).toBe(1320);
      expect(outCanvas.height).toBe(980);

      const mock = createdMocks.find((m) => m.canvas === outCanvas)!;
      if (!inkSaver) {
        expect(mock.getDrawImageCount()).toBe(1);
        expect(mock.texts).toContain('Portal Buddies');
      } else {
        // Pure-vector Crayon diorama uses Canvas2D paths directly (zero raster thumb blit)
        expect(mock.getDrawImageCount()).toBe(0);
      }
      expect(mock.texts).toContain('2P');
      expect(mock.texts).toContain('PaperBoing');

      // Verify QR black module fillRects ran with imageSmoothingEnabled === false and exact integer coords
      const geom = computeQrPlateGeometry(matrix.size);
      const qrDarkRects = mock.fillRectCalls.filter(
        (c) =>
          c.fillStyle === '#000000' &&
          c.x >= geom.plateX &&
          c.x < geom.plateX + geom.plateSize &&
          c.y >= geom.plateY &&
          c.y < geom.plateY + geom.plateSize,
      );
      expect(qrDarkRects.length).toBeGreaterThan(20);
      for (const r of qrDarkRects) {
        expect(r.smoothing).toBe(false);
        expect(Number.isInteger(r.x)).toBe(true);
        expect(Number.isInteger(r.y)).toBe(true);
        expect(r.w % geom.modulePx).toBe(0);
        expect(r.h).toBe(geom.modulePx);
      }

      // Crop the actual rasterized Back Card QR plate out of the 1320x980 RGBA pixels and scan with jsQR!
      if (icon < 2) {
        const fullPixels = mock.getPixels();
        const plateRgba = new Uint8ClampedArray(geom.plateSize * geom.plateSize * 4);
        for (let py = 0; py < geom.plateSize; py++) {
          const srcStart = ((geom.plateY + py) * CARD_PNG_WIDTH + geom.plateX) * 4;
          const dstStart = py * geom.plateSize * 4;
          plateRgba.set(fullPixels.subarray(srcStart, srcStart + geom.plateSize * 4), dstStart);
        }

        const scanned = decodeQrFromImageData(plateRgba, geom.plateSize, geom.plateSize);
        expect(scanned.ok).toBe(true);
        if (scanned.ok) {
          expect(scanned.qrText).toBe(enc.qrText);
          expect(decodeStage(scanned.qrText).ok).toBe(true);
          expectStagesEqual(scanned.stage, stage);
        }
      }
    }
  });

  it('triggers PNG download via toBlob (revoking ObjectURL after 2000ms) and falls back cleanly', () => {
    // 1. Headless Node without document -> returns false cleanly
    expect(downloadTradingCardPng({} as HTMLCanvasElement, 'card.png')).toBe(false);

    vi.useFakeTimers();

    const clicked: Array<{ href: string; download: string }> = [];
    const anchor = {
      href: '',
      download: '',
      rel: '',
      style: { display: '' },
      click() {
        clicked.push({ href: this.href, download: this.download });
      },
      remove: vi.fn(),
    };

    vi.stubGlobal('document', {
      createElement: () => anchor,
      body: { appendChild: vi.fn() },
    });

    const createObjectURL = vi.fn(() => 'blob:paperboing-card-1');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    // 2. Primary toBlob path
    const mockCanvas = {
      toBlob: (cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array([1, 2])])),
      toDataURL: () => 'data:image/png;base64,FALLBACK',
    } as unknown as HTMLCanvasElement;

    expect(downloadTradingCardPng(mockCanvas, 'paperboing-card-1.png')).toBe(true);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clicked).toEqual([{ href: 'blob:paperboing-card-1', download: 'paperboing-card-1.png' }]);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:paperboing-card-1');

    // 3. Fallback toDataURL when toBlob returns null
    clicked.length = 0;
    const nullBlobCanvas = {
      toBlob: (cb: (b: Blob | null) => void) => cb(null),
      toDataURL: () => 'data:image/png;base64,FALLBACK',
    } as unknown as HTMLCanvasElement;

    expect(downloadTradingCardPng(nullBlobCanvas, 'paperboing-card-2.png')).toBe(true);
    expect(clicked).toEqual([
      { href: 'data:image/png;base64,FALLBACK', download: 'paperboing-card-2.png' },
    ]);
  });
});

describe('Map Pack Camera Link URLs & Unified Payload Decoder (PBP1: + PB1:)', () => {
  it('encodes pack camera links and decodes raw, #PBP1:, #PBP1%3A, and /PBP1: payloads', () => {
    const stages = [STARTER_PACK[0]!, STARTER_PACK[1]!, STARTER_PACK[12]!];
    const packEnc = encodePack({ iconId: 3, titleId: 11, stages });
    expect(packEnc.ok).toBe(true);
    if (!packEnc.ok) return;

    // Missing base returns NO_BASE cleanly
    expect(encodePackCameraUrl(packEnc.qrText, '')).toEqual({
      ok: false,
      reason: 'NO_BASE',
      byteLength: 0,
    });

    const cam = encodePackCameraUrl(packEnc.qrText, TEST_BASE);
    expect(cam.ok).toBe(true);
    if (!cam.ok) return;
    expect(cam.url.startsWith(`${TEST_BASE}#PBP1:`)).toBe(true);
    expect(cam.fitsQr).toBe(true);
    expect(cam.version).not.toBeNull();
    expect(cam.version!).toBeLessThanOrEqual(PACK_LIMITS.MAX_COVER_QR_VERSION);

    // 1. Raw PBP1:
    const rawDec = decodeAnyQrPayload(packEnc.qrText);
    expect(rawDec.ok).toBe(true);
    if (rawDec.ok && rawDec.kind === 'pack') {
      expect(rawDec.source).toBe('raw');
      expect(rawDec.qrText).toBe(packEnc.qrText);
      expect(rawDec.pack.iconId).toBe(3);
      expect(rawDec.pack.titleId).toBe(11);
      expect(rawDec.pack.stages.length).toBe(3);
    }

    // 2. Camera URL (#PBP1:...)
    const urlDec = decodeAnyQrPayload(cam.url);
    expect(urlDec.ok).toBe(true);
    if (urlDec.ok && urlDec.kind === 'pack') {
      expect(urlDec.source).toBe('url');
      expect(urlDec.qrText).toBe(packEnc.qrText);
      expect(urlDec.pack.stages.length).toBe(3);
    }

    // 3. Share-sheet %3A encoded fragment and /PBP1: path
    const colonEscaped = `${TEST_BASE}#${encodeURIComponent(packEnc.qrText)}`;
    const escDec = decodeAnyQrPayload(colonEscaped);
    expect(escDec.ok).toBe(true);
    if (escDec.ok) expect(escDec.kind).toBe('pack');

    const pathDec = decodeAnyQrPayload(`${TEST_BASE}PBP1:${packEnc.qrText.slice(5)}`);
    expect(pathDec.ok).toBe(true);
    if (pathDec.ok) expect(pathDec.kind).toBe('pack');

    // 4. Single-stage PB1: still routes through decodeAnyQrPayload cleanly
    const singleEnc = encodeStage(STARTER_PACK[0]!);
    expect(singleEnc.ok).toBe(true);
    if (singleEnc.ok) {
      const singleDec = decodeAnyQrPayload(`${TEST_BASE}#${escapeBase45ForFragment(singleEnc.qrText)}`);
      expect(singleDec.ok).toBe(true);
      if (singleDec.ok) expect(singleDec.kind).toBe('stage');
    }

    // 5. Pixel-level Camera Link Pack QR round-trip via jsQR
    const camMatrix = encodeQrMatrix(cam.url, { maxVersion: PACK_LIMITS.MAX_COVER_QR_VERSION });
    const rgba = renderQrToRgba(camMatrix, { quietZone: 4, scale: 6 });
    const scanned = decodeAnyQrFromImageData(rgba.data, rgba.width, rgba.height);
    expect(scanned.ok).toBe(true);
    if (scanned.ok && scanned.kind === 'pack') {
      expect(scanned.qrText).toBe(packEnc.qrText);
      expect(scanned.pack.stages.length).toBe(3);
    }
  });
});
