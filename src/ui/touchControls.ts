/**
 * Tactile Multi-Touch Controls for PaperBoing (Zero-Occlusion `.play-dock` Host).
 *
 * - Mounted inside `.play-dock` below `.stage-canvas` for 0px stage occlusion.
 * - 1P mode: Left frosted cream D-pad capsule + right emerald circular Jump button.
 * - 2P mode: Split-screen couch co-op — P1 emerald cluster on the left,
 *            P2 teal cluster on the right (`[◀][▶][▲]` default, CSS-mirrorable to `[▲][◀][▶]`).
 * - Hybrid Gamepad+Touch (`auto` mode): hides only the pad-owned cluster via `.is-pad-hidden`
 *   and clears its active pointers, hiding the dock entirely when all active players use gamepads.
 * - Supports simultaneous multi-finger input (4-finger 2P co-op), smooth thumb sliding between
 *   Left/Right of the same player, and zero stuck keys.
 */

import { INPUT } from '../core/types';

export type TouchPref = 'auto' | 'on' | 'off';

/**
 * Smartphone Pocket Player viewport detector:
 * - Portrait phones: width <= 600px (tablets start at 768px portrait)
 * - Landscape phones: height <= 500px && width <= 960px (excludes tablets & laptops)
 */
export function isPhonePocketViewport(width: number, height: number): boolean {
  if (width <= 0 || height <= 0) return false;
  if (width <= 600) return true;
  if (height <= 500 && width <= 960) return true;
  return false;
}

export interface TouchGamepadMask {
  p1HasPad: boolean;
  p2HasPad: boolean;
}

export interface TouchControlsOptions {
  onChange: (p1Bits: number, p2Bits: number) => void;
  onPocketPlayerChange?: (activePlayer: 0 | 1) => void;
}

interface ButtonSpec {
  testId: string;
  player: 0 | 1;
  bit: number;
  className: string;
  ariaLabel: string;
  iconSvg: string;
  isDirection: boolean;
}

interface ActivePointer {
  player: 0 | 1;
  bit: number;
  btnEl: HTMLElement;
}

interface CachedRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  midX: number;
}

interface CachedDpadZone {
  dpad: CachedRect;
  leftBtn: CachedRect | null;
  rightBtn: CachedRect | null;
  leftEl: HTMLButtonElement;
  rightEl: HTMLButtonElement;
}

function readElementRect(el: HTMLElement): CachedRect | null {
  if (typeof el.getBoundingClientRect !== 'function') return null;
  const r = el.getBoundingClientRect();
  if (!r || r.width <= 0 || r.height <= 0) return null;
  return {
    left: r.left,
    right: r.left + r.width,
    top: r.top,
    bottom: r.top + r.height,
    midX: r.left + r.width / 2,
  };
}

const TOUCH_PREF_STORAGE_KEY = 'paperboing_touch_pref';
const P2_MIRROR_STORAGE_KEY = 'paperboing_p2_mirror';

const SVG_CHEVRON_LEFT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true" focusable="false">' +
  '<path d="M21 7.5 L10.5 16 L21 24.5 Z" fill="#24303F" stroke="#24303F" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>' +
  '</svg>';

const SVG_CHEVRON_RIGHT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true" focusable="false">' +
  '<path d="M11 7.5 L21.5 16 L11 24.5 Z" fill="#24303F" stroke="#24303F" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>' +
  '</svg>';

const SVG_CHEVRON_UP =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true" focusable="false">' +
  '<path d="M7.5 20.5 L16 10 L24.5 20.5 Z" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>' +
  '</svg>';

const SVG_FROG_P1 =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
  '<circle cx="15" cy="17" r="6.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.6"/>' +
  '<circle cx="33" cy="17" r="6.2" fill="#39C05E" stroke="#1B4332" stroke-width="2.6"/>' +
  '<ellipse cx="24" cy="28" rx="15" ry="11.5" fill="#39C05E" stroke="#1B4332" stroke-width="2.6"/>' +
  '<ellipse cx="24" cy="32" rx="10.2" ry="5.6" fill="#FFF6D6"/>' +
  '<circle cx="15" cy="17" r="3.5" fill="#FFFFFF"/>' +
  '<circle cx="33" cy="17" r="3.5" fill="#FFFFFF"/>' +
  '<circle cx="15.8" cy="17.2" r="2" fill="#1B4332"/>' +
  '<circle cx="32.2" cy="17.2" r="2" fill="#1B4332"/>' +
  '<path d="M17.5 29C19.6 32 28.4 32 30.5 29" stroke="#1B4332" stroke-width="2.5"/>' +
  '</svg>';

