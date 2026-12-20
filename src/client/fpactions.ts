import * as THREE from 'three';
import type { FingerPose } from './fingers';

/**
 * What your hands do on a screen (fphands.ts), as timelines: a slap swung
 * across into a cheek, a jab, a hook, an uppercut, reaching for a glass and
 * closing on it, a throw, handing something over, a high five... Pure (no
 * scene): each is a few key poses in the camera's frame (x right, y up, -z
 * ahead), timed so the blow, the grab or the release happens at `contact`.
 *
 * A pose is where the palm is (its centre, on the skin: what touches a cheek
 * or meets a hand), which way the fingers run (`fwd`, wrist to fingertips)
 * and which way the palm faces (`palm`, out of it), and the finger curls.
 */

export type HandAct = 'slap' | 'jab' | 'hook' | 'uppercut' | 'grab' | 'throw' | 'give' | 'press' | 'place' | 'highfive' | 'fistbump' | 'handshake' | 'wave' | 'cheers';
export type Side = 'l' | 'r';

export interface ActSpec {
  /** Seconds, start to back at rest. */
  dur: number;
  /** Seconds in: the blow lands, the hand closes, the thing leaves the hand. */
  contact: number;
  /** The hand it's done with unless told otherwise. */
  side: Side;
  /** Whatever's in the hand goes with it (a throw, handing a drink over, a toast). */
  carries?: boolean;
  /** Friends see it (your avatar's arm follows the hand). */
  sync: boolean;
}

export const ACTS: Record<HandAct, ActSpec> = {
  slap: { dur: 0.6, contact: 0.25, side: 'r', sync: true },
  jab: { dur: 0.42, contact: 0.15, side: 'l', sync: true },
  hook: { dur: 0.62, contact: 0.25, side: 'r', sync: true },
  uppercut: { dur: 0.62, contact: 0.25, side: 'r', sync: true },
  grab: { dur: 0.5, contact: 0.3, side: 'r', sync: true },
  throw: { dur: 0.72, contact: 0.32, side: 'r', carries: true, sync: true },
  give: { dur: 0.85, contact: 0.36, side: 'r', carries: true, sync: true },
  press: { dur: 0.5, contact: 0.2, side: 'r', sync: true },
  place: { dur: 0.55, contact: 0.24, side: 'r', sync: true },
  highfive: { dur: 2.2, contact: 0.32, side: 'r', sync: false },
  fistbump: { dur: 2.0, contact: 0.3, side: 'r', sync: false },
  handshake: { dur: 2.2, contact: 0.35, side: 'r', sync: false },
  wave: { dur: 1.7, contact: 0.3, side: 'r', sync: true },
  cheers: { dur: 1.1, contact: 0.35, side: 'r', carries: true, sync: true },
};

export interface HandPose {
  /** The palm's centre (camera frame, metres). */
  p: THREE.Vector3;
  /** Wrist → fingertips (unit). */
  fwd: THREE.Vector3;
  /** Out of the palm (unit). */
  palm: THREE.Vector3;
  fingers: FingerPose;
}

export const newPose = (): HandPose => ({ p: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, -1), palm: new THREE.Vector3(0, -1, 0), fingers: [0, 0, 0, 0, 0] });

export function copyPose(out: HandPose, a: HandPose): HandPose {
  out.p.copy(a.p);
  out.fwd.copy(a.fwd);
  out.palm.copy(a.palm);
  for (let i = 0; i < 5; i++) out.fingers[i] = a.fingers[i];
  return out;
}

/** a → b by k (positions straight, directions through the middle, renormalised). */
export function lerpPose(out: HandPose, a: HandPose, b: HandPose, k: number): HandPose {
  out.p.lerpVectors(a.p, b.p, k);
  out.fwd.lerpVectors(a.fwd, b.fwd, k);
  if (out.fwd.lengthSq() < 1e-8) out.fwd.copy(k < 0.5 ? a.fwd : b.fwd);
  out.fwd.normalize();
  out.palm.lerpVectors(a.palm, b.palm, k);
  if (out.palm.lengthSq() < 1e-8) out.palm.copy(k < 0.5 ? a.palm : b.palm);
  out.palm.normalize();
  for (let i = 0; i < 5; i++) out.fingers[i] = a.fingers[i] + (b.fingers[i] - a.fingers[i]) * k;
  return out;
}

