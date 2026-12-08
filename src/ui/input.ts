/**
 * Tactile Keyboard + Bluetooth Gamepad + Multi-Touch input manager for PaperBoing.
 *
 * 1P mode: Both WASD and Arrow keys (+ Space / any awake Gamepad / Touch) drive P1 so kids can
 *          play immediately with whichever hand or controller feels natural.
 * 2P mode: WASD (+ Space / Gamepad 0 / Touch P1) drives P1;
 *          Arrow keys (+ Gamepad 1 / Touch P2) drive P2.
 *          Hybrid 1-Gamepad + Touch auto-routing: in 2P with 1 awake controller, once P1 touches
 *          the screen (`touchP1 !== 0`), that controller smoothly routes to P2.
 */

import { INPUT, type InputFrame } from '../core/types';

const VALID_INPUT_MASK = INPUT.LEFT | INPUT.RIGHT | INPUT.JUMP | INPUT.ACTION;

export type CouchAction = 'playAgain' | 'restart' | 'toggleCoop' | 'prevCard' | 'nextCard';
export type PlayerInputSource = 'gamepad' | 'touch' | 'keyboard';

export interface MovementFlags {
  p1Moved: boolean;
  p2Moved: boolean;
}

export interface GamepadStatus {
  connectedCount: number;
  p1Source: PlayerInputSource;
  p2Source: PlayerInputSource;
  p1PadIndex: number | null;
  p2PadIndex: number | null;
  anyActive: boolean;
  justPressedAny: boolean;
}

export interface GamepadPollResult {
  p1Bits: number;
  p2Bits: number;
  couchActions: CouchAction[];
  status: GamepadStatus;
}

export interface GamepadButtonLike {
  readonly pressed: boolean;
  readonly value?: number;
}

export interface GamepadLike {
  readonly id: string;
  readonly index?: number;
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly (GamepadButtonLike | null | undefined)[];
}

type GamepadsProvider = () => readonly (GamepadLike | null | undefined)[];

const STICK_ENGAGE = 0.28;
const STICK_RELEASE = 0.2;
const TRIGGER_THRESHOLD = 0.65;
const IDLE_GAMEPAD_PROBE_MS = 250; // 4Hz idle fallback when no gamepad is connected
const EMPTY_GAMEPADS: readonly (GamepadLike | null | undefined)[] = [];

function nowHighResMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

const COUCH_BIT = {
  PLAY_AGAIN: 1,
  RESTART: 2,
  TOGGLE_COOP: 4,
  PREV_CARD: 8,
  NEXT_CARD: 16,
} as const;

interface PadSample {
  bits: number;
  couchMask: number;
  anyButtonPressed: boolean;
  buttonMask: number;
  stickX: -1 | 0 | 1;
}

function defaultGetGamepads(): readonly (GamepadLike | null | undefined)[] {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return EMPTY_GAMEPADS;
    }
    const raw = navigator.getGamepads();
    if (!raw || typeof raw.length !== 'number' || raw.length === 0) return EMPTY_GAMEPADS;
    return raw as unknown as readonly (GamepadLike | null | undefined)[];
  } catch {
    return EMPTY_GAMEPADS;
  }
}

function isBtnPressed(gp: GamepadLike, idx: number): boolean {
  const b = gp.buttons[idx];
  if (!b) return false;
  return Boolean(b.pressed || (typeof b.value === 'number' && Number.isFinite(b.value) && b.value > 0.5));
}

function isTriggerPressed(gp: GamepadLike, idx: number): boolean {
  const b = gp.buttons[idx];
  if (!b) return false;
  if (typeof b.value === 'number' && Number.isFinite(b.value) && b.value > 0) {
    return b.value > TRIGGER_THRESHOLD;
  }
  return Boolean(b.pressed);
}

function isSingleSidewaysJoyCon(gp: GamepadLike): boolean {
  return gp.mapping !== 'standard' && /joy-con/i.test(gp.id);
}

function isRightJoyCon(gp: GamepadLike): boolean {
  return /\(r\)|\bright\b/i.test(gp.id);
}

function isHatActive(hatVal: number | undefined): boolean {
  return typeof hatVal === 'number' && Number.isFinite(hatVal) && hatVal >= -1.05 && hatVal <= 1.05;
}

