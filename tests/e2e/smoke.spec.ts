import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { SimState, StageData } from '../../src/core/types';

interface PaperBoingDebugHook {
  getState: () => SimState;
  getStage: () => StageData;
  getQrText: () => string;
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

const PRIMARY_CONTROLS = [
  'play-btn',
  'stamp-btn',
  'coop-btn',
  'qr-btn',
  'lang-btn',
  'mute-btn',
  'starter-0',
  'starter-1',
  'starter-2',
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
  expect(stats.distinct, 'Stage canvas must show rich sunlit art (multiple distinct colors)').toBeGreaterThanOrEqual(8);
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
  const regions: Array<{ id: string; box: Box }> = [];
  for (const regionId of ['top-bar', 'stage-canvas', 'rule-rack'] as const) {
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

  await assertCanvasNonBlank(page);
}

/**
 * Generates a valid, spec-compliant non-QR PNG buffer in pure Node (no external assets).
 */
function createDummyPngBuffer(width = 128, height = 128): Buffer {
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
      const off = 1 + x * 3;
      // Warm cream/sky stripes — definitely not a QR code
      row[off] = y % 16 < 8 ? 255 : 180;
      row[off + 1] = 240;
      row[off + 2] = 210;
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

async function getDebugSnapshot(page: Page): Promise<{
  status: string;
  tick: number;
  players: Array<{ x: number; y: number }>;
  twoPlayer: boolean;
  titleId: number;
  tiles: number[];
  actorsLen: number;
  rules: Array<{ subject: number; trigger: number; action: number; enabled: boolean }>;
  qrText: string;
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
      players: state.players.map((p) => ({ x: p.x, y: p.y })),
      twoPlayer: stage.twoPlayer,
      titleId: stage.titleId,
      tiles: Array.from(stage.tiles),
      actorsLen: stage.actors.length,
      rules: stage.rules.map((r) => ({ ...r })),
      qrText: api.getQrText(),
    };
  });
}

test.describe('PaperBoing Kid-Proof E2E, Offline & Visual Suite', () => {
  test('1. Desktop 1280x720: boot sunlit Play-ready, layout/hit-targets, Play -> Win -> Reset', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const guard = attachCleanSessionGuard(page);

    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await expect(page.getByTestId('stage-canvas')).toBeVisible();
    await waitFrames(page, 6);

    await assertLayoutGate(page, '1280x720-EN');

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

    // Click Reset (directly if visible, else open Stamp Bar where reset-btn may live)
    const resetBtn = page.getByTestId('reset-btn');
    if (await resetBtn.isVisible()) {
      await resetBtn.click();
    } else {
      await page.getByTestId('stamp-btn').click();
      await expect(resetBtn).toBeVisible();
      await resetBtn.click();
      await page.getByTestId('play-btn').click();
    }

    await waitFrames(page, 4);
    const restored = await getDebugSnapshot(page);
    expect(restored.status).toBe('playing');
    expect(restored.players[0]?.x ?? 99).toBeLessThan(3);

    guard.assertClean();
  });

  test('2. Desktop 1280x720: Stamp Edit & Undo, Rule Rack swap + Edit/Picker screenshot', async ({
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

    // Ensure stamp-bar never overlaps top-bar, stage-canvas, or rule-rack
    const stampBox = await mustBoundingBox(page.getByTestId('stamp-bar'), 'stamp-bar');
    const topBox = await mustBoundingBox(page.getByTestId('top-bar'), 'top-bar');
    const canvasBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'stage-canvas');
    const rackBox = await mustBoundingBox(page.getByTestId('rule-rack'), 'rule-rack');
    expect(boxesOverlap(stampBox, topBox)).toBe(false);
    expect(boxesOverlap(stampBox, canvasBox)).toBe(false);
    expect(boxesOverlap(stampBox, rackBox)).toBe(false);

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

    // Rule Rack Swap: open Action picker, verify inside viewport, capture Edit+Picker screenshot
    const initialAction = afterUndo.rules[0]?.action;
    expect(initialAction).toBeDefined();

    await page.getByTestId('rule-slot-action').click();
    const picker = page.getByTestId('rule-picker');
    const pickerBox = await mustBoundingBox(picker, 'rule-picker');
    assertBoxInViewport(pickerBox, 1280, 720, 'rule-picker');
    // Wait for picker-in CSS animation (140ms) to finish before capturing crisp visual QA screenshot
    await page.waitForTimeout(220);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'desktop-1280x720-edit.png'),
      fullPage: false,
    });

    // Click a different action option in rule-picker
    const pickerButtons = picker.locator('button');
    const optionCount = await pickerButtons.count();
    expect(optionCount).toBeGreaterThanOrEqual(2);
    // Pick an option whose index differs from initialAction (Starter 1 rule 0 action is BOING=0 -> click index 2)
    const targetIdx = initialAction === 0 ? 2 : 0;
    await pickerButtons.nth(Math.min(targetIdx, optionCount - 1)).click();
    await waitFrames(page, 3);

    const afterRuleSwap = await getDebugSnapshot(page);
    expect(afterRuleSwap.rules[0]?.action, 'Active rule action must update after picker tap').not.toBe(
      initialAction,
    );

    // Also verify Add Rule works cleanly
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

    // Open QR Modal (Print tab default)
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('qr-tab-print')).toBeVisible();
    await expect(page.getByTestId('qr-tab-scan')).toBeVisible();
    await expect(page.getByTestId('qr-print-btn')).toBeVisible();

    const gaugeText = (await page.getByTestId('qr-byte-gauge').textContent()) ?? '';
    const numMatch = gaugeText.match(/\d+/);
    expect(numMatch, `qr-byte-gauge should show numeric budget, got "${gaugeText}"`).not.toBeNull();
    const usedVal = Number(numMatch![0]);
    expect(usedVal).toBeGreaterThan(0);
    expect(usedVal).toBeLessThanOrEqual(220);

    const qrContainer = page.getByTestId('qr-svg-container');
    const qrBox = await mustBoundingBox(qrContainer, 'qr-svg-container');
    assertBoxInViewport(qrBox, 1280, 720, 'qr-svg-container');

    // Capture full-window QR modal screenshot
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

    // Upload a non-QR dummy PNG -> calm icon error feedback & active stage stays untouched!
    if (!(await page.getByTestId('qr-modal').isVisible())) {
      await page.getByTestId('qr-btn').click();
      await expect(page.getByTestId('qr-modal')).toBeVisible();
    }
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

  test('4. EN/DE layout parity (1280x720 & 1024x768) + 2P Co-Op independent controls + Tablet screenshot', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);

    // Desktop 1280x720 DE layout check
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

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

    // Tablet 1024x768 DE layout check + 2P Co-Op
    await page.setViewportSize({ width: 1024, height: 768 });
    await waitFrames(page, 4);
    await assertLayoutGate(page, '1024x768-DE');

    // Also verify Tablet EN briefly, then switch back to DE for screenshot + 2P test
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
});