const SVG_FROG_P2 =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
  '<circle cx="15" cy="17" r="6.2" fill="#29B6C9" stroke="#144A54" stroke-width="2.6"/>' +
  '<circle cx="33" cy="17" r="6.2" fill="#29B6C9" stroke="#144A54" stroke-width="2.6"/>' +
  '<ellipse cx="24" cy="28" rx="15" ry="11.5" fill="#29B6C9" stroke="#144A54" stroke-width="2.6"/>' +
  '<ellipse cx="24" cy="32" rx="10.2" ry="5.6" fill="#FFF8DE"/>' +
  '<circle cx="15" cy="17" r="3.5" fill="#FFFFFF"/>' +
  '<circle cx="33" cy="17" r="3.5" fill="#FFFFFF"/>' +
  '<circle cx="15.8" cy="17.2" r="2" fill="#144A54"/>' +
  '<circle cx="32.2" cy="17.2" r="2" fill="#144A54"/>' +
  '<path d="M17.5 29C19.6 32 28.4 32 30.5 29" stroke="#144A54" stroke-width="2.5"/>' +
  '</svg>';

const P1_DIR_SPECS: readonly [ButtonSpec, ButtonSpec] = [
  {
    testId: 'touch-p1-left',
    player: 0,
    bit: INPUT.LEFT,
    className: 'touch-btn touch-dir touch-dir-p1 touch-left',
    ariaLabel: 'Player 1 Left',
    iconSvg: SVG_CHEVRON_LEFT,
    isDirection: true,
  },
  {
    testId: 'touch-p1-right',
    player: 0,
    bit: INPUT.RIGHT,
    className: 'touch-btn touch-dir touch-dir-p1 touch-right',
    ariaLabel: 'Player 1 Right',
    iconSvg: SVG_CHEVRON_RIGHT,
    isDirection: true,
  },
];

const P1_JUMP_SPEC: ButtonSpec = {
  testId: 'touch-p1-jump',
  player: 0,
  bit: INPUT.JUMP,
  className: 'touch-btn touch-jump touch-jump-p1',
  ariaLabel: 'Player 1 Jump',
  iconSvg: SVG_CHEVRON_UP,
  isDirection: false,
};

const P2_JUMP_SPEC: ButtonSpec = {
  testId: 'touch-p2-jump',
  player: 1,
  bit: INPUT.JUMP,
  className: 'touch-btn touch-jump touch-jump-p2',
  ariaLabel: 'Player 2 Jump',
  iconSvg: SVG_CHEVRON_UP,
  isDirection: false,
};

const P2_DIR_SPECS: readonly [ButtonSpec, ButtonSpec] = [
  {
    testId: 'touch-p2-left',
    player: 1,
    bit: INPUT.LEFT,
    className: 'touch-btn touch-dir touch-dir-p2 touch-left',
    ariaLabel: 'Player 2 Left',
    iconSvg: SVG_CHEVRON_LEFT,
    isDirection: true,
  },
  {
    testId: 'touch-p2-right',
    player: 1,
    bit: INPUT.RIGHT,
    className: 'touch-btn touch-dir touch-dir-p2 touch-right',
    ariaLabel: 'Player 2 Right',
    iconSvg: SVG_CHEVRON_RIGHT,
    isDirection: true,
  },
];

function readStoredPref(): TouchPref {
  try {
    if (typeof localStorage === 'undefined') return 'auto';
    const raw = localStorage.getItem(TOUCH_PREF_STORAGE_KEY);
    if (raw === 'on' || raw === 'off') return raw;
  } catch {
    // Private browsing or blocked storage — fall back to auto detection
  }
  return 'auto';
}

function writeStoredPref(pref: TouchPref): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (pref === 'auto') {
      localStorage.removeItem(TOUCH_PREF_STORAGE_KEY);
    } else {
      localStorage.setItem(TOUCH_PREF_STORAGE_KEY, pref);
    }
  } catch {
    // Ignore storage write failures (Safari Private Mode / quota)
  }
}

function readStoredP2Mirror(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(P2_MIRROR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeStoredP2Mirror(mirrored: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(P2_MIRROR_STORAGE_KEY, mirrored ? '1' : '0');
    }
  } catch {
    // Ignore storage write failures (Safari Private Mode / quota)
  }
}

