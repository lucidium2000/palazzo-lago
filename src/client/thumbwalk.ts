/**
 * Walking with your thumb (hand tracking with no controller: XREAL Aura,
 * Quest hands). Pure logic; the wiring is xrlocoinput.ts.
 *
 * Hold your left hand up in view with the thumb stuck out:
 *  - the THUMB steers: pointing up walks you forward (where you look), to
 *    your left sidesteps left, to your right sidesteps right; in between
 *    blends (forward-left, forward-right). A small dead zone round straight
 *    up keeps a slightly tilted thumb going straight. Thumb pointing down (or
 *    tucked in) stops: no walking backwards you can't see.
 *  - the HAND sets the pace: a closed fist (a thumbs-up) walks, an open hand
 *    with the thumb out runs (sidestepping stays at a walk).
 *  - a quick SQUEEZE jumps: open hand → fist → open again inside
 *    THUMB.squeeze s; while walking on a fist, open and close it again
 *    inside THUMB.regrip s.
 *
 * The pose must be held THUMB.hold s before you move (so a hand passing
 * through it on its way to something else doesn't), and lowering the hand,
 * tucking the thumb or opening a fist into a flat palm stops at once (a
 * quick ease-out). Everything is read from joint POSITIONS only (WebXR hand
 * joint names), so runtimes with other joint orientations or a few joints
 * missing (no metacarpals) read the same.
 *
 * What it must never be confused with: a palm turned up (the chip tray and
 * the table options pane: a thumbs-up has the palm facing sideways), a
 * pointing finger (index out, others curled), a pinch (thumb on the index
 * tip: not "out"), a wave or high five (open hand, fingers up, palm away),
 * and whatever the wiring rules out (a fight, the cutscene, holding
 * something, a hand by somebody's head, an instrument, punch speed).
 */

import { FIST, NO_LOCO, inView, type LocoPart, type V3 } from './locofallback';

export const THUMB = {
  /** Pose held this long before you move (s). */
  hold: 0.15,
  /** Thumb within this of straight up (degrees, either way): straight ahead. */
  dead: 12,
  /** Tilted this far or more (degrees): a pure sidestep... */
  side: 65,
  /** ...up to this; further round (pointing down) stops. Moving: STOP_HYST more before it does. */
  stop: 125,
  /** Running only while heading within this (degrees) of straight ahead: sidesteps walk. */
  runMax: 50,
  /** Palm normal's upward part over this: the palm is up (the chip tray), not a thumbs-up. */
  palmUp: 0.75,
  /** The thumb's share in the frontal plane (head right / up): under this it points at you or away. */
  inPlane: 0.5,
  /** The thumb tip clear of the index and middle fingers' joints (m)... */
  clear: 0.035,
  /** ...and of the index knuckle (m). */
  knuckle: 0.045,
  /** A fist made from an open hand and opened again inside this (s) jumps. */
  squeeze: 0.4,
  /** ...it counts as "from an open hand" if the hand was open this recently (s). */
  fromOpen: 0.25,
  /** Walking on a fist: open and close again inside this (s) jumps. */
  regrip: 0.3,
  /** No second jump for this long (s). */
  jumpGap: 0.5,
  /** A half-open hand or a tucked thumb while moving keeps you going this long (s): a squeeze passing through. */
  grace: 0.12,
  /** After a stop, the pose back within this (s) moves you again without a new hold. */
  resume: 0.4,
  /** A new pace (fist ↔ open) must last this long (s) to change walk ↔ run. */
  gaitHold: 0.2,
  /** Direction smoothing (s, time constant). */
  smooth: 0.1,
  /** Ease in and out (s to full / to nothing). */
  easeIn: 0.15,
  easeOut: 0.1,
} as const;

const STOP_HYST = 10;

/** How to walk with your thumb, in one line (the hint, the help, the VR menu). */
export const THUMB_HINT = 'Thumbs up to walk · open hand + thumb up to run · thumb left/right to sidestep · squeeze to jump';

