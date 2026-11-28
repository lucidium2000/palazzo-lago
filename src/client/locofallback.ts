/**
 * VR locomotion fallbacks for devices without a thumbstick (pure logic; the
 * wiring is xrlocoinput.ts). Every fallback ends up as a "virtual pad": an
 * offset x (right) and y (stick convention, -1 is forward) in the unit
 * circle, read by `padToLoco` exactly like a single touchpad (padmove.ts):
 * up walks, to the edge runs, sideways turns.
 *
 *  - FistWalk: hand tracking (XREAL Aura and other hands-only sessions). A
 *    closed left fist held in view walks you where you look; a quick left
 *    squeeze jumps.
 *  - DragStick: a press-and-drag (a transient pointer's ray, a DOM pointer,
 *    a left-hand pinch) acts as a stick once it has moved past a tap
 *    threshold, so a quick tap is still a click.
 *  - WheelStick: two-finger trackpad scrolling, decaying when it stops.
 *  - keysLoco: arrow keys / WASD.
 */

export interface LocoPart {
  moveX: number;
  moveY: number;
  turnX: number;
  gait: null | 'walk' | 'run';
  walkK: number;
}

export const NO_LOCO: Readonly<LocoPart> = Object.freeze({ moveX: 0, moveY: 0, turnX: 0, gait: null, walkK: 0 });

/** Dead zone at the pad's centre (fraction of its radius). */
export const PAD_DEAD = 0.15;
/** Beyond this (fraction of the radius, mostly forward) you run... */
export const PAD_RUN = 0.85;
/** ...and keep running until you come back inside this. */
export const PAD_RUN_OUT = 0.78;
/** The cross-axis dead zone grows by this × the other axis. */
const CROSS = 0.2;

/** A turn amount 0..1 written so the stick turning code (15% dead zone, snap past 0.7) reads it one to one. */
export const asStickTurn = (k: number, sign: number) => (k > 0 ? sign * (0.15 + 0.85 * Math.min(1, k)) : 0);

/** Running hysteresis for one virtual pad. */
export interface RunLatch {
  running: boolean;
}

/**
 * One pad under a finger (x right, y down: -1 forward) to walking and turning:
 * up walks forward, down walks back, sideways turns, a diagonal does both. Each
 * axis has a dead zone that grows with the other, so walking straight never
 * drifts into a turn. Past PAD_RUN (mostly forward) runs.
 */
export function padToLoco(x: number, y: number, latch: RunLatch): LocoPart {
  const out: LocoPart = { moveX: 0, moveY: 0, turnX: 0, gait: null, walkK: 0 };
  const r = Math.hypot(x, y);
  if (r < PAD_DEAD) {
    latch.running = false;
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
    out.moveY = Math.sign(y);
    const g = gaitFor(latch, r, -y, moveK / ((PAD_RUN - yDead) / (1 - yDead)));
    out.gait = g.gait;
    out.walkK = g.walkK;
  } else latch.running = false;
  return out;
}

/** Run past the edge (mostly forward), with a little hysteresis. */
export function gaitFor(latch: RunLatch, r: number, fwd: number, k: number): { gait: 'walk' | 'run'; walkK: number } {
  const forwardish = fwd > 0.5 * r;
  latch.running = forwardish && r > (latch.running ? PAD_RUN_OUT : PAD_RUN);
  return latch.running ? { gait: 'run', walkK: 1 } : { gait: 'walk', walkK: Math.max(0, Math.min(1, k)) };
}

/** Does this part move or turn you? */
export const locoActive = (l: LocoPart) => l.gait !== null || Math.hypot(l.moveX, l.moveY) > PAD_DEAD || Math.abs(l.turnX) > PAD_DEAD;

/**
 * The world direction (x, z) a stick-convention input walks you, for a head
 * yaw (radians, 0 looks toward -Z): forward is where you look.
 */
