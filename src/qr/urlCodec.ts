/**
 * Dual-QR URL & Fragment Codec for PaperBoing ("Pure Offline" & "Camera Link").
 *
 * Strictly zero external URL literals: base origins are resolved dynamically
 * from an explicit override, `import.meta.env.VITE_PUBLIC_QR_BASE`, or runtime
 * `window.location` (only for standard web protocols).
 */

import { decodeStage } from '../core/codec';
import { measureQrVersion } from '../core/qr';
import { QR_PREFIX, type CodecErrorCode, type StageData } from '../core/types';

export type QrLinkMode = 'offline' | 'camera';

/**
 * ISO/IEC 18004 ECC Level M budgets matching `src/core/qr.ts` (including 2-segment
 * `[Byte prefix, Alphanumeric suffix]` packing):
 * - V8-M = 1232 bits / 154 data codewords (49x49 modules — crisp on 55mm home-inkjet cards)
 * - V10-M = 1728 bits / 216 data codewords (57x57 modules — hard ceiling)
 * Legacy Byte-mode byte references (`RECOMMENDED_MAX_BYTES: 152`, `HARD_MAX_BYTES: 213`)
 * are preserved for backwards compatibility.
 */
export const CAMERA_LINK_LIMITS = {
  RECOMMENDED_MAX_VERSION: 8,
  HARD_MAX_VERSION: 10,
  RECOMMENDED_MAX_BITS: 1232,
  HARD_MAX_BITS: 1728,
  RECOMMENDED_MAX_BYTES: 152,
  HARD_MAX_BYTES: 213,
} as const;

export type CameraUrlResult =
  | {
      ok: true;
      url: string;
      byteLength: number;
      version: number;
      bits: number;
      capacityBits: number;
      fitsRecommended: boolean;
      fitsHardCap: boolean;
    }
  | {
      ok: false;
      reason: 'NO_BASE' | 'TOO_LONG';
      byteLength: number;
      bits?: number;
      capacityBits?: number;
    };

export type PayloadDecodeResult =
  | {
      ok: true;
      stage: StageData;
      qrText: string;
      rawBytes: number;
      qrChars: number;
      source: 'raw' | 'url';
    }
  | {
      ok: false;
      code: CodecErrorCode;
    };

const HASH_PB1_MARKER_RE = /#PB1(?::|%3[Aa])/;
const PATH_PB1_MARKER_RE = /\/PB1(?::|%3[Aa])/;

/**
 * Pure JavaScript UTF-8 byte counter (handles UTF-16 surrogate pairs identically
 * to `src/core/qr.ts`).
 */
export function utf8ByteLength(str: string): number {
  let bytes = 0;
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
      bytes += 1;
    } else if (cp < 0x800) {
      bytes += 2;
    } else if (cp < 0x10000) {
      bytes += 3;
    } else {
      bytes += 4;
    }
  }
  return bytes;
}

function stripQueryAndHash(rawBase: string): string {
  const qIdx = rawBase.indexOf('?');
  const hIdx = rawBase.indexOf('#');
  let cut = rawBase.length;
  if (qIdx >= 0 && qIdx < cut) cut = qIdx;
  if (hIdx >= 0 && hIdx < cut) cut = hIdx;
  return rawBase.slice(0, cut).trim();
}

/**
 * Resolves the public base URL used to wrap `PB1:...` payloads in Camera Link QR mode.
 *
 * Priority:
 * 1. Explicit `overrideBase` (non-empty after trim)
 * 2. Build-time `import.meta.env.VITE_PUBLIC_QR_BASE` (non-empty after trim)
 * 3. Runtime `window.location` ONLY when protocol is `https:` or `http:`
 *    (strips trailing `index.html`, `?query`, and `#hash`)
 * 4. `null` when unavailable (e.g. `file:`, opaque origin, headless Node)
 */