export type Joints = Partial<Record<string, V3>>;
export type Shape = 'fist' | 'open' | 'point' | 'mixed';

/** The joints the reading uses (WebXR hand joint names). */
export const THUMB_JOINTS = [
  'wrist',
  'thumb-metacarpal',
  'thumb-phalanx-proximal',
  'thumb-phalanx-distal',
  'thumb-tip',
  ...['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'].flatMap((f) => [`${f}-metacarpal`, `${f}-phalanx-proximal`, `${f}-phalanx-intermediate`, `${f}-phalanx-distal`, `${f}-tip`]),
] as const;

const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'] as const;

/** One hand, read this frame. */
export interface HandRead {
  shape: Shape;
  /** Curl of index..pinky (0 straight, 1 curled into the palm). */
  curls: [number, number, number, number];
  /** The thumb is stuck out (clear of the fingers, not tucked or pinching). */
  thumbOut: boolean;
  /** The thumb's angle in the frontal plane (degrees: 0 up, + toward your right, ±180 down). */
  thumbAngle: number;
  /** How much of the thumb lies in that plane (0..1). */
  inPlane: number;
  /** The palm normal's upward part (1: palm straight up). */
  palmUp: number;
  /** The palm normal along where you face (1: palm facing away from you). */
  palmAway: number;
  /** The fingers' direction's upward part (wrist to middle knuckle). */
  fingersUp: number;
  /** Middle of the palm. */
  at: V3;
  /** The thumb tip (for the indicator). */
  tip: V3;
}

// --- Vector helpers (plain objects: the reading is pure) ---------------------------

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: V3) => Math.hypot(a.x, a.y, a.z);
const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
const angle = (a: V3, b: V3) => {
  const l = len(a) * len(b);
  return l < 1e-12 ? 0 : Math.acos(Math.max(-1, Math.min(1, dot(a, b) / l)));
};
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * A finger's curl from positions: the larger of the bend along its bones (wrist or metacarpal
 * onward, where reported) and how far the tip has come back toward the wrist (fingers.ts does the
 * same for the hand mesh). Null when the knuckle or tip is missing.
 */
export function fingerCurl(j: Joints, f: string): number | null {
  const w = j['wrist'],
    k = j[`${f}-phalanx-proximal`],
    t = j[`${f}-tip`];
  if (!w || !k || !t) return null;
  const kd = dist(k, w);
  if (kd < 1e-4) return null;
  const reach = clamp01((1.85 - dist(t, w) / kd) / (1.85 - 1.15));
  const chain = [j[`${f}-metacarpal`] ?? w, k, j[`${f}-phalanx-intermediate`], j[`${f}-phalanx-distal`], t].filter((p): p is V3 => !!p);
  let bend = 0;
  for (let i = 1; i < chain.length - 1; i++) bend += angle(sub(chain[i], chain[i - 1]), sub(chain[i + 1], chain[i]));
  return Math.max(reach, clamp01(bend / 4.0));
}

/** Curls → the hand's shape. */
export function shapeOf(c: readonly number[]): Shape {
  const [i, m, r, p] = c;
  const rest = (m + r + p) / 3;
  if (i > 0.5 && m > 0.5 && (r + p) / 2 > 0.45) return 'fist';
  if (i < 0.35 && rest > 0.5) return 'point';
  if (i < 0.35 && m < 0.35 && (r + p) / 2 < 0.45) return 'open';
  return 'mixed';
}

/**
 * Reads one tracked hand (world positions by WebXR joint name) against your head's yaw (radians,
 * 0 looks toward -Z). Null when the joints it needs aren't there.
 */