const FIST: FingerPose = [0.9, 1, 1, 1, 1];
const OPEN_HAND: FingerPose = [0.05, 0.02, 0.02, 0.03, 0.05];
const RELAXED: FingerPose = [0.25, 0.3, 0.38, 0.45, 0.5];
const POINT: FingerPose = [0.7, 0, 1, 1, 1];
const PINCH: FingerPose = [0.55, 0.55, 0.85, 0.9, 0.9];
const GRIP: FingerPose = [0.55, 0.62, 0.66, 0.7, 0.74];
/** Ready to slap or to make a fist: loosely open. */
const READY: FingerPose = [0.15, 0.12, 0.14, 0.18, 0.22];

/** The view's size at 1 m (half width, half height), for keeping the hands on screen. */
export interface ViewSize {
  halfW: number;
  halfH: number;
}

/** How far ahead the hands rest (m). */
export const REST_DEPTH = 0.4;
/** As far as an arm reaches from the eyes (m): targets further off are reached for, and missed. */
export const REACH = 0.72;

/**
 * Where a hand rests at the bottom of the view, ready: palms in and a little
 * down, fingers ahead and up, loosely curled. Fitted to the screen's shape so
 * both show in portrait and landscape alike.
 */
export function restPose(side: Side, view: ViewSize, out: HandPose): HandPose {
  const s = side === 'r' ? 1 : -1;
  const d = REST_DEPTH;
  const x = Math.min(0.5 * view.halfW * d, 0.19);
  const y = Math.max(-0.62 * view.halfH * d, -0.24);
  out.p.set(s * x, y, -d);
  out.fwd.set(-s * 0.22, 0.5, -1).normalize();
  out.palm.set(-s * 0.85, -0.35, -0.1);
  orthoPalm(out);
  for (let i = 0; i < 5; i++) out.fingers[i] = RELAXED[i];
  return out;
}

/** Guard up (blocking in a fight): fists in front of the face. */
export function guardPose(side: Side, out: HandPose): HandPose {
  const s = side === 'r' ? 1 : -1;
  out.p.set(s * 0.075, -0.07, -0.26);
  out.fwd.set(-s * 0.15, 1, -0.25).normalize();
  out.palm.set(-s * 0.4, 0, 1);
  orthoPalm(out);
  for (let i = 0; i < 5; i++) out.fingers[i] = FIST[i];
  return out;
}

/**
 * A hand up and ready, aimed at `t` (camera frame): your finger's on someone
 * (touchfight.ts), and the hand comes up toward them, open, palm across, a
 * little out to its own side and short of them (cocked, not touching), kept
 * in view whatever the screen's shape.
 */
export function readyPose(side: Side, t: THREE.Vector3, view: ViewSize, out: HandPose): HandPose {
  const s = side === 'r' ? 1 : -1;
  const d = Math.max(0.3, Math.min(0.5, -t.z * 0.6));
  // Toward where the finger is, at about 60% of the way; out to this hand's side.
  const k = d / Math.max(0.3, -t.z);
  let x = t.x * k + s * 0.07;
  let y = t.y * k - 0.05;
  const mx = 0.8 * view.halfW * d,
    my = 0.75 * view.halfH * d;
  x = Math.max(-mx, Math.min(mx, x));
  y = Math.max(-my, Math.min(my * 0.6, y));
  out.p.set(x, y, -d);
  out.fwd.set(-s * 0.2, 0.8, -0.7).normalize();
  out.palm.set(-s, 0, 0.25);
  orthoPalm(out);
  for (let i = 0; i < 5; i++) out.fingers[i] = READY[i];
  return out;
}

/** Makes the palm square to the fingers. */
function orthoPalm(p: HandPose) {
  p.palm.addScaledVector(p.fwd, -p.palm.dot(p.fwd));
  if (p.palm.lengthSq() < 1e-8) p.palm.set(0, -1, 0).addScaledVector(p.fwd, -p.fwd.y);
  p.palm.normalize();
}

/** Brings a target into reach: further than REACH from the eyes, it's reached toward. */
export function clampReach(t: THREE.Vector3, reach = REACH): THREE.Vector3 {
  const l = t.length();
  if (l > reach) t.multiplyScalar(reach / l);
  return t;
}

