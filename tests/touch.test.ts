import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { INPUT } from '../src/core/types';
import { GamepadManager, InputManager, type GamepadLike } from '../src/ui/input';
import {
  TouchControls,
  createPortraitGuard,
  installTouchGestureGuards,
  isPhonePocketViewport,
} from '../src/ui/touchControls';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const INDEX_HTML = path.join(ROOT_DIR, 'index.html');
const TOUCH_CSS = path.join(ROOT_DIR, 'src/styles/touch.css');

// ---------------------------------------------------------------------------
// Minimal Pure-TS DOM / Window / Storage Harness (Node Vitest environment)
// ---------------------------------------------------------------------------

type EventHandler = (event: unknown) => void;

class MockClassList {
  private readonly set = new Set<string>();

  public setFromString(raw: string): void {
    this.set.clear();
    for (const token of raw.split(/\s+/)) {
      if (token) this.set.add(token);
    }
  }

  public add(...tokens: string[]): void {
    for (const t of tokens) this.set.add(t);
  }

  public remove(...tokens: string[]): void {
    for (const t of tokens) this.set.delete(t);
  }

  public toggle(token: string, force?: boolean): boolean {
    if (force === true) {
      this.set.add(token);
      return true;
    }
    if (force === false) {
      this.set.delete(token);
      return false;
    }
    if (this.set.has(token)) {
      this.set.delete(token);
      return false;
    }
    this.set.add(token);
    return true;
  }

  public contains(token: string): boolean {
    return this.set.has(token);
  }
}

class MockElement {
  public readonly tagName: string;
  public readonly classList = new MockClassList();
  public readonly children: MockElement[] = [];
  public readonly attributes = new Map<string, string>();
  public readonly listeners = new Map<string, Set<EventHandler>>();
  public parentNode: MockElement | null = null;
  public innerHTML = '';
  public textContent = '';
  public type = '';
  public capturedPointers: number[] = [];
  public throwOnCapture = false;
  public getBoundingClientRect?: () => { left: number; width: number; top: number; height: number };

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  public get className(): string {
    return '';
  }

  public set className(val: string) {
    this.classList.setFromString(val);
  }

  public appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  public remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }

  public setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  public getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  public addEventListener(type: string, fn: EventHandler): void {
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    bucket.add(fn);
  }

  public removeEventListener(type: string, fn: EventHandler): void {
    this.listeners.get(type)?.delete(fn);
  }

  public dispatch(type: string, event: Record<string, unknown>): void {
    const payload = {
      type,
      currentTarget: this,
      target: this,
      preventDefault: () => {},
      stopPropagation: () => {},
      ...event,
    };
    for (const fn of this.listeners.get(type) ?? []) {
      fn(payload);
    }
  }

  public setPointerCapture(pointerId: number): void {
    if (this.throwOnCapture) {
      throw new Error('Synthetic pointer capture unsupported');
    }
    this.capturedPointers.push(pointerId);
  }

  public closest(selector: string): MockElement | null {
    if (selector.startsWith('.')) {
      const cls = selector.slice(1);
      let cur: MockElement | null = this;
      while (cur) {
        if (cur.classList.contains(cls)) return cur;
        cur = cur.parentNode;
      }
    }
    return null;
  }

  public findByClass(cls: string): MockElement | null {
    if (this.classList.contains(cls)) return this;
    for (const child of this.children) {
      const found = child.findByClass(cls);
      if (found) return found;
    }
    return null;
  }

  public findByTestId(testId: string): MockElement | null {
    if (this.attributes.get('data-testid') === testId) return this;
    for (const child of this.children) {
      const found = child.findByTestId(testId);
      if (found) return found;
    }
    return null;
  }
}

interface MockBrowserEnv {
  windowListeners: Map<string, Set<EventHandler>>;
  docListeners: Map<string, Set<EventHandler>>;
  storage: Map<string, string>;
  setElementFromPoint: (fn: (x: number, y: number) => MockElement | null) => void;
  setVisibilityState: (state: 'visible' | 'hidden') => void;
  setViewport: (width: number, height: number) => void;
  setGamepads: (pads: readonly (GamepadLike | null | undefined)[]) => void;
  dispatchWindow: (type: string, event?: Record<string, unknown>) => void;
  dispatchDocument: (type: string, event?: Record<string, unknown>) => void;
  cleanup: () => void;
}

function installMockBrowser(opts?: {
  coarse?: boolean;
  maxTouchPoints?: number;
  innerWidth?: number;
  innerHeight?: number;
}): MockBrowserEnv {
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevNavigator = (globalThis as Record<string, unknown>).navigator;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;

  const windowListeners = new Map<string, Set<EventHandler>>();
  const docListeners = new Map<string, Set<EventHandler>>();
  const storage = new Map<string, string>();
  let elementFromPointFn: (x: number, y: number) => MockElement | null = () => null;
  let visibilityState: 'visible' | 'hidden' = 'visible';
  let innerWidth = opts?.innerWidth ?? 1280;
  let innerHeight = opts?.innerHeight ?? 720;
  let gamepadsList: readonly (GamepadLike | null | undefined)[] = [];

  const mockWindow = {
    get innerWidth() {
      return innerWidth;
    },
    get innerHeight() {
      return innerHeight;
    },
    addEventListener(type: string, fn: EventHandler) {
      let bucket = windowListeners.get(type);
      if (!bucket) {
        bucket = new Set();
        windowListeners.set(type, bucket);
      }
      bucket.add(fn);
    },
    removeEventListener(type: string, fn: EventHandler) {
      windowListeners.get(type)?.delete(fn);
    },
    matchMedia(query: string) {
      return { matches: query === '(pointer: coarse)' ? Boolean(opts?.coarse) : false };
    },
  };

  const mockDocument = {
    get visibilityState() {
      return visibilityState;
    },
    createElement(tag: string) {
      return new MockElement(tag);
    },
    elementFromPoint(x: number, y: number) {
      return elementFromPointFn(x, y);
    },
    addEventListener(type: string, fn: EventHandler) {
      let bucket = docListeners.get(type);
      if (!bucket) {
        bucket = new Set();
        docListeners.set(type, bucket);
      }
      bucket.add(fn);
    },
    removeEventListener(type: string, fn: EventHandler) {
      docListeners.get(type)?.delete(fn);
    },
  };

  const mockNavigator = {
    maxTouchPoints: opts?.maxTouchPoints ?? 0,
    getGamepads: () => gamepadsList,
  };

  const mockLocalStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, val: string) => {
      storage.set(key, val);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  };

  Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: mockNavigator, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: mockLocalStorage, configurable: true, writable: true });

  return {
    windowListeners,
    docListeners,
    storage,
    setElementFromPoint(fn) {
      elementFromPointFn = fn;
    },
    setVisibilityState(state) {
      visibilityState = state;
    },
    setViewport(width, height) {
      innerWidth = width;
      innerHeight = height;
    },
    setGamepads(pads) {
      gamepadsList = pads;
    },
    dispatchWindow(type, event = {}) {
      for (const fn of windowListeners.get(type) ?? []) {
        fn({ type, preventDefault: () => {}, ...event });
      }
    },
    dispatchDocument(type, event = {}) {
      for (const fn of docListeners.get(type) ?? []) {
        fn({ type, ...event });
      }
    },
    cleanup() {
      const restore = (key: string, prev: unknown) => {
        if (prev === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          Object.defineProperty(globalThis, key, { value: prev, configurable: true, writable: true });
        }
      };
      restore('window', prevWindow);
      restore('document', prevDocument);
      restore('navigator', prevNavigator);
      restore('localStorage', prevLocalStorage);
    },
  };
}