export function readHand(j: Joints, side: 'left' | 'right', yaw: number): HandRead | null {
  const w = j['wrist'],
    tb = j['thumb-phalanx-proximal'] ?? j['thumb-metacarpal'],
    tip = j['thumb-tip'],
    ik = j['index-finger-phalanx-proximal'],
    mk = j['middle-finger-phalanx-proximal'],
    pk = j['pinky-finger-phalanx-proximal'] ?? j['ring-finger-phalanx-proximal'];
  if (!w || !tb || !tip || !ik || !mk || !pk) return null;
  const curls = FINGERS.map((f) => fingerCurl(j, f) ?? 0.5) as HandRead['curls'];
  // Palm normal (out of the palm): knuckle line across the fingers' direction, by handedness.
  const fwd = norm(sub(mk, w));
  const across = sub(ik, pk);
  let palm = norm(cross(fwd, across));
  if (side === 'right') palm = { x: -palm.x, y: -palm.y, z: -palm.z };
  // The head's frame, level: right and up (the frontal plane), and forward.
  const right: V3 = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  const ahead: V3 = { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) };
  // The thumb: from its base joint to the tip.
  const th = sub(tip, tb);
  const tl = len(th);
  const tx = dot(th, right),
    ty = th.y;
  const inPlane = tl > 1e-4 ? Math.hypot(tx, ty) / tl : 0;
  // Out: the tip well clear of the index and middle fingers (a tucked thumb lies across them; a pinch touches the index tip).
  let clear = Infinity;
  for (const f of ['index-finger', 'middle-finger'])
    for (const n of ['phalanx-intermediate', 'phalanx-distal', 'tip']) {
      const p = j[`${f}-${n}`];
      if (p) clear = Math.min(clear, dist(tip, p));
    }
  const thumbOut = tl > 0.02 && clear > THUMB.clear && dist(tip, ik) > THUMB.knuckle;
  return {
    shape: shapeOf(curls),
    curls,
    thumbOut,
    thumbAngle: (Math.atan2(tx, ty) * 180) / Math.PI,
    inPlane,
    palmUp: palm.y,
    palmAway: dot(palm, ahead),
    fingersUp: fwd.y,
    at: { x: (w.x + mk.x) / 2, y: (w.y + mk.y) / 2, z: (w.z + mk.z) / 2 },
    tip: { ...tip },
  };
}

/**
 * The heading for a thumb angle (degrees, 0 up, + right) → degrees off straight ahead (+ right),
 * or null for a thumb pointing down. `stop` widens the "still going" range (hysteresis).
 */
export function thumbHeading(a: number, stop: number = THUMB.stop): number | null {
  const m = Math.abs(a),
    s = Math.sign(a);
  if (m <= THUMB.dead) return 0;
  if (m >= stop) return null;
  if (m >= THUMB.side) return 90 * s;
  return ((90 * (m - THUMB.dead)) / (THUMB.side - THUMB.dead)) * s;
}

export interface ThumbPose {
  gait: 'walk' | 'run' | null;
  /** Heading off straight ahead (degrees, + right). */
  heading: number;
  /** Why it isn't a walking pose ('' when it is). */
  why: string;
}

/** One reading → a walking pose (or why not). `moving`: already on the move (the stop has hysteresis). */
export function classify(r: HandRead, moving = false): ThumbPose {
  const no = (why: string): ThumbPose => ({ gait: null, heading: 0, why });
  if (r.shape === 'point') return no('pointing');
  if (r.palmUp > THUMB.palmUp) return no('palm up');
  if (!r.thumbOut) return no('thumb in');
  if (r.inPlane < THUMB.inPlane) return no('thumb toward you');
  const h = thumbHeading(r.thumbAngle, THUMB.stop + (moving ? STOP_HYST : 0));
  if (h === null) return no('thumb down');
  if (r.shape === 'mixed') return no('hand half open');
  // A wave or a high five: open, fingers up, palm away from you.
  if (r.shape === 'open' && r.palmAway > 0.6 && r.fingersUp > 0.6) return no('wave');
  return { gait: r.shape === 'open' ? 'run' : 'walk', heading: h, why: '' };
}

