/**
 * VR locomotion input: thumbsticks as before, and touchpads as a left stick.
 *
 * Quest controllers (and any controller with a thumbstick) keep the classic
 * layout: the left stick walks, the right stick turns. They are read exactly as
 * they always were (`xr-standard` axes 2/3, or 0/1 on a two-axis pad).
 *
 * A controller with a touchpad and no thumbstick (XREAL Aura, older Android XR
 * and Daydream-style pads: `xr-standard` axes 0/1 with button 2 "touched"),
 * found from its input profile or by watching what it reports, works like a
 * stick under your finger:
 * the finger's offset from the pad's centre is the stick.
 *  - Only one such input (any handedness, including 'none'): up walks forward,
 *    down walks back, sideways turns (smooth or snap, per the comfort setting);
 *    a diagonal walks and turns in proportion. Each axis has a small dead zone
 *    that grows with the other axis, so walking straight never drifts into a
 *    turn and turning never creeps forward.
 *  - Two touchpads: the left one walks (sideways strafes), the right one turns.
 *  - To the edge of the pad (beyond 0.85 of the radius, mostly forward): run.
 *  - Lifting the finger stops: once the pad has reported "touched" (on button
 *    2, or any button past the trigger and squeeze that lights up while the
 *    finger moves) we gate on it, since some pads keep reporting the last
 *    position after release. A pad that never reports it counts off-centre
 *    axes as the finger, until they freeze for PAD_STALE seconds.
 *  - The finger's axes: 0/1 normally; a pad (known from its profile) whose
 *    2/3 move instead is read there (whichever pair moved last).
 * A thumbstick controller that reports handedness 'none' works the same way
 * as a single pad (it is the only thing that can move you).
 *
 * Hands (hand tracking) are never read here; pinch / point-to-teleport are untouched.
 */

import { asStickTurn, gaitFor, padToLoco, PAD_DEAD, PAD_RUN, type RunLatch } from './locofallback';

export interface PadButton {
  pressed: boolean;
  touched?: boolean;
  value?: number;
}

export interface PadGamepad {
  axes: readonly number[];
  buttons: readonly (PadButton | null | undefined)[];
}

export interface PadSource {
  handedness: string;
  gamepad: PadGamepad;
  isHand?: boolean;
  /** The input source's WebXR input profiles (e.g. 'generic-trigger-touchpad'), when known. */
  profiles?: readonly string[];
}

export interface LocoInput {
  /** Stick-convention movement: x right, y down (-1 is forward). */
  moveX: number;
  moveY: number;
  /** Turning, stick-convention (positive turns right); same thresholds as a right stick. */
  turnX: number;
  /** Set when a touchpad is driving: walk (with `walkK` 0..1 of the way to a full walk) or run. Null: a stick (speed from its push). */
  gait: null | 'walk' | 'run';
  walkK: number;
  /** A touchpad-only controller is connected (no thumbstick anywhere). */
  padOnly: boolean;
}

export { PAD_DEAD, PAD_RUN, PAD_RUN_OUT } from './locofallback';
/** Smallest axis value that counts as activity (noise floor). */
const NOISE = 0.05;
/** The cross-axis dead zone grows by this × the other axis. */
const CROSS = 0.2;
/**
 * A pad that never says "touched": its axes off centre count as the finger,
 * unless they haven't changed at all for this long (s): some pads keep
 * reporting the last position after the finger lifts.
 */
export const PAD_STALE = 0.6;

interface PadState {
  /** Ever reported a thumbstick (axes 2/3 moved, or its button touched). */
  stick: boolean;
  /** Ever reported touchpad activity (axes moved, or its button touched/pressed). */
  pad: boolean;
  /** The profile says touchpad and no thumbstick: axes 2/3 moving don't make it a stick. */
  padProfile: boolean;
  /** The button that reports the finger on the pad ("touched"; -1 until one has). We gate on it. */
  touchBtn: number;
  /** Which axes pair the finger is on (0: axes 0/1, 1: axes 2/3), from whichever moved last. */
  pair: 0 | 1;
  /** Last axes values, and when the finger pair last changed (s). */
  last: number[];
  changedAt: number;
}

const mag = (x: number, y: number) => Math.hypot(x, y);

export class PadLocomotion {
  private state = new WeakMap<object, PadState>();
  private latch: RunLatch = { running: false };
  private now = 0;
  /** A thumbstick controller is (or was) connected: the fallbacks (xrlocoinput.ts) stand down. */
  anyStick = false;

  private stateOf(gp: PadGamepad): PadState {
    let s = this.state.get(gp);
    if (!s) this.state.set(gp, (s = { stick: false, pad: false, padProfile: false, touchBtn: -1, pair: 0, last: [], changedAt: 0 }));
    return s;
  }