export class TouchControls {
  private readonly options: TouchControlsOptions;
  private readonly overlayEl: HTMLDivElement;
  private clusterP1El!: HTMLDivElement;
  private clusterP2El!: HTMLDivElement;
  private swapBtnEl!: HTMLButtonElement;
  private swapIconEl!: HTMLSpanElement;
  private swapTagEl!: HTMLSpanElement;
  private readonly buttons: HTMLButtonElement[] = [];
  private readonly btnMeta = new Map<HTMLElement, { player: 0 | 1; bit: number; isDirection: boolean }>();
  private readonly dpadMeta = new Map<
    HTMLElement,
    { player: 0 | 1; left: HTMLButtonElement; right: HTMLButtonElement }
  >();
  private readonly dpadByPlayer = new Map<
    0 | 1,
    { dpadEl: HTMLElement; left: HTMLButtonElement; right: HTMLButtonElement }
  >();
  private readonly cachedDpadZones = new Map<0 | 1, CachedDpadZone | null>();
  private readonly activePointers = new Map<number, ActivePointer>();

  private pref: TouchPref;
  private p2Mirrored: boolean;
  private visible = false;
  private twoPlayer = false;
  private phonePocket = false;
  private pocketActivePlayer: 0 | 1 = 0;
  private p1HasPad = false;
  private p2HasPad = false;
  private lastP1 = 0;
  private lastP2 = 0;
  private destroyed = false;

  private readonly onPointerDownBound: (e: Event) => void;
  private readonly onPointerMoveBound: (e: Event) => void;
  private readonly onPointerReleaseBound: (e: Event) => void;
  private readonly onContextMenuBound: (e: Event) => void;
  private readonly onSwapClickBound: (e: Event) => void;
  private readonly onWindowBlurBound: () => void;
  private readonly onWindowResizeBound: () => void;
  private readonly onOrientationChangeBound: () => void;
  private readonly onWindowPointerReleaseBound: (e: Event) => void;
  private readonly onVisibilityChangeBound: () => void;

