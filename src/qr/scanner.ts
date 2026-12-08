import jsQRImport from 'jsqr';
import type { ScanAnyResult, ScanErrorCode, ScanResult } from '../core/types';
import { decodeAnyQrPayload, decodeQrPayload } from './urlCodec';

type JsQrFn = typeof jsQRImport;
const jsQR: JsQrFn =
  typeof jsQRImport === 'function'
    ? jsQRImport
    : (jsQRImport as unknown as { default: JsQrFn }).default;

const MAX_PHOTO_DIM = 1440;
const MAX_CAMERA_DIM = 1080;
const CAMERA_SCAN_INTERVAL_MS = 166; // ~6 fps
const ERROR_CALLBACK_COOLDOWN_MS = 1000;
const SAME_QR_COOLDOWN_MS = 1000;
const MULTI_SCALES: readonly number[] = [1.0, 0.65, 0.4];
const SINGLE_SCALE: readonly number[] = [1.0];
const MIN_DOWNSCALE_DIM = 64;

export interface CameraScanHandle {
  stop: () => void;
}

/**
 * Pure TypeScript RGBA box-filter downscaler (zero DOM).
 * Averages source pixel blocks for each output pixel to preserve QR module edges
 * when shrinking high-resolution photos or Retina screenshots.
 */
export function downscaleRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  scale: number,
): { data: Uint8ClampedArray; width: number; height: number } {
  if (!Number.isFinite(scale) || scale <= 0 || scale >= 1) {
    return { data, width, height };
  }

  const dw = Math.max(1, Math.round(width * scale));
  const dh = Math.max(1, Math.round(height * scale));
  if (dw === width && dh === height) {
    return { data, width, height };
  }

  const out = new Uint8ClampedArray(dw * dh * 4);
  const xStarts = new Int32Array(dw);
  const xEnds = new Int32Array(dw);
  for (let dx = 0; dx < dw; dx++) {
    const sx0 = Math.floor((dx * width) / dw);
    const sx1 = Math.max(sx0 + 1, Math.min(width, Math.floor(((dx + 1) * width) / dw)));
    xStarts[dx] = sx0;
    xEnds[dx] = sx1;
  }

  for (let dy = 0; dy < dh; dy++) {
    const sy0 = Math.floor((dy * height) / dh);
    const sy1 = Math.max(sy0 + 1, Math.min(height, Math.floor(((dy + 1) * height) / dh)));
    const dyOff = dy * dw;

    for (let dx = 0; dx < dw; dx++) {
      const sx0 = xStarts[dx]!;
      const sx1 = xEnds[dx]!;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let count = 0;

      for (let sy = sy0; sy < sy1; sy++) {
        const rowOff = sy * width;
        for (let sx = sx0; sx < sx1; sx++) {
          const o = (rowOff + sx) * 4;
          rSum += data[o]!;
          gSum += data[o + 1]!;
          bSum += data[o + 2]!;
          aSum += data[o + 3]!;
          count++;
        }
      }

      const outOff = (dyOff + dx) * 4;
      out[outOff] = Math.round(rSum / count);
      out[outOff + 1] = Math.round(gSum / count);
      out[outOff + 2] = Math.round(bSum / count);
      out[outOff + 3] = Math.round(aSum / count);
    }
  }

  return { data: out, width: dw, height: dh };
}

/**
 * Produces a percentile-contrast-stretched grayscale RGBA buffer to help
 * decode dim, washed-out, or unevenly lit home-inkjet card photos.
 */
function buildContrastStretchedGrayscale(
  data: Uint8ClampedArray,
  pixelCount: number,
): Uint8ClampedArray {
  const luma = new Uint8Array(pixelCount);
  const hist = new Uint32Array(256);

  for (let i = 0; i < pixelCount; i++) {
    const o = i * 4;
    const y = (77 * data[o]! + 150 * data[o + 1]! + 29 * data[o + 2]!) >>> 8;
    luma[i] = y;
    hist[y] = hist[y]! + 1;
  }

  // Find 2nd and 98th luminance percentiles to ignore outlier specular glints/dust
  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.floor(pixelCount * 0.98);

  let acc = 0;
  let low = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!;
    if (acc >= lowTarget) {
      low = i;
      break;
    }
  }

  acc = 0;
  let high = 255;
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!;
    if (acc >= highTarget) {
      high = i;
      break;
    }
  }

  const span = Math.max(1, high - low);
  const out = new Uint8ClampedArray(pixelCount * 4);
  for (let i = 0; i < pixelCount; i++) {
    let v = Math.round(((luma[i]! - low) * 255) / span);
    if (v < 0) v = 0;
    else if (v > 255) v = 255;
    const o = i * 4;
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }

  return out;
}

function detectQrTextFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  opts?: { multiScale?: boolean },
): string | null {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    return null;
  }
  const pixelCount = width * height;
  if (data.length < pixelCount * 4) {
    return null;
  }

  const multiScale = opts?.multiScale ?? true;
  const scales = multiScale ? MULTI_SCALES : SINGLE_SCALE;

  for (let i = 0; i < scales.length; i++) {
    const scale = scales[i]!;
    let buf = data;
    let dw = width;
    let dh = height;

    if (scale < 1) {
      const targetW = Math.round(width * scale);
      const targetH = Math.round(height * scale);
      if (Math.min(targetW, targetH) < MIN_DOWNSCALE_DIM) {
        continue;
      }
      const scaled = downscaleRgba(data, width, height, scale);
      buf = scaled.data;
      dw = scaled.width;
      dh = scaled.height;
    }

    let found = jsQR(buf, dw, dh, { inversionAttempts: 'attemptBoth' });
    if (!found) {
      const stretched = buildContrastStretchedGrayscale(buf, dw * dh);
      found = jsQR(stretched, dw, dh, { inversionAttempts: 'attemptBoth' });
    }
    if (found) {
      return found.data;
    }
  }

  return null;
}

function decodeImageDataWith<R extends ScanResult | ScanAnyResult>(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  opts: { multiScale?: boolean } | undefined,
  decodePayload: (qrText: string) => R,
): R {
  try {
    const rawQr = detectQrTextFromImageData(data, width, height, opts);
    if (rawQr === null) {
      return { ok: false, code: 'NO_QR_FOUND' } as R;
    }
    return decodePayload(rawQr);
  } catch {
    return { ok: false, code: 'NO_QR_FOUND' } as R;
  }
}

/**
 * Decodes a PaperBoing QR code (raw `PB1:...` or Camera Link URL-wrapped) from RGBA pixels.
 * Runs `jsqr` with `inversionAttempts: 'attemptBoth'` and percentile contrast-stretched
 * fallback across scales (`[1.0, 0.65, 0.4]` when `multiScale` is enabled, default `true`),
 * short-circuiting as soon as a QR symbol is found.
 * Always returns canonical raw `PB1:...` in `qrText`. Never throws.
 */
export function decodeQrFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  opts?: { multiScale?: boolean },
): ScanResult {
  return decodeImageDataWith(data, width, height, opts, (rawQr) => {
    const decoded = decodeQrPayload(rawQr);
    if (!decoded.ok) {
      return { ok: false, code: decoded.code };
    }
    return {
      ok: true,
      stage: decoded.stage,
      qrText: decoded.qrText,
      rawBytes: decoded.rawBytes,
      qrChars: decoded.qrChars,
    };
  });
}

/**
 * Decodes either a PaperBoing Stage (`PB1:...`) or Map Pack (`PBP1:...`) QR code
 * (raw or Camera Link URL-wrapped) from RGBA pixels. Never throws.
 */
export function decodeAnyQrFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  opts?: { multiScale?: boolean },
): ScanAnyResult {
  return decodeImageDataWith(data, width, height, opts, (rawQr) => {
    const decoded = decodeAnyQrPayload(rawQr);
    if (!decoded.ok) {
      return { ok: false, code: decoded.code };
    }
    if (decoded.kind === 'pack') {
      return {
        ok: true,
        kind: 'pack',
        pack: decoded.pack,
        qrText: decoded.qrText,
        rawBytes: decoded.rawBytes,
        qrChars: decoded.qrChars,
      };
    }
    return {
      ok: true,
      kind: 'stage',
      stage: decoded.stage,
      qrText: decoded.qrText,
      rawBytes: decoded.rawBytes,
      qrChars: decoded.qrChars,
    };
  });
}

interface LoadedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function loadImageWithOrientation(file: File): Promise<LoadedImageSource | null> {
  // Prefer createImageBitmap with explicit EXIF orientation handling
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      try {
        const bitmap = await createImageBitmap(file);
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => bitmap.close(),
        };
      } catch {
        // Fall through to HTMLImageElement fallback
      }
    }
  }

  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image-load-failed'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (width <= 0 || height <= 0) {
      URL.revokeObjectURL(objectUrl);
      return null;
    }
    return {
      source: img,
      width,
      height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch {
    URL.revokeObjectURL(objectUrl);
    return null;
  }
}