export function stickDir(yaw: number, nx: number, ny: number): [number, number] {
  const fwdX = -Math.sin(yaw),
    fwdZ = -Math.cos(yaw);
  const rightX = Math.cos(yaw),
    rightZ = -Math.sin(yaw);
  const x = fwdX * -ny + rightX * nx,
    z = fwdZ * -ny + rightZ * nx;
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
}

// --- Press and drag --------------------------------------------------------------

/**
 * A press-and-drag as a stick. Offsets come in "x right, up positive" in any
 * unit; `full` of them is a full push, and nothing happens until the drag has
 * gone `tap` from where it started (so a quick tap stays a tap: `dragging`
 * says whether it became a drag, to cancel the click).
 */
export class DragStick {
  down = false;
  /** Moved past the tap threshold since the press: it's driving (and isn't a click). */
  dragging = false;
  private ox = 0;
  private oy = 0;
  private x = 0;
  private y = 0;

  constructor(
    readonly full: number,
    readonly tap: number,
  ) {}

  start(x = 0, y = 0) {
    this.down = true;
    this.dragging = false;
    this.ox = this.x = x;
    this.oy = this.y = y;
  }

  move(x: number, y: number) {
    if (!this.down) return;
    this.x = x;
    this.y = y;
    if (!this.dragging && Math.hypot(x - this.ox, y - this.oy) > this.tap) this.dragging = true;
  }

  /** Adds a relative movement (pointer-lock style movementX/Y, already converted to up-positive). */
  moveBy(dx: number, dy: number) {
    this.move(this.x + dx, this.y + dy);
  }

  end() {
    this.down = false;
    this.dragging = false;
  }

  /** Stick convention (x right, y down), clamped to the unit circle; 0,0 until it's a drag. */
  stick(): [number, number] {
    if (!this.down || !this.dragging) return [0, 0];
    let sx = (this.x - this.ox) / this.full,
      sy = -(this.y - this.oy) / this.full;
    const r = Math.hypot(sx, sy);
    if (r > 1) {
      sx /= r;
      sy /= r;
    }
    return [sx, sy];
  }
}

// --- Wheel ------------------------------------------------------------------------

/** Pixels per wheel line / page (WheelEvent.deltaMode 1 / 2). */
const LINE_PX = 16;
const PAGE_PX = 400;

/**
 * Two-finger trackpad scrolling as a stick: each scroll adds to a level (deltaY
 * forward/back, deltaX turn) that decays with time constant `tau`, so a steady
 * scroll holds a steady push and stopping lets it fade out. A scroll of `full`
 * pixels is a full push at once; a steady `full / tau` px/s holds it there.
 * deltaY > 0 (fingers swiped up with natural scrolling) walks forward.
 */
export class WheelStick {
  fwd = 0;
  turn = 0;

  constructor(
    readonly full = 150,
    readonly tau = 0.25,
  ) {}

  add(dx: number, dy: number, mode = 0) {
    const k = mode === 1 ? LINE_PX : mode === 2 ? PAGE_PX : 1;
    this.fwd = clamp1(this.fwd + (dy * k) / this.full);
    this.turn = clamp1(this.turn + (dx * k) / this.full);
  }

  update(dt: number) {
    const d = Math.exp(-dt / this.tau);
    this.fwd *= d;
    this.turn *= d;
    if (Math.abs(this.fwd) < 0.01) this.fwd = 0;
    if (Math.abs(this.turn) < 0.01) this.turn = 0;
  }

  /** Stick convention (x right, y down). */
  stick(): [number, number] {
    return [this.turn, -this.fwd];
  }
}

const clamp1 = (v: number) => Math.max(-1.2, Math.min(1.2, v));

// --- Keys -------------------------------------------------------------------------