function readJoyConRawX(gp: GamepadLike, rightSide: boolean): number {
  const hat = gp.axes[9];
  if (isHatActive(hat)) {
    // HID 8-way hat in [-1, 1] -> step 0..7 (0=N, 2=E, 4=S, 6=W)
    const step = Math.round((((hat as number) + 1) / 2) * 7);
    const portraitY = -Math.cos((step * Math.PI) / 4);
    // Joy-Con (L) rotated 90deg CCW: portrait Up (-1) -> Left (-1), portrait Down (+1) -> Right (+1)
    // Joy-Con (R) rotated 90deg CW:  portrait Up (-1) -> Right (+1), portrait Down (+1) -> Left (-1)
    return rightSide ? -portraitY : portraitY;
  }
  const ay = gp.axes[1];
  if (typeof ay === 'number' && Number.isFinite(ay)) {
    return rightSide ? -ay : ay;
  }
  return 0;
}

function hasWakeActivity(gp: GamepadLike): boolean {
  for (let i = 0; i < gp.buttons.length; i++) {
    const pressed = i === 6 || i === 7 ? isTriggerPressed(gp, i) : isBtnPressed(gp, i);
    if (pressed) {
      return true;
    }
  }

  if (isSingleSidewaysJoyCon(gp)) {
    if (isHatActive(gp.axes[9])) return true;
    const ax = gp.axes[0];
    const ay = gp.axes[1];
    if (typeof ax === 'number' && Number.isFinite(ax) && Math.abs(ax) > STICK_ENGAGE) return true;
    if (typeof ay === 'number' && Number.isFinite(ay) && Math.abs(ay) > STICK_ENGAGE) return true;
    return false;
  }

  const axisLimit = gp.mapping === 'standard' ? Math.min(4, gp.axes.length) : Math.min(2, gp.axes.length);
  for (let i = 0; i < axisLimit; i++) {
    const v = gp.axes[i];
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) > STICK_ENGAGE) {
      return true;
    }
  }
  return false;
}

/**
 * Browser-only Bluetooth / USB Gamepad manager with:
 * - Safari/iPadOS sparse `navigator.getGamepads()` slot iteration (`0..pads.length - 1`)
 * - Press-to-wake slot allocation (ignores idle/virtual HID pads; processes waking frame immediately)
 * - Clean disconnection pruning (zero stuck bits)
 * - Per-pad stick deadzone hysteresis (`0.28` engage / `0.20` release)
 * - Standard mapping (Xbox / DualSense / Switch Pro / 8BitDo / iPadOS GCController)
 *   + non-standard single sideways Joy-Con `(L)` / `(R)` (`axes[9]` hat or rotated `±axes[1]` + `btn[0..3]`)
 * - Rising-edge `CouchAction` detection and hybrid 1-pad + touch 2P auto-routing
 */
export class GamepadManager {
  private readonly provider: GamepadsProvider;
  private readonly awakeOrder: number[] = [];
  private readonly connectedSlots = new Set<number>();
  private readonly stickXState = new Map<number, -1 | 0 | 1>();
  private readonly prevCouchMask = new Map<number, number>();
  private readonly prevBtnMask = new Map<number, number>();
  private readonly prevStickEngaged = new Map<number, boolean>();
  private readonly latestBitsBySlot = new Map<number, number>();

  private lastSawConnectedHardware = false;
  private lastJustPressedAny = false;
  private lastP1UsingTouch = false;

  constructor(provider?: GamepadsProvider) {
    this.provider = provider ?? defaultGetGamepads;
  }

  public hasConnectedHardware(): boolean {
    return this.lastSawConnectedHardware;
  }

  public reset(): void {
    this.awakeOrder.length = 0;
    this.connectedSlots.clear();
    this.stickXState.clear();
    this.prevCouchMask.clear();
    this.prevBtnMask.clear();
    this.prevStickEngaged.clear();
    this.latestBitsBySlot.clear();
    this.lastSawConnectedHardware = false;
    this.lastJustPressedAny = false;
    this.lastP1UsingTouch = false;
  }

  private updateHysteresis(slot: number, rawX: number): -1 | 0 | 1 {
    const x = Number.isFinite(rawX) ? rawX : 0;
    const prev = this.stickXState.get(slot) ?? 0;
    let next: -1 | 0 | 1 = prev;

    if (prev === -1) {
      if (x > STICK_ENGAGE) next = 1;
      else if (x > -STICK_RELEASE) next = 0;
    } else if (prev === 1) {
      if (x < -STICK_ENGAGE) next = -1;
      else if (x < STICK_RELEASE) next = 0;
    } else {
      if (x < -STICK_ENGAGE) next = -1;
      else if (x > STICK_ENGAGE) next = 1;
    }

    this.stickXState.set(slot, next);
    return next;
  }