function scanRegionFromSourceWith<R extends ScanResult | ScanAnyResult>(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxDim: number,
  decoder: (data: Uint8ClampedArray, width: number, height: number) => R,
): R {
  if (sw <= 0 || sh <= 0) {
    return { ok: false, code: 'NO_QR_FOUND' } as R;
  }
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  canvas.width = dw;
  canvas.height = dh;

  // Fill pure white first so transparent PNG QR exports don't become black
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, dw, dh);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dw, dh);

  const imgData = ctx.getImageData(0, 0, dw, dh);
  return decoder(imgData.data, dw, dh);
}

async function decodeFileWith<R extends ScanResult | ScanAnyResult>(
  file: File,
  decoder: (data: Uint8ClampedArray, width: number, height: number) => R,
): Promise<R> {
  let loaded: LoadedImageSource | null = null;
  try {
    if (!file || typeof document === 'undefined') {
      return { ok: false, code: 'IMAGE_LOAD_FAILED' } as R;
    }

    loaded = await loadImageWithOrientation(file);
    if (!loaded || loaded.width <= 0 || loaded.height <= 0) {
      return { ok: false, code: 'IMAGE_LOAD_FAILED' } as R;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { ok: false, code: 'IMAGE_LOAD_FAILED' } as R;
    }

    const { source, width, height } = loaded;
    const cw = Math.round(width * 0.65);
    const ch = Math.round(height * 0.65);
    const passes: ReadonlyArray<readonly [number, number, number, number]> = [
      // Pass 1: Full image downscaled to <= MAX_PHOTO_DIM
      [0, 0, width, height],
      // Pass 2: Center 65% crop for distant card photos
      [Math.round((width - cw) / 2), Math.round((height - ch) / 2), cw, ch],
      // Pass 3: Lower-center crop (typical QR plate position on a 55x85mm trading card)
      [
        Math.round(width * 0.15),
        Math.round(height * 0.35),
        Math.round(width * 0.7),
        Math.round(height * 0.6),
      ],
    ];

    let bestError: ScanErrorCode = 'NO_QR_FOUND';
    for (let i = 0; i < passes.length; i++) {
      const [sx, sy, sw, sh] = passes[i]!;
      const res = scanRegionFromSourceWith(
        canvas,
        ctx,
        source,
        sx,
        sy,
        sw,
        sh,
        MAX_PHOTO_DIM,
        decoder,
      );
      if (res.ok) {
        return res;
      }
      if (i === 0) {
        bestError = res.code;
      } else if (bestError === 'NO_QR_FOUND' && res.code !== 'NO_QR_FOUND') {
        bestError = res.code;
      }
    }

    return { ok: false, code: bestError } as R;
  } catch {
    return { ok: false, code: 'IMAGE_LOAD_FAILED' } as R;
  } finally {
    if (loaded) {
      try {
        loaded.cleanup();
      } catch {
        // Ignore cleanup failures
      }
    }
  }
}

/**
 * Decodes a PaperBoing QR code from a user-selected photo/image `File`.
 * Normalizes EXIF orientation, downscales large photos to max 1440px, and runs
 * center-crop & card-QR-zone retries for distant trading-card photos.
 * Never throws: always resolves to a typed `ScanResult`.
 */
export function decodeQrFromFile(file: File): Promise<ScanResult> {
  return decodeFileWith(file, decodeQrFromImageData);
}

/**
 * Decodes either a PaperBoing Stage (`PB1:...`) or Map Pack (`PBP1:...`) QR code
 * from a user-selected photo/image `File`. Never throws.
 */
export function decodeAnyQrFromFile(file: File): Promise<ScanAnyResult> {
  return decodeFileWith(file, decodeAnyQrFromImageData);
}