  /** Watches one source; true when it is a touchpad without a thumbstick. */
  private classify(src: PadSource): boolean {
    if (src.isHand) return false;
    const gp = src.gamepad;
    const s = this.stateOf(gp);
    // The input profile says what it has: a thumbstick (Quest, WMR, Pico...) is always a stick
    // controller; a touchpad with no thumbstick is a pad from the start (so the hint can show).
    const prof = (src.profiles ?? []).join(' ');
    if (/thumbstick/i.test(prof)) s.stick = true;
    else if (/touchpad/i.test(prof)) s.pad = s.padProfile = true;
    const a = gp.axes;
    const b2 = gp.buttons[2];
    const b3 = gp.buttons[3];
    const moved = (i: number) => Math.abs(a[i] ?? 0) > NOISE;
    // Which pair the finger is on: whichever changed last (a pad may put its finger on axes 2/3).
    const changed = (i: number) => Math.abs((a[i] ?? 0) - (s.last[i] ?? 0)) > 1e-6;
    if (a.length >= 4 && (changed(2) || changed(3)) && (moved(2) || moved(3)) && !(changed(0) || changed(1))) s.pair = 1;
    else if ((changed(0) || changed(1)) && (moved(0) || moved(1))) s.pair = 0;
    const p0 = 2 * s.pair;
    if (changed(p0) || changed(p0 + 1)) s.changedAt = this.now;
    s.last = [...a];
    if (!s.padProfile) {
      if (a.length >= 4 && (moved(2) || moved(3))) s.stick = true;
      // A touched thumbstick button means a thumbstick (Quest's rests report it), unless its axes have never moved and the pad has.
      if (b3?.touched && a.length >= 4 && !s.pad) s.stick = true;
    }
    if (b2?.touched || b2?.pressed) {
      if (b2.touched) s.touchBtn = 2;
      if (a.length >= 2) s.pad = true;
    }
    if (a.length >= 2 && (moved(0) || moved(1))) s.pad = true;
    // A pad that reports touch on another button (not the trigger or squeeze) while the finger moves.
    if (s.touchBtn < 0 && s.pad && !s.stick && (moved(p0) || moved(p0 + 1)))
      for (let i = 2; i < gp.buttons.length; i++)
        if (gp.buttons[i]?.touched) {
          s.touchBtn = i;
          break;
        }
    return s.pad && !s.stick;
  }

  /** The finger on a pad: its offset from centre, or 0,0 when it isn't touching. */
  private finger(src: PadSource): [number, number] {
    const gp = src.gamepad;
    const s = this.stateOf(gp);
    const x = gp.axes[2 * s.pair] ?? 0,
      y = gp.axes[2 * s.pair + 1] ?? 0;
    if (s.touchBtn >= 0) {
      const b = gp.buttons[s.touchBtn];
      if (!b || !(b.touched || b.pressed)) return [0, 0];
    } else if (this.now - s.changedAt > PAD_STALE) {
      // Never says "touched", and frozen: the finger has lifted and it's showing the last spot.
      const b = gp.buttons[2];
      if (!b?.pressed) return [0, 0];
    }
    return [x, y];
  }

  /** The thumbstick of a stick controller, read as it always was. */
  private static stick(gp: PadGamepad): [number, number] {
    const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] ?? 0;
    const ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] ?? 0;
    return [ax ?? 0, ay ?? 0];
  }

  /** `now`: seconds (for the stale-pad timeout); defaults to the clock. */
  read(sources: readonly PadSource[], now = performance.now() / 1000): LocoInput {
    this.now = now;
    const out: LocoInput = { moveX: 0, moveY: 0, turnX: 0, gait: null, walkK: 0, padOnly: false };
    const pads: { src: PadSource; xy: [number, number]; pad: boolean }[] = [];
    let anyStick = false,
      anyPad = false;
    for (const src of sources) {
      const isPad = this.classify(src);
      if (!src.isHand && this.stateOf(src.gamepad).stick) anyStick = true;
      if (isPad) {
        anyPad = true;
        pads.push({ src, xy: this.finger(src), pad: true });
      } else if (src.handedness === 'none' && !src.isHand) {
        // A thumbstick with no hand: the only thing that can move you, so it moves and turns like a single pad.
        pads.push({ src, xy: PadLocomotion.stick(src.gamepad), pad: false });
      } else {
        // Thumbsticks, exactly as before: left walks, anything else turns.
        const [ax, ay] = PadLocomotion.stick(src.gamepad);
        if (src.handedness === 'left') {
          out.moveX = ax;
          out.moveY = ay;
        } else {
          out.turnX = ax;
        }
      }
    }
    out.padOnly = anyPad && !anyStick;
    this.anyStick = anyStick;
    if (!pads.length) {
      this.latch.running = false;
      return out;
    }
    if (pads.length === 1) {
      const [x, y] = pads[0].xy;
      const l = padToLoco(x, y, this.latch);
      out.moveX = l.moveX;
      out.moveY = l.moveY;
      out.turnX = l.turnX;
      out.gait = l.gait;
      out.walkK = l.walkK;
      return out;
    }
    // Two (or more): the left one (or the one with no hand) walks, another one turns.
    const mover = pads.find((p) => p.src.handedness === 'left') ?? pads.find((p) => p.src.handedness === 'none') ?? pads[0];
    const turner = pads.find((p) => p !== mover)!;
    const [mx, my] = mover.xy;
    const r = mag(mx, my);
    if (r >= PAD_DEAD) {
      out.moveX = mx;
      out.moveY = my;
      const g = gaitFor(this.latch, r, -my, (r - PAD_DEAD) / (PAD_RUN - PAD_DEAD));
      out.gait = g.gait;
      out.walkK = g.walkK;
    } else this.latch.running = false;
    const [tx, ty] = turner.xy;
    const xDead = PAD_DEAD + CROSS * Math.abs(ty);
    if (Math.abs(tx) > xDead) out.turnX = asStickTurn((Math.abs(tx) - xDead) / (1 - xDead), Math.sign(tx));
    return out;
  }
}
