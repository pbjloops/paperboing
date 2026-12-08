import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { encodeStage } from '../../src/core/codec';
import { getStarterStage } from '../../src/core/presets';
import { ACTOR, type SimState, type StageData } from '../../src/core/types';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const AUDIT_ROOT = path.resolve(process.cwd(), 'test-results', 'audit');
const V01_GOLDEN_STARTER_0 =
  'PB1:112 O4CZC--3 J4M60Q60*Q8Y49N00812-24488676F8GW9I800A60FD00+0JPV';

function screenshotPath(projectName: string, name: string): string {
  const dir = path.join(AUDIT_ROOT, projectName);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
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

async function mustBox(locator: Locator, label: string): Promise<Box> {
  await expect(locator, `${label} must be visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} must have a bounding box`).not.toBeNull();
  return box!;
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
  expect(box.x, `${label} left edge inside viewport`).toBeGreaterThanOrEqual(-1.5);
  expect(box.y, `${label} top edge inside viewport`).toBeGreaterThanOrEqual(-1.5);
  expect(box.x + box.width, `${label} right edge inside viewport`).toBeLessThanOrEqual(vw + 1.5);
  expect(box.y + box.height, `${label} bottom edge inside viewport`).toBeLessThanOrEqual(vh + 1.5);
}

async function assertZeroHorizontalOverflow(page: Page, label: string): Promise<void> {
  const dims = await page.evaluate(() => ({
    docScrollW: document.documentElement.scrollWidth,
    bodyScrollW: document.body.scrollWidth,
    innerW: window.innerWidth,
  }));
  expect(dims.docScrollW, `${label}: doc scrollWidth <= innerWidth`).toBeLessThanOrEqual(dims.innerW + 1);
  expect(dims.bodyScrollW, `${label}: body scrollWidth <= innerWidth`).toBeLessThanOrEqual(dims.innerW + 1);
}

async function assertModalNoClipping(page: Page, modalTestId: string, label: string): Promise<void> {
  const report = await page.evaluate((tid) => {
    const modal = document.querySelector<HTMLElement>(`[data-testid="${tid}"]`);
    if (!modal) return { ok: false, reason: `Missing modal ${tid}`, issues: [] as string[] };
    const mRect = modal.getBoundingClientRect();
    const issues: string[] = [];

    if (mRect.left < -1.5 || mRect.right > window.innerWidth + 1.5) {
      issues.push(`modal horizontal out-of-viewport: [${mRect.left.toFixed(1)}, ${mRect.right.toFixed(1)}] vs vw=${window.innerWidth}`);
    }
    if (mRect.top < -1.5 || mRect.bottom > window.innerHeight + 1.5) {
      issues.push(`modal vertical out-of-viewport: [${mRect.top.toFixed(1)}, ${mRect.bottom.toFixed(1)}] vs vh=${window.innerHeight}`);
    }
    if (modal.scrollWidth > modal.clientWidth + 2) {
      issues.push(`modal internal horizontal overflow: scrollW=${modal.scrollWidth} > clientW=${modal.clientWidth}`);
    }

    const containers = modal.querySelectorAll<HTMLElement>(
      '.cardbox-header, .cardbox-tabs, .cardbox-deckbar, .cardbox-sel-group, .cardbox-filter-pills, .cardbox-deck-actions, .cardbox-item, .cardbox-item-actions, .qr-modal-header, .qr-tabs, .qr-print-modes, .qr-payload-bar, .qr-payload-toggle, .qr-ink-toggle, .qr-customizer, .qr-customizer-icons, .qr-customizer-title, .qr-print-footer, .qr-print-actions, .qr-scan-actions, .qr-a4-controls',
    );
    for (const c of containers) {
      const style = window.getComputedStyle(c);
      if (style.display === 'none' || style.display === 'contents') continue;
      const r = c.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < mRect.left - 2 || r.right > mRect.right + 2) {
        issues.push(`container .${c.className.split(' ').join('.')} clips modal [${r.left.toFixed(1)}..${r.right.toFixed(1)}] vs modal [${mRect.left.toFixed(1)}..${mRect.right.toFixed(1)}]`);
      }
      if (c.scrollWidth > c.clientWidth + 2) {
        issues.push(`container .${c.className.split(' ').join('.')} scrollWidth=${c.scrollWidth} > clientWidth=${c.clientWidth}`);
      }
    }

    const controls = modal.querySelectorAll<HTMLElement>('button, label.toy-btn, .qr-mode-btn, .qr-payload-btn, .qr-ink-btn, .cardbox-filter-pill, .qr-icon-chip');
    for (const el of controls) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < mRect.left - 2 || r.right > mRect.right + 2) {
        const id = el.dataset.testid || el.textContent?.trim().slice(0, 20) || el.className;
        issues.push(`control "${id}" extends outside modal [${r.left.toFixed(1)}..${r.right.toFixed(1)}] vs [${mRect.left.toFixed(1)}..${mRect.right.toFixed(1)}]`);
      }
    }

    return { ok: issues.length === 0, reason: '', issues };
  }, modalTestId);

  expect(report.ok, `${label}: ${report.reason} ${report.issues.join(' | ')}`).toBe(true);
}

