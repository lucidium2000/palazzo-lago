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
 *  - Lifting the finger stops: while the pad reports "touched" we trust it,
 *    since some pads keep reporting the last position after release.
 * A thumbstick controller that reports handedness 'none' works the same way
 * as a single pad (it is the only thing that can move you).
 *
 * Hands (hand tracking) are never read here; pinch / point-to-teleport are untouched.
 */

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

/** Dead zone at the pad's centre (fraction of its radius). */
export const PAD_DEAD = 0.15;
/** Beyond this (fraction of the radius, mostly forward) you run... */
export const PAD_RUN = 0.85;
/** ...and keep running until you come back inside this. */
export const PAD_RUN_OUT = 0.78;
/** The cross-axis dead zone grows by this × the other axis. */
const CROSS = 0.2;
/** Smallest axis value that counts as activity (noise floor). */
const NOISE = 0.05;

interface PadState {
  /** Ever reported a thumbstick (axes 2/3 moved, or its button touched). */
  stick: boolean;
  /** Ever reported touchpad activity (axes 0/1 moved, or its button touched/pressed). */
  pad: boolean;
  /** The pad reports "touched" (so we gate on it). */
  touchInfo: boolean;
}

const mag = (x: number, y: number) => Math.hypot(x, y);
/** A turn amount 0..1 written so the stick turning code (15% dead zone, snap past 0.7) reads it one to one. */
const asStickTurn = (k: number, sign: number) => (k > 0 ? sign * (0.15 + 0.85 * Math.min(1, k)) : 0);

export class PadLocomotion {
  private state = new WeakMap<object, PadState>();
  private running = false;

  private stateOf(gp: PadGamepad): PadState {
    let s = this.state.get(gp);
    if (!s) this.state.set(gp, (s = { stick: false, pad: false, touchInfo: false }));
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
    else if (/touchpad/i.test(prof)) s.pad = true;
    const a = gp.axes;
    const b2 = gp.buttons[2];
    const b3 = gp.buttons[3];
    if (a.length >= 4 && (Math.abs(a[2] ?? 0) > NOISE || Math.abs(a[3] ?? 0) > NOISE)) s.stick = true;
    // A touched thumbstick button means a thumbstick (Quest's rests report it), unless its axes have never moved and the pad has.
    if (b3?.touched && a.length >= 4 && !s.pad) s.stick = true;
    if (b2?.touched || b2?.pressed) {
      if (b2.touched) s.touchInfo = true;
      if (a.length >= 2) s.pad = true;
    }
    if (a.length >= 2 && (Math.abs(a[0] ?? 0) > NOISE || Math.abs(a[1] ?? 0) > NOISE)) s.pad = true;
    return s.pad && !s.stick;
  }

  /** The finger on a pad: its offset from centre, or 0,0 when it isn't touching. */
  private finger(src: PadSource): [number, number] {
    const gp = src.gamepad;
    const s = this.stateOf(gp);
    const x = gp.axes[0] ?? 0,
      y = gp.axes[1] ?? 0;
    if (s.touchInfo) {
      const b = gp.buttons[2];
      if (!b || !(b.touched || b.pressed)) return [0, 0];
    }
    return [x, y];
  }

  /** The thumbstick of a stick controller, read as it always was. */
  private static stick(gp: PadGamepad): [number, number] {
    const ax = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0] ?? 0;
    const ay = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1] ?? 0;
    return [ax ?? 0, ay ?? 0];
  }

  /** Run past the edge (mostly forward), with a little hysteresis. */
  private gaitFor(r: number, fwd: number, k: number): { gait: 'walk' | 'run'; walkK: number } {
    const forwardish = fwd > 0.5 * r;
    this.running = forwardish && r > (this.running ? PAD_RUN_OUT : PAD_RUN);
    return this.running ? { gait: 'run', walkK: 1 } : { gait: 'walk', walkK: Math.max(0, Math.min(1, k)) };
  }

  read(sources: readonly PadSource[]): LocoInput {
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
    if (!pads.length) {
      this.running = false;
      return out;
    }
    if (pads.length === 1) {
      const [x, y] = pads[0].xy;
      const r = mag(x, y);
      if (r < PAD_DEAD) {
        this.running = false;
        return out;
      }
      const ax = Math.abs(x),
        ay = Math.abs(y);
      const xDead = PAD_DEAD + CROSS * ay,
        yDead = PAD_DEAD + CROSS * ax;
      const turnK = ax > xDead ? (ax - xDead) / (1 - xDead) : 0;
      const moveK = ay > yDead ? (ay - yDead) / (1 - yDead) : 0;
      if (turnK > 0) out.turnX = asStickTurn(turnK, Math.sign(x));
      if (moveK > 0) {
        out.moveX = 0;
        out.moveY = Math.sign(y);
        const g = this.gaitFor(r, -y, moveK / ((PAD_RUN - yDead) / (1 - yDead)));
        out.gait = g.gait;
        out.walkK = g.walkK;
      } else this.running = false;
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
      const g = this.gaitFor(r, -my, (r - PAD_DEAD) / (PAD_RUN - PAD_DEAD));
      out.gait = g.gait;
      out.walkK = g.walkK;
    } else this.running = false;
    const [tx, ty] = turner.xy;
    const xDead = PAD_DEAD + CROSS * Math.abs(ty);
    if (Math.abs(tx) > xDead) out.turnX = asStickTurn((Math.abs(tx) - xDead) / (1 - xDead), Math.sign(tx));
    return out;
  }
}