/** Arrow keys and WASD in VR: W/↑ forward, S/↓ back, A/D sidestep, ←/→ (or Q/E) turn, Shift runs. */
export function keysLoco(keys: ReadonlySet<string>): LocoPart {
  const k = (c: string) => keys.has(c);
  const f = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
  const s = (k('KeyD') ? 1 : 0) - (k('KeyA') ? 1 : 0);
  const t = (k('ArrowRight') || k('KeyE') ? 1 : 0) - (k('ArrowLeft') || k('KeyQ') ? 1 : 0);
  const run = k('ShiftLeft') || k('ShiftRight');
  const out: LocoPart = { moveX: 0, moveY: 0, turnX: t, gait: null, walkK: 0 };
  if (f || s) {
    const l = Math.hypot(f, s);
    out.moveX = s / l;
    out.moveY = -f / l;
    out.gait = run && f > 0 ? 'run' : 'walk';
    out.walkK = 1;
  }
  return out;
}

// --- Transient pointer ray ----------------------------------------------------------

export interface V3 {
  x: number;
  y: number;
  z: number;
}

/** The ray angle that's a full push (radians, about 20°) and the ray-origin travel that is (metres). */
export const RAY_FULL_ANGLE = 0.35;
export const RAY_FULL_MOVE = 0.12;

/**
 * How far a pointer's ray has moved since the press, as a virtual pad offset
 * (x right, up positive; 1 is a full push). Directions and origins are in the
 * viewer's own frame (so turning your head doesn't count). The ray turning
 * (yaw right, pitch up) or its origin moving (right; up or forward) both count:
 * whichever moved more.
 */
export function rayOffset(startDir: V3, startOrigin: V3, dir: V3, origin: V3): [number, number] {
  const yaw = (d: V3) => Math.atan2(d.x, -d.z);
  const pitch = (d: V3) => Math.asin(Math.max(-1, Math.min(1, d.y / (Math.hypot(d.x, d.y, d.z) || 1))));
  let dyaw = yaw(dir) - yaw(startDir);
  if (dyaw > Math.PI) dyaw -= 2 * Math.PI;
  if (dyaw < -Math.PI) dyaw += 2 * Math.PI;
  const ax = dyaw / RAY_FULL_ANGLE,
    ay = (pitch(dir) - pitch(startDir)) / RAY_FULL_ANGLE;
  const ox = origin.x - startOrigin.x,
    oup = origin.y - startOrigin.y,
    ofwd = -(origin.z - startOrigin.z);
  const px = ox / RAY_FULL_MOVE,
    py = (Math.abs(oup) > Math.abs(ofwd) ? oup : ofwd) / RAY_FULL_MOVE;
  return Math.hypot(ax, ay) >= Math.hypot(px, py) ? [ax, ay] : [px, py];
}

// --- Left-hand pinch and drag ----------------------------------------------------------

/** A pinch drag starts driving past this (m) from where you pinched... */
export const PINCH_START = 0.06;
/** ...and this far (m) is a full push (beyond 0.85 of it, forward, runs). */
export const PINCH_FULL = 0.2;

/**
 * Left-hand pinch and drag as a joystick (hand tracking, no thumbstick): pinch
 * in empty space, move the pinched hand forward from where you pinched to walk,
 * further to run, sideways to turn; release stops. Positions are in the rig's
 * own frame (so walking doesn't drag the origin along) and directions are
 * taken from your head's yaw at the pinch.
 *
 * A pinch that wasn't `eligible` at its start (it grabbed something, a reply
 * prompt took it, it pressed a button, it was by a betting felt) never drives,
 * and one that grabs something mid-drag stops for good until released.
 */
export class PinchDrag {
  private stick = new DragStick(PINCH_FULL, PINCH_START);
  private origin: V3 = { x: 0, y: 0, z: 0 };
  private yaw = 0;
  private blocked = false;

  get dragging() {
    return this.stick.dragging && !this.blocked;
  }
  get down() {
    return this.stick.down;
  }
  /** Where the pinch started (rig frame), for the ring. */
  get from(): Readonly<V3> {
    return this.origin;
  }

  begin(at: V3, headYaw: number, eligible: boolean) {
    this.origin = { ...at };
    this.yaw = headYaw;
    this.blocked = !eligible;
    this.stick.start(0, 0);
  }