  constructor(host: HTMLElement, options: TouchControlsOptions) {
    this.options = options;
    this.pref = readStoredPref();
    this.p2Mirrored = readStoredP2Mirror();

    this.onPointerDownBound = (e) => this.handlePointerDown(e as PointerEvent);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e as PointerEvent);
    this.onPointerReleaseBound = (e) => this.handlePointerRelease(e as PointerEvent);
    this.onContextMenuBound = (e) => {
      e.preventDefault();
    };
    this.onSwapClickBound = (e) => {
      if (typeof e.stopPropagation === 'function') {
        e.stopPropagation();
      }
      if (this.destroyed || !this.isDockVisible()) return;
      this.togglePocketActivePlayer();
    };
    this.onWindowBlurBound = () => this.clear();
    this.onWindowResizeBound = () => this.refreshAllDpadRects();
    this.onOrientationChangeBound = () => {
      this.clear();
      this.invalidateDpadRects();
    };
    this.onWindowPointerReleaseBound = (e) => this.handlePointerRelease(e as PointerEvent);
    this.onVisibilityChangeBound = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.clear();
      }
    };

    this.overlayEl = this.buildOverlay();
    host.appendChild(this.overlayEl);

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('blur', this.onWindowBlurBound);
      window.addEventListener('resize', this.onWindowResizeBound);
      window.addEventListener('orientationchange', this.onOrientationChangeBound);
      window.addEventListener('pointerup', this.onWindowPointerReleaseBound);
      window.addEventListener('pointercancel', this.onWindowPointerReleaseBound);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    }

    this.syncDom();
  }

  public isTouchDevice(): boolean {
    try {
      const coarse =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      const touchPoints =
        typeof navigator !== 'undefined' &&
        typeof navigator.maxTouchPoints === 'number' &&
        navigator.maxTouchPoints > 0;
      return Boolean(coarse || touchPoints);
    } catch {
      return false;
    }
  }

  public getPref(): TouchPref {
    return this.pref;
  }

  public setPref(pref: TouchPref): void {
    const next: TouchPref = pref === 'on' || pref === 'off' ? pref : 'auto';
    this.pref = next;
    writeStoredPref(next);
    this.clear();
    this.syncDom();
  }

  public isEnabled(): boolean {
    if (this.phonePocket) return true;
    if (this.pref === 'on') return true;
    if (this.pref === 'off') return false;
    return this.isTouchDevice();
  }

  public setPhonePocket(active: boolean): void {
    const next = Boolean(active);
    if (this.phonePocket !== next) {
      this.clear();
      this.phonePocket = next;
      if (!next) {
        this.pocketActivePlayer = 0;
      }
      this.syncDom();
    }
  }

  public getPocketActivePlayer(): 0 | 1 {
    return this.pocketActivePlayer;
  }

  public resetPocketActivePlayer(): void {
    if (this.pocketActivePlayer !== 0) {
      this.clear();
      this.pocketActivePlayer = 0;
      this.syncDom();
    }
  }

  public togglePocketActivePlayer(): 0 | 1 {
    if (!this.phonePocket || !this.twoPlayer) {
      return 0;
    }
    this.clear();
    this.pocketActivePlayer = this.pocketActivePlayer === 0 ? 1 : 0;
    this.syncDom();
    this.options.onPocketPlayerChange?.(this.pocketActivePlayer);
    return this.pocketActivePlayer;
  }

  public setSwapLabel(label: string): void {
    if (!this.swapBtnEl) return;
    this.swapBtnEl.setAttribute('aria-label', label);
    this.swapBtnEl.title = label;
  }

  public toggleEnabled(): boolean {
    const nextEnabled = !this.isEnabled();
    this.pref = nextEnabled ? 'on' : 'off';
    writeStoredPref(this.pref);
    this.clear();
    this.syncDom();
    return this.isEnabled();
  }

  public getP2Mirrored(): boolean {
    return this.p2Mirrored;
  }

  public setP2Mirrored(mirrored: boolean): void {
    const next = Boolean(mirrored);
    this.p2Mirrored = next;
    writeStoredP2Mirror(next);
    this.syncDom();
  }

  public setGamepadStatus(mask: TouchGamepadMask): void {
    const nextP1 = Boolean(mask.p1HasPad);
    const nextP2 = Boolean(mask.p2HasPad);
    this.p1HasPad = nextP1;
    this.p2HasPad = nextP2;

    if (this.pref === 'auto' && !this.phonePocket) {
      if (nextP1) {
        this.clearPlayerPointers(0);
      }
      if (nextP2) {
        this.clearPlayerPointers(1);
      }
    }

    this.syncDom();
  }

  private isClusterPadHidden(player: 0 | 1): boolean {
    if (this.phonePocket || this.pref !== 'auto') return false;
    return player === 0 ? this.p1HasPad : this.p2HasPad;
  }

  public isDockVisible(): boolean {
    if (!this.visible || !this.isEnabled()) {
      return false;
    }
    const p1Hidden = this.isClusterPadHidden(0);
    const effectiveTwoPlayer = this.twoPlayer && !this.phonePocket;
    if (!effectiveTwoPlayer) {
      return !p1Hidden;
    }
    const p2Hidden = this.isClusterPadHidden(1);
    return !(p1Hidden && p2Hidden);
  }

  public setVisible(visible: boolean): void {
    const next = Boolean(visible);
    if (!next) {
      this.clear();
    }
    this.visible = next;
    this.syncDom();
  }

  public setTwoPlayer(twoPlayer: boolean): void {
    const next = Boolean(twoPlayer);
    if (this.twoPlayer !== next) {
      this.clear();
      if (!next) {
        this.pocketActivePlayer = 0;
      }
    }
    this.twoPlayer = next;
    this.syncDom();
  }

  public clear(): void {
    this.activePointers.clear();
    for (const btn of this.buttons) {
      btn.classList.remove('is-pressed');
    }
    const hadInput = this.lastP1 !== 0 || this.lastP2 !== 0;
    this.lastP1 = 0;
    this.lastP2 = 0;
    if (hadInput) {
      this.options.onChange(0, 0);
    }
  }

  private clearPlayerPointers(player: 0 | 1): void {
    let removed = false;
    for (const [pointerId, entry] of this.activePointers.entries()) {
      if (entry.player === player) {
        this.activePointers.delete(pointerId);
        removed = true;
      }
    }
    if (removed) {
      this.recompute();
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clear();

    for (const btn of this.buttons) {
      btn.removeEventListener('pointerdown', this.onPointerDownBound);
      btn.removeEventListener('pointermove', this.onPointerMoveBound);
      btn.removeEventListener('pointerup', this.onPointerReleaseBound);
      btn.removeEventListener('pointercancel', this.onPointerReleaseBound);
      btn.removeEventListener('lostpointercapture', this.onPointerReleaseBound);
      btn.removeEventListener('contextmenu', this.onContextMenuBound);
    }

    if (this.swapBtnEl) {
      this.swapBtnEl.removeEventListener('click', this.onSwapClickBound);
      this.swapBtnEl.removeEventListener('contextmenu', this.onContextMenuBound);
    }

    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('blur', this.onWindowBlurBound);
      window.removeEventListener('resize', this.onWindowResizeBound);
      window.removeEventListener('orientationchange', this.onOrientationChangeBound);
      window.removeEventListener('pointerup', this.onWindowPointerReleaseBound);
      window.removeEventListener('pointercancel', this.onWindowPointerReleaseBound);
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    }

    this.overlayEl.remove();
  }

  private buildOverlay(): HTMLDivElement {
    const overlay = document.createElement('div');
    overlay.className = 'touch-overlay is-hidden';
    overlay.setAttribute('data-testid', 'touch-overlay');
    overlay.setAttribute('aria-hidden', 'true');

    // P1 Cluster (1P spans dock: D-pad left + Jump right; 2P sits left)
    const clusterP1 = document.createElement('div');
    clusterP1.className = 'touch-cluster touch-cluster-p1';
    const dpadP1 = document.createElement('div');
    dpadP1.className = 'touch-dpad touch-dpad-p1';
    const p1LeftBtn = this.createButton(P1_DIR_SPECS[0]);
    const p1RightBtn = this.createButton(P1_DIR_SPECS[1]);
    dpadP1.appendChild(p1LeftBtn);
    dpadP1.appendChild(p1RightBtn);
    this.dpadMeta.set(dpadP1, { player: 0, left: p1LeftBtn, right: p1RightBtn });
    this.dpadByPlayer.set(0, { dpadEl: dpadP1, left: p1LeftBtn, right: p1RightBtn });
    clusterP1.appendChild(dpadP1);

    // Phone Pocket 2P Tag-Team Frog Swap Button (only visible on 2P stages in phonePocket mode)
    const swapBtn = document.createElement('button');
    swapBtn.type = 'button';
    swapBtn.className = 'touch-btn touch-pocket-swap is-hidden';
    swapBtn.setAttribute('data-testid', 'touch-pocket-swap');
    swapBtn.setAttribute('data-active-player', '0');
    swapBtn.setAttribute('aria-label', 'Switch Frog');
    swapBtn.setAttribute('aria-pressed', 'false');
    const swapIcon = document.createElement('span');
    swapIcon.className = 'touch-swap-frog';
    swapIcon.innerHTML = SVG_FROG_P1;
    const swapTag = document.createElement('span');
    swapTag.className = 'touch-swap-tag';
    swapTag.setAttribute('aria-hidden', 'true');
    swapTag.textContent = 'P1';
    const swapArrows = document.createElement('span');
    swapArrows.className = 'touch-swap-arrows';
    swapArrows.setAttribute('aria-hidden', 'true');
    swapArrows.textContent = '⇄';
    swapBtn.appendChild(swapIcon);
    swapBtn.appendChild(swapTag);
    swapBtn.appendChild(swapArrows);
    swapBtn.addEventListener('click', this.onSwapClickBound);
    swapBtn.addEventListener('contextmenu', this.onContextMenuBound);
    this.swapBtnEl = swapBtn;
    this.swapIconEl = swapIcon;
    this.swapTagEl = swapTag;
    clusterP1.appendChild(swapBtn);

    clusterP1.appendChild(this.createButton(P1_JUMP_SPEC));
    this.clusterP1El = clusterP1;

    // P2 Cluster (visible only in 2P mode on the right; default DOM order [dpadP2, jumpP2] = [◀][▶][▲],
    // mirrored via CSS `.touch-overlay.is-p2-mirrored .touch-cluster-p2 { flex-direction: row-reverse }`)
    const clusterP2 = document.createElement('div');
    clusterP2.className = 'touch-cluster touch-cluster-p2';
    const dpadP2 = document.createElement('div');
    dpadP2.className = 'touch-dpad touch-dpad-p2';
    const p2LeftBtn = this.createButton(P2_DIR_SPECS[0]);
    const p2RightBtn = this.createButton(P2_DIR_SPECS[1]);
    dpadP2.appendChild(p2LeftBtn);
    dpadP2.appendChild(p2RightBtn);
    this.dpadMeta.set(dpadP2, { player: 1, left: p2LeftBtn, right: p2RightBtn });
    this.dpadByPlayer.set(1, { dpadEl: dpadP2, left: p2LeftBtn, right: p2RightBtn });
    clusterP2.appendChild(dpadP2);
    clusterP2.appendChild(this.createButton(P2_JUMP_SPEC));
    this.clusterP2El = clusterP2;

    overlay.appendChild(clusterP1);
    overlay.appendChild(clusterP2);
    return overlay;
  }

  private createButton(spec: ButtonSpec): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = spec.className;
    btn.setAttribute('data-testid', spec.testId);
    btn.setAttribute('aria-label', spec.ariaLabel);
    btn.innerHTML = spec.iconSvg;

    this.buttons.push(btn);
    this.btnMeta.set(btn, {
      player: spec.player,
      bit: spec.bit,
      isDirection: spec.isDirection,
    });

    btn.addEventListener('pointerdown', this.onPointerDownBound);
    if (spec.isDirection) {
      btn.addEventListener('pointermove', this.onPointerMoveBound);
    }
    btn.addEventListener('pointerup', this.onPointerReleaseBound);
    btn.addEventListener('pointercancel', this.onPointerReleaseBound);
    btn.addEventListener('lostpointercapture', this.onPointerReleaseBound);
    btn.addEventListener('contextmenu', this.onContextMenuBound);

    return btn;
  }

  private syncDom(): void {
    const shown = this.isDockVisible();
    const p1PadHidden = this.isClusterPadHidden(0);
    const p2PadHidden = this.isClusterPadHidden(1);
    const effectiveTwoPlayer = this.twoPlayer && !this.phonePocket;
    const pocketCoop = this.phonePocket && this.twoPlayer;
    const isPocketP2 = pocketCoop && this.pocketActivePlayer === 1;

    this.overlayEl.classList.toggle('is-hidden', !shown);
    this.overlayEl.classList.toggle('is-two-player', effectiveTwoPlayer);
    this.overlayEl.classList.toggle('is-pocket-coop', pocketCoop);
    this.overlayEl.classList.toggle('is-pocket-p2', isPocketP2);
    this.overlayEl.classList.toggle('is-p2-mirrored', this.p2Mirrored);
    this.overlayEl.setAttribute('aria-hidden', shown ? 'false' : 'true');

    this.clusterP1El.classList.toggle('is-pad-hidden', p1PadHidden);
    this.clusterP2El.classList.toggle('is-pad-hidden', p2PadHidden);

    if (this.swapBtnEl) {
      this.swapBtnEl.classList.toggle('is-hidden', !pocketCoop);
      this.swapBtnEl.setAttribute('data-active-player', String(this.pocketActivePlayer));
      this.swapBtnEl.setAttribute('aria-pressed', String(isPocketP2));
      this.swapIconEl.innerHTML = isPocketP2 ? SVG_FROG_P2 : SVG_FROG_P1;
      this.swapTagEl.textContent = isPocketP2 ? 'P2' : 'P1';
    }

    this.invalidateDpadRects();
  }

  private invalidateDpadRects(): void {
    this.cachedDpadZones.clear();
  }

  private cacheDpadZone(player: 0 | 1): CachedDpadZone | null {
    const entry = this.dpadByPlayer.get(player);
    if (!entry) return null;
    const dpad = readElementRect(entry.dpadEl);
    if (!dpad) {
      this.cachedDpadZones.set(player, null);
      return null;
    }
    const zone: CachedDpadZone = {
      dpad,
      leftBtn: readElementRect(entry.left),
      rightBtn: readElementRect(entry.right),
      leftEl: entry.left,
      rightEl: entry.right,
    };
    this.cachedDpadZones.set(player, zone);
    return zone;
  }

  private refreshAllDpadRects(): void {
    this.cachedDpadZones.clear();
    if (!this.isDockVisible()) return;
    this.cacheDpadZone(0);
    if (this.twoPlayer && !this.phonePocket) {
      this.cacheDpadZone(1);
    }
  }

  private hitTestCachedDpadZone(
    zone: CachedDpadZone,
    x: number,
    y: number,
  ): HTMLElement | null {
    const lb = zone.leftBtn;
    if (lb && x >= lb.left && x <= lb.right && y >= lb.top && y <= lb.bottom) {
      return zone.leftEl;
    }
    const rb = zone.rightBtn;
    if (rb && x >= rb.left && x <= rb.right && y >= rb.top && y <= rb.bottom) {
      return zone.rightEl;
    }
    const d = zone.dpad;
    if (x >= d.left && x <= d.right && y >= d.top && y <= d.bottom) {
      return x < d.midX ? zone.leftEl : zone.rightEl;
    }
    return null;
  }

  private handlePointerDown(e: PointerEvent): void {
    if (this.destroyed || !this.isDockVisible()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const btn = e.currentTarget as HTMLButtonElement | null;
    if (!btn) return;
    const meta = this.btnMeta.get(btn);
    if (!meta) return;
    if (this.isClusterPadHidden(meta.player)) return;

    e.preventDefault();
    if (typeof e.stopPropagation === 'function') {
      e.stopPropagation();
    }

    try {
      if (typeof btn.setPointerCapture === 'function') {
        btn.setPointerCapture(e.pointerId);
      }
    } catch {
      // Synthetic PointerEvents (Playwright / unit tests) may reject pointer capture
    }

    if (meta.isDirection) {
      this.cacheDpadZone(meta.player);
    }

    this.activePointers.set(e.pointerId, {
      player: meta.player,
      bit: meta.bit,
      btnEl: btn,
    });
    this.recompute();
  }

  private handlePointerMove(e: PointerEvent): void {
    if (this.destroyed || !this.isDockVisible()) return;
    const active = this.activePointers.get(e.pointerId);
    if (!active) return;
    if (active.bit !== INPUT.LEFT && active.bit !== INPUT.RIGHT) return;
    if (this.isClusterPadHidden(active.player)) return;

    let targetBtn: HTMLElement | null = null;
    const cachedZone = this.cachedDpadZones.get(active.player) ?? null;
    if (cachedZone) {
      targetBtn = this.hitTestCachedDpadZone(cachedZone, e.clientX, e.clientY);
    } else if (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function') {
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      targetBtn =
        this.findTouchButton(hit) ?? this.findDpadMidpointButton(hit, active.player, e.clientX);
    }
    if (!targetBtn) return;

    const nextMeta = this.btnMeta.get(targetBtn);
    if (!nextMeta || !nextMeta.isDirection) return;
    if (nextMeta.player !== active.player) return;
    if (nextMeta.bit === active.bit && targetBtn === active.btnEl) return;

    this.activePointers.set(e.pointerId, {
      player: nextMeta.player,
      bit: nextMeta.bit,
      btnEl: targetBtn,
    });
    this.recompute();
  }

  private handlePointerRelease(e: PointerEvent): void {
    if (this.activePointers.delete(e.pointerId)) {
      this.recompute();
    }
  }

  private findTouchButton(el: Element | null): HTMLElement | null {
    if (!el) return null;
    if (this.btnMeta.has(el as HTMLElement)) {
      return el as HTMLElement;
    }
    if (typeof el.closest === 'function') {
      const closest = el.closest('.touch-dir');
      if (closest && this.btnMeta.has(closest as HTMLElement)) {
        return closest as HTMLElement;
      }
    }
    return null;
  }

  private findDpadMidpointButton(
    el: Element | null,
    player: 0 | 1,
    clientX: number,
  ): HTMLElement | null {
    if (!el) return null;
    let dpad: HTMLElement | null = null;
    if (this.dpadMeta.has(el as HTMLElement)) {
      dpad = el as HTMLElement;
    } else if (typeof el.closest === 'function') {
      const closest = el.closest('.touch-dpad');
      if (closest && this.dpadMeta.has(closest as HTMLElement)) {
        dpad = closest as HTMLElement;
      }
    }
    if (!dpad) return null;
    const meta = this.dpadMeta.get(dpad);
    if (!meta || meta.player !== player) return null;
    const zone = this.cacheDpadZone(player);
    if (!zone) return null;
    return clientX < zone.dpad.midX ? meta.left : meta.right;
  }

  private recompute(): void {
    let p1 = 0;
    let p2 = 0;
    const pressedEls = new Set<HTMLElement>();
    const routeToPocketP2 = this.phonePocket && this.twoPlayer && this.pocketActivePlayer === 1;

    for (const entry of this.activePointers.values()) {
      const targetPlayer = routeToPocketP2 && entry.player === 0 ? 1 : entry.player;
      if (targetPlayer === 0) {
        p1 |= entry.bit;
      } else {
        p2 |= entry.bit;
      }
      pressedEls.add(entry.btnEl);
    }

    for (const btn of this.buttons) {
      btn.classList.toggle('is-pressed', pressedEls.has(btn));
    }

    if (p1 !== this.lastP1 || p2 !== this.lastP2) {
      this.lastP1 = p1;
      this.lastP2 = p2;
      this.options.onChange(p1, p2);
    }
  }
}