/** One frame for the walker (world frame). */
export interface ThumbFrame {
  /** The hand read this frame (null: not tracked). */
  read: HandRead | null;
  head: V3;
  look: V3;
  /** The hand's speed relative to you (m/s). */
  speed: number;
  fighting: boolean;
  holding: boolean;
  /** By somebody's head or a friend's hand (slaps, punches, fist bumps, high fives, handshakes). */
  nearHead: boolean;
  /** Anything else that owns the hand now (the cutscene, the chip tray, an instrument...): '' nothing. */
  busy?: string;
  /** Something that only keeps a walk from STARTING (the hand by something to grab, the table pointer on a spot): '' nothing. */
  noStart?: string;
}

/** The walker: hold-to-start, pace, heading smoothing, stops, squeeze jumps. */
export class ThumbWalk {
  private t = 0;
  /** Seconds the walking pose has been held (before moving). */
  private armT = 0;
  private moving = false;
  private gait: 'walk' | 'run' = 'walk';
  private gaitT = 0;
  private graceT = 0;
  /** When a move last stopped on a hand-shape change (for a quick resume); -1 none. */
  private stoppedAt = -1;
  /** Smoothed heading (degrees, + right). */
  heading = 0;
  /** 0..1: how much of a walk (eased). */
  level = 0;
  /** Set for the frame a squeeze asks for a jump. */
  jumped = false;
  /** Why it isn't moving ('' when it is), for the check and the controls test. */
  why = 'no hand';
  /** The last pose read (for the indicator and the check). */
  pose: ThumbPose = { gait: null, heading: 0, why: 'no hand' };
  // Squeeze tracking.
  private lastOpen = -1e9;
  private fistAt = -1;
  private fistFromOpen = false;
  private openAt = -1;
  private spoiled = false;
  private lastJump = -1e9;
  private prevShape: Shape | null = null;
  /** The last hand read (for the check). */
  private lastRead: HandRead | null = null;

  /** What rules the hand out altogether this frame ('' nothing). */
  blocker(f: ThumbFrame): string {
    if (!f.read) return 'no hand';
    if (f.fighting) return 'fight';
    if (f.busy) return f.busy;
    if (f.holding) return 'holding';
    if (f.nearHead) return 'near someone';
    if (f.speed > FIST.punch) return 'punch speed';
    if (!inView({ at: f.read.at, head: f.head, look: f.look })) return 'out of view';
    return '';
  }

  update(dt: number, f: ThumbFrame): LocoPart {
    this.t += dt;
    this.jumped = false;
    this.lastRead = f.read;
    const block = this.blocker(f);
    this.squeeze(f.read && !block ? f.read.shape : null, block !== '');
    const pose = block ? { gait: null, heading: 0, why: block } : classify(f.read!, this.moving);
    this.pose = pose;
    if (pose.gait) {
      this.graceT = 0;
      if (!this.moving && f.noStart) {
        this.armT = 0;
        this.why = f.noStart;
      } else if (!this.moving) {
        this.armT += dt;
        const resume = this.stoppedAt >= 0 && this.t - this.stoppedAt <= THUMB.resume;
        if (this.armT >= THUMB.hold || resume) {
          this.moving = true;
          this.gait = pose.gait;
          this.gaitT = 0;
          if (this.level <= 0) this.heading = pose.heading;
        }
      } else if (pose.gait !== this.gait) {
        this.gaitT += dt;
        if (this.gaitT >= THUMB.gaitHold) {
          this.gait = pose.gait;
          this.gaitT = 0;
        }
      } else this.gaitT = 0;
      if (this.moving) this.heading += (pose.heading - this.heading) * (1 - Math.exp(-dt / THUMB.smooth));
      if (!f.noStart || this.moving) this.why = this.moving ? '' : 'holding…';
    } else {
      this.armT = 0;
      this.why = pose.why;
      if (this.moving) {
        // A squeeze passing through (half open, thumb tucked a moment) keeps you going briefly; anything else stops now.
        const soft = !block && (pose.why === 'hand half open' || pose.why === 'thumb in' || pose.why === 'thumb toward you');
        this.graceT += dt;
        if (!soft || this.graceT > THUMB.grace) {
          this.moving = false;
          this.stoppedAt = block ? -1 : this.t;
        }
      }
      if (block) this.stoppedAt = -1;
    }
    this.level = this.moving ? Math.min(1, this.level + dt / THUMB.easeIn) : Math.max(0, this.level - dt / THUMB.easeOut);
    if (this.level <= 0) return { ...NO_LOCO };
    const a = (this.heading * Math.PI) / 180;
    const run = this.gait === 'run' && Math.abs(this.heading) <= THUMB.runMax;
    return { moveX: Math.sin(a), moveY: -Math.cos(a), turnX: 0, gait: run ? 'run' : 'walk', walkK: this.level };
  }