/** Where things go when there's nothing to aim at: ahead at head height, arm's length. */
export function defaultTarget(kind: HandAct, side: Side, out: THREE.Vector3): THREE.Vector3 {
  const s = side === 'r' ? 1 : -1;
  switch (kind) {
    case 'slap':
    case 'jab':
    case 'hook':
    case 'uppercut':
      return out.set(-s * 0.02, -0.08, -0.6);
    case 'highfive':
      return out.set(s * 0.12, 0.1, -0.5);
    case 'fistbump':
      return out.set(s * 0.06, -0.13, -0.48);
    case 'handshake':
      return out.set(s * 0.06, -0.22, -0.5);
    case 'wave':
      return out.set(s * 0.2, 0.04, -0.45);
    case 'give':
      return out.set(s * 0.04, -0.2, -0.55);
    case 'cheers':
      return out.set(s * 0.02, -0.06, -0.52);
    default:
      return out.set(s * 0.05, -0.15, -0.5);
  }
}

/** A key pose at a time (seconds), and how the move into it eases. */
export interface Key {
  at: number;
  pose: HandPose;
  ease: 'inout' | 'in' | 'out';
}

const EASE = {
  inout: (k: number) => k * k * (3 - 2 * k),
  // Speeding up into the blow.
  in: (k: number) => k * k,
  out: (k: number) => 1 - (1 - k) * (1 - k),
};

function key(at: number, ease: Key['ease'] = 'inout'): Key {
  return { at, pose: newPose(), ease };
}

const set = (p: HandPose, x: number, y: number, z: number, fx: number, fy: number, fz: number, nx: number, ny: number, nz: number, f: FingerPose) => {
  p.p.set(x, y, z);
  p.fwd.set(fx, fy, fz).normalize();
  p.palm.set(nx, ny, nz);
  orthoPalm(p);
  for (let i = 0; i < 5; i++) p.fingers[i] = f[i];
};

/**
 * The key poses of a move (start and end are `base`, the hand as it is: at
 * rest, or round whatever it holds), for a target `t` (camera frame, within
 * reach): where the palm lands. `keys` is filled in place (no allocation per
 * frame once it has grown).
 */
