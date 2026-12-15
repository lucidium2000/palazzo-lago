import * as THREE from 'three';

/**
 * Where someone's mouth is, and when something of yours is deliberately in
 * it (mouthplay.ts): a fingertip, your whole hand clamped over it, or a thing
 * you're holding (a slice of pizza, a glass, a casino chip).
 *
 * The mouth is a short capsule across the lips (corner to corner), in the head
 * bone's space (faces.ts measures the lips' centre per character model), a
 * little fatter when the mouth is open. The hand-over-the-mouth zone is a
 * bigger ball just in front of it.
 *
 * Contact has to be meant: held there a moment (DWELL), or pushed in past the
 * lips (PUSH_DEPTH), never a hand sweeping past on its way somewhere else (a
 * fast-moving source never counts, however long it's inside). One contact per
 * entry: it has to leave (REARM) before it counts again, unless the caller
 * re-arms it (another bite while the slice stays at their lips).
 *
 * Pure geometry and bookkeeping (tests/mouthzone.test.ts); nothing allocated
 * per frame.
 */

/** Half the width of the lips (m): the capsule runs corner to corner. */
export const LIP_HALF = 0.024;
/** The capsule's radius closed, and how much an open mouth adds. */
export const LIP_R = 0.02;
export const LIP_OPEN_R = 0.018;
/** The zone sits this far in front of the lips (things are held at the mouth, not inside the skull). */
export const LIP_AHEAD = 0.012;
/** A palm this close to the mouth (m) covers it. */
export const PALM_R = 0.085;
/** Only people this close to a hand or a held thing (m) are tested at all. */
export const NEAR = 1.5;
/** Held there this long (s) counts as deliberate. */
export const DWELL = 0.2;
/** Pushed this far into the zone (fraction of its radius past the surface) counts at once (after PUSH_MIN s). */
export const PUSH_DEPTH = 0.55;
export const PUSH_MIN = 0.07;
/** Moving faster than this (m/s) it's passing by, not putting something in a mouth: no dwell builds. */
export const BRUSH_SPEED = 0.7;
/** Out of the zone this long (s) and the next entry counts afresh. */
export const REARM = 0.15;

/** What's at their mouth. */
export type MouthSource = 'finger' | 'hand' | 'item';

export interface MouthZone {
  /** The capsule's two ends (lip corners, nudged ahead) and the lips' centre, world. */
  a: THREE.Vector3;
  b: THREE.Vector3;
  c: THREE.Vector3;
  /** Which way the face looks (world, unit). */
  fwd: THREE.Vector3;
  r: number;
}

export function makeZone(): MouthZone {
  return { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, 1), r: LIP_R };
}

const tA = new THREE.Vector3();
const tN = new THREE.Matrix3();

/**
 * The zone from the head bone's world matrix and the lips' centre in its space
 * (faces.ts FaceLayout.mouth: +z out of the face), `open` 0..1. Into `out`.
 */
export function zoneFromHead(head: THREE.Matrix4, lips: THREE.Vector3, open: number, out: MouthZone): MouthZone {
  // The face's forward and across, in world (the bone may be scaled with the body).
  tN.setFromMatrix4(head);
  out.fwd.set(0, 0, 1).applyMatrix3(tN).normalize();
  tA.set(1, 0, 0).applyMatrix3(tN).normalize();
  out.c.copy(lips).applyMatrix4(head).addScaledVector(out.fwd, LIP_AHEAD);
  out.a.copy(out.c).addScaledVector(tA, -LIP_HALF);
  out.b.copy(out.c).addScaledVector(tA, LIP_HALF);
  out.r = LIP_R + LIP_OPEN_R * Math.min(1, Math.max(0, open));
  return out;
}

/** The zone from a point at the lips and the way the face looks (no rig: a stand-in body). */
export function zoneAt(mouth: THREE.Vector3, yaw: number, open: number, out: MouthZone): MouthZone {
  out.fwd.set(Math.sin(yaw), 0, Math.cos(yaw));
  tA.set(Math.cos(yaw), 0, -Math.sin(yaw));
  out.c.copy(mouth).addScaledVector(out.fwd, LIP_AHEAD);
  out.a.copy(out.c).addScaledVector(tA, -LIP_HALF);
  out.b.copy(out.c).addScaledVector(tA, LIP_HALF);
  out.r = LIP_R + LIP_OPEN_R * Math.min(1, Math.max(0, open));
  return out;
}

