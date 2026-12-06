/**
 * Tactile Keyboard + Gamepad + Multi-Touch input manager for PaperBoing.
 *
 * 1P mode: Both WASD and Arrow keys (+ Space / Gamepad 0 / Touch) drive P1 so kids can
 * play immediately with whichever hand feels natural.
 * 2P mode: WASD (+ Space / Gamepad 0 / Touch P1) drives P1;
 *          Arrow keys (+ Gamepad 1 / Touch P2) drive P2.
 */

import { INPUT, type InputFrame } from '../core/types';

const VALID_INPUT_MASK = INPUT.LEFT | INPUT.RIGHT | INPUT.JUMP | INPUT.ACTION;

export interface MovementFlags {
  p1Moved: boolean;
  p2Moved: boolean;
}

export class InputManager {
  private readonly keys = new Set<string>();
  private touchP1 = 0;
  private touchP2 = 0;
  private p1Moved = false;
  private p2Moved = false;
  private enabled = true;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;

  constructor() {
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onBlurBound = () => this.clear();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', this.onKeyDownBound);
      window.addEventListener('keyup', this.onKeyUpBound);
      window.addEventListener('blur', this.onBlurBound);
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
  }

  public clear(): void {
    this.keys.clear();
    this.touchP1 = 0;
    this.touchP2 = 0;
  }

  public resetMovementFlags(): void {
    this.p1Moved = false;
    this.p2Moved = false;
  }

  public getMovementFlags(): MovementFlags {
    return { p1Moved: this.p1Moved, p2Moved: this.p2Moved };
  }

  public destroy(): void {
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('keydown', this.onKeyDownBound);
      window.removeEventListener('keyup', this.onKeyUpBound);
      window.removeEventListener('blur', this.onBlurBound);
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

    const gp0 = this.sampleGamepad(0);
    const gp1 = this.sampleGamepad(1);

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

  private sampleGamepad(index: number): number {
    try {
      if (typeof navigator === 'undefined' || !navigator.getGamepads) return 0;
      const pads = navigator.getGamepads();
      const gp = pads[index];
      if (!gp || !gp.connected) return 0;

      let bits = 0;
      const deadzone = 0.28;
      const ax = gp.axes[0] ?? 0;
      if (ax < -deadzone || gp.buttons[14]?.pressed) bits |= INPUT.LEFT;
      if (ax > deadzone || gp.buttons[15]?.pressed) bits |= INPUT.RIGHT;
      if (
        gp.buttons[0]?.pressed ||
        gp.buttons[1]?.pressed ||
        gp.buttons[12]?.pressed
      ) {
        bits |= INPUT.JUMP;
      }
      if (gp.buttons[2]?.pressed || gp.buttons[3]?.pressed) {
        bits |= INPUT.ACTION;
      }
      return bits;
    } catch {
      return 0;
    }
  }
}