export function actKeys(kind: HandAct, side: Side, base: HandPose, t: THREE.Vector3, keys: Key[], lat = 1): number {
  // (`lat` narrows the wind-ups out to the side on a narrow screen, so the hand stays in view.)
  const s = side === 'r' ? 1 : -1;
  const w = s * lat;
  const spec = ACTS[kind];
  let n = 0;
  const k = (at: number, ease: Key['ease'] = 'inout') => {
    const kk = (keys[n] ??= key(at, ease));
    kk.at = at;
    kk.ease = ease;
    n++;
    return kk.pose;
  };
  copyPose(k(0), base);
  const c = spec.contact;
  const b = base.p;
  switch (kind) {
    case 'slap': {
      // Wound out to the side and back, open hand, palm facing across...
      set(k(0.17), t.x + w * 0.34, t.y + 0.07, t.z + 0.14, -s * 0.15, 1, -0.15, -s, 0, 0.15, OPEN_HAND);
      // ...swung across, flat into the cheek...
      set(k(c, 'in'), t.x + s * 0.03, t.y, t.z + 0.02, -s * 0.25, 1, -0.2, -s, 0, 0.3, OPEN_HAND);
      // ...and on through.
      set(k(c + 0.08, 'out'), t.x - s * 0.17, t.y - 0.04, t.z - 0.02, -s * 0.5, 0.85, -0.2, -s * 0.8, -0.3, 0.4, OPEN_HAND);
      break;
    }
    case 'jab': {
      // A little load back, then straight out: the knuckles land, palm down.
      set(k(0.06), b.x * 0.7, b.y + 0.05, b.z + 0.05, -s * 0.1, 0.15, -1, 0, -1, 0, FIST);
      set(k(c, 'in'), t.x, t.y, t.z, -s * 0.12, 0.05, -1, 0, -1, 0, FIST);
      set(k(c + 0.06, 'out'), t.x, t.y, t.z + 0.03, -s * 0.12, 0.05, -1, 0, -1, 0, FIST);
      break;
    }
    case 'hook': {
      // Out wide, elbow up, then round flat into the side of the head.
      set(k(0.15), t.x + w * 0.38, t.y - 0.03, t.z + 0.12, -s * 0.5, 0.05, -1, 0, -1, 0, FIST);
      set(k(c, 'in'), t.x + s * 0.03, t.y, t.z + 0.02, -s, 0.05, -0.35, 0, -1, 0, FIST);
      set(k(c + 0.08, 'out'), t.x - s * 0.15, t.y - 0.02, t.z - 0.04, -s, 0, -0.1, 0, -1, 0, FIST);
      break;
    }
    case 'uppercut': {
      // Dropped low, then driven up under the chin, palm toward you.
      set(k(0.15), t.x + s * 0.08, t.y - 0.38, t.z + 0.14, -s * 0.1, 0.6, -0.8, 0, 0.2, 1, FIST);
      set(k(c, 'in'), t.x, t.y - 0.02, t.z + 0.03, -s * 0.05, 1, -0.25, 0, 0, 1, FIST);
      set(k(c + 0.08, 'out'), t.x, t.y + 0.1, t.z + 0.02, 0, 1, -0.1, 0, 0, 1, FIST);
      break;
    }
    case 'grab': {
      // Reach in from the right of it, open, palm toward it; close round it; back with it.
      set(k(c - 0.06), t.x + s * 0.06, t.y + 0.02, t.z + 0.04, -s * 0.25, 0.05, -1, -s, -0.1, 0, OPEN_HAND);
      set(k(c, 'out'), t.x + s * 0.04, t.y, t.z + 0.02, -s * 0.25, 0.05, -1, -s, -0.1, 0, GRIP);
      break;
    }
    case 'throw': {
      // Back up by your ear (nearer the middle on a narrow screen, so you see it), then over and out ahead:
      // it leaves the hand at the top of the arc.
      set(k(0.22), b.x * Math.min(1, 0.35 + 0.65 * lat), b.y + 0.16, b.z + 0.1, -s * 0.1, 1, 0.3, -s * 0.4, 0, -1, GRIP);
      set(k(c, 'in'), b.x - s * 0.03, b.y + 0.2, b.z - 0.3, -s * 0.1, 0.4, -1, -s * 0.3, -0.6, -0.5, GRIP);
      set(k(c + 0.1, 'out'), b.x - s * 0.07, b.y, b.z - 0.34, -s * 0.1, -0.1, -1, -s * 0.2, -1, -0.2, OPEN_HAND);
      break;
    }
    case 'give': {
      // Held out to them (whatever's in it goes with it), let go, back.
      set(k(c), t.x, t.y, t.z, base.fwd.x, base.fwd.y, base.fwd.z, base.palm.x, base.palm.y, base.palm.z, base.fingers);
      set(k(c + 0.15), t.x, t.y - 0.02, t.z + 0.02, base.fwd.x, base.fwd.y, base.fwd.z, base.palm.x, base.palm.y, base.palm.z, OPEN_HAND);
      break;
    }
    case 'cheers': {
      // Raised to them, a little touch forward, back.
      set(k(c), t.x, t.y, t.z, base.fwd.x, base.fwd.y, base.fwd.z, base.palm.x, base.palm.y, base.palm.z, base.fingers);
      set(k(c + 0.25), t.x, t.y + 0.02, t.z + 0.04, base.fwd.x, base.fwd.y, base.fwd.z, base.palm.x, base.palm.y, base.palm.z, base.fingers);
      break;
    }
    case 'press': {
      // The index finger out, its tip on it (the palm a finger's length short).
      const dir = _v.copy(t).normalize();
      set(k(c, 'in'), t.x - dir.x * 0.1, t.y - dir.y * 0.1 - 0.02, t.z - dir.z * 0.1, dir.x, dir.y, dir.z, 0, -1, 0, POINT);
      set(k(c + 0.08), t.x - dir.x * 0.12, t.y - dir.y * 0.12 - 0.02, t.z - dir.z * 0.12, dir.x, dir.y, dir.z, 0, -1, 0, POINT);
      break;
    }
    case 'place': {
      // Down onto the spot between finger and thumb, palm down, and let go.
      set(k(c - 0.08), t.x + s * 0.02, t.y + 0.1, t.z + 0.03, -s * 0.2, -0.3, -1, 0, -1, 0, PINCH);
      set(k(c, 'in'), t.x + s * 0.02, t.y + 0.04, t.z + 0.03, -s * 0.2, -0.45, -1, 0, -1, 0, PINCH);
      set(k(c + 0.08), t.x + s * 0.02, t.y + 0.08, t.z + 0.05, -s * 0.2, -0.3, -1, 0, -1, 0, OPEN_HAND);
      break;
    }
    case 'highfive': {
      // Up, open, palm out to them; held there for them to meet.
      set(k(c), t.x, t.y, t.z, -s * 0.1, 1, -0.1, 0, 0.05, -1, OPEN_HAND);
      set(k(spec.dur - 0.4), t.x, t.y, t.z + 0.03, -s * 0.1, 1, -0.1, 0, 0.05, -1, OPEN_HAND);
      break;
    }
    case 'fistbump': {
      set(k(c), t.x, t.y, t.z, -s * 0.1, 0.1, -1, -s, 0, 0, FIST);
      set(k(spec.dur - 0.4), t.x, t.y, t.z + 0.03, -s * 0.1, 0.1, -1, -s, 0, 0, FIST);
      break;
    }
    case 'handshake': {
      // Held out, thumb up; three pumps.
      set(k(c), t.x, t.y, t.z, -s * 0.2, 0, -1, -s, 0, 0, [0.15, 0.35, 0.4, 0.45, 0.5]);
      for (let i = 0; i < 3; i++) {
        set(k(c + 0.25 + i * 0.3), t.x, t.y + 0.05, t.z, -s * 0.2, 0.05, -1, -s, 0, 0, GRIP);
        set(k(c + 0.4 + i * 0.3), t.x, t.y - 0.03, t.z, -s * 0.2, -0.05, -1, -s, 0, 0, GRIP);
      }
      break;
    }
    case 'wave': {
      // Up beside you, palm out, rocking side to side.
      set(k(c), t.x, t.y, t.z, 0, 1, 0, 0, 0, -1, OPEN_HAND);
      for (let i = 0; i < 4; i++) {
        const w = i % 2 ? -1 : 1;
        set(k(c + 0.2 + i * 0.22), t.x + w * 0.04, t.y, t.z, w * 0.45, 1, 0, 0, 0, -1, OPEN_HAND);
      }
      break;
    }
  }
  copyPose(k(spec.dur), base);
  return n;
}

