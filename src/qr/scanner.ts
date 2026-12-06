import jsQRImport from 'jsqr';
import { decodeStage } from '../core/codec';
import type { ScanErrorCode, ScanResult } from '../core/types';

type JsQrFn = typeof jsQRImport;
const jsQR: JsQrFn =
  typeof jsQRImport === 'function'
    ? jsQRImport
    : (jsQRImport as unknown as { default: JsQrFn }).default;

const MAX_PHOTO_DIM = 1024;
const MAX_CAMERA_DIM = 720;
const CAMERA_SCAN_INTERVAL_MS = 166; // ~6 fps
const ERROR_CALLBACK_COOLDOWN_MS = 1000;

export interface CameraScanHandle {
  stop: () => void;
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

/**
 * Decodes a PaperBoing QR code from raw RGBA image pixels.
 * Runs `jsqr` with `inversionAttempts: 'attemptBoth'`, plus a contrast-stretched
 * grayscale fallback pass if the initial pass misses, then validates via `decodeStage`.
 * Never throws.
 */
export function decodeQrFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): ScanResult {
  try {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      return { ok: false, code: 'NO_QR_FOUND' };
    }
    const pixelCount = width * height;
    if (data.length < pixelCount * 4) {
      return { ok: false, code: 'NO_QR_FOUND' };
    }

    let found = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
    if (!found) {
      const stretched = buildContrastStretchedGrayscale(data, pixelCount);
      found = jsQR(stretched, width, height, { inversionAttempts: 'attemptBoth' });
    }

    if (!found) {
      return { ok: false, code: 'NO_QR_FOUND' };
    }

    const qrText = found.data;
    const decoded = decodeStage(qrText);
    if (!decoded.ok) {
      return { ok: false, code: decoded.code };
    }

    return {
      ok: true,
      stage: decoded.stage,
      qrText: qrText.trim(),
      rawBytes: decoded.rawBytes,
      qrChars: decoded.qrChars,
    };
  } catch {
    return { ok: false, code: 'NO_QR_FOUND' };
  }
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

function scanRegionFromSource(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  maxDim: number,
): ScanResult {
  if (sw <= 0 || sh <= 0) {
    return { ok: false, code: 'NO_QR_FOUND' };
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
  return decodeQrFromImageData(imgData.data, dw, dh);
}

/**
 * Decodes a PaperBoing QR code from a user-selected photo/image `File`.
 * Normalizes EXIF orientation, downscales large photos to max 1024px, and runs
 * center-crop & card-QR-zone retries for distant trading-card photos.
 * Never throws: always resolves to a typed `ScanResult`.
 */
export async function decodeQrFromFile(file: File): Promise<ScanResult> {
  let loaded: LoadedImageSource | null = null;
  try {
    if (!file || typeof document === 'undefined') {
      return { ok: false, code: 'IMAGE_LOAD_FAILED' };
    }

    loaded = await loadImageWithOrientation(file);
    if (!loaded || loaded.width <= 0 || loaded.height <= 0) {
      return { ok: false, code: 'IMAGE_LOAD_FAILED' };
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { ok: false, code: 'IMAGE_LOAD_FAILED' };
    }

    const { source, width, height } = loaded;

    // Pass 1: Full image downscaled to <= 1024px
    const fullResult = scanRegionFromSource(canvas, ctx, source, 0, 0, width, height, MAX_PHOTO_DIM);
    if (fullResult.ok) {
      return fullResult;
    }

    let bestError: ScanErrorCode = fullResult.code;

    // Pass 2: Center 65% crop for distant card photos
    const cw = Math.round(width * 0.65);
    const ch = Math.round(height * 0.65);
    const cx = Math.round((width - cw) / 2);
    const cy = Math.round((height - ch) / 2);
    const centerResult = scanRegionFromSource(canvas, ctx, source, cx, cy, cw, ch, MAX_PHOTO_DIM);
    if (centerResult.ok) {
      return centerResult;
    }
    if (bestError === 'NO_QR_FOUND' && centerResult.code !== 'NO_QR_FOUND') {
      bestError = centerResult.code;
    }

    // Pass 3: Lower-center crop (typical QR plate position on a 55x85mm trading card)
    const lw = Math.round(width * 0.7);
    const lh = Math.round(height * 0.6);
    const lx = Math.round(width * 0.15);
    const ly = Math.round(height * 0.35);
    const lowerResult = scanRegionFromSource(canvas, ctx, source, lx, ly, lw, lh, MAX_PHOTO_DIM);
    if (lowerResult.ok) {
      return lowerResult;
    }
    if (bestError === 'NO_QR_FOUND' && lowerResult.code !== 'NO_QR_FOUND') {
      bestError = lowerResult.code;
    }

    return { ok: false, code: bestError };
  } catch {
    return { ok: false, code: 'IMAGE_LOAD_FAILED' };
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
 * Starts live rear-camera QR scanning at ~6fps via a hidden canvas.
 * Immediately stops all MediaStream tracks on `stop()`, successful PaperBoing decode,
 * or `document.visibilitychange` transitioning to `hidden`.
 */
export async function startCameraScan(
  video: HTMLVideoElement,
  onResult: (res: ScanResult) => void,
  onError?: (code: ScanErrorCode) => void,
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
      const res = decodeQrFromImageData(imgData.data, dw, dh);

      if (res.ok) {
        stop();
        onResult(res);
        return;
      }

      if (res.code !== 'NO_QR_FOUND') {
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