async function startCameraScanLoop<R extends ScanResult | ScanAnyResult>(
  video: HTMLVideoElement,
  decodeFrame: (data: Uint8ClampedArray, width: number, height: number) => R,
  onResult: (res: R) => void,
  onError?: (code: ScanErrorCode) => void,
  shouldKeepAlive?: (res: Extract<R, { ok: true }>) => boolean,
): Promise<CameraScanHandle> {
  const noopHandle: CameraScanHandle = { stop: () => {} };

  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function' ||
    typeof document === 'undefined'
  ) {
    onError?.('CAMERA_UNAVAILABLE');
    return noopHandle;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
  } catch (err) {
    const errName = (err as { name?: string } | null)?.name ?? '';
    const code: ScanErrorCode =
      errName === 'NotAllowedError' ||
      errName === 'PermissionDeniedError' ||
      errName === 'SecurityError'
        ? 'CAMERA_DENIED'
        : 'CAMERA_UNAVAILABLE';
    onError?.(code);
    return noopHandle;
  }

  let stopped = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let lastErrorCode: ScanErrorCode | null = null;
  let lastErrorAt = 0;
  let lastAcceptedQr: string | null = null;
  let lastAcceptedAt = 0;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  const stop = (): void => {
    if (stopped) {
      return;
    }
    stopped = true;

    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }

    document.removeEventListener('visibilitychange', handleVisibilityChange);

    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Ignore track stop errors
      }
    }

    try {
      video.pause();
    } catch {
      // Ignore pause errors
    }
    if (video.srcObject === stream) {
      video.srcObject = null;
    }
  };

  const handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden' || document.hidden) {
      stop();
    }
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);

  // If page already went hidden while awaiting permission, stop immediately
  if (document.visibilityState === 'hidden' || document.hidden) {
    stop();
    return { stop };
  }

  video.srcObject = stream;
  video.playsInline = true;
  video.muted = true;
  try {
    await video.play();
  } catch {
    // Some browsers allow readyState progression without explicit play() resolution
  }

  if (stopped) {
    return { stop };
  }

  const scanFrame = (): void => {
    if (stopped) {
      return;
    }

    if (
      ctx &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    ) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const scale = Math.min(1, MAX_CAMERA_DIM / Math.max(vw, vh));
      const dw = Math.max(1, Math.round(vw * scale));
      const dh = Math.max(1, Math.round(vh * scale));

      if (canvas.width !== dw || canvas.height !== dh) {
        canvas.width = dw;
        canvas.height = dh;
      }

      ctx.drawImage(video, 0, 0, dw, dh);
      const imgData = ctx.getImageData(0, 0, dw, dh);
      const res = decodeFrame(imgData.data, dw, dh);

      if (res.ok) {
        if (shouldKeepAlive?.(res as Extract<R, { ok: true }>)) {
          const now = Date.now();
          if (res.qrText !== lastAcceptedQr || now - lastAcceptedAt >= SAME_QR_COOLDOWN_MS) {
            lastAcceptedQr = res.qrText;
            lastAcceptedAt = now;
            onResult(res);
          }
        } else {
          stop();
          onResult(res);
          return;
        }
      } else if (res.code !== 'NO_QR_FOUND') {
        const now = Date.now();
        if (res.code !== lastErrorCode || now - lastErrorAt >= ERROR_CALLBACK_COOLDOWN_MS) {
          lastErrorCode = res.code;
          lastErrorAt = now;
          onResult(res);
        }
      }
    }

    if (!stopped) {
      timerId = setTimeout(scanFrame, CAMERA_SCAN_INTERVAL_MS);
    }
  };

  timerId = setTimeout(scanFrame, CAMERA_SCAN_INTERVAL_MS);

  return { stop };
}

/**
 * Starts live rear-camera QR scanning at ~6fps via a hidden canvas.
 * Immediately stops all MediaStream tracks on `stop()`, successful PaperBoing decode,
 * or `document.visibilitychange` transitioning to `hidden`.
 */
export function startCameraScan(
  video: HTMLVideoElement,
  onResult: (res: ScanResult) => void,
  onError?: (code: ScanErrorCode) => void,
): Promise<CameraScanHandle> {
  return startCameraScanLoop(
    video,
    (data, dw, dh) => decodeQrFromImageData(data, dw, dh, { multiScale: false }),
    onResult,
    onError,
  );
}

/**
 * Starts live rear-camera scanning for both Stage (`PB1:`) and Map Pack (`PBP1:`) QR codes.
 * When `opts?.keepAlive?.()` returns `true` and a `stage` QR is decoded, keeps the camera
 * running (debouncing identical `qrText` for 1000ms) for multi-card Scan Pack mode.
 */
export function startCameraScanAny(
  video: HTMLVideoElement,
  onResult: (res: ScanAnyResult) => void,
  onError?: (code: ScanErrorCode) => void,
  opts?: { keepAlive?: () => boolean },
): Promise<CameraScanHandle> {
  return startCameraScanLoop(
    video,
    (data, dw, dh) => decodeAnyQrFromImageData(data, dw, dh, { multiScale: false }),
    onResult,
    onError,
    (res) => res.kind === 'stage' && Boolean(opts?.keepAlive?.()),
  );
}