  /** This frame's pinch point (rig frame) and whether the hand is holding something now. */
  update(at: V3, grabbing: boolean): [number, number] {
    if (!this.stick.down) return [0, 0];
    if (grabbing) this.blocked = true;
    const dx = at.x - this.origin.x,
      dz = at.z - this.origin.z;
    const fwd = dx * -Math.sin(this.yaw) + dz * -Math.cos(this.yaw);
    const side = dx * Math.cos(this.yaw) + dz * -Math.sin(this.yaw);
    this.stick.move(side, fwd);
    return this.blocked ? [0, 0] : this.stick.stick();
  }

  end() {
    this.stick.end();
    this.blocked = false;
  }
}

// --- Left fist walks -----------------------------------------------------------------

export const FIST = {
  /** The fist has to be within this of where you're looking (degrees). */
  cone: 60,
  /** Held (a fist with the thumb out, in view, still enough) this long before you walk (s). */
  hold: 0.15,
  /** A squeeze (fist closed then opened, not walking) shorter than this jumps (s). */
  squeeze: 0.4,
  /** A fist moving faster than this (m/s, relative to you) is a punch: no walking (bodies.ts PUNCH_SPEED). */
  punch: 1.9,
  /** While walking, opening the hand and closing it again within this (s) jumps and walks on. */
  regrip: 0.3,
  /** Push the fist this much further out (m) than where it started the walk to run... */
  run: 0.15,
  /** ...and back inside this to walk again. */
  runOut: 0.1,
  /** Ease in and out (s to full / to nothing). */
  easeIn: 0.15,
  easeOut: 0.12,
} as const;

export interface FistFrame {
  /** The left hand is tracked (hand tracking) and its fingers are curled into a fist. */
  fist: boolean;
  /** Fist (palm) and head position, and the head's look direction: all in the same frame (the rig's). */
  at: V3;
  head: V3;
  look: V3;
  /** Fist speed relative to you (m/s). */
  speed: number;
  /** A fight is on (fight mode). */
  fighting: boolean;
  /** The hand holds something. */
  holding: boolean;
  /** The fist is within reach of somebody's head (a slap, a punch, a fist bump). */
  nearHead: boolean;
  /** The thumb: tucked in, stuck out level (walk) or up (run). Missing = tucked. */
  thumb?: 'in' | 'side' | 'up';
}

/**
 * Left fist = walk, and a quick left squeeze = jump (hand tracking): a closed
 * left fist held in view (within FIST.cone° of where you look) for FIST.hold
 * seconds walks you forward where you look; open the hand or drop it out of
 * view to stop. Push the fist a hand's width further out than where it started
 * to run. A fist closed and opened again before the walk starts (under
 * FIST.hold) jumps; while walking, opening the hand and closing it again within
 * FIST.regrip seconds jumps and keeps walking (no new hold).
 *
 * It stays out of fighting's way: a fist moving at punch speed neither starts
 * nor keeps a walk (and has to be held again) and never jumps, and nothing
 * happens in a fight, with the fist by somebody's head, or while the hand
 * holds something.
 */
export class FistWalk {
  private t = 0;
  /** Seconds the fist has been held (in view, still, allowed); -1 when it isn't closed. */
  private held = -1;
  /** This squeeze has been disqualified (moved fast, left view...): it won't jump. */
  private spoiled = false;
  /** Walking on the fist (past the hold). */
  private walking = false;
  /** When the hand opened while walking (for the re-grip jump); -1 none. */
  private openedAt = -1;
  private running = false;
  /** 0..1: how much of a walk (eased). */
  level = 0;
  /** Set for the frame a quick squeeze asks for a jump. */
  jumped = false;
  /** Why it isn't walking (for the controls test): '' when it is. */
  why = 'no fist';

  /** Is the gesture allowed and made this frame (before the hold time)? */
  gate(f: FistFrame): boolean {
    this.why = !f.fist ? 'no fist' : this.blocker(f);
    return this.why === '';
  }

