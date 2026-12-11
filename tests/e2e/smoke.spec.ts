import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { decodeStage, encodeStage } from '../../src/core/codec';
import { STARTER_PACK } from '../../src/core/presets';
import { encodeQrMatrix } from '../../src/core/qr';
import { cloneStage, LIMITS, type SimState, type StageData } from '../../src/core/types';
import { encodeCameraUrl, escapeBase45ForFragment } from '../../src/qr/urlCodec';

interface PaperBoingDebugHook {
  getState: () => SimState;
  getStage: () => StageData;
  getQrText: () => string;
  getCardBoxCount?: () => number;
}

declare global {
  interface Window {
    __PAPERBOING__?: PaperBoingDebugHook;
  }
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results', 'screenshots');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const W4A_SCREENSHOT_DIR = path.resolve(process.cwd(), 'tests', 'e2e', 'screenshots');
fs.mkdirSync(W4A_SCREENSHOT_DIR, { recursive: true });

const ARTIFACTS_DIR = path.resolve(process.cwd(), 'artifacts');
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

// Frozen v0.1 Starter 0 Golden PB1: fixture (Spring Crown, 42B, 67 chars, QR V4-M)
const V01_GOLDEN_STARTER_0 =
  'PB1:112 O4CZC--3 J4M60Q60*Q8Y49N00812-24488676F8GW9I800A60FD00+0JPV';

const PRIMARY_CONTROLS = [
  'starter-0',
  'starter-1',
  'starter-2',
  'remix-btn',
  'play-btn',
  'stamp-btn',
  'reset-btn',
  'coop-btn',
  'card-box-btn',
  'qr-btn',
  'touch-toggle-btn',
  'lang-btn',
  'mute-btn',
] as const;

const PWA_OFFLINE_ASSETS = [
  '/manifest.webmanifest',
  '/sw.js',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
] as const;

function isAllowedRequestUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('about:')) {
    return true;
  }
  try {
    const u = new URL(rawUrl);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  } catch {
    return false;
  }
}

function attachCleanSessionGuard(page: Page) {
  const externalRequests: string[] = [];
  const failedRequests: string[] = [];
  const httpErrors: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('request', (req) => {
    const url = req.url();
    if (!isAllowedRequestUrl(url)) {
      externalRequests.push(`${req.method()} ${url}`);
    }
  });

  page.on('requestfailed', (req) => {
    const reason = req.failure()?.errorText ?? 'unknown';
    failedRequests.push(`${req.method()} ${req.url()} (${reason})`);
  });

  page.on('response', (res) => {
    if (res.status() >= 400) {
      httpErrors.push(`${res.status()} ${res.url()}`);
    }
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  return {
    assertClean() {
      expect(externalRequests, 'External network requests are strictly forbidden').toEqual([]);
      expect(failedRequests, 'No local requests should fail').toEqual([]);
      expect(httpErrors, 'No HTTP >= 400 responses permitted').toEqual([]);
      expect(consoleErrors, 'No console.error messages permitted').toEqual([]);
      expect(pageErrors, 'No uncaught pageerror exceptions permitted').toEqual([]);
    },
  };
}

function boxesOverlap(a: Box, b: Box, tolerance = 1): boolean {
  return (
    a.x + tolerance < b.x + b.width &&
    b.x + tolerance < a.x + a.width &&
    a.y + tolerance < b.y + b.height &&
    b.y + tolerance < a.y + a.height
  );
}

function assertBoxInViewport(box: Box, vw: number, vh: number, label: string): void {
  expect(box.x, `${label} left edge inside viewport`).toBeGreaterThanOrEqual(-1);
  expect(box.y, `${label} top edge inside viewport`).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width, `${label} right edge inside viewport`).toBeLessThanOrEqual(vw + 1.5);
  expect(box.y + box.height, `${label} bottom edge inside viewport`).toBeLessThanOrEqual(vh + 1.5);
}

async function mustBoundingBox(locator: Locator, label: string): Promise<Box> {
  await expect(locator, `${label} should be visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} should have a bounding box`).not.toBeNull();
  return box!;
}

async function waitFrames(page: Page, count = 4): Promise<void> {
  await page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = () => {
          left -= 1;
          if (left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

async function assertCanvasNonBlank(page: Page): Promise<void> {
  const stats = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="stage-canvas"]');
    if (!canvas) return { ok: false, reason: 'canvas not found', variance: 0, distinct: 0 };
    if (canvas.width <= 0 || canvas.height <= 0) {
      return { ok: false, reason: 'zero canvas dimensions', variance: 0, distinct: 0 };
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return { ok: false, reason: 'no 2d context', variance: 0, distinct: 0 };

    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const luminances: number[] = [];
    const colors = new Set<number>();
    const stepX = Math.max(1, Math.floor(width / 32));
    const stepY = Math.max(1, Math.floor(height / 20));

    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const idx = (y * width + x) * 4;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;
        const a = data[idx + 3] ?? 0;
        if (a > 0) {
          luminances.push(0.299 * r + 0.587 * g + 0.114 * b);
          colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
        }
      }
    }

    if (luminances.length === 0) {
      return { ok: false, reason: 'all transparent pixels', variance: 0, distinct: 0 };
    }
    const mean = luminances.reduce((acc, v) => acc + v, 0) / luminances.length;
    const variance =
      luminances.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / luminances.length;
    return { ok: true, reason: '', variance, distinct: colors.size };
  });

  expect(stats.ok, stats.reason).toBe(true);
  expect(stats.variance, 'Stage canvas pixel variance must be > 0').toBeGreaterThan(25);
  expect(
    stats.distinct,
    'Stage canvas must show rich sunlit art (multiple distinct colors)',
  ).toBeGreaterThanOrEqual(8);
}

async function assertLayoutGate(page: Page, label: string): Promise<void> {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const vw = viewport!.width;
  const vh = viewport!.height;

  // Zero horizontal overflow
  const overflow = await page.evaluate(() => ({
    docScrollW: document.documentElement.scrollWidth,
    bodyScrollW: document.body.scrollWidth,
    innerW: window.innerWidth,
  }));
  expect(overflow.docScrollW, `${label}: zero horizontal overflow (doc)`).toBeLessThanOrEqual(
    overflow.innerW,
  );
  expect(overflow.bodyScrollW, `${label}: zero horizontal overflow (body)`).toBeLessThanOrEqual(
    overflow.innerW,
  );

  // Primary hit targets >= 48x48, inside viewport, zero pairwise overlap, zero label truncation
  const controlBoxes: Array<{ id: string; box: Box }> = [];
  for (const id of PRIMARY_CONTROLS) {
    const loc = page.getByTestId(id);
    const box = await mustBoundingBox(loc, `${label}:${id}`);
    expect(box.width, `${label}:${id} width >= 48px`).toBeGreaterThanOrEqual(47.9);
    expect(box.height, `${label}:${id} height >= 48px`).toBeGreaterThanOrEqual(47.9);
    assertBoxInViewport(box, vw, vh, `${label}:${id}`);
    controlBoxes.push({ id, box });

    const truncated = await loc.evaluate((el) => {
      const style = window.getComputedStyle(el);
      if (style.overflowX === 'hidden' || style.textOverflow === 'ellipsis') {
        return el.scrollWidth > el.clientWidth + 2;
      }
      return false;
    });
    expect(truncated, `${label}:${id} must not truncate label`).toBe(false);
  }

  for (let i = 0; i < controlBoxes.length; i++) {
    for (let j = i + 1; j < controlBoxes.length; j++) {
      const a = controlBoxes[i]!;
      const b = controlBoxes[j]!;
      expect(
        boxesOverlap(a.box, b.box),
        `${label}: ${a.id} and ${b.id} must not overlap`,
      ).toBe(false);
    }
  }

  // Major studio regions inside viewport & non-overlapping
  const isTouchDock = await page
    .getByTestId('studio-board')
    .evaluate((el) => el.classList.contains('is-touch-dock'));
  const regionIds = isTouchDock
    ? (['top-bar', 'stage-canvas', 'play-dock'] as const)
    : (['top-bar', 'stage-canvas', 'rule-rack'] as const);
  const regions: Array<{ id: string; box: Box }> = [];
  for (const regionId of regionIds) {
    const box = await mustBoundingBox(page.getByTestId(regionId), `${label}:${regionId}`);
    assertBoxInViewport(box, vw, vh, `${label}:${regionId}`);
    regions.push({ id: regionId, box });
  }

  for (let i = 0; i < regions.length; i++) {
    for (let j = i + 1; j < regions.length; j++) {
      const a = regions[i]!;
      const b = regions[j]!;
      expect(
        boxesOverlap(a.box, b.box),
        `${label}: region ${a.id} must not overlap ${b.id}`,
      ).toBe(false);
    }
  }

  // Zero-occlusion guarantee: every visible touch-p* button has 0px overlap with stage-canvas
  if (isTouchDock) {
    const canvasRegion = regions.find((r) => r.id === 'stage-canvas')!;
    const touchBtns = page.locator('[data-testid^="touch-p"]');
    const count = await touchBtns.count();
    for (let i = 0; i < count; i++) {
      const btn = touchBtns.nth(i);
      if (await btn.isVisible()) {
        const btnBox = await btn.boundingBox();
        if (btnBox) {
          expect(
            boxesOverlap(btnBox, canvasRegion.box, 0),
            `${label}: touch button #${i} must have 0px overlap with stage-canvas`,
          ).toBe(false);
        }
      }
    }
  }

  await assertCanvasNonBlank(page);
}

/**
 * Pure-Node RGB PNG encoder (zero external deps, spec-compliant zlib IDAT + CRC32).
 */
function encodeRgbPng(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => readonly [number, number, number],
): Buffer {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }

  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = (crcTable[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };

  const makeChunk = (type: string, data: Buffer): Buffer => {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rawRows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    row[0] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixelAt(x, y);
      const off = 1 + x * 3;
      row[off] = r;
      row[off + 1] = g;
      row[off + 2] = b;
    }
    rawRows.push(row);
  }
  const compressed = zlib.deflateSync(Buffer.concat(rawRows));

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createDummyPngBuffer(width = 128, height = 128): Buffer {
  return encodeRgbPng(width, height, (_x, y) => [y % 16 < 8 ? 255 : 180, 240, 210]);
}

function createQrPngBuffer(qrText: string, scale = 5, quietZone = 4): Buffer {
  const matrix = encodeQrMatrix(qrText);
  const totalMods = matrix.size + quietZone * 2;
  const px = totalMods * scale;
  return encodeRgbPng(px, px, (x, y) => {
    const mx = Math.floor(x / scale) - quietZone;
    const my = Math.floor(y / scale) - quietZone;
    if (mx >= 0 && mx < matrix.size && my >= 0 && my < matrix.size) {
      const dark = matrix.modules[my * matrix.size + mx] === 1;
      return dark ? [0, 0, 0] : [255, 255, 255];
    }
    return [255, 255, 255];
  });
}

function createRetinaQrPhotoBuffer(qrText: string, width = 1200, height = 900, scale = 10): Buffer {
  const matrix = encodeQrMatrix(qrText);
  const quietZone = 4;
  const plateSize = (matrix.size + quietZone * 2) * scale;
  const offsetX = Math.floor((width - plateSize) / 2);
  const offsetY = Math.floor((height - plateSize) / 2);
  return encodeRgbPng(width, height, (x, y) => {
    const lx = x - offsetX;
    const ly = y - offsetY;
    if (lx >= 0 && lx < plateSize && ly >= 0 && ly < plateSize) {
      const mx = Math.floor(lx / scale) - quietZone;
      const my = Math.floor(ly / scale) - quietZone;
      if (mx >= 0 && mx < matrix.size && my >= 0 && my < matrix.size) {
        return matrix.modules[my * matrix.size + mx] === 1 ? [14, 14, 14] : [252, 252, 252];
      }
      return [252, 252, 252];
    }
    return [238, 224, 202];
  });
}

async function getDebugSnapshot(page: Page): Promise<{
  status: string;
  tick: number;
  players: Array<{ x: number; y: number; vx: number; vy: number; grounded: boolean }>;
  twoPlayer: boolean;
  iconId: number;
  titleId: number;
  tiles: number[];
  actorsLen: number;
  rules: Array<{ subject: number; trigger: number; action: number; enabled: boolean }>;
  qrText: string;
  cardBoxCount: number;
}> {
  return page.evaluate(() => {
    const api = window.__PAPERBOING__;
    if (!api) {
      throw new Error('window.__PAPERBOING__ test hook is not exposed');
    }
    const state = api.getState();
    const stage = api.getStage();
    return {
      status: state.status,
      tick: state.tick,
      players: state.players.map((p) => ({
        x: p.x,
        y: p.y,
        vx: p.vx,
        vy: p.vy,
        grounded: p.grounded,
      })),
      twoPlayer: stage.twoPlayer,
      iconId: stage.iconId,
      titleId: stage.titleId,
      tiles: Array.from(stage.tiles),
      actorsLen: stage.actors.length,
      rules: stage.rules.map((r) => ({ ...r })),
      qrText: api.getQrText(),
      cardBoxCount: api.getCardBoxCount ? api.getCardBoxCount() : 0,
    };
  });
}

async function captureCanvasHash(page: Page): Promise<string> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="stage-canvas"]');
    if (!canvas) return '';
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    // Sample every 16th pixel across full stage to quickly detect visual overlay changes
    for (let i = 0; i < width * height * 4; i += 64) {
      h1 = Math.imul(h1 ^ (data[i] ?? 0), 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (data[i + 1] ?? 0) ^ (data[i + 2] ?? 0), 0x85ebca6b) >>> 0;
    }
    return `${h1.toString(16)}-${h2.toString(16)}`;
  });
}

async function dispatchTouchPointer(
  locator: Locator,
  type: 'pointerdown' | 'pointerup' | 'pointercancel',
  pointerId: number,
): Promise<void> {
  await locator.evaluate(
    (el, args) => {
      const rect = el.getBoundingClientRect();
      const ev = new PointerEvent(args.type, {
        pointerId: args.pointerId,
        pointerType: 'touch',
        isPrimary: args.pointerId === 11,
        button: 0,
        buttons: args.type === 'pointerdown' ? 1 : 0,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(ev);
    },
    { type, pointerId },
  );
}

async function isolateHostGamepads(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });
  });
}