const SCROLLABLE_TOUCH_SELECTORS = [
  '.cardbox-body',
  '.qr-modal-body',
  '.rule-picker',
  '.stamp-palette',
  '.rule-chips',
  '.pocket-menu-popover',
  '.pocket-rules-popover',
] as const;

const LOCKED_PLAY_SELECTORS = [
  '.stage-wrap',
  '.touch-overlay',
  '.play-dock',
  '.studio-desk',
  '.qr-modal-backdrop',
  '.cardbox-modal-backdrop',
] as const;

function isInsideSelectorList(target: EventTarget | null, selectors: readonly string[]): boolean {
  if (!target || typeof (target as Element).closest !== 'function') return false;
  const el = target as Element;
  for (const sel of selectors) {
    if (el.closest(sel)) return true;
  }
  return false;
}

/**
 * Prevents accidental pinch-zoom, Safari gesture zoom, and stage/dock rubber-banding
 * while keeping modal/palette scrollers and rapid button taps 100% responsive.
 */
export function installTouchGestureGuards(stageWrapEl: HTMLElement): () => void {
  const preventGesture = (e: Event): void => {
    e.preventDefault();
  };

  const handleTouchMove = (e: Event): void => {
    const te = e as TouchEvent;
    if (te.touches && te.touches.length > 1) {
      e.preventDefault();
      return;
    }
    if (isInsideSelectorList(e.target, SCROLLABLE_TOUCH_SELECTORS)) {
      return;
    }
    if (isInsideSelectorList(e.target, LOCKED_PLAY_SELECTORS)) {
      e.preventDefault();
    }
  };

  const handleDblClick = (e: Event): void => {
    e.preventDefault();
  };

  const passiveFalse: AddEventListenerOptions = { passive: false };

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('gesturestart', preventGesture, passiveFalse);
    document.addEventListener('gesturechange', preventGesture, passiveFalse);
    document.addEventListener('gestureend', preventGesture, passiveFalse);
    document.addEventListener('touchmove', handleTouchMove, passiveFalse);
  }

  if (stageWrapEl && typeof stageWrapEl.addEventListener === 'function') {
    stageWrapEl.addEventListener('dblclick', handleDblClick);
  }

  return () => {
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('gesturestart', preventGesture, passiveFalse);
      document.removeEventListener('gesturechange', preventGesture, passiveFalse);
      document.removeEventListener('gestureend', preventGesture, passiveFalse);
      document.removeEventListener('touchmove', handleTouchMove, passiveFalse);
    }
    if (stageWrapEl && typeof stageWrapEl.removeEventListener === 'function') {
      stageWrapEl.removeEventListener('dblclick', handleDblClick);
    }
  };
}