const _v = new THREE.Vector3();

/** The hand `t` seconds into a move whose keys are `keys` (n of them). */
export function samplePose(keys: readonly Key[], n: number, t: number, out: HandPose): HandPose {
  if (t <= keys[0].at) return copyPose(out, keys[0].pose);
  for (let i = 1; i < n; i++) {
    const b = keys[i];
    if (t <= b.at) {
      const a = keys[i - 1];
      const span = Math.max(1e-6, b.at - a.at);
      return lerpPose(out, a.pose, b.pose, EASE[b.ease]((t - a.at) / span));
    }
  }
  return copyPose(out, keys[n - 1].pose);
}

/**
 * The clock of one move: started, stepped, and its contact called exactly
 * once (on time; or at once if the move is cut short before it got there).
 */
export class ActClock {
  kind: HandAct | null = null;
  side: Side = 'r';
  t = 0;
  /** How fast it plays (a hard swipe slaps faster). */
  rate = 1;
  private hit: (() => void) | null = null;

  get busy() {
    return this.kind !== null;
  }

  /** Past the contact (the blow landed, the hand closed): a new move may start. */
  get pastContact() {
    return !this.kind || this.t >= ACTS[this.kind].contact;
  }

  start(kind: HandAct, side: Side, onContact: (() => void) | null, rate = 1) {
    // A move cut short before its contact: it still lands (nothing's lost).
    this.flush();
    this.kind = kind;
    this.side = side;
    this.t = 0;
    this.rate = rate;
    this.hit = onContact;
  }

  /** Steps the clock; true while the move runs. */
  step(dt: number): boolean {
    if (!this.kind) return false;
    const spec = ACTS[this.kind];
    this.t += dt * this.rate;
    if (this.hit && this.t >= spec.contact) this.flush();
    if (this.t >= spec.dur) {
      this.kind = null;
      return false;
    }
    return true;
  }

  /** Calls the contact now if it hasn't been. */
  flush() {
    const h = this.hit;
    this.hit = null;
    h?.();
  }

  stop() {
    this.flush();
    this.kind = null;
  }
}