let activeEnv: MockBrowserEnv | null = null;

afterEach(() => {
  if (activeEnv) {
    activeEnv.cleanup();
    activeEnv = null;
  }
});

// ---------------------------------------------------------------------------
// 1. InputManager Touch + Keyboard Integration
// ---------------------------------------------------------------------------

describe('InputManager Multi-Touch Integration', () => {
  it('merges keyboard and simultaneous touch direction + jump in 1P mode', () => {
    activeEnv = installMockBrowser();
    const input = new InputManager();

    // Hold keyboard Right ('KeyD') and touch Jump simultaneously
    activeEnv.dispatchWindow('keydown', { code: 'KeyD', target: null });
    input.setTouchInput(INPUT.JUMP, 0);

    expect(input.sample(false)).toEqual({
      p1: INPUT.RIGHT | INPUT.JUMP,
      p2: 0,
    });
    expect(input.getMovementFlags()).toEqual({ p1Moved: true, p2Moved: false });

    // In 1P mode, both p1Bits and p2Bits merge into p1 (p2 stays 0)
    activeEnv.dispatchWindow('keyup', { code: 'KeyD' });
    input.setTouchInput(INPUT.LEFT, INPUT.JUMP);
    expect(input.sample(false)).toEqual({
      p1: INPUT.LEFT | INPUT.JUMP,
      p2: 0,
    });

    input.destroy();
  });

  it('supports independent 4-finger 2P touch co-op merged cleanly with WASD / Arrows', () => {
    activeEnv = installMockBrowser();
    const input = new InputManager();

    // 4-finger pure touch: P1 holds LEFT + JUMP, P2 holds RIGHT + JUMP
    input.setTouchInput(INPUT.LEFT | INPUT.JUMP, INPUT.RIGHT | INPUT.JUMP);
    expect(input.sample(true)).toEqual({
      p1: INPUT.LEFT | INPUT.JUMP,
      p2: INPUT.RIGHT | INPUT.JUMP,
    });
    expect(input.getMovementFlags()).toEqual({ p1Moved: true, p2Moved: true });

    // Merge WASD for P1 and Arrows for P2 without cross-bleeding players
    input.setTouchInput(INPUT.JUMP, INPUT.LEFT);
    activeEnv.dispatchWindow('keydown', { code: 'KeyD', target: null });
    activeEnv.dispatchWindow('keydown', { code: 'ArrowUp', target: null });

    expect(input.sample(true)).toEqual({
      p1: INPUT.RIGHT | INPUT.JUMP,
      p2: INPUT.LEFT | INPUT.JUMP,
    });

    input.destroy();
  });

  it('releases all touch and keyboard bits cleanly on clear() and setEnabled(false)', () => {
    activeEnv = installMockBrowser();
    const input = new InputManager();

    activeEnv.dispatchWindow('keydown', { code: 'KeyA', target: null });
    input.setTouchInput(INPUT.RIGHT | INPUT.JUMP, INPUT.LEFT | INPUT.JUMP);
    expect(input.sample(true)).toEqual({
      p1: INPUT.LEFT | INPUT.RIGHT | INPUT.JUMP,
      p2: INPUT.LEFT | INPUT.JUMP,
    });

    input.clear();
    expect(input.sample(true)).toEqual({ p1: 0, p2: 0 });
    expect(input.sample(false)).toEqual({ p1: 0, p2: 0 });

    input.setTouchInput(INPUT.JUMP, INPUT.RIGHT);
    input.setEnabled(false);
    expect(input.sample(true)).toEqual({ p1: 0, p2: 0 });

    // Re-enabling stays cleared (no stale touch bits)
    input.setEnabled(true);
    expect(input.sample(true)).toEqual({ p1: 0, p2: 0 });

    input.destroy();
  });
});

// ---------------------------------------------------------------------------
// 2. TouchControls Pointer Events, Thumb Slide & Zero Stuck Keys
// ---------------------------------------------------------------------------