const PORTRAIT_GUARD_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 112" aria-hidden="true" focusable="false">' +
  // Curved emerald/gold turn arrow
  '<path d="M22 34 A36 36 0 0 1 78 20" fill="none" stroke="#F5B623" stroke-width="6" stroke-linecap="round"/>' +
  '<path d="M20 21 L18 37 L34 35" fill="none" stroke="#39C05E" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
  // Silver-slate tablet body
  '<rect x="30" y="24" width="52" height="72" rx="11" fill="#4C5D73" stroke="#24303F" stroke-width="3.5"/>' +
  // Cream screen bezel
  '<rect x="36" y="32" width="40" height="54" rx="6" fill="#F4F7FB"/>' +
  // Tablet home pill
  '<circle cx="56" cy="91" r="2.6" fill="#D8E2EE"/>' +
  // Smiling green frog face inside tablet
  '<circle cx="48" cy="51" r="6" fill="#39C05E"/>' +
  '<circle cx="64" cy="51" r="6" fill="#39C05E"/>' +
  '<ellipse cx="56" cy="61" rx="14" ry="11" fill="#39C05E"/>' +
  '<ellipse cx="56" cy="64" rx="10" ry="6.5" fill="#B7F0C4"/>' +
  '<circle cx="48" cy="51" r="3" fill="#FFFFFF"/>' +
  '<circle cx="64" cy="51" r="3" fill="#FFFFFF"/>' +
  '<circle cx="48.8" cy="51" r="1.5" fill="#24303F"/>' +
  '<circle cx="64.8" cy="51" r="1.5" fill="#24303F"/>' +
  '<path d="M50 63 Q56 68 62 63" fill="none" stroke="#239947" stroke-width="2.4" stroke-linecap="round"/>' +
  '</svg>';