  private samplePad(slot: number, gp: GamepadLike): PadSample {
    let bits = 0;
    let couchMask = 0;
    let stickX: -1 | 0 | 1 = 0;

    if (isSingleSidewaysJoyCon(gp)) {
      const rightSide = isRightJoyCon(gp);
      stickX = this.updateHysteresis(slot, readJoyConRawX(gp, rightSide));
      if (stickX < 0) bits |= INPUT.LEFT;
      if (stickX > 0) bits |= INPUT.RIGHT;

      const jumpPressed = isBtnPressed(gp, 0) || isBtnPressed(gp, 1);
      if (jumpPressed) {
        bits |= INPUT.JUMP;
        couchMask |= COUCH_BIT.PLAY_AGAIN;
      }
      if (isBtnPressed(gp, 2)) {
        bits |= INPUT.ACTION;
      }
      if (isBtnPressed(gp, 3)) {
        couchMask |= COUCH_BIT.TOGGLE_COOP;
      }
      if (isBtnPressed(gp, 4)) {
        couchMask |= COUCH_BIT.PREV_CARD;
      }
      if (isBtnPressed(gp, 5)) {
        couchMask |= COUCH_BIT.NEXT_CARD;
      }
      // Plus on Joy-Con (R) is btn[9]; Minus on Joy-Con (L) is btn[8]
      if (isBtnPressed(gp, 9) || (!rightSide && isBtnPressed(gp, 8))) {
        couchMask |= COUCH_BIT.RESTART;
      }
    } else {
      const rawX = typeof gp.axes[0] === 'number' && Number.isFinite(gp.axes[0]) ? gp.axes[0] : 0;
      stickX = this.updateHysteresis(slot, rawX);

      if (stickX < 0 || isBtnPressed(gp, 14)) bits |= INPUT.LEFT;
      if (stickX > 0 || isBtnPressed(gp, 15)) bits |= INPUT.RIGHT;

      const faceJump = isBtnPressed(gp, 0) || isBtnPressed(gp, 1);
      if (faceJump || isBtnPressed(gp, 12)) {
        bits |= INPUT.JUMP;
      }
      if (faceJump) {
        couchMask |= COUCH_BIT.PLAY_AGAIN;
      }
      if (isBtnPressed(gp, 2) || isTriggerPressed(gp, 6) || isTriggerPressed(gp, 7)) {
        bits |= INPUT.ACTION;
      }

      if (isBtnPressed(gp, 9)) {
        couchMask |= COUCH_BIT.RESTART;
      }
      if (isBtnPressed(gp, 4)) {
        couchMask |= COUCH_BIT.PREV_CARD;
      }
      if (isBtnPressed(gp, 5)) {
        couchMask |= COUCH_BIT.NEXT_CARD;
      }
      if (isBtnPressed(gp, 3) || isBtnPressed(gp, 8)) {
        couchMask |= COUCH_BIT.TOGGLE_COOP;
      }
    }

    let buttonMask = 0;
    let anyButtonPressed = false;
    const btnLimit = Math.min(20, gp.buttons.length);
    for (let i = 0; i < btnLimit; i++) {
      const pressed = i === 6 || i === 7 ? isTriggerPressed(gp, i) : isBtnPressed(gp, i);
      if (pressed) {
        anyButtonPressed = true;
        buttonMask |= 1 << i;
      }
    }

    return { bits, couchMask, anyButtonPressed, buttonMask, stickX };
  }

  private resolveAssignments(
    twoPlayer: boolean,
    p1UsingTouch: boolean,
  ): { p1PadIndex: number | null; p2PadIndex: number | null } {
    const count = this.awakeOrder.length;
    if (count === 0) {
      return { p1PadIndex: null, p2PadIndex: null };
    }
    if (!twoPlayer) {
      return { p1PadIndex: this.awakeOrder[0] ?? null, p2PadIndex: null };
    }
    if (count >= 2) {
      return {
        p1PadIndex: this.awakeOrder[0] ?? null,
        p2PadIndex: this.awakeOrder[1] ?? null,
      };
    }
    // 2P with exactly 1 awake pad: auto-route to P2 once P1 touches the screen
    const soloSlot = this.awakeOrder[0] ?? null;
    if (p1UsingTouch) {
      return { p1PadIndex: null, p2PadIndex: soloSlot };
    }
    return { p1PadIndex: soloSlot, p2PadIndex: null };
  }