describe('TouchControls Multi-Touch Overlay', () => {
  it('detects touch devices, toggles/persists preference, and exposes exact data-testids without pure black SVG', () => {
    activeEnv = installMockBrowser({ coarse: false, maxTouchPoints: 0 });
    const host = new MockElement('div');
    const tc = new TouchControls(host as unknown as HTMLElement, { onChange: () => {} });

    expect(tc.isTouchDevice()).toBe(false);
    expect(tc.getPref()).toBe('auto');
    expect(tc.isEnabled()).toBe(false);

    // Toggle ON persists to localStorage
    expect(tc.toggleEnabled()).toBe(true);
    expect(tc.getPref()).toBe('on');
    expect(tc.isEnabled()).toBe(true);
    expect(activeEnv.storage.get('paperboing_touch_pref')).toBe('on');

    // Toggle OFF persists to localStorage
    expect(tc.toggleEnabled()).toBe(false);
    expect(tc.getPref()).toBe('off');
    expect(activeEnv.storage.get('paperboing_touch_pref')).toBe('off');

    const expectedIds = [
      'touch-overlay',
      'touch-p1-left',
      'touch-p1-right',
      'touch-p1-jump',
      'touch-p2-left',
      'touch-p2-right',
      'touch-p2-jump',
    ];
    for (const id of expectedIds) {
      const el = host.findByTestId(id);
      expect(el, `missing data-testid="${id}"`).not.toBeNull();
      if (id !== 'touch-overlay' && el) {
        expect(el.innerHTML).toContain('<svg');
        expect(el.innerHTML.toLowerCase()).not.toMatch(/#000(?:000)?\b/);
      }
    }

    tc.destroy();

    // Coarse pointer device defaults ON automatically when pref is unset
    activeEnv.storage.clear();
    activeEnv.cleanup();
    activeEnv = installMockBrowser({ coarse: true, maxTouchPoints: 5 });
    const host2 = new MockElement('div');
    const tc2 = new TouchControls(host2 as unknown as HTMLElement, { onChange: () => {} });
    expect(tc2.isTouchDevice()).toBe(true);
    expect(tc2.getPref()).toBe('auto');
    expect(tc2.isEnabled()).toBe(true);
    tc2.destroy();
  });

  it('handles 4-finger 2P pointers, smooth thumb slide, and zero stuck keys on cancel/blur/visibility', () => {
    activeEnv = installMockBrowser({ coarse: true, maxTouchPoints: 5 });
    const host = new MockElement('div');
    let latest = { p1: 0, p2: 0 };
    const tc = new TouchControls(host as unknown as HTMLElement, {
      onChange: (p1, p2) => {
        latest = { p1, p2 };
      },
    });
    tc.setVisible(true);
    tc.setTwoPlayer(true);

    const p1Left = host.findByTestId('touch-p1-left')!;
    const p1Right = host.findByTestId('touch-p1-right')!;
    const p1Jump = host.findByTestId('touch-p1-jump')!;
    const p2Left = host.findByTestId('touch-p2-left')!;
    const p2Jump = host.findByTestId('touch-p2-jump')!;

    // Synthetic pointer capture errors must not throw
    p1Left.throwOnCapture = true;

    // 4 fingers down simultaneously across P1 and P2
    p1Left.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', button: 0 });
    p1Jump.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', button: 0 });
    p2Left.dispatch('pointerdown', { pointerId: 3, pointerType: 'touch', button: 0 });
    p2Jump.dispatch('pointerdown', { pointerId: 4, pointerType: 'touch', button: 0 });

    expect(latest).toEqual({ p1: INPUT.LEFT | INPUT.JUMP, p2: INPUT.LEFT | INPUT.JUMP });
    expect(p1Left.classList.contains('is-pressed')).toBe(true);
    expect(p2Jump.classList.contains('is-pressed')).toBe(true);

    // Smooth thumb slide from P1 Left -> P1 Right via elementFromPoint
    activeEnv.setElementFromPoint(() => p1Right);
    p1Left.dispatch('pointermove', { pointerId: 1, clientX: 90, clientY: 300 });
    expect(latest).toEqual({ p1: INPUT.RIGHT | INPUT.JUMP, p2: INPUT.LEFT | INPUT.JUMP });
    expect(p1Left.classList.contains('is-pressed')).toBe(false);
    expect(p1Right.classList.contains('is-pressed')).toBe(true);

    // Release via pointerup, pointercancel, lostpointercapture
    p1Left.dispatch('pointerup', { pointerId: 1 });
    p1Jump.dispatch('pointercancel', { pointerId: 2 });
    p2Left.dispatch('lostpointercapture', { pointerId: 3 });
    expect(latest).toEqual({ p1: 0, p2: INPUT.JUMP });

    // Visibility hidden clears remaining active pointer (zero stuck keys)
    activeEnv.setVisibilityState('hidden');
    activeEnv.dispatchDocument('visibilitychange');
    expect(latest).toEqual({ p1: 0, p2: 0 });
    expect(p2Jump.classList.contains('is-pressed')).toBe(false);

    // Window blur also clears active pointers
    p1Jump.dispatch('pointerdown', { pointerId: 9, pointerType: 'touch', button: 0 });
    expect(latest).toEqual({ p1: INPUT.JUMP, p2: 0 });
    activeEnv.dispatchWindow('blur');
    expect(latest).toEqual({ p1: 0, p2: 0 });

    tc.destroy();
  });

  it('clears active pointers on orientationchange and supports safe D-pad midpoint fallback', () => {
    activeEnv = installMockBrowser({ coarse: true, maxTouchPoints: 5 });
    const host = new MockElement('div');
    let latest = { p1: 0, p2: 0 };
    const tc = new TouchControls(host as unknown as HTMLElement, {
      onChange: (p1, p2) => {
        latest = { p1, p2 };
      },
    });
    tc.setVisible(true);
    tc.setTwoPlayer(false);

    const p1Left = host.findByTestId('touch-p1-left')!;
    const dpadP1 = host.findByClass('touch-dpad-p1')!;

    // Hold P1 Left, slide onto D-pad capsule without getBoundingClientRect -> must not throw
    p1Left.dispatch('pointerdown', { pointerId: 11, pointerType: 'touch', button: 0 });
    expect(latest).toEqual({ p1: INPUT.LEFT, p2: 0 });
    activeEnv.setElementFromPoint(() => dpadP1);
    expect(() =>
      p1Left.dispatch('pointermove', { pointerId: 11, clientX: 120, clientY: 300 }),
    ).not.toThrow();
    expect(latest).toEqual({ p1: INPUT.LEFT, p2: 0 });

    // With getBoundingClientRect present, right half of capsule switches to RIGHT, left half switches to LEFT
    dpadP1.getBoundingClientRect = () => ({ left: 20, width: 150, top: 260, height: 76 });
    p1Left.dispatch('pointermove', { pointerId: 11, clientX: 130, clientY: 300 });
    expect(latest).toEqual({ p1: INPUT.RIGHT, p2: 0 });
    p1Left.dispatch('pointermove', { pointerId: 11, clientX: 40, clientY: 300 });
    expect(latest).toEqual({ p1: INPUT.LEFT, p2: 0 });

    // orientationchange clears active pointers (zero stuck keys on tablet rotation)
    activeEnv.dispatchWindow('orientationchange');
    expect(latest).toEqual({ p1: 0, p2: 0 });
    expect(p1Left.classList.contains('is-pressed')).toBe(false);

    tc.destroy();
    expect(activeEnv.windowListeners.get('orientationchange')?.size ?? 0).toBe(0);
  });

  it('supports .play-dock setPref, P2 mirror persistence, and hybrid setGamepadStatus auto-hiding', () => {
    activeEnv = installMockBrowser({ coarse: true, maxTouchPoints: 5 });
    const host = new MockElement('div');
    let latest = { p1: 0, p2: 0 };
    const tc = new TouchControls(host as unknown as HTMLElement, {
      onChange: (p1, p2) => {
        latest = { p1, p2 };
      },
    });
    tc.setVisible(true);
    tc.setTwoPlayer(true);

    const overlay = host.findByTestId('touch-overlay')!;
    const clusterP1 = host.findByClass('touch-cluster-p1')!;
    const clusterP2 = host.findByClass('touch-cluster-p2')!;
    const p1Right = host.findByTestId('touch-p1-right')!;
    const p2Jump = host.findByTestId('touch-p2-jump')!;

    // Default P2 DOM order is [dpadP2, jumpP2] ([◀][▶][▲]) and mirror is false
    expect(tc.getP2Mirrored()).toBe(false);
    expect(overlay.classList.contains('is-p2-mirrored')).toBe(false);
    expect(clusterP2.children[0]?.classList.contains('touch-dpad-p2')).toBe(true);
    expect(clusterP2.children[1]?.classList.contains('touch-jump-p2')).toBe(true);

    // Toggle P2 mirror persists to localStorage and toggles CSS class
    tc.setP2Mirrored(true);
    expect(tc.getP2Mirrored()).toBe(true);
    expect(overlay.classList.contains('is-p2-mirrored')).toBe(true);
    expect(activeEnv.storage.get('paperboing_p2_mirror')).toBe('1');
    tc.setP2Mirrored(false);
    expect(overlay.classList.contains('is-p2-mirrored')).toBe(false);
    expect(activeEnv.storage.get('paperboing_p2_mirror')).toBe('0');

    // In 'auto' mode on touch device, dock is visible when no pads own players
    expect(tc.getPref()).toBe('auto');
    expect(tc.isDockVisible()).toBe(true);

    // Hold P1 touch + P2 touch, then connect P1 gamepad -> hides P1 cluster & clears P1 pointer only!
    p1Right.dispatch('pointerdown', { pointerId: 41, pointerType: 'touch', button: 0 });
    p2Jump.dispatch('pointerdown', { pointerId: 42, pointerType: 'touch', button: 0 });
    expect(latest).toEqual({ p1: INPUT.RIGHT, p2: INPUT.JUMP });

    tc.setGamepadStatus({ p1HasPad: true, p2HasPad: false });
    expect(clusterP1.classList.contains('is-pad-hidden')).toBe(true);
    expect(clusterP2.classList.contains('is-pad-hidden')).toBe(false);
    expect(latest).toEqual({ p1: 0, p2: INPUT.JUMP });
    expect(tc.isDockVisible()).toBe(true);

    // Both players have pads in 2P -> entire dock hides cleanly
    tc.setGamepadStatus({ p1HasPad: true, p2HasPad: true });
    expect(clusterP2.classList.contains('is-pad-hidden')).toBe(true);
    expect(latest).toEqual({ p1: 0, p2: 0 });
    expect(tc.isDockVisible()).toBe(false);

    // 1P with P1 pad -> dock hides cleanly
    tc.setTwoPlayer(false);
    tc.setGamepadStatus({ p1HasPad: true, p2HasPad: false });
    expect(tc.isDockVisible()).toBe(false);

    // Explicit setPref('on') NEVER pad-hides clusters even when pads are active
    tc.setTwoPlayer(true);
    tc.setPref('on');
    expect(activeEnv.storage.get('paperboing_touch_pref')).toBe('on');
    expect(tc.isDockVisible()).toBe(true);
    expect(clusterP1.classList.contains('is-pad-hidden')).toBe(false);
    expect(clusterP2.classList.contains('is-pad-hidden')).toBe(false);

    // Explicit setPref('off') hides dock
    tc.setPref('off');
    expect(activeEnv.storage.get('paperboing_touch_pref')).toBe('off');
    expect(tc.isDockVisible()).toBe(false);

    // Back to setPref('auto') removes storage override
    tc.setPref('auto');
    expect(activeEnv.storage.has('paperboing_touch_pref')).toBe(false);

    tc.destroy();
  });
});

// ---------------------------------------------------------------------------
// 2a. Bluetooth GamepadManager & Hybrid Auto-Routing (Wave 4A)
// ---------------------------------------------------------------------------

function makeStandardPad(opts?: {
  id?: string;
  connected?: boolean;
  axes?: number[];
  pressedButtons?: number[];
  buttonValues?: Record<number, number>;
}): GamepadLike {
  const buttons = Array.from({ length: 16 }, (_, idx) => {
    const val = opts?.buttonValues?.[idx];
    const pressed = Boolean(opts?.pressedButtons?.includes(idx) || (val !== undefined && val > 0.5));
    return { pressed, value: val ?? (pressed ? 1 : 0) };
  });
  return {
    id: opts?.id ?? 'Xbox Wireless Controller',
    connected: opts?.connected ?? true,
    mapping: 'standard',
    axes: opts?.axes ?? [0, 0, 0, 0],
    buttons,
  };
}

function makeJoyConPad(
  side: 'L' | 'R',
  opts?: {
    connected?: boolean;
    hat?: number;
    axes?: number[];
    pressedButtons?: number[];
  },
): GamepadLike {
  const axes = opts?.axes ? [...opts.axes] : [0, 0, 0, 0, 0, 0, 0, 0, 0, opts?.hat ?? 3.2857];
  if (axes.length < 10) {
    while (axes.length < 9) axes.push(0);
    axes.push(opts?.hat ?? 3.2857);
  }
  const buttons = Array.from({ length: 16 }, (_, idx) => {
    const pressed = Boolean(opts?.pressedButtons?.includes(idx));
    return { pressed, value: pressed ? 1 : 0 };
  });
  return {
    id: side === 'L' ? 'Joy-Con (L) (STANDARD GAMEPAD Vendor: 057e)' : 'Joy-Con (R)',
    connected: opts?.connected ?? true,
    mapping: '',
    axes,
    buttons,
  };
}

describe('Bluetooth GamepadManager & Hybrid InputManager', () => {
  it('handles Safari sparse getGamepads() slots, press-to-wake, immediate waking frame, and clean disconnect', () => {
    let pads: (GamepadLike | null | undefined)[] = [
      null,
      undefined,
      makeStandardPad({ id: 'Virtual Idle HID' }),
      null,
    ];
    const gm = new GamepadManager(() => pads);

    // Idle connected pad is ignored (not awake yet)
    const r0 = gm.poll(false);
    expect(r0.status.connectedCount).toBe(0);
    expect(r0.status.anyActive).toBe(false);
    expect(r0.p1Bits).toBe(0);

    // Waking press on sparse slot 2 registers immediately and processes waking frame
    pads = [null, undefined, makeStandardPad({ pressedButtons: [0] }), null];
    const r1 = gm.poll(false);
    expect(r1.status.connectedCount).toBe(1);
    expect(r1.status.p1PadIndex).toBe(2);
    expect(r1.status.p1Source).toBe('gamepad');
    expect(r1.status.justPressedAny).toBe(true);
    expect(r1.p1Bits).toBe(INPUT.JUMP);
    expect(r1.couchActions).toEqual(['playAgain']);

    // Holding button on next frame does NOT re-fire rising-edge couch action
    const r2 = gm.poll(false);
    expect(r2.p1Bits).toBe(INPUT.JUMP);
    expect(r2.couchActions).toEqual([]);
    expect(r2.status.justPressedAny).toBe(false);

    // Clean disconnect prunes slot and zeroes bits (zero stuck inputs)
    pads = [null, undefined, null, null];
    const r3 = gm.poll(false);
    expect(r3.status.connectedCount).toBe(0);
    expect(r3.status.p1PadIndex).toBeNull();
    expect(r3.p1Bits).toBe(0);
  });

  it('enforces per-pad stick deadzone hysteresis (0.28 engage / 0.20 release)', () => {
    let pad = makeStandardPad({ pressedButtons: [0] });
    const gm = new GamepadManager(() => [pad]);
    gm.poll(false); // wake pad

    // Below 0.28 engage threshold stays neutral
    pad = makeStandardPad({ axes: [0.25, 0, 0, 0] });
    expect(gm.poll(false).p1Bits).toBe(0);

    // Above 0.28 engages RIGHT
    pad = makeStandardPad({ axes: [0.3, 0, 0, 0] });
    expect(gm.poll(false).p1Bits).toBe(INPUT.RIGHT);

    // Dropping to 0.22 stays engaged (hysteresis > 0.20)
    pad = makeStandardPad({ axes: [0.22, 0, 0, 0] });
    expect(gm.poll(false).p1Bits).toBe(INPUT.RIGHT);

    // Dropping below 0.20 releases to neutral
    pad = makeStandardPad({ axes: [0.19, 0, 0, 0] });
    expect(gm.poll(false).p1Bits).toBe(0);

    // Negative direction: -0.30 engages LEFT, -0.22 holds, -0.19 releases
    pad = makeStandardPad({ axes: [-0.3, 0, 0, 0] });
    expect(gm.poll(false).p1Bits).toBe(INPUT.LEFT);
    pad = makeStandardPad({ axes: [-0.22, 0, 0, 0] });
    expect(gm.poll(false).p1Bits).toBe(INPUT.LEFT);
    pad = makeStandardPad({ axes: [-0.19, 0, 0, 0] });
    expect(gm.poll(false).p1Bits).toBe(0);
  });

  it('maps Switch single sideways Joy-Con (L) and (R) hat/axes and ignores neutral axes[9] > 1.05', () => {
    let pads: GamepadLike[] = [makeJoyConPad('L', { hat: 3.2857 }), makeJoyConPad('R', { hat: 3.2857 })];
    const gm = new GamepadManager(() => pads);

    // Neutral Joy-Con hat (> 1.05) must NOT wake either Joy-Con
    expect(gm.poll(true).status.connectedCount).toBe(0);

    // Joy-Con (L): portrait North (hat = -1.0 -> step 0) rotates to LEFT; btn[0] -> JUMP
    // Joy-Con (R): portrait North (hat = -1.0 -> step 0) rotates to RIGHT; btn[2] -> ACTION
    pads = [
      makeJoyConPad('L', { hat: -1.0, pressedButtons: [0] }),
      makeJoyConPad('R', { hat: -1.0, pressedButtons: [2] }),
    ];
    const r1 = gm.poll(true);
    expect(r1.status.connectedCount).toBe(2);
    expect(r1.p1Bits).toBe(INPUT.LEFT | INPUT.JUMP);
    expect(r1.p2Bits).toBe(INPUT.RIGHT | INPUT.ACTION);

    // Fallback rotated axes[1] when hat is neutral: ay = 0.8 -> L=RIGHT, R=LEFT
    pads = [
      makeJoyConPad('L', { hat: 3.2857, axes: [0, 0.8, 0, 0, 0, 0, 0, 0, 0, 3.2857] }),
      makeJoyConPad('R', { hat: 3.2857, axes: [0, 0.8, 0, 0, 0, 0, 0, 0, 0, 3.2857] }),
    ];
    const r2 = gm.poll(true);
    expect(r2.p1Bits).toBe(INPUT.RIGHT);
    expect(r2.p2Bits).toBe(INPUT.LEFT);
  });

  it('emits all Standard couch actions on rising edge and enforces > 0.65 analog trigger threshold', () => {
    let pad = makeStandardPad({ buttonValues: { 6: 0.5 } });
    const gm = new GamepadManager(() => [pad]);

    // Analog trigger at 0.5 (<= 0.65) must NOT wake or fire ACTION
    expect(gm.poll(false).status.connectedCount).toBe(0);

    // Analog trigger at 0.7 (> 0.65) wakes and fires INPUT.ACTION
    pad = makeStandardPad({ buttonValues: { 6: 0.7 } });
    const rTrig = gm.poll(false);
    expect(rTrig.status.connectedCount).toBe(1);
    expect(rTrig.p1Bits).toBe(INPUT.ACTION);

    // Check every rising-edge couch action: playAgain(0/1), toggleCoop(3/8), prevCard(4), nextCard(5), restart(9)
    const cases: Array<{ btn: number; expected: string }> = [
      { btn: 1, expected: 'playAgain' },
      { btn: 9, expected: 'restart' },
      { btn: 4, expected: 'prevCard' },
      { btn: 5, expected: 'nextCard' },
      { btn: 3, expected: 'toggleCoop' },
      { btn: 8, expected: 'toggleCoop' },
    ];
    for (const c of cases) {
      pad = makeStandardPad();
      gm.poll(false); // release all
      pad = makeStandardPad({ pressedButtons: [c.btn] });
      const res = gm.poll(false);
      expect(res.couchActions).toContain(c.expected);
    }
  });

  it('auto-routes single awake gamepad to P2 in 2P mode once P1 uses touch via InputManager', () => {
    activeEnv = installMockBrowser({ coarse: true, maxTouchPoints: 5 });
    const input = new InputManager();

    // Wake 1 gamepad on slot 0 -> initially drives P1
    activeEnv.setGamepads([makeStandardPad({ axes: [0.8, 0, 0, 0], pressedButtons: [0] })]);
    input.pollGamepads(true);
    const p1Status = input.getGamepadStatus(true, true);
    expect(p1Status.p1Source).toBe('gamepad');
    expect(p1Status.p2Source).toBe('touch');
    expect(input.sample(true)).toEqual({ p1: INPUT.RIGHT | INPUT.JUMP, p2: 0 });

    // P1 touches the screen -> single gamepad auto-routes smoothly to P2!
    input.setTouchInput(INPUT.LEFT, 0);
    activeEnv.setGamepads([makeStandardPad({ axes: [0.8, 0, 0, 0], pressedButtons: [2] })]);
    input.pollGamepads(true);
    const hybridStatus = input.getGamepadStatus(true, true);
    expect(hybridStatus.p1Source).toBe('touch');
    expect(hybridStatus.p2Source).toBe('gamepad');
    expect(hybridStatus.p1PadIndex).toBeNull();
    expect(hybridStatus.p2PadIndex).toBe(0);
    expect(input.sample(true)).toEqual({
      p1: INPUT.LEFT,
      p2: INPUT.RIGHT | INPUT.ACTION,
    });

    input.destroy();
  });
});

// ---------------------------------------------------------------------------
// 2b. Gesture Guards, Portrait Guard & touch.css Static Contracts
// ---------------------------------------------------------------------------

describe('iPad Gesture Guards, Portrait Guard & touch.css Contracts', () => {
  it('installTouchGestureGuards blocks pinch/gesture/stage rubber-band while preserving modal/palette scroll and cleans up', () => {
    activeEnv = installMockBrowser({ coarse: true, maxTouchPoints: 5 });
    const stageWrap = new MockElement('div');
    stageWrap.className = 'stage-wrap';
    const stageChild = new MockElement('canvas');
    stageChild.className = 'stage-canvas';
    stageWrap.appendChild(stageChild);

    const touchOverlay = new MockElement('div');
    touchOverlay.className = 'touch-overlay';

    const makeScrollableChild = (cls: string): MockElement => {
      const container = new MockElement('div');
      container.className = cls;
      const inner = new MockElement('div');
      container.appendChild(inner);
      return inner;
    };

    const dispose = installTouchGestureGuards(stageWrap as unknown as HTMLElement);

    // Safari gesturestart / gesturechange / gestureend always prevented
    for (const evtName of ['gesturestart', 'gesturechange', 'gestureend'] as const) {
      let prevented = false;
      activeEnv.dispatchDocument(evtName, {
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented, `${evtName} should call preventDefault`).toBe(true);
    }

    // Multi-touch touchmove (touches.length === 2) ALWAYS prevented, even inside scrollable modal
    const cardboxChild = makeScrollableChild('cardbox-body');
    let multiPrevented = false;
    activeEnv.dispatchDocument('touchmove', {
      touches: [{ clientX: 10 }, { clientX: 40 }],
      target: cardboxChild,
      preventDefault: () => {
        multiPrevented = true;
      },
    });
    expect(multiPrevented).toBe(true);

    // Single-touch touchmove inside .stage-wrap and .touch-overlay IS prevented
    for (const target of [stageChild, touchOverlay]) {
      let prevented = false;
      activeEnv.dispatchDocument('touchmove', {
        touches: [{ clientX: 10 }],
        target,
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented).toBe(true);
    }

    // Single-touch touchmove inside scrollable modal/palette regions is NOT prevented
    for (const cls of ['cardbox-body', 'qr-modal-body', 'rule-picker', 'stamp-palette', 'rule-chips']) {
      let prevented = false;
      activeEnv.dispatchDocument('touchmove', {
        touches: [{ clientX: 10 }],
        target: makeScrollableChild(cls),
        preventDefault: () => {
          prevented = true;
        },
      });
      expect(prevented, `single-touch move inside .${cls} must NOT be prevented`).toBe(false);
    }

    // dblclick on stageWrap is prevented
    let dblPrevented = false;
    stageWrap.dispatch('dblclick', {
      preventDefault: () => {
        dblPrevented = true;
      },
    });
    expect(dblPrevented).toBe(true);

    // Dispose removes all document and stageWrap listeners cleanly
    dispose();
    expect(activeEnv.docListeners.get('gesturestart')?.size ?? 0).toBe(0);
    expect(activeEnv.docListeners.get('gesturechange')?.size ?? 0).toBe(0);
    expect(activeEnv.docListeners.get('gestureend')?.size ?? 0).toBe(0);
    expect(activeEnv.docListeners.get('touchmove')?.size ?? 0).toBe(0);
    expect(stageWrap.listeners.get('dblclick')?.size ?? 0).toBe(0);

    let afterDisposePrevented = false;
    activeEnv.dispatchDocument('gesturestart', {
      preventDefault: () => {
        afterDisposePrevented = true;
      },
    });
    expect(afterDisposePrevented).toBe(false);
  });

  it('createPortraitGuard renders data-testid="portrait-guard", updates label, syncs aria-hidden, and cleans up', () => {
    activeEnv = installMockBrowser({ innerWidth: 1180, innerHeight: 820 });
    const host = new MockElement('div');
    const guard = createPortraitGuard('Turn to Landscape');
    host.appendChild(guard.el as unknown as MockElement);

    const el = host.findByTestId('portrait-guard')!;
    expect(el).not.toBeNull();
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.getAttribute('aria-hidden')).toBe('true');

    const art = el.findByClass('portrait-guard-art')!;
    expect(art.innerHTML).toContain('<svg');
    expect(art.innerHTML.toLowerCase()).not.toMatch(/#000(?:000)?\b/);

    const label = el.findByClass('portrait-guard-label')!;
    expect(label.textContent).toBe('Turn to Landscape');

    guard.setLabel('Bitte quer drehen');
    expect(label.textContent).toBe('Bitte quer drehen');

    // Rotate to portrait phone (390x844) -> aria-hidden stays 'true' (Pocket Player handles phone portrait!)
    activeEnv.setViewport(390, 844);
    activeEnv.dispatchWindow('orientationchange');
    expect(el.getAttribute('aria-hidden')).toBe('true');

    // Rotate to portrait tablet (768x1024) -> aria-hidden becomes 'false'
    activeEnv.setViewport(768, 1024);
    activeEnv.dispatchWindow('orientationchange');
    expect(el.getAttribute('aria-hidden')).toBe('false');

    // Rotate back to landscape (1024x768) -> aria-hidden becomes 'true'
    activeEnv.setViewport(1024, 768);
    activeEnv.dispatchWindow('resize');
    expect(el.getAttribute('aria-hidden')).toBe('true');

    // Destroy removes element and listeners
    guard.destroy();
    expect(host.findByTestId('portrait-guard')).toBeNull();
    expect(activeEnv.windowListeners.get('resize')?.size ?? 0).toBe(0);
    expect(activeEnv.windowListeners.get('orientationchange')?.size ?? 0).toBe(0);
  });

  it('touch.css enforces zero-zoom touch-action, gapless ::before hit extensions, portrait-guard print suppression, and zero pure black', () => {
    const css = fs.readFileSync(TOUCH_CSS, 'utf8');

    expect(css).toContain('.stage-wrap');
    expect(css).toContain('.touch-overlay');
    expect(css).toContain('.touch-dpad');
    expect(css).toMatch(/\.stage-wrap[\s\S]*?touch-action:\s*none/);
    expect(css).toMatch(/\.touch-dpad\s*\{[\s\S]*?pointer-events:\s*auto;[\s\S]*?touch-action:\s*none;/);

    // Gapless ::before hit extensions
    expect(css).toContain('.touch-left::before');
    expect(css).toContain('.touch-right::before');
    expect(css).toContain('right: -5px');
    expect(css).toContain('left: -5px');

    // Portrait guard + print suppression
    expect(css).toContain('.portrait-guard');
    expect(css).toContain('@keyframes portrait-tilt');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toMatch(
      /@media print\s*\{[\s\S]*?\.touch-overlay,[\s\S]*?\.portrait-guard\s*\{[\s\S]*?display:\s*none\s*!important;/,
    );

    // Zero pure black anywhere in touch.css
    expect(css.toLowerCase()).not.toMatch(/#000(?:000)?\b/);
  });

  it('isPhonePocketViewport classifies phones vs tablets/desktops accurately and forces 1P touch controls in phonePocket mode', () => {
    // Portrait phones
    expect(isPhonePocketViewport(375, 667)).toBe(true);
    expect(isPhonePocketViewport(390, 844)).toBe(true);
    expect(isPhonePocketViewport(430, 932)).toBe(true);
    // Landscape phones
    expect(isPhonePocketViewport(667, 375)).toBe(true);
    expect(isPhonePocketViewport(844, 390)).toBe(true);
    expect(isPhonePocketViewport(932, 430)).toBe(true);
    // Portrait & Landscape tablets + desktop
    expect(isPhonePocketViewport(768, 1024)).toBe(false);
    expect(isPhonePocketViewport(820, 1180)).toBe(false);
    expect(isPhonePocketViewport(1024, 768)).toBe(false);
    expect(isPhonePocketViewport(1180, 820)).toBe(false);
    expect(isPhonePocketViewport(1280, 720)).toBe(false);

    // TouchControls in phonePocket auto-enables on non-coarse viewports and provides 2P Tag-Team Frog Swap
    activeEnv = installMockBrowser({ coarse: false, maxTouchPoints: 0, innerWidth: 390, innerHeight: 844 });
    const host = new MockElement('div');
    let lastP1 = 0;
    let lastP2 = 0;
    const tc = new TouchControls(host as unknown as HTMLElement, {
      onChange: (p1, p2) => {
        lastP1 = p1;
        lastP2 = p2;
      },
    });
    tc.setVisible(true);
    tc.setTwoPlayer(true);
    expect(tc.isDockVisible()).toBe(false);

    tc.setPhonePocket(true);
    expect(tc.isEnabled()).toBe(true);
    expect(tc.isDockVisible()).toBe(true);
    const overlay = host.findByTestId('touch-overlay')!;
    const swapBtn = host.findByTestId('touch-pocket-swap')!;
    const p1Right = host.findByTestId('touch-p1-right')!;
    const p1Jump = host.findByTestId('touch-p1-jump')!;
    expect(overlay.classList.contains('is-two-player')).toBe(false);
    expect(overlay.classList.contains('is-pocket-coop')).toBe(true);
    expect(swapBtn.classList.contains('is-hidden')).toBe(false);
    expect(swapBtn.getAttribute('data-active-player')).toBe('0');

    // Holding Right initially drives P1
    p1Right.dispatch('pointerdown', { pointerId: 1, pointerType: 'touch', preventDefault() {}, stopPropagation() {} });
    expect(lastP1).toBe(INPUT.RIGHT);
    expect(lastP2).toBe(0);

    // Tapping Swap clears P1 cleanly and switches controls to P2
    swapBtn.dispatch('click', { stopPropagation() {} });
    expect(lastP1).toBe(0);
    expect(lastP2).toBe(0);
    expect(tc.getPocketActivePlayer()).toBe(1);
    expect(overlay.classList.contains('is-pocket-p2')).toBe(true);
    expect(swapBtn.getAttribute('data-active-player')).toBe('1');

    // Now D-pad + Jump drive P2!
    p1Right.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', preventDefault() {}, stopPropagation() {} });
    p1Jump.dispatch('pointerdown', { pointerId: 3, pointerType: 'touch', preventDefault() {}, stopPropagation() {} });
    expect(lastP1).toBe(0);
    expect(lastP2).toBe(INPUT.RIGHT | INPUT.JUMP);

    // Switching to a 1P stage hides Swap and resets active player to P1
    tc.setTwoPlayer(false);
    expect(tc.getPocketActivePlayer()).toBe(0);
    expect(swapBtn.classList.contains('is-hidden')).toBe(true);

    tc.setPhonePocket(false);
    expect(tc.isDockVisible()).toBe(false);
    tc.destroy();
  });

  it('keeps phonePocket touch controls enabled with stale pref="off" or active gamepads and resets hybrid override cleanly', () => {
    activeEnv = installMockBrowser({
      coarse: true,
      maxTouchPoints: 5,
      innerWidth: 390,
      innerHeight: 844,
    });
    activeEnv.storage.set('paperboing_touch_pref', 'off');
    const host = new MockElement('div');
    let lastP1 = 0;
    let lastP2 = 0;
    const tc = new TouchControls(host as unknown as HTMLElement, {
      onChange: (p1, p2) => {
        lastP1 = p1;
        lastP2 = p2;
      },
    });
    tc.setVisible(true);
    tc.setTwoPlayer(true);

    // Outside phonePocket, pref === 'off' stays respected
    expect(tc.getPref()).toBe('off');
    expect(tc.isEnabled()).toBe(false);
    expect(tc.isDockVisible()).toBe(false);

    // Entering phonePocket forces touch active WITHOUT mutating stored 'off' preference
    tc.setPhonePocket(true);
    expect(tc.isEnabled()).toBe(true);
    expect(tc.isDockVisible()).toBe(true);
    expect(activeEnv.storage.get('paperboing_touch_pref')).toBe('off');

    const overlay = host.findByTestId('touch-overlay')!;
    const clusterP1 = overlay.children[0]!;
    const swapBtn = host.findByTestId('touch-pocket-swap')!;
    const p1Right = host.findByTestId('touch-p1-right')!;

    // Swap to P2 and hold Right, then connect Bluetooth gamepad -> pointer & buttons stay alive!
    swapBtn.dispatch('click', { stopPropagation() {} });
    p1Right.dispatch('pointerdown', {
      pointerId: 11,
      pointerType: 'touch',
      preventDefault() {},
      stopPropagation() {},
    });
    expect(lastP2).toBe(INPUT.RIGHT);
    tc.setGamepadStatus({ p1HasPad: true, p2HasPad: false });
    expect(tc.isDockVisible()).toBe(true);
    expect(clusterP1.classList.contains('is-pad-hidden')).toBe(false);
    expect(swapBtn.classList.contains('is-hidden')).toBe(false);
    expect(lastP2).toBe(INPUT.RIGHT);

    // Returning to tablet/desktop restores stored pref='off'
    tc.setPhonePocket(false);
    expect(tc.isEnabled()).toBe(false);
    expect(tc.isDockVisible()).toBe(false);
    expect(lastP1).toBe(0);
    expect(lastP2).toBe(0);
    tc.destroy();

    // Verify InputManager.clearP1TouchOverride() restores P1=gamepad, P2=touch when 1 pad is awake
    activeEnv.setGamepads([makeStandardPad({ axes: [1, 0, 0, 0] })]);
    const inputMgr = new InputManager();
    inputMgr.setEnabled(true);
    inputMgr.setTouchInput(INPUT.LEFT, 0); // sets p1UsingTouch = true -> pad routes to P2
    inputMgr.pollGamepads(true);
    expect(inputMgr.getGamepadStatus(true, true).p2PadIndex).toBe(0);

    inputMgr.clearP1TouchOverride();
    inputMgr.setTouchInput(0, INPUT.RIGHT);
    inputMgr.pollGamepads(true);
    const status = inputMgr.getGamepadStatus(true, true);
    expect(status.p1PadIndex).toBe(0);
    expect(status.p2PadIndex).toBeNull();
    inputMgr.destroy();
  });
});

// ---------------------------------------------------------------------------
// 3. Offline PWA PNG Icons, Manifest, index.html & Service Worker Integrity
// ---------------------------------------------------------------------------

function readPngHeader(filePath: string): {
  validSignature: boolean;
  chunkType: string;
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  byteLength: number;
} {
  const buf = fs.readFileSync(filePath);
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const validSignature = buf.length >= 33 && buf.subarray(0, 8).equals(sig);
  const chunkType = buf.subarray(12, 16).toString('ascii');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24] ?? 0;
  const colorType = buf[25] ?? 0;
  return { validSignature, chunkType, width, height, bitDepth, colorType, byteLength: buf.length };
}

describe('iPad Home-Screen Airplane-Mode PWA Assets & Offline Purity', () => {
  it('provides valid generated PNG icons with exact 180x180, 192x192, and 512x512 regular + maskable dimensions', () => {
    const specs = [
      { file: 'apple-touch-icon.png', size: 180 },
      { file: 'icon-192.png', size: 192 },
      { file: 'icon-512.png', size: 512 },
      { file: 'icon-maskable-192.png', size: 192 },
      { file: 'icon-maskable-512.png', size: 512 },
    ] as const;

    for (const { file, size } of specs) {
      const fullPath = path.join(PUBLIC_DIR, file);
      expect(fs.existsSync(fullPath), `missing public/${file}`).toBe(true);
      const info = readPngHeader(fullPath);
      expect(info.validSignature).toBe(true);
      expect(info.chunkType).toBe('IHDR');
      expect(info.width).toBe(size);
      expect(info.height).toBe(size);
      expect(info.bitDepth).toBe(8);
      expect([2, 6]).toContain(info.colorType);
      expect(info.byteLength).toBeGreaterThan(500);
    }
  });

  it('configures iOS standalone PWA metadata cleanly with ZERO external URLs', () => {
    const html = fs.readFileSync(INDEX_HTML, 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html.toLowerCase()).not.toContain('user-scalable=no');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="default"');
    expect(html).toContain('name="apple-mobile-web-app-title" content="PaperBoing"');
    expect(html).toContain('rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"');
    expect(html).not.toMatch(/https?:\/\//i);

    const manifestRaw = fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8');
    expect(manifestRaw).not.toMatch(/https?:\/\//i);
    const manifest = JSON.parse(manifestRaw) as {
      id: string;
      start_url: string;
      scope: string;
      theme_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };
    expect(manifest.id).toBe('/');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.theme_color).toBe('#EFE2CE');
    const iconSrcs = manifest.icons.map((i) => i.src);
    expect(iconSrcs).toContain('/icon.svg');
    expect(iconSrcs).toContain('/apple-touch-icon.png');
    expect(iconSrcs).toContain('/icon-192.png');
    expect(iconSrcs).toContain('/icon-512.png');
    expect(iconSrcs).toContain('/icon-maskable-192.png');
    expect(iconSrcs).toContain('/icon-maskable-512.png');
    expect(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'maskable')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);

    for (const icon of manifest.icons) {
      const iconPath = path.join(PUBLIC_DIR, icon.src.replace(/^\.?\//, ''));
      expect(fs.existsSync(iconPath), `manifest icon missing: ${icon.src}`).toBe(true);
    }

    const swRaw = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
    expect(swRaw).not.toMatch(/https?:\/\//i);
    expect(swRaw).toContain('/*__CACHE_NAME__*/');
    expect(swRaw).toContain('/*__PRECACHE_URLS__*/');
    expect(swRaw).toContain("req.mode === 'navigate'");
    expect(swRaw).not.toContain('/index.html');
    expect(swRaw).toContain('cleanResponse');
    expect(swRaw).toContain('response.redirected');
    expect(swRaw).toContain("cache: 'reload'");
    expect(swRaw).toContain('self.clients.claim()');
    expect(swRaw).not.toMatch(/localStorage|indexedDB/i);

    const mainRaw = fs.readFileSync(path.join(ROOT_DIR, 'src/main.ts'), 'utf8');
    expect(mainRaw).toContain("updateViaCache: 'none'");
    expect(mainRaw).toContain("'online'");
  });

  it('configures Cloudflare Pages _headers with ETag revalidation for unhashed files and immutable caching only for /assets/*', () => {
    const headersPath = path.join(PUBLIC_DIR, '_headers');
    expect(fs.existsSync(headersPath), 'missing public/_headers').toBe(true);
    const raw = fs.readFileSync(headersPath, 'utf8');
    // Allow only our canonical self-origin Link header; zero external/third-party URLs
    const withoutCanonicalLink = raw.replace(
      /^\s*Link:\s*<https:\/\/paperboing\.pbjloops\.org\/>;\s*rel="canonical"\s*$/gm,
      '',
    );
    expect(withoutCanonicalLink).not.toMatch(/https?:\/\//i);

    const blocks = raw
      .split(/\r?\n\r?\n+/)
      .map((b) =>
        b
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0 && !l.startsWith('#')),
      )
      .filter((b) => b.length > 0);

    const rootRuleIdx = blocks.findIndex((b) => b[0] === '/*');
    const swRuleIdx = blocks.findIndex((b) => b[0] === '/sw.js');
    const assetsRuleIdx = blocks.findIndex((b) => b[0] === '/assets/*');
    expect(rootRuleIdx).toBeGreaterThanOrEqual(0);
    expect(swRuleIdx).toBeGreaterThan(rootRuleIdx);
    expect(assetsRuleIdx).toBeGreaterThan(rootRuleIdx);

    expect(blocks[rootRuleIdx]).toContain('Cache-Control: public, max-age=0, must-revalidate');
    expect(blocks[rootRuleIdx]).toContain('X-Content-Type-Options: nosniff');
    expect(blocks[rootRuleIdx]).toContain('Referrer-Policy: strict-origin-when-cross-origin');

    expect(blocks[swRuleIdx]).toContain('! Cache-Control');
    expect(blocks[swRuleIdx]).toContain('Cache-Control: public, max-age=0, must-revalidate');
    expect(blocks[swRuleIdx]).toContain('Service-Worker-Allowed: /');

    expect(blocks[assetsRuleIdx]).toContain('! Cache-Control');
    expect(blocks[assetsRuleIdx]).toContain(
      'Cache-Control: public, max-age=31536000, immutable',
    );

    // Ensure immutable caching is ONLY attached to /assets/*
    for (const block of blocks) {
      if (block[0] !== '/assets/*') {
        expect(block.join('\n')).not.toMatch(/immutable|max-age=31536000/i);
      }
    }
  });
});
