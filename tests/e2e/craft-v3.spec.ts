import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { decodeStage, encodePack } from '../../src/core/codec';
import { getCuratedPackStages, getStarterPackStage } from '../../src/core/presets';
import { ACTOR, RULE_ACTION, RULE_TRIGGER, type SimState, type StageData } from '../../src/core/types';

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

const V3_SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results', 'screenshots', 'v3');
fs.mkdirSync(V3_SCREENSHOT_DIR, { recursive: true });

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
      expect(externalRequests, 'Zero external network requests allowed').toEqual([]);
      expect(failedRequests, 'Zero failed local requests allowed').toEqual([]);
      expect(httpErrors, 'Zero HTTP >= 400 responses allowed').toEqual([]);
      expect(consoleErrors, 'Zero console.error messages allowed').toEqual([]);
      expect(pageErrors, 'Zero uncaught pageerror exceptions allowed').toEqual([]);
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

async function isolateHostGamepads(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });
  });
}

async function getSnapshot(page: Page) {
  return page.evaluate(() => {
    const api = window.__PAPERBOING__;
    if (!api) throw new Error('window.__PAPERBOING__ missing');
    const st = api.getStage();
    const sim = api.getState();
    return {
      status: sim.status,
      coinsCollected: sim.coinsCollected,
      coinsTotal: sim.coinsTotal,
      themeId: st.themeId,
      twoPlayer: st.twoPlayer,
      locked: st.locked === true,
      tiles: Array.from(st.tiles),
      actors: st.actors.map((a) => ({ ...a })),
      rules: st.rules.map((r) => ({ ...r })),
      qrText: api.getQrText(),
      cardBoxCount: api.getCardBoxCount ? api.getCardBoxCount() : 0,
    };
  });
}

async function clickStageCell(page: Page, gx: number, gy: number): Promise<void> {
  const canvasEl = page.getByTestId('stage-canvas');
  const box = await mustBoundingBox(canvasEl, 'stage-canvas');
  const tileSize = Math.min(box.width / 16, box.height / 10);
  const offsetX = Math.floor((box.width - tileSize * 16) / 2);
  const offsetY = Math.floor((box.height - tileSize * 10) / 2);
  await canvasEl.click({
    position: {
      x: Math.round(offsetX + (gx + 0.5) * tileSize),
      y: Math.round(offsetY + (gy + 0.5) * tileSize),
    },
  });
  await waitFrames(page, 2);
}

async function assertPrimaryTopBarClean(page: Page, vw: number, vh: number, label: string): Promise<void> {
  const docOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(docOverflow, `${label}: zero horizontal overflow`).toBeLessThanOrEqual(0);

  const boxes: Array<{ id: string; box: Box }> = [];
  for (const id of PRIMARY_CONTROLS) {
    const loc = page.getByTestId(id);
    const box = await mustBoundingBox(loc, `${label}:${id}`);
    expect(box.width, `${label}:${id} width >= 48px`).toBeGreaterThanOrEqual(47.9);
    expect(box.height, `${label}:${id} height >= 48px`).toBeGreaterThanOrEqual(47.9);
    assertBoxInViewport(box, vw, vh, `${label}:${id}`);
    const truncated = await loc.evaluate((el) => {
      const style = window.getComputedStyle(el);
      if (style.overflowX === 'hidden' || style.textOverflow === 'ellipsis') {
        return el.scrollWidth > el.clientWidth + 2;
      }
      return false;
    });
    expect(truncated, `${label}:${id} must not truncate label`).toBe(false);
    boxes.push({ id, box });
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      expect(
        boxesOverlap(boxes[i]!.box, boxes[j]!.box),
        `${label}: ${boxes[i]!.id} and ${boxes[j]!.id} must not overlap`,
      ).toBe(false);
    }
  }
}