  public getLatchedBits(
    twoPlayer: boolean,
    p1UsingTouch = this.lastP1UsingTouch,
  ): { p1: number; p2: number } {
    if (this.awakeOrder.length === 0) {
      return { p1: 0, p2: 0 };
    }
    if (!twoPlayer) {
      let merged = 0;
      for (let i = 0; i < this.awakeOrder.length; i++) {
        const slot = this.awakeOrder[i];
        if (slot !== undefined) {
          merged |= this.latestBitsBySlot.get(slot) ?? 0;
        }
      }
      return { p1: merged & VALID_INPUT_MASK, p2: 0 };
    }

    const { p1PadIndex, p2PadIndex } = this.resolveAssignments(true, p1UsingTouch);
    const p1 = p1PadIndex !== null ? (this.latestBitsBySlot.get(p1PadIndex) ?? 0) : 0;
    const p2 = p2PadIndex !== null ? (this.latestBitsBySlot.get(p2PadIndex) ?? 0) : 0;
    return { p1: p1 & VALID_INPUT_MASK, p2: p2 & VALID_INPUT_MASK };
  }

  public getStatus(
    twoPlayer: boolean,
    touchEnabled = false,
    p1UsingTouch = this.lastP1UsingTouch,
  ): GamepadStatus {
    const connectedCount = this.awakeOrder.length;
    if (connectedCount === 0) {
      const idleSrc: PlayerInputSource = touchEnabled ? 'touch' : 'keyboard';
      return {
        connectedCount: 0,
        p1Source: idleSrc,
        p2Source: idleSrc,
        p1PadIndex: null,
        p2PadIndex: null,
        anyActive: false,
        justPressedAny: this.lastJustPressedAny,
      };
    }

    const effectiveP1Touch = connectedCount === 1 && twoPlayer ? p1UsingTouch : false;
    const { p1PadIndex, p2PadIndex } = this.resolveAssignments(twoPlayer, effectiveP1Touch);

    const p1Source: PlayerInputSource =
      p1PadIndex !== null
        ? 'gamepad'
        : effectiveP1Touch || touchEnabled
          ? 'touch'
          : 'keyboard';

    const p2Source: PlayerInputSource =
      p2PadIndex !== null
        ? 'gamepad'
        : touchEnabled
          ? 'touch'
          : 'keyboard';

    return {
      connectedCount,
      p1Source,
      p2Source,
      p1PadIndex,
      p2PadIndex,
      anyActive: true,
      justPressedAny: this.lastJustPressedAny,
    };
  }

  public poll(twoPlayer: boolean, p1UsingTouch = false, touchEnabled = false): GamepadPollResult {
    const pads = this.provider();
    const connectedSlots = this.connectedSlots;
    connectedSlots.clear();

    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (gp && gp.connected) {
        connectedSlots.add(i);
      }
    }
    this.lastSawConnectedHardware = connectedSlots.size > 0;

    // Prune disconnected pads cleanly so no bits or hysteresis ever stick
    for (let i = this.awakeOrder.length - 1; i >= 0; i--) {
      const slot = this.awakeOrder[i];
      if (slot === undefined || !connectedSlots.has(slot)) {
        this.awakeOrder.splice(i, 1);
        if (slot !== undefined) {
          this.stickXState.delete(slot);
          this.prevCouchMask.delete(slot);
          this.prevBtnMask.delete(slot);
          this.prevStickEngaged.delete(slot);
          this.latestBitsBySlot.delete(slot);
        }
      }
    }

    let emittedCouchMask = 0;
    let justPressedAny = false;

    for (let i = 0; i < pads.length; i++) {
      const gp = pads[i];
      if (!gp || !gp.connected) continue;

      let isAwake = this.awakeOrder.includes(i);
      if (!isAwake) {
        if (!hasWakeActivity(gp)) {
          continue;
        }
        // Press-to-wake: register and process this waking frame immediately!
        this.awakeOrder.push(i);
        isAwake = true;
      }

      if (!isAwake) continue;

      const sample = this.samplePad(i, gp);
      this.latestBitsBySlot.set(i, sample.bits);

      const prevCouch = this.prevCouchMask.get(i) ?? 0;
      const risingCouch = sample.couchMask & ~prevCouch;
      emittedCouchMask |= risingCouch;
      this.prevCouchMask.set(i, sample.couchMask);

      const prevBtns = this.prevBtnMask.get(i) ?? 0;
      const risingBtns = sample.buttonMask & ~prevBtns;
      this.prevBtnMask.set(i, sample.buttonMask);

      const stickEngaged = sample.stickX !== 0;
      const prevStick = this.prevStickEngaged.get(i) ?? false;
      this.prevStickEngaged.set(i, stickEngaged);

      if (risingBtns !== 0 || (stickEngaged && !prevStick)) {
        justPressedAny = true;
      }
    }