  /** Squeeze jumps from the hand's shape (null: no usable hand; `spoil`: something rules the hand out). */
  private squeeze(shape: Shape | null, spoil: boolean) {
    const t = this.t;
    const prev = this.prevShape;
    this.prevShape = shape;
    if (spoil || shape === null || shape === 'point') {
      this.spoiled = true;
      this.fistAt = -1;
      this.openAt = -1;
      return;
    }
    const jump = () => {
      if (t - this.lastJump >= THUMB.jumpGap) {
        this.jumped = true;
        this.lastJump = t;
      }
    };
    if (shape === 'fist' && prev !== 'fist') {
      // Open hand → fist: a squeeze may be starting. Fist → open → fist quickly while walking: a re-grip jump.
      if (this.openAt >= 0 && t - this.openAt <= THUMB.regrip && this.moving && !this.spoiled) jump();
      this.openAt = -1;
      if (prev !== 'mixed' || this.fistAt < 0) {
        this.fistAt = t;
        this.fistFromOpen = t - this.lastOpen <= THUMB.fromOpen;
        this.spoiled = false;
      }
    }
    if (shape === 'open') {
      if (this.fistAt >= 0 && this.fistFromOpen && !this.spoiled && t - this.fistAt <= THUMB.squeeze) jump();
      if (this.fistAt >= 0) {
        // Opened out of a fist: the re-grip window starts (only a fist held a while: not the squeeze just done).
        this.openAt = t - this.fistAt > THUMB.squeeze && this.moving ? t : -1;
        this.spoiled = false;
      }
      this.fistAt = -1;
      this.lastOpen = t;
    }
  }

  get walkingNow() {
    return this.moving;
  }

  /** Walk or run as it is now (null: still). */
  get gaitNow(): 'walk' | 'run' | null {
    if (!this.moving) return null;
    return this.gait === 'run' && Math.abs(this.heading) <= THUMB.runMax ? 'run' : 'walk';
  }

  /** One line for the VR menu's walk check: what it does, and what it reads (for tuning on a headset). */
  describe(): string {
    const g = this.gaitNow;
    const head = Math.round(this.heading);
    const where = head === 0 ? 'ahead' : `${Math.abs(head)}° ${head > 0 ? 'right' : 'left'}`;
    const r = this.lastRead;
    const seen = r ? ` · ${r.shape}, thumb ${r.thumbOut ? `${Math.round(r.thumbAngle)}°` : 'in'}, palm up ${r.palmUp.toFixed(2)}` : '';
    return (g ? `Thumb walk: ${g === 'run' ? 'running' : 'walking'} ${where}` : `Thumb walk: still (${this.why || this.pose.why || 'ready'})`) + seen;
  }

  reset() {
    this.armT = 0;
    this.moving = false;
    this.graceT = 0;
    this.gaitT = 0;
    this.stoppedAt = -1;
    this.level = 0;
    this.jumped = false;
    this.fistAt = -1;
    this.openAt = -1;
    this.prevShape = null;
    this.lastRead = null;
    this.why = 'no hand';
  }
}