/** Distance from p to the segment a–b. */
export function segDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  const abx = b.x - a.x,
    aby = b.y - a.y,
    abz = b.z - a.z;
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = p.x - (a.x + abx * t),
    dy = p.y - (a.y + aby * t),
    dz = p.z - (a.z + abz * t);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * How far into the zone a point of radius `pr` is: < 0 outside, 0 touching
 * its surface, 1 at the lips' line (in units of the zone's radius).
 */
export function depthIn(z: MouthZone, p: THREE.Vector3, pr = 0): number {
  const d = segDist(p, z.a, z.b) - pr;
  return (z.r - d) / z.r;
}

/** Is it in front of the face (not behind the head, reaching through it)? */
export function inFront(z: MouthZone, p: THREE.Vector3): boolean {
  return (p.x - z.c.x) * z.fwd.x + (p.y - z.c.y) * z.fwd.y + (p.z - z.c.z) * z.fwd.z > -0.03;
}

/** A palm covering the mouth: close in front of it. */
export function palmCovers(z: MouthZone, palm: THREE.Vector3): boolean {
  return palm.distanceTo(z.c) < PALM_R && inFront(z, palm);
}

/**
 * Which kind of touch a hand makes at a mouth: the palm over it ('hand'),
 * a fingertip in it ('finger'), or nothing. `tips` are the fingertips this
 * frame (thumb first; `has` which are known); `palm` the palm's middle.
 */
export function handTouch(z: MouthZone, palm: THREE.Vector3 | null, tips: readonly THREE.Vector3[], has: readonly boolean[]): { src: MouthSource; depth: number } | null {
  if (palm && palmCovers(z, palm)) {
    // Covering: the palm close and at least two fingers across the face (not one finger poking in).
    let across = 0;
    for (let i = 0; i < tips.length; i++) if (has[i] && tips[i].distanceTo(z.c) < 0.11) across++;
    if (across >= 2 && palm.distanceTo(z.c) < PALM_R * 0.85) return { src: 'hand', depth: Math.max(0.2, 1 - palm.distanceTo(z.c) / PALM_R) };
  }
  let best = -Infinity;
  // The index finger, then the thumb (the others don't poke into mouths).
  for (const i of [1, 0]) {
    if (!has[i]) continue;
    const d = depthIn(z, tips[i], 0.006);
    if (d > best && inFront(z, tips[i])) best = d;
  }
  return best >= 0 ? { src: 'finger', depth: best } : null;
}

/** One source's contact with one mouth, frame to frame. */
export interface ContactState {
  /** Time it's been in the zone, moving slowly enough (s). */
  dwell: number;
  /** Time it's been in at all this entry. */
  inside: number;
  /** Time it's been out since it was last in. */
  out: number;
  /** Has this entry counted already? */
  fired: boolean;
}

export function makeContact(): ContactState {
  return { dwell: 0, inside: 0, out: 9, fired: false };
}

/**
 * One frame of one source at one mouth: `depth` from depthIn (< 0 outside),
 * `speed` the source's speed relative to the head (m/s). True on the frame
 * the touch becomes deliberate (once per entry).
 */
export function stepContact(s: ContactState, depth: number, speed: number, dt: number): boolean {
  if (depth < 0) {
    s.out += dt;
    if (s.out >= REARM) {
      s.fired = false;
      s.dwell = 0;
      s.inside = 0;
    }
    return false;
  }
  s.out = 0;
  s.inside += dt;
  // Sweeping past: whatever dwell there was is gone.
  if (speed >= BRUSH_SPEED) {
    s.dwell = 0;
    return false;
  }
  s.dwell += dt;
  if (s.fired) return false;
  if (s.dwell >= DWELL || (depth >= PUSH_DEPTH && s.dwell >= PUSH_MIN)) {
    s.fired = true;
    return true;
  }
  return false;
}

/** Count it again while it stays there (another bite after the last one's chewed). */
export function rearm(s: ContactState) {
  s.fired = false;
  s.dwell = 0;
}