    this.lastJustPressedAny = justPressedAny;
    const effectiveP1Touch = this.awakeOrder.length === 1 && twoPlayer ? p1UsingTouch : false;
    this.lastP1UsingTouch = effectiveP1Touch;

    const couchActions: CouchAction[] = [];
    if ((emittedCouchMask & COUCH_BIT.PLAY_AGAIN) !== 0) couchActions.push('playAgain');
    if ((emittedCouchMask & COUCH_BIT.RESTART) !== 0) couchActions.push('restart');
    if ((emittedCouchMask & COUCH_BIT.TOGGLE_COOP) !== 0) couchActions.push('toggleCoop');
    if ((emittedCouchMask & COUCH_BIT.PREV_CARD) !== 0) couchActions.push('prevCard');
    if ((emittedCouchMask & COUCH_BIT.NEXT_CARD) !== 0) couchActions.push('nextCard');

    const { p1, p2 } = this.getLatchedBits(twoPlayer, effectiveP1Touch);
    const status = this.getStatus(twoPlayer, touchEnabled, effectiveP1Touch);

    return {
      p1Bits: p1,
      p2Bits: p2,
      couchActions,
      status,
    };
  }
}

export class InputManager {
  private readonly keys = new Set<string>();
  private readonly gamepads = new GamepadManager();
  private readonly emptyCouchActions: CouchAction[] = [];
  private touchP1 = 0;
  private touchP2 = 0;
  private padP1 = 0;
  private padP2 = 0;
  private p1UsingTouch = false;
  private hasPolledExternally = false;
  private hasConnectedGamepad = false;
  private gamepadNeedsPoll = true;
  private lastGamepadProbeMs = -Infinity;
  private p1Moved = false;
  private p2Moved = false;
  private enabled = true;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onGamepadConnectedBound: () => void;
  private readonly onGamepadDisconnectedBound: () => void;