test.describe('PaperBoing v3.0 ("Craft & Glide") E2E Suite', () => {
  test.beforeEach(async ({ context }) => {
    await isolateHostGamepads(context);
  });

  test('1. Workshop Gold Build/Bauen + Mode Switch Tray + 1P Cream / 2P Violet Co-Op + Viewports (1280x720, 1024x768 EN/DE, 1180x820)', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 6);

    // Paired Play | Build inside .mode-switch-tray
    const tray = page.getByTestId('mode-switch-tray');
    await expect(tray).toBeVisible();
    const playBtn = page.getByTestId('play-btn');
    const buildBtn = page.getByTestId('stamp-btn');
    await expect(playBtn).toHaveClass(/is-mode-active/);
    await expect(buildBtn).not.toHaveClass(/is-mode-active/);
    await expect(buildBtn).toHaveClass(/toy-btn-craft/);
    await expect(buildBtn).toContainText('Build');
    await expect(playBtn).toContainText('Play');

    // Verify Workshop Gold palette & coop-btn Cream when 1P OFF -> Violet when 2P ON
    const coopBtn = page.getByTestId('coop-btn');
    await expect(coopBtn).not.toHaveClass(/is-active/);
    const coopOffBg = await coopBtn.evaluate((el) => window.getComputedStyle(el).backgroundImage);
    const buildBg = await buildBtn.evaluate((el) => window.getComputedStyle(el).backgroundImage);
    expect(buildBg, 'Build button must use Workshop Gold gradient').toContain('245, 182, 35');
    expect(coopOffBg, '1P OFF coop-btn must be Cream').toContain('255, 255, 255');

    await assertPrimaryTopBarClean(page, 1280, 720, '1280x720-Play-EN');
    await page.screenshot({
      path: path.join(V3_SCREENSHOT_DIR, 'v3-desktop-1280x720-play-en.png'),
      fullPage: false,
    });

    // Enter Build mode -> active pill flips, all 17 stamps + 4 utils fit without overflow at 1280x720
    await buildBtn.click();
    await expect(buildBtn).toHaveClass(/is-mode-active/);
    await expect(playBtn).not.toHaveClass(/is-mode-active/);
    await expect(page.getByTestId('stamp-bar')).toBeVisible();
    await waitFrames(page, 4);
    const overflow1280 = await page.evaluate(() => {
      const p = document.querySelector<HTMLElement>('.stamp-palette');
      return p ? p.scrollWidth - p.clientWidth : 999;
    });
    expect(overflow1280, '1280x720 Build stamp-palette must fit with 0 overflow').toBeLessThanOrEqual(2);
    await page.screenshot({
      path: path.join(V3_SCREENSHOT_DIR, 'v3-desktop-1280x720-build-en.png'),
      fullPage: false,
    });

    // Return to Play, enable 2P Co-Op -> coop-btn turns Violet (.is-active)
    await playBtn.click();
    await coopBtn.click();
    await waitFrames(page, 3);
    await expect(coopBtn).toHaveClass(/is-active/);
    const coopOnBg = await coopBtn.evaluate((el) => window.getComputedStyle(el).backgroundImage);
    expect(coopOnBg, '2P ON coop-btn must be Violet').toContain('129, 100, 230');
    await coopBtn.click(); // back to 1P

    // Tablet 1024x768 EN & DE (Spielen + Bauen fit cleanly!)
    await page.setViewportSize({ width: 1024, height: 768 });
    await waitFrames(page, 5);
    await assertPrimaryTopBarClean(page, 1024, 768, '1024x768-Play-EN');
    await page.screenshot({
      path: path.join(V3_SCREENSHOT_DIR, 'v3-tablet-1024x768-play-en.png'),
      fullPage: false,
    });

    await page.getByTestId('lang-btn').click();
    await waitFrames(page, 4);
    await expect(playBtn).toContainText('Spielen');
    await expect(buildBtn).toContainText('Bauen');
    await assertPrimaryTopBarClean(page, 1024, 768, '1024x768-Play-DE');
    await page.screenshot({
      path: path.join(V3_SCREENSHOT_DIR, 'v3-tablet-1024x768-play-de.png'),
      fullPage: false,
    });

    // 1180x820 iPad Landscape (switch back to EN)
    await page.getByTestId('lang-btn').click();
    await page.setViewportSize({ width: 1180, height: 820 });
    await waitFrames(page, 5);
    await assertPrimaryTopBarClean(page, 1180, 820, '1180x820-Play-EN');
    await page.screenshot({
      path: path.join(V3_SCREENSHOT_DIR, 'v3-ipad-1180x820-play-en.png'),
      fullPage: false,
    });

    guard.assertClean();
  });

  test('2. Relocated Session Play-Lock (Input Popover 1-tap ON, wiggle + calm toast, 2s-hold unlock) & QR Modal Lock Toggle', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // 1-tap Play-Lock ON inside Input popover
    await page.getByTestId('touch-toggle-btn').click();
    const lockBtn = page.getByTestId('input-play-lock-btn');
    await expect(lockBtn).toBeVisible();
    await expect(lockBtn).toHaveAttribute('data-play-locked', 'false');
    await lockBtn.click();
    await expect(lockBtn).toHaveAttribute('data-play-locked', 'true');
    await expect(page.getByTestId('stamp-btn')).toHaveClass(/is-play-locked/);
    await page.getByTestId('touch-toggle-btn').click();

    // Tapping locked Build button wiggles + shows calm toast WITHOUT entering Build
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-btn')).toHaveClass(/is-lock-wiggling/);
    await expect(page.getByTestId('stage-notice-toast')).toBeVisible();
    await expect(page.getByTestId('stamp-bar')).toBeHidden();

    // Open QR Modal while session Play-Lock is active -> qr-lock-toggle disabled & badge visible
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-lock-toggle')).toBeDisabled();
    await expect(page.getByTestId('qr-lock-badge')).toBeVisible();
    await page.getByTestId('qr-close-btn').click();

    // Reopen Input popover and hold input-play-lock-btn for 2.15s to unlock
    await page.getByTestId('touch-toggle-btn').click();
    const lockBox = await mustBoundingBox(lockBtn, 'input-play-lock-btn');
    await page.mouse.move(lockBox.x + lockBox.width / 2, lockBox.y + lockBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(2150);
    await page.mouse.up();
    await waitFrames(page, 4);

    await expect(lockBtn).toHaveAttribute('data-play-locked', 'false');
    await expect(page.getByTestId('stamp-btn')).not.toHaveClass(/is-play-locked/);
    await page.getByTestId('touch-toggle-btn').click();

    // Now test QR Modal Play-Lock / Remixable toggle (qr-lock-toggle)
    await page.getByTestId('qr-btn').click();
    const qrLockToggle = page.getByTestId('qr-lock-toggle');
    await expect(qrLockToggle).toBeEnabled();
    await expect(qrLockToggle).toHaveAttribute('aria-pressed', 'false');
    const unlockedQr = await page.getByTestId('qr-svg-container').innerHTML();

    await qrLockToggle.click();
    await waitFrames(page, 3);
    await expect(qrLockToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qr-lock-badge')).toBeVisible();
    const lockedQr = await page.getByTestId('qr-svg-container').innerHTML();
    expect(lockedQr, 'Toggling qr-lock-toggle must re-encode QR matrix').not.toBe(unlockedQr);

    const decoded = decodeStage((await getSnapshot(page)).qrText);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.stage.locked).toBe(true);
    }

    // Unlock back to Remixable cleanly
    await qrLockToggle.click();
    await expect(qrLockToggle).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('qr-close-btn').click();

    guard.assertClean();
  });

  test('3. Pure-Vector Crayon Coloring Cards (Meadow, 2P Portal Buddies, Winter Frost Slide), Hollow Outlines, Clarity Meter & @media print', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const auditCrayonModal = async (label: string, expect2p: boolean, screenshotFile: string) => {
      await page.getByTestId('qr-btn').click();
      await expect(page.getByTestId('qr-modal')).toBeVisible();
      await page.getByTestId('qr-ink-crayon').click();
      await waitFrames(page, 4);

      // 3-bar QR Clarity Meter
      const meter = page.getByTestId('qr-clarity-meter');
      await expect(meter).toBeVisible();
      await expect(meter.locator('.qr-clarity-bar')).toHaveCount(3);
      const litCount = await meter.locator('.qr-clarity-bar.is-lit').count();
      expect(litCount, `${label} clarity lit bars >= 2`).toBeGreaterThanOrEqual(2);
      expect(await meter.getAttribute('data-qr-stats')).toMatch(/\d+B · \d+\/\d+ · V\d+/);

      // Dimmed Title Stepper in Crayon mode
      await expect(page.locator('.qr-title-stepper')).toHaveClass(/is-crayon-dimmed/);

      // Inline vector Crayon SVG (zero raster <img>, zero external URLs, #FFFFFF + #1E293B strokes)
      const stageSvg = page.locator('.card-stage-svg svg.crayon-scene-svg');
      await expect(stageSvg).toBeVisible();
      expect(await page.locator('.card-stage-svg img').count()).toBe(0);
      const svgMarkup = await stageSvg.evaluate((el) => el.outerHTML);
      expect(svgMarkup).toContain('#FFFFFF');
      expect(svgMarkup).toContain('#1E293B');
      expect(svgMarkup).not.toMatch(/https?:\/\/(?!www\.w3\.org\/2000\/svg)/i);

      // True hollow outline emblem & rule strip (NO muddy grayscale filter hack)
      const emblem = page.locator('.card-title-emblem.is-crayon-outline');
      const rulePreview = page.locator('.card-rule-preview.is-crayon-outline');
      await expect(emblem).toBeVisible();
      await expect(rulePreview).toBeVisible();
      const filters = await page.evaluate(() => {
        const em = document.querySelector<HTMLElement>('.card-title-emblem.is-crayon-outline');
        const rp = document.querySelector<HTMLElement>('.card-rule-preview.is-crayon-outline');
        return {
          emFilter: em ? window.getComputedStyle(em).filter : 'missing',
          rpFilter: rp ? window.getComputedStyle(rp).filter : 'missing',
        };
      });
      expect(filters.emFilter, `${label} emblem must not use grayscale filter`).toBe('none');
      expect(filters.rpFilter, `${label} rule strip must not use grayscale filter`).toBe('none');

      if (expect2p) {
        await expect(page.locator('.trading-card-front .card-badge-2p')).toBeVisible();
        expect(svgMarkup).toContain('2P');
      } else {
        await expect(page.locator('.trading-card-front .card-badge-2p')).toHaveCount(0);
      }

      // Pure #000000-on-#FFFFFF QR backplate intact
      const qrBack = await page.getByTestId('qr-svg-container').innerHTML();
      expect(qrBack).toContain('fill="#000000"');
      expect(qrBack).toContain('fill="#FFFFFF"');
      expect(qrBack).toContain('shape-rendering="crispEdges"');

      // Capture Crayon Coloring Card modal preview screenshot
      await page.screenshot({
        path: path.join(V3_SCREENSHOT_DIR, screenshotFile),
        fullPage: false,
      });

      // Verify @media print sheet also renders inline .print-stage-svg svg.crayon-scene-svg & crisp QR back
      try {
        await page.emulateMedia({ media: 'print' });
        const printAudit = await page.evaluate(() => {
          const sheet = document.querySelector<HTMLElement>('#paperboing-print-sheet');
          const printSvg = document.querySelector<SVGElement>('.print-stage-svg svg.crayon-scene-svg');
          const qrSvg = document.querySelector<SVGElement>('.print-qr-plate svg');
          const emblemEl = document.querySelector<HTMLElement>('.print-sheet .is-crayon-outline');
          return {
            hasCrayonClass: sheet?.classList.contains('is-crayon-mode') ?? false,
            hasPrintSvg: printSvg !== null,
            emblemFilter: emblemEl ? window.getComputedStyle(emblemEl).filter : 'missing',
            qrShape: qrSvg?.getAttribute('shape-rendering') ?? '',
            qrHtml: qrSvg?.outerHTML ?? '',
          };
        });
        expect(printAudit.hasCrayonClass).toBe(true);
        expect(printAudit.hasPrintSvg).toBe(true);
        expect(printAudit.emblemFilter).toBe('none');
        expect(printAudit.qrShape).toBe('crispEdges');
        expect(printAudit.qrHtml).toContain('fill="#000000"');
        expect(printAudit.qrHtml).toContain('fill="#FFFFFF"');
      } finally {
        await page.emulateMedia({ media: 'screen' });
      }

      await page.getByTestId('qr-close-btn').click();
    };

    // 1. Meadow (Starter 0)
    await auditCrayonModal('Meadow-Starter0', false, 'v3-crayon-meadow.png');

    // 2. 2P Portal Buddies (Starter 2)
    await page.getByTestId('starter-2').click();
    await waitFrames(page, 4);
    await auditCrayonModal('2P-PortalBuddies', true, 'v3-crayon-2p-portal-buddies.png');

    // 3. Winter Frost Slide (Starter Pack #12)
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('starter-pack-grid')).toBeVisible();
    await page.getByTestId('starter-filter-winter').click();
    await page.getByTestId('starter-pack-play-12').click();
    await waitFrames(page, 4);
    await auditCrayonModal('Winter-FrostSlide', false, 'v3-crayon-winter-frost-slide.png');

    guard.assertClean();
  });

  test('4. Draft Autosave Reload + Play 6s Undo Toast + Build Redo + Blank Flat Floor + Complete Auto-Rule Assist (Portal + Chili)', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    const starter0Snap = await getSnapshot(page);

    // 1. Play-mode 6s Undo Toast after Dice Remix -> Undo restores Starter 0
    await page.getByTestId('remix-btn').click();
    await waitFrames(page, 3);
    const remixSnap = await getSnapshot(page);
    expect(remixSnap.qrText).not.toBe(starter0Snap.qrText);

    const playUndoToast = page.getByTestId('play-undo-toast');
    await expect(playUndoToast).toBeVisible();
    await page.getByTestId('play-undo-btn').click();
    await waitFrames(page, 3);
    expect((await getSnapshot(page)).qrText).toBe(starter0Snap.qrText);
    await expect(playUndoToast).toBeHidden();

    // 2. Build mode -> Theme popover -> Blank Flat Floor (undoable!) -> Undo & Redo (button + Ctrl+Shift+Z)
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeVisible();
    await page.getByTestId('theme-btn').click();
    await expect(page.getByTestId('blank-stage-btn')).toBeVisible();
    await page.getByTestId('blank-stage-btn').click();
    await waitFrames(page, 3);

    const blankSnap = await getSnapshot(page);
    expect(blankSnap.rules.length).toBe(1);
    expect(blankSnap.rules[0]!.trigger).toBe(RULE_TRIGGER.CROWN);
    expect(blankSnap.rules[0]!.action).toBe(RULE_ACTION.CONFETTI_WIN);
    expect(blankSnap.actors.length).toBe(2); // Frog1 + Crown

    // Undo restores Starter 0; Redo button restores Blank Flat Floor
    await page.getByTestId('undo-btn').click();
    await waitFrames(page, 2);
    expect((await getSnapshot(page)).qrText).toBe(starter0Snap.qrText);
    await expect(page.getByTestId('redo-btn')).toBeEnabled();
    await page.getByTestId('redo-btn').click();
    await waitFrames(page, 2);
    expect((await getSnapshot(page)).qrText).toBe(blankSnap.qrText);

    // Also verify Ctrl+Shift+Z keyboard Redo after Undo
    await page.getByTestId('undo-btn').click();
    await page.keyboard.press('Control+Shift+Z');
    await waitFrames(page, 2);
    expect((await getSnapshot(page)).qrText).toBe(blankSnap.qrText);

    // 3. Complete Auto-Rule Assist on Blank Flat Floor: Portal -> TELEPORT & Chili -> SPEED_BURST
    await page.getByTestId(`stamp-actor-${ACTOR.PORTAL_A}`).click(); // Portal
    await clickStageCell(page, 5, 7);
    const afterPortal = await getSnapshot(page);
    expect(
      afterPortal.rules.some(
        (r) => r.trigger === RULE_TRIGGER.PORTAL && r.action === RULE_ACTION.TELEPORT,
      ),
      'Stamping Portal must auto-add PORTAL -> TELEPORT rule',
    ).toBe(true);
    await expect(page.getByTestId('rule-chip-1')).toHaveClass(/is-auto-added/);
    await expect(page.getByTestId('rule-chip-1')).toHaveClass(/is-selected/);

    await page.getByTestId(`stamp-actor-${ACTOR.CHILI}`).click(); // Chili
    await clickStageCell(page, 8, 7);
    const afterChili = await getSnapshot(page);
    expect(
      afterChili.rules.some(
        (r) => r.trigger === RULE_TRIGGER.CHILI && r.action === RULE_ACTION.SPEED_BURST,
      ),
      'Stamping Chili must auto-add CHILI -> SPEED_BURST rule',
    ).toBe(true);
    await expect(page.getByTestId('rule-chip-2')).toHaveClass(/is-auto-added/);

    // 4. Draft Autosave Survival across page.reload()
    const draftRaw = await page.evaluate(() => localStorage.getItem('paperboing_draft_v1'));
    expect(draftRaw).toBe(afterChili.qrText);

    await page.reload();
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);
    const afterReload = await getSnapshot(page);
    expect(afterReload.qrText, 'Mutated stage must persist across reload via draft autosave').toBe(
      afterChili.qrText,
    );

    guard.assertClean();
  });

  test('5. Variant Mini-Bar, Rule Chip [Trigger->Action] >=48px, CardBox Smart Default & In-Place Toggle, Star HUD & Win Stars', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 4);

    // 1. Rule Chip [Trigger -> Action] icon pairs & >= 48px chip height
    const chip0 = page.getByTestId('rule-chip-0');
    const chip0Box = await mustBoundingBox(chip0, 'rule-chip-0');
    expect(chip0Box.height, 'Rule chip height must be >= 48px').toBeGreaterThanOrEqual(48);
    expect(await chip0.locator('.rule-chip-mini svg').count()).toBe(2);
    await expect(chip0.locator('.rule-chip-arrow')).toHaveText('→');

    // 2. Stamp Variant Mini-Bar (Spring, Mover, Gate)
    await page.getByTestId('stamp-btn').click();
    await expect(page.getByTestId('stamp-bar')).toBeVisible();

    await page.getByTestId(`stamp-actor-${ACTOR.SPRING}`).click(); // Spring
    const variantBar = page.getByTestId('stamp-variant-bar');
    await expect(variantBar).toBeVisible();
    await page.getByTestId('stamp-variant-spring-1').click();
    await expect(page.getByTestId(`stamp-actor-${ACTOR.SPRING}`)).toHaveAttribute('data-stamp-param', '1');

    await page.getByTestId('stamp-tile-4').click(); // Mover
    await expect(variantBar).toBeVisible();
    await page.getByTestId('stamp-variant-mover-v').click();
    await expect(page.getByTestId('stamp-tile-4')).toHaveAttribute('data-mover-axis', 'v');

    await page.getByTestId(`stamp-actor-${ACTOR.GATE}`).click(); // Gate
    await expect(variantBar).toBeVisible();
    await page.getByTestId('stamp-variant-gate-8').click();
    await expect(page.getByTestId(`stamp-actor-${ACTOR.GATE}`)).toHaveAttribute('data-stamp-param', '8');

    // 3. Star HUD pill + Win Banner Stars on Blank Flat Floor with Star (6,7)
    await page.getByTestId('theme-btn').click();
    await page.getByTestId('blank-stage-btn').click();
    await page.getByTestId(`stamp-actor-${ACTOR.STAR}`).click(); // Star
    await clickStageCell(page, 6, 7);
    await page.getByTestId('play-btn').click();
    await waitFrames(page, 4);

    const starHud = page.getByTestId('star-hud-pill');
    await expect(starHud).toBeVisible();
    await expect(starHud).toHaveText('0/1');

    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(async () => (await getSnapshot(page)).coinsCollected, { timeout: 4000, intervals: [60] })
        .toBe(1);
      await expect(starHud).toHaveText('1/1');
      await expect(starHud).toHaveClass(/is-all-stars/);

      await expect
        .poll(async () => (await getSnapshot(page)).status, { timeout: 5000, intervals: [80] })
        .toBe('won');
    } finally {
      await page.keyboard.up('ArrowRight');
    }

    await expect(page.getByTestId('win-overlay')).toBeVisible();
    const winStars = page.getByTestId('win-stars');
    await expect(winStars).toBeVisible();
    await expect(winStars).toHaveAttribute('data-earned', '1');
    await expect(winStars).toHaveAttribute('data-total', '1');
    await expect(winStars.locator('.win-star.is-earned')).toHaveCount(1);

    // 4. Card Box Smart Default + Distinct Select All + In-Place Checkbox Toggle (no thumbnail rebuild!)
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await expect(page.getByTestId('cardbox-tab-starters')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('cardbox-select-all-btn')).toBeVisible();
    await expect(page.getByTestId('starter-filter-all')).toBeVisible();

    // Switch to Saved tab, save 2 cards, close & reopen -> auto-opens Saved tab
    await page.getByTestId('cardbox-tab-saved').click();
    await page.getByTestId('card-box-save-btn').click();
    await page.getByTestId('card-box-close-btn').click();
    await page.getByTestId('starter-1').click();
    await waitFrames(page, 3);
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('cardbox-tab-saved')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('card-box-save-btn').click();
    await expect(page.locator('[data-testid^="card-box-item-"]')).toHaveCount(2);

    // Verify in-place checkbox toggle keeps exact same <img> DOM node reference & src
    await page.evaluate(() => {
      const img = document.querySelector<HTMLImageElement>('[data-testid^="card-box-item-"] img');
      (window as unknown as { __PB_IMG_REF__?: HTMLImageElement | null }).__PB_IMG_REF__ = img;
    });
    await page.locator('[data-testid^="card-box-select-"]').first().click();
    const sameImgRef = await page.evaluate(() => {
      const img = document.querySelector<HTMLImageElement>('[data-testid^="card-box-item-"] img');
      return img !== null && img === (window as unknown as { __PB_IMG_REF__?: HTMLImageElement | null }).__PB_IMG_REF__;
    });
    expect(sameImgRef, 'Checkbox toggle must patch DOM in-place without rebuilding card <img>').toBe(true);
    await expect(page.locator('.cardbox-check-box.is-selected')).toHaveCount(1);

    // Distinct cardbox-select-all-btn toggles all 2 cards
    await page.getByTestId('cardbox-select-all-btn').click();
    await expect(page.locator('.cardbox-check-box.is-selected')).toHaveCount(2);
    await page.getByTestId('card-box-close-btn').click();

    // 5. Missing-Goal Warning in QR Modal (erase Crown -> open QR modal -> qr-stage-warn)
    await page.getByTestId('stamp-btn').click();
    await page.getByTestId('theme-btn').click();
    await page.getByTestId('blank-stage-btn').click();
    await page.getByTestId('stamp-eraser').click();
    await clickStageCell(page, 13, 7); // erase Crown
    await page.getByTestId('qr-btn').click();
    await expect(page.getByTestId('qr-stage-warn')).toBeVisible();
    await page.getByTestId('qr-close-btn').click();

    guard.assertClean();
  });

  test('6. Phone Portrait (390x844) Live 3-Span Active-Rule Strip & Phone Landscape (844x390)', async ({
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

      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'phone-portrait');
      const liveRule = page.getByTestId('pocket-live-rule');
      await expect(liveRule).toBeVisible();
      await expect(liveRule.locator('.pocket-live-slot')).toHaveCount(3);

      const stageBox = await mustBoundingBox(page.getByTestId('stage-canvas'), 'phone-stage');
      const stripBox = await mustBoundingBox(page.getByTestId('pocket-rule-strip'), 'phone-strip');
      const liveBox = await mustBoundingBox(liveRule, 'pocket-live-rule');
      const jumpBox = await mustBoundingBox(page.getByTestId('touch-p1-jump'), 'phone-jump');

      assertBoxInViewport(liveBox, 390, 844, 'pocket-live-rule');
      expect(boxesOverlap(liveBox, stageBox)).toBe(false);
      expect(boxesOverlap(liveBox, stripBox)).toBe(false);
      expect(boxesOverlap(liveBox, jumpBox)).toBe(false);
      expect(liveBox.height, 'pocket-live-rule should fill the middle gap cleanly').toBeGreaterThanOrEqual(48);

      await page.screenshot({
        path: path.join(V3_SCREENSHOT_DIR, 'v3-phone-390x844-portrait.png'),
        fullPage: false,
      });

      // Phone Landscape 844x390
      await page.setViewportSize({ width: 844, height: 390 });
      await waitFrames(page, 6);
      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'phone-landscape');
      const docOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(docOverflow).toBeLessThanOrEqual(0);

      await page.screenshot({
        path: path.join(V3_SCREENSHOT_DIR, 'v3-phone-844x390-landscape.png'),
        fullPage: false,
      });

      guard.assertClean();
    } finally {
      await context.close();
    }
  });

  test('7. Strict 1P/2P Random Flow, Saved Map Collections & Top-Left Collection Tray', async ({
    page,
  }) => {
    const guard = attachCleanSessionGuard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 6);

    // 1. Strict 1P random map flow: clicking Surprise Remix while 1P stays 1P with zero Buddy/Both-Frogs rules
    for (let i = 0; i < 4; i += 1) {
      await page.getByTestId('remix-btn').click();
      await waitFrames(page, 3);
      const info = await page.evaluate(() => {
        const api = (
          window as Window & {
            __PAPERBOING__?: {
              getStage: () => {
                twoPlayer: boolean;
                rules: Array<{ subject: number; trigger: number }>;
              };
            };
          }
        ).__PAPERBOING__;
        const st = api?.getStage();
        return {
          twoPlayer: st?.twoPlayer ?? null,
          hasBuddyRule: st?.rules.some((r) => r.trigger === 7) ?? false,
          hasBothRule: st?.rules.some((r) => r.subject === 1) ?? false,
        };
      });
      expect(info.twoPlayer).toBe(false);
      expect(info.hasBuddyRule).toBe(false);
      expect(info.hasBothRule).toBe(false);
    }

    // 2. Strict 2P random map flow: toggle 2P ON -> clicking Surprise Remix stays 2P with Both-Frogs + Buddy rules
    await page.getByTestId('coop-btn').click();
    await waitFrames(page, 3);
    for (let i = 0; i < 4; i += 1) {
      await page.getByTestId('remix-btn').click();
      await waitFrames(page, 3);
      const info = await page.evaluate(() => {
        const api = (
          window as Window & {
            __PAPERBOING__?: {
              getStage: () => {
                twoPlayer: boolean;
                rules: Array<{ subject: number; trigger: number }>;
              };
            };
          }
        ).__PAPERBOING__;
        const st = api?.getStage();
        return {
          twoPlayer: st?.twoPlayer ?? null,
          hasBuddyRule: st?.rules.some((r) => r.trigger === 7) ?? false,
          hasBothRule: st?.rules.some((r) => r.subject === 1) ?? false,
        };
      });
      expect(info.twoPlayer).toBe(true);
      expect(info.hasBuddyRule).toBe(true);
      expect(info.hasBothRule).toBe(true);
    }

    // Load Winter 2P (Sled Buddies, starter pack #15) to screenshot seamless edge bleed + clean P2 winter hat
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await page.getByTestId('cardbox-tab-starters').click();
    await page.getByTestId('starter-pack-play-15').click();
    await expect(page.getByTestId('card-box-modal')).toBeHidden();
    await waitFrames(page, 8);
    await page.screenshot({
      path: path.join(V3_SCREENSHOT_DIR, 'v3-desktop-1280x720-winter-2p-edges-hats.png'),
      fullPage: false,
    });

    // 3. Build & Save a 2-map Collection from Starter Pack (Frost Slide #12 + Spring Crown #0)
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await page.getByTestId('cardbox-tab-starters').click();

    await expect(page.getByTestId('card-box-play-stack-btn')).toBeDisabled();
    await expect(page.getByTestId('card-box-save-stack-btn')).toBeDisabled();

    await page.getByTestId('starter-pack-select-12').click();
    await expect(page.getByTestId('starter-pack-select-12')).toContainText('1');
    await page.getByTestId('starter-pack-select-0').click();
    await expect(page.getByTestId('starter-pack-select-0')).toContainText('2');

    await expect(page.getByTestId('card-box-play-stack-btn')).toBeEnabled();
    await expect(page.getByTestId('card-box-save-stack-btn')).toBeEnabled();

    await page.getByTestId('card-box-save-stack-btn').click();
    await expect(page.getByTestId('cardbox-tab-stacks')).toContainText('1/8');

    // Switch to Packs tab, verify saved collection appears, cycle its icon, and reload to verify persistence
    await page.getByTestId('cardbox-tab-stacks').click();
    await expect(page.getByTestId('stacks-grid')).toBeVisible();
    const stackCard = page.locator('[data-testid^="stack-card-"]').first();
    await expect(stackCard).toBeVisible();
    await stackCard.locator('[data-testid^="stack-icon-"]').click();

    await page.reload();
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await waitFrames(page, 6);

    // Reopen Card Box -> Packs tab -> Play Pack!
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await page.getByTestId('cardbox-tab-stacks').click();
    await page.locator('[data-testid^="stack-play-"]').first().click();
    await expect(page.getByTestId('card-box-modal')).toBeHidden();
    await waitFrames(page, 6);

    // 4. Verify top-left starter tray is replaced by the Collection Tray!
    await expect(page.getByTestId('collection-tray')).toBeVisible();
    await expect(page.getByTestId('starter-0')).toHaveCount(0);
    await expect(page.getByTestId('remix-btn')).toHaveCount(0);
    await expect(page.getByTestId('collection-level-0')).toHaveClass(/is-col-active/);
    await expect(page.getByTestId('collection-level-1')).toBeVisible();

    await page.screenshot({
      path: path.join(V3_SCREENSHOT_DIR, 'v3-desktop-1280x720-collection-tray.png'),
      fullPage: false,
    });

    // Check zero overflow at 1024x768 with Collection Tray active
    await page.setViewportSize({ width: 1024, height: 768 });
    await waitFrames(page, 6);
    const topBarOverflow = await page.evaluate(() => {
      const tb = document.querySelector('[data-testid="top-bar"]');
      return tb ? tb.scrollWidth - tb.clientWidth : 999;
    });
    expect(topBarOverflow).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 4);

    // 5. Beat Level 1 (Frost Slide) -> verify beaten badge & Next (2/2) advances to Level 2 (Spring Crown)
    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(
          async () => page.getByTestId('win-overlay').isVisible().catch(() => false),
          { timeout: 6500, intervals: [100] },
        )
        .toBe(true);
    } finally {
      await page.keyboard.up('ArrowRight');
    }

    await expect(page.getByTestId('collection-level-0')).toHaveClass(/is-col-beaten/);
    await expect(page.getByTestId('win-collection-badge')).toContainText('1 / 2');
    await expect(page.getByTestId('win-next-btn')).toContainText('2/2');

    // Advance to Level 2
    await page.getByTestId('win-next-btn').click();
    await waitFrames(page, 6);
    await expect(page.getByTestId('collection-level-1')).toHaveClass(/is-col-active/);

    // Exit Pack -> restores normal [1] [2] [3] [Dice] starter tray
    await page.getByTestId('collection-exit-btn').click();
    await waitFrames(page, 4);
    await expect(page.getByTestId('collection-tray')).toHaveCount(0);
    await expect(page.getByTestId('starter-0')).toBeVisible();
    await expect(page.getByTestId('remix-btn')).toBeVisible();

    guard.assertClean();
  });

  test('Adventure Packs, inline Pack Editor, Single-QR Pack Share (PBP1:), #PBP1: hash import, and out-of-order completion', async ({
    page,
    baseURL,
  }) => {
    const guard = attachCleanSessionGuard(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(baseURL!, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('studio-board')).toBeVisible();

    // 1. Built-in Adventure Packs appear on day 1 in Packs tab & launch cleanly
    await page.getByTestId('card-box-btn').click();
    await expect(page.getByTestId('card-box-modal')).toBeVisible();
    await page.getByTestId('cardbox-tab-stacks').click();
    await expect(page.getByTestId('curated-packs-grid')).toBeVisible();
    await expect(page.getByTestId('curated-pack-card-meadow')).toBeVisible();
    await expect(page.getByTestId('curated-pack-card-winter')).toBeVisible();

    await page.getByTestId('curated-pack-play-meadow').click();
    await expect(page.getByTestId('card-box-modal')).toBeHidden();
    await expect(page.getByTestId('collection-tray')).toBeVisible();
    await expect(page.getByTestId('collection-level-0')).toHaveClass(/is-col-active/);

    // 2. Out-of-order completion check: build a 2-map pack [Spring Crown #0, Frost Slide #12], jump to level 2 & beat it -> must NOT say Pack Complete!
    await page.getByTestId('collection-exit-btn').click();
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('cardbox-tab-starters').click();
    await page.getByTestId('starter-pack-select-0').click();
    await page.getByTestId('starter-pack-select-12').click();
    await page.getByTestId('card-box-save-stack-btn').click();

    await page.getByTestId('cardbox-tab-stacks').click();
    const stackCard = page.locator('[data-testid^="stack-card-"]').first();
    await expect(stackCard).toBeVisible();
    const stackTestId = await stackCard.getAttribute('data-testid');
    const colId = stackTestId!.replace('stack-card-', '');

    // Inline Pack Editor: cycle title + reorder map 0 right -> persist across reload
    await page.getByTestId(`stack-edit-${colId}`).click();
    await expect(page.getByTestId(`stack-editor-${colId}`)).toBeVisible();
    const titleBefore = await stackCard.locator('.cardbox-stack-title').textContent();
    await page.getByTestId(`stack-title-next-${colId}`).click();
    const titleAfter = await stackCard.locator('.cardbox-stack-title').textContent();
    expect(titleAfter).not.toBe(titleBefore);

    await page.getByTestId(`stack-move-right-${colId}-0`).click();
    await page.reload();
    await expect(page.getByTestId('studio-board')).toBeVisible();

    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('cardbox-tab-stacks').click();
    await expect(page.locator(`[data-testid="stack-card-${colId}"] .cardbox-stack-title`)).toHaveText(titleAfter!);

    // 3. Open Pack QR Modal -> verify crisp PBP1: QR SVG, Copy Link & Print Cover sheet
    await page.getByTestId(`stack-qr-${colId}`).click();
    await expect(page.getByTestId('qr-modal')).toBeVisible();
    await expect(page.getByTestId('pack-qr-svg')).toBeVisible();
    const svgHtml = await page.getByTestId('pack-qr-svg').innerHTML();
    expect(svgHtml).toContain('<svg');
    expect(svgHtml).toContain('#000000');

    // Stub window.print so Print Cover populates the print sheet cleanly without blocking
    await page.evaluate(() => {
      window.print = () => {};
    });
    await page.getByTestId('pack-print-cover-btn').click();
    await expect(page.getByTestId('print-pack-cover-page')).toBeAttached();
    const coverHtml = await page.getByTestId('print-pack-cover-page').innerHTML();
    expect(coverHtml).toContain('print-pack-qr-plate');

    await page.getByTestId('qr-close-btn').click();
    await expect(page.getByTestId('qr-modal')).toBeHidden();

    // 4. Out-of-order completion test: after swap, index 0 = Frost Slide (#12), index 1 = Spring Crown (#0).
    // Jump directly to index 1 (Spring Crown) or beat index 0 (Frost Slide) -> let's jump to index 1 and NOT beat index 0!
    // Wait: Frost Slide is easiest (just hold ArrowRight 1.5s), so swap back or test index 1 (Frost Slide if unswapped) —
    // Here index 0 is Frost Slide and index 1 is Spring Crown. Let's open Meadow Pack (4 levels) or play this 2-pack:
    // Start at index 1, beat index 1? Or start Meadow Pack at level 4? No, Meadow #0 is index 0, #4 is index 3 (Star Park: just hold ArrowRight!).
    // Let's launch Meadow Pack by clicking its 4th mini-thumb (Star Park, holds ArrowRight -> wins!), verifying Next Map appears (NOT Pack Complete)!
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('cardbox-tab-stacks').click();
    await page.getByTestId('curated-pack-mini-meadow-3').click();
    await expect(page.getByTestId('card-box-modal')).toBeHidden();
    await expect(page.getByTestId('collection-level-3')).toHaveClass(/is-col-active/);

    await page.getByTestId('stage-canvas').click({ position: { x: 40, y: 40 } });
    await page.keyboard.down('ArrowRight');
    try {
      await expect
        .poll(
          async () => page.getByTestId('win-overlay').isVisible().catch(() => false),
          { timeout: 6500, intervals: [100] },
        )
        .toBe(true);
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    // Must NOT show Pack Complete when levels 0..2 are unbeaten — must offer Next Map to 1/4!
    await expect(page.getByTestId('win-next-btn')).toBeVisible();
    await expect(page.getByTestId('win-next-btn')).toContainText('1/4');
    await expect(page.getByTestId('win-replay-pack-btn')).toHaveCount(0);

    // 5. #PBP1:... URL Hash Boot auto-imports a whole pack + shows Save Pack toast
    const packStages = [getStarterPackStage(1), getStarterPackStage(4)];
    const packEnc = encodePack({ iconId: 5, titleId: 10, stages: packStages });
    expect(packEnc.ok).toBe(true);
    if (!packEnc.ok) return;

    await page.goto(`${baseURL!}#${packEnc.qrText}`, { waitUntil: 'networkidle' });
    await expect(page.getByTestId('studio-board')).toBeVisible();
    await expect(page.getByTestId('collection-tray')).toBeVisible();
    await expect(page.getByTestId('collection-level-0')).toHaveClass(/is-col-active/);
    await expect(page.getByTestId('scan-save-pack-btn')).toBeVisible();

    await page.getByTestId('scan-save-pack-btn').click();
    await page.getByTestId('card-box-btn').click();
    await page.getByTestId('cardbox-tab-stacks').click();
    await expect(page.getByTestId('cardbox-tab-stacks')).toContainText('2/8');
    await page.getByTestId('card-box-close-btn').click();

    // 6. Zero overflow at 1024x768 during collection run
    await page.setViewportSize({ width: 1024, height: 768 });
    await waitFrames(page, 4);
    const overflow1024 = await page.evaluate(() => {
      const tb = document.querySelector('[data-testid="top-bar"]');
      return tb ? tb.scrollWidth - tb.clientWidth : 999;
    });
    expect(overflow1024).toBeLessThanOrEqual(0);

    expect(getCuratedPackStages('meadow').length).toBe(4);
    guard.assertClean();
  });
});