  /** What stops the gesture apart from the hand being open ('' nothing). */
  private blocker(f: FistFrame): string {
    return f.fighting ? 'fight' : f.holding ? 'holding' : f.nearHead ? 'near a head' : f.speed > FIST.punch ? 'punch speed' : !inView(f) ? 'out of view' : '';
  }

  update(dt: number, f: FistFrame): LocoPart {
    this.t += dt;
    this.jumped = false;
    const ok = this.gate(f);
    const thumbOut = f.thumb === 'side' || f.thumb === 'up';
    if (ok) {
      if (this.held < 0) {
        // A new squeeze. Re-gripping straight after letting go of a walk: jump and walk on.
        this.held = 0;
        this.spoiled = false;
        if (this.openedAt >= 0 && this.t - this.openedAt <= FIST.regrip) {
          this.jumped = true;
          this.held = FIST.hold;
          this.spoiled = true; // this squeeze already jumped
        }
        this.openedAt = -1;
      } else this.held += dt;
      // Walk on a fist with the thumb stuck out (level: walk; up: run). A fist with the thumb
      // tucked in doesn't walk (and stops a walk): it's just a fist.
      if (!this.walking && thumbOut && this.held >= FIST.hold) {
        this.walking = true;
      } else if (this.walking && !thumbOut) {
        this.walking = false;
        this.spoiled = true;
      }
      if (!this.walking) this.why = thumbOut ? 'holding…' : 'thumb in';
    } else {
      // Opened cleanly (nothing else wrong) before the walk started: a quick squeeze jumps.
      if (this.held >= 0 && this.held < FIST.squeeze && !this.walking && !this.spoiled && !f.fist && this.blocker(f) === '') this.jumped = true;
      if (this.held >= 0 && this.walking && !f.fist && this.blocker(f) === '') this.openedAt = this.t;
      if (f.fist && this.held >= 0 && !this.walking) {
        // Still a fist, but out of view / too fast: it has to be held again, and won't jump.
        this.spoiled = true;
        this.held = 0;
      }
      if (!f.fist || this.walking) {
        this.held = -1;
        this.walking = false;
      }
      this.running = false;
    }
    if (this.walking) this.running = f.thumb === 'up';
    this.level = this.walking ? Math.min(1, this.level + dt / FIST.easeIn) : Math.max(0, this.level - dt / FIST.easeOut);
    if (this.level <= 0) return { ...NO_LOCO };
    return { moveX: 0, moveY: -1, turnX: 0, gait: this.running ? 'run' : 'walk', walkK: this.level };
  }

  get walkingNow() {
    return this.walking;
  }

  reset() {
    this.held = -1;
    this.walking = false;
    this.openedAt = -1;
    this.level = 0;
    this.running = false;
    this.jumped = false;
  }
}

/**
 * The controller jump button: A (button 4) on the right controller. Hands never
 * jump this way (hand tracking jumps with a quick left squeeze: FistWalk), so
 * the right hand is free for grabbing and fighting.
 */
export function controllerJump(sources: readonly { handedness: string; isHand?: boolean; gamepad: { buttons: readonly ({ pressed: boolean } | null | undefined)[] } }[]): boolean {
  return sources.some((s) => s.handedness === 'right' && !s.isHand && !!s.gamepad.buttons[4]?.pressed);
}

/** Is the point within FIST.cone° of the look direction? */
export function inView(f: Pick<FistFrame, 'at' | 'head' | 'look'>, coneDeg: number = FIST.cone): boolean {
  const dx = f.at.x - f.head.x,
    dy = f.at.y - f.head.y,
    dz = f.at.z - f.head.z;
  const l = Math.hypot(dx, dy, dz),
    ll = Math.hypot(f.look.x, f.look.y, f.look.z);
  if (l < 1e-4 || ll < 1e-4) return false;
  const cos = (dx * f.look.x + dy * f.look.y + dz * f.look.z) / (l * ll);
  return cos >= Math.cos((coneDeg * Math.PI) / 180);
}