export function resolvePublicQrBase(overrideBase?: string): string | null {
  if (typeof overrideBase === 'string') {
    const trimmed = stripQueryAndHash(overrideBase);
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  const envBase = (
    import.meta as { env?: Record<string, string | undefined> }
  ).env?.VITE_PUBLIC_QR_BASE;
  if (typeof envBase === 'string') {
    const trimmed = stripQueryAndHash(envBase);
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  if (typeof window !== 'undefined' && window.location) {
    const { protocol, origin, pathname } = window.location;
    if (
      (protocol === 'https:' || protocol === 'http:') &&
      typeof origin === 'string' &&
      origin.length > 0 &&
      origin !== 'null'
    ) {
      const cleanPath = (pathname || '/').replace(/index\.html$/i, '');
      const clean = stripQueryAndHash(`${origin}${cleanPath}`);
      if (clean.length > 0) {
        return clean;
      }
    }
  }

  return null;
}

/**
 * Escapes RFC 9285 Base45 payloads for safe embedding in a URL fragment (`#...`).
 * Replaces `%` -> `%25` FIRST so literal `%00` / `%OP` sequences are preserved,
 * then ` ` -> `%20`. Keeps RFC 3986 fragment-safe `$ * + - . / :` unescaped.
 */
export function escapeBase45ForFragment(pb1Text: string): string {
  return pb1Text.replace(/%/g, '%25').replace(/ /g, '%20');
}

/**
 * Wraps a raw `PB1:...` payload into a Camera Link URL (`<base>#<escapedPB1>`)
 * and checks ISO/IEC 18004 ECC M bit/version budgets via `measureQrVersion`.
 */
export function encodeCameraUrl(pb1Text: string, overrideBase?: string): CameraUrlResult {
  const base = resolvePublicQrBase(overrideBase);
  if (!base) {
    return { ok: false, reason: 'NO_BASE', byteLength: 0 };
  }

  const cleanBase = stripQueryAndHash(base);
  if (!cleanBase) {
    return { ok: false, reason: 'NO_BASE', byteLength: 0 };
  }

  const escaped = escapeBase45ForFragment(pb1Text.trim());
  const url = `${cleanBase}#${escaped}`;
  const byteLength = utf8ByteLength(url);

  const measure = measureQrVersion(url);
  if (measure === null) {
    return { ok: false, reason: 'TOO_LONG', byteLength };
  }

  return {
    ok: true,
    url,
    byteLength,
    version: measure.version,
    bits: measure.bits,
    capacityBits: measure.capacityBits,
    fitsRecommended:
      measure.version <= CAMERA_LINK_LIMITS.RECOMMENDED_MAX_VERSION &&
      measure.bits <= CAMERA_LINK_LIMITS.RECOMMENDED_MAX_BITS,
    fitsHardCap: true,
  };
}

function tryDecodeUriComponentSafe(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function buildUrlCandidates(slice: string): string[] {
  const candidates: string[] = [];
  const pushUnique = (cand: string | null): void => {
    if (cand === null) return;
    const trimmed = cand.trim();
    if (trimmed.length > 0 && !candidates.includes(trimmed)) {
      candidates.push(trimmed);
    }
  };

  // (a) Full URI component decode (escaped Camera Links + share-sheet re-encoding)
  pushUnique(tryDecodeUriComponentSafe(slice));
  // (b) Selective unescape of %3A, %20, %25 (handles unescaped Base45 %XX alongside %20/%25)
  pushUnique(
    slice
      .replace(/%3A/gi, ':')
      .replace(/%20/gi, ' ')
      .replace(/%25/gi, '%'),
  );
  // (c) Space + colon only (handles hand-pasted raw fragments containing literal %25)
  pushUnique(slice.replace(/%3A/gi, ':').replace(/%20/gi, ' '));
  // (d) Raw extracted slice
  pushUnique(slice);

  return candidates;
}

function extractTailUntil(source: string, start: number, stopRe: RegExp): string {
  const rest = source.slice(start);
  const stopIdx = rest.search(stopRe);
  const segment = stopIdx >= 0 ? rest.slice(0, stopIdx) : rest;
  return segment.trim();
}

function isPostBase45Error(code: CodecErrorCode): boolean {
  return (
    code === 'CRC_MISMATCH' ||
    code === 'UNSUPPORTED_VERSION' ||
    code === 'INVALID_RLE' ||
    code === 'INVALID_DATA' ||
    code === 'TOO_LARGE'
  );
}

/**
 * Decodes either a raw `PB1:...` payload or a Camera Link URL / fragment / path
 * containing `#PB1:...`, `#PB1%3A...`, `/PB1:...`, or `/PB1%3A...`.
 *
 * Always returns canonical raw `PB1:...` as `qrText` on success. Never throws.
 */
export function decodeQrPayload(rawText: string): PayloadDecodeResult {
  try {
    if (typeof rawText !== 'string') {
      return { ok: false, code: 'BAD_PREFIX' };
    }

    const trimmed = rawText.trim();
    if (trimmed.length === 0) {
      return { ok: false, code: 'BAD_PREFIX' };
    }

    // 1. Direct raw PB1:... payload (never run decodeURIComponent on raw Base45!)
    if (trimmed.startsWith(QR_PREFIX)) {
      const decoded = decodeStage(trimmed);
      if (!decoded.ok) {
        return { ok: false, code: decoded.code };
      }
      return {
        ok: true,
        stage: decoded.stage,
        qrText: trimmed,
        rawBytes: decoded.rawBytes,
        qrChars: decoded.qrChars,
        source: 'raw',
      };
    }

    // 2. Search URL fragment (#PB1: / #PB1%3A) first, then path (/PB1: / /PB1%3A)
    const hashMatch = HASH_PB1_MARKER_RE.exec(trimmed);
    const match = hashMatch ?? PATH_PB1_MARKER_RE.exec(trimmed);
    if (!match) {
      return { ok: false, code: 'BAD_PREFIX' };
    }

    const start = match.index + 1; // Skip leading '#' or '/'
    const sliceStrict = extractTailUntil(trimmed, start, /[#?\s]/);
    const sliceWithSpaces = extractTailUntil(trimmed, start, /[#?\r\n\t]/);

    const slices =
      sliceWithSpaces.length > sliceStrict.length
        ? [sliceStrict, sliceWithSpaces]
        : [sliceStrict];

    let primaryError: CodecErrorCode | null = null;

    for (let sIdx = 0; sIdx < slices.length; sIdx++) {
      const slice = slices[sIdx]!;
      const candidates = buildUrlCandidates(slice);
      for (const cand of candidates) {
        const decoded = decodeStage(cand);
        if (decoded.ok) {
          return {
            ok: true,
            stage: decoded.stage,
            qrText: cand,
            rawBytes: decoded.rawBytes,
            qrChars: decoded.qrChars,
            source: 'url',
          };
        }
        if (primaryError === null) {
          primaryError = decoded.code;
        } else if (
          sIdx > 0 &&
          !isPostBase45Error(primaryError) &&
          isPostBase45Error(decoded.code)
        ) {
          primaryError = decoded.code;
        }
      }
    }

    return { ok: false, code: primaryError ?? 'BAD_PREFIX' };
  } catch {
    return { ok: false, code: 'BAD_PREFIX' };
  }
}

/**
 * Safely clears `window.location.hash` via `history.replaceState` without
 * modifying `pathname` or `search`, and without throwing on `file:` or
 * sandboxed origins.
 */
export function clearLocationHashSafely(): void {
  try {
    if (
      typeof window !== 'undefined' &&
      window.location &&
      (window.location.protocol === 'http:' || window.location.protocol === 'https:') &&
      window.history &&
      typeof window.history.replaceState === 'function'
    ) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
    }
  } catch {
    // Ignore SecurityError in sandboxed iframes or restricted environments
  }
}