/**
 * Self-contained portrait orientation guard overlay (CSS-driven visibility,
 * JS only syncs aria-hidden on resize/orientationchange).
 */
export function createPortraitGuard(initialLabel: string): {
  el: HTMLDivElement;
  setLabel: (label: string) => void;
  destroy: () => void;
} {
  const el = document.createElement('div');
  el.className = 'portrait-guard';
  el.setAttribute('data-testid', 'portrait-guard');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');

  const card = document.createElement('div');
  card.className = 'portrait-guard-card';

  const art = document.createElement('div');
  art.className = 'portrait-guard-art';
  art.setAttribute('aria-hidden', 'true');
  art.innerHTML = PORTRAIT_GUARD_SVG;

  const labelEl = document.createElement('p');
  labelEl.className = 'portrait-guard-label';
  labelEl.textContent = initialLabel;

  card.appendChild(art);
  card.appendChild(labelEl);
  el.appendChild(card);

  const syncAria = (): void => {
    const isPortraitTablet =
      typeof window !== 'undefined' &&
      typeof window.innerHeight === 'number' &&
      typeof window.innerWidth === 'number' &&
      window.innerHeight > window.innerWidth &&
      window.innerWidth > 600 &&
      window.innerWidth <= 1050;
    el.setAttribute('aria-hidden', isPortraitTablet ? 'false' : 'true');
  };

  syncAria();

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', syncAria);
    window.addEventListener('orientationchange', syncAria);
  }

  return {
    el,
    setLabel(label: string) {
      labelEl.textContent = label;
    },
    destroy() {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('resize', syncAria);
        window.removeEventListener('orientationchange', syncAria);
      }
      el.remove();
    },
  };
}