async function isolateHostGamepads(target: BrowserContext | Page): Promise<void> {
  await target.addInitScript(() => {
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [],
    });
  });
}

async function getDebugState(page: Page): Promise<SimState> {
  return page.evaluate(() => {
    const api = (window as unknown as { __PAPERBOING__?: { getState: () => SimState } }).__PAPERBOING__;
    if (!api) throw new Error('Missing __PAPERBOING__ debug API');
    return api.getState();
  });
}

function buildQuickWinStageQr(): string {
  const s: StageData = getStarterStage(0);
  const frog1 = s.actors.find((a) => a.kind === ACTOR.FROG1);
  const crown = s.actors.find((a) => a.kind === ACTOR.CROWN);
  if (frog1 && crown) {
    crown.gx = Math.min(18, frog1.gx + 1);
    crown.gy = frog1.gy;
  }
  const enc = encodeStage(s);
  if (!enc.ok) throw new Error(`Failed to encode quick-win stage: ${enc.code}`);
  return enc.qrText;
}

test.describe('Cross-Browser Mobile & Studio Visual Bug Hunt Audit', () => {
  test('1. Dirty localStorage touch_pref=off recovery + 1P/2P Tag-Team real playtest (DE Portrait & Landscape)', async ({
    browser,
  }, testInfo) => {
    const project = testInfo.project.name;
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    await isolateHostGamepads(context);
    const page = await context.newPage();

    try {
      // Simulate real-device stale localStorage where user previously turned touch OFF + German language
      await page.addInitScript(() => {
        localStorage.setItem('paperboing_touch_pref', 'off');
        localStorage.setItem('paperboing_lang', 'de');
      });

      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 6);

      // 1P Super-Wolke (Starter 1) in DE Portrait
      await page.getByTestId('pocket-menu-btn').click();
      await page.getByTestId('starter-1').click();
      await waitFrames(page, 6);

      await assertZeroHorizontalOverflow(page, `${project} 390x844 1P`);
      await expect(page.getByTestId('touch-overlay')).toBeVisible();
      for (const id of ['touch-p1-left', 'touch-p1-right', 'touch-p1-jump']) {
        const box = await mustBox(page.getByTestId(id), `${project} 1P ${id}`);
        expect(box.width, `${id} width >= 48px`).toBeGreaterThanOrEqual(47.9);
        expect(box.height, `${id} height >= 48px`).toBeGreaterThanOrEqual(47.9);
        assertBoxInViewport(box, 390, 844, `${project} 1P ${id}`);
      }
      await page.screenshot({
        path: screenshotPath(project, '01-dirty-pref-portrait-1p-de.png'),
      });

      // Switch to 2P Stage (Starter 2) in DE Portrait -> touch MUST still work and P1:WASD/P2:Pfeile MUST be hidden!
      await page.getByTestId('pocket-menu-btn').click();
      await page.getByTestId('starter-2').click();
      await waitFrames(page, 6);

      await expect(page.getByTestId('touch-overlay')).toBeVisible();
      await expect(page.locator('.coop-hud')).toBeHidden();
      const p1LeftBox = await mustBox(page.getByTestId('touch-p1-left'), `${project} 2P left`);
      const p1SwapBtn = page.getByTestId('touch-pocket-swap');
      const swapBox = await mustBox(p1SwapBtn, `${project} 2P swap`);
      expect(swapBox.width).toBeGreaterThanOrEqual(47.9);
      expect(swapBox.height).toBeGreaterThanOrEqual(47.9);

      await page.screenshot({
        path: screenshotPath(project, '02-dirty-pref-portrait-2p-de.png'),
      });

      // Real 2P Tag-Team playtest: drive P1 left onto flat grass, settle, swap to P2, drive P2 left while P1 stays parked
      const startSnap = await getDebugState(page);
      await page.mouse.move(p1LeftBox.x + p1LeftBox.width / 2, p1LeftBox.y + p1LeftBox.height / 2);
      await page.mouse.down();
      await waitFrames(page, 12);
      await page.mouse.up();
      await waitFrames(page, 8);
      const afterP1Snap = await getDebugState(page);
      expect(afterP1Snap.players[0]!.x).toBeLessThan(startSnap.players[0]!.x - 0.15);

      await p1SwapBtn.click();
      await expect(p1SwapBtn).toHaveAttribute('data-active-player', '1');
      await page.mouse.move(p1LeftBox.x + p1LeftBox.width / 2, p1LeftBox.y + p1LeftBox.height / 2);
      await page.mouse.down();
      await waitFrames(page, 14);
      await page.mouse.up();
      const afterP2Snap = await getDebugState(page);
      expect(afterP2Snap.players[1]!.x).toBeLessThan(afterP1Snap.players[1]!.x - 0.15);
      expect(Math.abs(afterP2Snap.players[0]!.x - afterP1Snap.players[0]!.x)).toBeLessThan(0.15);

      // Rotate to 844x390 Landscape DE
      await page.setViewportSize({ width: 844, height: 390 });
      await waitFrames(page, 6);
      await assertZeroHorizontalOverflow(page, `${project} 844x390 2P`);
      await expect(page.getByTestId('touch-overlay')).toBeVisible();
      await expect(page.locator('.coop-hud')).toBeHidden();
      await expect(p1SwapBtn).toBeVisible();
      await page.screenshot({
        path: screenshotPath(project, '03-dirty-pref-landscape-2p-de.png'),
      });
    } finally {
      await context.close();
    }
  });

  test('2. CardBoxModal & QrModal mobile audit across DE/EN portrait & landscape', async ({
    browser,
  }, testInfo) => {
    const project = testInfo.project.name;
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    await isolateHostGamepads(context);
    const page = await context.newPage();

    try {
      await page.addInitScript(() => {
        localStorage.setItem('paperboing_lang', 'de');
      });
      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 5);

      // --- CardBox Empty State at 390x844 DE (auto-opens Starters when empty -> click Saved tab) ---
      await page.getByTestId('card-box-btn').click();
      await expect(page.getByTestId('card-box-modal')).toBeVisible();
      await page.getByTestId('cardbox-tab-saved').click();
      await waitFrames(page, 3);
      await page.screenshot({ path: screenshotPath(project, '04-cardbox-empty-390-de.png') });
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox empty 390 DE`);

      // Check close button is pinned top-right on same row as tabs on portrait
      const tabBox = await mustBox(page.getByTestId('cardbox-tab-saved'), 'saved tab');
      const closeBox = await mustBox(page.getByTestId('card-box-close-btn'), 'cardbox close');
      expect(Math.abs(tabBox.y - closeBox.y), 'close btn aligns with tab row top').toBeLessThanOrEqual(8);

      // Save 2 cards -> verify populated CardBox Saved grid at 390x844 DE
      await page.getByTestId('card-box-save-btn').click();
      await page.getByTestId('card-box-save-btn').click();
      await waitFrames(page, 3);
      await page.screenshot({ path: screenshotPath(project, '05-cardbox-saved-390-de.png') });
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox saved 390 DE`);

      // Starter Pack tab + Winter filter at 390x844 DE
      await page.getByTestId('cardbox-tab-starters').click();
      await waitFrames(page, 3);
      await page.screenshot({ path: screenshotPath(project, '06-cardbox-starters-390-de.png') });
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox starters 390 DE`);
      await page.getByTestId('starter-filter-winter').click();
      await waitFrames(page, 2);
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox winter 390 DE`);

      // Narrow 375x667 iPhone SE Portrait check (DE)
      await page.setViewportSize({ width: 375, height: 667 });
      await waitFrames(page, 4);
      await page.getByTestId('cardbox-tab-saved').click();
      await waitFrames(page, 3);
      await page.screenshot({ path: screenshotPath(project, '07-cardbox-saved-375-de.png') });
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox saved 375 DE`);

      // Landscape 667x375 check (DE)
      await page.setViewportSize({ width: 667, height: 375 });
      await waitFrames(page, 4);
      await page.screenshot({ path: screenshotPath(project, '08-cardbox-saved-667x375-de.png') });
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox saved 667x375 DE`);

      await page.getByTestId('card-box-close-btn').click();

      // --- QrModal Audit (Scan + Print 1x + A4 Fold + A4 9-up) at 390x844 DE ---
      await page.setViewportSize({ width: 390, height: 844 });
      await waitFrames(page, 4);
      await page.getByTestId('qr-btn').click();
      await expect(page.getByTestId('qr-modal')).toBeVisible();
      await waitFrames(page, 3);
      await page.screenshot({ path: screenshotPath(project, '09-qrmodal-scan-390-de.png') });
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal scan 390 DE`);

      // Switch to Print 1x
      await page.getByTestId('qr-tab-print').click();
      await waitFrames(page, 3);
      await page.screenshot({ path: screenshotPath(project, '10-qrmodal-print1x-390-de.png') });
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal print1x 390 DE`);

      // 4x Fold + 9x Duplex
      await page.getByTestId('print-mode-a4-fold').click();
      await waitFrames(page, 2);
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal 4x 390 DE`);
      await page.getByTestId('print-mode-a4-9up').click();
      await waitFrames(page, 2);
      await page.screenshot({ path: screenshotPath(project, '11-qrmodal-print9x-390-de.png') });
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal 9x 390 DE`);

      // Narrow 375x667 QrModal Print 1x & Scan
      await page.setViewportSize({ width: 375, height: 667 });
      await page.getByTestId('print-mode-single').click();
      await waitFrames(page, 3);
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal print1x 375 DE`);
      await page.getByTestId('qr-tab-scan').click();
      await waitFrames(page, 2);
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal scan 375 DE`);

      // Landscape 667x375 QrModal
      await page.setViewportSize({ width: 667, height: 375 });
      await waitFrames(page, 3);
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal scan 667x375 DE`);
      await page.getByTestId('qr-tab-print').click();
      await waitFrames(page, 3);
      await page.screenshot({ path: screenshotPath(project, '12-qrmodal-print1x-667x375-de.png') });
      await assertModalNoClipping(page, 'qr-modal', `${project} QrModal print1x 667x375 DE`);

      await page.getByTestId('qr-close-btn').click();

      // Switch to EN and quick-check CardBox + QrModal at 390x844
      await page.setViewportSize({ width: 390, height: 844 });
      await waitFrames(page, 3);
      await page.getByTestId('pocket-menu-btn').click();
      await page.getByTestId('lang-btn').click();
      await page.getByTestId('pocket-menu-close').click();

      await page.getByTestId('card-box-btn').click();
      await waitFrames(page, 2);
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox saved 390 EN`);
      await page.getByTestId('cardbox-tab-starters').click();
      await waitFrames(page, 2);
      await assertModalNoClipping(page, 'card-box-modal', `${project} CardBox starters 390 EN`);
      await page.getByTestId('card-box-close-btn').click();
    } finally {
      await context.close();
    }
  });

  test('3. PocketMenu, PocketRules, WinOverlay, Stage Toasts & Tablet/Desktop Regression Guard', async ({
    browser,
  }, testInfo) => {
    const project = testInfo.project.name;
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    await isolateHostGamepads(context);
    const page = await context.newPage();

    try {
      await page.addInitScript(() => {
        localStorage.setItem('paperboing_lang', 'de');
      });

      // --- PocketMenu & PocketRules Popovers across 390x844 & 667x375 ---
      await page.goto('/');
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 5);

      for (const vp of [
        { width: 390, height: 844 },
        { width: 375, height: 667 },
        { width: 667, height: 375 },
        { width: 844, height: 390 },
      ]) {
        await page.setViewportSize(vp);
        await waitFrames(page, 4);

        await page.getByTestId('pocket-menu-btn').click();
        const menuBox = await mustBox(page.getByTestId('pocket-menu-popover'), `${project} menu ${vp.width}x${vp.height}`);
        assertBoxInViewport(menuBox, vp.width, vp.height, `${project} menu ${vp.width}x${vp.height}`);
        if (vp.width === 390 || vp.width === 667) {
          await page.screenshot({
            path: screenshotPath(project, `13-pocket-menu-${vp.width}x${vp.height}-de.png`),
          });
        }
        // Open rules from PocketMenu
        await page.getByTestId('pocket-rules-btn').click();
        const rulesBox = await mustBox(page.getByTestId('pocket-rules-popover'), `${project} rules ${vp.width}x${vp.height}`);
        assertBoxInViewport(rulesBox, vp.width, vp.height, `${project} rules ${vp.width}x${vp.height}`);
        if (vp.width === 390 || vp.width === 667) {
          await page.screenshot({
            path: screenshotPath(project, `14-pocket-rules-${vp.width}x${vp.height}-de.png`),
          });
        }
        await page.getByTestId('pocket-rules-close').click();
      }

      // --- WinOverlay on Phone 375x667 & 390x844 DE ---
      const winQr = buildQuickWinStageQr();
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto(`/#${winQr}`);
      await expect(page.getByTestId('studio-board')).toBeVisible();
      await waitFrames(page, 4);

      const rightBox = await mustBox(page.getByTestId('touch-p1-right'), 'win right btn');
      await page.mouse.move(rightBox.x + rightBox.width / 2, rightBox.y + rightBox.height / 2);
      await page.mouse.down();
      await expect(page.getByTestId('win-overlay')).toBeVisible({ timeout: 5000 });
      await page.mouse.up();
      await waitFrames(page, 3);

      const stageBox = await mustBox(page.getByTestId('stage-canvas'), 'win stage 375');
      const winPillBox = await mustBox(page.locator('.win-pill'), 'win pill 375');
      assertBoxInViewport(winPillBox, 375, 667, `${project} win pill 375`);
      expect(winPillBox.width, 'win-pill fits inside stage').toBeLessThanOrEqual(stageBox.width + 1);
      await page.screenshot({ path: screenshotPath(project, '15-win-overlay-375-de.png') });

      // --- ScanSaveToast via Golden QR hash on 390x844 DE ---
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/#${V01_GOLDEN_STARTER_0}`);
      await expect(page.getByTestId('scan-save-toast')).toBeVisible();
      await waitFrames(page, 20);
      const toastBox = await mustBox(page.getByTestId('scan-save-toast'), 'scan toast 390');
      assertBoxInViewport(toastBox, 390, 844, `${project} scan toast 390`);
      await page.screenshot({ path: screenshotPath(project, '16-scan-toast-390-de.png') });

      // --- Tablet Portrait Guard (768x1024), Tablet Studio (1024x768), Desktop Studio (1280x720) ---
      await page.setViewportSize({ width: 768, height: 1024 });
      await waitFrames(page, 4);
      await expect(page.getByTestId('portrait-guard')).toBeVisible();

      await page.setViewportSize({ width: 1024, height: 768 });
      await waitFrames(page, 5);
      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'studio');
      await expect(page.getByTestId('portrait-guard')).toBeHidden();
      await assertZeroHorizontalOverflow(page, `${project} tablet 1024x768`);
      await page.screenshot({ path: screenshotPath(project, '17-tablet-1024x768-de.png') });

      await page.setViewportSize({ width: 1280, height: 720 });
      await waitFrames(page, 5);
      await expect(page.getByTestId('studio-board')).toHaveAttribute('data-layout', 'studio');
      await assertZeroHorizontalOverflow(page, `${project} desktop 1280x720`);
      await page.screenshot({ path: screenshotPath(project, '18-desktop-1280x720-de.png') });

      // Verify Tablet/Desktop layout overlap check on primary controls
      const stageRect = await mustBox(page.getByTestId('stage-canvas'), 'desktop stage');
      const topRect = await mustBox(page.getByTestId('top-bar'), 'desktop topbar');
      expect(boxesOverlap(stageRect, topRect)).toBe(false);
    } finally {
      await context.close();
    }
  });

  test('4. UI Polish Regression Guard: Packs Play Button, Saved Card Truncation, Active Pack Top Bar (iPad/Tablet/Phone Portrait & Landscape DE), Theme Popover', async ({
    browser,
  }, testInfo) => {
    const project = testInfo.project.name;

    // --- Part A: iPad / Tablet 1024x768 DE (CardBox Packs, Saved Cards, Active Pack Top Bar, Theme Popover) ---
    const tabletCtx = await browser.newContext({
      viewport: { width: 1024, height: 768 },
      hasTouch: true,
      deviceScaleFactor: 2,
    });
    await isolateHostGamepads(tabletCtx);
    const tPage = await tabletCtx.newPage();

    try {
      await tPage.addInitScript(() => {
        localStorage.setItem('paperboing_lang', 'de');
      });
      await tPage.goto('/');
      await expect(tPage.getByTestId('studio-board')).toBeVisible();
      await waitFrames(tPage, 5);

      // Open Card Box -> Save 4 distinct cards from Starter Pack so Saved tab 3-col grid is populated
      await tPage.getByTestId('card-box-btn').click();
      await expect(tPage.getByTestId('card-box-modal')).toBeVisible();
      await tPage.getByTestId('cardbox-tab-starters').click();
      for (let i = 0; i < 4; i++) {
        await tPage.getByTestId(`starter-pack-save-${i}`).click();
      }
      await tPage.getByTestId('cardbox-tab-saved').click();
      await waitFrames(tPage, 3);
      await assertModalNoClipping(tPage, 'card-box-modal', `${project} iPad 1024 CardBox Saved DE`);

      // Verify Saved Card "Spielen" button is NOT truncated and all 4 buttons stay inside each card
      const savedCardReport = await tPage.evaluate(() => {
        const issues: string[] = [];
        const items = document.querySelectorAll<HTMLElement>('.cardbox-item-saved');
        for (const item of items) {
          const itemRect = item.getBoundingClientRect();
          const loadBtn = item.querySelector<HTMLElement>('.cardbox-load-btn');
          if (loadBtn) {
            const lbl = loadBtn.querySelector<HTMLElement>('.btn-label');
            if (lbl && lbl.scrollWidth > lbl.clientWidth + 1) {
              issues.push(`load-btn label truncated: ${lbl.scrollWidth} > ${lbl.clientWidth}`);
            }
            if (loadBtn.scrollWidth > loadBtn.clientWidth + 1) {
              issues.push(`load-btn overflow: ${loadBtn.scrollWidth} > ${loadBtn.clientWidth}`);
            }
          }
          const btns = item.querySelectorAll<HTMLElement>('.cardbox-item-actions button');
          for (const b of btns) {
            const r = b.getBoundingClientRect();
            if (r.right > itemRect.right + 1 || r.left < itemRect.left - 1) {
              issues.push(`card button overflows card [${r.left.toFixed(1)}..${r.right.toFixed(1)}] vs [${itemRect.left.toFixed(1)}..${itemRect.right.toFixed(1)}]`);
            }
          }
        }
        return issues;
      });
      expect(savedCardReport, `${project} Saved Cards zero clipping/truncation`).toEqual([]);
      await tPage.screenshot({ path: screenshotPath(project, 'polish-01-ipad-cardbox-saved-de.png') });

      // Switch to Packs tab -> verify Play Pack button is well-proportioned (<= 220px, NOT a giant 550px bar!)
      await tPage.getByTestId('cardbox-tab-stacks').click();
      await waitFrames(tPage, 3);
      await assertModalNoClipping(tPage, 'card-box-modal', `${project} iPad 1024 CardBox Packs DE`);
      const packPlayBox = await mustBox(tPage.getByTestId('curated-pack-play-meadow'), 'pack play btn');
      expect(packPlayBox.width, 'Pack play button should be well-proportioned (<= 220px)').toBeLessThanOrEqual(220);
      expect(packPlayBox.width, 'Pack play button should fit label comfortably (>= 120px)').toBeGreaterThanOrEqual(120);
      await tPage.screenshot({ path: screenshotPath(project, 'polish-02-ipad-cardbox-packs-de.png') });

      // Launch Wiesen-Start (4-card Pack) -> verify top bar fits 100% inside studio-board with zero clipping
      await tPage.getByTestId('curated-pack-play-meadow').click();
      await expect(tPage.getByTestId('collection-tray')).toBeVisible();
      await waitFrames(tPage, 5);
      await assertZeroHorizontalOverflow(tPage, `${project} iPad 1024 Active Pack DE`);

      const boardBox = await mustBox(tPage.getByTestId('studio-board'), 'ipad board');
      const topBtns = await tPage.evaluate(() => {
        const bar = document.querySelector<HTMLElement>('[data-testid="top-bar"]');
        if (!bar) return [];
        return Array.from(bar.querySelectorAll<HTMLElement>('button')).map((b) => {
          const r = b.getBoundingClientRect();
          return {
            id: b.dataset.testid || b.className,
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
          };
        });
      });
      expect(topBtns.length).toBeGreaterThanOrEqual(10);
      for (const b of topBtns) {
        expect(b.x, `${project} iPad top-bar ${b.id} inside board left`).toBeGreaterThanOrEqual(boardBox.x - 1);
        expect(b.x + b.width, `${project} iPad top-bar ${b.id} inside board right`).toBeLessThanOrEqual(
          boardBox.x + boardBox.width + 1,
        );
      }
      for (let i = 0; i < topBtns.length; i++) {
        for (let j = i + 1; j < topBtns.length; j++) {
          expect(
            boxesOverlap(topBtns[i]!, topBtns[j]!),
            `${project} iPad top-bar ${topBtns[i]!.id} overlaps ${topBtns[j]!.id}`,
          ).toBe(false);
        }
      }
      await tPage.screenshot({ path: screenshotPath(project, 'polish-03-ipad-active-pack-1024-de.png') });

      // Enter Build mode -> check Theme Popover DE ("Sternennacht" zero truncation)
      await tPage.getByTestId('stamp-btn').click();
      await tPage.getByTestId('theme-btn').click();
      await expect(tPage.getByTestId('theme-popover')).toBeVisible();
      await waitFrames(tPage, 2);
      const themeTrunc = await tPage.evaluate(() => {
        const labels = document.querySelectorAll<HTMLElement>('.theme-opt-label');
        const bad: string[] = [];
        for (const l of labels) {
          if (l.scrollWidth > l.clientWidth + 1) {
            bad.push(`${l.textContent}: ${l.scrollWidth} > ${l.clientWidth}`);
          }
        }
        return bad;
      });
      expect(themeTrunc, `${project} Theme popover labels zero truncation`).toEqual([]);
      await tPage.screenshot({ path: screenshotPath(project, 'polish-04-ipad-theme-popover-de.png') });
    } finally {
      await tabletCtx.close();
    }

    // --- Part B: Phone Portrait (390x844 & 375x667) & Phone Landscape (844x390 & 667x375) with Active Pack ---
    const phoneCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    await isolateHostGamepads(phoneCtx);
    const pPage = await phoneCtx.newPage();

    try {
      await pPage.addInitScript(() => {
        localStorage.setItem('paperboing_lang', 'de');
      });
      await pPage.goto('/');
      await expect(pPage.getByTestId('studio-board')).toBeVisible();
      await waitFrames(pPage, 4);

      // Launch Wiesen-Start pack from CardBox Packs tab
      await pPage.getByTestId('card-box-btn').click();
      await pPage.getByTestId('cardbox-tab-stacks').click();
      await waitFrames(pPage, 3);
      await assertModalNoClipping(pPage, 'card-box-modal', `${project} Phone 390 CardBox Packs DE`);
      await pPage.screenshot({ path: screenshotPath(project, 'polish-05-phone-390-cardbox-packs-de.png') });
      await pPage.getByTestId('curated-pack-play-meadow').click();
      await expect(pPage.getByTestId('collection-tray')).toBeVisible();
      await waitFrames(pPage, 5);

      // Check Phone Portrait 390x844 & 375x667 top bar: zero overlap, zero clipping
      for (const vp of [
        { width: 390, height: 844 },
        { width: 375, height: 667 },
      ]) {
        await pPage.setViewportSize(vp);
        await waitFrames(pPage, 4);
        await assertZeroHorizontalOverflow(pPage, `${project} Phone ${vp.width}x${vp.height} Active Pack`);
        const bBox = await mustBox(pPage.getByTestId('studio-board'), `phone board ${vp.width}`);
        const btns = await pPage.evaluate(() => {
          const bar = document.querySelector<HTMLElement>('[data-testid="top-bar"]');
          if (!bar) return [];
          return Array.from(bar.querySelectorAll<HTMLElement>('button')).map((b) => {
            const r = b.getBoundingClientRect();
            return { id: b.dataset.testid || b.className, x: r.x, y: r.y, width: r.width, height: r.height };
          });
        });
        for (const b of btns) {
          expect(b.x, `${project} ${vp.width} ${b.id} inside board left`).toBeGreaterThanOrEqual(bBox.x - 1);
          expect(b.x + b.width, `${project} ${vp.width} ${b.id} inside board right`).toBeLessThanOrEqual(
            bBox.x + bBox.width + 1,
          );
          expect(b.height, `${project} ${vp.width} ${b.id} height >= 48px`).toBeGreaterThanOrEqual(47.9);
        }
        for (let i = 0; i < btns.length; i++) {
          for (let j = i + 1; j < btns.length; j++) {
            expect(
              boxesOverlap(btns[i]!, btns[j]!),
              `${project} ${vp.width}: ${btns[i]!.id} must not overlap ${btns[j]!.id}`,
            ).toBe(false);
          }
        }
        if (vp.width === 390) {
          await pPage.screenshot({ path: screenshotPath(project, 'polish-06-phone-390-active-pack-de.png') });
        }
      }

      // Check Phone Landscape 844x390 & 667x375 with Active Pack: left rail zero clipping & zero stage overlap!
      for (const vp of [
        { width: 844, height: 390 },
        { width: 667, height: 375 },
      ]) {
        await pPage.setViewportSize(vp);
        await waitFrames(pPage, 5);
        await assertZeroHorizontalOverflow(pPage, `${project} Phone Landscape ${vp.width}x${vp.height} Pack`);
        const bBox = await mustBox(pPage.getByTestId('studio-board'), `landscape board ${vp.width}`);
        const stageBox = await mustBox(pPage.getByTestId('stage-canvas'), `landscape stage ${vp.width}`);
        const leftBtns = await pPage.evaluate(() => {
          const left = document.querySelector<HTMLElement>('.pocket-top-left');
          if (!left) return [];
          return Array.from(left.querySelectorAll<HTMLElement>('button')).map((b) => {
            const r = b.getBoundingClientRect();
            return { id: b.dataset.testid || b.className, x: r.x, y: r.y, width: r.width, height: r.height };
          });
        });
        expect(leftBtns.length).toBe(3); // menu, collection-tray, reset
        for (const b of leftBtns) {
          expect(b.x, `${project} ${vp.width} left-rail ${b.id} inside board left`).toBeGreaterThanOrEqual(bBox.x - 1);
          expect(
            boxesOverlap(b, stageBox),
            `${project} ${vp.width} left-rail ${b.id} must NOT overlap stage-canvas`,
          ).toBe(false);
        }
        for (let i = 0; i < leftBtns.length; i++) {
          for (let j = i + 1; j < leftBtns.length; j++) {
            expect(
              boxesOverlap(leftBtns[i]!, leftBtns[j]!),
              `${project} ${vp.width} left-rail ${leftBtns[i]!.id} overlaps ${leftBtns[j]!.id}`,
            ).toBe(false);
          }
        }
        if (vp.width === 844) {
          await pPage.screenshot({ path: screenshotPath(project, 'polish-07-phone-844x390-active-pack-de.png') });
        }
      }
    } finally {
      await phoneCtx.close();
    }
  });
});