test.describe('PaperBoing Kid-Proof E2E, Offline & Visual Suite', () => {
  test.beforeEach(async ({ context }) => {
    await isolateHostGamepads(context);
  });

  test('1. Desktop 1280x720: boot sunlit Play-ready, layout/hit-targets, PWA assets, Play -> Win -> Reset', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await expect(page.getByTestId('stage-canvas')).toBeVisible();
    await waitFrames(page, 6);

    await assertLayoutGate(page, '1280x720-EN');

    // Verify all offline PWA icons, manifest, and service worker serve HTTP 200
    for (const assetPath of PWA_OFFLINE_ASSETS) {
      const res = await page.request.get(assetPath);
      expect(res.status(), `PWA asset ${assetPath} must return HTTP 200`).toBe(200);
      expect((await res.body()).byteLength, `PWA asset ${assetPath} must be non-empty`).toBeGreaterThan(
        100,
      );
    }

    // Capture sunlit Desktop Play screenshot
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-play.png'),
      fullPage: false,
    });

    // Starter 1 Play & Win flow: hold ArrowRight to spring-arc straight into the Crown!
    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(
          async () => {
            const winVisible = await page.getByTestId('win-overlay').isVisible().catch(() => false);
            const snap = await getDebugSnapshot(page);
            return winVisible || snap.status === 'won';
          },
          { timeout: 6500, intervals: [100] },
        )
        .toBe(true);
    } finally {
      await page.keyboard.up('ArrowRight');
    }

    await expect(page.getByTestId('win-overlay')).toBeVisible();

    // Click Reset directly in Top Bar
    const resetBtn = page.getByTestId('reset-btn');
    await expect(resetBtn).toBeVisible();
    await resetBtn.click();

    await waitFrames(page, 4);
    const restored = await getDebugSnapshot(page);
    expect(restored.status).toBe('playing');
    expect(restored.players[0]?.x ?? 99).toBeLessThan(3);

    guard.assertClean();
  });

  test('2. Desktop 1280x720: Stamp Edit & Undo, Spring-Arc preview, Rule Rack swap + Edit screenshot', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const beforeEdit = await getDebugSnapshot(page);

    // Open Stamp Edit mode
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeVisible();
    await expect(page.getByTestId('undo-btn')).toBeVisible();
    await expect(page.getByTestId('reset-btn')).toBeVisible();

    // Ensure stamp-bar never overlaps top-bar, stage-canvas, or rule-rack, and all 19 buttons fit cleanly
    const stampBox = await mustBoundingBox(page.getByTestId('stamp-bar'), 'stamp-bar');
    const topBox = await mustBoundingBox(page.getByTestId('top-bar'), 'top-bar');
    const canvasBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'stage-canvas');
    const rackBox = await mustBoundingBox(page.getByTestId('rule-rack'), 'rule-rack');
    expect(boxesOverlap(stampBox, topBox)).toBe(false);
    expect(boxesOverlap(stampBox, canvasBox)).toBe(false);
    expect(boxesOverlap(stampBox, rackBox)).toBe(false);
    const paletteOverflow = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.stamp-palette');
      return el ? el.scrollWidth - el.clientWidth : 999;
    });
    expect(paletteOverflow, 'All 17 desktop stamps must fit without horizontal clipping at 1280x720').toBeLessThanOrEqual(
      2,
    );

    // Stamp a tile in empty upper sky of Starter 1 (~30% x, ~25% y)
    await page.getByTestId('stage-canvas').click({
      position: {
        x: Math.round(canvasBox.width * 0.3),
        y: Math.round(canvasBox.height * 0.25),
      },
    });
    await waitFrames(page, 3);

    const afterStamp = await getDebugSnapshot(page);
    expect(afterStamp.qrText, 'Stamping must modify the stage').not.toBe(beforeEdit.qrText);

    // 1-tap Undo restores cleanly
    await page.getByTestId('undo-btn').click();
    await waitFrames(page, 3);
    const afterUndo = await getDebugSnapshot(page);
    expect(afterUndo.tiles).toEqual(beforeEdit.tiles);
    expect(afterUndo.actorsLen).toBe(beforeEdit.actorsLen);
    expect(afterUndo.qrText).toBe(beforeEdit.qrText);

    // Select Spring stamp tool (ACTOR.SPRING = 2) and hover over open lower-right grass edge to reveal full live dotted Spring-Arc preview
    const hashBeforeSpringHover = await captureCanvasHash(page);
    await page.getByTestId('stamp-actor-2').click();
    await page.mouse.move(
      Math.round(canvasBox.x + canvasBox.width * 0.47),
      Math.round(canvasBox.y + canvasBox.height * 0.75),
    );
    await waitFrames(page, 5);

    const hashDuringSpringHover = await captureCanvasHash(page);
    expect(
      hashDuringSpringHover,
      'Hovering Spring tool in Edit mode must render live ghost & dotted Spring-Arc preview',
    ).not.toBe(hashBeforeSpringHover);

    // Capture crisp Edit screenshot showcasing Stamp Bar + placed & hovered Spring-Arc preview!
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-edit.png'),
      fullPage: false,
    });
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'e2e-desktop-edit.png'),
      fullPage: false,
    });

    // Rule Rack Swap: open Action picker, verify inside viewport, swap action, add rule
    const initialAction = afterUndo.rules[0]?.action;
    expect(initialAction).toBeDefined();

    await page.getByTestId('rule-slot-action').click();
    const picker = page.getByTestId('rule-picker');
    const pickerBox = await mustBoundingBox(picker, 'rule-picker');
    assertBoxInViewport(pickerBox, 1280, 720, 'rule-picker');
    await page.waitForTimeout(180);

    const pickerButtons = picker.locator('button');
    const optionCount = await pickerButtons.count();
    expect(optionCount).toBeGreaterThanOrEqual(2);
    const targetIdx = initialAction === 0 ? 2 : 0;
    await pickerButtons.nth(Math.min(targetIdx, optionCount - 1)).click();
    await waitFrames(page, 3);

    const afterRuleSwap = await getDebugSnapshot(page);
    expect(afterRuleSwap.rules[0]?.action, 'Active rule action must update after picker tap').not.toBe(
      initialAction,
    );

    const ruleCountBefore = afterRuleSwap.rules.length;
    await page.getByTestId('rule-add-btn').click();
    await waitFrames(page, 2);
    const afterRuleAdd = await getDebugSnapshot(page);
    expect(afterRuleAdd.rules.length).toBe(ruleCountBefore + 1);

    guard.assertClean();
  });

  test('3. Desktop 1280x720: QR Card Print preview, Photo-Upload round-trip & invalid PNG rejection', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const starter1 = await getDebugSnapshot(page);

    // Open QR Modal (Print tab default -> Single Card)
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('qr-tab-print')).toBeVisible();
    await expect(page.getByTestId('qr-tab-scan')).toBeVisible();
    await expect(page.getByTestId('qr-print-btn')).toBeVisible();
    await expect(page.getByTestId('print-mode-single')).toHaveAttribute('aria-pressed', 'true');

    const clarityMeter = page.getByTestId('qr-clarity-meter');
    await expect(clarityMeter).toBeVisible();
    const statsText = (await clarityMeter.getAttribute('data-qr-stats')) ?? '';
    const numMatch = statsText.match(/(\d+)\s*\/\s*(\d+)/);
    expect(numMatch, `qr-clarity-meter data-qr-stats should show char budget, got "${statsText}"`).not.toBeNull();
    const usedVal = Number(numMatch![1]);
    expect(usedVal).toBeGreaterThan(0);
    expect(usedVal).toBeLessThanOrEqual(LIMITS.MAX_QR_CHARS);

    const qrContainer = page.getByTestId('qr-svg-container');
    const qrBox = await mustBoundingBox(qrContainer, 'qr-svg-container');
    assertBoxInViewport(qrBox, 1280, 720, 'qr-svg-container');

    // Capture full-window QR modal screenshot (v0.1 Single Card preview)
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-qr.png'),
      fullPage: false,
    });

    // Capture crisp PNG of the rendered QR code itself
    const capturedQrPng = await qrContainer.screenshot();
    expect(capturedQrPng.byteLength).toBeGreaterThan(200);

    // Close modal & switch to Starter 2
    await page.getByTestId('qr-close-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeHidden();

    await page.getByTestId('starter-1').click();
    await waitFrames(page, 4);
    const starter2 = await getDebugSnapshot(page);
    expect(starter2.qrText).not.toBe(starter1.qrText);
    expect(starter2.titleId).toBe(1);

    // Reopen QR modal -> Scan tab -> Upload captured Starter 1 QR PNG
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await page.getByTestId('qr-tab-scan').click();
    await expect(page.getByTestId('qr-camera-btn')).toBeVisible();
    await expect(page.getByTestId('qr-file-input')).toBeAttached();

    await page.getByTestId('qr-file-input').setInputFiles({
      name: 'starter1-card.png',
      mimeType: 'image/png',
      buffer: capturedQrPng,
    });

    // Assert Starter 1 loads back cleanly!
    await expect
      .poll(async () => (await getDebugSnapshot(page)).qrText, { timeout: 6000, intervals: [100] })
      .toBe(starter1.qrText);

    const restoredFromQr = await getDebugSnapshot(page);
    expect(restoredFromQr.tiles).toEqual(starter1.tiles);
    expect(restoredFromQr.rules).toEqual(starter1.rules);
    expect(restoredFromQr.titleId).toBe(starter1.titleId);

    // Wait for modal auto-close (320ms), then upload a non-QR dummy PNG -> calm icon error & stage untouched!
    await expect(page.getByTestId('qr-modal')).toBeHidden({ timeout: 3000 });
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await page.getByTestId('qr-tab-scan').click();

    const dummyPng = createDummyPngBuffer(128, 128);
    await page.getByTestId('qr-file-input').setInputFiles({
      name: 'not-a-qr.png',
      mimeType: 'image/png',
      buffer: dummyPng,
    });

    const scanStatus = page.getByTestId('qr-scan-status');
    await expect(scanStatus).toBeVisible({ timeout: 5000 });
    await expect
      .poll(async () => ((await scanStatus.textContent()) ?? '').trim().length, { timeout: 5000 })
      .toBeGreaterThan(0);

    // Stage must remain completely untouched
    const afterBadScan = await getDebugSnapshot(page);
    expect(afterBadScan.qrText).toBe(starter1.qrText);
    expect(afterBadScan.tiles).toEqual(starter1.tiles);

    await page.getByTestId('qr-close-btn').click();
    guard.assertClean();
  });

  test('4. EN/DE layout parity (1280x720, 1180x820, 1024x768) + desktop Touch toggle + 2P Co-Op controls', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);

    // Desktop 1280x720 EN -> DE layout check
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // Desktop touch-toggle-btn opens input-popover -> toggle touch-pref-on / touch-pref-off cleanly
    await expect(page.getByTestId('touch-overlay')).toBeHidden();
    await expect(page.getByTestId('touch-toggle-btn')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('touch-toggle-btn').click();
    await expect(page.getByTestId('input-popover')).toBeVisible();
    await page.getByTestId('touch-pref-on').click();
    await expect(page.getByTestId('play-dock')).toBeVisible();
    await expect(page.getByTestId('touch-overlay')).toBeVisible();
    await expect(page.getByTestId('touch-toggle-btn')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('touch-pref-off').click();
    await expect(page.getByTestId('touch-overlay')).toBeHidden();
    await page.getByTestId('touch-toggle-btn').click();
    await expect(page.getByTestId('input-popover')).toBeHidden();

    const enPlayLabel = ((await page.getByTestId('play-btn').textContent()) ?? '').trim();
    const enStampLabel = ((await page.getByTestId('stamp-btn').textContent()) ?? '').trim();

    await page.getByTestId('lang-btn').click();
    await waitFrames(page, 3);

    const dePlayLabel = ((await page.getByTestId('play-btn').textContent()) ?? '').trim();
    const deStampLabel = ((await page.getByTestId('stamp-btn').textContent()) ?? '').trim();
    const deLangAttr = await page.evaluate(() => document.documentElement.lang);
    expect(
      dePlayLabel !== enPlayLabel || deStampLabel !== enStampLabel || deLangAttr === 'de',
      'Switching language must update visible UI to German',
    ).toBe(true);

    await assertLayoutGate(page, '1280x720-DE');

    // iPad Air 1180x820 DE & EN layout check
    await page.setViewportSize({ width: 1180, height: 820 });
    await waitFrames(page, 4);
    await assertLayoutGate(page, '1180x820-DE');

    await page.getByTestId('lang-btn').click();
    await waitFrames(page, 3);
    await assertLayoutGate(page, '1180x820-EN');

    await page.getByTestId('lang-btn').click();
    await waitFrames(page, 3);

    // Tablet 1024x768 DE & EN layout check + 2P Co-Op
    await page.setViewportSize({ width: 1024, height: 768 });
    await waitFrames(page, 4);
    await assertLayoutGate(page, '1024x768-DE');

    await page.getByTestId('lang-btn').click();
    await waitFrames(page, 3);
    await assertLayoutGate(page, '1024x768-EN');

    await page.getByTestId('lang-btn').click();
    await waitFrames(page, 3);

    // Toggle 2P Co-Op
    await page.getByTestId('coop-btn').click();
    await waitFrames(page, 5);

    const coopStart = await getDebugSnapshot(page);
    expect(coopStart.twoPlayer).toBe(true);
    expect(coopStart.players.length).toBe(2);

    // Capture Tablet 1024x768 German + 2P Co-Op screenshot
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'tablet-1024x768-de.png'),
      fullPage: false,
    });
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'e2e-tablet-1024.png'),
      fullPage: false,
    });

    // Verify P1 (KeyD) and P2 (ArrowRight) respond independently
    const p1StartX = coopStart.players[0]!.x;
    const p2StartX = coopStart.players[1]!.x;

    await page.keyboard.down('KeyD');
    await page.waitForTimeout(260);
    await page.keyboard.up('KeyD');
    await waitFrames(page, 2);

    const afterP1Move = await getDebugSnapshot(page);
    const p1AfterD = afterP1Move.players[0]!.x;
    const p2AfterD = afterP1Move.players[1]!.x;
    expect(p1AfterD, 'P1 must move right on KeyD').toBeGreaterThan(p1StartX + 0.25);
    expect(Math.abs(p2AfterD - p2StartX), 'P2 must remain unaffected by P1 KeyD').toBeLessThan(0.25);

    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(260);
    await page.keyboard.up('ArrowRight');
    await waitFrames(page, 2);

    const afterP2Move = await getDebugSnapshot(page);
    const p2AfterArrow = afterP2Move.players[1]!.x;
    expect(p2AfterArrow, 'P2 must move right on ArrowRight').toBeGreaterThan(p2AfterD + 0.25);

    // Toggle Mute cleanly (zero errors)
    await page.getByTestId('mute-btn').click();
    await waitFrames(page, 2);

    guard.assertClean();
  });

  test('5. Surprise Remix determinism + Undo + Offline Card Box persistence, CRUD & DSGVO audit', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const starter0 = await getDebugSnapshot(page);
    expect(starter0.qrText).toBe(V01_GOLDEN_STARTER_0);

    // 1. Surprise Remix: changes stage deterministically, stays <= 160 QR chars, Undo restores cleanly
    await page.getByTestId('remix-btn').click();
    await waitFrames(page, 4);
    const remix1 = await getDebugSnapshot(page);
    expect(remix1.qrText, 'Surprise Remix must generate a new stage').not.toBe(starter0.qrText);
    expect(remix1.qrText.length, 'Remixed stage must stay <= 160 QR chars').toBeLessThanOrEqual(
      LIMITS.STARTER_TARGET_CHARS,
    );

    // Undo via Edit Stamp Bar undo-btn restores Starter 0 bit-identically
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('undo-btn')).toBeEnabled();
    await page.getByTestId('undo-btn').click();
    await waitFrames(page, 3);
    const restoredAfterRemixUndo = await getDebugSnapshot(page);
    expect(restoredAfterRemixUndo.qrText).toBe(starter0.qrText);

    // Clicking Surprise Remix again from Starter 0 produces the exact same deterministic stage!
    await page.getByTestId('remix-btn').click();
    await waitFrames(page, 4);
    const remixRepeat = await getDebugSnapshot(page);
    expect(remixRepeat.qrText, 'Surprise Remix must be 100% deterministic').toBe(remix1.qrText);

    // 2. Offline Card Box: empty Saved Box auto-opens Starter Pack -> switch to Saved tab -> save 3 cards -> check modal count & zero top-bar badge + reload persistence
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await expect(page.getByTestId('cardbox-tab-starters')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('cardbox-tab-saved').click();
    await expect(page.getByTestId('card-box-empty')).toBeVisible();

    // Save 1st card (Remixed stage)
    await page.getByTestId('card-box-save-btn').click();
    await expect(page.getByTestId('card-box-grid')).toBeVisible();
    await expect(page.getByTestId('card-box-badge')).toHaveCount(0);
    await expect(page.getByTestId('cardbox-tab-saved')).toContainText('1/');
    expect((await getDebugSnapshot(page)).cardBoxCount).toBe(1);
    await page.getByTestId('card-box-close-btn').click();

    // Switch to Starter 1 (Chili Dash) and save 2nd card
    await page.getByTestId('starter-1').click();
    await waitFrames(page, 3);
    const starter1Snap = await getDebugSnapshot(page);
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('card-box-save-btn').click();
    await expect(page.getByTestId('card-box-badge')).toHaveCount(0);
    await expect(page.getByTestId('cardbox-tab-saved')).toContainText('2/');
    expect((await getDebugSnapshot(page)).cardBoxCount).toBe(2);
    await page.getByTestId('card-box-close-btn').click();

    // Switch to Starter 2 (Portal Buddies 2P) and save 3rd card
    await page.getByTestId('starter-2').click();
    await waitFrames(page, 3);
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('card-box-save-btn').click();
    await expect(page.getByTestId('card-box-badge')).toHaveCount(0);
    await expect(page.getByTestId('cardbox-tab-saved')).toContainText('3/');
    expect((await getDebugSnapshot(page)).cardBoxCount).toBe(3);

    // Select 2 cards via checkboxes and capture Card Box visual QA screenshot
    const items = page.locator('[data-testid^="card-box-item-"]');
    await expect(items).toHaveCount(3);
    const selectButtons = page.locator('[data-testid^="card-box-select-"]');
    await selectButtons.nth(0).click();
    await selectButtons.nth(1).click();
    await waitFrames(page, 4);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-cardbox.png'),
      fullPage: false,
    });

    // 3. DSGVO / Zero-PII localStorage payload audit
    const rawStored = await page.evaluate(() => localStorage.getItem('paperboing_cardbox_v1'));
    expect(rawStored, 'Card Box must persist to paperboing_cardbox_v1').not.toBeNull();
    const parsed = JSON.parse(rawStored!) as {
      version: number;
      nextSeq: number;
      cards: Array<Record<string, unknown>>;
    };
    expect(parsed.version).toBe(1);
    expect(parsed.cards.length).toBe(3);

    const allowedKeys = new Set([
      'id',
      'qrText',
      'titleId',
      'iconId',
      'themeId',
      'twoPlayer',
      'qrChars',
      'source',
      'seq',
    ]);
    const allowedSources = new Set(['created', 'scanned', 'remixed']);
    for (const entry of parsed.cards) {
      for (const k of Object.keys(entry)) {
        expect(allowedKeys.has(k), `Unexpected stored key "${k}" (no PII/timestamps allowed)`).toBe(
          true,
        );
      }
      expect(typeof entry.id).toBe('string');
      expect(String(entry.id)).toMatch(/^card-[1-9]\d*$/);
      expect(typeof entry.qrText).toBe('string');
      expect(String(entry.qrText).startsWith('PB1:')).toBe(true);
      const dec = decodeStage(String(entry.qrText));
      expect(dec.ok, 'Every persisted QR string must decode validly').toBe(true);
      expect(allowedSources.has(String(entry.source))).toBe(true);
      expect(typeof entry.titleId).toBe('number');
      expect(typeof entry.iconId).toBe('number');
      expect(typeof entry.themeId).toBe('number');
      expect(typeof entry.twoPlayer).toBe('boolean');
      expect(typeof entry.seq).toBe('number');
    }

    // 4. Reload persistence check!
    await page.reload();
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);
    await expect(page.getByTestId('card-box-badge')).toHaveCount(0);
    expect((await getDebugSnapshot(page)).cardBoxCount).toBe(3);

    // Open Card Box -> verify all 3 cards survived reload -> test Load & Play
    await page.getByTestId('card-box-btn').click();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(3);

    // Card at index 1 is Starter 1 (newest-first order: [Starter 2, Starter 1, Remix 1])
    await page.locator('[data-testid^="card-box-load-"]').nth(1).click();
    await expect(page.getByTestId('card-box-modal')).toBeHidden();
    await waitFrames(page, 3);
    const loadedSnap = await getDebugSnapshot(page);
    expect(loadedSnap.qrText, 'Load & Play must restore exact saved stage').toBe(
      starter1Snap.qrText,
    );

    // 5. Duplicate/Remix & Delete + Undo inside Card Box
    await page.getByTestId('card-box-btn').click();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(3);

    await page.locator('[data-testid^="card-box-dup-"]').first().click();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(4);
    await expect(page.getByTestId('cardbox-tab-saved')).toContainText('4/');

    // Delete newest duplicated card -> Undo toast appears -> 1-tap Undo restores count to 4!
    await page.locator('[data-testid^="card-box-del-"]').first().click();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(3);
    await expect(page.getByTestId('card-box-undo-toast')).toBeVisible();

    await page.getByTestId('card-box-undo-btn').click();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(4);
    await expect(page.getByTestId('cardbox-tab-saved')).toContainText('4/');
    await expect(page.getByTestId('card-box-undo-toast')).toBeHidden();

    await page.getByTestId('card-box-close-btn').click();
    guard.assertClean();
  });

  test('6. v0.1 Golden QR Scan + Non-Blocking Save Toast + A4 Print Sheets & @media print audit', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // Switch to Starter 1 so scanning Starter 0 Golden QR clearly changes the stage
    await page.getByTestId('starter-1').click();
    await waitFrames(page, 3);
    const onStarter1 = await getDebugSnapshot(page);
    expect(onStarter1.qrText).not.toBe(V01_GOLDEN_STARTER_0);

    // Render frozen v0.1 Starter 0 Golden PB1: QR PNG in pure Node and upload via Scan tab
    const goldenPng = createQrPngBuffer(V01_GOLDEN_STARTER_0, 5, 4);
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await page.getByTestId('qr-tab-scan').click();
    await page.getByTestId('qr-file-input').setInputFiles({
      name: 'v01-golden-starter0.png',
      mimeType: 'image/png',
      buffer: goldenPng,
    });

    // Starter 0 loads immediately & modal auto-closes & non-blocking Save Toast appears!
    await expect
      .poll(async () => (await getDebugSnapshot(page)).qrText, { timeout: 6000, intervals: [100] })
      .toBe(V01_GOLDEN_STARTER_0);
    await expect(page.getByTestId('qr-modal')).toBeHidden({ timeout: 3000 });
    await expect(page.getByTestId('scan-save-toast')).toBeVisible();

    // 1-tap Save to Card Box from toast
    await page.getByTestId('scan-save-btn').click();
    await expect(page.getByTestId('scan-save-toast')).toBeHidden();
    await expect(page.getByTestId('card-box-badge')).toHaveCount(0);
    expect((await getDebugSnapshot(page)).cardBoxCount).toBe(1);

    // Save 3 more cards (Starter 1, Starter 2, and a Surprise Remix) for a 4-card A4 deck
    await page.getByTestId('starter-1').click();
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('card-box-save-btn').click();
    await page.getByTestId('card-box-close-btn').click();

    await page.getByTestId('starter-2').click();
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('card-box-save-btn').click();
    await page.getByTestId('card-box-close-btn').click();

    await page.getByTestId('remix-btn').click();
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('card-box-save-btn').click();
    await expect(page.getByTestId('cardbox-tab-saved')).toContainText('4/');
    expect((await getDebugSnapshot(page)).cardBoxCount).toBe(4);

    // Select All 4 cards -> Print A4 -> QrModal opens in 4x A4 Fold mode
    await page.getByTestId('cardbox-select-all-btn').click();
    await page.getByTestId('card-box-print-selected-btn').click();

    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('qr-print-modes')).toBeVisible();
    await expect(page.getByTestId('print-mode-a4-fold')).toHaveAttribute('aria-pressed', 'true');
    const a4Preview = page.getByTestId('qr-a4-preview');
    await expect(a4Preview).toBeVisible();
    await expect(a4Preview).toHaveAttribute('data-print-mode', 'a4-fold');
    await waitFrames(page, 4);

    // Capture 4x A4 Fold sheet preview screenshot
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-a4-print.png'),
      fullPage: false,
    });

    try {
      // Verify @media print CSS & pure B/W QR SVGs for 4x A4 Fold mode
      await page.emulateMedia({ media: 'print' });
      const foldAudit = await page.evaluate(() => {
        const displayOf = (sel: string): string => {
          const el = document.querySelector<HTMLElement>(sel);
          return el ? window.getComputedStyle(el).display : 'missing';
        };
        const sheet = document.querySelector<HTMLElement>('#paperboing-print-sheet');
        const pairs = Array.from(document.querySelectorAll('.print-fold-pair'));
        const qrSvgs = Array.from(document.querySelectorAll('.print-qr-plate svg')).map((svg) => ({
          viewBox: svg.getAttribute('viewBox') ?? '',
          shapeRendering: svg.getAttribute('shape-rendering') ?? '',
          html: svg.outerHTML,
        }));
        return {
          appDisplay: displayOf('#app'),
          modalDisplay: displayOf('.qr-modal-backdrop'),
          touchDisplay: displayOf('.touch-overlay'),
          toastDisplay: displayOf('.scan-save-toast'),
          sheetDisplay: sheet ? window.getComputedStyle(sheet).display : 'missing',
          pairCount: pairs.length,
          frontCount: document.querySelectorAll('.print-fold-pair .print-card-front').length,
          backCount: document.querySelectorAll('.print-fold-pair .print-card-back').length,
          qrSvgs,
        };
      });

      expect(foldAudit.appDisplay).toBe('none');
      expect(foldAudit.modalDisplay).toBe('none');
      expect(foldAudit.touchDisplay).toBe('none');
      expect(foldAudit.toastDisplay).toBe('none');
      expect(foldAudit.sheetDisplay).toBe('block');
      expect(foldAudit.pairCount).toBe(4);
      expect(foldAudit.frontCount).toBe(4);
      expect(foldAudit.backCount).toBe(4);
      expect(foldAudit.qrSvgs.length).toBe(4);
      for (const qr of foldAudit.qrSvgs) {
        expect(qr.shapeRendering).toBe('crispEdges');
        expect(qr.html).toContain('fill="#FFFFFF"');
        expect(qr.html).toContain('fill="#000000"');
        // viewBox="0 0 N N" where N = (17 + 4*ver) + 2*quietZone(>=4) => N >= 29 and (N - 17 - 8) % 4 === 0
        const vbParts = qr.viewBox.split(/\s+/).map(Number);
        expect(vbParts.length).toBe(4);
        const totalMods = vbParts[2] ?? 0;
        expect(totalMods).toBeGreaterThanOrEqual(29);
        expect((totalMods - 8 - 17) % 4, 'QR viewBox must include >=4 quiet zone').toBe(0);
      }

      // Restore screen media & switch to 9x A4 Deck mode + toggle Fronts / Backs preview
      await page.emulateMedia({ media: 'screen' });
      await page.getByTestId('print-mode-a4-9up').click();
      await expect(page.getByTestId('print-mode-a4-9up')).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByTestId('qr-a4-preview')).toHaveAttribute('data-print-mode', 'a4-9up');
      await expect(page.getByTestId('qr-a4-preview')).toHaveAttribute('data-page-side', 'fronts');

      const pageToggle = page.getByTestId('qr-a4-page-toggle');
      await expect(pageToggle).toBeVisible();
      await pageToggle.click();
      await expect(page.getByTestId('qr-a4-preview')).toHaveAttribute('data-page-side', 'backs');

      // Verify preview Backs row mirroring [c2, c1, c0, c5, c4, c3, c8, c7, c6]
      const previewBackOrder = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLElement>('.qr-mini-9up-grid > .qr-mini-9up-cell'),
        ).map((el) => el.dataset.duplexSource),
      );
      expect(previewBackOrder).toEqual(['2', '1', '0', '5', '4', '3', '8', '7', '6']);

      // Verify @media print CSS for 9x A4 Deck (3x3 Fronts + row-mirrored 3x3 Backs)
      await page.emulateMedia({ media: 'print' });
      const nineUpAudit = await page.evaluate(() => {
        const sheet = document.querySelector<HTMLElement>('#paperboing-print-sheet');
        const frontCells = Array.from(
          document.querySelectorAll<HTMLElement>('.print-a4-9up-fronts .print-9up-grid > *'),
        );
        const backCells = Array.from(
          document.querySelectorAll<HTMLElement>('.print-a4-9up-backs .print-9up-grid > *'),
        );
        const qrSvgs = Array.from(
          document.querySelectorAll('.print-a4-9up-backs .print-qr-plate svg'),
        ).map((svg) => ({
          viewBox: svg.getAttribute('viewBox') ?? '',
          html: svg.outerHTML,
        }));
        return {
          sheetDisplay: sheet ? window.getComputedStyle(sheet).display : 'missing',
          frontTotal: frontCells.length,
          frontFilled: frontCells.filter((el) => el.classList.contains('print-9up-cell')).length,
          backTotal: backCells.length,
          backOrder: backCells.map((el) => el.dataset.duplexSource),
          backFilledSources: backCells
            .filter((el) => el.classList.contains('print-9up-cell'))
            .map((el) => el.dataset.duplexSource),
          qrSvgs,
        };
      });

      expect(nineUpAudit.sheetDisplay).toBe('block');
      expect(nineUpAudit.frontTotal).toBe(9);
      expect(nineUpAudit.frontFilled).toBe(4);
      expect(nineUpAudit.backTotal).toBe(9);
      expect(nineUpAudit.backOrder).toEqual(['2', '1', '0', '5', '4', '3', '8', '7', '6']);
      // Cards 0,1,2 occupy row 0 -> mirrored to [2,1,0]; card 3 is row 1 col 0 -> mirrored to row 1 col 2!
      expect(nineUpAudit.backFilledSources).toEqual(['2', '1', '0', '3']);
      expect(nineUpAudit.qrSvgs.length).toBe(4);
      for (const qr of nineUpAudit.qrSvgs) {
        expect(qr.html).toContain('fill="#FFFFFF"');
        expect(qr.html).toContain('fill="#000000"');
        expect(qr.html).toContain('shape-rendering="crispEdges"');
      }
    } finally {
      await page.emulateMedia({ media: 'screen' });
    }

    await page.getByTestId('qr-close-btn').click();
    guard.assertClean();
  });

  test('7. iPad Touch Play (1180x820 1P & 1024x768 DE 2P Split-Screen) + Multi-Touch + Touch Edit', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1180, height: 820 },
      hasTouch: true,
      isMobile: true,
    });
    await isolateHostGamepads(context);
    const page = await context.newPage();
    const guard = attachCleanSessionGuard(page);

    try {
      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 6);

      // 1. iPad Air 1180x820 EN Layout + Auto-Enabled 1P Touch Overlay
      await assertLayoutGate(page, 'iPad-1180x820-EN');
      await expect(page.getByTestId('touch-overlay')).toBeVisible();
      await expect(page.getByTestId('touch-toggle-btn')).toHaveAttribute('aria-pressed', 'true');

      const p1TouchIds = ['touch-p1-left', 'touch-p1-right', 'touch-p1-jump'] as const;
      const p1Boxes: Array<{ id: string; box: Box }> = [];
      for (const id of p1TouchIds) {
        const box = await mustBoundingBox(page.getByTestId(id), `iPad-1P:${id}`);
        expect(box.width, `${id} width >= 48px`).toBeGreaterThanOrEqual(48);
        expect(box.height, `${id} height >= 48px`).toBeGreaterThanOrEqual(48);
        assertBoxInViewport(box, 1180, 820, `iPad-1P:${id}`);
        p1Boxes.push({ id, box });
      }
      for (let i = 0; i < p1Boxes.length; i++) {
        for (let j = i + 1; j < p1Boxes.length; j++) {
          expect(
            boxesOverlap(p1Boxes[i]!.box, p1Boxes[j]!.box),
            `1P touch ${p1Boxes[i]!.id} must not overlap ${p1Boxes[j]!.id}`,
          ).toBe(false);
        }
      }

      // Capture iPad Air 1180x820 Play with 1P translucent touch controls
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'ipad-1180x820-touch-1p.png'),
        fullPage: false,
      });
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, 'e2e-ipad-1p.png'),
        fullPage: false,
      });

      // 2. Simultaneous Hold-Direction + Tap-Jump via Multi-Touch Pointer Events
      // Hold Right briefly then tap Jump while Right is still held on Starter 0
      const start1P = await getDebugSnapshot(page);
      const startX = start1P.players[0]!.x;
      const startY = start1P.players[0]!.y;

      const rightBtn = page.getByTestId('touch-p1-right');
      const jumpBtn = page.getByTestId('touch-p1-jump');

      // Finger 1 holds Right; Finger 2 taps Jump while Finger 1 stays down
      await dispatchTouchPointer(rightBtn, 'pointerdown', 11);
      await page.waitForTimeout(90);
      await dispatchTouchPointer(jumpBtn, 'pointerdown', 12);
      await page.waitForTimeout(130);

      const midAir = await getDebugSnapshot(page);
      const p1Mid = midAir.players[0]!;
      expect(p1Mid.x, 'P1 must move right during touch-p1-right hold').toBeGreaterThan(startX + 0.15);
      expect(
        p1Mid.y < startY - 0.1 || p1Mid.vy < -0.5 || !p1Mid.grounded,
        'P1 must jump simultaneously while holding right',
      ).toBe(true);

      // Release both pointers -> immediately zero .is-pressed classes, and velocity settles to 0 on landing
      await dispatchTouchPointer(jumpBtn, 'pointerup', 12);
      await dispatchTouchPointer(rightBtn, 'pointerup', 11);
      const pressedCount = await page.locator('.touch-btn.is-pressed').count();
      expect(pressedCount, 'Zero touch buttons should remain pressed after release').toBe(0);

      await expect
        .poll(
          async () => {
            const snap = await getDebugSnapshot(page);
            const p = snap.players[0]!;
            return p.grounded && Math.abs(p.vx) < 0.05;
          },
          { timeout: 3000, intervals: [80] },
        )
        .toBe(true);

      // 3. Edit Mode on iPad: roomy Stamp Bar (>= 44-48px), smooth touch swipe painting, Spring-Arc preview
      await page.getByTestId('stamp-btn').click();
      await expect(page.getByTestId('stamp-bar')).toBeVisible();
      await expect(page.getByTestId('touch-overlay')).toBeHidden();

      const tileStampBox = await mustBoundingBox(page.getByTestId('stamp-tile-1'), 'iPad:stamp-tile-1');
      const springStampBox = await mustBoundingBox(
        page.getByTestId('stamp-actor-2'),
        'iPad:stamp-actor-2',
      );
      expect(tileStampBox.width, 'iPad stamp button width >= 44px').toBeGreaterThanOrEqual(44);
      expect(tileStampBox.height, 'iPad stamp button height >= 46px').toBeGreaterThanOrEqual(46);
      expect(springStampBox.width, 'iPad actor stamp width >= 44px').toBeGreaterThanOrEqual(44);
      expect(springStampBox.height, 'iPad actor stamp height >= 46px').toBeGreaterThanOrEqual(46);

      // Smooth touch swipe painting across 4 sky cells via Pointer Events (pointerType: 'touch')
      const beforeSwipe = await getDebugSnapshot(page);
      const canvasEl = page.getByTestId('stage-canvas');
      const canvasBox = await mustBoundingBox(canvasEl, 'iPad:stage-canvas');

      await canvasEl.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const mk = (type: string, fx: number, fy: number) =>
          new PointerEvent(type, {
            pointerId: 31,
            pointerType: 'touch',
            isPrimary: true,
            button: 0,
            buttons: type === 'pointerup' ? 0 : 1,
            clientX: r.left + r.width * fx,
            clientY: r.top + r.height * fy,
            bubbles: true,
            cancelable: true,
          });
        el.dispatchEvent(mk('pointerdown', 0.25, 0.2));
        el.dispatchEvent(mk('pointermove', 0.45, 0.2));
        el.dispatchEvent(mk('pointerup', 0.45, 0.2));
      });
      await waitFrames(page, 3);

      const afterSwipe = await getDebugSnapshot(page);
      let changedTiles = 0;
      for (let i = 0; i < beforeSwipe.tiles.length; i++) {
        if (beforeSwipe.tiles[i] !== afterSwipe.tiles[i]) changedTiles++;
      }
      expect(changedTiles, 'Touch swipe painting should paint multiple continuous cells').toBeGreaterThanOrEqual(
        3,
      );

      // Undo restores swipe cleanly
      await page.getByTestId('undo-btn').click();
      await waitFrames(page, 2);
      expect((await getDebugSnapshot(page)).tiles).toEqual(beforeSwipe.tiles);

      // Select Spring tool and verify live dotted Spring-Arc preview on iPad
      const hashBeforeArc = await captureCanvasHash(page);
      await page.getByTestId('stamp-actor-2').click();
      await canvasEl.evaluate((el) => {
        const r = el.getBoundingClientRect();
        el.dispatchEvent(
          new PointerEvent('pointermove', {
            pointerId: 32,
            pointerType: 'touch',
            clientX: r.left + r.width * 0.5,
            clientY: r.top + r.height * 0.68,
            bubbles: true,
          }),
        );
      });
      await waitFrames(page, 4);
      const hashAfterArc = await captureCanvasHash(page);
      expect(hashAfterArc, 'Spring-Arc preview must render on iPad Edit mode').not.toBe(
        hashBeforeArc,
      );

      // Return to Play mode -> touch overlay returns
      await page.getByTestId('play-btn').click();
      await expect(page.getByTestId('touch-overlay')).toBeVisible();

      // 4. iPad 1024x768 DE 2P Split-Screen Touch Layout
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.getByTestId('starter-0').click();
      await page.getByTestId('lang-btn').click(); // switch to DE
      await page.getByTestId('coop-btn').click(); // enable 2P
      await waitFrames(page, 6);

      await assertLayoutGate(page, 'iPad-1024x768-DE');
      await expect(page.getByTestId('touch-overlay')).toBeVisible();
      await expect(page.getByTestId('touch-overlay')).toHaveClass(/is-two-player/);
      // Desktop keyboard coop HUD pills must stay hidden when Touch Overlay is active
      await expect(page.locator('.coop-hud')).toBeHidden();

      const all2PTouchIds = [
        'touch-p1-left',
        'touch-p1-right',
        'touch-p1-jump',
        'touch-p2-left',
        'touch-p2-right',
        'touch-p2-jump',
      ] as const;
      const twoPBoxes: Array<{ id: string; box: Box }> = [];
      for (const id of all2PTouchIds) {
        const box = await mustBoundingBox(page.getByTestId(id), `iPad-2P:${id}`);
        expect(box.width, `${id} width >= 48px`).toBeGreaterThanOrEqual(48);
        expect(box.height, `${id} height >= 48px`).toBeGreaterThanOrEqual(48);
        assertBoxInViewport(box, 1024, 768, `iPad-2P:${id}`);
        twoPBoxes.push({ id, box });
      }
      for (let i = 0; i < twoPBoxes.length; i++) {
        for (let j = i + 1; j < twoPBoxes.length; j++) {
          expect(
            boxesOverlap(twoPBoxes[i]!.box, twoPBoxes[j]!.box),
            `2P touch ${twoPBoxes[i]!.id} must not overlap ${twoPBoxes[j]!.id}`,
          ).toBe(false);
        }
      }

      // Capture iPad 1024x768 DE 2P split-screen touch controls screenshot
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'ipad-1024x768-touch-2p.png'),
        fullPage: false,
      });
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, 'e2e-ipad-2p.png'),
        fullPage: false,
      });

      // Verify independent P1 & P2 movement via split-screen touch controls
      const start2P = await getDebugSnapshot(page);
      expect(start2P.twoPlayer).toBe(true);
      expect(start2P.players.length).toBe(2);
      const p1InitX = start2P.players[0]!.x;
      const p2InitX = start2P.players[1]!.x;

      // Move P1 right only
      await dispatchTouchPointer(page.getByTestId('touch-p1-right'), 'pointerdown', 21);
      await page.waitForTimeout(240);
      await dispatchTouchPointer(page.getByTestId('touch-p1-right'), 'pointerup', 21);
      await waitFrames(page, 3);

      const afterTouchP1 = await getDebugSnapshot(page);
      expect(afterTouchP1.players[0]!.x, 'P1 must move right on touch-p1-right').toBeGreaterThan(
        p1InitX + 0.25,
      );
      expect(
        Math.abs(afterTouchP1.players[1]!.x - p2InitX),
        'P2 must stay unaffected by P1 touch',
      ).toBeLessThan(0.25);

      // Move P2 right only
      await dispatchTouchPointer(page.getByTestId('touch-p2-right'), 'pointerdown', 22);
      await page.waitForTimeout(240);
      await dispatchTouchPointer(page.getByTestId('touch-p2-right'), 'pointerup', 22);
      await waitFrames(page, 3);

      const afterTouchP2 = await getDebugSnapshot(page);
      expect(afterTouchP2.players[1]!.x, 'P2 must move right on touch-p2-right').toBeGreaterThan(
        afterTouchP1.players[1]!.x + 0.25,
      );

      // Confirm zero stuck touch inputs and horizontal velocities settle to 0 on both P1 and P2
      expect(await page.locator('.touch-btn.is-pressed').count()).toBe(0);
      await expect
        .poll(
          async () => {
            const snap = await getDebugSnapshot(page);
            const p1 = snap.players[0]!;
            const p2 = snap.players[1]!;
            return Math.abs(p1.vx) < 0.05 && Math.abs(p2.vx) < 0.05;
          },
          { timeout: 3000, intervals: [80] },
        )
        .toBe(true);

      // Check clean canvas box reference wasn't zero
      expect(canvasBox.width).toBeGreaterThan(400);

      guard.assertClean();
    } finally {
      await context.close();
    }
  });

  test('8. Wave 3: First-Visit Rule Rack Bounce Hint + Hash Boot Auto-Import & Corrupt Hash Resilience', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    // 1. Fresh visit shows non-blocking rule-rack-hint
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 6);

    const hint = page.getByTestId('rule-rack-hint');
    await expect(hint).toBeVisible();
    const hintPointerEvents = await hint.evaluate((el) => window.getComputedStyle(el).pointerEvents);
    expect(hintPointerEvents, 'rule-rack-hint must be non-blocking (pointer-events: none)').toBe(
      'none',
    );

    // Capture clean Desktop Play screenshot showing first-visit rule-rack-hint
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'e2e-desktop-play.png'),
      fullPage: false,
    });

    // First tap on rule-rack dismisses hint permanently
    await page.getByTestId('rule-slot-action').click();
    await expect(hint).toBeHidden();
    const hintSeen = await page.evaluate(() => localStorage.getItem('paperboing_rule_hint_seen'));
    expect(hintSeen).toBe('1');

    // Reload stays dismissed
    await page.reload();
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);
    await expect(page.getByTestId('rule-rack-hint')).toBeHidden();

    // 2. Valid #PB1:... Hash Boot Auto-Import (Starter Pack #4 = Sky Hop)
    const skyHop = STARTER_PACK[3]!;
    const skyEnc = encodeStage(skyHop);
    expect(skyEnc.ok).toBe(true);
    if (!skyEnc.ok) return;

    const fragment = escapeBase45ForFragment(skyEnc.qrText);
    await page.goto(`/#${fragment}`);
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const importedSnap = await getDebugSnapshot(page);
    expect(importedSnap.qrText, 'Hash boot must load the encoded stage directly').toBe(
      skyEnc.qrText,
    );
    expect(importedSnap.titleId).toBe(skyHop.titleId);
    expect(importedSnap.status).toBe('playing');
    await expect(page.getByTestId('scan-save-toast')).toBeVisible();
    const hashAfterImport = await page.evaluate(() => window.location.hash);
    expect(hashAfterImport, 'Location hash must be cleared cleanly after import').toBe('');

    // 3. Corrupt Hash Resilience (#PB1:INVALID_CRC_TEST via hashchange keeps active stage untouched!)
    await page.evaluate(() => {
      window.location.hash = '#PB1:INVALID_CRC_TEST';
    });
    await expect(page.getByTestId('hash-error-toast')).toBeVisible();
    const afterCorrupt = await getDebugSnapshot(page);
    expect(afterCorrupt.qrText, 'Corrupt hash must NOT wipe active stage').toBe(skyEnc.qrText);
    const hashAfterCorrupt = await page.evaluate(() => window.location.hash);
    expect(hashAfterCorrupt).toBe('');

    guard.assertClean();
  });

  test('9. Wave 3: Dual-QR Toggle, Card Customizer, Save Card PNG, A4 Fold Print Legend & URL-Wrapped Retina Photo Decode', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const starter0 = await getDebugSnapshot(page);

    // Open QR Modal
    await page.getByTestId('qr-btn').click();
    const modal = page.getByTestId('qr-modal');
    await expect(modal).toBeVisible();
    await expect(page.getByTestId('qr-mode-offline')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qr-mode-url')).toHaveAttribute('aria-pressed', 'false');

    const offlineQrSvg = await page.getByTestId('qr-svg-container').innerHTML();

    // Toggle to Camera Link
    await page.getByTestId('qr-mode-url').click();
    await expect(page.getByTestId('qr-mode-url')).toHaveAttribute('aria-pressed', 'true');
    const urlQrSvg = await page.getByTestId('qr-svg-container').innerHTML();
    expect(urlQrSvg, 'Toggling Camera Link must re-encode the QR matrix').not.toBe(offlineQrSvg);

    const hintText = ((await page.getByTestId('qr-payload-hint').textContent()) ?? '').trim();
    expect(
      hintText.includes('Phone Camera Ready') || hintText.includes('Dense'),
      `Expected cameraLinkReady or inkjetHint, got "${hintText}"`,
    ).toBe(true);

    // Customize Card Icon (3 = Crown) and Card Title (next)
    await page.getByTestId('card-icon-3').click();
    await expect(page.getByTestId('card-icon-3')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('card-title-next').click();
    await waitFrames(page, 3);

    const customizedSnap = await getDebugSnapshot(page);
    expect(customizedSnap.iconId).toBe(3);
    expect(customizedSnap.titleId).toBe((starter0.titleId + 1) % 16);
    expect(customizedSnap.qrText).not.toBe(starter0.qrText);

    const afterCustomizeQrSvg = await page.getByTestId('qr-svg-container').innerHTML();
    expect(afterCustomizeQrSvg, 'Customizing card metadata must re-encode QR').not.toBe(urlQrSvg);

    // Verify modal fits cleanly inside 1280x720 with zero viewport clipping
    const modalBox = await mustBoundingBox(modal, 'qr-modal-dual-customizer');
    assertBoxInViewport(modalBox, 1280, 720, 'qr-modal-dual-customizer');

    // Capture Dual-QR + Card Customizer screenshot
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'e2e-qr-dual-customizer.png'),
      fullPage: false,
    });

    // Save Card PNG download verification (magic bytes 89 50 4E 47)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('qr-save-png-btn').click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^paperboing-card-\d+\.png$/);
    const pngPath = await download.path();
    expect(pngPath).not.toBeNull();
    const pngBytes = fs.readFileSync(pngPath!);
    expect(pngBytes.byteLength, 'Exported trading card PNG must be non-trivial').toBeGreaterThan(
      2000,
    );
    expect([pngBytes[0], pngBytes[1], pngBytes[2], pngBytes[3]]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // Switch to A4 Fold mode & capture screenshot
    await page.getByTestId('print-mode-a4-fold').click();
    await expect(page.getByTestId('qr-a4-preview')).toBeVisible();
    await waitFrames(page, 4);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'e2e-qr-a4-fold.png'),
      fullPage: false,
    });

    // Emulate @media print and verify .print-sheet-legend + hidden portrait-guard & rule-rack-hint
    try {
      await page.emulateMedia({ media: 'print' });
      const printAudit = await page.evaluate(() => {
        const legend = document.querySelector<HTMLElement>('.print-sheet-legend');
        const guardEl = document.querySelector<HTMLElement>('.portrait-guard');
        const hintEl = document.querySelector<HTMLElement>('.rule-rack-hint');
        const qrPlates = document.querySelectorAll('.print-qr-plate svg').length;
        const cards = document.querySelectorAll('.print-card').length;
        return {
          legendPresent: legend !== null,
          legendDisplay: legend ? window.getComputedStyle(legend).display : 'missing',
          legendSvgCount: legend ? legend.querySelectorAll('svg').length : 0,
          guardDisplay: guardEl ? window.getComputedStyle(guardEl).display : 'missing',
          hintDisplay: hintEl ? window.getComputedStyle(hintEl).display : 'missing',
          qrPlates,
          cards,
        };
      });
      expect(printAudit.legendPresent).toBe(true);
      expect(printAudit.legendDisplay).not.toBe('none');
      expect(printAudit.legendSvgCount).toBeGreaterThanOrEqual(2);
      expect(printAudit.guardDisplay).toBe('none');
      expect(printAudit.hintDisplay).toBe('none');
      expect(printAudit.qrPlates).toBeGreaterThanOrEqual(1);
      expect(printAudit.cards).toBeGreaterThanOrEqual(2);
    } finally {
      await page.emulateMedia({ media: 'screen' });
    }

    // Scan tab: upload a large/Retina PNG containing a URL-wrapped Camera Link QR (Starter 1 = Chili Dash)
    const chiliEnc = encodeStage(STARTER_PACK[1]!);
    expect(chiliEnc.ok).toBe(true);
    if (!chiliEnc.ok) return;
    const camUrl = encodeCameraUrl(chiliEnc.qrText, 'https://paperboing.example/play/');
    expect(camUrl.ok).toBe(true);
    if (!camUrl.ok) return;

    const retinaPhotoPng = createRetinaQrPhotoBuffer(camUrl.url, 1200, 900, 10);
    await page.getByTestId('qr-tab-scan').click();
    await page.getByTestId('qr-file-input').setInputFiles({
      name: 'retina-camera-link-card.png',
      mimeType: 'image/png',
      buffer: retinaPhotoPng,
    });

    await expect
      .poll(async () => (await getDebugSnapshot(page)).qrText, { timeout: 6000, intervals: [100] })
      .toBe(chiliEnc.qrText);
    await expect(page.getByTestId('qr-modal')).toBeHidden({ timeout: 3000 });

    guard.assertClean();
  });

  test('10. Wave 3/4B: 12-Level Starter Pack Shelf inside CardBoxModal, Multi-Select Print A4 & 2P Twin Leap Play', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // Open Card Box -> switch to Starter Pack tab
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await expect(
      page.locator('[data-testid="cardbox-tab-starters"] .cardbox-tab-pill'),
    ).toHaveText('16');
    await page.getByTestId('cardbox-tab-starters').click();
    await expect(page.getByTestId('starter-pack-grid')).toBeVisible();
    await waitFrames(page, 4);

    // Verify all 16 starter pack items (12 Classic + 4 Winter) render with zero horizontal overflow
    for (let i = 0; i < 16; i++) {
      await expect(page.getByTestId(`starter-pack-item-${i}`)).toBeAttached();
    }
    const shelfOverflow = await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>('.cardbox-body');
      return body ? body.scrollWidth - body.clientWidth : 999;
    });
    expect(shelfOverflow, 'Starter Pack shelf must have zero horizontal overflow').toBeLessThanOrEqual(
      2,
    );

    // Capture 12-level Starter Pack shelf screenshots
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, 'e2e-cardbox-shelf.png'),
      fullPage: false,
    });
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-cardbox-12starters-1280x720.png'),
      fullPage: false,
    });

    // Select 4 starters and click Print A4 -> opens QrModal in A4 Fold preview
    for (let i = 0; i < 4; i++) {
      await page.getByTestId(`starter-pack-select-${i}`).click();
    }
    await page.getByTestId('card-box-print-selected-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('print-mode-a4-fold')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qr-a4-preview')).toBeVisible();
    await page.getByTestId('qr-close-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeHidden();

    // Play Starter Pack #6 (Twin Leap, 2P)
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('cardbox-tab-starters').click();
    await page.getByTestId('starter-pack-play-6').click();
    await expect(page.getByTestId('card-box-modal')).toBeHidden();
    await waitFrames(page, 4);

    const twinSnap = await getDebugSnapshot(page);
    expect(twinSnap.twoPlayer, 'Twin Leap (#6) must load as 2P co-op').toBe(true);
    expect(twinSnap.players.length).toBe(2);
    expect(twinSnap.titleId).toBe(STARTER_PACK[6]!.titleId);
    expect(twinSnap.status).toBe('playing');

    guard.assertClean();
  });

  test('11. Wave 3: iPad Zero-Zoom CSS, Gapless D-Pad & Animated Frog Portrait Guard', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1180, height: 820 },
      hasTouch: true,
      isMobile: true,
    });
    await isolateHostGamepads(context);
    const page = await context.newPage();
    const guard = attachCleanSessionGuard(page);

    try {
      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 5);

      // Verify computed touch-action hierarchy
      const touchActions = await page.evaluate(() => {
        const ta = (sel: string): string => {
          const el = document.querySelector<HTMLElement>(sel);
          return el ? window.getComputedStyle(el).touchAction : 'missing';
        };
        const leftBtn = document.querySelector<HTMLElement>('[data-testid="touch-p1-left"]');
        const beforeContent = leftBtn ? window.getComputedStyle(leftBtn, '::before').content : '';
        return {
          body: ta('body'),
          playBtn: ta('[data-testid="play-btn"]'),
          stageWrap: ta('.stage-wrap'),
          touchOverlay: ta('.touch-overlay'),
          touchDpad: ta('.touch-dpad'),
          beforeContent,
        };
      });

      expect(touchActions.body).toBe('manipulation');
      expect(touchActions.playBtn).toBe('manipulation');
      expect(touchActions.stageWrap).toBe('none');
      expect(touchActions.touchOverlay).toBe('none');
      expect(touchActions.touchDpad).toBe('none');
      expect(touchActions.beforeContent, 'Gapless D-pad ::before hit-extension active').toBe('""');

      // Gapless D-pad preserves boxesOverlap === false
      const leftBox = await mustBoundingBox(page.getByTestId('touch-p1-left'), 'dpad-left');
      const rightBox = await mustBoundingBox(page.getByTestId('touch-p1-right'), 'dpad-right');
      expect(boxesOverlap(leftBox, rightBox)).toBe(false);

      // Landscape hides portrait-guard
      await expect(page.getByTestId('portrait-guard')).toBeHidden();

      // Emulate iPad Portrait (768x1024) -> portrait-guard appears immediately
      await page.setViewportSize({ width: 768, height: 1024 });
      await waitFrames(page, 4);
      await expect(page.getByTestId('portrait-guard')).toBeVisible();

      // Capture iPad Portrait Guard screenshot
      await page.screenshot({
        path: path.join(ARTIFACTS_DIR, 'e2e-ipad-portrait.png'),
        fullPage: false,
      });

      // Rotate back to Landscape (1024x768) -> portrait-guard auto-dismisses immediately
      await page.setViewportSize({ width: 1024, height: 768 });
      await waitFrames(page, 4);
      await expect(page.getByTestId('portrait-guard')).toBeHidden();

      guard.assertClean();
    } finally {
      await context.close();
    }
  });

  test('12. Wave 4A: Zero-Occlusion .play-dock (1180x820, 1024x768, 1280x720), P2 Mirror & Expand/Return Rules', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1180, height: 820 },
      hasTouch: true,
      isMobile: true,
    });
    await isolateHostGamepads(context);
    const page = await context.newPage();
    const guard = attachCleanSessionGuard(page);

    try {
      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 6);

      // 1P .play-dock zero occlusion at 1180x820
      await expect(page.getByTestId('play-dock')).toBeVisible();
      await expect(page.getByTestId('dock-rule-strip')).toBeVisible();
      await assertLayoutGate(page, 'W4A-Dock-1180x820-1P');

      // Switch to 2P Co-Op (Starter 2 = Portal Buddies) and verify 0px occlusion + center strip clearance
      await page.getByTestId('starter-2').click();
      await waitFrames(page, 6);
      await assertLayoutGate(page, 'W4A-Dock-1180x820-2P');

      // Verify dock-rule-strip does not overlap P1 or P2 touch clusters
      const stripBox = await mustBoundingBox(page.getByTestId('dock-rule-strip'), 'dock-rule-strip');
      for (const tid of ['touch-p1-right', 'touch-p1-jump', 'touch-p2-left', 'touch-p2-jump'] as const) {
        const tBox = await mustBoundingBox(page.getByTestId(tid), tid);
        expect(boxesOverlap(stripBox, tBox), `dock-rule-strip must not overlap ${tid}`).toBe(false);
      }

      // Capture iPad 1180x820 2P zero-occlusion .play-dock screenshot
      await page.screenshot({
        path: path.join(W4A_SCREENSHOT_DIR, 'w4a-play-dock-1180x820-2p.png'),
        fullPage: false,
      });

      // Verify P2 Mirror toggle flips [◀][▶][▲] -> [▲][◀][▶] visually
      const p2LeftBefore = await mustBoundingBox(page.getByTestId('touch-p2-left'), 'p2-left-before');
      const p2JumpBefore = await mustBoundingBox(page.getByTestId('touch-p2-jump'), 'p2-jump-before');
      expect(p2JumpBefore.x, 'Default P2 Jump is to the right of P2 D-pad').toBeGreaterThan(
        p2LeftBefore.x,
      );

      await page.getByTestId('touch-toggle-btn').click();
      await expect(page.getByTestId('input-popover')).toBeVisible();
      await page.getByTestId('p2-mirror-toggle').click();
      await expect(page.getByTestId('touch-overlay')).toHaveClass(/is-p2-mirrored/);
      const p2LeftMirrored = await mustBoundingBox(page.getByTestId('touch-p2-left'), 'p2-left-mirrored');
      const p2JumpMirrored = await mustBoundingBox(page.getByTestId('touch-p2-jump'), 'p2-jump-mirrored');
      expect(p2JumpMirrored.x, 'Mirrored P2 Jump is to the left of P2 D-pad').toBeLessThan(
        p2LeftMirrored.x,
      );
      await page.getByTestId('p2-mirror-toggle').click();
      await page.getByTestId('touch-toggle-btn').click();

      // Expand Rules from dock -> RuleRack visible + rack-collapse-dock-btn -> Return to Pad
      await page.getByTestId('dock-expand-rules-btn').click();
      await expect(page.getByTestId('rule-rack')).toBeVisible();
      await expect(page.getByTestId('play-dock')).toBeHidden();
      await expect(page.getByTestId('rack-collapse-dock-btn')).toBeVisible();
      await page.getByTestId('rack-collapse-dock-btn').click();
      await expect(page.getByTestId('play-dock')).toBeVisible();
      await expect(page.getByTestId('rule-rack')).toBeHidden();

      // 1024x768 2P zero occlusion + screenshot
      await page.setViewportSize({ width: 1024, height: 768 });
      await waitFrames(page, 6);
      await assertLayoutGate(page, 'W4A-Dock-1024x768-2P');
      await page.screenshot({
        path: path.join(W4A_SCREENSHOT_DIR, 'w4a-play-dock-1024x768-2p.png'),
        fullPage: false,
      });

      // 1280x720 2P zero occlusion
      await page.setViewportSize({ width: 1280, height: 720 });
      await waitFrames(page, 6);
      await assertLayoutGate(page, 'W4A-Dock-1280x720-2P');

      guard.assertClean();
    } finally {
      await context.close();
    }
  });

  test('13. Wave 4A: Simulated Bluetooth Gamepad Press-to-Wake, Auto-Hybrid Hiding, input-popover & Couch UI Nav', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const guard = attachCleanSessionGuard(page);

    await page.addInitScript(() => {
      const state = {
        pads: [
          {
            id: 'Xbox Wireless Controller (STANDARD GAMEPAD)',
            index: 0,
            connected: true,
            mapping: 'standard',
            axes: [0, 0, 0, 0],
            buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
          },
        ] as Array<{
          id: string;
          index: number;
          connected: boolean;
          mapping: string;
          axes: number[];
          buttons: Array<{ pressed: boolean; value: number }>;
        } | null>,
      };
      (window as unknown as { __MOCK_GP__: typeof state }).__MOCK_GP__ = state;
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        value: () => state.pads,
      });
    });

    const setPad = async (opts: { axes?: number[]; pressed?: number[] }) => {
      await page.evaluate((o) => {
        const st = (window as unknown as {
          __MOCK_GP__: {
            pads: Array<{
              axes: number[];
              buttons: Array<{ pressed: boolean; value: number }>;
            } | null>;
          };
        }).__MOCK_GP__;
        const p = st.pads[0]!;
        p.axes = o.axes ?? [0, 0, 0, 0];
        for (let i = 0; i < p.buttons.length; i++) {
          const down = Boolean(o.pressed?.includes(i));
          p.buttons[i] = { pressed: down, value: down ? 1 : 0 };
        }
      }, opts);
    };

    try {
      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 6);

      // Idle pad is ignored (not awake yet); touch dock remains visible
      await expect(page.getByTestId('pad-connected-dot')).toBeHidden();
      await expect(page.getByTestId('play-dock')).toBeVisible();

      // Press A (btn[0]) to wake P1 pad -> pad-connected-dot appears & 1P dock auto-hides!
      await setPad({ pressed: [0] });
      await waitFrames(page, 4);
      await setPad({});
      await waitFrames(page, 4);
      await expect(page.getByTestId('pad-connected-dot')).toBeVisible();
      await expect(page.getByTestId('play-dock')).toBeHidden();

      // Press Y (btn[3]) -> Couch toggleCoop enables 2P -> P1 cluster auto-hidden, P2 cluster visible!
      await setPad({ pressed: [3] });
      await waitFrames(page, 4);
      await setPad({});
      await waitFrames(page, 4);
      expect((await getDebugSnapshot(page)).twoPlayer).toBe(true);
      await expect(page.getByTestId('play-dock')).toBeVisible();
      await expect(page.locator('.touch-cluster-p1')).toHaveClass(/is-pad-hidden/);
      await expect(page.locator('.touch-cluster-p2')).not.toHaveClass(/is-pad-hidden/);

      // Open input-popover -> verify live P1 gamepad & P2 touch status pills + capture screenshot
      await page.getByTestId('touch-toggle-btn').click();
      await expect(page.getByTestId('input-popover')).toBeVisible();
      await expect(page.getByTestId('input-status-p1')).toHaveAttribute('data-source', 'gamepad');
      await expect(page.getByTestId('input-status-p2')).toHaveAttribute('data-source', 'touch');
      await page.screenshot({
        path: path.join(W4A_SCREENSHOT_DIR, 'w4a-input-popover-1280x720.png'),
        fullPage: false,
      });
      await page.getByTestId('touch-toggle-btn').click();
      await expect(page.getByTestId('input-popover')).toBeHidden();

      // Couch R (btn[5]) cycles to next card (Starter 1); L (btn[4]) cycles back to Starter 0
      await setPad({ pressed: [5] });
      await waitFrames(page, 4);
      await setPad({});
      await waitFrames(page, 4);
      const nextSnap = await getDebugSnapshot(page);
      expect(nextSnap.titleId).toBe(1);

      await setPad({ pressed: [4] });
      await waitFrames(page, 4);
      await setPad({});
      await waitFrames(page, 4);
      expect((await getDebugSnapshot(page)).titleId).toBe(0);
      expect((await getDebugSnapshot(page)).qrText).toBe(V01_GOLDEN_STARTER_0);

      // Couch Start/+ (btn[9]) restarts stage cleanly
      await setPad({ axes: [0.9, 0, 0, 0] });
      await page.waitForTimeout(220);
      await setPad({});
      const movedX = (await getDebugSnapshot(page)).players[0]!.x;
      expect(movedX).toBeGreaterThan(1.4);
      await setPad({ pressed: [9] });
      await waitFrames(page, 4);
      await setPad({});
      await waitFrames(page, 3);
      expect((await getDebugSnapshot(page)).players[0]!.x).toBeLessThan(1.5);

      // Win Starter 0 with gamepad right stick -> press A (btn[0]) for Couch Play Again!
      await setPad({ axes: [1, 0, 0, 0] });
      try {
        await expect
          .poll(async () => (await getDebugSnapshot(page)).status, {
            timeout: 6500,
            intervals: [100],
          })
          .toBe('won');
      } finally {
        await setPad({});
      }
      await expect(page.getByTestId('win-overlay')).toBeVisible();
      await waitFrames(page, 4);

      await setPad({ pressed: [0] });
      await waitFrames(page, 4);
      await setPad({});
      await waitFrames(page, 4);
      expect((await getDebugSnapshot(page)).status).toBe('playing');
      await expect(page.getByTestId('win-overlay')).toBeHidden();

      guard.assertClean();
    } finally {
      await context.close();
    }
  });

  test('14. Wave 4A/4B + v2.1: Smart Stamps (17 x 48px, 20 total, edge-fade scroll cue at 1024x768), GRASS/DIRT, MOVER, PORTAL, Star-Lock Crown & Safe Edit-Reset', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // Verify 0 net new top-bar buttons (<= 13)
    const topBarBtns = page.locator('[data-testid="top-bar"] button');
    expect(await topBarBtns.count(), 'Top bar must have <= 13 buttons').toBeLessThanOrEqual(13);

    // Enter Edit mode
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeVisible();
    await waitFrames(page, 3);

    // Verify exact 17 palette stamps (including TILE.ICE) + 4 utils (Theme, Eraser, Undo, Redo) + 1 overflow chevron = 22 buttons, every visible button >= 48x48px & 0 overlap at 1024x768
    const paletteBtns = page.locator('.stamp-palette button');
    expect(await paletteBtns.count(), 'Exact 17 palette stamps').toBe(17);
    const utilBtns = page.locator('.stamp-utils button');
    expect(await utilBtns.count(), 'Exact 4 stamp utility buttons').toBe(4);
    const allStampBarBtns = page.locator('[data-testid="stamp-bar"] button');
    expect(await allStampBarBtns.count(), '17 stamps + 1 overflow + 4 utils = 22 buttons').toBe(22);

    const paletteBoxes: Box[] = [];
    for (let i = 0; i < 17; i++) {
      const box = await mustBoundingBox(paletteBtns.nth(i), `stamp-palette-btn-${i}`);
      expect(box.width, `stamp-palette-btn-${i} width >= 48px`).toBeGreaterThanOrEqual(47.9);
      expect(box.height, `stamp-palette-btn-${i} height >= 48px`).toBeGreaterThanOrEqual(47.9);
      paletteBoxes.push(box);
    }
    for (let i = 0; i < paletteBoxes.length; i++) {
      for (let j = i + 1; j < paletteBoxes.length; j++) {
        expect(
          boxesOverlap(paletteBoxes[i]!, paletteBoxes[j]!),
          `palette buttons ${i} and ${j} must not overlap at 1024x768`,
        ).toBe(false);
      }
    }
    const utilBoxes: Box[] = [];
    for (let i = 0; i < 4; i++) {
      const box = await mustBoundingBox(utilBtns.nth(i), `stamp-util-btn-${i}`);
      expect(box.width, `stamp-util-btn-${i} width >= 48px`).toBeGreaterThanOrEqual(47.9);
      expect(box.height, `stamp-util-btn-${i} height >= 48px`).toBeGreaterThanOrEqual(47.9);
      utilBoxes.push(box);
    }
    for (let i = 0; i < utilBoxes.length; i++) {
      for (let j = i + 1; j < utilBoxes.length; j++) {
        expect(
          boxesOverlap(utilBoxes[i]!, utilBoxes[j]!),
          `util buttons ${i} and ${j} must not overlap at 1024x768`,
        ).toBe(false);
      }
    }
    const paletteWrapBox = await mustBoundingBox(page.locator('.stamp-palette'), 'stamp-palette');
    const utilsWrapBox = await mustBoundingBox(page.locator('.stamp-utils'), 'stamp-utils');
    expect(
      boxesOverlap(paletteWrapBox, utilsWrapBox),
      'stamp-palette container and stamp-utils container must not overlap at 1024x768',
    ).toBe(false);

    // At 1024x768, page has 0 horizontal overflow and .stamp-palette shows edge-fade cue if scrollable
    const pageOverflow1024 = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(pageOverflow1024, '0px document horizontal overflow at 1024x768').toBeLessThanOrEqual(0);
    const paletteState = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('.stamp-palette');
      return {
        overflow: el ? el.scrollWidth - el.clientWidth : 999,
        hasFadeRight: el ? el.classList.contains('has-fade-right') : false,
      };
    });
    if (paletteState.overflow > 2) {
      expect(paletteState.hasFadeRight, 'Scrollable 1024px palette must show right edge-fade cue').toBe(true);
    }

    const canvasBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'edit-canvas');
    const tileSize = Math.min(canvasBox.width / 16, canvasBox.height / 10);
    const offsetX = Math.floor((canvasBox.width - tileSize * 16) / 2);
    const offsetY = Math.floor((canvasBox.height - tileSize * 10) / 2);
    const clickCell = async (gx: number, gy: number) => {
      await page.getByTestId('stage-canvas').click({
        position: {
          x: Math.round(offsetX + (gx + 0.5) * tileSize),
          y: Math.round(offsetY + (gy + 0.5) * tileSize),
        },
      });
      await waitFrames(page, 2);
    };

    // 1. GRASS/DIRT auto-pairing & single-row restoration
    await page.getByTestId('stamp-tile-1').click();
    await clickCell(3, 4);
    await clickCell(3, 3);
    const afterPair = await getDebugSnapshot(page);
    expect(afterPair.tiles[3 * 16 + 3], 'Top cell (3,3) is GRASS (1)').toBe(1);
    expect(afterPair.tiles[4 * 16 + 3], 'Under cell (3,4) auto-paired to DIRT (2)').toBe(2);

    await page.getByTestId('stamp-eraser').click();
    await clickCell(3, 3);
    const afterRestore = await getDebugSnapshot(page);
    expect(afterRestore.tiles[4 * 16 + 3], 'Erasing top cell restores (3,4) to GRASS (1)').toBe(1);

    // 2. MOVER H/V in-place tap-flip (TILE.MOVER_H = 4 <-> TILE.MOVER_V = 5)
    await page.getByTestId('stamp-tile-4').click();
    await clickCell(6, 3);
    expect((await getDebugSnapshot(page)).tiles[3 * 16 + 6], 'First tap stamps MOVER_H (4)').toBe(4);
    await clickCell(6, 3);
    expect((await getDebugSnapshot(page)).tiles[3 * 16 + 6], 'Second tap flips to MOVER_V (5)').toBe(5);

    // 3. PORTAL A/B alternation (ACTOR.PORTAL_A = 6, ACTOR.PORTAL_B = 7)
    await page.getByTestId('stamp-actor-6').click();
    await clickCell(8, 3);
    await clickCell(9, 3);
    const portals = await page.evaluate(() =>
      window.__PAPERBOING__!.getStage().actors.filter((a) => a.kind === 6 || a.kind === 7).map((a) => a.kind),
    );
    expect(portals).toContain(6);
    expect(portals).toContain(7);

    // 4. CROWN Star-Lock tap toggle (ACTOR.CROWN = 4 at Starter 0's (11, 4))
    await page.getByTestId('stamp-actor-4').click();
    await clickCell(11, 4);
    const crownParam = await page.evaluate(
      () => window.__PAPERBOING__!.getStage().actors.find((a) => a.kind === 4)?.param,
    );
    expect(crownParam, 'Tapping existing Crown toggles Star-Lock param=1').toBe(1);
    await waitFrames(page, 4);

    // Capture 1024x768 Smart Stamps + Star-Locked Crown tethers screenshot
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4a-smart-stamps-1024x768.png'),
      fullPage: false,
    });

    // 5. Stage-to-Rule Auto-Focus: tap Spring at (2, 7) -> RuleRack focuses SPRING rule (rule 0)
    await page.getByTestId('rule-chip-2').click();
    await waitFrames(page, 2);
    await page.getByTestId('stamp-actor-2').click();
    await clickCell(2, 7);
    await expect(page.getByTestId('rule-chip-0')).toHaveClass(/is-selected/);

    // 6. Safe Edit-Reset: clicking reset-btn in Edit mode keeps custom edits intact!
    const qrBeforeEditReset = (await getDebugSnapshot(page)).qrText;
    await page.getByTestId('reset-btn').click();
    await waitFrames(page, 3);
    expect((await getDebugSnapshot(page)).qrText, 'Safe Edit-Reset must preserve custom stage').toBe(
      qrBeforeEditReset,
    );

    // 7. Star-Locked Crown gameplay: enter Play mode, confirm param=1 persists and stage is playable
    await page.getByTestId('play-btn').click();
    await waitFrames(page, 4);
    const crownInPlay = await page.evaluate(
      () => window.__PAPERBOING__!.getStage().actors.find((a) => a.kind === 4)?.param,
    );
    expect(crownInPlay).toBe(1);
    expect((await getDebugSnapshot(page)).status).toBe('playing');

    guard.assertClean();
  });

  test('15. Wave 4A / v3.0: Session-Only Play-Lock via Input Popover (1-Tap Lock, 2s-Hold Unlock)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // 1-tap Play-Lock ON inside Input/Controllers popover
    await page.getByTestId('touch-toggle-btn').click();
    await expect(page.getByTestId('input-popover')).toBeVisible();
    await page.getByTestId('input-play-lock-btn').click();
    await waitFrames(page, 3);
    await expect(page.getByTestId('stamp-btn')).toHaveClass(/is-play-locked/);
    await expect(page.getByTestId('rule-rack-hint')).toBeHidden();
    // Close popover
    await page.getByTestId('touch-toggle-btn').click();
    await expect(page.getByTestId('input-popover')).toBeHidden();

    // Capture Play-Lock engaged screenshot
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4a-play-lock-1280x720.png'),
      fullPage: false,
    });

    // Tapping stamp-btn while locked stays in Play mode (stamp-bar hidden)
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeHidden();

    // RuleRack edit buttons are disabled while locked and rule-picker stays hidden
    await expect(page.getByTestId('rule-slot-action')).toBeDisabled();
    await expect(page.getByTestId('rule-add-btn')).toBeDisabled();
    await page.getByTestId('rule-slot-action').click({ force: true });
    await expect(page.getByTestId('rule-picker')).toBeHidden();

    // CardBoxModal disables & visually hides Save & Import while locked
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await page.getByTestId('cardbox-tab-saved').click();
    await expect(page.getByTestId('card-box-save-btn')).toBeDisabled();
    await expect(page.getByTestId('card-box-save-btn')).toBeHidden();
    await expect(page.getByTestId('card-box-import-btn')).toBeHidden();
    await expect(page.getByTestId('card-box-import-input')).toBeDisabled();
    await page.getByTestId('card-box-close-btn').click();

    // Hold 2.15s on input-play-lock-btn inside popover to unlock -> tap stamp-btn enters Build mode cleanly
    await page.getByTestId('touch-toggle-btn').click();
    const lockBtn = page.getByTestId('input-play-lock-btn');
    const lockBox = await mustBoundingBox(lockBtn, 'input-play-lock-btn');
    await page.mouse.move(lockBox.x + lockBox.width / 2, lockBox.y + lockBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(2150);
    await page.mouse.up();
    await waitFrames(page, 4);

    await expect(page.getByTestId('stamp-btn')).not.toHaveClass(/is-play-locked/);
    await page.getByTestId('touch-toggle-btn').click();
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeVisible();

    guard.assertClean();
  });

  test('16. Wave 4A: Crayon-Front B&W Print Toggle, PNG Export, 64-Combo Titles, Print Tips & .paperboing.json Deck Backup', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // Open QrModal -> verify qr-print-tips, 64-combo title cycling, and Crayon B&W mode
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('qr-print-tips')).toBeVisible();

    // Pick icon 1 (Chili) + title 0 (Bouncy) -> off-diagonal 64-combo title "Bouncy Chili"
    await page.getByTestId('card-icon-1').click();
    await waitFrames(page, 2);
    const comboTitle = ((await page.getByTestId('card-title-cycle').textContent()) ?? '').trim();
    expect(comboTitle).toBe('Bouncy Chili');

    // Toggle Crayon B&W mode
    await page.getByTestId('qr-ink-crayon').click();
    await expect(page.getByTestId('qr-ink-crayon')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.qr-card-pair')).toHaveAttribute('data-ink-mode', 'crayon');
    await waitFrames(page, 4);

    // Capture Crayon B&W QR Modal screenshot
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4a-crayon-qr-1280x720.png'),
      fullPage: false,
    });

    // Verify Back QR plate remains pure #000000 on #FFFFFF with crispEdges
    const qrSvgHtml = await page.getByTestId('qr-svg-container').innerHTML();
    expect(qrSvgHtml).toContain('fill="#000000"');
    expect(qrSvgHtml).toContain('fill="#FFFFFF"');
    expect(qrSvgHtml).toContain('shape-rendering="crispEdges"');

    // Save PNG in Crayon mode -> valid PNG magic bytes
    const [pngDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('qr-save-png-btn').click(),
    ]);
    const pngPath = await pngDownload.path();
    const pngBuf = fs.readFileSync(pngPath!);
    expect([pngBuf[0], pngBuf[1], pngBuf[2], pngBuf[3]]).toEqual([0x89, 0x50, 0x4e, 0x47]);

    await page.getByTestId('qr-close-btn').click();

    // Save 2 cards to CardBoxModal (empty box auto-opens Starters -> switch to Saved tab for 1st card)
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('cardbox-tab-saved').click();
    await page.getByTestId('card-box-save-btn').click();
    await page.getByTestId('card-box-close-btn').click();

    await page.getByTestId('starter-1').click();
    await waitFrames(page, 3);
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('card-box-save-btn').click();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(2);
    await waitFrames(page, 3);

    // Capture CardBoxModal Export/Import + 64-combo title screenshot
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4a-cardbox-backup-1280x720.png'),
      fullPage: false,
    });

    // Export .paperboing.json deck
    const [deckDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('card-box-export-btn').click(),
    ]);
    expect(deckDownload.suggestedFilename()).toBe('paperboing-deck.paperboing.json');
    const deckPath = await deckDownload.path();
    const deckJson = fs.readFileSync(deckPath!, 'utf8');
    const parsedDeck = JSON.parse(deckJson) as { format: string; version: number; cards: string[] };
    expect(parsedDeck.format).toBe('paperboing-deck');
    expect(parsedDeck.version).toBe(1);
    expect(parsedDeck.cards.length).toBe(2);

    // Delete both cards, then re-import exported .paperboing.json
    await page.locator('[data-testid^="card-box-del-"]').first().click();
    await page.locator('[data-testid^="card-box-del-"]').first().click();
    await expect(page.getByTestId('card-box-empty')).toBeVisible();

    await page.getByTestId('card-box-import-input').setInputFiles({
      name: 'paperboing-deck.paperboing.json',
      mimeType: 'application/json',
      buffer: Buffer.from(deckJson, 'utf8'),
    });

    await expect(page.getByTestId('card-box-status-toast')).toBeVisible();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(2);
    await expect(page.getByTestId('card-box-badge')).toHaveCount(0);
    await expect(page.getByTestId('cardbox-tab-saved')).toContainText('2/');
    expect((await getDebugSnapshot(page)).cardBoxCount).toBe(2);

    await page.getByTestId('card-box-close-btn').click();
    guard.assertClean();
  });

  test('17. Wave 4A: 2P Buddy Warp (KeyE) & Downward Head-Landing BUDDY in-browser', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    // Starter 0 with 2P enabled: P1 at (1,7), P2 at (0,7), Spring at (2,7), has FROG+BUDDY->BOING
    await page.getByTestId('coop-btn').click();
    await waitFrames(page, 6);

    // 1. Walk P1 horizontally LEFT into P2 at (0,7) -> flat side-bump must NOT falsely trigger BUDDY boing!
    await page.keyboard.down('KeyA');
    await page.waitForTimeout(220);
    await page.keyboard.up('KeyA');
    await waitFrames(page, 2);
    const afterSideBump = await getDebugSnapshot(page);
    expect(
      afterSideBump.players[0]!.vy,
      'Horizontal side-bump into P2 must NOT launch P1 upward',
    ).toBeGreaterThanOrEqual(-0.5);

    // 2. Move P2 right onto right island via Spring (far > 2 tiles from P1, without winning), then press KeyE (P1 INPUT.ACTION) -> Buddy Warp!
    await page.getByTestId('reset-btn').click();
    await waitFrames(page, 4);
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(550);
    await page.keyboard.up('ArrowRight');
    await expect
      .poll(
        async () => {
          const snap = await getDebugSnapshot(page);
          const p0 = snap.players[0]!;
          const p1 = snap.players[1]!;
          return snap.status === 'playing' && p1.grounded && Math.hypot(p0.x - p1.x, p0.y - p1.y) > 2.1;
        },
        { timeout: 3500, intervals: [60] },
      )
      .toBe(true);

    await page.keyboard.down('KeyE');
    await waitFrames(page, 4);
    await page.keyboard.up('KeyE');
    await waitFrames(page, 3);

    const afterWarp = await getDebugSnapshot(page);
    const distAfter = Math.hypot(
      afterWarp.players[0]!.x - afterWarp.players[1]!.x,
      afterWarp.players[0]!.y - afterWarp.players[1]!.y,
    );
    expect(distAfter, 'Buddy Warp must teleport P1 close to P2').toBeLessThan(2.0);

    guard.assertClean();
  });

  test('18. Wave 4B: v2.0 Showcase Levels from CardBox (#9 Switch Vault, #10 Critter Boing, #11 Star Bridge, #12 Hold the Bridge)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const loadStarterFromBox = async (idx: number) => {
      await page.getByTestId('card-box-btn').click();
      await expect(page.getByTestId('card-box-modal')).toBeVisible();
      await page.getByTestId('cardbox-tab-starters').click();
      await page.getByTestId(`starter-pack-play-${idx}`).click();
      await expect(page.getByTestId('card-box-modal')).toBeHidden();
      await waitFrames(page, 5);
    };

    // 1. #9 Switch Vault (index 8): Switch + 1x2 Gate + Star-Locked Crown
    await loadStarterFromBox(8);
    const vaultMeta = await page.evaluate(() => {
      const st = window.__PAPERBOING__!.getStage();
      const sim = window.__PAPERBOING__!.getState();
      return {
        version: st.version,
        titleId: st.titleId,
        switchOn: sim.switchOn,
        hasSwitch: st.actors.some((a) => a.kind === 10),
        hasGate: st.actors.some((a) => a.kind === 11),
      };
    });
    expect(vaultMeta.version).toBe(2);
    expect(vaultMeta.titleId).toBe(8);
    expect(vaultMeta.switchOn).toBe(false);
    expect(vaultMeta.hasSwitch).toBe(true);
    expect(vaultMeta.hasGate).toBe(true);
    await assertLayoutGate(page, 'W4B-SwitchVault-1280x720');

    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-play-switch-vault-1280x720.png'),
      fullPage: false,
    });

    // Jump up onto the Switch balcony (2,6..7,6) and trigger SWITCH(4,5) -> switchOn becomes true!
    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('ArrowRight');
    await page.keyboard.down('Space');
    try {
      await expect
        .poll(async () => page.evaluate(() => window.__PAPERBOING__!.getState().switchOn), {
          timeout: 4500,
          intervals: [80],
        })
        .toBe(true);
    } finally {
      await page.keyboard.up('Space');
      await page.keyboard.up('ArrowRight');
    }

    // 2. #10 Critter Boing (index 9): Angled Springs (1/2) + patrolling Critter -> BOING
    await loadStarterFromBox(9);
    const critterMeta = await page.evaluate(() => {
      const st = window.__PAPERBOING__!.getStage();
      return {
        version: st.version,
        titleId: st.titleId,
        hasAngledSpring: st.actors.some((a) => a.kind === 2 && (a.param === 1 || a.param === 2)),
        hasCritter: st.actors.some((a) => a.kind === 12),
      };
    });
    expect(critterMeta.version).toBe(2);
    expect(critterMeta.titleId).toBe(9);
    expect(critterMeta.hasAngledSpring).toBe(true);
    expect(critterMeta.hasCritter).toBe(true);

    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-play-critter-boing-1280x720.png'),
      fullPage: false,
    });

    // Also capture 1180x820 Play screenshot on #10 Critter Boing
    await page.setViewportSize({ width: 1180, height: 820 });
    await waitFrames(page, 4);
    await assertLayoutGate(page, 'W4B-CritterBoing-1180x820');
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-play-1180x820.png'),
      fullPage: false,
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 4);

    // Hold ArrowRight to hit angled Spring ↗ and fly across the gap onto Critter runway
    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(async () => page.evaluate(() => window.__PAPERBOING__!.getState().players[0]!.x), {
          timeout: 3500,
          intervals: [80],
        })
        .toBeGreaterThan(6.5);
    } finally {
      await page.keyboard.up('ArrowRight');
    }

    // 3. #11 Star Bridge (index 10): ALL_STARS (trigger 9) -> FLIP_SWITCH (action 7) drawbridges
    await loadStarterFromBox(10);
    const bridgeMeta = await page.evaluate(() => {
      const st = window.__PAPERBOING__!.getStage();
      const sim = window.__PAPERBOING__!.getState();
      return {
        version: st.version,
        titleId: st.titleId,
        allStarsFired: sim.allStarsFired,
        switchOn: sim.switchOn,
        hasAllStarsRule: st.rules.some((r) => r.trigger === 9 && r.action === 7),
        hasBridgeGate: st.actors.some((a) => a.kind === 11 && a.param >= 8),
      };
    });
    expect(bridgeMeta.version).toBe(2);
    expect(bridgeMeta.titleId).toBe(10);
    expect(bridgeMeta.allStarsFired).toBe(false);
    expect(bridgeMeta.switchOn).toBe(false);
    expect(bridgeMeta.hasAllStarsRule).toBe(true);
    expect(bridgeMeta.hasBridgeGate).toBe(true);

    // 4. #12 Hold the Bridge (index 11): 2P Pressure-Hold switch + 1P solo auto-latch toggle
    await loadStarterFromBox(11);
    const holdMeta = await page.evaluate(() => {
      const st = window.__PAPERBOING__!.getStage();
      return {
        version: st.version,
        titleId: st.titleId,
        twoPlayer: st.twoPlayer,
        hasPressureSwitch: st.actors.some((a) => a.kind === 10 && (a.param & 1) === 1),
      };
    });
    expect(holdMeta.version).toBe(2);
    expect(holdMeta.titleId).toBe(11);
    expect(holdMeta.twoPlayer).toBe(true);
    expect(holdMeta.hasPressureSwitch).toBe(true);

    // Walk P1 right onto the Pressure-Hold switch in 2P mode -> switchOn engages!
    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('KeyD');
    try {
      await expect
        .poll(async () => page.evaluate(() => window.__PAPERBOING__!.getState().switchOn), {
          timeout: 3500,
          intervals: [80],
        })
        .toBe(true);
    } finally {
      await page.keyboard.up('KeyD');
    }

    // Toggle to 1P via coop-btn -> solo mode auto-latches Pressure-Hold switch on touch
    await page.getByTestId('coop-btn').click();
    await waitFrames(page, 4);
    expect((await getDebugSnapshot(page)).twoPlayer).toBe(false);
    await page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(async () => page.evaluate(() => window.__PAPERBOING__!.getState().switchOn), {
          timeout: 3500,
          intervals: [80],
        })
        .toBe(true);
    } finally {
      await page.keyboard.up('ArrowRight');
    }

    guard.assertClean();
  });

  test('19. Wave 4B: 16-Stamp Edit Bar Tap-to-Cycle, Auto-Rule Helpers, Single-Tap Undo & 3-Viewport 0-Overlap', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // Enter Edit mode
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeVisible();
    await waitFrames(page, 3);

    const assertStampBarClean = async (vw: number, vh: number) => {
      await page.setViewportSize({ width: vw, height: vh });
      await waitFrames(page, 4);
      const topBtns = await page.locator('[data-testid="top-bar"] button').count();
      expect(topBtns, `${vw}x${vh} top-bar <= 13 buttons`).toBeLessThanOrEqual(13);
      const palBtns = page.locator('.stamp-palette button');
      const utlBtns = page.locator('.stamp-utils button');
      expect(await palBtns.count(), `${vw}x${vh} 17 palette stamps`).toBe(17);
      expect(await utlBtns.count(), `${vw}x${vh} 4 utility buttons`).toBe(4);

      const palBoxes: Box[] = [];
      for (let i = 0; i < 17; i++) {
        const b = await mustBoundingBox(palBtns.nth(i), `${vw}x${vh}:pal-${i}`);
        expect(b.width).toBeGreaterThanOrEqual(47.9);
        expect(b.height).toBeGreaterThanOrEqual(47.9);
        if (vw >= 1180) {
          assertBoxInViewport(b, vw, vh, `${vw}x${vh}:pal-${i}`);
        }
        palBoxes.push(b);
      }
      for (let i = 0; i < palBoxes.length; i++) {
        for (let j = i + 1; j < palBoxes.length; j++) {
          expect(boxesOverlap(palBoxes[i]!, palBoxes[j]!), `${vw}x${vh} pal ${i}/${j} overlap`).toBe(
            false,
          );
        }
      }
      const utlBoxes: Box[] = [];
      for (let i = 0; i < 4; i++) {
        const b = await mustBoundingBox(utlBtns.nth(i), `${vw}x${vh}:util-${i}`);
        expect(b.width).toBeGreaterThanOrEqual(47.9);
        expect(b.height).toBeGreaterThanOrEqual(47.9);
        assertBoxInViewport(b, vw, vh, `${vw}x${vh}:util-${i}`);
        utlBoxes.push(b);
      }
      for (let i = 0; i < utlBoxes.length; i++) {
        for (let j = i + 1; j < utlBoxes.length; j++) {
          expect(boxesOverlap(utlBoxes[i]!, utlBoxes[j]!), `${vw}x${vh} util ${i}/${j} overlap`).toBe(
            false,
          );
        }
      }
      const palWrap = await mustBoundingBox(page.locator('.stamp-palette'), `${vw}x${vh}:pal-wrap`);
      const utlWrap = await mustBoundingBox(page.locator('.stamp-utils'), `${vw}x${vh}:util-wrap`);
      expect(boxesOverlap(palWrap, utlWrap), `${vw}x${vh} pal/util container overlap`).toBe(false);

      const metrics = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('.stamp-palette');
        return {
          docOverflow: document.documentElement.scrollWidth - window.innerWidth,
          paletteOverflow: el ? el.scrollWidth - el.clientWidth : 999,
          hasFadeRight: el ? el.classList.contains('has-fade-right') : false,
        };
      });
      expect(metrics.docOverflow, `${vw}x${vh} zero document overflow`).toBeLessThanOrEqual(0);
      if (vw >= 1180) {
        expect(metrics.paletteOverflow, `${vw}x${vh} stamp-palette 0px horizontal scroll`).toBeLessThanOrEqual(1);
      } else if (metrics.paletteOverflow > 2) {
        expect(metrics.hasFadeRight, `${vw}x${vh} scrollable palette shows right edge-fade`).toBe(true);
      }
    };

    // Check 1180x820 and 1024x768 (with Edit screenshot at 1024x768), then return to 1280x720
    await assertStampBarClean(1180, 820);
    await assertStampBarClean(1024, 768);
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-edit-1024x768.png'),
      fullPage: false,
    });
    await assertStampBarClean(1280, 720);

    const canvasEl = page.getByTestId('stage-canvas');
    const canvasBox = await mustBoundingBox(canvasEl, 'w4b-edit-canvas');
    const tileSize = Math.min(canvasBox.width / 16, canvasBox.height / 10);
    const offsetX = Math.floor((canvasBox.width - tileSize * 16) / 2);
    const offsetY = Math.floor((canvasBox.height - tileSize * 10) / 2);
    const clickCell = async (gx: number, gy: number) => {
      await canvasEl.click({
        position: {
          x: Math.round(offsetX + (gx + 0.5) * tileSize),
          y: Math.round(offsetY + (gy + 0.5) * tileSize),
        },
      });
      await waitFrames(page, 2);
    };

    // 1. SPRING palette tap-to-cycle (0 -> 1 -> 2 -> 0) & canvas tap-to-cycle
    const springBtn = page.getByTestId('stamp-actor-2');
    await springBtn.click(); // selects without advancing (0)
    await expect(springBtn).toHaveAttribute('data-stamp-param', '0');
    await springBtn.click(); // re-tap advances -> 1 (↗)
    await expect(springBtn).toHaveAttribute('data-stamp-param', '1');
    await springBtn.click(); // -> 2 (↖)
    await expect(springBtn).toHaveAttribute('data-stamp-param', '2');
    await springBtn.click(); // -> 0 (↑)
    await expect(springBtn).toHaveAttribute('data-stamp-param', '0');

    await clickCell(4, 7);
    await clickCell(4, 7); // canvas tap cycles 0 -> 1
    const placedSpringParam = await page.evaluate(
      () => window.__PAPERBOING__!.getStage().actors.find((a) => a.kind === 2 && a.gx === 4 && a.gy === 7)?.param,
    );
    expect(placedSpringParam).toBe(1);

    // 2. SWITCH palette tap-to-cycle (0 <-> 1) + Auto-Rule helper (SWITCH -> FLIP_SWITCH) + Single-tap Undo
    const beforeSwitch = await getDebugSnapshot(page);
    const switchBtn = page.getByTestId('stamp-actor-10');
    await switchBtn.click(); // selects (0)
    await expect(switchBtn).toHaveAttribute('data-stamp-param', '0');
    await switchBtn.click(); // -> 1
    await expect(switchBtn).toHaveAttribute('data-stamp-param', '1');
    await switchBtn.click(); // -> 0
    await expect(switchBtn).toHaveAttribute('data-stamp-param', '0');

    await clickCell(5, 7); // places Switch + auto-adds FROG + SWITCH -> FLIP_SWITCH!
    const afterSwitch = await getDebugSnapshot(page);
    expect(afterSwitch.rules.some((r) => r.trigger === 8 && r.action === 7)).toBe(true);
    // Single-tap Undo removes BOTH the placed Switch AND its auto-rule!
    await page.getByTestId('undo-btn').click();
    await waitFrames(page, 2);
    const afterSwitchUndo = await getDebugSnapshot(page);
    expect(afterSwitchUndo.qrText).toBe(beforeSwitch.qrText);
    expect(afterSwitchUndo.rules.some((r) => r.trigger === 8 && r.action === 7)).toBe(false);

    // Re-place Switch and tap canvas cell to cycle 0 -> 1
    await clickCell(5, 7);
    await clickCell(5, 7);
    const placedSwitchParam = await page.evaluate(
      () => window.__PAPERBOING__!.getStage().actors.find((a) => a.kind === 10 && a.gx === 5 && a.gy === 7)?.param,
    );
    expect(placedSwitchParam).toBe(1);

    // 3. GATE palette tap-to-cycle (0 -> 4 -> 8 -> 12 -> 0) & canvas tap-to-cycle
    const gateBtn = page.getByTestId('stamp-actor-11');
    await gateBtn.click(); // selects (0)
    await expect(gateBtn).toHaveAttribute('data-stamp-param', '0');
    await gateBtn.click(); // -> 4 (1x2)
    await expect(gateBtn).toHaveAttribute('data-stamp-param', '4');
    await gateBtn.click(); // -> 8 (2x1)
    await expect(gateBtn).toHaveAttribute('data-stamp-param', '8');
    await gateBtn.click(); // -> 12 (3x1)
    await expect(gateBtn).toHaveAttribute('data-stamp-param', '12');
    await gateBtn.click(); // -> 0 (1x1)
    await expect(gateBtn).toHaveAttribute('data-stamp-param', '0');

    await clickCell(7, 7);
    await clickCell(7, 7); // cycles placed Gate 0 -> 4 (1x2)
    const placedGateParam = await page.evaluate(
      () => window.__PAPERBOING__!.getStage().actors.find((a) => a.kind === 11 && a.gx === 7 && a.gy === 7)?.param,
    );
    expect(placedGateParam).toBe(4);

    // 4. CRITTER palette tap-to-cycle (0 <-> 1) + Auto-Rule helper (CRITTER -> BOING) + canvas tap-to-cycle
    const critterBtn = page.getByTestId('stamp-actor-12');
    await critterBtn.click(); // selects (0)
    await expect(critterBtn).toHaveAttribute('data-stamp-param', '0');
    await critterBtn.click(); // -> 1
    await expect(critterBtn).toHaveAttribute('data-stamp-param', '1');
    await critterBtn.click(); // -> 0
    await expect(critterBtn).toHaveAttribute('data-stamp-param', '0');

    await clickCell(9, 7); // places Critter + auto-adds FROG + CRITTER -> BOING!
    const afterCritter = await getDebugSnapshot(page);
    expect(afterCritter.rules.some((r) => r.trigger === 10 && r.action === 0)).toBe(true);
    await clickCell(9, 7); // canvas tap flips 0 -> 1
    const placedCritterParam = await page.evaluate(
      () => window.__PAPERBOING__!.getStage().actors.find((a) => a.kind === 12 && a.gx === 9 && a.gy === 7)?.param,
    );
    expect(placedCritterParam).toBe(1);

    // 5. DECOR folded Shroom <-> Flower (8 <-> 9) on palette & canvas
    const decorBtn = page.getByTestId('stamp-actor-8');
    await decorBtn.click(); // selects (8 = SHROOM)
    await expect(decorBtn).toHaveAttribute('data-decor-kind', '8');
    await decorBtn.click(); // -> 9 = FLOWER
    await expect(decorBtn).toHaveAttribute('data-decor-kind', '9');
    await decorBtn.click(); // -> 8 = SHROOM
    await expect(decorBtn).toHaveAttribute('data-decor-kind', '8');

    await clickCell(6, 7);
    await clickCell(6, 7); // canvas tap toggles SHROOM (8) -> FLOWER (9)
    const placedDecorKind = await page.evaluate(
      () => window.__PAPERBOING__!.getStage().actors.find((a) => (a.kind === 8 || a.kind === 9) && a.gx === 6 && a.gy === 7)?.kind,
    );
    expect(placedDecorKind).toBe(9);

    // Hover angled Spring (param=1) over open cell to show live angled Spring-Arc preview alongside Switch, Gate & Critter!
    await springBtn.click(); // selects (1 from earlier canvas sync)
    await expect(springBtn).toHaveAttribute('data-stamp-param', '1');
    await page.mouse.move(
      Math.round(canvasBox.x + offsetX + 3.5 * tileSize),
      Math.round(canvasBox.y + offsetY + 7.5 * tileSize),
    );
    await waitFrames(page, 5);

    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-edit-16stamps-1280x720.png'),
      fullPage: false,
    });

    guard.assertClean();
  });

  test('20. Wave 4B: Zero-Scroll 16-Icon QrModal (1280x720 & 1024x768), v2 PB1:, Dual-QR Camera Link & Crayon B&W', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    await page.getByTestId('qr-btn').click();
    const modal = page.getByTestId('qr-modal');
    await expect(modal).toBeVisible();
    await waitFrames(page, 3);

    // Verify all 16 card icon buttons exist (0..15) and zero vertical scroll at 1280x720
    for (let i = 0; i < 16; i++) {
      await expect(page.getByTestId(`card-icon-${i}`)).toBeVisible();
    }
    const scroll1280 = await modal.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(scroll1280, '16-icon QrModal must have zero vertical scroll at 1280x720').toBeLessThanOrEqual(
      1,
    );
    assertBoxInViewport(await mustBoundingBox(modal, 'qr-modal-1280'), 1280, 720, 'qr-modal-1280');

    // Click v2 icon 15 (Rocket) & cycle title -> verifies v2 PB1: payload!
    await page.getByTestId('card-icon-15').click();
    await expect(page.getByTestId('card-icon-15')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('card-title-next').click();
    await waitFrames(page, 3);

    const v2Snap = await getDebugSnapshot(page);
    expect(v2Snap.iconId).toBe(15);
    const decodedV2 = decodeStage(v2Snap.qrText);
    expect(decodedV2.ok).toBe(true);
    if (decodedV2.ok) {
      expect(decodedV2.stage.version, 'Icon 15 must auto-emit v2 PB1: payload').toBe(2);
      expect(decodedV2.stage.iconId).toBe(15);
    }

    // Toggle Dual-QR Camera Link mode
    await page.getByTestId('qr-mode-url').click();
    await expect(page.getByTestId('qr-mode-url')).toHaveAttribute('aria-pressed', 'true');
    await waitFrames(page, 3);

    // Capture 1280x720 Color Dual-QR 16-icon QrModal screenshot
    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-qr-modal-color-1280x720.png'),
      fullPage: false,
    });

    // Toggle Crayon B&W mode & capture screenshot
    await page.getByTestId('qr-ink-crayon').click();
    await expect(page.getByTestId('qr-ink-crayon')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.qr-card-pair')).toHaveAttribute('data-ink-mode', 'crayon');
    await waitFrames(page, 3);

    await page.screenshot({
      path: path.join(W4A_SCREENSHOT_DIR, 'w4b-qr-modal-crayon-1280x720.png'),
      fullPage: false,
    });

    // Verify zero-scroll at 1024x768 too!
    await page.setViewportSize({ width: 1024, height: 768 });
    await waitFrames(page, 4);
    const scroll1024 = await modal.evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(scroll1024, '16-icon QrModal must have zero vertical scroll at 1024x768').toBeLessThanOrEqual(
      1,
    );
    assertBoxInViewport(await mustBoundingBox(modal, 'qr-modal-1024'), 1024, 768, 'qr-modal-1024');

    await page.getByTestId('qr-close-btn').click();
    guard.assertClean();
  });

  test('21. Wave 4B: Locked Card (locked: true) Auto-Engages Play-Lock via Hash & Scan Import + Prints Locked Card', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    // Build a v2 locked:true stage from #9 Switch Vault
    const lockedStage = cloneStage(STARTER_PACK[8]!);
    lockedStage.locked = true;
    const lockedEnc = encodeStage(lockedStage);
    expect(lockedEnc.ok).toBe(true);
    if (!lockedEnc.ok) return;

    // 1. Hash Boot Import of locked:true card auto-engages Session Play-Lock!
    const fragment = escapeBase45ForFragment(lockedEnc.qrText);
    await page.goto(`/#${fragment}`);
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    await expect(page.getByTestId('stamp-btn')).toHaveClass(/is-play-locked/);
    await expect(page.getByTestId('rule-slot-action')).toBeDisabled();
    const isLockedStage = await page.evaluate(() => window.__PAPERBOING__!.getStage().locked);
    expect(isLockedStage).toBe(true);

    // Opening QrModal while locked shows qr-lock-badge and disables icon customizer
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('qr-lock-badge')).toBeVisible();
    await expect(page.getByTestId('card-icon-0')).toBeDisabled();
    await page.getByTestId('qr-close-btn').click();

    // 2. Fresh page (Play-Lock is session-only -> unlocked), then Scan Upload of locked QR PNG -> auto-engages Play-Lock!
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);
    await expect(page.getByTestId('stamp-btn')).not.toHaveClass(/is-play-locked/);

    const lockedPng = createQrPngBuffer(lockedEnc.qrText, 5, 4);
    await page.getByTestId('qr-btn').click();
    await page.getByTestId('qr-tab-scan').click();
    await page.getByTestId('qr-file-input').setInputFiles({
      name: 'locked-switch-vault.png',
      mimeType: 'image/png',
      buffer: lockedPng,
    });

    await expect
      .poll(async () => (await getDebugSnapshot(page)).qrText, { timeout: 6000, intervals: [100] })
      .toBe(lockedEnc.qrText);
    await expect(page.getByTestId('qr-modal')).toBeHidden({ timeout: 3000 });
    await expect(page.getByTestId('stamp-btn')).toHaveClass(/is-play-locked/);

    // 3. Printing an unlocked stage while Play-Lock is active embeds locked:true in printed QR!
    await page.getByTestId('starter-0').click();
    await waitFrames(page, 3);
    // Play-Lock remains active across starter switch
    await expect(page.getByTestId('stamp-btn')).toHaveClass(/is-play-locked/);

    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('qr-lock-badge')).toBeVisible();
    // Capture the rendered QR from QrModal and verify it decodes with locked:true!
    const printedLockedPng = await page.getByTestId('qr-svg-container').screenshot();
    await page.getByTestId('qr-tab-scan').click();
    // Unlock via fresh reload & scan the printedLockedPng to verify it auto-locks!
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 3);
    await expect(page.getByTestId('stamp-btn')).not.toHaveClass(/is-play-locked/);

    await page.getByTestId('qr-btn').click();
    await page.getByTestId('qr-tab-scan').click();
    await page.getByTestId('qr-file-input').setInputFiles({
      name: 'printed-locked-starter0.png',
      mimeType: 'image/png',
      buffer: printedLockedPng,
    });
    await expect(page.getByTestId('qr-modal')).toBeHidden({ timeout: 5000 });
    await expect(page.getByTestId('stamp-btn')).toHaveClass(/is-play-locked/);
    const scannedLockedFlag = await page.evaluate(() => window.__PAPERBOING__!.getStage().locked);
    expect(scannedLockedFlag, 'Card printed under Play-Lock must decode with locked:true').toBe(
      true,
    );

    guard.assertClean();
  });

  test('22. Winter Special v2.1: Starter Filter, Frost Slide -> Win Next, Theme & Snow Popover, Ice Tile/Rule, Winter Print Cards & 1024x768 Edit', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // 1. Open CardBox -> auto-opens Starter Pack when empty; switch to Saved tab to verify gentle Winter Cards shortcut -> jumps straight to 4 Winter cards
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await page.getByTestId('cardbox-tab-saved').click();
    await expect(page.getByTestId('cardbox-empty-winter-btn')).toBeVisible();
    await page.getByTestId('cardbox-empty-winter-btn').click();
    await expect(page.getByTestId('starter-pack-grid')).toBeVisible();
    await expect(page.getByTestId('starter-filter-winter')).toHaveAttribute('aria-pressed', 'true');
    for (let i = 12; i < 16; i++) {
      await expect(page.getByTestId(`starter-pack-item-${i}`)).toBeVisible();
    }
    await expect(page.getByTestId('starter-pack-item-0')).toHaveCount(0);

    // Filter pills cycle cleanly: Classic (12) -> All (16) -> Winter (4)
    await page.getByTestId('starter-filter-classic').click();
    await expect(page.getByTestId('starter-pack-item-0')).toBeVisible();
    await expect(page.getByTestId('starter-pack-item-12')).toHaveCount(0);
    await page.getByTestId('starter-filter-all').click();
    await expect(page.getByTestId('starter-pack-item-0')).toBeVisible();
    await expect(page.getByTestId('starter-pack-item-15')).toBeAttached();
    await page.getByTestId('starter-filter-winter').click();

    // 2. Launch Frost Slide (#13, index 12) and capture Winter Play screenshot
    await page.getByTestId('starter-pack-play-12').click();
    await expect(page.getByTestId('card-box-modal')).toBeHidden();
    await waitFrames(page, 6);

    const frostSnap = await getDebugSnapshot(page);
    expect(frostSnap.titleId).toBe(12);
    expect(frostSnap.qrText.startsWith('PB1:')).toBe(true);
    expect(frostSnap.qrText.length).toBeLessThanOrEqual(120);
    await expect(page.locator('.stage-wrap')).toHaveClass(/is-winter-theme/);
    await assertCanvasNonBlank(page);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-winter-play.png'),
      fullPage: false,
    });

    // 3. Play Frost Slide to win & verify compact Next button advances to Cracking Lake (#14, titleId 13)
    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(
          async () => {
            const winVisible = await page.getByTestId('win-overlay').isVisible().catch(() => false);
            const snap = await getDebugSnapshot(page);
            return winVisible || snap.status === 'won';
          },
          { timeout: 6500, intervals: [100] },
        )
        .toBe(true);
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    await expect(page.getByTestId('win-overlay')).toBeVisible();
    await expect(page.getByTestId('win-next-btn')).toBeVisible();
    await page.getByTestId('win-next-btn').click();
    await waitFrames(page, 5);
    const crackingSnap = await getDebugSnapshot(page);
    expect(crackingSnap.titleId).toBe(13);
    expect(crackingSnap.status).toBe('playing');

    // 4. Open QR Modal on Winter stage -> verify Clarity Meter, ink-light Winter card + corner snowflakes + Color & Crayon screenshots
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    const clarityMeter = page.getByTestId('qr-clarity-meter');
    await expect(clarityMeter).toBeVisible();
    const statsText = (await clarityMeter.getAttribute('data-qr-stats')) ?? '';
    expect(statsText, 'QR clarity stats tooltip/attr must show bytes & char ratio').toMatch(
      /\d+B · \d+\/\d+ · V\d+/,
    );
    await expect(page.locator('.trading-card-front.is-winter-card')).toBeVisible();
    await expect(page.locator('.trading-card-front.is-winter-card .card-winter-flake')).toHaveCount(4);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-winter-qr.png'),
      fullPage: false,
    });

    // Toggle Crayon B&W mode on Winter card & verify crisp B&W styling
    await page.getByTestId('qr-ink-crayon').click();
    await waitFrames(page, 3);
    await expect(page.locator('.trading-card-front.is-winter-card')).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-winter-qr-crayon.png'),
      fullPage: false,
    });
    await page.getByTestId('qr-ink-color').click();
    await page.getByTestId('qr-close-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeHidden();

    // 5. Enter Edit mode -> Theme & Snow Popover, Ice Tile stamp & 12-option (4x3) Trigger picker
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeVisible();
    await expect(page.getByTestId('stamp-tile-8')).toBeVisible();

    // Open Theme & Snow Popover
    await page.getByTestId('theme-btn').click();
    await expect(page.getByTestId('theme-popover')).toBeVisible();
    for (let tIdx = 0; tIdx <= 4; tIdx++) {
      await expect(page.getByTestId(`theme-opt-${tIdx}`)).toBeVisible();
    }
    await expect(page.getByTestId('theme-opt-4')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('snow-toggle-btn')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('snow-toggle-btn').click();
    await expect(page.getByTestId('snow-toggle-btn')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('snow-toggle-btn').click();
    await expect(page.getByTestId('snow-toggle-btn')).toHaveAttribute('aria-pressed', 'true');
    // Close popover by clicking theme-btn again
    await page.getByTestId('theme-btn').click();
    await expect(page.getByTestId('theme-popover')).toBeHidden();

    // Stamp TILE.ICE (8) and open Trigger picker to verify all 12 triggers (including Ice trigger 11)
    const beforeIceStamp = await getDebugSnapshot(page);
    await page.getByTestId('stamp-tile-8').click();
    const canvasBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'winter-canvas');
    await page.getByTestId('stage-canvas').click({
      position: {
        x: Math.round(canvasBox.width * 0.28),
        y: Math.round(canvasBox.height * 0.25),
      },
    });
    await waitFrames(page, 3);
    const afterIceStamp = await getDebugSnapshot(page);
    expect(afterIceStamp.tiles.filter((v) => v === 8).length).toBeGreaterThan(
      beforeIceStamp.tiles.filter((v) => v === 8).length,
    );

    await page.getByTestId('rule-slot-trigger').click();
    const picker = page.getByTestId('rule-picker');
    await expect(picker).toBeVisible();
    await expect(picker.locator('button')).toHaveCount(12);
    await page.waitForTimeout(180);
    // Pick the 12th trigger (Ice = 11)
    await picker.locator('button').nth(11).click();
    await waitFrames(page, 2);
    const afterIceTrigger = await getDebugSnapshot(page);
    expect(afterIceTrigger.rules.some((r) => r.trigger === 11)).toBe(true);

    // 6. Verify 1024x768 Edit layout with 17 stamps has zero page overflow & >= 48x48px stamp targets
    await page.setViewportSize({ width: 1024, height: 768 });
    await waitFrames(page, 5);
    const overflow1024 = await page.evaluate(() => ({
      docScrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(overflow1024.docScrollW).toBeLessThanOrEqual(overflow1024.innerW);
    const iceStampBox = await mustBoundingBox(page.getByTestId('stamp-tile-8'), '1024-stamp-ice');
    expect(iceStampBox.height).toBeGreaterThanOrEqual(47.9);
    expect(iceStampBox.width).toBeGreaterThanOrEqual(47.9);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'tablet-1024x768-winter-edit.png'),
      fullPage: false,
    });

    guard.assertClean();
  });

  test('23. Phone Pocket Player: Portrait Game Boy (390x844), Landscape Handheld (844x390 & 667x375), Touch Play, Rules, Menu, QR Scan & Tablet Restore', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    await isolateHostGamepads(context);
    const page = await context.newPage();
    const guard = attachCleanSessionGuard(page);

    try {
      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 6);

      // 1. Portrait Game Boy layout at 390x844 (NO portrait-guard block!)
      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'phone-portrait');
      await expect(page.getByTestId('portrait-guard')).toBeHidden();
      await expect(page.getByTestId('stamp-btn')).toHaveCount(0);
      await expect(page.getByTestId('rule-rack')).toBeHidden();
      await expect(page.getByTestId('play-dock')).toBeVisible();
      await expect(page.getByTestId('touch-overlay')).toBeVisible();
      await expect(page.getByTestId('pocket-rule-strip')).toBeVisible();
      await expect(page.getByTestId('touch-pocket-swap')).toBeHidden();

      const overflowPortrait = await page.evaluate(() => ({
        docW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        docH: document.documentElement.scrollHeight,
        innerH: window.innerHeight,
      }));
      expect(overflowPortrait.docW, '0px horizontal overflow in phone portrait').toBeLessThanOrEqual(
        overflowPortrait.innerW,
      );
      expect(overflowPortrait.docH, '0px vertical overflow in phone portrait').toBeLessThanOrEqual(
        overflowPortrait.innerH + 1,
      );

      // Verify all primary portrait controls >= 48x48px, inside viewport, and 0 overlap with stage
      const pStageBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'phone-p-stage');
      const pTopIds = ['pocket-menu-btn', 'reset-btn', 'remix-btn', 'card-box-btn', 'qr-btn'] as const;
      const pTopBoxes: Box[] = [];
      for (const id of pTopIds) {
        const box = await mustBoundingBox(page.getByTestId(id), `phone-p:${id}`);
        assertBoxInViewport(box, 390, 844, `phone-p:${id}`);
        expect(box.width, `${id} width >= 48px`).toBeGreaterThanOrEqual(47.9);
        expect(box.height, `${id} height >= 48px`).toBeGreaterThanOrEqual(47.9);
        expect(boxesOverlap(box, pStageBox), `${id} must not overlap stage`).toBe(false);
        pTopBoxes.push(box);
      }
      for (let i = 0; i < pTopBoxes.length; i++) {
        for (let j = i + 1; j < pTopBoxes.length; j++) {
          expect(boxesOverlap(pTopBoxes[i]!, pTopBoxes[j]!), 'phone top buttons must not overlap').toBe(
            false,
          );
        }
      }

      const pStripBox = await mustBoundingBox(page.getByTestId('pocket-rule-strip'), 'phone-p-strip');
      const pLeftBox = await mustBoundingBox(page.getByTestId('touch-p1-left'), 'phone-p-left');
      const pRightBox = await mustBoundingBox(page.getByTestId('touch-p1-right'), 'phone-p-right');
      const pJumpBox = await mustBoundingBox(page.getByTestId('touch-p1-jump'), 'phone-p-jump');
      for (const [name, box] of [
        ['strip', pStripBox],
        ['left', pLeftBox],
        ['right', pRightBox],
        ['jump', pJumpBox],
      ] as const) {
        assertBoxInViewport(box, 390, 844, `phone-p:${name}`);
        expect(boxesOverlap(box, pStageBox), `${name} must not overlap stage`).toBe(false);
      }
      expect(boxesOverlap(pStripBox, pLeftBox)).toBe(false);
      expect(boxesOverlap(pStripBox, pJumpBox)).toBe(false);
      expect(boxesOverlap(pRightBox, pJumpBox)).toBe(false);

      // Capture Phone Portrait 390x844 screenshot
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'phone-390x844-portrait.png'),
        fullPage: false,
      });

      // Verify touch play moves P1 frog in portrait mode
      const beforeTouch = await getDebugSnapshot(page);
      const rCx = pRightBox.x + pRightBox.width / 2;
      const rCy = pRightBox.y + pRightBox.height / 2;
      await page.mouse.move(rCx, rCy);
      await page.mouse.down();
      await waitFrames(page, 18);
      await page.mouse.up();
      const afterTouch = await getDebugSnapshot(page);
      expect(afterTouch.players[0]!.x).toBeGreaterThan(beforeTouch.players[0]!.x + 0.3);

      // Verify Read-Only Picture Rules popover via rule strip
      await page.getByTestId('pocket-rule-strip').click();
      await expect(page.getByTestId('pocket-rules-popover')).toBeVisible();
      await page.getByTestId('pocket-rules-close').click();
      await expect(page.getByTestId('pocket-rules-popover')).toHaveCount(0);

      // Verify Pocket Menu popover (Starters, Remix, EN/DE, Tablet Studio Hint)
      await page.getByTestId('pocket-menu-btn').click();
      await expect(page.getByTestId('pocket-menu-popover')).toBeVisible();
      await expect(page.getByTestId('pocket-studio-note')).toContainText(/tablet|laptop/i);
      await page.getByTestId('lang-btn').click();
      await expect(page.getByTestId('pocket-studio-note')).toContainText(/Tablet/i);
      await page.getByTestId('lang-btn').click();
      await page.getByTestId('pocket-menu-close').click();

      // Verify QR button on phone opens straight to Scan tab cleanly within 390x844
      await page.getByTestId('qr-btn').click();
      await expect(page.getByTestId('qr-modal')).toBeVisible();
      await expect(page.getByTestId('qr-camera-btn')).toBeVisible();
      assertBoxInViewport(
        await mustBoundingBox(page.getByTestId('qr-modal'), 'phone-qr-modal'),
        390,
        844,
        'phone-qr-modal',
      );
      await page.getByTestId('qr-close-btn').click();
      await expect(page.getByTestId('qr-modal')).toHaveCount(0);

      // 1b. Switch to 2P Stage (Starter 2 = Portal Buddies) -> Tag-Team Frog Swap moves P2!
      await page.getByTestId('pocket-menu-btn').click();
      await expect(page.getByTestId('pocket-menu-popover')).toBeVisible();
      await page.getByTestId('starter-2').click();
      await waitFrames(page, 6);

      const pSwapBtn = page.getByTestId('touch-pocket-swap');
      await expect(pSwapBtn).toBeVisible();
      await expect(pSwapBtn).toHaveAttribute('data-active-player', '0');

      const p2StageBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'phone-p2-stage');
      const p2SwapBox = await mustBoundingBox(pSwapBtn, 'phone-p2-swap');
      const p2RightBox = await mustBoundingBox(page.getByTestId('touch-p1-right'), 'phone-p2-right');
      const p2JumpBox = await mustBoundingBox(page.getByTestId('touch-p1-jump'), 'phone-p2-jump');
      assertBoxInViewport(p2SwapBox, 390, 844, 'phone-p2-swap');
      expect(p2SwapBox.width).toBeGreaterThanOrEqual(47.9);
      expect(p2SwapBox.height).toBeGreaterThanOrEqual(47.9);
      expect(boxesOverlap(p2SwapBox, p2StageBox)).toBe(false);
      expect(boxesOverlap(p2SwapBox, p2RightBox)).toBe(false);
      expect(boxesOverlap(p2SwapBox, p2JumpBox)).toBe(false);

      // Tap Frog Swap -> switches to P2 (Teal), and D-pad moves Frog 2 while Frog 1 stays parked!
      await pSwapBtn.click();
      await expect(pSwapBtn).toHaveAttribute('data-active-player', '1');
      await expect(page.getByTestId('touch-overlay')).toHaveClass(/is-pocket-p2/);

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'phone-390x844-portrait-2p.png'),
        fullPage: false,
      });

      const beforeP2Move = await getDebugSnapshot(page);
      const r2Cx = p2RightBox.x + p2RightBox.width / 2;
      const r2Cy = p2RightBox.y + p2RightBox.height / 2;
      await page.mouse.move(r2Cx, r2Cy);
      await page.mouse.down();
      await waitFrames(page, 18);
      await page.mouse.up();
      const afterP2Move = await getDebugSnapshot(page);
      expect(afterP2Move.players[1]!.x).toBeGreaterThan(beforeP2Move.players[1]!.x + 0.3);
      expect(Math.abs(afterP2Move.players[0]!.x - beforeP2Move.players[0]!.x)).toBeLessThan(0.15);

      // 2. Landscape Handheld Console at 844x390 (2P Frog Swap in right rail + 0px stage overlap!)
      await page.setViewportSize({ width: 844, height: 390 });
      await waitFrames(page, 6);
      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'phone-landscape');
      await expect(page.getByTestId('portrait-guard')).toBeHidden();
      await expect(page.getByTestId('touch-overlay')).toBeVisible();
      await expect(pSwapBtn).toBeVisible();

      const overflowLand = await page.evaluate(() => ({
        docW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        docH: document.documentElement.scrollHeight,
        innerH: window.innerHeight,
      }));
      expect(overflowLand.docW).toBeLessThanOrEqual(overflowLand.innerW);
      expect(overflowLand.docH).toBeLessThanOrEqual(overflowLand.innerH + 1);

      const lStageBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'phone-l-stage');
      expect(lStageBox.width, 'landscape stage width >= 500px at 844x390').toBeGreaterThanOrEqual(500);
      expect(lStageBox.height, 'landscape stage height >= 330px at 844x390').toBeGreaterThanOrEqual(330);

      const lCheckIds = [
        'pocket-menu-btn',
        'reset-btn',
        'card-box-btn',
        'qr-btn',
        'touch-p1-left',
        'touch-p1-right',
        'touch-pocket-swap',
        'touch-p1-jump',
      ] as const;
      const lBoxes: Array<{ id: string; box: Box }> = [];
      for (const id of lCheckIds) {
        const box = await mustBoundingBox(page.getByTestId(id), `phone-l:${id}`);
        assertBoxInViewport(box, 844, 390, `phone-l:${id}`);
        expect(box.width, `${id} width >= 48px`).toBeGreaterThanOrEqual(47.9);
        expect(box.height, `${id} height >= 48px`).toBeGreaterThanOrEqual(47.9);
        expect(boxesOverlap(box, lStageBox), `${id} must not overlap landscape stage`).toBe(false);
        lBoxes.push({ id, box });
      }
      for (let i = 0; i < lBoxes.length; i++) {
        for (let j = i + 1; j < lBoxes.length; j++) {
          expect(
            boxesOverlap(lBoxes[i]!.box, lBoxes[j]!.box),
            `landscape controls ${lBoxes[i]!.id} & ${lBoxes[j]!.id} must not overlap`,
          ).toBe(false);
        }
      }

      // Capture Phone Landscape 844x390 2P Handheld screenshot
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'phone-844x390-landscape-2p.png'),
        fullPage: false,
      });

      // Switch back to 1P Starter 0 and capture clean 1P Landscape screenshot too
      await page.getByTestId('pocket-menu-btn').click();
      await page.getByTestId('starter-0').click();
      await waitFrames(page, 6);
      await expect(pSwapBtn).toBeHidden();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'phone-844x390-landscape.png'),
        fullPage: false,
      });

      // Switch back to 2P for compact iPhone SE Landscape overlap check (667x375)
      await page.getByTestId('pocket-menu-btn').click();
      await page.getByTestId('starter-2').click();
      await waitFrames(page, 5);
      await page.setViewportSize({ width: 667, height: 375 });
      await waitFrames(page, 5);
      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'phone-landscape');
      const seStage = await mustBoundingBox(page.getByTestId('stage-canvas'), 'phone-se-stage');
      const seBoxes: Array<{ id: string; box: Box }> = [];
      for (const id of lCheckIds) {
        const box = await mustBoundingBox(page.getByTestId(id), `phone-se:${id}`);
        assertBoxInViewport(box, 667, 375, `phone-se:${id}`);
        expect(boxesOverlap(box, seStage), `iPhone SE ${id} must not overlap stage`).toBe(false);
        seBoxes.push({ id, box });
      }
      for (let i = 0; i < seBoxes.length; i++) {
        for (let j = i + 1; j < seBoxes.length; j++) {
          expect(
            boxesOverlap(seBoxes[i]!.box, seBoxes[j]!.box),
            `iPhone SE controls ${seBoxes[i]!.id} & ${seBoxes[j]!.id} must not overlap`,
          ).toBe(false);
        }
      }

      // 4. Resize up to Tablet Landscape (1024x768) -> Full Studio restores cleanly
      await page.setViewportSize({ width: 1024, height: 768 });
      await waitFrames(page, 6);
      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'studio');
      await expect(page.getByTestId('stamp-btn')).toBeVisible();
      await assertLayoutGate(page, 'Phone-to-Tablet-1024x768');

      guard.assertClean();
    } finally {
      await context.close();
    }
  });

  test('20. PBJLoops Studio Launch: Fullscreen button, About/Parents modal (EN/DE, offline badge, links, JSON backup) & pbjloops.org/b print URLs', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // Top bar stays compact (<= 13 buttons) while corner dock exposes unobtrusive Fullscreen + About
    expect(await page.locator('[data-testid="top-bar"] button').count()).toBeLessThanOrEqual(13);
    await expect(page.getByTestId('fullscreen-btn')).toBeVisible();
    await expect(page.getByTestId('about-btn')).toBeVisible();

    // Entering Edit mode cleanly hides the corner dock so corner tiles remain paintable
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('studio-corner-dock')).toBeHidden();
    await page.getByTestId('play-btn').click();
    await expect(page.getByTestId('about-btn')).toBeVisible();

    // Open About / Parents modal & verify links, offline status, license, EN/DE switch, and backup export
    await page.getByTestId('about-btn').click();
    await expect(page.getByTestId('about-modal')).toBeVisible();
    await expect(page.getByTestId('about-offline-status')).toBeVisible();
    await expect(page.getByTestId('about-license-badge')).toContainText('MIT');
    await expect(page.getByTestId('about-link-studio')).toHaveAttribute('href', 'https://pbjloops.org');
    await expect(page.getByTestId('about-link-impressum')).toHaveAttribute(
      'href',
      'https://pbjloops.org/impressum',
    );
    await expect(page.getByTestId('about-link-privacy')).toHaveAttribute(
      'href',
      'https://pbjloops.org/privacy',
    );
    await expect(page.getByTestId('about-link-github')).toHaveAttribute(
      'href',
      'https://github.com/pbjloops/paperboing',
    );

    // Toggle EN -> DE live inside About modal and verify top bar syncs
    await page.getByTestId('about-lang-btn').click();
    await expect(page.getByTestId('lang-btn')).toHaveText('DE');
    await expect(page.getByTestId('about-link-privacy')).toContainText('Datenschutz');

    // 1-click JSON Export in About modal works cleanly
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('about-export-btn').click(),
    ]);
    expect(download.suggestedFilename()).toBe('paperboing-backup.json');

    await page.getByTestId('about-close-btn').click();
    await expect(page.getByTestId('about-modal')).toBeHidden();

    // Verify printable card back & A4 Fold sheet legend carry human-readable pbjloops.org/b
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.locator('#paperboing-print-sheet .print-foot-url').first()).toHaveText(
      'pbjloops.org/b',
    );
    await page.getByTestId('print-mode-a4-fold').click();
    await expect(page.locator('#paperboing-print-sheet .print-legend-url').first()).toHaveText(
      'pbjloops.org/b',
    );
    await page.getByTestId('qr-close-btn').click();

    guard.assertClean();
  });
});