  constructor() {
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => this.clear();
    this.onGamepadConnectedBound = () => {
      this.hasConnectedGamepad = true;
      this.gamepadNeedsPoll = true;
    };
    this.onGamepadDisconnectedBound = () => {
      this.gamepadNeedsPoll = true;
    };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this.onKeyDownBound);
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('blur', this.onBlurBound);
      window.addEventListener('gamepadconnected', this.onGamepadConnectedBound);
      window.addEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    }
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.clear();
    }
  }

  public setTouchInput(p1Bits: number, p2Bits: number): void {
    this.touchP1 = (p1Bits | 0) & VALID_INPUT_MASK;
    this.touchP2 = (p2Bits | 0) & VALID_INPUT_MASK;
    if (this.touchP1 !== 0) {
      this.p1UsingTouch = true;
    }
  }

  public clearP1TouchOverride(): void {
    this.p1UsingTouch = false;
  }

  public clear(): void {
    this.keys.clear();
    this.touchP1 = 0;
    this.touchP2 = 0;
    this.padP1 = 0;
    this.padP2 = 0;
    this.p1UsingTouch = false;
  }

  public resetMovementFlags(): void {
    this.p1Moved = false;
    this.p2Moved = false;
  }

  public getMovementFlags(): MovementFlags {
    return { p1Moved: this.p1Moved, p2Moved: this.p2Moved };
  }

  /**
   * Poll connected Bluetooth/USB gamepads ONCE per animation frame outside the
   * fixed-step simulation loop, latching digital bits for `sample(twoPlayer)`
   * and returning rising-edge couch UI actions.
   *
   * Event-gated via `gamepadconnected` / `gamepaddisconnected` with a 4Hz (250ms)
   * idle fallback probe so zero `navigator.getGamepads()` calls or heap allocations
   * occur at 60/120Hz when no controller is connected.
   */
  public pollGamepads(twoPlayer: boolean): CouchAction[] {
    this.hasPolledExternally = true;
    const nowMs = nowHighResMs();
    const shouldPoll =
      this.hasConnectedGamepad ||
      this.gamepadNeedsPoll ||
      nowMs - this.lastGamepadProbeMs >= IDLE_GAMEPAD_PROBE_MS;

    if (!shouldPoll) {
      if (this.touchP1 === 0) {
        this.p1UsingTouch = false;
      }
      this.padP1 = 0;
      this.padP2 = 0;
      return this.emptyCouchActions;
    }

    this.gamepadNeedsPoll = false;
    this.lastGamepadProbeMs = nowMs;
    const res = this.gamepads.poll(twoPlayer, this.p1UsingTouch);
    this.hasConnectedGamepad = this.gamepads.hasConnectedHardware();

    // Reset P1 touch-override once a 2nd controller joins, or all pads disconnect while idle
    if (res.status.connectedCount >= 2 || (res.status.connectedCount === 0 && this.touchP1 === 0)) {
      this.p1UsingTouch = false;
    }

    if (!this.enabled) {
      this.padP1 = 0;
      this.padP2 = 0;
      return this.emptyCouchActions;
    }

    this.padP1 = res.p1Bits;
    this.padP2 = res.p2Bits;
    return res.couchActions;
  }

  public getGamepadStatus(twoPlayer: boolean, touchEnabled = false): GamepadStatus {
    const status = this.gamepads.getStatus(twoPlayer, touchEnabled, this.p1UsingTouch);
    if (status.p1PadIndex === null && (this.p1UsingTouch || this.touchP1 !== 0)) {
      return { ...status, p1Source: 'touch' };
    }
    return status;
  }

  public destroy(): void {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('blur', this.onBlurBound);
      window.removeEventListener('gamepadconnected', this.onGamepadConnectedBound);
      window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnectedBound);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.enabled) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT')
    ) {
      return;
    }

    const code = e.code;
    if (
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown'
    ) {
      e.preventDefault();
    } else if (code === 'Space' && (!target || target.tagName !== 'BUTTON')) {
      e.preventDefault();
    }

    this.keys.add(code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  public sample(twoPlayer: boolean): InputFrame {
    if (!this.enabled) {
      return { p1: 0, p2: 0 };
    }

    let wasd = 0;
    if (this.keys.has('KeyA')) wasd |= INPUT.LEFT;
    if (this.keys.has('KeyD')) wasd |= INPUT.RIGHT;
    if (this.keys.has('KeyW') || this.keys.has('Space')) wasd |= INPUT.JUMP;
    if (this.keys.has('KeyS') || this.keys.has('KeyE') || this.keys.has('ShiftLeft')) {
      wasd |= INPUT.ACTION;
    }

    let arrows = 0;
    if (this.keys.has('ArrowLeft')) arrows |= INPUT.LEFT;
    if (this.keys.has('ArrowRight')) arrows |= INPUT.RIGHT;
    if (this.keys.has('ArrowUp')) arrows |= INPUT.JUMP;
    if (
      this.keys.has('ArrowDown') ||
      this.keys.has('ShiftRight') ||
      this.keys.has('Enter')
    ) {
      arrows |= INPUT.ACTION;
    }

    let gp0 = this.padP1;
    let gp1 = this.padP2;
    if (!this.hasPolledExternally) {
      const nowMs = nowHighResMs();
      if (
        this.hasConnectedGamepad ||
        this.gamepadNeedsPoll ||
        nowMs - this.lastGamepadProbeMs >= IDLE_GAMEPAD_PROBE_MS
      ) {
        this.gamepadNeedsPoll = false;
        this.lastGamepadProbeMs = nowMs;
        const res = this.gamepads.poll(twoPlayer, this.p1UsingTouch);
        this.hasConnectedGamepad = this.gamepads.hasConnectedHardware();
        gp0 = res.p1Bits;
        gp1 = res.p2Bits;
      } else {
        gp0 = 0;
        gp1 = 0;
      }
    } else if (twoPlayer && this.p1UsingTouch) {
      // If P1 touched the screen mid-frame after pollGamepads, re-route latched pad immediately
      const latched = this.gamepads.getLatchedBits(true, true);
      gp0 = latched.p1;
      gp1 = latched.p2;
    }

    let p1 = 0;
    let p2 = 0;
    if (twoPlayer) {
      p1 = wasd | gp0 | this.touchP1;
      p2 = arrows | gp1 | this.touchP2;
    } else {
      p1 = wasd | arrows | gp0 | this.touchP1 | this.touchP2;
      p2 = 0;
    }

    if (p1 !== 0) this.p1Moved = true;
    if (p2 !== 0) this.p2Moved = true;

    return { p1, p2 };
  }
}
